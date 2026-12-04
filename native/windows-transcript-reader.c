// Brain Muscle Windows transcript reader boundary.
//
// This helper is an opt-in hook boundary. Its contract is a binary stream on
// stdout; it remains inactive unless the Node hook explicitly enables it:
//   8 bytes  magic: "BMTR1\0\0"
//   uint64   original file size
//   uint64   front byte count
//   uint64   tail byte count
//   bytes    front, then tail
//
// The caller must parse complete JSONL records from the returned regions and
// must treat a gap (tail_count > 0) as unknown until the tail starts on a
// complete line boundary.  No transcript content is logged on stderr.

#define _CRT_SECURE_NO_WARNINGS
#include <windows.h>
#include <aclapi.h>
#include <io.h>
#include <fcntl.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <wchar.h>

#pragma comment(lib, "advapi32.lib")

#define FRONT_BYTES (256ULL * 1024ULL)
#define TAIL_BYTES  (512ULL * 1024ULL)
#define MAX_PATH_BUFFER 32768

typedef struct {
    uint64_t size;
    uint64_t front;
    uint64_t tail;
} output_header;

static int fail(const wchar_t *message, DWORD error) {
    fwprintf(stderr, L"windows-transcript-reader: %ls (%lu)\n", message, (unsigned long)error);
    return (int)(error ? error : ERROR_READ_FAULT);
}

static void close_handle(HANDLE *handle) {
    if (*handle && *handle != INVALID_HANDLE_VALUE) {
        CloseHandle(*handle);
        *handle = NULL;
    }
}

static int absolute_path(const wchar_t *value) {
    wchar_t full[MAX_PATH_BUFFER];
    DWORD length;
    if (!value || !*value || !GetFullPathNameW(value, MAX_PATH_BUFFER, full, NULL)) return 0;
    // Device/NT namespaces are not accepted as caller-controlled paths.  The
    // final handle path returned by Win32 may use a device prefix, but input
    // must remain a normal drive or UNC path.
    if (wcsncmp(value, L"\\\\?\\", 4) == 0 ||
        wcsncmp(value, L"\\\\.\\", 4) == 0 ||
        wcsncmp(value, L"\\??\\", 4) == 0) return 0;
    // Drive-relative paths (for example C:file) are not accepted even though
    // GetFullPathNameW can resolve them against process state.
    return (wcslen(value) >= 3 && value[1] == L':' &&
            (value[2] == L'\\' || value[2] == L'/')) ||
           (value[0] == L'\\' && value[1] == L'\\');
}

static int valid_session_id(const wchar_t *value) {
    size_t length = wcslen(value);
    if (length < 8 || length > 128) return 0;
    if (!((value[0] >= L'A' && value[0] <= L'Z') || (value[0] >= L'a' && value[0] <= L'z') ||
          (value[0] >= L'0' && value[0] <= L'9'))) return 0;
    for (size_t i = 1; i < length; ++i) {
        wchar_t c = value[i];
        if (!((c >= L'A' && c <= L'Z') || (c >= L'a' && c <= L'z') ||
              (c >= L'0' && c <= L'9') || c == L'_' || c == L'-')) return 0;
    }
    return 1;
}

static wchar_t *final_path(HANDLE handle) {
    DWORD capacity = 512;
    for (;;) {
        wchar_t *buffer = (wchar_t *)calloc(capacity, sizeof(wchar_t));
        if (!buffer) return NULL;
        DWORD length = GetFinalPathNameByHandleW(handle, buffer, capacity, FILE_NAME_NORMALIZED);
        if (length == 0) { free(buffer); return NULL; }
        if (length < capacity - 1) return buffer;
        free(buffer);
        if (capacity >= MAX_PATH_BUFFER) return NULL;
        capacity *= 2;
        if (capacity > MAX_PATH_BUFFER) capacity = MAX_PATH_BUFFER;
    }
}

static const wchar_t *without_device_prefix(const wchar_t *path) {
    if (wcsncmp(path, L"\\\\?\\UNC\\", 8) == 0) return path + 8;
    if (wcsncmp(path, L"\\\\?\\", 4) == 0) return path + 4;
    return path;
}

static int path_inside(const wchar_t *root, const wchar_t *candidate) {
    size_t root_length = wcslen(root);
    while (root_length > 3 && (root[root_length - 1] == L'\\' || root[root_length - 1] == L'/')) root_length--;
    // Trimming "C:\\" must leave "C:" so the separator at candidate[2]
    // remains part of the boundary check.  The old root_length=3 check
    // rejected every child of a drive root.
    if (root_length == 3 && root[1] == L':' &&
        (root[2] == L'\\' || root[2] == L'/')) root_length = 2;
    if (_wcsnicmp(root, candidate, root_length) != 0) return 0;
    return candidate[root_length] == L'\\' || candidate[root_length] == L'/';
}

