import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(projectRoot, "dist");
const target = path.join(projectRoot, "plugins", "brain-muscle", "dist");
const manifestPath = path.join(projectRoot, "plugins", "brain-muscle", ".brain-muscle-package.json");
const nativeSource = path.join(projectRoot, "native", "windows-transcript-reader.exe");
const nativeMetadata = path.join(projectRoot, "native", "windows-transcript-reader.build.json");
const nativeRelative = path.join("native", "windows-transcript-reader.exe");
const runnerSource = path.join(projectRoot, "scripts", "auto-runner.mjs");
const runnerRelative = path.join("scripts", "auto-runner.mjs");
const runnerDependencySource = path.join(projectRoot, "plugins", "brain-muscle", "scripts", "runner-model-options.mjs");
const runnerDependencyRelative = path.join("plugins", "brain-muscle", "scripts", "runner-model-options.mjs");

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function hasVerifiedNativeBuild() {
  if (!fs.existsSync(nativeSource) || !fs.existsSync(nativeMetadata)) return false;
  try {
    const metadata = JSON.parse(fs.readFileSync(nativeMetadata, "utf8"));
    return metadata.schema_version === 1 &&
      typeof metadata.source_sha256 === "string" &&
      typeof metadata.exe_sha256 === "string" &&
      metadata.source_sha256 === sha256(path.join(projectRoot, "native", "windows-transcript-reader.c")) &&
      metadata.exe_sha256 === sha256(nativeSource);
  } catch {
    return false;
  }
}

function filesIn(dir, prefix = "") {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const relative = path.join(prefix, entry.name);
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`[brain-muscle] symlink/reparse 파일은 패키징하지 않습니다: ${relative}`);
    if (entry.isDirectory()) return filesIn(full, relative);
    return [relative];
  });
}

function validateRelative(relative) {
  if (typeof relative !== "string" || !relative || path.isAbsolute(relative) || path.win32.isAbsolute(relative)) {
    throw new Error(`[brain-muscle] manifest 경로가 상대경로가 아닙니다: ${String(relative)}`);
  }
  const parts = relative.split(/[\\/]+/);
  if (parts.some((part) => !part || part === "." || part === "..")) {
    throw new Error(`[brain-muscle] manifest 경로에 허용되지 않은 경로 성분이 있습니다: ${relative}`);
  }
}

function rejectUnsafePath(root, relative, label) {
  validateRelative(relative);
  const candidate = path.resolve(root, relative);
  const outside = path.relative(path.resolve(root), candidate);
  if (outside === "" || outside === ".." || outside.startsWith(`..${path.sep}`) || path.isAbsolute(outside)) {
    throw new Error(`[brain-muscle] ${label}이 root 밖을 가리킵니다: ${relative}`);
  }
  let current = path.resolve(root);
  for (const part of relative.split(/[\\/]+/)) {
    current = path.join(current, part);
    if (fs.existsSync(current)) rejectLink(current, `${label} 경로 성분 ${part}`);
  }
}

function rejectLink(file, label) {
  if (fs.lstatSync(file).isSymbolicLink()) {
    throw new Error(`[brain-muscle] ${label}이 symlink/reparse 경로입니다. 기존 파일을 보존하고 중단합니다.`);
  }
}

if (!fs.existsSync(source)) {
  throw new Error("[brain-muscle] dist가 없습니다. TypeScript 빌드가 먼저 완료되어야 합니다.");
}
rejectLink(source, "source dist");

if (fs.existsSync(target) && !fs.existsSync(manifestPath)) {
  throw new Error("[brain-muscle] plugin dist가 소유권 manifest 없이 이미 존재합니다. 기존 파일을 덮어쓰지 않습니다.");
}
if (fs.existsSync(target)) rejectLink(target, "target dist");
if (fs.existsSync(manifestPath)) rejectLink(manifestPath, "패키징 manifest");

const owned = fs.existsSync(manifestPath)
  ? JSON.parse(fs.readFileSync(manifestPath, "utf8"))
  : { schema_version: 1, files: [] };
if (owned.schema_version !== 1 || !Array.isArray(owned.files)) {
  throw new Error("[brain-muscle] plugin 패키징 manifest가 유효하지 않습니다. 기존 파일을 보존합니다.");
}

const sourceFiles = filesIn(source);
// Native helper는 별도 Windows 빌드가 성공한 경우에만 패키징한다.
// 소스만 있는 상태에서는 기본 패키징을 실패시키거나 비활성 기능을 가장하지 않는다.
const verifiedNative = hasVerifiedNativeBuild();
if (fs.existsSync(nativeSource) && !verifiedNative) {
  console.warn("[brain-muscle] native reader는 성공한 빌드 metadata가 없어 plugin에 포함하지 않습니다.");
}
const packageFiles = verifiedNative
  ? [...sourceFiles, runnerRelative, runnerDependencyRelative, nativeRelative]
  : [...sourceFiles, runnerRelative, runnerDependencyRelative];
sourceFiles.forEach((relative) => rejectUnsafePath(source, relative, "source 파일"));
rejectLink(runnerSource, "auto runner");
rejectLink(runnerDependencySource, "runner 의존 파일");
if (fs.existsSync(nativeSource)) rejectLink(nativeSource, "native reader");
owned.files.forEach((relative) => validateRelative(relative));
const ownedFiles = new Set(owned.files);
const staleFiles = owned.files.filter((relative) => !packageFiles.includes(relative) && fs.existsSync(path.join(target, relative)));
if (staleFiles.length > 0) {
  throw new Error(`[brain-muscle] 이전에 관리하던 stale 파일을 자동 삭제하지 않습니다. 수동 확인 필요: ${staleFiles.join(", ")}`);
}
for (const relative of packageFiles) {
  rejectUnsafePath(target, relative, "target 파일");
  const destination = path.join(target, relative);
  if (fs.existsSync(destination)) rejectLink(destination, `target 파일 ${relative}`);
  if (fs.existsSync(destination) && !ownedFiles.has(relative)) {
    throw new Error(`[brain-muscle] 소유권이 없는 plugin 파일을 덮어쓰지 않습니다: ${relative}`);
  }
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const sourceFile = relative === nativeRelative
    ? nativeSource
    : relative === runnerRelative
      ? runnerSource
      : relative === runnerDependencyRelative
        ? runnerDependencySource
        : path.join(source, relative);
  fs.copyFileSync(sourceFile, destination);
}

fs.mkdirSync(target, { recursive: true });
fs.writeFileSync(manifestPath, JSON.stringify({
  schema_version: 1,
  files: [...new Set([...owned.files, ...packageFiles])].sort(),
}, null, 2) + "\n", "utf8");
console.log(`[brain-muscle] plugin CLI 산출물 복사: ${target}`);
