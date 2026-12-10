import { randomUUID } from "node:crypto";
import { loadConfig, projectRoot } from "./config.mjs";
import { readState, writeState } from "./state.mjs";
import { readdirSync } from "node:fs";
import { stateDir } from "./state.mjs";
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
  RETRY_WAIT: ["PLANNING", "EXECUTING", "CANCELLED", "FAILED"],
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
  const run = { schema: "bm.orchestration.v1", id, goal: String(goal || "").trim(), brain, muscle, fallback: fallback || config.orchestrator.fallback, review: { enabled: review.enabled ?? config.orchestrator.review.enabled, maxRounds: review.maxRounds ?? config.orchestrator.review.maxRounds }, status: "QUEUED", attempt: 0, lease: null, history: [{ from: null, to: "QUEUED", at: now() }], created_at: now(), updated_at: now() };
  if (!run.goal || !brain?.provider || !muscle?.provider) throw new Error("goal, brain.provider, muscle.provider가 필요합니다.");
  writeState(name(id), run, root);
  const store = new ContextStore(root);
  try { store.createRun({ id, goal: run.goal, brain, muscle }); } finally { store.close(); }
  return run;
}

export function getOrchestration(id, root = projectRoot()) { return readState(name(id), root); }
export function listOrchestrations(root = projectRoot()) { return readdirSync(stateDir(root), { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.startsWith("orchestration-") && entry.name.endsWith(".json")).map((entry) => readState(entry.name.slice(0, -5), root)).filter(Boolean); }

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
  if (run.lease && Date.parse(run.lease.expires_at) > Date.now() && run.lease.owner !== owner) throw new Error("오케스트레이션이 다른 실행자에 의해 잠겨 있습니다.");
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
    if (run.lease && Date.parse(run.lease.expires_at) > Date.now()) { results.push({ id: run.id, status: run.status, action: "LEASE_ACTIVE" }); continue; }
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
function outputText(events) { return events.filter((event) => event.type === "output").map((event) => event.data.split(/\r?\n/).filter(Boolean).map(lineText).join("\n")).join("\n"); }
function safeOutput(value) { return String(value || "").replace(/(api[_-]?key|token|password|secret)(\s*[:=]\s*)([^\s,;]+)/gi, "$1$2[REDACTED]").slice(-20000); }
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
function quotaFailure(events) {
  const failed = events.at(-1);
  const kind = failed?.type === "failed" ? failed.errorKind : classifyProviderError(outputText(events));
  if (kind === "quota_exhausted") return { resetAt: failed.resetAt || failed.quota?.resetAt || null };
  for (const event of events.filter((item) => item.type === "output")) {
    try {
      const value = JSON.parse(event.data);
      const quota = value.quota || value.error?.quota;
      if (quota?.status === "exhausted" || quota?.errorKind === "quota_exhausted") return { resetAt: quota.reset_at || quota.resetAt || null };
    } catch {}
  }
  return /(?:quota|rate limit|too many requests|usage limit)/i.test(outputText(events)) ? { resetAt: null } : null;
}
function userRequired(id, provider, errorKind, root) { return transitionOrchestration(id, "NEEDS_USER", { providerError: { provider, errorKind } }, root); }
function markQuotaWaiting(id, provider, role, quotaInfo, root) {
  const run = getOrchestration(id, root);
  const candidates = run?.fallback?.enabled ? (run.fallback[role] || []) : [];
  const fallback = decideFallback({ role, quota: { status: "exhausted" }, candidates, installedProviders: detectProviders() });
  const config = loadConfig(root);
  const retry = retryPlan({ resetAt: quotaInfo.resetAt, attempt: run?.attempt || 0, baseMs: Number(config.retry?.baseMs ?? 30000), maxMs: Number(config.retry?.maxMs ?? 3600000), jitterMs: Number(config.retry?.jitterMs ?? 0), graceMs: Number(config.retry?.graceMs ?? 60000) });
  const store = new ContextStore(root);
  let retryJobId = null;
  try {
    if (run?.retry?.jobId) store.setRetryStatus(run.retry.jobId, "REPLACED");
    store.recordQuota({ provider, status: "exhausted", resetAt: quotaInfo.resetAt, source: "provider-error", confidence: "observed" });
    if (retry.status === "SCHEDULED") retryJobId = store.scheduleRetry({ runId: id, provider, role, dueAt: retry.dueAt, attempts: retry.attempt });
  } finally { store.close(); }
  return transitionOrchestration(id, "WAITING_QUOTA", { quota: { provider, status: "exhausted", source: "provider-error", resetAt: quotaInfo.resetAt }, fallback, retry: { ...retry, jobId: retryJobId } }, root);
}
async function autoResumeQuota(run, { root, adapters, signal, timeoutMs }) {
  if (!run || run.status !== "WAITING_QUOTA" || run.retry?.status !== "SCHEDULED" || !loadConfig(root).resume?.enabled) return run;
  const dueAt = Date.parse(run.retry.dueAt || "");
  if (!Number.isFinite(dueAt)) return run;
  const waitMs = Math.max(0, dueAt - Date.now());
  if (signal?.aborted) return transitionOrchestration(run.id, "CANCELLED", { reason: "cancelled_while_waiting_quota" }, root);
  if (waitMs > 0) await new Promise((resolve) => {
    const timer = setTimeout(resolve, waitMs);
    signal?.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });
  if (signal?.aborted) return transitionOrchestration(run.id, "CANCELLED", { reason: "cancelled_while_waiting_quota" }, root);
  retryOrchestration(run.id, root);
  return executeOrchestration(run.id, { root, adapters, signal, timeoutMs });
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

export async function executeOrchestration(id, { root = projectRoot(), adapters = {}, signal = null, timeoutMs = 0 } = {}) {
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
  acquireLease(id, process.pid, 30 * 60 * 1000, root);
  try {
    if (["QUEUED", "RETRY_WAIT"].includes(run.status)) run = transitionOrchestration(id, "PLANNING", {}, root);
    else if (run.status !== "PLANNING") throw new Error(`실행을 시작할 수 없는 상태입니다: ${run.status}`);
    const planPrompt = `${run.goal}\n반드시 JSON 객체만 반환하세요. 필수 필드: goal, constraints, files, steps, acceptance, tests, forbidden. 읽기 전용으로 분석하고 파일을 수정하지 마세요.`;
    const planningEvents = await collectEvents(brain, { provider: run.brain.provider, model: run.brain.model, effort: run.brain.effort, cwd: root, runId: id, prompt: planPrompt, permissionPolicy: "read-only" }, root, controller.signal);
    if (cancelled(planningEvents)) return transitionOrchestration(id, "CANCELLED", { reason: timeoutMs > 0 && controller.signal.aborted ? "timeout_or_abort" : "cancelled" }, root);
    if (planningEvents.at(-1)?.type !== "completed") {
      const quotaInfo = quotaFailure(planningEvents);
      if (quotaInfo) return autoResumeQuota(markQuotaWaiting(id, run.brain.provider, "brain", quotaInfo, root), { root, adapters, signal, timeoutMs });
      const planningError = planningEvents.at(-1)?.errorKind;
      if (["auth_required", "permission_denied"].includes(planningError)) return userRequired(id, run.brain.provider, planningError, root);
      throw new Error("Planner 실행이 완료되지 않았습니다.");
    }
    const plan = parsePlan(outputText(planningEvents));
    run = transitionOrchestration(id, "PLAN_READY", { plan }, root);
    run = transitionOrchestration(id, "EXECUTING", {}, root);
    let executionPrompt = JSON.stringify(plan);
    let reviewRound = 0;
    while (true) {
      const executionEvents = await collectEvents(muscle, { provider: run.muscle.provider, model: run.muscle.model, effort: run.muscle.effort, cwd: root, runId: id, prompt: executionPrompt, permissionPolicy: "workspace-write" }, root, controller.signal);
      if (cancelled(executionEvents)) return transitionOrchestration(id, "CANCELLED", { reason: timeoutMs > 0 && controller.signal.aborted ? "timeout_or_abort" : "cancelled" }, root);
      if (executionEvents.at(-1)?.type !== "completed") {
        const quotaInfo = quotaFailure(executionEvents);
        if (quotaInfo) return autoResumeQuota(markQuotaWaiting(id, run.muscle.provider, "muscle", quotaInfo, root), { root, adapters, signal, timeoutMs });
        const executionError = executionEvents.at(-1)?.errorKind;
        if (["auth_required", "permission_denied"].includes(executionError)) return userRequired(id, run.muscle.provider, executionError, root);
        throw new Error("Executor 실행이 완료되지 않았습니다.");
      }
      run = transitionOrchestration(id, "VERIFYING", { executorOutput: safeOutput(outputText(executionEvents)) }, root);
      if (!run.review.enabled) {
        const completed = transitionOrchestration(id, "COMPLETED", {}, root);
        finishRetry(completed, "COMPLETED", root);
        return completed;
      }
      run = transitionOrchestration(id, "REVIEWING", {}, root);
      const reviewEvents = await collectEvents(brain, { provider: run.brain.provider, model: run.brain.model, effort: run.brain.effort, cwd: root, runId: id, prompt: `다음 작업 결과를 검토하고 PASS 또는 FAIL로 시작해 주세요.\n${run.executorOutput || ""}`, permissionPolicy: "read-only" }, root, controller.signal);
      if (cancelled(reviewEvents)) return transitionOrchestration(id, "CANCELLED", { reason: timeoutMs > 0 && controller.signal.aborted ? "timeout_or_abort" : "cancelled" }, root);
      if (reviewEvents.at(-1)?.type !== "completed") {
        const quotaInfo = quotaFailure(reviewEvents);
        if (quotaInfo) return autoResumeQuota(markQuotaWaiting(id, run.brain.provider, "brain", quotaInfo, root), { root, adapters, signal, timeoutMs });
        const reviewError = reviewEvents.at(-1)?.errorKind;
        if (["auth_required", "permission_denied"].includes(reviewError)) return userRequired(id, run.brain.provider, reviewError, root);
        throw new Error("Reviewer 실행이 완료되지 않았습니다.");
      }
      const reviewOutput = safeOutput(outputText(reviewEvents));
      if (/^\s*PASS\b/i.test(reviewOutput)) {
        const completed = transitionOrchestration(id, "COMPLETED", { reviewOutput, reviewRound: reviewRound + 1 }, root);
        finishRetry(completed, "COMPLETED", root);
        return completed;
      }
      reviewRound += 1;
      if (reviewRound >= Number(run.review.maxRounds || 0)) {
        const needsUser = transitionOrchestration(id, "NEEDS_USER", { reviewOutput, reviewRound }, root);
        finishRetry(needsUser, "BLOCKED", root);
        return needsUser;
      }
      run = transitionOrchestration(id, "EXECUTING", { reviewOutput, reviewRound }, root);
      executionPrompt = `${JSON.stringify(plan)}\n\nReviewer 지적(${reviewRound}):\n${reviewOutput}\n지적을 반영하고 다시 실행하세요.`;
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
