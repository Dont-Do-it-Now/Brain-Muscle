import childProcess from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(projectRoot, "native", "windows-transcript-reader.c");
const nativeDir = path.join(projectRoot, "native");
const output = path.join(nativeDir, "windows-transcript-reader.exe");
const metadata = path.join(nativeDir, "windows-transcript-reader.build.json");

if (process.platform !== "win32") {
  throw new Error("[brain-muscle] Windows native reader는 Windows에서만 빌드할 수 있습니다. 일반 빌드는 npm run build를 사용하세요.");
}
if (!fs.existsSync(source)) {
  throw new Error(`[brain-muscle] native 소스가 없습니다: ${source}`);
}

function findCompiler() {
  for (const name of ["cl.exe", "clang-cl.exe"]) {
    try {
      const result = childProcess.execFileSync("where.exe", [name], { encoding: "utf8" });
      const first = result.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
      if (first) return first;
    } catch {
      // 다음 지원 컴파일러를 확인한다.
    }
  }
  return null;
}

const compiler = findCompiler();
if (!compiler) {
  throw new Error(
    "[brain-muscle] Windows C 컴파일러를 찾지 못했습니다. Visual Studio Build Tools의 Desktop development with C++(MSVC) 또는 LLVM/clang-cl을 설치하고 Developer PowerShell에서 다시 실행하세요.",
  );
}

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

// 같은 디렉터리의 임시 파일을 사용해 성공 시 rename/copy 경계를 유지한다.
const tempDir = fs.mkdtempSync(path.join(nativeDir, ".windows-transcript-reader-"));
const objectFile = path.join(tempDir, "windows-transcript-reader.obj");
const tempOutput = path.join(tempDir, "windows-transcript-reader.exe");
try {
  const result = childProcess.spawnSync(compiler, [
    "/nologo",
    "/O2",
    "/MT",
    "/W4",
    "/DUNICODE",
    "/D_UNICODE",
    source,
    `/Fo${objectFile}`,
    `/Fe${tempOutput}`,
    "/link",
    "advapi32.lib",
    "/SUBSYSTEM:CONSOLE",
  ], { cwd: projectRoot, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`[brain-muscle] native reader 컴파일 실패(exit ${result.status ?? "unknown"})`);
  }
  if (!fs.existsSync(tempOutput)) {
    throw new Error(`[brain-muscle] 컴파일러가 임시 산출물을 만들지 않았습니다: ${tempOutput}`);
  }
  // 컴파일이 완전히 성공한 뒤에만 기존 exe를 갱신한다. 실패 시 기존 파일은 보존된다.
  fs.copyFileSync(tempOutput, output);
  fs.writeFileSync(metadata, JSON.stringify({
    schema_version: 1,
    source_sha256: sha256(source),
    exe_sha256: sha256(output),
  }, null, 2) + "\n", "utf8");
  console.log(`[brain-muscle] Windows native reader 생성: ${output}`);
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
