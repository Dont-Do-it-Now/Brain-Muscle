import { resolveWorkspacePath } from "./acceleration-files.mjs";
import { loadConfig } from "./config.mjs";
import { storeOriginal } from "./context.mjs";
import { runCommand } from "./acceleration-process.mjs";
import { compressToolOutput } from "./tool-compressor.mjs";

const COMMANDS = new Set(["cat", "cargo", "dotnet", "find", "findstr", "git", "grep", "ls", "node", "npm", "pnpm", "pytest", "rg", "tree", "vitest", "yarn"]);
const PACKAGE_WRITES = new Set(["install", "i", "ci", "add", "remove", "rm", "uninstall", "un", "update", "upgrade", "publish", "unpublish", "link", "login", "logout"]);
const GIT_READ_ONLY = new Set(["blame", "cat-file", "describe", "diff", "grep", "log", "ls-files", "ls-tree", "merge-base", "rev-list", "rev-parse", "shortlog", "show", "status"]);

// git은 읽기 전용 하위 명령만, find는 실행·삭제 옵션 없이만 허용한다. node·npm 등은 script를 실행하므로 읽기 전용이 아니다.
function writes(name, args) {
  const action = args.find((arg) => arg !== "--no-pager");
  if (name === "git") return !GIT_READ_ONLY.has(action) || args.some((arg) => /^(?:--output|--ext-diff|--textconv|-O|--open-files-in-pager)(?:=|$)/.test(arg));
  if (name === "find") return args.some((arg) => /^-(?:delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/.test(arg));
  if (name === "rg") return args.some((arg) => /^--pre(?:=|$)/.test(arg));
  if (["npm", "pnpm", "yarn", "cargo"].includes(name)) return PACKAGE_WRITES.has(args.find((arg) => !arg.startsWith("-"))) || (name === "yarn" && !args.length);
  return false;
}

function executable(command) { return String(command || "").trim().split(/[\\/\s]/).pop().replace(/\.(?:cmd|exe|ps1)$/i, "").toLowerCase(); }
function commandText(request) { return [request.command, ...(request.args || [])].filter(Boolean).join(" "); }

export function classifyToolRequest(request = {}) {
  if (request.args !== undefined && (!Array.isArray(request.args) || request.args.some((arg) => typeof arg !== "string"))) throw new Error("args는 문자열 배열이어야 합니다.");
  const command = request.command;
  const name = executable(command);
  if (!command || typeof command !== "string") return { kind: "invalid", command: "", supported: false, reason: "command-required" };
  if (!COMMANDS.has(name)) return { kind: "unsupported", command: commandText(request), supported: false, reason: "command-not-allowlisted" };
  if (writes(name, request.args || [])) return { kind: "unsafe", command: commandText(request), supported: false, reason: "write-or-destructive-command" };
  const kind = /^(git)$/.test(name) ? "git" : /(?:test|pytest|vitest|jest|cargo|dotnet)/i.test(commandText(request)) ? "test-or-build" : /^(ls|dir|find|findstr|tree|rg|grep)$/.test(name) ? "search-or-directory" : "command";
  return { kind, command: commandText(request), supported: true, reason: "allowlisted" };
}

export async function routeToolRequest(request = {}, { cwd, provider = "unknown", sessionId = null, runId = null, store = null, signal = null } = {}) {
  const classification = classifyToolRequest(request);
  if (!classification.supported) return { route: "passthrough", classification, providerVisible: false, replacementAccepted: false };
  const directory = request.cwd ? resolveWorkspacePath(cwd, request.cwd) : cwd;
  const result = await runCommand({ command: request.command, args: request.args || [] }, { cwd: directory, timeoutSec: request.timeoutSec || 30, signal });
  const raw = result.output;
  const context = loadConfig(cwd).context;
  const settings = context.compression;
  const originalBytes = Buffer.byteLength(raw, "utf8");
  const measured = context.enabled === false ? null : compressToolOutput(raw, { command: classification.command, maxChars: request.maxChars || settings.maxChars, intent: request.intent || "", sessionFiles: request.sessionFiles || [], filters: settings.filters, directArgv: true });
  const recoveryNotice = (reference) => `\n\n[BM recovery: ${reference}]`;
  const noticeBytes = Buffer.byteLength(recoveryNotice(`sha256:${"0".repeat(64)}`), "utf8");
  const changed = Boolean(measured?.changed && measured.originalBytes - measured.outputBytes - noticeBytes >= Math.max(1, settings.minSavedBytes));
  let output = raw;
  let recoveryReference = null;
  if (changed) {
    const saved = storeOriginal(raw, cwd);
    recoveryReference = saved.reference;
    output = measured.output + recoveryNotice(recoveryReference);
    if (store && sessionId && settings.indexOriginal !== false) { store.ensureSession({ id: sessionId, provider }); store.indexCompressedSource(sessionId, raw, { label: classification.command, originalPath: saved.path }); }
  }
  const outputBytes = changed ? measured.outputBytes + noticeBytes : originalBytes;
  const originalTokens = Math.ceil(originalBytes / 4);
  const outputTokens = Math.ceil(outputBytes / 4);
  const savedTokens = originalTokens - outputTokens;
  const processor = measured?.processor || "generic";
  if (store) {
    if (sessionId) store.ensureSession({ id: sessionId, provider });
    store.recordCompression({ sessionId, runId, provider, tool: "execute", command: classification.command, processor, originalBytes, outputBytes, originalTokens, outputTokens, savedTokens, status: result.status, replacementAccepted: changed, providerVisible: true, recoveryReference, source: "mcp" });
  }
  const compression = { changed, processor, omittedLines: changed ? measured.omittedLines : 0, omittedByReason: changed ? measured.omittedByReason : {}, originalBytes, outputBytes, estimatedOriginalTokens: originalTokens, estimatedOutputTokens: outputTokens, savedEstimatedTokens: savedTokens, recoveryRequired: changed, protectedReasons: measured ? [] : ["disabled"], ...(recoveryReference ? { recoveryReference } : {}) };
  return { route: "mcp", classification, result: { ...result, output }, compression, providerVisible: true, replacementAccepted: changed };
}
