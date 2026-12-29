import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { providerAccelerationCapability } from "./acceleration-contract.mjs";
import { killTree } from "./acceleration-process.mjs";
import { findCli } from "./find-command.mjs";

const PROVIDERS = {
  codex: { command: "codex", versionArgs: ["--version"], helpArgs: ["exec", "--help"], supports: { nonInteractive: true, modelSelection: true, effort: "unknown", supportedEffortsByModel: "unknown", permissionModes: "unknown", structuredOutput: true, resume: true, usage: "unknown", quota: "unknown", cancellation: true, readOnlySandbox: true } },
  claude: { command: "claude", versionArgs: ["--version"], helpArgs: ["--help"], supports: { nonInteractive: true, modelSelection: true, effort: true, supportedEffortsByModel: "unknown", permissionModes: "unknown", structuredOutput: true, resume: true, usage: "unknown", quota: "unknown", cancellation: true, readOnlySandbox: true } },
  agy: { command: "agy", versionArgs: ["--version"], helpArgs: ["--help"], supports: { nonInteractive: "unknown", modelSelection: "unknown", effort: "unknown", supportedEffortsByModel: "unknown", permissionModes: "unknown", structuredOutput: "unknown", resume: "unknown", usage: "unknown", quota: "unknown", cancellation: "unknown", readOnlySandbox: "unknown" } },
};

function invocation(command) {
  if (process.platform !== "win32") return { command, prefix: [] };
  const path = findCli(command);
  if (!path) return { command, prefix: [] };
  // npm의 codex.ps1을 거치면 PowerShell 5.1이 stdin의 한글을 깨뜨리므로 node로 직접 실행한다.
  const script = join(dirname(path), "node_modules", "@openai", "codex", "bin", "codex.js");
  if (command === "codex" && existsSync(script)) return { command: process.execPath, prefix: [script] };
  if (path.toLowerCase().endsWith(".ps1")) return { command: "powershell.exe", prefix: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path] };
  return { command: path, prefix: [] };
}
const PROBE_OPTIONS = { encoding: "utf8", timeout: 5000, windowsHide: true };
function commandText(command, args) {
  const target = invocation(command);
  try { return execFileSync(target.command, [...target.prefix, ...args], { ...PROBE_OPTIONS, stdio: ["ignore", "pipe", "pipe"] }); } catch (error) { return `${error.stdout || ""}${error.stderr || ""}`; }
}
function commandTextAsync(command, args) {
  const target = invocation(command);
  return new Promise((done) => { execFile(target.command, [...target.prefix, ...args], PROBE_OPTIONS, (error, stdout, stderr) => done(error ? `${stdout || ""}${stderr || ""}` : stdout)).stdin?.end(); });
}
function has(text, pattern) { return pattern.test(text); }

export function providerDefinition(id) { return PROVIDERS[id]; }
export function providerInvocation(id) {
  const definition = PROVIDERS[id];
  if (!definition) throw new Error(`지원하지 않는 provider: ${id}`);
  return invocation(definition.command);
}

// 하위 프로세스를 실행하지 않고 설치 여부만 확인한다.
export function installedProvider(id) {
  const definition = PROVIDERS[id];
  if (!definition) return { id, installed: false, status: "unsupported", reason: "unknown_provider" };
  if (!findCli(definition.command)) return { id, installed: false, status: id === "agy" ? "unsupported" : "unavailable", version: null, capabilities: definition.supports, acceleration: providerAccelerationCapability(id, { status: id === "agy" ? "unsupported" : "unknown", evidence: ["provider_command_not_found"] }) };
  return { id, installed: true, status: "installed", version: null, capabilities: definition.supports, evidence: { versionArgs: [], helpArgs: [], reason: id === "agy" ? "AGY capability probing is host-managed" : "not_probed" }, acceleration: providerAccelerationCapability(id, { evidence: ["provider_command_found", ...(id === "agy" ? ["agy_capability_probe_skipped"] : [])], status: "unknown" }) };
}
export function probeProvider(id) {
  const base = installedProvider(id);
  if (!base.installed || id === "agy") return base;
  const { command, versionArgs, helpArgs } = PROVIDERS[id];
  return describe(id, commandText(command, versionArgs), commandText(command, helpArgs));
}
export async function probeProviderAsync(id) {
  const base = installedProvider(id);
  if (!base.installed || id === "agy") return base;
  const { command, versionArgs, helpArgs } = PROVIDERS[id];
  return describe(id, ...await Promise.all([commandTextAsync(command, versionArgs), commandTextAsync(command, helpArgs)]));
}
function describe(id, versionText, help) {
  const definition = PROVIDERS[id];
  const version = versionText.trim().split(/\r?\n/)[0] || null;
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
  const { provider, prompt = "", model, effort, cwd, sessionRef, permissionPolicy = "read-only", tools } = request;
  if (!PROVIDERS[provider]) throw new Error(`지원하지 않는 provider: ${provider}`);
  if (provider === "agy") {
    const args = [...(prompt ? ["-p", prompt] : ["--input-format", "stream-json", "--output-format", "stream-json"]), ...(model ? ["--model", model] : []), ...(effort ? ["--effort", effort] : [])];
    return [...args, "--mode", permissionPolicy === "read-only" ? "plan" : "accept-edits"];
  }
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
  if (tools) args.push("--tools", tools);
  if (cwd) args.push("--add-dir", cwd);
  if (permissionPolicy) args.push("--permission-mode", permissionPolicy === "read-only" ? "plan" : permissionPolicy === "workspace-write" ? "acceptEdits" : permissionPolicy);
  if (sessionRef) args.push("--resume", sessionRef);
  if (prompt) args.push("--", prompt);
  return args;
}