static int write_all(HANDLE output, const void *data, uint64_t length) {
    const unsigned char *cursor = (const unsigned char *)data;
    while (length > 0) {
        DWORD chunk = length > 1024 * 1024 ? 1024 * 1024 : (DWORD)length;
        DWORD written = 0;
        if (!WriteFile(output, cursor, chunk, &written, NULL) || written != chunk) return 0;
        cursor += written;
        length -= written;
    }
    return 1;
}

static int read_at(HANDLE file, uint64_t offset, unsigned char *buffer, uint64_t length) {
    LARGE_INTEGER position;
    position.QuadPart = (LONGLONG)offset;
    if (!SetFilePointerEx(file, position, NULL, FILE_BEGIN)) return 0;
    while (length > 0) {
        DWORD chunk = length > 1024 * 1024 ? 1024 * 1024 : (DWORD)length;
        DWORD received = 0;
        if (!ReadFile(file, buffer, chunk, &received, NULL) || received != chunk) return 0;
        buffer += received;
        length -= received;
    }
    return 1;
}

static int same_file_state(const BY_HANDLE_FILE_INFORMATION *left,
                           const BY_HANDLE_FILE_INFORMATION *right) {
    return left->dwVolumeSerialNumber == right->dwVolumeSerialNumber &&
           left->nFileIndexHigh == right->nFileIndexHigh &&
           left->nFileIndexLow == right->nFileIndexLow &&
           left->nFileSizeHigh == right->nFileSizeHigh &&
           left->nFileSizeLow == right->nFileSizeLow &&
           CompareFileTime(&left->ftLastWriteTime, &right->ftLastWriteTime) == 0;
}

static int allowed_write_sid(PSID sid, PSID owner) {
    SID_IDENTIFIER_AUTHORITY nt_authority = SECURITY_NT_AUTHORITY;
    SID_IDENTIFIER_AUTHORITY builtin_authority = SECURITY_NT_AUTHORITY;
    PSID local_system = NULL;
    PSID administrators = NULL;
    int allowed = EqualSid(sid, owner);
    if (!AllocateAndInitializeSid(&nt_authority, 1, SECURITY_LOCAL_SYSTEM_RID,
                                  0, 0, 0, 0, 0, 0, 0, &local_system)) {
        return 0;
    }
    allowed = allowed || EqualSid(sid, local_system);
    if (AllocateAndInitializeSid(&builtin_authority, 2, SECURITY_BUILTIN_DOMAIN_RID,
                                 DOMAIN_ALIAS_RID_ADMINS, 0, 0, 0, 0, 0, 0,
                                 &administrators)) {
        allowed = allowed || EqualSid(sid, administrators);
    }
    if (administrators) FreeSid(administrators);
    FreeSid(local_system);
    return allowed;
}

static int validate_private_security(HANDLE object) {
    HANDLE token = NULL;
    DWORD token_size = 0;
    PTOKEN_USER user = NULL;
    PSECURITY_DESCRIPTOR descriptor = NULL;
    PSID owner = NULL;
    PACL dacl = NULL;
    int valid = 0;

    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) goto done;
    GetTokenInformation(token, TokenUser, NULL, 0, &token_size);
    if (!token_size) goto done;
    user = (PTOKEN_USER)malloc(token_size);
    if (!user || !GetTokenInformation(token, TokenUser, user, token_size, &token_size)) goto done;
    if (GetSecurityInfo(object, SE_FILE_OBJECT,
                        OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
                        &owner, NULL, &dacl, NULL, &descriptor) != ERROR_SUCCESS ||
        !owner || !dacl || !EqualSid(owner, user->User.Sid)) goto done;

    for (DWORD i = 0; i < dacl->AceCount; ++i) {
        PACE_HEADER header = NULL;
        if (!GetAce(dacl, i, (LPVOID *)&header)) goto done;
        if (header->AceType != ACCESS_ALLOWED_ACE_TYPE &&
            header->AceType != ACCESS_DENIED_ACE_TYPE) {
            // Object/callback and other ACE forms are not interpreted here.
            // Do not guess their effective rights.
            goto done;
        }
        if (header->AceType == ACCESS_ALLOWED_ACE_TYPE) {
            ACCESS_ALLOWED_ACE *ace = (ACCESS_ALLOWED_ACE *)header;
            const ACCESS_MASK write_mask = DELETE | WRITE_DAC | WRITE_OWNER |
                FILE_WRITE_DATA | FILE_APPEND_DATA | FILE_WRITE_EA |
                FILE_WRITE_ATTRIBUTES | FILE_DELETE_CHILD | ACCESS_SYSTEM_SECURITY |
                GENERIC_WRITE | GENERIC_ALL;
            if ((ace->Mask & write_mask) &&
                !allowed_write_sid((PSID)&ace->SidStart, owner)) goto done;
        }
    }
    valid = 1;

done:
    if (descriptor) LocalFree(descriptor);
    free(user);
    close_handle(&token);
    return valid;
}

static int reject_impersonation(void) {
    HANDLE token = NULL;
    if (OpenThreadToken(GetCurrentThread(), TOKEN_QUERY, TRUE, &token)) {
        close_handle(&token);
        return 0;
    }
    return GetLastError() == ERROR_NO_TOKEN;
}

