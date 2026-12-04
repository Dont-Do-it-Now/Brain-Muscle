import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

export type Status =
  | "idle"
  | "running"
  | "waiting_for_quota"
  | "paused"
  | "completed"
  | "error";

export type ResumeScope = "task" | "session" | "global";
export type ContextMode = "auto" | "native-only" | "lightweight" | "disabled";

export interface BmSettings {
  contextMode: ContextMode;
  handoffEnabled: boolean;
  subagentAutoSelect: boolean;
  effortAutoReduce: boolean;
  explicitPromotion: boolean;
}

export interface BmState {
  schema_version: 1;
  plugin: "brain-muscle";
  provider: string;
  session_id: string;
  // 호스트 작업 디렉터리의 비가역 식별자(선택적, 기존 상태 호환)
  cwd_hash?: string;
  instance_id: string;
  task_id: string | null;
  sequence: number;
  updated_at: string;
  expires_at: string;
  mode: 1 | 2 | 3 | 4 | 5;
  // 과거 상태 및 새 세션 기본값은 false/undefined로 취급한다.
  mode_explicit?: boolean;
  status: Status;
  model: {
    requested: string | null;
    actual: string | null;
    effort: string | null;
  };
  context: {
    original_tokens: number | null;
    submitted_tokens: number | null;
    measurement: "actual" | "estimated" | "unknown";
    used_tokens?: number | null;
    window_tokens?: number | null;
    used_percentage?: number | null;
    source_session_id?: string | null;
    observed_at?: string | null;
  };
  resume: {
    enabled: boolean;
    scope: ResumeScope;
    retry_at: string | null;
    owner: "brain-muscle";
  };
  settings?: BmSettings;
}

const HEARTBEAT_TTL_S = 20;
const MAX_STATE_BYTES = 64 * 1024;

function interopDir(): string {
  if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA ?? os.homedir(), "agent-interop", "v1");
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "agent-interop", "v1");
  }
  const xdgRuntime = process.env.XDG_RUNTIME_DIR;
  const xdgState = process.env.XDG_STATE_HOME ?? path.join(os.homedir(), ".local", "state");
  return path.join(xdgRuntime ?? xdgState, "agent-interop", "v1");
}

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function statePath(instanceId: string): string {
  const isNilUuid = instanceId === "00000000-0000-0000-0000-000000000000";
  if (!isNilUuid && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(instanceId)) {
    throw new Error(`잘못된 instance_id 형식: ${instanceId}`);
  }
  return path.join(interopDir(), `${instanceId}.json`);
}

function resolveSymlink(p: string): string {
  // 경로 탈출 / 상태 파일 자체의 symlink 우회 방어
  const candidate = path.resolve(p);
  const dir = path.resolve(interopDir());
  if (!fs.existsSync(dir)) return candidate;
  const realDir = fs.realpathSync.native(dir);
  const realParent = fs.realpathSync.native(path.dirname(candidate));
  const within = (value: string, root: string) =>
    value === root || value.startsWith(root + path.sep);
  if (!within(realParent, realDir)) {
    throw new Error(`경로 탈출 거부: ${p}`);
  }
  if (fs.existsSync(candidate)) {
    const real = fs.realpathSync.native(candidate);
    const samePath = process.platform === "win32"
      ? real.toLowerCase() === candidate.toLowerCase()
      : real === candidate;
    if (!samePath) throw new Error(`상태 파일 symlink 거부: ${p}`);
  }
  return candidate;
}

export function writeState(state: BmState): void {
  const dir = interopDir();
  ensureDir(dir);
  const target = resolveSymlink(statePath(state.instance_id));
  const json = JSON.stringify(state);
  if (Buffer.byteLength(json) > MAX_STATE_BYTES) throw new Error("상태 파일 64KiB 초과");
  const tmp = target + ".tmp." + crypto.randomBytes(4).toString("hex");
  fs.writeFileSync(tmp, json, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, target); // atomic replace
}

export function readState(instanceId: string): BmState | null {
  const p = resolveSymlink(statePath(instanceId));
  if (!fs.existsSync(p)) return null;
  const raw = fs.readFileSync(p, "utf8");
  const data = JSON.parse(raw) as BmState;
  if (data.schema_version !== 1) return null;
  if (new Date(data.expires_at) < new Date()) return null; // stale
  return data;
}

export function deleteState(instanceId: string): void {
  const p = resolveSymlink(statePath(instanceId));
  if (fs.existsSync(p)) fs.unlinkSync(p);
}

export function listStates(): BmState[] {
  const dir = interopDir();
  if (!fs.existsSync(dir)) return [];
  const now = new Date();
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith(".json") && !f.includes(".tmp."))
    .flatMap((f) => {
      try {
        const raw = fs.readFileSync(resolveSymlink(path.join(dir, f)), "utf8");
        const data = JSON.parse(raw) as BmState;
        if (data.schema_version !== 1) return [];
        if (data.plugin !== "brain-muscle") return [];
        if (new Date(data.expires_at) < now) return []; // stale — skip
        return [data];
      } catch {
        return [];
      }
    });
}

export function newState(overrides: Partial<BmState> = {}): BmState {
  const now = new Date();
  const expires = new Date(now.getTime() + HEARTBEAT_TTL_S * 1000);
  return {
    schema_version: 1,
    plugin: "brain-muscle",
    provider: "claude-code",
    session_id: crypto.randomUUID(),
    instance_id: crypto.randomUUID(),
    task_id: null,
    sequence: 0,
    updated_at: now.toISOString(),
    expires_at: expires.toISOString(),
    mode: 3,
    mode_explicit: false,
    status: "idle",
    model: { requested: null, actual: null, effort: null },
    context: { original_tokens: null, submitted_tokens: null, measurement: "unknown" },
    resume: { enabled: false, scope: "task", retry_at: null, owner: "brain-muscle" },
    settings: {
      contextMode: "auto",
      handoffEnabled: true,
      subagentAutoSelect: false,
      effortAutoReduce: false,
      explicitPromotion: false,
    },
    ...overrides,
  };
}

export function touchState(state: BmState): BmState {
  const now = new Date();
  return {
    ...state,
    sequence: state.sequence + 1,
    updated_at: now.toISOString(),
    expires_at: new Date(now.getTime() + HEARTBEAT_TTL_S * 1000).toISOString(),
  };
}
