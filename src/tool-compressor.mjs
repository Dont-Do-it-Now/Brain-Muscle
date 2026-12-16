import { createHash } from "node:crypto";

const PROTECTED = /(?:error|warning|failed|failure|exception|panic|traceback|stack trace|fatal|assert|diff --|@@ |^\s*(?:at |PS [^>]+>|[$>#]))/i;
const PROCESSORS = [
  { name: "git", pattern: /\bgit\s+(?:log|status|diff|show)\b/i },
  { name: "test", pattern: /\b(?:npm|pnpm|yarn|cargo|dotnet|pytest|vitest|jest)\s+(?:test|run\s+test|build)\b/i },
  { name: "package", pattern: /\b(?:npm|pnpm|yarn|pip|cargo)\s+(?:install|ci|build)\b/i },
  { name: "directory", pattern: /\b(?:dir|ls|find|tree)\b/i },
];

function bytes(value) { return Buffer.byteLength(value, "utf8"); }
function estimatedTokens(value) { return Math.ceil(bytes(value) / 4); }
function recoveryHash(value) { return `sha256:${createHash("sha256").update(value).digest("hex")}`; }
function protectedLine(line) { return PROTECTED.test(line); }
function commandProcessor(command = "") { return PROCESSORS.find((item) => item.pattern.test(command))?.name || "generic"; }

function normalizeLine(line) {
  return line.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "").replace(/\r/g, "").replace(/[ \t]+$/g, "");
}

function compactLines(input, processor, { intent = "", sessionFiles = [] } = {}) {
  const lines = input.replace(/^\uFEFF/, "").split(/\r?\n/).map(normalizeLine);
  const output = []; let previous = null; let duplicateCount = 0; let blankCount = 0; let inCode = false;
  let collapsed = 0; const intentTerms = String(intent).toLowerCase().split(/\s+/).filter((term) => term.length > 2);
  for (const line of lines) {
    if (/^\s*```/.test(line)) { inCode = !inCode; output.push(line); previous = line; duplicateCount = 0; blankCount = 0; continue; }
    if (inCode) { output.push(line); previous = line; duplicateCount = 0; blankCount = 0; continue; }
    if (line.trim() === "") { if (++blankCount <= 2) output.push(line); continue; }
    blankCount = 0;
    if (protectedLine(line)) { output.push(line); previous = line; duplicateCount = 0; continue; }
    if ((processor === "test" && /^(?:pass|passed|ok|✓|✔|test\s+\d+)/i.test(line.trim())) || (processor === "package" && /^(?:added|changed|downloaded|progress|fetching|audited)\b/i.test(line.trim()))) {
      if (++collapsed === 1) output.push(`[BM] ${processor} progress details omitted; failures are preserved.`);
      continue;
    }
    if (intentTerms.length && intentTerms.every((term) => !line.toLowerCase().includes(term)) && sessionFiles.length && sessionFiles.every((file) => !line.includes(file))) {
      if (++collapsed === 1) output.push("[BM] low-relevance output omitted; use context search for the indexed original.");
      continue;
    }
    if (line === previous) {
      duplicateCount += 1;
      if (duplicateCount === 3) output.push(`[BM] repeated ${processor} line omitted: ${line}`);
      continue;
    }
    duplicateCount = 0; previous = line; output.push(line);
  }
  return output.join("\n");
}

function boundedOutput(value, maxChars) {
  if (!Number.isInteger(maxChars) || maxChars < 500 || value.length <= maxChars) return value;
  const head = Math.floor(maxChars * 0.65); const tail = maxChars - head;
  return `${value.slice(0, head)}\n[BM] output clipped; use the recovery handle or context search for omitted content.\n${value.slice(-tail)}`;
}

export function compressToolOutput(input, { command = "", maxChars = 8800, protectedInput = false, intent = "", sessionFiles = [] } = {}) {
  if (typeof input !== "string") return { output: input, changed: false, originalBytes: 0, outputBytes: 0, estimatedOriginalTokens: 0, estimatedOutputTokens: 0, savedEstimatedTokens: 0, recoveryRequired: false, protectedReasons: ["non-text"] };
  const processor = commandProcessor(command);
  const normalized = compactLines(input, processor, { intent, sessionFiles });
  const output = boundedOutput(normalized, maxChars);
  const originalBytes = bytes(input); const outputBytes = bytes(output);
  const changed = !protectedInput && outputBytes < originalBytes;
  return {
    output: changed ? output : input,
    changed,
    processor,
    originalBytes,
    outputBytes: changed ? outputBytes : originalBytes,
    estimatedOriginalTokens: estimatedTokens(input),
    estimatedOutputTokens: estimatedTokens(changed ? output : input),
    savedEstimatedTokens: changed ? estimatedTokens(input) - estimatedTokens(output) : 0,
    recoveryRequired: changed,
    recoveryReference: changed ? recoveryHash(input) : null,
    protectedReasons: protectedInput ? ["protected-input"] : [],
  };
}
