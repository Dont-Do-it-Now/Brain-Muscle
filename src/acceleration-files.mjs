import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const IGNORED = new Set([".git", ".bm", ".omc", "node_modules", "dist", "build", "out", "target", ".cache", "coverage", "__pycache__", ".venv", ".next", ".nuxt", ".turbo", ".pytest_cache"]);
export const MAX_FILES = 20000;
const MAX_SEARCH_BYTES = 8 * 1024 * 1024;

function inside(root, target) {
  const value = relative(root, target);
  return value === "" || (value !== ".." && !value.startsWith(`..${sep}`) && !isAbsolute(value));
}

function realExistingParent(target) {
  let current = target;
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) return current;
    current = parent;
  }
  return realpathSync(current);
}

export function resolveWorkspacePath(cwd, input, { allowMissing = false } = {}) {
  if (typeof cwd !== "string" || !cwd.trim()) throw new Error("workspace cwd가 필요합니다.");
  if (typeof input !== "string" || !input.trim()) throw new Error("workspace 경로가 필요합니다.");
  const root = realpathSync(resolve(cwd));
  const target = resolve(root, input);
  if (!inside(root, target)) throw new Error(`workspace 밖의 경로는 사용할 수 없습니다: ${input}`);
  const inGit = (path) => relative(root, path).split(sep)[0].toLowerCase() === ".git";
  if (inGit(target)) throw new Error(".git 내부는 사용할 수 없습니다.");
  if (existsSync(target)) {
    const real = realpathSync(target);
    if (!inside(root, real)) throw new Error(`실제 대상이 workspace 밖입니다: ${input}`);
    if (inGit(real)) throw new Error(".git 내부는 사용할 수 없습니다.");
    return real;
  }
  if (!allowMissing) throw new Error(`파일을 찾을 수 없습니다: ${input}`);
  if (!inside(root, realExistingParent(target))) throw new Error(`생성 대상의 부모가 workspace 밖입니다: ${input}`);
  return target;
}

export function isBinary(data) { return data.subarray(0, 8192).includes(0); }
export function decodeText(data) { return decoder.decode(data); }

export function readWorkspaceText(cwd, input) {
  const path = resolveWorkspacePath(cwd, input);
  const data = readFileSync(path);
  if (isBinary(data)) return { path, binary: true, text: null, crlf: false };
  try {
    const text = decodeText(data);
    return { path, binary: false, text, crlf: text.includes("\r\n") };
  } catch (error) {
    throw new Error(`UTF-8로 읽을 수 없는 파일입니다: ${input} (${error.message})`);
  }
}

// walkWorkspace가 찾은 파일 전용. 버퍼 하나를 다시 쓰므로 반환값은 다음 호출 전까지만 유효하다.
let shared = Buffer.allocUnsafe(64 * 1024);
export function readForSearch(path) {
  let fd;
  try { fd = openSync(path, "r"); } catch { return null; }
  try {
    const { size } = fstatSync(fd);
    if (size > MAX_SEARCH_BYTES) return null;
    if (size > shared.length) shared = Buffer.allocUnsafe(Math.min(MAX_SEARCH_BYTES, size * 2));
    let length = 0;
    while (length < size) { const count = readSync(fd, shared, length, size - length, null); if (!count) break; length += count; }
    return shared.subarray(0, length);
  } catch { return null; } finally { closeSync(fd); }
}

export function clipUtf8(text, maxBytes = 8800) {
  const value = String(text ?? "");
  maxBytes = Math.max(0, Math.floor(maxBytes));
  const longMarker = "\n[BM] output clipped";
  // For tiny per-item budgets the caller still has clipped=true. Do not
  // spend more than the budget on the marker itself; retain a useful prefix.
  const marker = maxBytes >= Buffer.byteLength(longMarker, "utf8") ? longMarker : "";
  const size = Buffer.byteLength(value, "utf8");
  if (size <= maxBytes) return { text: value, clipped: false, bytes: size };
  const budget = Math.max(0, maxBytes - Buffer.byteLength(marker, "utf8"));
  const data = Buffer.from(value.slice(0, budget), "utf8");
  let end = Math.min(data.length, budget);
  while (end > 0 && end < data.length && (data[end] & 0xc0) === 0x80) end -= 1; // 글자 중간에서 자르지 않는다.
  const clipped = `${data.toString("utf8", 0, end)}${marker}`;
  return { text: clipped, clipped: true, bytes: Buffer.byteLength(clipped, "utf8") };
}

// symlink는 따라가지 않으므로 결과는 모두 workspace 안의 실제 파일이다.
export function walkWorkspace(cwd, { maxFiles = MAX_FILES } = {}) {
  const files = [];
  const pending = [realpathSync(resolve(cwd))];
  while (pending.length) {
    const directory = pending.pop();
    let entries;
    try { entries = readdirSync(directory, { withFileTypes: true }); } catch { continue; }
    const folders = [];
    for (const entry of entries) {
      if (entry.isDirectory()) { if (!IGNORED.has(entry.name)) folders.push(join(directory, entry.name)); }
      else if (entry.isFile()) {
        if (files.length >= maxFiles) return { files, truncated: true };
        files.push(join(directory, entry.name));
      }
    }
    pending.push(...folders.reverse());
  }
  return { files, truncated: false };
}
