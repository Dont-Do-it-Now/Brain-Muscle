import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { providerAccelerationCapability } from "./acceleration-contract.mjs";

const PROVIDERS = {
  codex: { command: "codex", versionArgs: ["--version"], helpArgs: ["exec", "--help"], supports: { nonInteractive: true, modelSelection: true, effort: "unknown", supportedEffortsByModel: "unknown", permissionModes: "unknown", structuredOutput: true, resume: true, usage: "unknown", quota: "unknown", cancellation: true, readOnlySandbox: true } },
  claude: { command: "claude", versionArgs: ["--version"], helpArgs: ["--help"], supports: { nonInteractive: true, modelSelection: true, effort: true, supportedEffortsByModel: "unknown", permissionModes: "unknown", structuredOutput: true, resume: true, usage: "unknown", quota: "unknown", cancellation: true, readOnlySandbox: true } },
  agy: { command: "agy", versionArgs: ["--version"], helpArgs: ["--help"], supports: { nonInteractive: "unknown", modelSelection: "unknown", effort: "unknown", supportedEffortsByModel: "unknown", permissionModes: "unknown", structuredOutput: "unknown", resume: "unknown", usage: "unknown", quota: "unknown", cancellation: "unknown", readOnlySandbox: "unknown" } },
};

function commandExists(command) {
  try { execFileSync(process.platform === "win32" ? "where.exe" : "which", [command], { stdio: "ignore" }); return true; } catch { return false; }
}
function invocation(command) {
  if (process.platform !== "win32") return { command, prefix: [] };
  try {
    let path = "";
    for (const candidate of [`${command}.ps1`, `${command}.exe`, `${command}.cmd`, command]) {
      try { path = execFileSync("where.exe", [candidate], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim().split(/\r?\n/)[0]; } catch {}
      if (path) break;
    }
    if (!path) return { command, prefix: [] };
    if (path.toLowerCase().endsWith(".ps1")) return { command: "powershell.exe", prefix: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path] };
    return { command: path, prefix: [] };
  } catch { return { command, prefix: [] }; }
}
function commandText(command, args) {
  const target = invocation(command);
  try { return execFileSync(target.command, [...target.prefix, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 5000, windowsHide: true }); } catch (error) { return `${error.stdout || ""}${error.stderr || ""}`; }
}
function has(text, pattern) { return pattern.test(text); }

export function providerDefinition(id) { return PROVIDERS[id]; }
export function providerInvocation(id) {
  const definition = PROVIDERS[id];
  if (!definition) throw new Error(`지원하지 않는 provider: ${id}`);
  return invocation(definition.command);
}

export function probeProvider(id) {
  const definition = PROVIDERS[id];
  if (!definition) return { id, installed: false, status: "unsupported", reason: "unknown_provider" };
  if (!commandExists(definition.command)) return { id, installed: false, status: id === "agy" ? "unsupported" : "unavailable", version: null, capabilities: definition.supports, acceleration: providerAccelerationCapability(id, { status: id === "agy" ? "unsupported" : "unknown", evidence: ["provider_command_not_found"] }) };
  if (id === "agy") return { id, installed: true, status: "installed", version: null, capabilities: definition.supports, evidence: { versionArgs: [], helpArgs: [], reason: "AGY capability probing is host-managed" }, acceleration: providerAccelerationCapability(id, { evidence: ["provider_command_found", "agy_capability_probe_skipped"], status: "unknown" }) };
  const version = commandText(definition.command, definition.versionArgs).trim().split(/\r?\n/)[0] || null;
  const help = id === "agy" ? "" : commandText(definition.command, definition.helpArgs);
  const capabilities = { ...definition.supports };
  if (id === "codex") {
    capabilities.modelSelection = has(help, /--model\s+<MODEL>/);
    capabilities.effort = has(help, /model_reasoning_effort/) ? "config-key" : "unknown";
    capabilities.readOnlySandbox = has(help, /read-only/);
    if (has(help, /read-only/) && has(help, /workspace-write/) && has(help, /danger-full-access/)) capabilities.permissionModes = ["read-only", "workspace-write", "danger-full-access"];
    capabilities.resume = has(help, /resume/);
    capabilities.structuredOutput = has(help, /--output-schema/);
  }
  if (id === "claude") {
    capabilities.modelSelection = has(help, /--model\s+<model>/i);
    capabilities.effort = has(help, /--effort\s+<level>/i);
    if (has(help, /acceptEdits/) && has(help, /bypassPermissions/) && has(help, /dontAsk/) && has(help, /plan/)) capabilities.permissionModes = ["acceptEdits", "auto", "bypassPermissions", "manual", "dontAsk", "plan"];
    capabilities.resume = has(help, /--resume/);
    capabilities.structuredOutput = has(help, /--output-format\s+<format>/i);
  }
  return { id, installed: true, status: "installed", version, capabilities, evidence: { versionArgs: definition.versionArgs, helpArgs: definition.helpArgs }, acceleration: providerAccelerationCapability(id, { version, evidence: ["provider_command_found", "brain_muscle_mcp_adapter_declared"], status: "adapter" }) };
}

