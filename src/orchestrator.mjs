import { randomUUID } from "node:crypto";
import { loadConfig, projectRoot } from "./config.mjs";
import { isAlive, listStates, readState, writeState } from "./state.mjs";
import { redact } from "./redact.mjs";
import { ContextStore } from "./context-store.mjs";
import { classifyProviderError, createAdapter } from "./adapters.mjs";
import { detectProviders } from "./providers.mjs";
import { decideFallback, retryPlan } from "./quota.mjs";

export const RUN_STATES = ["QUEUED", "PLANNING", "PLAN_READY", "EXECUTING", "VERIFYING", "REVIEWING", "COMPLETED", "WAITING_QUOTA", "RETRY_WAIT", "NEEDS_USER", "FAILED", "CANCELLED"];
const transitions = {
  QUEUED: ["PLANNING", "CANCELLED"],
  PLANNING: ["PLAN_READY", "NEEDS_USER", "FAILED", "CANCELLED", "WAITING_QUOTA"],
  PLAN_READY: ["EXECUTING", "NEEDS_USER", "CANCELLED"],
  EXECUTING: ["VERIFYING", "WAITING_QUOTA", "RETRY_WAIT", "NEEDS_USER", "FAILED", "CANCELLED"],
  VERIFYING: ["REVIEWING", "COMPLETED", "RETRY_WAIT", "NEEDS_USER", "FAILED", "CANCELLED"],
  REVIEWING: ["COMPLETED", "EXECUTING", "WAITING_QUOTA", "NEEDS_USER", "FAILED", "CANCELLED"],
  WAITING_QUOTA: ["RETRY_WAIT", "CANCELLED", "NEEDS_USER"],
  RETRY_WAIT: ["PLANNING", "EXECUTING", "REVIEWING", "CANCELLED", "FAILED"],
  NEEDS_USER: ["PLANNING", "EXECUTING", "CANCELLED"],
  FAILED: ["RETRY_WAIT", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

export function validatePlan(plan) {
  if (!plan || typeof plan !== "object") throw new Error("계획은 JSON 객체여야 합니다.");
  for (const field of ["goal", "constraints", "files", "steps", "acceptance", "tests", "forbidden"]) {
    if (!(field in plan)) throw new Error(`계획 필드가 없습니다: ${field}`);
  }
  if (typeof plan.goal !== "string" || !plan.goal.trim()) throw new Error("계획 목표가 필요합니다.");
  for (const field of ["constraints", "files", "steps", "acceptance", "tests", "forbidden"]) if (!Array.isArray(plan[field])) throw new Error(`계획 필드는 배열이어야 합니다: ${field}`);
  return plan;
}

function name(id) { return `orchestration-${id}`; }
function now() { return new Date().toISOString(); }

export function createOrchestration({ goal, brain, muscle, review = {}, fallback }, root = projectRoot()) {
  const config = loadConfig(root);
  const id = randomUUID();
  const run = { schema: "bm.orchestration.v1", id, goal: String(goal || "").trim(), brain, muscle, fallback: fallback || config.orchestrator.fallback, review: { enabled: review.enabled ?? config.orchestrator.review.enabled, maxReworks: review.maxReworks ?? config.orchestrator.review.maxReworks }, status: "QUEUED", attempt: 0, lease: null, history: [{ from: null, to: "QUEUED", at: now() }], created_at: now(), updated_at: now() };
  if (!run.goal || !brain?.provider || !muscle?.provider) throw new Error("goal, brain.provider, muscle.provider가 필요합니다.");
  writeState(name(id), run, root);
  const store = new ContextStore(root);
  try { store.createRun({ id, goal: run.goal, brain, muscle }); } finally { store.close(); }
  return run;
}

export function getOrchestration(id, root = projectRoot()) { return readState(name(id), root); }
export function listOrchestrations(root = projectRoot()) { return listStates("orchestration-", root); }
// 비정상 종료한 실행자의 lease는 만료 전이라도 막지 않는다.
export function leaseActive(run) {
  const lease = run?.lease;
  return Boolean(lease) && Date.parse(lease.expires_at) > Date.now() && (!Number.isInteger(lease.owner) || isAlive(lease.owner));
}

export function transitionOrchestration(id, next, details = {}, root = projectRoot()) {
  const run = getOrchestration(id, root);
  if (!run) throw new Error(`오케스트레이션을 찾을 수 없습니다: ${id}`);
  if (!RUN_STATES.includes(next) || !transitions[run.status]?.includes(next)) throw new Error(`허용되지 않은 상태 전이: ${run.status} -> ${next}`);
  const updated = { ...run, ...details, status: next, updated_at: now(), history: [...run.history, { from: run.status, to: next, at: now(), details }] };
  writeState(name(id), updated, root);
  const store = new ContextStore(root);
  try { store.transitionRun(id, run.status, next, details); } finally { store.close(); }
  return updated;
}

export function acquireLease(id, owner = process.pid, ttlMs = 300000, root = projectRoot()) {
  const run = getOrchestration(id, root);
  if (!run) throw new Error(`오케스트레이션을 찾을 수 없습니다: ${id}`);
  if (leaseActive(run) && run.lease.owner !== owner) throw new Error("오케스트레이션이 다른 실행자에 의해 잠겨 있습니다.");
  const updated = { ...run, lease: { owner, acquired_at: now(), expires_at: new Date(Date.now() + ttlMs).toISOString() }, updated_at: now() };
  writeState(name(id), updated, root);
  return updated.lease;
}

export function releaseLease(id, owner = process.pid, root = projectRoot()) {
  const run = getOrchestration(id, root);
  if (!run) throw new Error(`오케스트레이션을 찾을 수 없습니다: ${id}`);
  if (run.lease && run.lease.owner !== owner) throw new Error("lease 소유자가 아닙니다.");
  const updated = { ...run, lease: null, updated_at: now() };
  writeState(name(id), updated, root);
  return updated;
}

export function retryOrchestration(id, root = projectRoot()) {
  const run = getOrchestration(id, root);
  if (!run) throw new Error(`오케스트레이션을 찾을 수 없습니다: ${id}`);
  if (run.status !== "WAITING_QUOTA" || run.retry?.status !== "SCHEDULED" || !run.retry?.jobId) throw new Error("예약된 quota 재시도가 없습니다.");
  if (!run.retry.dueAt || Date.parse(run.retry.dueAt) > Date.now()) throw new Error("quota reset 시각이 아직 도래하지 않았습니다.");
  const store = new ContextStore(root);
  try {
    if (!store.updateRetry(run.retry.jobId, "RUNNING")) throw new Error("retry job이 이미 처리되었거나 없습니다.");
  } finally { store.close(); }
  return transitionOrchestration(id, "RETRY_WAIT", { retry: { ...run.retry, status: "RUNNING" } }, root);
}

export function recoverOrchestrations(root = projectRoot()) {
  const recoverable = new Set(["PLANNING", "PLAN_READY", "EXECUTING", "VERIFYING", "REVIEWING"]);
  const results = [];
  for (const run of listOrchestrations(root)) {
    if (!recoverable.has(run.status)) continue;
    if (leaseActive(run)) { results.push({ id: run.id, status: run.status, action: "LEASE_ACTIVE" }); continue; }
    const updated = transitionOrchestration(run.id, "NEEDS_USER", { recovery: { reason: "process_restart_review_required", recovered_at: now() } }, root);
    results.push({ id: updated.id, status: updated.status, action: "NEEDS_USER" });
  }
  return results;
}

function lineText(line) {
  try {
    const value = JSON.parse(line);
    if (value && typeof value === "object") {
      if (typeof value.result === "string") return value.result;
      if (typeof value.text === "string") return value.text;
      if (typeof value.delta?.text === "string") return value.delta.text;
      const content = value.message?.content || value.content;
      if (Array.isArray(content)) return content.map((item) => typeof item === "string" ? item : item?.text || "").join("");
      if (typeof content === "string") return content;
    }
  } catch {}
  return line;
}
// 답변만 모은다: stderr 로그는 버리고, claude stream-json은 최종 result 줄을 쓴다.
function outputText(events) {
  const lines = events.filter((event) => event.type === "output" && event.stream !== "stderr").flatMap((event) => event.data.split(/\r?\n/).filter(Boolean));
  for (const line of lines) {
    try { const value = JSON.parse(line); if (value?.type === "result" && typeof value.result === "string") return value.result; } catch {}
  }
  return lines.map(lineText).join("\n");
}
function safeOutput(value) { return redact(value).slice(-20000); }
async function collectEvents(adapter, request, root, signal) {
  const events = [];
  for await (const event of adapter.run(request, signal)) events.push(event);
  const usage = events.filter((event) => event.type === "usage" && event.usage);
  const quota = events.filter((event) => event.type === "quota" && event.quota);
  if (usage.length || quota.length) {
    const store = new ContextStore(root);
    try {
      for (const event of usage) store.recordUsage({ runId: request.runId, provider: request.provider, ...event.usage });
      for (const event of quota) store.recordQuota({ provider: request.provider, status: event.quota.status, resetAt: event.quota.resetAt, source: event.quota.source, confidence: event.quota.confidence });
    } finally { store.close(); }
  }
  return events;
}
function failureTail(events) { return safeOutput(events.filter((event) => event.type === "output").map((event) => event.data).join("")).slice(-800); }
function quotaFailure(events) {
  const failed = events.at(-1);
  const kind = failed?.type === "failed" && failed.errorKind ? failed.errorKind : classifyProviderError(outputText(events));
  // stream이 알려준 reset 시각을 쓴다. 소진 상태를 알린 이벤트를 우선한다.
  const observed = events.filter((event) => event.type === "quota" && event.quota?.resetAt).map((event) => event.quota);
  const streamReset = (observed.findLast((quota) => quota.status !== "allowed") || observed.at(-1))?.resetAt || null;
  if (kind === "quota_exhausted") return { resetAt: failed.resetAt || failed.quota?.resetAt || streamReset };
  for (const event of events.filter((item) => item.type === "output")) {
    try {
      const value = JSON.parse(event.data);
      const quota = value.quota || value.error?.quota;
      if (quota?.status === "exhausted" || quota?.errorKind === "quota_exhausted") return { resetAt: quota.reset_at || quota.resetAt || streamReset };
    } catch {}
  }
  return null;
}
function userRequired(id, provider, errorKind, root) { return transitionOrchestration(id, "NEEDS_USER", { providerError: { provider, errorKind } }, root); }
// 설정한 후보 중 아직 쓰지 않은 모델을 고른다. 다른 CLI로는 cross_provider를 허용했을 때만 바꾼다.
function chooseFallback(run, role, config) {
  const current = run[role]; const tried = [...(run.triedModels || []), `${current.provider}/${current.model || ""}`];
  const candidates = run.fallback?.enabled ? (run.fallback[role] || []).map((item) => ({ ...item, provider: item.provider || current.provider })) : [];
  const usable = candidates.filter((item) => !tried.includes(`${item.provider}/${item.model || ""}`) && (item.provider === current.provider || config.handoff?.cross_provider === true));
  const installed = usable.length ? [{ id: current.provider, installed: true, authenticated: true }, ...detectProviders()] : [];
  return { decision: decideFallback({ role, quota: { status: "exhausted" }, candidates: usable, installedProviders: installed }), tried };
}
function markQuotaWaiting(id, provider, role, quotaInfo, root, phase) {
  const run = getOrchestration(id, root); const config = loadConfig(root);
  const { decision, tried } = chooseFallback(run, role, config);
  const attempt = Number(run.attempt || 0);
  const retry = retryPlan({ resetAt: quotaInfo.resetAt, attempt, baseMs: Number(config.retry?.baseMs ?? 30000), maxMs: Number(config.retry?.maxMs ?? 3600000), jitterMs: Number(config.retry?.jitterMs ?? 0), graceMs: Number(config.retry?.graceMs ?? 60000) });
  const store = new ContextStore(root);
  let retryJobId = null;
  try {
    if (run.retry?.jobId) store.setRetryStatus(run.retry.jobId, "REPLACED");
    store.recordQuota({ provider, status: "exhausted", resetAt: quotaInfo.resetAt, source: "provider-error", confidence: "observed" });
    if (retry.status === "SCHEDULED") retryJobId = store.scheduleRetry({ runId: id, provider, role, dueAt: retry.dueAt, attempts: retry.attempt });
  } finally { store.close(); }
  return transitionOrchestration(id, "WAITING_QUOTA", { attempt: attempt + 1, triedModels: tried, quota: { provider, role, phase, status: "exhausted", source: "provider-error", resetAt: quotaInfo.resetAt }, fallbackDecision: decision, retry: { ...retry, jobId: retryJobId } }, root);
}
function wait(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted || ms <= 0) return resolve();
    const done = () => { clearTimeout(timer); signal?.removeEventListener("abort", done); resolve(); };
    const timer = setTimeout(done, Math.min(ms, 2 ** 31 - 1));
    signal?.addEventListener("abort", done, { once: true });
  });
}
// quota 대기에서 이어갈 방법이 있으면 RETRY_WAIT으로 바꾼 run을, 없으면 null을 돌려준다.
async function continueAfterQuota(run, { root, signal }) {
  const decision = run.fallbackDecision;
  if (decision?.action === "FALLBACK") {
    finishRetry(run, "REPLACED", root);
    return transitionOrchestration(run.id, "RETRY_WAIT", { [decision.role]: { provider: decision.provider, model: decision.model, effort: decision.effort }, fallbackDecision: null, retry: null }, root);
  }
  const resume = loadConfig(root).resume || {};
  const dueAt = Date.parse(run.retry?.dueAt || "");
  if (run.retry?.status !== "SCHEDULED" || !resume.enabled || !Number.isFinite(dueAt) || run.attempt > Number(resume.max_retries ?? 3)) return null;
  while (Date.now() < dueAt && !signal?.aborted) await wait(dueAt - Date.now(), signal);
  if (signal?.aborted) return transitionOrchestration(run.id, "CANCELLED", { reason: "cancelled_while_waiting_quota" }, root);
  return retryOrchestration(run.id, root);
}
function finishRetry(run, status, root) {
  if (!run?.retry?.jobId) return;
  const store = new ContextStore(root);
  try { store.setRetryStatus(run.retry.jobId, status); } finally { store.close(); }
}
function parsePlan(text) {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("Planner가 JSON 계획을 반환하지 않았습니다.");
  return validatePlan(JSON.parse(match[0]));
}

