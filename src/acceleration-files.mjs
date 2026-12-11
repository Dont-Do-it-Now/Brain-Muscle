import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function inside(root, target) {
  const value = relative(root, target);
  return value === "" || (value !== ".." && !value.startsWith(`..${requireSeparator()}`) && !isAbsolute(value));
}

function requireSeparator() { return process.platform === "win32" ? "\\" : "/"; }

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
  const relativeTarget = relative(root, target);
  if (relativeTarget === ".git" || relativeTarget.startsWith(`.git${requireSeparator()}`)) throw new Error(".git 내부는 사용할 수 없습니다.");
  if (existsSync(target)) {
    const stat = lstatSync(target);
    const real = realpathSync(target);
    if (stat.isSymbolicLink() && !inside(root, real)) throw new Error(`workspace 밖으로 연결된 symlink입니다: ${input}`);
    if (!inside(root, real)) throw new Error(`실제 대상이 workspace 밖입니다: ${input}`);
  } else if (!allowMissing) {
    throw new Error(`파일을 찾을 수 없습니다: ${input}`);
  } else if (!inside(root, realExistingParent(target))) {
    throw new Error(`생성 대상의 부모가 workspace 밖입니다: ${input}`);
  }
  return target;
}

export function readWorkspaceText(cwd, input) {
  const path = resolveWorkspacePath(cwd, input);
  const data = readFileSync(path);
  for (let index = 0; index < Math.min(data.length, 8192); index += 1) if (data[index] === 0) return { path, binary: true, text: null, bom: false, crlf: false };
  try {
    const bom = data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf;
    const decoded = decoder.decode(data);
    const text = bom && !decoded.startsWith("\uFEFF") ? `\uFEFF${decoded}` : decoded;
    return { path, binary: false, text, bom, crlf: text.includes("\r\n") };
  } catch (error) {
    throw new Error(`UTF-8로 읽을 수 없는 파일입니다: ${input} (${error.message})`);
  }
}

export function clipUtf8(text, maxChars = 8800) {
  const value = String(text ?? "");
  const marker = "\n[BM] output clipped";
  if (Buffer.byteLength(value, "utf8") <= maxChars) return { text: value, clipped: false, bytes: Buffer.byteLength(value, "utf8") };
  const budget = Math.max(0, maxChars - Buffer.byteLength(marker, "utf8"));
  let end = Math.min(value.length, budget);
  while (end > 0 && Buffer.byteLength(value.slice(0, end), "utf8") > budget) end -= 1;
  const clipped = `${value.slice(0, end)}${marker}`;
  return { text: clipped, clipped: true, bytes: Buffer.byteLength(clipped, "utf8") };
}

export function walkWorkspace(cwd, { maxFiles = 2000 } = {}) {
  const root = realpathSync(resolve(cwd));
  const ignored = new Set([".git", "node_modules", "dist", "build", "out", "target", ".cache", "coverage", "__pycache__", ".venv"]);
  const files = [];
  const visit = (directory) => {
    if (files.length >= maxFiles) return;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (ignored.has(entry.name)) continue;
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) files.push(path);
      if (files.length >= maxFiles) return;
    }
  };
  visit(root);
  return files;
}