export function buildRunArgs(request) {
  const { provider, prompt = "", model, effort, cwd, sessionRef, permissionPolicy = "read-only" } = request;
  if (!PROVIDERS[provider]) throw new Error(`지원하지 않는 provider: ${provider}`);
  if (provider === "agy") throw new Error("AGY CLI가 설치되어 있지 않아 실행할 수 없습니다.");
  if (provider === "codex") {
    const args = sessionRef ? ["exec", "resume", sessionRef] : ["exec"];
    if (model) args.push("--model", model);
    if (effort) args.push("-c", `model_reasoning_effort=${effort}`);
    // spawn() already sets the real OS cwd below; --cd would re-parse the same
    // path string inside codex and risks Windows trailing-dot mangling ("04. Project" -> "04\Project").
    if (!sessionRef && permissionPolicy) args.push("--sandbox", permissionPolicy === "read-only" ? "read-only" : permissionPolicy);
    args.push(prompt || "-");
    return args;
  }
  const args = ["--print", "--verbose", "--output-format", "stream-json"];
  if (model) args.push("--model", model);
  if (effort) args.push("--effort", effort);
  if (cwd) args.push("--add-dir", cwd);
  if (permissionPolicy) args.push("--permission-mode", permissionPolicy === "read-only" ? "plan" : permissionPolicy);
  if (sessionRef) args.push("--resume", sessionRef);
  args.push("--", prompt);
  return args;
}

export function createAdapter(provider) {
  const probe = probeProvider(provider);
  return {
    provider,
    probe: async () => probe,
    listModels: async () => ({ status: "unknown", models: [], reason: "CLI help does not expose an authoritative model list" }),
    quota: async () => ({ status: "unknown", source: null, checkedAt: new Date().toISOString() }),
    run(request, signal) {
      if (!probe.installed) throw new Error(`${provider} CLI가 설치되어 있지 않습니다.`);
      const target = invocation(providerDefinition(provider).command);
      const child = spawn(target.command, [...target.prefix, ...buildRunArgs({ ...request, provider })], { cwd: request.cwd, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, signal, env: { ...process.env, BM_INTERNAL_RUN_ID: request.runId || process.env.BM_INTERNAL_RUN_ID || "" } });
      return eventsFromChild(child, provider);
    },
    resume(request, signal) {
      if (!request?.sessionRef) throw new Error("세션 재개에는 sessionRef가 필요합니다.");
      return this.run(request, signal);
    },
  };
}

