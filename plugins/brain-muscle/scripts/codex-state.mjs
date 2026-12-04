import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const TTL_MS = 20_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function interopDir() {
  if (process.platform === "win32") return path.join(process.env.LOCALAPPDATA ?? os.homedir(), "agent-interop", "v1");
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "agent-interop", "v1");
  return path.join(process.env.XDG_RUNTIME_DIR ?? process.env.XDG_STATE_HOME ?? path.join(os.homedir(), ".local", "state"), "agent-interop", "v1");
}

function canonicalCwd(cwd) {
  if (typeof cwd !== "string" || !cwd) return null;
  try {
    const real = fs.realpathSync(cwd);
    return fs.statSync(real).isDirectory() ? real : null;
  } catch { return null; }
}

function cwdHash(cwd) {
  const canonical = canonicalCwd(cwd);
  return canonical ? crypto.createHash("sha256").update(canonical).digest("hex") : null;
}

function readStates(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => {
      try {
        const file = path.join(dir, entry.name);
        const state = JSON.parse(fs.readFileSync(file, "utf8"));
        return { file, state, valid: state?.schema_version === 1 && state?.plugin === "brain-muscle" };
      } catch { return null; }
    }).filter(Boolean);
}

function matches(entry, sessionId, cwdHashValue) {
  const state = entry.state;
  return entry.valid && state.provider === "codex" && state.session_id === sessionId && state.cwd_hash === cwdHashValue;
}

function statePath(dir, instanceId) {
  return path.join(dir, `${instanceId}.json`);
}

function atomicWrite(file, value) {
  const temp = `${file}.tmp.${crypto.randomBytes(4).toString("hex")}`;
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json, "utf8") > 64 * 1024) throw new Error("상태 파일 64KiB 초과");
  fs.writeFileSync(temp, json, { encoding: "utf8", mode: 0o600, flag: "wx" });
  try { fs.renameSync(temp, file); } catch (error) { try { fs.rmSync(temp, { force: true }); } catch {} throw error; }
}

function lockPath(dir, sessionId, cwd) {
  const key = crypto.createHash("sha256").update(`codex\0${sessionId}\0${cwd}`).digest("hex");
  return path.join(dir, `.codex-state-${key}.lock`);
}

function makeState(sessionId, cwdHashValue, usage) {
  const now = new Date();
  const context = {
    original_tokens: null,
    submitted_tokens: null,
    measurement: usage ? "estimated" : "unknown",
    ...(usage ? { used_tokens: usage.used, window_tokens: usage.window, used_percentage: usage.percentage } : {}),
    source_session_id: sessionId,
    observed_at: now.toISOString(),
  };
  return {
    schema_version: 1,
    plugin: "brain-muscle",
    provider: "codex",
    session_id: sessionId,
    cwd_hash: cwdHashValue,
    instance_id: crypto.randomUUID(),
    task_id: null,
    sequence: 0,
    updated_at: now.toISOString(),
    expires_at: new Date(now.getTime() + TTL_MS).toISOString(),
    mode: 3,
    mode_explicit: false,
    status: "idle",
    model: { requested: null, actual: null, effort: null },
    context,
    resume: { enabled: false, scope: "task", retry_at: null, owner: "brain-muscle" },
  };
}

function refresh(state, sessionId, cwdHashValue, usage) {
  const now = new Date();
  const context = usage ? {
    ...state.context,
    measurement: "estimated",
    used_tokens: usage.used,
    window_tokens: usage.window,
    used_percentage: usage.percentage,
    source_session_id: sessionId,
    observed_at: now.toISOString(),
  } : { ...state.context, source_session_id: sessionId, observed_at: now.toISOString() };
  return { ...state, cwd_hash: cwdHashValue, sequence: Number(state.sequence ?? 0) + 1, updated_at: now.toISOString(), expires_at: new Date(now.getTime() + TTL_MS).toISOString(), context };
}

export function observeCodexState(sessionId, cwd, usage = null) {
  if (!UUID.test(String(sessionId ?? ""))) return null;
  const canonical = canonicalCwd(cwd);
  const cwdHashValue = canonical ? crypto.createHash("sha256").update(canonical).digest("hex") : null;
  if (!cwdHashValue) return null;
  const dir = interopDir();
  try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch { return null; }
  const entries = readStates(dir);
  const matchesForSession = entries.filter((entry) => matches(entry, sessionId, cwdHashValue));
  if (matchesForSession.length > 1) return null;
  if (matchesForSession.some((entry) => Number.isNaN(Date.parse(entry.state.expires_at)) || Date.parse(entry.state.expires_at) <= Date.now())) return null;
  const lock = lockPath(dir, sessionId, canonical);
  let fd;
  try { fd = fs.openSync(lock, "wx", 0o600); } catch { return null; }
  try {
    const current = readStates(dir).filter((entry) => matches(entry, sessionId, cwdHashValue));
    if (current.length > 1) return null;
    if (current.length === 1) {
      const state = refresh(current[0].state, sessionId, cwdHashValue, usage);
      atomicWrite(current[0].file, state);
      return state.instance_id;
    }
    const state = makeState(sessionId, cwdHashValue, usage);
    atomicWrite(statePath(dir, state.instance_id), state);
    return state.instance_id;
  } catch { return null; }
  finally { try { fs.closeSync(fd); } catch {} try { fs.unlinkSync(lock); } catch {} }
}

export function endCodexState(sessionId, cwd) {
  if (!UUID.test(String(sessionId ?? ""))) return false;
  const canonical = canonicalCwd(cwd);
  const cwdHashValue = canonical ? crypto.createHash("sha256").update(canonical).digest("hex") : null;
  if (!cwdHashValue) return false;
  const dir = interopDir();
  const matchesForSession = readStates(dir).filter((entry) => matches(entry, sessionId, cwdHashValue));
  if (matchesForSession.length !== 1) return false;
  const lock = lockPath(dir, sessionId, canonical);
  let fd;
  try { fd = fs.openSync(lock, "wx", 0o600); } catch { return false; }
  try {
    const current = readStates(dir).filter((entry) => matches(entry, sessionId, cwdHashValue));
    if (current.length !== 1) return false;
    fs.unlinkSync(current[0].file);
    return true;
  } catch { return false; }
  finally { try { fs.closeSync(fd); } catch {} try { fs.unlinkSync(lock); } catch {} }
}
