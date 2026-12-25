import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { compressAndStore, measureCompression, recover } from "../src/context.mjs";
import { DEFAULT_CONFIG, writeConfig } from "../src/config.mjs";
import { ContextStore } from "../src/context-store.mjs";
import { buildRunArgs, classifyProviderError, eventsFromChild, parseProviderStreamLine, probeProvider, providerInvocation } from "../src/adapters.mjs";
import { acquireLease, createOrchestration, executeOrchestration, getOrchestration, recoverOrchestrations, retryOrchestration, transitionOrchestration, validatePlan } from "../src/orchestrator.mjs";
import { decideFallback, normalizeUsage, retryPlan } from "../src/quota.mjs";
import { detectProviders } from "../src/providers.mjs";
import { beginTask, finishTask } from "../src/guardrails.mjs";
import { clipToWidth, displayWidth, terminalWidth } from "../src/tui.mjs";

test("TUI는 한글 표시 폭을 고려해 줄을 자른다", () => {
  assert.equal(displayWidth("한글a"), 5);
  assert.equal(clipToWidth("한글a", 4), "한…");
  assert.equal(clipToWidth("short", 10), "short");
});

test("TUI는 resize 시 유효하지 않은 열 수에도 최소 폭을 유지한다", () => {
  assert.equal(terminalWidth(80), 79);
  assert.equal(terminalWidth(10), 20);
  assert.equal(terminalWidth(undefined), 79);
});

