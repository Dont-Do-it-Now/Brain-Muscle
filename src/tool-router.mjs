import { compressAndStore } from "./context.mjs";
import { runCommand } from "./acceleration-process.mjs";
import { compressToolOutput } from "./tool-compressor.mjs";

const READ_ONLY_COMMANDS = new Set(["cat", "cargo", "dotnet", "find", "findstr", "git", "grep", "ls", "node", "npm", "pnpm", "pytest", "rg", "tree", "vitest", "yarn"]);
const DANGEROUS = /(?:^|\s)(?:rm|del|erase|format|shutdown|restart|kill|taskkill|git\s+(?:reset|clean|checkout|restore)|npm\s+(?:install|uninstall|publish)|cargo\s+(?:install|publish))(?:\s|$)/i;

function executable(command) { return String(command || "").trim().split(/[\\/\s]/).pop().replace(/\.(?:cmd|exe|ps1)$/i, "").toLowerCase(); }
function commandText(request) { return [request.command, ...(request.args || [])].filter(Boolean).join(" "); }

export function classifyToolRequest(request = {}) {
  const command = request.command;
  const name = executable(command);
  if (!command || typeof command !== "string") return { kind: "invalid", command: "", supported: false, reason: "command-required" };
  if (!READ_ONLY_COMMANDS.has(name)) return { kind: "unsupported", command: commandText(request), supported: false, reason: "command-not-allowlisted" };
  if (DANGEROUS.test(commandText(request))) return { kind: "unsafe", command: commandText(request), supported: false, reason: "write-or-destructive-command" };
  const kind = /^(git)$/.test(name) ? "git" : /(?:test|pytest|vitest|jest|cargo|dotnet)/i.test(commandText(request)) ? "test-or-build" : /^(ls|dir|find|findstr|tree|rg|grep)$/.test(name) ? "search-or-directory" : "command";
  return { kind, command: commandText(request), supported: true, reason: "allowlisted-read-only" };
}

export async function routeToolRequest(request = {}, { cwd, provider = "unknown", sessionId = null, runId = null, store = null, signal = null } = {}) {
  const classification = classifyToolRequest(request);
  if (!classification.supported) return { route: "passthrough", classification, providerVisible: false, replacementAccepted: false };
  const result = await runCommand({ command: request.command, args: request.args || [] }, { cwd, timeoutSec: request.timeoutSec || 30, signal, maxChars: request.maxChars || 8800 });
  const raw = result.output || "";
  const measured = compressToolOutput(raw, { command: classification.command, maxChars: request.maxChars || 8800, intent: request.intent || "", sessionFiles: request.sessionFiles || [] });
  let compressed = measured;
  let recoveryReference = null;
  if (measured.changed) {
    const saved = compressAndStore(raw, cwd);
    recoveryReference = saved.reference;
    compressed = { ...measured, output: `${measured.output}\n\n[BM recovery: ${saved.reference}]`, recoveryReference: saved.reference };
    if (store && sessionId) store.indexCompressedSource(sessionId, raw, { label: classification.command, originalPath: null });
  }
  if (store) store.recordCompression({ sessionId, runId, provider, tool: "execute", command: classification.command, processor: measured.processor, originalBytes: measured.originalBytes, outputBytes: measured.outputBytes, originalTokens: measured.estimatedOriginalTokens, outputTokens: measured.estimatedOutputTokens, savedTokens: measured.savedEstimatedTokens, status: result.status, replacementAccepted: measured.changed, providerVisible: true, recoveryReference, source: "mcp" });
  return { route: "mcp", classification, result: { ...result, output: compressed.output }, compression: compressed, providerVisible: true, replacementAccepted: measured.changed || measured.output === raw };
}
