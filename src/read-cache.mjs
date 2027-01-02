import { createHash } from "node:crypto";
import { readdirSync, readFileSync, rmSync, lstatSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { replaceFile } from "./atomic.mjs";
import { ensureDataDir, projectDir } from "./config.mjs";

// 세션 ID를 그대로 경로에 쓰면 '..'로 다른 상태 파일을 지울 수 있어 해시로만 만든다.
const hash = (value) => createHash("sha256").update(value).digest("hex");
const sessionDir = (root, sessionKey) => join(projectDir(root), "state", "reads", sessionKey);
const IDENTITY_FIELDS = ["mtimeNs", "ctimeNs", "size", "dev", "ino"];

// A cache is optional. Do not follow linked or unexpected path components
// below the explicitly selected project root. This precheck is not a race-
// free descriptor-relative filesystem lock.
function cacheDirectoryState(root, sessionKey = null) {
  let path = projectDir(root);
  const children = ["state", "reads"];
  if (sessionKey !== null) children.push(sessionKey);
  try {
    for (const child of [null, ...children]) {
      if (child !== null) path = join(path, child);
      const info = lstatSync(path, { throwIfNoEntry: false });
      if (!info) return "missing";
      if (!info.isDirectory() || info.isSymbolicLink()) return "unsafe";
    }
    return "present";
  } catch { return "unsafe"; }
}

// 같은 구간을 변경 없이 다시 읽으면 true(차단). 차단 직후의 같은 요청은 통과시킨다.
export function checkRepeatRead(root, { sessionId, agentId, file, offset, limit, stat }) {
  const sessionKey = hash(String(sessionId));
  const state = cacheDirectoryState(root, sessionKey);
  if (state === "unsafe") return false;
  const dir = sessionDir(root, sessionKey);
  const path = join(dir, `${hash(JSON.stringify([agentId || "", resolve(file), offset ?? null, limit ?? null]))}.json`);
  let last = null;
  try {
    const info = state === "present" ? lstatSync(path, { throwIfNoEntry: false }) : undefined;
    if (info) {
      if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > 4096) return false;
      try { last = JSON.parse(readFileSync(path, "utf8")); } catch {}
    }
  } catch { return false; }
  // Equal size and mtime alone do not identify unchanged content: editors,
  // restores and atomic replacements can preserve both. Use the metadata
  // already supplied by stat, without reading or hashing the source file.
  // NTFS and other filesystems can report IDs outside Number's exact
  // integer range. BigIntStats also retains nanosecond timestamps. Keep
  // exact decimal strings in JSON instead of rounding them to Number.
  const fields = IDENTITY_FIELDS;
  const complete = fields.every((key) => typeof stat[key] === "bigint");
  const identity = complete ? Object.fromEntries(fields.map((key) => [key, String(stat[key])])) : null;
  // Numeric/legacy and incomplete records are cache misses, never a denial.
  const denied = complete && last?.identityVersion === 2 && last.denied === false
    && fields.every((key) => last.identity?.[key] === identity[key]);
  // Existing cache directories need no recursive mkdir on every hit. Check
  // again after creation and continue maintaining the project ignore marker.
  if (state !== "present" || !existsSync(join(projectDir(root), ".gitignore"))) {
    ensureDataDir(root, "state", "reads", sessionKey);
    if (cacheDirectoryState(root, sessionKey) !== "present") return false;
  }
  replaceFile(path, JSON.stringify({ identityVersion: 2, identity, denied }), 0o600);
  return denied;
}

export function clearReads(root, sessionId) {
  if (cacheDirectoryState(root) !== "present") return;
  const sessionKey = hash(String(sessionId));
  if (cacheDirectoryState(root, sessionKey) === "present") {
    rmSync(sessionDir(root, sessionKey), { recursive: true, force: true });
  }
  // Remove only stale directories with this cache's hashed session naming.
  // Do not follow symbolic links or delete unrelated entries in the cache.
  const base = join(projectDir(root), "state", "reads");
  let names = []; try { names = readdirSync(base); } catch {}
  const now = Date.now();
  for (const name of names) {
    if (!/^[0-9a-f]{64}$/.test(name)) continue;
    try {
      const path = join(base, name);
      const info = lstatSync(path);
      if (info.isDirectory() && !info.isSymbolicLink() && now - info.mtimeMs > 7 * 86400000) {
        rmSync(path, { recursive: true, force: true });
      }
    } catch {}
  }
}