int wmain(int argc, wchar_t **argv) {
    HANDLE root = NULL;
    HANDLE file = NULL;
    wchar_t *root_name = NULL;
    wchar_t *file_name = NULL;
    unsigned char *front = NULL;
    unsigned char *tail = NULL;
    int result = 1;

    if (argc != 4) return fail(L"usage: <transcript-path> <projects-root> <session-id>", ERROR_INVALID_PARAMETER);
    if (!reject_impersonation()) return fail(L"thread impersonation is not supported", ERROR_ACCESS_DENIED);
    if (!absolute_path(argv[1]) || !absolute_path(argv[2]) || !valid_session_id(argv[3])) {
        return fail(L"path or session id is invalid", ERROR_INVALID_PARAMETER);
    }

    // Validate owner and write-capable ACLs before returning transcript bytes.
    root = CreateFileW(argv[2], READ_CONTROL, FILE_SHARE_READ | FILE_SHARE_DELETE,
                       NULL, OPEN_EXISTING,
                       FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, NULL);
    if (root == INVALID_HANDLE_VALUE) { root = NULL; return fail(L"projects root could not be opened", GetLastError()); }
    // Do not share writes: an active transcript can otherwise change while a
    // bounded read is in progress.  Sharing violations intentionally fail
    // closed; callers should retry on a later hook event.
    file = CreateFileW(argv[1], GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_DELETE,
                       NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT, NULL);
    if (file == INVALID_HANDLE_VALUE) { file = NULL; result = fail(L"transcript could not be opened", GetLastError()); goto done; }

    BY_HANDLE_FILE_INFORMATION info;
    if (!GetFileInformationByHandle(file, &info) || (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) ||
        (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)) {
        result = fail(L"transcript is not a regular non-reparse file", GetLastError()); goto done;
    }
    BY_HANDLE_FILE_INFORMATION root_info;
    if (!GetFileInformationByHandle(root, &root_info) ||
        !(root_info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) ||
        (root_info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)) {
        result = fail(L"projects root is not a regular non-reparse directory", GetLastError()); goto done;
    }
    if (!validate_private_security(root) || !validate_private_security(file)) {
        result = fail(L"transcript or projects root has an invalid owner or write ACL", ERROR_ACCESS_DENIED);
        goto done;
    }
    root_name = final_path(root);
    file_name = final_path(file);
    if (!root_name || !file_name || !path_inside(without_device_prefix(root_name), without_device_prefix(file_name))) {
        result = fail(L"transcript handle is outside projects root", ERROR_ACCESS_DENIED); goto done;
    }
    wchar_t expected_name[140];
    if (_snwprintf_s(expected_name, _countof(expected_name), _TRUNCATE, L"%ls.jsonl", argv[3]) < 0) {
        result = fail(L"session id is too long", ERROR_INVALID_PARAMETER); goto done;
    }
    const wchar_t *base = wcsrchr(file_name, L'\\');
    if (!base || _wcsicmp(base + 1, expected_name) != 0) {
        // The helper derives the filename from the expected session id so the
        // caller cannot authorize an arbitrary project transcript.
        result = fail(L"transcript filename does not match the expected session", ERROR_ACCESS_DENIED); goto done;
    }

    uint64_t size = ((uint64_t)info.nFileSizeHigh << 32) | info.nFileSizeLow;
    uint64_t front_size = size <= FRONT_BYTES + TAIL_BYTES ? size : FRONT_BYTES;
    uint64_t tail_size = size <= FRONT_BYTES + TAIL_BYTES ? 0 : TAIL_BYTES;
    front = front_size ? (unsigned char *)malloc((size_t)front_size) : NULL;
    tail = tail_size ? (unsigned char *)malloc((size_t)tail_size) : NULL;
    if ((front_size && !front) || (tail_size && !tail)) { result = fail(L"buffer allocation failed", ERROR_NOT_ENOUGH_MEMORY); goto done; }
    if ((front_size && !read_at(file, 0, front, front_size)) ||
        (tail_size && !read_at(file, size - tail_size, tail, tail_size))) {
        result = fail(L"transcript read failed", GetLastError()); goto done;
    }
    BY_HANDLE_FILE_INFORMATION after;
    if (!GetFileInformationByHandle(file, &after) || !same_file_state(&info, &after)) {
        result = fail(L"transcript changed during read", ERROR_RETRY); goto done;
    }
    output_header header = { size, front_size, tail_size };
    HANDLE output = GetStdHandle(STD_OUTPUT_HANDLE);
    if (!output || output == INVALID_HANDLE_VALUE || !write_all(output, "BMTR1\0\0", 8) ||
        !write_all(output, &header, sizeof(header)) ||
        (front_size && !write_all(output, front, front_size)) ||
        (tail_size && !write_all(output, tail, tail_size))) {
        result = fail(L"output write failed", GetLastError()); goto done;
    }
    result = 0;

done:
    free(root_name); free(file_name); free(front); free(tail);
    close_handle(&file); close_handle(&root);
    return result;
}
