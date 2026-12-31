import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, utimesSync } from "node:fs";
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
// 원문을 SHA-256 이름으로 한 번만 저장한다.
// hook으로 들어오는 Bash·MCP 출력은 가려지지 않은 원문이므로 디스크에 쓰기 전에 비밀값을 가린다.
// 해시는 저장한 내용 기준이라 recover의 무결성 검증과 맞는다.
export function storeOriginal(input, root = projectRoot()) {
  const data = Buffer.from(redact(input), "utf8");
  const hash = createHash("sha256").update(data).digest("hex");
  const path = join(ensureDataDir(root, "recovery"), hash);
  if (statSync(path, { throwIfNoEntry: false })?.size !== data.length) replaceFile(path, data);
  else { const time = new Date(); utimesSync(path, time, time); }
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
