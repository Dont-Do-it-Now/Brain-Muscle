import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { projectDir, projectRoot } from "./config.mjs";

function protectedLine(line, inCode) { return inCode || /^\s*(?:[$>#]|PS [^>]+>)\s/.test(line) || /^\s*(?:at |Error:|Traceback|diff --|@@ )/.test(line); }
export function shrink(input) {
  const lines = input.split(/\r?\n/); let inCode = false; let blank = 0; let previous = null; let repeats = 0; const out = [];
  for (const line of lines) {
    if (/^\s*```/.test(line)) { inCode = !inCode; out.push(line); previous = line; repeats = 0; blank = 0; continue; }
    if (!inCode && line.trim() === "") { if (++blank <= 2) out.push(line); continue; }
    blank = 0;
    if (protectedLine(line, inCode)) { out.push(line); previous = line; repeats = 0; continue; }
    if (!inCode && line === previous) { if (++repeats === 3) out.push(`[BM] repeated line omitted: ${line}`); continue; }
    repeats = 0; previous = line; out.push(line);
  }
  return out.join("\n");
}
function estimatedTokens(value) { return Math.ceil(Buffer.byteLength(value, "utf8") / 4); }
export function measureCompression(input) {
  const output = shrink(input);
  const originalBytes = Buffer.byteLength(input, "utf8");
  const compressedBytes = Buffer.byteLength(output, "utf8");
  const originalEstimatedTokens = estimatedTokens(input);
  const compressedEstimatedTokens = estimatedTokens(output);
  return {
    output,
    changed: output.length < input.length,
    originalBytes,
    compressedBytes,
    savedBytes: originalBytes - compressedBytes,
    originalEstimatedTokens,
    compressedEstimatedTokens,
    savedEstimatedTokens: originalEstimatedTokens - compressedEstimatedTokens,
    byteReduction: originalBytes ? (originalBytes - compressedBytes) / originalBytes : 0,
    estimatedTokenReduction: originalEstimatedTokens ? (originalEstimatedTokens - compressedEstimatedTokens) / originalEstimatedTokens : 0,
  };
}
export function compressAndStore(input, root = projectRoot()) {
  const measurement = measureCompression(input);
  const output = measurement.output;
  if (!measurement.changed) return { output: input, changed: false, ...measurement, output: input };
  const hash = createHash("sha256").update(input).digest("hex");
  const dir = join(projectDir(root), "recovery"); mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, hash), input, { mode: 0o600 });
  return { ...measurement, reference: `sha256:${hash}` };
}
export function recover(reference, root = projectRoot()) {
  const hash = reference.replace(/^sha256:/, "");
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error("복구 참조가 올바른 SHA-256 형식이 아닙니다.");
  const path = join(projectDir(root), "recovery", hash);
  if (!existsSync(path)) throw new Error("복구 원문을 찾을 수 없습니다.");
  const value = readFileSync(path); if (createHash("sha256").update(value).digest("hex") !== hash) throw new Error("복구 원문 무결성 검증에 실패했습니다.");
  return value.toString("utf8");
}
