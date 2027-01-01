#!/usr/bin/env node
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { loadConfig, projectDir, projectRoot } from "../src/config.mjs";
import { readState, recordSession, safeSessionId } from "../src/state.mjs";

const agent = ["claude", "codex", "agy"].includes(process.argv[2]) ? process.argv[2] : "unknown";
const MAX_INPUT = 32 * 1024 * 1024;
let root;

function extractReadTarget(evt) {
  const toolName = String(evt.tool_name || evt.toolCall?.name || evt.tool || "");
  if (/^Read$/i.test(toolName) || /^read_file$/i.test(toolName) || /^view_file$/i.test(toolName)) {
    const args = evt.tool_input || evt.toolCall?.args || {};
    const file = typeof args.file_path === "string" ? args.file_path
      : typeof args.path === "string" ? args.path
        : typeof args.Path === "string" ? args.Path
          : null;
    if (!file) return null;
    const offset = args.offset ?? args.StartLine ?? null;
    const limit = args.limit ?? (args.StartLine != null && args.EndLine != null ? Math.max(0, Number(args.EndLine) - Number(args.StartLine) + 1) : null);
    return { toolName, file, offset, limit };
  }
  return null;
}

function estimateLineCount(file, sizeBytes) {
  if (sizeBytes > 2 * 1024 * 1024) return null;
  try {
    const buf = readFileSync(file);
    let count = 1;
    for (let i = 0; i < buf.length; i += 1) if (buf[i] === 10) count += 1;
    return count;
  } catch { return null; }
}

function denyReadReply(host, reason) {
  if (host === "claude") return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } };
  if (host === "codex") return { decision: "block", reason };
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } };
}

// 개요는 workspace 안의 코드·문서 파일만 만든다. 데이터 파일(.env, json, yaml, 로그)은 내용을 싣지 않는다.
const OUTLINE_EXTS = new Set([".mjs", ".js", ".cjs", ".jsx", ".ts", ".tsx", ".mts", ".cts", ".py", ".go", ".rs", ".java", ".kt", ".cs", ".c", ".h", ".cpp", ".hpp", ".cc", ".rb", ".php", ".swift", ".scala", ".sh", ".ps1", ".vue", ".svelte", ".lua", ".dart", ".md"]);
const OUTLINE_MAX_CHARS = 1500;