function parseUsage(value, provider) {
  const usage = value?.usage || value?.message?.usage || value?.result?.usage;
  if (!usage || typeof usage !== "object") return null;
  const number = (...keys) => { for (const key of keys) if (Number.isFinite(Number(usage[key]))) return Number(usage[key]); return null; };
  const result = { inputTokens: number("input_tokens", "inputTokens", "prompt_tokens"), outputTokens: number("output_tokens", "outputTokens", "completion_tokens"), cacheReadTokens: number("cache_read_input_tokens", "cacheReadTokens", "cache_read_tokens"), cacheWriteTokens: number("cache_creation_input_tokens", "cacheWriteTokens", "cache_write_tokens"), reasoningTokens: number("reasoning_tokens", "reasoningTokens"), source: provider };
  return Object.values(result).some((item) => Number.isFinite(item)) ? result : null;
}
function parseQuota(value, provider) {
  const info = value?.rate_limit_info;
  if (!info || typeof info !== "object") return null;
  const resetAt = Number(info.resetsAt || Object.values(info.unifiedWindows || {}).map((window) => window?.resetsAt).find((item) => Number.isFinite(Number(item))));
  return { status: typeof info.status === "string" ? info.status : "unknown", resetAt: Number.isFinite(resetAt) ? new Date(resetAt * 1000).toISOString() : null, source: `${provider}-stream`, confidence: "observed" };
}
function parseLine(line, provider) {
  try {
    const value = JSON.parse(line);
    const usage = parseUsage(value, provider);
    const quota = parseQuota(value, provider);
    return { output: line, usage, quota };
  } catch { return { output: line, usage: null, quota: null }; }
}
export function parseProviderStreamLine(line, provider) { return parseLine(line, provider); }
export function classifyProviderError(text = "") {
  if (/(?:quota|rate limit|too many requests|usage limit)/i.test(text)) return "quota_exhausted";
  if (/(?:unauthori[sz]ed|authentication|login required|invalid credential|api key)/i.test(text)) return "auth_required";
  if (/(?:permission denied|forbidden|not allowed)/i.test(text)) return "permission_denied";
  if (/(?:unknown option|unrecognized option|not supported|unsupported|invalid subcommand)/i.test(text)) return "unsupported";
  if (/(?:invalid config|invalid value|missing required|validation failed)/i.test(text)) return "invalid_config";
  if (/(?:timeout|timed out|temporar(?:y|ily)|connection reset|econn)/i.test(text)) return "transient";
  return "unknown";
}

export async function* eventsFromChild(child, provider) {
  yield { type: "started", provider, at: new Date().toISOString() };
  const queue = [];
  const waiters = [];
  const output = [];
  const push = (event) => { const waiter = waiters.shift(); if (waiter) waiter(event); else queue.push(event); };
  const take = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve) => waiters.push(resolve));
  const closed = new Promise((resolve) => child.once("close", (code, signal) => resolve({ code, signal })));
  const readStream = async (stream, channel) => {
    try {
      const input = createInterface({ input: stream });
      for await (const line of input) {
        const parsed = parseLine(line, provider);
        const event = { type: "output", provider, stream: channel, data: `${line}\n` };
        output.push(event); push(event);
        if (parsed.usage) push({ type: "usage", provider, usage: parsed.usage });
        if (parsed.quota) push({ type: "quota", provider, quota: parsed.quota });
      }
    } catch (error) {
      const event = { type: "output", provider, stream: channel, data: `${error.message || error}\n` };
      output.push(event); push(event);
    }
  };
  let result;
  const complete = Promise.all([readStream(child.stdout, "stdout"), readStream(child.stderr, "stderr"), closed]).then((values) => { result = values[2]; push(null); });
  while (true) {
    const event = await take();
    if (event === null) break;
    yield event;
  }
  await complete;
  if (result.signal) yield { type: "cancelled", provider, signal: result.signal };
  else if (result.code === 0) yield { type: "completed", provider, code: result.code };
  else yield { type: "failed", provider, code: result.code, errorKind: classifyProviderError(output.map((event) => event.data).join("")) };
}
