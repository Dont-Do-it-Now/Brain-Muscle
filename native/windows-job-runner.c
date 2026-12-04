// Brain Muscle Windows runner boundary (inactive until separately built and verified).
//
// This helper intentionally does not change the Node runner. It is the native
// boundary required to prove that a one-shot CLI and every child it creates
// have exited before runner.lock can be released.
// Build and runtime integration are deliberately outside the current Node
// package until the checks in docs/ADR-001-RUNNER-PROCESS-LIFECYCLE.md pass.

#define UNICODE
#define _UNICODE
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <jobapi2.h>
#include <processthreadsapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <wchar.h>

static void close_handle(HANDLE *h) {
    if (*h && *h != INVALID_HANDLE_VALUE) {
        CloseHandle(*h);
        *h = NULL;
    }
}

static int fail(const wchar_t *message, DWORD error) {
    fwprintf(stderr, L"brain-muscle native runner: %ls (error=%lu)\n", message, error);
    return 1;
}

static int is_job_limit_breakaway(HANDLE job) {
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION info;
    ZeroMemory(&info, sizeof(info));
    if (!QueryInformationJobObject(job, JobObjectExtendedLimitInformation,
                                   &info, sizeof(info), NULL)) {
        return -1;
    }
    return (info.BasicLimitInformation.LimitFlags &
            (JOB_OBJECT_LIMIT_BREAKAWAY_OK | JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK))
               ? 1
               : 0;
}

static int process_is_in_existing_job(void) {
    BOOL in_job = FALSE;
    if (!IsProcessInJob(GetCurrentProcess(), NULL, &in_job)) return -1;
    return in_job ? 1 : 0;
}

static int is_absolute_drive_path(const wchar_t *value) {
    return value && value[0] && ((value[0] >= L'A' && value[0] <= L'Z') ||
           (value[0] >= L'a' && value[0] <= L'z')) && value[1] == L':' &&
           (value[2] == L'\\' || value[2] == L'/');
}

