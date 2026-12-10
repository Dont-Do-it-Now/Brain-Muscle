import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const DEFAULT_CONFIG = {
  language: "auto",
  mode: 3,
  orchestrator: {
    mode: "single",
    brain: { provider: null, model: null, effort: null },
    muscle: { provider: null, model: null, effort: null },
    review: { enabled: true, maxRounds: 2 },
    fallback: { enabled: false, brain: [], muscle: [] },
  },
  input_rewrite: false,
  providers: { codex: { enabled: true }, claude: { enabled: true } },
  handoff: { cross_provider: false, codex_to_claude: false, claude_to_codex: false },
  resume: { enabled: false, scope: "task", max_retries: 3 },
  retry: { enabled: false, baseMs: 30000, maxMs: 3600000, jitterMs: 0, graceMs: 60000 },
  guardrails: { max_attempts: 10, max_parallel: 3, max_runtime_minutes: 30 },
  context: { enabled: true, preserve_original: true, max_json_bytes: 1048576 },
  contextOptimization: {
    enabled: true,
    userPrompt: { mode: "auto-if-replace-supported", engine: "native", strictPreservation: true, aiAssist: false },
    toolOutput: { mode: "auto", preferExistingCaveman: true, sqliteRetrieval: true },
    memory: { backend: "sqlite-fts5", sessionSnapshots: true, scope: "project" },
    storage: {
      maxDbMiB: 256, maxSourceMiB: 16, minFreeDiskMiB: 512,
      retentionDays: 7, completedRetentionDays: 3, maxCheckpointsPerSession: 5,
      statsRetentionDays: 30, activeSessionProtection: true, pinExempt: true,
    },
  },
};

export function projectRoot(start = process.cwd()) {
  let current = resolve(start);
  while (true) {
    if (existsSync(join(current, ".git")) || existsSync(join(current, "package.json"))) return current;
    const parent = dirname(current);
    if (parent === current) return resolve(start);
    current = parent;
  }
}

export function projectDir(root = projectRoot()) { return join(root, ".bm"); }
export function globalDir() {
  if (process.platform === "win32") return join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "BrainMuscle");
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "brain-muscle");
}

function readJson(path) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return {}; }
}
function merge(base, value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return base;
  const result = { ...base };
  for (const [key, child] of Object.entries(value)) {
    result[key] = child && typeof child === "object" && !Array.isArray(child)
      ? merge(result[key] && typeof result[key] === "object" ? result[key] : {}, child) : child;
  }
  return result;
}
export function loadConfig(root = projectRoot()) {
  const global = readJson(join(globalDir(), "config.json"));
  const project = readJson(join(projectDir(root), "config.json"));
  let result = merge(merge(structuredClone(DEFAULT_CONFIG), global), project);
  if (process.env.BM_PROVIDER) result = merge(result, readScopedConfig(`provider:${process.env.BM_PROVIDER}`, root));
  if (process.env.BM_SESSION_ID) result = merge(result, readScopedConfig(`session:${process.env.BM_SESSION_ID}`, root));
  if (process.env.BM_TASK_ID) result = merge(result, readScopedConfig(`task:${process.env.BM_TASK_ID}`, root));
  return result;
}
function safePart(value) { return String(value || "current").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100); }
export function configPath(scope, root = projectRoot()) {
  if (scope === "global") return join(globalDir(), "config.json");
  if (scope === "project") return join(projectDir(root), "config.json");
  if (scope.startsWith("provider:")) return join(projectDir(root), "providers", `${safePart(scope.slice(9))}.json`);
  if (scope.startsWith("session:")) return join(projectDir(root), "state", `session-${safePart(scope.slice(8))}-config.json`);
  if (scope.startsWith("task:")) return join(projectDir(root), "state", `task-${safePart(scope.slice(5))}-config.json`);
  throw new Error(`알 수 없는 설정 범위: ${scope}`);
}
export function readScopedConfig(scope, root = projectRoot()) { return readJson(configPath(scope, root)); }
export function writeConfig(value, scope = "project", root = projectRoot()) {
  if (value.language !== undefined && !["auto", "ko", "en"].includes(value.language)) throw new Error("language는 auto, ko 또는 en이어야 합니다.");
  if (value.mode !== undefined && (!Number.isInteger(value.mode) || value.mode < 1 || value.mode > 5)) throw new Error("mode는 1부터 5까지의 정수여야 합니다.");
  if (value.resume?.scope !== undefined && !["task", "session"].includes(value.resume.scope)) throw new Error("resume.scope는 task 또는 session이어야 합니다.");
  const path = configPath(scope, root);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  try { chmodSync(temp, 0o600); } catch {}
  renameSync(temp, path);
  return path;
}
export function setKey(value, dotted, next) {
  const keys = dotted.split(".");
  let cursor = value;
  for (const key of keys.slice(0, -1)) cursor = cursor[key] ??= {};
  const leaf = keys.at(-1);
  cursor[leaf] = next === "true" ? true : next === "false" ? false : /^\d+$/.test(next) ? Number(next) : next;
}