export async function executeOrchestration(id, options = {}) {
  const { root = projectRoot(), signal = null } = options;
  while (true) {
    const run = await runOnce(id, options);
    const next = run?.status === "WAITING_QUOTA" ? await continueAfterQuota(run, { root, signal }) : null;
    if (next?.status !== "RETRY_WAIT") return next || run;
  }
}

async function runOnce(id, { root = projectRoot(), adapters = {}, signal = null, timeoutMs = 0 } = {}) {
  let run = getOrchestration(id, root);
  if (!run) throw new Error(`오케스트레이션을 찾을 수 없습니다: ${id}`);
  const brain = adapters[run.brain.provider] || createAdapter(run.brain.provider);
  const muscle = adapters[run.muscle.provider] || createAdapter(run.muscle.provider);
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", abort, { once: true });
  }
  const timer = timeoutMs > 0 ? setTimeout(abort, timeoutMs) : null;
  const cancelled = (events) => events.at(-1)?.type === "cancelled" || controller.signal.aborted;
  const renewLease = () => acquireLease(id, process.pid, Math.max(timeoutMs, 30 * 60 * 1000) + 5 * 60 * 1000, root);
  // 일시 오류는 파일을 고치지 않는 단계(계획·검토)만 다시 시도한다.
  const collect = async (adapter, request) => {
    const { retry = {}, resume = {} } = loadConfig(root);
    for (let attempt = 0; ; attempt += 1) {
      renewLease();
      const events = await collectEvents(adapter, request, root, controller.signal);
      const last = events.at(-1);
      if (last?.type !== "failed" || last.errorKind !== "transient" || request.permissionPolicy !== "read-only" || !retry.enabled || attempt >= Number(resume.max_retries ?? 3)) return events;
      await wait(Math.min(Number(retry.maxMs ?? 3600000), Number(retry.baseMs ?? 30000) * 2 ** attempt), controller.signal);
      if (controller.signal.aborted) return [...events, { type: "cancelled" }];
    }
  };
  renewLease();
  try {
    // quota로 멈췄던 실행은 이미 끝난 단계를 다시 하지 않는다.
    const resumePhase = run.status === "RETRY_WAIT" && run.plan ? run.quota?.phase : null;
    let phase = ["execute", "review"].includes(resumePhase) ? resumePhase : "plan";
    let plan = run.plan;
    if (phase === "execute") run = transitionOrchestration(id, "EXECUTING", {}, root);
    else if (phase === "review") run = transitionOrchestration(id, "REVIEWING", {}, root);
    else {
      if (["QUEUED", "RETRY_WAIT"].includes(run.status)) run = transitionOrchestration(id, "PLANNING", {}, root);
      else if (run.status !== "PLANNING") throw new Error(`실행을 시작할 수 없는 상태입니다: ${run.status}`);
      const planPrompt = `${run.goal}\n반드시 JSON 객체만 반환하세요. constraints와 forbidden에는 구현 단계에 적용할 것만 적으세요. 필수 필드: goal, constraints, files, steps, acceptance, tests, forbidden. 읽기 전용으로 분석하고 파일을 수정하지 마세요.`;
      const planningEvents = await collect(brain, { provider: run.brain.provider, model: run.brain.model, effort: run.brain.effort, cwd: root, runId: id, prompt: planPrompt, permissionPolicy: "read-only" });
      if (cancelled(planningEvents)) return transitionOrchestration(id, "CANCELLED", { reason: timeoutMs > 0 && controller.signal.aborted ? "timeout_or_abort" : "cancelled" }, root);
      if (planningEvents.at(-1)?.type !== "completed") {
        const quotaInfo = quotaFailure(planningEvents);
        if (quotaInfo) return markQuotaWaiting(id, run.brain.provider, "brain", quotaInfo, root, "plan");
        const planningError = planningEvents.at(-1)?.errorKind;
        if (["auth_required", "permission_denied"].includes(planningError)) return userRequired(id, run.brain.provider, planningError, root);
        throw new Error(`Planner 실행이 완료되지 않았습니다.\n${failureTail(planningEvents)}`);
      }
      plan = parsePlan(outputText(planningEvents));
      run = transitionOrchestration(id, "PLAN_READY", { plan }, root);
      run = transitionOrchestration(id, "EXECUTING", {}, root);
    }
    const instruction = `목표: ${run.goal}\n다음 계획대로 이 workspace의 파일을 직접 수정해 구현하세요. 없는 파일은 새로 만드세요. .bm/과 .omc/는 도구 내부 기록이므로 건드리지 마세요. 끝나면 바꾼 파일과 내용을 짧게 보고하세요.\n${JSON.stringify(plan)}`;
    const rework = (round, output) => `${instruction}\n\nReviewer 지적(${round}):\n${output}\n지적을 반영하고 다시 실행하세요.`;
    let reviewRound = Number(run.reviewRound || 0);
    let executionPrompt = reviewRound ? rework(reviewRound, run.reviewOutput || "") : instruction;
    while (true) {
      if (phase !== "review") {
        const executionEvents = await collect(muscle, { provider: run.muscle.provider, model: run.muscle.model, effort: run.muscle.effort, cwd: root, runId: id, prompt: executionPrompt, permissionPolicy: "workspace-write" });
        if (cancelled(executionEvents)) return transitionOrchestration(id, "CANCELLED", { reason: timeoutMs > 0 && controller.signal.aborted ? "timeout_or_abort" : "cancelled" }, root);
        if (executionEvents.at(-1)?.type !== "completed") {
          const quotaInfo = quotaFailure(executionEvents);
          if (quotaInfo) return markQuotaWaiting(id, run.muscle.provider, "muscle", quotaInfo, root, "execute");
          const executionError = executionEvents.at(-1)?.errorKind;
          if (["auth_required", "permission_denied"].includes(executionError)) return userRequired(id, run.muscle.provider, executionError, root);
          throw new Error(`Executor 실행이 완료되지 않았습니다.\n${failureTail(executionEvents)}`);
        }
        run = transitionOrchestration(id, "VERIFYING", { executorOutput: safeOutput(outputText(executionEvents)) }, root);
        if (!run.review.enabled) {
          const completed = transitionOrchestration(id, "COMPLETED", {}, root);
          finishRetry(completed, "COMPLETED", root);
          return completed;
        }
        run = transitionOrchestration(id, "REVIEWING", {}, root);
      }
      phase = "execute";
      const reviewEvents = await collect(brain, { provider: run.brain.provider, model: run.brain.model, effort: run.brain.effort, cwd: root, runId: id, prompt: `다음 작업 결과를 계획의 목표·완료 기준·금지 사항에 비추어 workspace를 읽어 검토하고 PASS 또는 FAIL로 시작해 주세요. .bm/과 .omc/는 도구 내부 기록이므로 변경 사항으로 보지 마세요.\n원래 목표: ${run.goal}\n계획: ${JSON.stringify({ goal: plan.goal, acceptance: plan.acceptance, forbidden: plan.forbidden })}\n실행 결과:\n${run.executorOutput || ""}`, permissionPolicy: "read-only" });
      if (cancelled(reviewEvents)) return transitionOrchestration(id, "CANCELLED", { reason: timeoutMs > 0 && controller.signal.aborted ? "timeout_or_abort" : "cancelled" }, root);
      if (reviewEvents.at(-1)?.type !== "completed") {
        const quotaInfo = quotaFailure(reviewEvents);
        if (quotaInfo) return markQuotaWaiting(id, run.brain.provider, "brain", quotaInfo, root, "review");
        const reviewError = reviewEvents.at(-1)?.errorKind;
        if (["auth_required", "permission_denied"].includes(reviewError)) return userRequired(id, run.brain.provider, reviewError, root);
        throw new Error(`Reviewer 실행이 완료되지 않았습니다.\n${failureTail(reviewEvents)}`);
      }
      const reviewOutput = safeOutput(outputText(reviewEvents));
      if (/^[\s*#_`"]*PASS\b/i.test(reviewOutput)) {
        const completed = transitionOrchestration(id, "COMPLETED", { reviewOutput, reviewRound: reviewRound + 1 }, root);
        finishRetry(completed, "COMPLETED", root);
        return completed;
      }
      reviewRound += 1;
      if (reviewRound > Number(run.review.maxReworks || 0)) {
        const needsUser = transitionOrchestration(id, "NEEDS_USER", { reviewOutput, reviewRound }, root);
        finishRetry(needsUser, "BLOCKED", root);
        return needsUser;
      }
      run = transitionOrchestration(id, "EXECUTING", { reviewOutput, reviewRound }, root);
      executionPrompt = rework(reviewRound, reviewOutput);
    }
  } catch (error) {
    const current = getOrchestration(id, root);
    if (current && ["PLANNING", "PLAN_READY", "EXECUTING", "VERIFYING", "REVIEWING"].includes(current.status)) {
      const failed = transitionOrchestration(id, "FAILED", { error: error.message }, root);
      finishRetry(failed, "FAILED", root);
    }
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    releaseLease(id, process.pid, root);
  }
}