async function fileOutline(file) {
  const ext = extname(file).toLowerCase();
  if (!OUTLINE_EXTS.has(ext) || statSync(file).size > 2 * 1024 * 1024) return "";
  const [{ readWorkspaceText }, { outline }] = await Promise.all([import("../src/acceleration-files.mjs"), import("../src/acceleration-core.mjs")]);
  const item = readWorkspaceText(root, realpathSync(file));
  if (item.binary) return "";
  const entries = (ext === ".md"
    ? item.text.split(/\r?\n/).flatMap((line, index) => (/^#{1,6} /.test(line) ? [`${index + 1}: ${line}`] : []))
    : outline(item.text)).map((entry) => entry.slice(0, 120));
  // 넘치면 앞부분만 남기지 않고 파일 전체에서 고르게 뽑는다.
  let text = entries.join("\n");
  for (let step = Math.max(2, Math.ceil(text.length / OUTLINE_MAX_CHARS)); text.length > OUTLINE_MAX_CHARS; step += 1) {
    text = entries.filter((_, index) => index % step === 0).join("\n");
  }
  return text;
}

// 큰 파일을 통째로 읽거나 과도한 줄 수를 한 번에 읽으려 하면 막고, 필요한 구간만 읽게 안내한다.
async function beforeRead(input) {
  const target = extractReadTarget(input);
  if (!target) return null;
  // Hosts can launch a hook outside the user's working directory. Resolve
  // the tool's relative path against the event cwd, not the hook/plugin cwd
  // or the project root (which may be above the working directory).
  target.file = resolve(typeof input.cwd === "string" && input.cwd ? input.cwd : process.cwd(), target.file);
  const context = loadConfig(root).context || {};
  const maxKiB = context.enabled === false ? 0 : Math.max(0, Number(context.maxReadKiB) || 0);
  const maxLines = context.enabled === false ? 0 : Math.max(0, Number(context.maxReadLines) || 0);
  const ignoreExts = Array.isArray(context.readIgnoreExtensions)
    ? context.readIgnoreExtensions.map((ext) => String(ext).toLowerCase())
    : [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".pdf", ".ipynb"];
  const ext = extname(target.file).toLowerCase();
  let stat = null;
  try { stat = statSync(target.file, { bigint: true }); } catch {}
  // Size estimates may use a Number; cache identity must never round 64-bit IDs.
  const size = Number(stat?.size ?? 0n);
  const hasRange = (target.offset !== null && target.offset !== undefined && Number(target.offset) > 0)
    || (target.limit !== null && target.limit !== undefined && Number(target.limit) > 0);
  const exceedsWholeFile = maxKiB > 0 && size > maxKiB * 1024 && !hasRange;
  const exceedsLineLimit = maxKiB > 0 && size > maxKiB * 1024 && maxLines > 0 && target.limit !== null && Number(target.limit) > maxLines;
  if (!ignoreExts.includes(ext) && (exceedsWholeFile || exceedsLineLimit)) {
    const lines = estimateLineCount(target.file, size);
    const lineInfo = lines ? `, 약 ${lines}줄` : "";
    const detail = exceedsLineLimit
      ? `요청한 ${Number(target.limit)}줄이 한도(${maxLines}줄)를 초과했습니다.`
      : `파일 한도(${maxKiB}KiB)를 초과했습니다.`;
    const reason = `[BM] ${Math.round(size / 1024)}KiB${lineInfo} 파일은 통째로 읽지 않습니다. ${detail} Grep/검색으로 위치를 찾은 뒤 offset/limit(${maxLines > 0 ? `최대 ${maxLines}줄` : "필요한 구간"}) 또는 read_slices/quick_outline으로 필요한 구간만 읽으세요.`;
    let symbols = "";
    try { symbols = await fileOutline(target.file); } catch {}
    return denyReadReply(agent, symbols ? `${reason}\n[BM 개요]\n${symbols}` : reason);
  }
  // 변경 없는 구간의 재읽기는 한 번만 막는다. 실패하면 그대로 통과시킨다.
  const readSession = input.session_id || input.sessionId;
  if (agent === "claude" && readSession && context.enabled !== false && context.dedupeReads !== false
    && stat?.isFile() && size >= 2048 && !ignoreExts.includes(ext) && (target.limit == null || Number(target.limit) >= 50)) {
    try {
      const { checkRepeatRead } = await import("../src/read-cache.mjs");
      if (checkRepeatRead(root, { sessionId: readSession, agentId: input.agent_id, file: target.file, offset: target.offset, limit: target.limit, stat })) {
        return denyReadReply(agent, "[BM] 이 구간은 이미 읽었고 변경되지 않았습니다. 앞의 내용을 사용하세요. 내용이 보이지 않거나 Edit에 필요하면 같은 Read를 다시 호출하면 통과됩니다.");
      }
    } catch {}
  }
  return null;
}

// B&M never rewrites the user prompt. 도구 출력만 host별 공식 응답으로 바꾼다.
// Codex는 PostToolUse의 tool output 교체를 지원하지 않으며 decision:"block"이 실패(Script failed/Hook failed)로 처리되므로 통과시킨다.
async function afterTool(input) {
  if (agent === "unknown" || agent === "codex") return null;
  const config = loadConfig(root);
  if (config.context?.enabled === false) return null;
  const compressionCfg = config.context?.compression || {};
  const maxChars = Number.isInteger(compressionCfg.maxChars) && compressionCfg.maxChars >= 500 ? compressionCfg.maxChars : 4000;
  const minSavedBytes = Number.isInteger(compressionCfg.minSavedBytes) && compressionCfg.minSavedBytes >= 0 ? compressionCfg.minSavedBytes : 300;
  const filters = compressionCfg.filters && typeof compressionCfg.filters === "object" ? compressionCfg.filters : {};
  const shouldIndexOriginal = compressionCfg.indexOriginal !== false;

  const toolName = String(input.tool_name || input.toolCall?.name || input.tool || "tool-output");
  const command = String(input.tool_input?.command || input.toolCall?.args?.CommandLine || input.command || "");
  // 모델이 그대로 봐야 하는 것(파일 내용, subagent 보고서)은 자르지 않는다.
  // BM MCP 도구는 이미 크기를 줄인 결과라 다시 자르지 않는다.
  if (/^(Read|Agent|Task|Edit|Write|NotebookEdit|Skill|ToolSearch)$|apply_patch|view_file|read_|brain-muscle/i.test(toolName)) return null;
  if (/^\s*(cd\s+[^;&|]+(&&|;)\s*)?(cat|sed|head|tail|type|Get-Content)\b/i.test(command)) return null;
  let output = input.tool_response ?? input.tool_output ?? input.output ?? input.result;
  if (agent === "agy") {
    if (!/run_command|grep|search/i.test(toolName) || typeof output !== "string") return null;
    // agy는 긴 출력의 가운데를 버리고 전체를 파일에 둔다. 전체를 읽어야 중간의 error 줄을 살린다.
    const file = output.match(/full output in a file at (file:\/\/\S+?\.txt)/)?.[1];
    if (file) { try { output = readFileSync(fileURLToPath(file), "utf8"); } catch {} }
  }

  const [{ compressAndStore }, { writeSpool }] = await Promise.all([import("../src/context.mjs"), import("../src/spool.mjs")]);
  let usedProcessor = "generic";
  let indexedSource = null;
  let recoveryReference = null;
  // Grep 도구는 command가 없어 검색 필터를 고를 이름을 대신 넘긴다.
  const filterCommand = toolName === "Grep" ? "grep" : command;
  const notice = (path) => `\n\n[BM 원문: ${path}]`;
  // 안내문을 더해도 minSavedBytes 이상 줄 때만 바꾼다. 원문 파일명은 sha256(64자)이라 길이를 미리 알 수 있다.
  const noticeBytes = Buffer.byteLength(notice(join(projectDir(root), "recovery", "0".repeat(64))), "utf8");
  function replaceText(value) {
    if (typeof value !== "string") return { value, changed: false };
    // command를 함께 넘겨 명령별 필터(git/test/package/directory)가 실제 hook에서도 동작하게 한다.
    const result = compressAndStore(value, root, { command: filterCommand, maxChars, minSavedBytes: minSavedBytes + noticeBytes, filters });
    if (result.processor) usedProcessor = result.processor;
    if (!result.changed) return { value, changed: false };
    if (shouldIndexOriginal && !indexedSource) indexedSource = { reference: result.reference, label: command || toolName };
    recoveryReference ||= result.reference;
    return { value: `${result.output}${notice(result.path)}`, changed: true };
  }
  function replaceOutput(value) {
    if (typeof value === "string") return replaceText(value);
    if (Array.isArray(value)) {
      let changed = false;
      const next = value.map((item) => {
        if (!item || typeof item !== "object" || typeof item.text !== "string") return item;
        const result = replaceText(item.text); changed ||= result.changed;
        return result.changed ? { ...item, text: result.value } : item;
      });
      return { value: next, changed };
    }
    if (!value || typeof value !== "object") return { value, changed: false };
    let changed = false;
    const next = { ...value };
    for (const key of ["stdout", "stderr", "content"]) {
      const result = replaceText(value[key]); changed ||= result.changed;
      if (result.changed) next[key] = result.value;
    }
    if (Array.isArray(value.content)) {
      const result = replaceOutput(value.content); changed ||= result.changed;
      if (result.changed) next.content = result.value;
    }
    return { value: next, changed };
  }
  const result = replaceOutput(output);
  if (!result.changed) return null;
  // SQLite는 여기서 열지 않는다. 모듈 로드와 lock 대기가 도구 호출마다 붙기 때문이다.
  const originalBytes = Buffer.byteLength(JSON.stringify(output ?? ""), "utf8");
  const outputBytes = Buffer.byteLength(JSON.stringify(result.value), "utf8");
  const tokens = (bytes) => Math.ceil(bytes / 4);
  try {
    writeSpool(root, { sessionId: safeSessionId(input), provider: agent, at: new Date().toISOString(), source: indexedSource, compression: { tool: toolName, command, processor: usedProcessor, originalBytes, outputBytes, originalTokens: tokens(originalBytes), outputTokens: tokens(outputBytes), savedTokens: Math.max(0, tokens(originalBytes - outputBytes)), status: "compressed", replacementAccepted: true, providerVisible: true, recoveryReference, source: `${agent}-hook` } });
  } catch {}
  const asText = (value) => typeof value === "string" ? value : Array.isArray(value) ? value.map((item) => item?.text || "").join("\n") : [value.stdout, value.stderr, typeof value.content === "string" ? value.content : value.content && asText(value.content)].filter(Boolean).join("\n");
  return agent === "claude" ? { hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: result.value } } : { overwriteResult: asText(result.value) };
}

async function main() {
  if (process.env.BM_INTERNAL_RUN_ID) return null;
  if (agent === "codex" && process.argv[3] === "PostToolUse") return null;
  const raw = readFileSync(0);
  if (raw.length > MAX_INPUT) return null;
  const input = JSON.parse(raw.toString("utf8") || "{}");
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const eventName = String(input.hook_event_name || input.event_name || input.event || process.argv[3] || "Unknown");
  // agy는 hook을 plugin 폴더에서 실행하므로 stdin의 cwd를 우선한다.
  root = projectRoot(typeof input.cwd === "string" && input.cwd ? input.cwd : process.cwd());
  recordModel(input, eventName);
  if (eventName === "PreToolUse") return beforeRead(input);
  return eventName === "PostToolUse" ? afterTool(input) : null;
}
// 세션 상태는 session hook이 남긴다. 여기서는 model·effort가 새로 확인됐을 때만 쓴다.
function recordModel(input, event) {
  const metadata = {};
  for (const key of ["model", "effort"]) if (typeof input[key] === "string") metadata[key] = input[key];
  if (!Object.keys(metadata).length) return;
  try {
    const sessionId = safeSessionId(input); const known = readState(`session-${sessionId}`, root)?.metadata;
    if (Object.entries(metadata).some(([key, value]) => known?.[key] !== value)) recordSession(root, { sessionId, event, status: "active", host: agent, metadata });
  } catch {}
}

// 어떤 오류도 도구 실행을 막지 않는다. agy는 stdout이 항상 JSON이어야 한다.
let reply = null;
try { reply = await main(); } catch (error) { if (process.env.BM_DEBUG === "1") process.stderr.write(`[bm] ${error.stack}\n`); }
if (reply || agent === "agy") process.stdout.write(JSON.stringify(reply || {}));
