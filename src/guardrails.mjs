import { randomUUID } from "node:crypto";
import { loadConfig, projectRoot } from "./config.mjs";
import { activeTaskCount, isAlive, readState, writeState } from "./state.mjs";

function taskName(id) { return `task-${String(id).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100)}`; }
export function beginTask(id, root = projectRoot()) {
  const config = loadConfig(root); const name = taskName(id); const previous = readState(name, root);
  if (previous?.status === "running" && isAlive(previous.owner)) throw new Error("같은 작업이 이미 실행 중입니다.");
  if (activeTaskCount(root) >= Number(config.guardrails?.max_parallel || 3)) throw new Error("동시 작업 한도에 도달했습니다.");
  const attempts = Number(previous?.attempts || 0);
  const max = Number(config.guardrails?.max_attempts || 10);
  if (attempts >= max) throw new Error(`작업 시도 한도(${max})를 초과했습니다.`);
  const state = { schema: "bm.task.v1", task_id: id, status: "running", attempts: attempts + 1, started_at: new Date().toISOString(), owner: process.pid };
  writeState(name, state, root); return state;
}
export function finishTask(id, status, code, root = projectRoot()) {
  const name = taskName(id); const previous = readState(name, root) || { task_id: id, attempts: 1 };
  writeState(name, { ...previous, status, exit_code: code, finished_at: new Date().toISOString(), owner: process.pid }, root);
}
export function newTaskId() { return randomUUID(); }
