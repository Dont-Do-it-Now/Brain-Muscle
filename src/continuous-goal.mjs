import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { replaceFile } from "./atomic.mjs";
import { loadConfig, projectRoot } from "./config.mjs";

const ALLOWED_RESEARCH = new Set(["every_cycle", "every_3_cycles", "every_5_cycles", "when_exhausted"]);

function resolveStateDir(root, config) {
  const rel = typeof config.continuousGoal?.stateDir === "string" && config.continuousGoal.stateDir.trim()
    ? config.continuousGoal.stateDir.trim()
    : ".improvement";
  const target = resolve(root, rel);
  const base = resolve(root);
  if (target !== base && !target.startsWith(`${base}${process.platform === "win32" ? "\\" : "/"}`)) {
    throw new Error(`continuousGoal.stateDir은 프로젝트 내부 경로여야 합니다: ${rel}`);
  }
  return target;
}

function readJson(path) {
  try { return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, "")); } catch { return null; }
}

function now() { return new Date().toISOString(); }

function statePath(dir) { return join(dir, "STATE.json"); }

function createDefaultState(goal = "") {
  return {
    schema: "bm.improvement.state.v1",
    cycle: 0,
    status: "ready",
    updated_at: now(),
    no_progress_streak: 0,
    completed_cycles: [],
    completed_items: [],
    pending_items: [],
    verification_status: "not_run",
    notes: goal ? `목표: ${goal}` : "",
  };
}

export function initContinuousGoal(root = projectRoot(), { goal = "" } = {}) {
  const config = loadConfig(root);
  const dir = resolveStateDir(root, config);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = statePath(dir);
  if (existsSync(path)) {
    return { created: false, path, state: readJson(path) || createDefaultState(goal) };
  }
  const state = createDefaultState(goal);
  replaceFile(path, `${JSON.stringify(state, null, 2)}\n`);
  return { created: true, path, state };
}

export function readContinuousGoalStatus(root = projectRoot()) {
  const config = loadConfig(root);
  const cg = config.continuousGoal || {};
  const dir = resolveStateDir(root, config);
  const path = statePath(dir);
  const state = existsSync(path) ? readJson(path) : null;
  const maxNoProgress = Math.max(1, Number(cg.circuitBreakerMaxNoProgress ?? 2));
  const streak = Number(state?.no_progress_streak || 0);
  const blocked = state?.status === "needs_user" || streak >= maxNoProgress;
  const researchCycle = ALLOWED_RESEARCH.has(cg.externalResearchCycle) ? cg.externalResearchCycle : "when_exhausted";
  const nextCycle = Number(state?.cycle || 0) + 1;
  const researchDue = researchCycle === "every_cycle"
    || (researchCycle === "every_3_cycles" && nextCycle % 3 === 0)
    || (researchCycle === "every_5_cycles" && nextCycle % 5 === 0)
    || (researchCycle === "when_exhausted" && (!state?.pending_items?.length));
  return {
    enabled: cg.enabled === true,
    stateDir: dir,
    initialized: Boolean(state),
    state,
    circuitBreaker: { streak, maxNoProgress, tripped: blocked },
    externalResearchCycle: researchCycle,
    researchDue,
    shouldContinue: Boolean(state) && !blocked,
    reason: !state ? "not_initialized" : blocked ? "circuit_breaker_or_needs_user" : "ready",
  };
}

export function recordCycleOutcome(root = projectRoot(), { madeProgress = true, completedItems = [], pendingItems = null, notes = "" } = {}) {
  const config = loadConfig(root);
  const cg = config.continuousGoal || {};
  const dir = resolveStateDir(root, config);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = statePath(dir);
  const prev = (existsSync(path) ? readJson(path) : null) || createDefaultState();
  const cycle = Number(prev.cycle || 0) + 1;
  const completedCycles = [...new Set([...(prev.completed_cycles || []), cycle])];
  const mergedCompleted = [...new Set([...(prev.completed_items || []), ...completedItems])];
  const nextPending = Array.isArray(pendingItems)
    ? [...new Set(pendingItems)]
    : (prev.pending_items || []).filter((item) => !mergedCompleted.includes(item));
  const streak = madeProgress ? 0 : Number(prev.no_progress_streak || 0) + 1;
  const maxNoProgress = Math.max(1, Number(cg.circuitBreakerMaxNoProgress ?? 2));
  const tripped = streak >= maxNoProgress;
  const next = {
    ...prev,
    schema: prev.schema || "bm.improvement.state.v1",
    cycle,
    status: tripped ? "needs_user" : nextPending.length ? "in_progress" : "ready",
    updated_at: now(),
    no_progress_streak: streak,
    completed_cycles: completedCycles,
    completed_items: mergedCompleted,
    pending_items: nextPending,
    notes: notes || prev.notes || "",
  };
  replaceFile(path, `${JSON.stringify(next, null, 2)}\n`);
  return { path, state: next, circuitBreakerTripped: tripped };
}