export function createAdapter(provider) {
  return {
    provider,
    probe: () => probeProviderAsync(provider),
    listModels: async () => ({ status: "unknown", models: [], reason: "CLI help does not expose an authoritative model list" }),
    quota: async () => ({ status: "unknown", source: null, checkedAt: new Date().toISOString() }),
    run(request, signal) {
      if (!installedProvider(provider).installed) throw new Error(`${provider} CLI가 설치되어 있지 않습니다.`);
      const target = invocation(providerDefinition(provider).command);
      // codex.ps1을 거치면 PowerShell이 인자의 따옴표를 깨뜨리므로 codex prompt는 stdin으로 준다.
      // 명령줄 길이 제한(Windows 32,767자, Linux 인자당 128KiB) 때문에 긴 claude·agy prompt도 stdin으로 준다.
      const stdinPrompt = provider === "codex" || String(request.prompt).length > 20000 ? request.prompt : null;
      const args = buildRunArgs({ ...request, provider, ...(stdinPrompt ? { prompt: "" } : {}) });
      const child = spawn(target.command, [...target.prefix, ...args], { cwd: request.cwd, stdio: [stdinPrompt ? "pipe" : "ignore", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32", env: { ...process.env, BM_INTERNAL_RUN_ID: request.runId || process.env.BM_INTERNAL_RUN_ID || "" } });
      if (stdinPrompt) { child.stdin.on("error", () => {}); child.stdin.end(provider === "agy" ? `${JSON.stringify({ event: "user", message: { content: stdinPrompt } })}\n` : stdinPrompt); }
      return eventsFromChild(child, provider, signal);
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
// 답변 본문에 나온 'authentication' 같은 단어를 오류로 보지 않도록 stderr와 stdout 끝부분만 본다.
function errorText(output) {
  const join = (stream) => output.filter((event) => (event.stream === "stderr") === stream).map((event) => event.data).join("");
  return `${join(true).slice(-8000)}\n${join(false).slice(-2000)}\n`;
}
export function classifyProviderError(text = "") {
  if (/(?:quota|rate limit|too many requests|usage limit)/i.test(text)) return "quota_exhausted";
  if (/(?:unauthori[sz]ed|authentication|login required|invalid credential|api key)/i.test(text)) return "auth_required";
  if (/(?:permission denied|forbidden|not allowed)/i.test(text)) return "permission_denied";
  if (/(?:unknown option|unrecognized option|not supported|unsupported|invalid subcommand)/i.test(text)) return "unsupported";
  if (/(?:invalid config|invalid value|missing required|validation failed)/i.test(text)) return "invalid_config";
  if (/(?:timeout|timed out|temporar(?:y|ily)|connection reset|econn)/i.test(text)) return "transient";
  return "unknown";
}

// spawn의 signal 옵션은 바로 아래 프로세스만 끝내므로 쓰지 않고 하위 프로세스 전체를 끝낸다.
export async function* eventsFromChild(child, provider, signal = null) {
  yield { type: "started", provider, at: new Date().toISOString() };
  const queue = [];
  const waiters = [];
  const output = [];
  const push = (event) => { const waiter = waiters.shift(); if (waiter) waiter(event); else queue.push(event); };
  const take = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve) => waiters.push(resolve));
  const closed = new Promise((resolve) => {
    child.once("close", (code, closeSignal) => resolve({ code, signal: closeSignal }));
    child.once("error", (error) => resolve({ code: null, signal: null, error }));
  });
  const abort = () => killTree(child);
  if (signal?.aborted) abort(); else signal?.addEventListener("abort", abort, { once: true });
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
  let finished = false;
  try {
    while (true) {
      const event = await take();
      if (event === null) break;
      yield event;
    }
    await complete;
    finished = true;
  } finally {
    signal?.removeEventListener("abort", abort);
    if (!finished) abort(); // 받는 쪽이 중간에 그만두면 프로세스를 남기지 않는다.
  }
  if (result.error) yield { type: "output", provider, stream: "stderr", data: `${result.error.message}\n` };
  if (result.signal || signal?.aborted) yield { type: "cancelled", provider, signal: result.signal || "abort" };
  else if (result.code === 0) yield { type: "completed", provider, code: result.code };
  else yield { type: "failed", provider, code: result.code, errorKind: classifyProviderError(errorText(output) + (result.error?.message || "")) };
}
