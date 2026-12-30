import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { replaceFile } from "./atomic.mjs";
import { loadConfig, projectRoot, readScopedConfig, writeConfig } from "./config.mjs";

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

export function initContinuousGoal(root = projectRoot(), { goal = "", autoEnable = true, sessionId = null } = {}) {
  const config = loadConfig(root);
  const dir = resolveStateDir(root, config);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = statePath(dir);
  if (autoEnable && config.continuousGoal?.enabled !== true) {
    try {
      const project = readScopedConfig("project", root);
      project.continuousGoal = { ...project.continuousGoal, enabled: true };
      writeConfig(project, "project", root);
    } catch {}
  }
  if (existsSync(path)) {
    const existing = readJson(path);
    if (existing && sessionId && existing.session_id !== sessionId) {
      existing.session_id = sessionId;
      replaceFile(path, `${JSON.stringify(existing, null, 2)}\n`);
    }
    return { created: false, path, state: existing || createDefaultState(goal) };
  }
  const state = { ...createDefaultState(goal), session_id: sessionId };
  replaceFile(path, `${JSON.stringify(state, null, 2)}\n`);
  return { created: true, path, state };
}

export function pauseContinuousGoal(root = projectRoot(), reason = "paused_by_user") {
  const config = loadConfig(root);
  const dir = resolveStateDir(root, config);
  const path = statePath(dir);
  const prev = (existsSync(path) ? readJson(path) : null) || createDefaultState();
  const next = { ...prev, status: "paused", updated_at: now(), notes: reason || prev.notes || "" };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  replaceFile(path, `${JSON.stringify(next, null, 2)}\n`);
  return { path, state: next };
}

// goal을 이어갈 세션을 다시 정한다. sessionId를 모르면 비워 두고, 다음에 멈추는 세션이 소유한다.
export function resumeContinuousGoal(root = projectRoot(), { sessionId = null } = {}) {
  const config = loadConfig(root);
  const dir = resolveStateDir(root, config);
  const path = statePath(dir);
  const prev = (existsSync(path) ? readJson(path) : null) || createDefaultState();
  const next = { ...prev, status: "in_progress", no_progress_streak: 0, stop_blocks: 0, session_id: sessionId, updated_at: now() };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  replaceFile(path, `${JSON.stringify(next, null, 2)}\n`);
  return { path, state: next };
}

// bm goal wait가 실행 중임을 AGY Stop hook에 알린다. 시각이 지나면 저절로 풀리므로 wait가 강제 종료되어도 goal이 막히지 않는다.
export function markGoalWaiting(root = projectRoot(), ms = 0) {
  const dir = resolveStateDir(root, loadConfig(root));
  const path = statePath(dir);
  const state = readJson(path);
  if (state) replaceFile(path, `${JSON.stringify({ ...state, wait_until: Date.now() + ms }, null, 2)}\n`);
}

export function isGoalWaiting(root = projectRoot()) {
  return Number(readJson(statePath(resolveStateDir(root, loadConfig(root))))?.wait_until || 0) > Date.now();
}

// Stop hook에서 호출된다. continuousGoal.enabled === true이고 상태가 계속 진행 가능할 때만 종료를 막고 다음 사이클을 주입한다.
// goal을 시작한 세션만 막는다. 같은 프로젝트의 다른 세션은 상태도 바꾸지 않고 그대로 종료한다.
export function evaluateStopHook(root = projectRoot(), payload = {}) {
  const config = loadConfig(root);
  const cg = config.continuousGoal || {};
  if (cg.enabled !== true) return null;
  const dir = resolveStateDir(root, config);
  const path = statePath(dir);
  if (!existsSync(path)) return null;
  const state = readJson(path);
  if (!state || ["needs_user", "paused", "stopped", "completed"].includes(state.status)) return null;
  const sessionId = payload.session_id || payload.sessionId || null;
  if (state.session_id && state.session_id !== sessionId) return null;
  const maxNoProgress = Math.max(1, Number(cg.circuitBreakerMaxNoProgress ?? 5));
  if (Number(state.no_progress_streak || 0) >= maxNoProgress) return null;
  const maxBlocks = Math.max(1, Number(cg.maxCyclesPerRun ?? 10));
  const usedBlocks = Number(state.stop_blocks || 0);
  if (usedBlocks >= maxBlocks) {
    replaceFile(path, `${JSON.stringify({ ...state, status: "paused", updated_at: now(), notes: `실행당 자동 재진입 한도(${maxBlocks}) 도달 — bm goal resume으로 재개` }, null, 2)}\n`);
    return null;
  }
  const countBlock = payload.countBlock !== false;
  const nextBlocks = countBlock ? usedBlocks + 1 : usedBlocks;
  const nextState = { ...state, session_id: sessionId, stop_blocks: nextBlocks, updated_at: now() };
  replaceFile(path, `${JSON.stringify(nextState, null, 2)}\n`);
  const nextCycle = Number(state.cycle || 0) + 1;
  const needsDiscovery = !Array.isArray(state.pending_items) || state.pending_items.length === 0;
  const discoveryHint = needsDiscovery
    ? " 현재 pending_items가 비어 있어도 멈추지 마라. 외부 사례/GitHub 조사, 보안·성능·안정성 점검, 엣지케이스·회귀 테스트 확장, 코드 단순화 후보를 먼저 발굴해 바로 착수하라."
    : "";
  return {
    decision: "block",
    reason: `[BM Continuous Goal] 사이클 ${nextCycle} 즉시 실행 (${nextBlocks}/${maxBlocks}). "다음 사이클 후보"만 적거나 "계속 진행할까요? / 이어서 진행하시겠습니까?"라고 묻고 멈추지 마라.${discoveryHint} 지금 바로 코드 수정·검증·검토까지 수행하고 \`bm goal record --progress true --note "<요약>"\`으로 기록하라. 사용자 결정·권한 차단·토큰 한도처럼 진짜 진행 불가한 경우에만 \`--progress false\`를 기록하라.`,
  };
}

export function readContinuousGoalStatus(root = projectRoot()) {
  const config = loadConfig(root);
  const cg = config.continuousGoal || {};
  const dir = resolveStateDir(root, config);
  const path = statePath(dir);
  const state = existsSync(path) ? readJson(path) : null;
  const maxNoProgress = Math.max(1, Number(cg.circuitBreakerMaxNoProgress ?? 5));
  const streak = Number(state?.no_progress_streak || 0);
  const blocked = ["needs_user", "paused", "stopped"].includes(state?.status) || streak >= maxNoProgress;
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
  const maxNoProgress = Math.max(1, Number(cg.circuitBreakerMaxNoProgress ?? 5));
  const tripped = streak >= maxNoProgress;
  const next = {
    ...prev,
    schema: prev.schema || "bm.improvement.state.v1",
    cycle,
    status: tripped ? "needs_user" : nextPending.length ? "in_progress" : "ready",
    updated_at: now(),
    no_progress_streak: streak,
    // 실제 진전이 있는 사이클을 기록하면 자동 재진입 횟수를 초기화해 작업 중간에 끊기지 않게 한다.
    stop_blocks: madeProgress ? 0 : Number(prev.stop_blocks || 0),
    completed_cycles: completedCycles,
    completed_items: mergedCompleted,
    pending_items: nextPending,
    notes: notes || prev.notes || "",
  };
  replaceFile(path, `${JSON.stringify(next, null, 2)}\n`);
  return { path, state: next, circuitBreakerTripped: tripped };
}