static int valid_absolute_path(const wchar_t *value, DWORD required) {
    if (!is_absolute_drive_path(value)) return 0;
    DWORD attrs = GetFileAttributesW(value);
    if (attrs == INVALID_FILE_ATTRIBUTES) return 0;
    if ((attrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0) return 0;
    if ((attrs & required) != required) return 0;
    // UNC and drive-relative paths are deliberately rejected. The helper is
    // only enabled after a deployment-specific canonical path policy exists.
    return 1;
}

static int no_reparse_ancestors(const wchar_t *value) {
    size_t length = wcslen(value);
    wchar_t *copy = (wchar_t *)calloc(length + 1, sizeof(wchar_t));
    if (!copy) return 0;
    wcscpy_s(copy, length + 1, value);
    for (size_t i = 3; i < length; ++i) {
        if (copy[i] != L'\\' && copy[i] != L'/') continue;
        wchar_t saved = copy[i];
        copy[i] = L'\0';
        DWORD attrs = GetFileAttributesW(copy);
        copy[i] = saved;
        if (attrs == INVALID_FILE_ATTRIBUTES || (attrs & FILE_ATTRIBUTE_REPARSE_POINT)) {
            free(copy);
            return 0;
        }
    }
    free(copy);
    return 1;
}

static int allowed_cli_extension(const wchar_t *value) {
    const wchar_t *dot = wcsrchr(value, L'.');
    if (!dot) return 0;
    return _wcsicmp(dot, L".exe") == 0 || _wcsicmp(dot, L".com") == 0;
}

static int allowed_provider_binary(const wchar_t *provider, const wchar_t *value) {
    const wchar_t *slash = wcsrchr(value, L'\\');
    if (!slash) slash = wcsrchr(value, L'/');
    const wchar_t *name = slash ? slash + 1 : value;
    if (_wcsicmp(provider, L"claude") == 0) return _wcsicmp(name, L"claude.exe") == 0;
    if (_wcsicmp(provider, L"codex") == 0) return _wcsicmp(name, L"codex.exe") == 0;
    return 0;
}

static int valid_nonce(const wchar_t *nonce) {
    if (wcslen(nonce) != 36) return 0;
    for (size_t i = 0; i < 36; ++i) {
        if (i == 8 || i == 13 || i == 18 || i == 23) {
            if (nonce[i] != L'-') return 0;
        } else {
            wchar_t c = nonce[i];
            if (!((c >= L'0' && c <= L'9') || (c >= L'a' && c <= L'f') ||
                  (c >= L'A' && c <= L'F'))) return 0;
        }
    }
    return 1;
}

/* The native boundary does not parse JSON. It still requires the caller to
 * provide the binding artifact in the canonical bindings/<nonce>.json shape;
 * Node remains responsible for validating its contents before invocation. */
static int valid_binding_path(const wchar_t *binding, const wchar_t *nonce) {
    if (!valid_absolute_path(binding, 0) || !no_reparse_ancestors(binding)) return 0;
    const wchar_t *name = wcsrchr(binding, L'\\');
    if (!name) name = wcsrchr(binding, L'/');
    if (!name || _wcsicmp(name + 1, L"") == 0) return 0;
    wchar_t expected[64];
    if (_snwprintf_s(expected, _countof(expected), _TRUNCATE, L"%ls.json", nonce) < 0) return 0;
    if (_wcsicmp(name + 1, expected) != 0) return 0;
    wchar_t parent[MAX_PATH * 4];
    size_t parent_len = (size_t)(name - binding);
    if (parent_len == 0 || parent_len >= _countof(parent)) return 0;
    wcsncpy_s(parent, _countof(parent), binding, parent_len);
    parent[parent_len] = L'\0';
    const wchar_t *parent_name = wcsrchr(parent, L'\\');
    if (!parent_name) parent_name = wcsrchr(parent, L'/');
    return parent_name && _wcsicmp(parent_name + 1, L"bindings") == 0;
}

static int active_processes(HANDLE job, DWORD *count) {
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION info;
    if (!QueryInformationJobObject(job, JobObjectBasicAccountingInformation,
                                   &info, sizeof(info), NULL)) return 0;
    *count = info.ActiveProcesses;
    return 1;
}

static int wait_for_job_empty(HANDLE job, DWORD timeout_ms) {
    ULONGLONG started = GetTickCount64();
    for (;;) {
        DWORD active = 0;
        if (!active_processes(job, &active)) return 0;
        if (active == 0) return 1;
        if (GetTickCount64() - started >= timeout_ms) return 0;
        Sleep(50);
    }
}

static int wait_for_process_exit(HANDLE process, DWORD timeout_ms) {
    return WaitForSingleObject(process, timeout_ms) == WAIT_OBJECT_0;
}

static int terminate_and_drain(HANDLE job, HANDLE process, DWORD timeout_ms) {
    // A successful termination request is not itself completion evidence.
    // Every wait is bounded so a broken Job/process handle cannot pin the
    // native boundary forever.
    int terminate_ok = TerminateJobObject(job, 1) ? 1 : 0;
    int process_done = wait_for_process_exit(process, timeout_ms);
    int job_empty = wait_for_job_empty(job, timeout_ms);
    return terminate_ok && process_done && job_empty;
}

static int quote_arg(const wchar_t *value, wchar_t **out) {
    size_t length = wcslen(value);
    size_t capacity = length * 2 + 3;
    wchar_t *buffer = (wchar_t *)calloc(capacity, sizeof(wchar_t));
    if (!buffer) return 0;

    size_t at = 0;
    buffer[at++] = L'"';
    for (size_t i = 0; i < length; ++i) {
        wchar_t c = value[i];
        // The caller supplies a resolved executable path. A quote is rejected
        // instead of attempting ad-hoc cmdline escaping.
        if (c == L'"') {
            free(buffer);
            return 0;
        }
        buffer[at++] = c;
    }
    buffer[at++] = L'"';
    buffer[at] = L'\0';
    *out = buffer;
    return 1;
}

// Usage: windows-job-runner.exe <claude|codex> <cli.exe> <cwd> <prompt-file|-> <nonce> <binding-file>
// The caller must pass an absolute, allowlisted .exe/.com path and either a
// prompt file already bound to the runner nonce or '-' to consume the
// prevalidated handoff bytes from this helper's inherited stdin. In stdin
// mode the helper never reopens a handoff path. No shell or .cmd/.bat is used.
int wmain(int argc, wchar_t **argv) {
#ifndef BRAIN_MUSCLE_NATIVE_RUNNER_VERIFIED
    // This source is a design boundary only. It must not execute a CLI until
    // the helper has been built and its Job/TTY/lock integration verified.
    (void)argc;
    (void)argv;
    return fail(L"native runner is not built with the verified integration", ERROR_NOT_SUPPORTED);
#else
    if (argc != 7) {
        fwprintf(stderr, L"usage: windows-job-runner.exe <claude|codex> <cli.exe> <cwd> <prompt-file|-> <nonce> <binding-file>\n");
        return 2;
    }


    const wchar_t *provider = argv[1];
    wchar_t *cli = argv[2];
    wchar_t *cwd = argv[3];
    wchar_t *prompt = argv[4];
    wchar_t *nonce = argv[5];
    wchar_t *binding = argv[6];
    wchar_t *quoted_cli = NULL;
    wchar_t command_line[32768];
    HANDLE job = NULL;
    HANDLE process = NULL;
    HANDLE thread = NULL;
    HANDLE prompt_file = NULL;
    int prompt_file_owned = 0;
    HANDLE prompt_child = NULL;
    HANDLE std_out = NULL;
    HANDLE std_err = NULL;
    HANDLE std_out_source = NULL;
    HANDLE std_err_source = NULL;
    SIZE_T attribute_size = 0;
    LPPROC_THREAD_ATTRIBUTE_LIST attributes = NULL;
    int exit_result = 1;
    PROCESS_INFORMATION pi;
    STARTUPINFOEXW si;
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits;
    DWORD exit_code = 1;

    ZeroMemory(&pi, sizeof(pi));
    ZeroMemory(&si, sizeof(si));
    ZeroMemory(&limits, sizeof(limits));
    si.StartupInfo.cb = sizeof(si);

    int prompt_from_stdin = wcscmp(prompt, L"-") == 0;
    if ((wcscmp(provider, L"claude") != 0 && wcscmp(provider, L"codex") != 0) ||
        !valid_absolute_path(cli, 0) || !no_reparse_ancestors(cli) || !allowed_cli_extension(cli) ||
        !allowed_provider_binary(provider, cli) || !valid_nonce(nonce) ||
        (GetFileAttributesW(cli) & FILE_ATTRIBUTE_DIRECTORY) != 0 ||
        !valid_absolute_path(cwd, FILE_ATTRIBUTE_DIRECTORY) || !no_reparse_ancestors(cwd) ||
        (!prompt_from_stdin && (!valid_absolute_path(prompt, 0) || !no_reparse_ancestors(prompt))) ||
        !valid_binding_path(binding, nonce) ||
        (!prompt_from_stdin && (GetFileAttributesW(prompt) & FILE_ATTRIBUTE_DIRECTORY) != 0)) {
        return fail(L"provider, executable, cwd, or prompt path is invalid", ERROR_INVALID_PARAMETER);
    }

    int parent_job = process_is_in_existing_job();
    if (parent_job != 0) {
        return fail(L"caller is already in a Job Object", parent_job < 0 ? GetLastError() : ERROR_ACCESS_DENIED);
    }

    if (!quote_arg(cli, &quoted_cli)) {
        free(quoted_cli);
        return fail(L"argument allocation failed", ERROR_NOT_ENOUGH_MEMORY);
    }
    const wchar_t *arguments = wcscmp(provider, L"claude") == 0 ? L" -p" : L" exec -";
    if (_snwprintf_s(command_line, _countof(command_line), _TRUNCATE,
                     L"%ls%ls", quoted_cli, arguments) < 0) {
        free(quoted_cli);
        return fail(L"command line is too long", ERROR_BUFFER_OVERFLOW);
    }
    free(quoted_cli);

    if (prompt_from_stdin) {
        prompt_file = GetStdHandle(STD_INPUT_HANDLE);
        if (!prompt_file || prompt_file == INVALID_HANDLE_VALUE) {
            prompt_file = NULL;
            return fail(L"prevalidated handoff stdin is unavailable", ERROR_INVALID_HANDLE);
        }
    } else {
        prompt_file = CreateFileW(prompt, GENERIC_READ, FILE_SHARE_READ, NULL,
                                  OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
        if (prompt_file == INVALID_HANDLE_VALUE) {
            prompt_file = NULL;
            return fail(L"prompt file could not be opened", GetLastError());
        }
        prompt_file_owned = 1;
    }

    std_out_source = GetStdHandle(STD_OUTPUT_HANDLE);
    std_err_source = GetStdHandle(STD_ERROR_HANDLE);
    if (!std_out_source || std_out_source == INVALID_HANDLE_VALUE ||
        !std_err_source || std_err_source == INVALID_HANDLE_VALUE ||
        (!prompt_from_stdin && !SetHandleInformation(prompt_file, HANDLE_FLAG_INHERIT, 0)) ||
        !DuplicateHandle(GetCurrentProcess(), prompt_file, GetCurrentProcess(),
                         &prompt_child, 0, TRUE, DUPLICATE_SAME_ACCESS) ||
        !DuplicateHandle(GetCurrentProcess(), std_out_source, GetCurrentProcess(),
                         &std_out, 0, TRUE, DUPLICATE_SAME_ACCESS) ||
        !DuplicateHandle(GetCurrentProcess(), std_err_source, GetCurrentProcess(),
                         &std_err, 0, TRUE, DUPLICATE_SAME_ACCESS)) {
        close_handle(&std_out);
        close_handle(&std_err);
        close_handle(&prompt_child);
        if (prompt_file_owned) close_handle(&prompt_file);
        return fail(L"standard handles are not inheritable", GetLastError());
    }

    job = CreateJobObjectW(NULL, NULL);
    if (!job) {
        DWORD error = GetLastError();
        close_handle(&prompt_child);
        if (prompt_file_owned) close_handle(&prompt_file);
        close_handle(&std_out);
        close_handle(&std_err);
        return fail(L"CreateJobObject failed", error);
    }

    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation,
                                 &limits, sizeof(limits))) {
        DWORD error = GetLastError();
        close_handle(&job);
        close_handle(&prompt_child);
        close_handle(&std_out);
        close_handle(&std_err);
        if (prompt_file_owned) close_handle(&prompt_file);
        return fail(L"SetInformationJobObject failed", error);
    }

    int breakaway = is_job_limit_breakaway(job);
    if (breakaway < 0 || breakaway > 0) {
        close_handle(&job);
        close_handle(&prompt_child);
        close_handle(&std_out);
        close_handle(&std_err);
        if (prompt_file_owned) close_handle(&prompt_file);
        return fail(L"breakaway policy is not acceptable", ERROR_ACCESS_DENIED);
    }

    si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    si.StartupInfo.hStdInput = prompt_child;
    si.StartupInfo.hStdOutput = std_out;
    si.StartupInfo.hStdError = std_err;

    InitializeProcThreadAttributeList(NULL, 1, 0, &attribute_size);
    attributes = (LPPROC_THREAD_ATTRIBUTE_LIST)HeapAlloc(GetProcessHeap(), 0, attribute_size);
    if (!attributes || !InitializeProcThreadAttributeList(attributes, 1, 0, &attribute_size)) {
        if (attributes) HeapFree(GetProcessHeap(), 0, attributes);
        close_handle(&job);
        close_handle(&prompt_child);
        if (prompt_file_owned) close_handle(&prompt_file);
        close_handle(&std_out);
        close_handle(&std_err);
        return fail(L"process attribute initialization failed", GetLastError());
    }
    HANDLE inherited_handles[3] = { prompt_child, std_out, std_err };
    if (!UpdateProcThreadAttribute(attributes, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
                                   inherited_handles, sizeof(inherited_handles), NULL, NULL)) {
        DeleteProcThreadAttributeList(attributes);
        HeapFree(GetProcessHeap(), 0, attributes);
        close_handle(&job);
        close_handle(&prompt_child);
        if (prompt_file_owned) close_handle(&prompt_file);
        close_handle(&std_out);
        close_handle(&std_err);
        return fail(L"process handle whitelist failed", GetLastError());
    }
    si.StartupInfo.cb = sizeof(si);
    si.lpAttributeList = attributes;

    // CREATE_SUSPENDED is required so no child can escape before assignment.
    DWORD flags = CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED;
    flags |= EXTENDED_STARTUPINFO_PRESENT;
    if (!CreateProcessW(cli, command_line, NULL, NULL, TRUE, flags, NULL, cwd,
                        (LPSTARTUPINFOW)&si, &pi)) {
        DWORD error = GetLastError();
        close_handle(&job);
        close_handle(&prompt_child);
        if (prompt_file_owned) close_handle(&prompt_file);
        close_handle(&std_out);
        close_handle(&std_err);
        DeleteProcThreadAttributeList(attributes);
        HeapFree(GetProcessHeap(), 0, attributes);
        return fail(L"CreateProcessW failed", error);
    }
    if (prompt_file_owned) close_handle(&prompt_file);
    close_handle(&prompt_child);
    close_handle(&std_out);
    close_handle(&std_err);
    DeleteProcThreadAttributeList(attributes);
    HeapFree(GetProcessHeap(), 0, attributes);
    process = pi.hProcess;
    thread = pi.hThread;

    if (!AssignProcessToJobObject(job, process)) {
        DWORD error = GetLastError();
        TerminateProcess(process, 1);
        wait_for_process_exit(process, 10U * 1000U);
        close_handle(&thread);
        close_handle(&process);
        close_handle(&job);
        return fail(L"AssignProcessToJobObject failed", error);
    }

    // A newly created suspended process must report one resumed suspend count.
    // Treat any other result as failure; continuing would make the lifecycle
    // proof below observe a process that was never actually started.
    if (ResumeThread(thread) != 1) {
        DWORD error = GetLastError();
        terminate_and_drain(job, process, 10U * 1000U);
        close_handle(&thread);
        close_handle(&process);
        close_handle(&job);
        return fail(L"ResumeThread failed", error);
    }

    // Root exit is not completion: children can continue. Require both root
    // exit and an empty Job before reporting success. A bounded wait prevents
    // a stuck CLI from keeping the host hook alive forever.
    const DWORD timeout_ms = 30U * 60U * 1000U;
    ULONGLONG started = GetTickCount64();
    int root_done = 0;
    for (;;) {
        DWORD wait = WaitForSingleObject(process, 250);
        if (wait == WAIT_FAILED) {
            DWORD error = GetLastError();
            terminate_and_drain(job, process, 10U * 1000U);
            close_handle(&thread);
            close_handle(&process);
            close_handle(&job);
            return fail(L"child wait failed", error);
        }
        if (wait == WAIT_OBJECT_0) root_done = 1;
        DWORD active = 0;
        if (root_done && active_processes(job, &active) && active == 0) {
            if (GetExitCodeProcess(process, &exit_code)) exit_result = (int)exit_code;
            else exit_result = 1;
            break;
        }
        if (GetTickCount64() - started >= timeout_ms) {
            // A terminate request is not completion evidence. Drain the Job
            // before closing handles. Any API or drain failure remains a
            // hard failure; the caller must not release its lock.
            if (!terminate_and_drain(job, process, 10U * 1000U)) exit_result = 1;
            exit_result = 1;
            break;
        }
    }
    close_handle(&thread);
    close_handle(&process);
    close_handle(&job); // KILL_ON_JOB_CLOSE applies to any remaining children.
    return exit_result;
#endif
}
