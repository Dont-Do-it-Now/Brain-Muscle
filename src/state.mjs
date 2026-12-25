import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { replaceFile } from "./atomic.mjs";
import { ensureDataDir, projectDir, projectRoot } from "./config.mjs";

export function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; }
}

export function stateDir(root = projectRoot()) { return ensureDataDir(root, "state"); }
export function writeState(name, value, root = projectRoot()) {
  return replaceFile(join(stateDir(root), `${name}.json`), `${JSON.stringify(value, null, 2)}\n`);
}
export function readState(name, root = projectRoot()) {
  try { return JSON.parse(readFileSync(join(projectDir(root), "state", `${name}.json`), "utf8")); } catch { return undefined; }
}
export function listStates(prefix, root = projectRoot()) {
  let names;
  try { names = readdirSync(join(projectDir(root), "state")); } catch { return []; }
  return names.filter((name) => name.startsWith(prefix) && name.endsWith(".json")).map((name) => readState(name.slice(0, -5), root)).filter(Boolean);
}
// 비정상 종료로 'running'에 남은 작업은 세지 않는다.
export function activeTaskCount(root = projectRoot()) {
  return listStates("task-", root).filter((task) => task.status === "running" && isAlive(task.owner)).length;
}

export function safeSessionId(payload) {
  return String(payload.session_id || payload.sessionId || process.env.BM_SESSION_ID || "current").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100);
}
// 앞에서 확인한 model·effort를 지우지 않고 합친다. 늦게 끝난 stop은 ended를 덮어쓰지 않는다.
export function recordSession(root, { sessionId, event, status, host, metadata = {}, extra = {} }) {
  const name = `session-${sessionId}`; const previous = readState(name, root);
  if (previous?.status === "ended" && status === "stopped") return;
  writeState(name, { schema: "bm.session.v1", session_id: sessionId, event, observed_at: new Date().toISOString(), status, host, metadata: { ...previous?.metadata, ...metadata }, ...extra }, root);
}