test("축약 원문은 SHA-256으로 복구된다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  try {
    const line = "repeated output line that is long enough to make recoverable shrinking useful ".repeat(4);
    const original = `${line}\n${line}\n${line}\n${line}\n\n\n\n끝`;
    const result = compressAndStore(original, root);
    assert.equal(result.changed, true);
    assert.equal(recover(result.reference, root), original);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("context 측정은 축약 전후 크기와 추정 토큰 절감을 분리해 반환한다", () => {
  const line = "repeated output line ".repeat(20);
  const result = measureCompression(`${line}\n${line}\n${line}\n${line}`);
  assert.equal(result.changed, true);
  assert.ok(result.originalBytes > result.compressedBytes);
  assert.ok(result.originalEstimatedTokens > result.compressedEstimatedTokens);
  assert.equal(result.savedBytes, result.originalBytes - result.compressedBytes);
});

test("설정 저장은 mode 범위를 지킨다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  try {
    writeConfig({ ...DEFAULT_CONFIG, mode: 4 }, "project", root);
    assert.equal(JSON.parse(readFileSync(join(root, ".bm", "config.json"), "utf8")).mode, 4);
    assert.throws(() => writeConfig({ ...DEFAULT_CONFIG, mode: 6 }, "project", root));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("provider adapter는 확인된 실행 플래그만 argv로 만든다", () => {
  assert.deepEqual(buildRunArgs({ provider: "codex", prompt: "계획", model: "verified-model", effort: "high", cwd: "C:/work", permissionPolicy: "read-only" }), ["exec", "--model", "verified-model", "-c", "model_reasoning_effort=high", "--sandbox", "read-only", "계획"]);
  assert.deepEqual(buildRunArgs({ provider: "codex", prompt: "이어가기", model: "verified-model", effort: "high", sessionRef: "session-1" }), ["exec", "resume", "session-1", "--model", "verified-model", "-c", "model_reasoning_effort=high", "이어가기"]);
  assert.deepEqual(buildRunArgs({ provider: "claude", prompt: "실행", model: "sonnet", effort: "high", cwd: "C:/work", permissionPolicy: "read-only" }), ["--print", "--verbose", "--output-format", "stream-json", "--model", "sonnet", "--effort", "high", "--add-dir", "C:/work", "--permission-mode", "plan", "--", "실행"]);
  assert.deepEqual(buildRunArgs({ provider: "agy", prompt: "x" }), ["-p", "x", "--mode", "plan"]);
});

test("설치되지 않은 AGY는 지원 완료로 표시하지 않는다", () => {
  const result = probeProvider("agy");
  if (result.installed) assert.equal(result.status, "installed");
  else assert.ok(["unsupported", "unavailable"].includes(result.status));
  const status = detectProviders().find((provider) => provider.id === "agy");
  assert.equal(status.authenticated, null);
  assert.equal(status.runnable, status.installed ? "unknown" : false);
});

test("provider capability는 모델별 effort와 permission mode의 불확실성을 보존한다", () => {
  for (const provider of ["codex", "claude"]) {
    const result = probeProvider(provider);
    if (!result.installed) continue;
    assert.equal(result.capabilities.supportedEffortsByModel, "unknown");
    assert.ok(Array.isArray(result.capabilities.permissionModes));
  }
});

for (const [provider, args] of [["codex", ["exec", "--help"]], ["claude", ["--help"]]]) {
  const available = probeProvider(provider).installed;
  test(`실제 ${provider} CLI help smoke는 모델 호출 없이 실행된다`, { skip: !available }, () => {
    const target = providerInvocation(provider);
    const result = spawnSync(target.command, [...target.prefix, ...args], { encoding: "utf8", windowsHide: true });
    assert.equal(result.status, 0, `${provider} help smoke failed: ${result.stderr}`);
    assert.match(`${result.stdout}\n${result.stderr}`, /Usage:/i);
  });
}

test("오케스트레이션 상태 전이와 lease 중복 실행 방지를 적용한다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  try {
    const run = createOrchestration({ goal: "작업", brain: { provider: "codex" }, muscle: { provider: "claude" } }, root);
    transitionOrchestration(run.id, "PLANNING", {}, root);
    transitionOrchestration(run.id, "PLAN_READY", {}, root);
    transitionOrchestration(run.id, "EXECUTING", {}, root);
    acquireLease(run.id, "one", 10000, root);
    assert.throws(() => acquireLease(run.id, "two", 10000, root), /다른 실행자/);
    assert.throws(() => transitionOrchestration(run.id, "COMPLETED", {}, root), /허용되지 않은/);
    const store = new ContextStore(root);
    assert.equal(store.db.prepare("SELECT status FROM runs WHERE id = ?").get(run.id).status, "EXECUTING");
    assert.equal(store.db.prepare("SELECT COUNT(*) AS count FROM run_events WHERE run_id = ?").get(run.id).count, 4);
    store.recordUsage({ runId: run.id, provider: "codex", inputTokens: 12, outputTokens: 8 });
    store.recordQuota({ provider: "codex", status: "unknown", confidence: "unknown" });
    const retryId = store.scheduleRetry({ runId: run.id, dueAt: new Date().toISOString() });
    assert.ok(retryId);
    store.close();
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("계획 검증은 실행 제약과 완료 조건을 누락 없이 요구한다", () => {
  assert.throws(() => validatePlan({ goal: "x" }), /계획 필드가 없습니다/);
  assert.doesNotThrow(() => validatePlan({ goal: "x", constraints: [], files: [], steps: [], acceptance: [], tests: [], forbidden: [] }));
});

test("quota fallback은 명확한 소진에서만 선택하고 알 수 없는 사용량은 합산하지 않는다", () => {
  assert.equal(normalizeUsage({ inputTokens: 2, outputTokens: 3 }).totalTokens, null);
  assert.equal(decideFallback({ role: "muscle", quota: { status: "unknown" }, candidates: [{ provider: "claude" }], installedProviders: [{ id: "claude", installed: true, authenticated: true }] }).action, "WAITING_QUOTA");
  assert.equal(decideFallback({ role: "muscle", quota: { status: "exhausted" }, candidates: [{ provider: "claude", model: "verified" }], installedProviders: [{ id: "claude", installed: true, authenticated: true }] }).provider, "claude");
  assert.equal(decideFallback({ role: "muscle", quota: { status: "auth_required" }, candidates: [{ provider: "claude" }], installedProviders: [{ id: "claude", installed: true, authenticated: true }] }).action, "NEEDS_USER");
  assert.equal(retryPlan({ resetAt: null }).status, "NEEDS_USER");
  assert.equal(retryPlan({ resetAt: new Date(Date.now() + 1000).toISOString(), attempt: 0, now: Date.now() }).status, "SCHEDULED");
});

test("mock adapter로 Planner-Executor-Reviewer 교차 실행을 검증한다", async () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  async function* events(text) { yield { type: "started" }; yield { type: "output", data: text }; yield { type: "completed" }; }
  const adapters = {
    codex: { run: async function* () { yield* events(JSON.stringify({ goal: "작업", constraints: [], files: [], steps: [], acceptance: [], tests: [], forbidden: [] })); } },
    claude: { run: async function* () { yield* events("작업 완료"); } },
  };
  try {
    const run = createOrchestration({ goal: "교차 실행", brain: { provider: "codex" }, muscle: { provider: "claude" }, review: { enabled: false } }, root);
    const result = await executeOrchestration(run.id, { root, adapters });
    assert.equal(result.status, "COMPLETED");
    assert.equal(result.plan.goal, "작업");
    assert.equal(result.executorOutput, "작업 완료");
    const reverse = createOrchestration({ goal: "역방향 교차 실행", brain: { provider: "claude" }, muscle: { provider: "codex" }, review: { enabled: false } }, root);
    const reverseAdapters = {
      claude: { run: async function* () { yield* events(JSON.stringify({ goal: "작업", constraints: [], files: [], steps: [], acceptance: [], tests: [], forbidden: [] })); } },
      codex: { run: async function* () { yield* events("역방향 작업 완료"); } },
    };
    const reverseResult = await executeOrchestration(reverse.id, { root, adapters: reverseAdapters });
    assert.equal(reverseResult.status, "COMPLETED");
    assert.equal(reverseResult.plan.goal, "작업");
    assert.equal(reverseResult.executorOutput, "역방향 작업 완료");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("stream-json envelope 안의 Planner 텍스트를 계획으로 복원한다", async () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  const plan = JSON.stringify({ goal: "envelope", constraints: [], files: [], steps: [], acceptance: [], tests: [], forbidden: [] });
  async function* events(text) { yield { type: "started" }; yield { type: "output", data: text }; yield { type: "completed" }; }
  const adapters = {
    codex: { run: async function* () { yield* events(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: plan }] } })); } },
    claude: { run: async function* () { yield* events("PASS executor"); } },
  };
  try {
    const run = createOrchestration({ goal: "envelope", brain: { provider: "codex" }, muscle: { provider: "claude" }, review: { enabled: false } }, root);
    const result = await executeOrchestration(run.id, { root, adapters });
    assert.equal(result.status, "COMPLETED");
    assert.equal(result.plan.goal, "envelope");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("review maxReworks 재작업과 quota exhausted 대기를 상태 머신으로 연결한다", async () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  let reviews = 0; let executions = 0;
  async function* events(text) { yield { type: "started" }; yield { type: "output", data: text }; yield { type: "completed" }; }
  const plan = JSON.stringify({ goal: "작업", constraints: [], files: [], steps: [], acceptance: [], tests: [], forbidden: [] });
  const adapters = {
    codex: { run: async function* (request) { if (request.prompt.includes("검토")) { reviews += 1; yield* events(reviews === 1 ? "FAIL 수정 필요" : "PASS 완료"); } else yield* events(plan); } },
    claude: { run: async function* () { executions += 1; yield* events("실행 완료"); } },
  };
  try {
    const run = createOrchestration({ goal: "재작업", brain: { provider: "codex" }, muscle: { provider: "claude" }, review: { enabled: true, maxReworks: 1 } }, root);
    const result = await executeOrchestration(run.id, { root, adapters });
    assert.equal(result.status, "COMPLETED");
    assert.equal(result.reviewRound, 2);
    assert.equal(executions, 2);

    const waiting = createOrchestration({ goal: "quota", brain: { provider: "codex" }, muscle: { provider: "claude" }, review: { enabled: false } }, root);
    const quotaAdapter = { run: async function* () { yield { type: "started" }; yield { type: "failed", errorKind: "quota_exhausted", resetAt: new Date(Date.now() + 60000).toISOString() }; } };
    const waitingResult = await executeOrchestration(waiting.id, { root, adapters: { codex: quotaAdapter, claude: adapters.claude } });
    assert.equal(waitingResult.status, "WAITING_QUOTA");
    assert.equal(waitingResult.retry.status, "SCHEDULED");
    const store = new ContextStore(root);
    assert.equal(store.db.prepare("SELECT status FROM quota_snapshots WHERE provider = ? ORDER BY id DESC LIMIT 1").get("codex").status, "exhausted");
    assert.equal(store.db.prepare("SELECT status FROM retry_jobs WHERE run_id = ?").get(waiting.id).status, "SCHEDULED");
    store.close();
    assert.throws(() => retryOrchestration(waiting.id, root), /아직 도래/);

    writeConfig({ retry: { baseMs: 0, maxMs: 0, jitterMs: 0, graceMs: 0 } }, "project", root);
    const ready = createOrchestration({ goal: "quota-ready", brain: { provider: "codex" }, muscle: { provider: "claude" }, review: { enabled: false } }, root);
    const readyAdapter = { run: async function* () { yield { type: "started" }; yield { type: "failed", errorKind: "quota_exhausted", resetAt: new Date(Date.now() - 1000).toISOString() }; } };
    const readyResult = await executeOrchestration(ready.id, { root, adapters: { codex: readyAdapter, claude: adapters.claude } });
    assert.equal(readyResult.status, "WAITING_QUOTA");
    const retried = retryOrchestration(ready.id, root);
    assert.equal(retried.status, "RETRY_WAIT");
    const retryStore = new ContextStore(root);
    assert.equal(retryStore.db.prepare("SELECT status FROM retry_jobs WHERE run_id = ? ORDER BY id DESC LIMIT 1").get(ready.id).status, "RUNNING");
    retryStore.close();
    const successAdapters = {
      codex: { run: async function* () { yield* events(plan); } },
      claude: { run: async function* () { yield* events("재실행 완료"); } },
    };
    const resumed = await executeOrchestration(ready.id, { root, adapters: successAdapters });
    assert.equal(resumed.status, "COMPLETED");
    const completedRetryStore = new ContextStore(root);
    assert.equal(completedRetryStore.db.prepare("SELECT status FROM retry_jobs WHERE run_id = ? ORDER BY id DESC LIMIT 1").get(ready.id).status, "COMPLETED");
    completedRetryStore.close();

    const authRun = createOrchestration({ goal: "auth", brain: { provider: "codex" }, muscle: { provider: "claude" }, review: { enabled: false } }, root);
    const authAdapter = { run: async function* () { yield { type: "started" }; yield { type: "failed", errorKind: "auth_required" }; } };
    const authResult = await executeOrchestration(authRun.id, { root, adapters: { codex: authAdapter, claude: adapters.claude } });
    assert.equal(authResult.status, "NEEDS_USER");
    assert.equal(authResult.providerError.errorKind, "auth_required");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("resume.enabled면 살아 있는 orchestrator가 quota reset 후 자동 재개한다", async () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  const plan = JSON.stringify({ goal: "자동 재개", constraints: [], files: [], steps: [], acceptance: [], tests: [], forbidden: [] });
  let planningAttempts = 0;
  async function* events(text) { yield { type: "started" }; yield { type: "output", data: text }; yield { type: "completed" }; }
  const adapters = {
    codex: { run: async function* () { planningAttempts += 1; if (planningAttempts === 1) { yield { type: "started" }; yield { type: "failed", errorKind: "quota_exhausted", resetAt: new Date(Date.now() - 1).toISOString() }; } else yield* events(plan); } },
    claude: { run: async function* () { yield* events("실행 완료"); } },
  };
  try {
    writeConfig({ resume: { enabled: true }, retry: { baseMs: 0, maxMs: 0, jitterMs: 0, graceMs: 0 } }, "project", root);
    const run = createOrchestration({ goal: "자동 재개", brain: { provider: "codex" }, muscle: { provider: "claude" }, review: { enabled: false } }, root);
    const result = await executeOrchestration(run.id, { root, adapters });
    assert.equal(result.status, "COMPLETED");
    assert.equal(planningAttempts, 2);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("provider stream usage는 확인된 필드만 구조화한다", () => {
  const result = parseProviderStreamLine(JSON.stringify({ usage: { input_tokens: 4, output_tokens: 6, cache_read_input_tokens: 2 } }), "claude");
  assert.deepEqual(result.usage, { inputTokens: 4, outputTokens: 6, cacheReadTokens: 2, cacheWriteTokens: null, reasoningTokens: null, source: "claude" });
  assert.equal(parseProviderStreamLine("not-json", "claude").usage, null);
});

test("Claude stream usage의 캐시 입력 필드를 보존한다", () => {
  const parsed = parseProviderStreamLine(JSON.stringify({ type: "assistant", message: { usage: { input_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 4, output_tokens: 5 } } }), "claude");
  assert.deepEqual(parsed.usage, { inputTokens: 2, outputTokens: 5, cacheReadTokens: 3, cacheWriteTokens: 4, reasoningTokens: null, source: "claude" });
});

test("Claude rate limit event의 상태와 reset 시각을 보존한다", () => {
  const parsed = parseProviderStreamLine(JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "allowed", unifiedWindows: { five_hour: { utilization: 0.11, resetsAt: 1796889600, status: "allowed" } } } }), "claude");
  assert.deepEqual(parsed.quota, { status: "allowed", resetAt: new Date(1796889600 * 1000).toISOString(), source: "claude-stream", confidence: "observed" });
});

test("provider child 출력은 종료 전에도 stream event로 전달된다", async () => {
  const child = new EventEmitter();
  child.stdout = new Readable({ read() {} });
  child.stderr = new Readable({ read() {} });
  const iterator = eventsFromChild(child, "fake");
  assert.equal((await iterator.next()).value.type, "started");
  const pending = iterator.next();
  child.stdout.push("첫 번째 출력\n");
  const event = await Promise.race([pending, new Promise((_, reject) => setTimeout(() => reject(new Error("stream event timeout")), 500))]);
  assert.equal(event.value.type, "output");
  assert.equal(event.value.data, "첫 번째 출력\n");
  child.stdout.push(null); child.stderr.push(null); child.emit("close", 0, null);
  const rest = [];
  for await (const value of { [Symbol.asyncIterator]: () => iterator }) rest.push(value);
  assert.equal(rest.at(-1).type, "completed");
});

test("provider 실패를 명세의 오류 종류로 보수적으로 분류한다", () => {
  assert.equal(classifyProviderError("rate limit exceeded"), "quota_exhausted");
  assert.equal(classifyProviderError("authentication required"), "auth_required");
  assert.equal(classifyProviderError("permission denied"), "permission_denied");
  assert.equal(classifyProviderError("unknown option --effort"), "unsupported");
  assert.equal(classifyProviderError("invalid config value"), "invalid_config");
  assert.equal(classifyProviderError("connection timeout"), "transient");
  assert.equal(classifyProviderError("unexpected failure"), "unknown");
});

test("orchestrator 취소는 provider 호출을 중단하고 CANCELLED를 보존한다", async () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  const controller = new AbortController();
  const adapter = { run: async function* (_request, signal) { yield { type: "started" }; if (signal.aborted) yield { type: "cancelled", signal: "SIGTERM" }; } };
  try {
    const run = createOrchestration({ goal: "cancel", brain: { provider: "codex" }, muscle: { provider: "claude" }, review: { enabled: false } }, root);
    controller.abort();
    const result = await executeOrchestration(run.id, { root, signal: controller.signal, adapters: { codex: adapter, claude: adapter } });
    assert.equal(result.status, "CANCELLED");
    const timeoutRun = createOrchestration({ goal: "timeout", brain: { provider: "codex" }, muscle: { provider: "claude" }, review: { enabled: false } }, root);
    const slowAdapter = { run: async function* (_request, signal) { yield { type: "started" }; await new Promise((resolve) => setTimeout(resolve, 10)); if (signal.aborted) yield { type: "cancelled", signal: "timeout" }; } };
    const timeoutResult = await executeOrchestration(timeoutRun.id, { root, timeoutMs: 1, adapters: { codex: slowAdapter, claude: slowAdapter } });
    assert.equal(timeoutResult.status, "CANCELLED");
    assert.equal(timeoutResult.reason, "timeout_or_abort");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("프로세스 재시작 복구는 만료 lease의 실행을 재개하지 않고 NEEDS_USER로 보낸다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  try {
    const run = createOrchestration({ goal: "restart", brain: { provider: "codex" }, muscle: { provider: "claude" } }, root);
    transitionOrchestration(run.id, "PLANNING", {}, root);
    transitionOrchestration(run.id, "PLAN_READY", {}, root);
    transitionOrchestration(run.id, "EXECUTING", {}, root);
    const recovered = recoverOrchestrations(root);
    assert.deepEqual(recovered, [{ id: run.id, status: "NEEDS_USER", action: "NEEDS_USER" }]);
    assert.equal(getOrchestration(run.id, root).recovery.reason, "process_restart_review_required");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("작업 상태는 완료 후 다시 시도할 수 있다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  try {
    const first = beginTask("one", root); assert.equal(first.attempts, 1);
    finishTask("one", "completed", 0, root);
    const second = beginTask("one", root); assert.equal(second.attempts, 2);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("WAL 정리만으로 DB가 한도 아래가 되면 기록을 삭제하지 않는다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  const store = new ContextStore(root);
  try {
    writeConfig({ contextOptimization: { storage: { maxDbMiB: 1 } } }, "project", root);
    const sessionId = store.createSession();
    store.index(sessionId, "source to retain");
    store.db.prepare("UPDATE sessions SET status = 'COMPLETED', last_active_at = ? WHERE id = ?").run(new Date().toISOString(), sessionId);
    const originalStats = store.stats.bind(store);
    let statsCalls = 0;
    store.maintenance = () => true;
    store.stats = () => {
      statsCalls += 1;
      const stats = originalStats();
      return statsCalls === 1 ? { ...stats, dbBytes: 512 * 1024 } : stats;
    };
    store.gc();
    assert.equal(store.db.prepare("SELECT COUNT(*) AS count FROM sources").get().count, 1);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test("WAL 정리가 막히면 기록 삭제를 보류한다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  const store = new ContextStore(root);
  let reader;
  try {
    const sessionId = store.createSession();
    store.index(sessionId, "source to retain");
    store.db.prepare("UPDATE sessions SET status = 'COMPLETED', last_active_at = ? WHERE id = ?").run(new Date(0).toISOString(), sessionId);
    reader = new Database(store.path);
    reader.pragma("busy_timeout = 0");
    reader.exec("BEGIN; SELECT COUNT(*) FROM sources;");
    store.db.pragma("busy_timeout = 0");
    store.db.prepare("UPDATE sessions SET last_active_at = ? WHERE id = ?").run(new Date(0).toISOString(), sessionId);
    store.gc();
    assert.equal(store.db.prepare("SELECT COUNT(*) AS count FROM sources").get().count, 1);
  } finally {
    try { reader?.exec("ROLLBACK"); } catch {}
    reader?.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Claude PostToolUse hook은 축약 응답과 복구 참조를 반환한다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  try {
    const line = "repeated tool output that is long enough to make recoverable shrinking useful ".repeat(4);
    const payload = { hook_event_name: "PostToolUse", session_id: "s1", tool_response: `${line}\n${line}\n${line}\n${line}` };
    const result = spawnSync(process.execPath, [join(process.cwd(), "scripts/native-hook.mjs"), "claude", "PostToolUse"], { cwd: root, input: JSON.stringify(payload), encoding: "utf8" });
    assert.equal(result.status, 0);
    const output = JSON.parse(result.stdout);
    assert.match(output.hookSpecificOutput.updatedToolOutput, /\[BM 원문: .+[a-f0-9]{64}\]/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("내부 orchestrator 실행은 hook 재귀를 차단한다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  try {
    const result = spawnSync(process.execPath, [join(process.cwd(), "scripts/native-hook.mjs"), "claude", "PostToolUse"], { cwd: root, env: { ...process.env, BM_INTERNAL_RUN_ID: "run-1" }, input: JSON.stringify({ hook_event_name: "PostToolUse", tool_response: "x" }), encoding: "utf8" });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, "");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
