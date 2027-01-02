import { createHash } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, futimesSync, lstatSync, openSync, readFileSync, readSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { replaceFile } from "./atomic.mjs";
import { ensureDataDir, projectDir, projectRoot } from "./config.mjs";
import { redact } from "./redact.mjs";
import { compressToolOutput } from "./tool-compressor.mjs";

export function measureCompression(input, options) {
  const { output, processor, omittedLines, changed, originalBytes, outputBytes, estimatedOriginalTokens, estimatedOutputTokens } = compressToolOutput(input, options);
  const savedEstimatedTokens = estimatedOriginalTokens - estimatedOutputTokens;
  return {
    output, processor, omittedLines, changed, originalBytes,
    compressedBytes: outputBytes,
    savedBytes: originalBytes - outputBytes,
    originalEstimatedTokens: estimatedOriginalTokens,
    compressedEstimatedTokens: estimatedOutputTokens,
    savedEstimatedTokens,
    byteReduction: originalBytes ? (originalBytes - outputBytes) / originalBytes : 0,
    estimatedTokenReduction: estimatedOriginalTokens ? savedEstimatedTokens / estimatedOriginalTokens : 0,
  };
}
// A content-addressed name and byte length are not enough to prove that an
// existing recovery object still holds its original bytes. Compare against
// the known redacted data, using bounded scratch space rather than loading a
// second full payload. Never refresh a symlink or shared hard-link target.
function sameRecoveryObject(before, after) {
  return after?.isFile() && after.nlink === 1n && before.dev === after.dev &&
    before.ino === after.ino && before.size === after.size &&
    before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs;
}
function refreshVerifiedOriginal(path, data) {
  const info = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!info?.isFile() || info.nlink !== 1n || info.size !== BigInt(data.length)) return false;
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (error) {
    if (["ENOENT", "ENOTDIR", "ELOOP", "ENXIO"].includes(error.code)) return false;
    throw error;
  }
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (!sameRecoveryObject(info, opened)) return false;
    const scratch = Buffer.allocUnsafe(Math.min(data.length, 64 * 1024));
    for (let offset = 0; offset < data.length;) {
      const count = readSync(fd, scratch, 0, Math.min(scratch.length, data.length - offset), offset);
      if (count === 0 || data.compare(scratch, 0, count, offset, offset + count) !== 0) return false;
      offset += count;
    }
    if (!sameRecoveryObject(opened, fstatSync(fd, { bigint: true })) ||
        !sameRecoveryObject(opened, lstatSync(path, { bigint: true, throwIfNoEntry: false }))) return false;
    const time = new Date();
    // A Windows read-only handle may lack FILE_WRITE_ATTRIBUTES.
    // Preserve the existing path timestamp operation after the identity
    // check; neither this check nor the POSIX fd refresh is a lock.
    if (process.platform === "win32") utimesSync(path, time, time);
    else futimesSync(fd, time, time);
    return true;
  } finally {
    closeSync(fd);
  }
}

// 원문을 SHA-256 이름으로 한 번만 저장한다.
// hook으로 들어오는 Bash·MCP 출력은 가려지지 않은 원문이므로 디스크에 쓰기 전에 비밀값을 가린다.
// 해시는 저장한 내용 기준이라 recover의 무결성 검증과 맞는다.
export function storeOriginal(input, root = projectRoot()) {
  const data = Buffer.from(redact(input), "utf8");
  const hash = createHash("sha256").update(data).digest("hex");
  const path = join(ensureDataDir(root, "recovery"), hash);
  if (!refreshVerifiedOriginal(path, data)) replaceFile(path, data);
  return { path, reference: `sha256:${hash}` };
}
export function compressAndStore(input, root = projectRoot(), { minSavedBytes = 1, ...options } = {}) {
  const measurement = measureCompression(input, options);
  if (!measurement.changed || measurement.savedBytes < minSavedBytes) return { ...measurement, output: input, changed: false };
  return { ...measurement, ...storeOriginal(input, root) };
}
export function recover(reference, root = projectRoot()) {
  const hash = reference.replace(/^sha256:/, "");
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error("복구 참조가 올바른 SHA-256 형식이 아닙니다.");
  const path = join(projectDir(root), "recovery", hash);
  if (!existsSync(path)) throw new Error("복구 원문을 찾을 수 없습니다.");
  const value = readFileSync(path); if (createHash("sha256").update(value).digest("hex") !== hash) throw new Error("복구 원문 무결성 검증에 실패했습니다.");
  return value.toString("utf8");
}
