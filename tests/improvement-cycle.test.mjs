import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { outline } from "../src/acceleration-core.mjs";
import { writeConfig } from "../src/config.mjs";
import { evaluateStopHook, initContinuousGoal, markGoalWaiting, pauseContinuousGoal, readContinuousGoalStatus, recordCycleOutcome, resumeContinuousGoal } from "../src/continuous-goal.mjs";
import { ContextStore } from "../src/context-store.mjs";
import { redact } from "../src/redact.mjs";
import { claimSpool, commitSpool, pendingSpool, releaseSpool, writeSpool } from "../src/spool.mjs";
import { compressToolOutput, detectCommandProcessor } from "../src/tool-compressor.mjs";

function withRoot(run) {
  const root = mkdtempSync(join(tmpdir(), "bm-imp-"));
  writeFileSync(join(root, "package.json"), "{}");
  try { return run(root); }
  finally { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
}

test("spool은 원자적으로 생성·선점·복원되며 오래된 claim을 복구한다", () => withRoot((root) => {
  writeSpool(root, { sessionId: "s1", provider: "claude", compression: { tool: "Bash", originalBytes: 1000, outputBytes: 100 } });
  const names = pendingSpool(root);
  assert.equal(names.length, 1);

  const claimed = claimSpool(root, names[0]);
  assert.ok(claimed);
  assert.equal(claimSpool(root, names[0]), null);
  assert.deepEqual(pendingSpool(root), []);

  // 오래된 .claim 파일은 다음 pendingSpool에서 다시 .json으로 복구된다.
  const stale = new Date(Date.now() - 10 * 60 * 1000);
  utimesSync(claimed.path, stale, stale);
  assert.deepEqual(pendingSpool(root), names);

  const reclaimed = claimSpool(root, names[0]);
  assert.ok(reclaimed);
  releaseSpool(reclaimed);
  assert.deepEqual(pendingSpool(root), names);

  const finalClaim = claimSpool(root, names[0]);
  commitSpool(finalClaim);
  assert.deepEqual(pendingSpool(root), []);
}));

test("drainSpool은 원문 파일이 없어도 압축 통계를 보존하고 gain.processors를 반환한다", () => withRoot((root) => {
  const missingHash = "a".repeat(64);
  writeSpool(root, {
    sessionId: "sess-1",
    provider: "claude",
    at: new Date().toISOString(),
    source: { reference: `sha256:${missingHash}`, label: "npm test" },
    compression: {
      tool: "Bash",
      command: "npm test",
      processor: "test",
      originalBytes: 4000,
      outputBytes: 400,
      originalTokens: 1000,
      outputTokens: 100,
      savedTokens: 900,
      status: "compressed",
      replacementAccepted: true,
      providerVisible: true,
      recoveryReference: `sha256:${missingHash}`,
      source: "claude-hook",
    },
  });
  const store = new ContextStore(root);
  try {
    const gain = store.gain(30);
    assert.equal(gain.total.events, 1);
    assert.equal(gain.total.original, 4000);
    assert.equal(gain.total.output, 400);
    assert.deepEqual(gain.processors.map((row) => row.name), ["test"]);
    assert.deepEqual(pendingSpool(root), []);
  } finally { store.close(); }
}));

test("claimSpool은 오래된 깨진 spool 파일을 영구 방치하지 않고 삭제한다", () => withRoot((root) => {
  const spoolDir = join(root, ".bm", "spool");
  mkdirSync(spoolDir, { recursive: true });
  const badName = "corrupt-old.json";
  const badPath = join(spoolDir, badName);
  writeFileSync(badPath, "{invalid-json", "utf8");
  const old = new Date(Date.now() - 2 * 60 * 1000);
  utimesSync(badPath, old, old);

  const claimed = claimSpool(root, badName);
  assert.equal(claimed, null);
  assert.equal(existsSync(badPath), false);
  assert.deepEqual(readdirSync(spoolDir), []);
}));

test("cleanRecovery는 보존 설정이 0이어도 오래된 고아 .tmp 파일을 회수한다", () => withRoot((root) => {
  const recoveryDir = join(root, ".bm", "recovery");
  mkdirSync(recoveryDir, { recursive: true });
  const hash = "b".repeat(64);
  const keepFile = join(recoveryDir, hash);
  const orphanTmp = join(recoveryDir, `${hash}.12345.1.tmp`);
  writeFileSync(keepFile, "original");
  writeFileSync(orphanTmp, "partial");
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
  utimesSync(orphanTmp, old, old);

  const store = new ContextStore(root);
  try {
    const removed = store.cleanRecovery(0);
    assert.equal(removed, 1);
    assert.equal(existsSync(keepFile), true);
    assert.equal(existsSync(orphanTmp), false);
    assert.deepEqual(readdirSync(recoveryDir), [hash]);
  } finally { store.close(); }
}));

test("redact는 추가 벤더 토큰과 URL 기본인증을 가린다", () => {
  const sample = [
    "https://alice:supersecret@example.com/repo",
    "AIzaSyD1234567890123456789012345678901234",
    "glpat-12345678901234567890",
    "github_pat_11ABCDEFG0123456789abcdef",
    "ASIAIOSFODNN7EXAMPLE",
    "npm_123456789012345678901234567890123456",
  ].join("\n");
  const masked = redact(sample);
  assert.doesNotMatch(masked, /supersecret/);
  assert.doesNotMatch(masked, /AIzaSyD/);
  assert.doesNotMatch(masked, /glpat-/);
  assert.doesNotMatch(masked, /github_pat_/);
  assert.doesNotMatch(masked, /ASIAIOSFODNN7EXAMPLE/);
  assert.doesNotMatch(masked, /npm_12345/);
  assert.match(masked, /https:\/\/\[REDACTED\]@example\.com\/repo/);
});

test("tool-compressor는 여러 커밋에서 생략된 trailer 수를 정확히 합산한다", () => {
  const gitLog = [
    "commit aaaaaaa1111111",
    "Signed-off-by: Alice <a@example.com>",
    "Reviewed-by: Bob <b@example.com>",
    "Acked-by: Carol <c@example.com>",
    "Tested-by: Dave <d@example.com>",
    "commit bbbbbbb2222222",
    "Signed-off-by: Eve <e@example.com>",
    "Reviewed-by: Frank <f@example.com>",
  ].join("\n");
  const res = compressToolOutput(gitLog, { command: "git log" });
  assert.match(res.output, /2 repeated commit trailer lines omitted/);
  assert.equal(res.omittedLines, 2);
});

test("tool-compressor는 lint/typecheck를 구분하고 오류 줄을 보존한다", () => {
  assert.equal(detectCommandProcessor("npx eslint src"), "lint");
  assert.equal(detectCommandProcessor("npx tsc --noEmit"), "typecheck");
  const lintOut = [
    "Checked 120 files in 42ms.",
    "Checked 120 files in 42ms.",
    "No fixes applied.",
    "src/app.ts:10:5 error Unexpected any",
    "1 problem (1 error, 0 warnings)",
  ].join("\n");
  const res = compressToolOutput(lintOut, { command: "eslint src" });
  assert.equal(res.processor, "lint");
  assert.match(res.output, /Unexpected any/);
  assert.match(res.output, /1 problem/);

  const tcOut = [
    "09:10:00 AM - Starting compilation in watch mode...",
    "File change detected. Starting incremental compilation...",
    "src/index.ts(12,3): error TS2322: Type 'string' is not assignable to type 'number'.",
    "Found 1 error.",
  ].join("\n");
  const tcRes = compressToolOutput(tcOut, { command: "tsc --noEmit" });
  assert.equal(tcRes.processor, "typecheck");
  assert.match(tcRes.output, /error TS2322/);
  assert.match(tcRes.output, /Found 1 error/);
});

test("outline은 주석 줄 안의 선언 키워드를 제외한다", () => {
  const code = [
    "// function fakeInComment() {}",
    "/* class AlsoFake {} */",
    "* type DocType = string;",
    "# export default ignored",
    "export function realFn() {}",
  ].join("\n");
  const symbols = outline(code);
  assert.deepEqual(symbols, ["5: export function realFn() {}"]);
});

test("writeConfig는 음수나 비유한 숫자 설정을 거부한다", () => withRoot((root) => {
  assert.throws(() => writeConfig({ context: { maxReadKiB: -1 } }, "project", root), /0 이상/);
  assert.throws(() => writeConfig({ context: { compression: { maxChars: Number.NaN } } }, "project", root), /0 이상/);
  assert.throws(() => writeConfig({ contextOptimization: { storage: { retentionDays: Number.POSITIVE_INFINITY } } }, "project", root), /0 이상/);
}));

test("선택적 trigram 색인은 3자 이상 부분 일치를 찾고 삭제 시 함께 정리한다", () => withRoot((root) => {
  writeConfig({ contextOptimization: { storage: { trigramIndex: true } } }, "project", root);
  const store = new ContextStore(root);
  try {
    const sid = store.createSession({ provider: "claude" });
    const indexed = store.index(sid, "prefix rareNeedle suffix 데이터베이스 오류");
    assert.equal(indexed.stored, true);
    assert.equal(store.doctor().trigram, true);
    assert.equal(store.searchTrigram("Needle", sid, 5).length, 1);
    assert.equal(store.searchTrigram("베이스", sid, 5).length, 1);
    assert.equal(store.searchTrigram("오류", sid, 5).length, 0);
    assert.equal(store.search("오류", sid, 5).length, 1);
    store.removeSources([indexed.sourceId]);
    assert.equal(store.searchTrigram("Needle", sid, 5).length, 0);
  } finally { store.close(); }
}));

test("backfillTrigram은 기존 청크를 소급 색인하고 중복 실행 시 0건을 반환한다", () => withRoot((root) => {
  const store = new ContextStore(root);
  try {
    const sid = store.createSession({ provider: "claude" });
    store.index(sid, "legacy rareToken 데이터베이스");
    assert.equal(store.hasTrigramTable(), false);
    assert.equal(store.backfillTrigram(), 1);
    assert.equal(store.backfillTrigram(), 0);
    assert.equal(store.searchTrigram("Token", sid, 5).length, 1);
  } finally { store.close(); }
}));

test("continuous-goal은 기존 상태를 보존하고 무진행 누적 시 circuit breaker를 작동한다", () => withRoot((root) => {
  const first = initContinuousGoal(root, { goal: "지속 개선 테스트" });
  assert.equal(first.created, true);
  assert.equal(initContinuousGoal(root, { goal: "덮어쓰면 안됨" }).created, false);
  assert.equal(readContinuousGoalStatus(root).shouldContinue, true);
  assert.equal(readContinuousGoalStatus(root).circuitBreaker.maxNoProgress, 5);

  for (let i = 1; i <= 4; i += 1) {
    recordCycleOutcome(root, { madeProgress: false, notes: `${i}회 무진행` });
    assert.equal(readContinuousGoalStatus(root).shouldContinue, true);
  }

  const tripped = recordCycleOutcome(root, { madeProgress: false, notes: "5회 무진행" });
  assert.equal(tripped.circuitBreakerTripped, true);
  assert.equal(tripped.state.status, "needs_user");
  assert.equal(readContinuousGoalStatus(root).shouldContinue, false);

  const reset = recordCycleOutcome(root, { madeProgress: true, completedItems: ["IMP-X"], notes: "재개" });
  assert.equal(reset.circuitBreakerTripped, false);
  assert.equal(reset.state.no_progress_streak, 0);
  assert.deepEqual(reset.state.completed_items, ["IMP-X"]);
}));

test("writeConfig는 continuousGoal의 잘못된 주기 값과 음수를 거부한다", () => withRoot((root) => {
  assert.throws(() => writeConfig({ continuousGoal: { externalResearchCycle: "invalid" } }, "project", root), /externalResearchCycle/);
  assert.throws(() => writeConfig({ continuousGoal: { maxCyclesPerRun: -1 } }, "project", root), /0 이상/);
  assert.throws(() => writeConfig({ continuousGoal: { circuitBreakerMaxNoProgress: -2 } }, "project", root), /0 이상/);
  assert.throws(() => writeConfig({ guardrails: { max_attempts: -1 } }, "project", root), /0 이상/);
  assert.throws(() => writeConfig({ guardrails: { max_parallel: -1 } }, "project", root), /0 이상/);
  assert.throws(() => writeConfig({ guardrails: { max_runtime_minutes: Number.NaN } }, "project", root), /0 이상/);
  assert.throws(() => writeConfig({ resume: { max_retries: -3 } }, "project", root), /0 이상/);
}));

test("evaluateStopHook은 continuousGoal 활성 시 자동 재진입을 반환하고 한도·pause에서 멈춘다", () => withRoot((root) => {
  initContinuousGoal(root, { goal: "연속 개선", autoEnable: false });
  assert.equal(evaluateStopHook(root), null);

  initContinuousGoal(root, { goal: "연속 개선" });
  writeConfig({ continuousGoal: { enabled: true, maxCyclesPerRun: 2, circuitBreakerMaxNoProgress: 2 } }, "project", root);
  const first = evaluateStopHook(root);
  assert.equal(first?.decision, "block");
  assert.match(first.reason, /1\/2/);
  assert.match(first.reason, /pending_items가 비어 있어도 멈추지 마라/);
  assert.doesNotMatch(first.reason, /circuit breaker로 안전하게 종료하라/);

  // countBlock: false(AGY HANDOFF 등)는 stop_blocks를 소모하지 않는다.
  const peek = evaluateStopHook(root, { countBlock: false });
  assert.equal(peek?.decision, "block");
  assert.equal(readContinuousGoalStatus(root).state.stop_blocks, 1);

  // 실제 진전을 기록하면 stop_blocks가 초기화되어 작업 중간에 끊기지 않는다.
  recordCycleOutcome(root, { madeProgress: true, notes: "진전 있음" });
  assert.equal(readContinuousGoalStatus(root).state.stop_blocks, 0);

  const afterProgress = evaluateStopHook(root);
  assert.equal(afterProgress?.decision, "block");
  assert.match(afterProgress.reason, /1\/2/);

  const second = evaluateStopHook(root);
  assert.equal(second?.decision, "block");
  assert.match(second.reason, /2\/2/);

  assert.equal(evaluateStopHook(root), null);
  assert.equal(readContinuousGoalStatus(root).state.status, "paused");

  resumeContinuousGoal(root);
  assert.equal(evaluateStopHook(root)?.decision, "block");

  pauseContinuousGoal(root);
  assert.equal(evaluateStopHook(root), null);
}));

test("evaluateStopHook은 goal을 시작한 세션만 막고 다른 세션은 상태도 바꾸지 않는다", () => withRoot((root) => {
  const { path } = initContinuousGoal(root, { goal: "세션 구분", sessionId: "a" });
  const before = readFileSync(path, "utf8");
  assert.equal(evaluateStopHook(root, { session_id: "b" }), null);
  assert.equal(readFileSync(path, "utf8"), before);
  assert.equal(evaluateStopHook(root, { session_id: "a" })?.decision, "block");

  // 새 세션에서 다시 시작하면 소유권이 옮겨 간다.
  resumeContinuousGoal(root, { sessionId: "b" });
  assert.equal(evaluateStopHook(root, { session_id: "a" }), null);
  assert.equal(evaluateStopHook(root, { session_id: "b" })?.decision, "block");
  initContinuousGoal(root, { sessionId: "c" });
  assert.equal(evaluateStopHook(root, { session_id: "c" })?.decision, "block");

  // 세션을 모르면 처음 멈춘 세션이 소유한다.
  resumeContinuousGoal(root);
  assert.equal(evaluateStopHook(root, { session_id: "d" })?.decision, "block");
  assert.equal(evaluateStopHook(root, { session_id: "a" }), null);
}));

test("AGY Stop hook은 goal 대화의 정상 종료에서만 continue를 반환한다", () => withRoot((root) => {
  initContinuousGoal(root, { sessionId: "conv" });
  const { BM_INTERNAL_RUN_ID, BM_PROJECT_DIR, ...env } = process.env;
  const stop = (extra = {}) => JSON.parse(spawnSync(process.execPath, [resolve("scripts/agy-session-hook.mjs"), "stop"], {
    input: JSON.stringify({ cwd: root, conversationId: "conv", terminationReason: "NO_TOOL_CALL", fullyIdle: true, ...extra }), encoding: "utf8", env,
  }).stdout);
  assert.deepEqual(stop({ conversationId: "other" }), {});
  assert.deepEqual(stop({ terminationReason: "USER_CANCELED" }), {});
  // 끝나지 않는 백그라운드 작업이 있어도 이어가고, bm goal wait 대기 중에만 턴을 끝낸다.
  assert.match(stop({ fullyIdle: false }).reason, /백그라운드 작업이 아직 실행 중/);
  markGoalWaiting(root, 60_000);
  assert.deepEqual(stop({ fullyIdle: false }), {});
  markGoalWaiting(root, -1);
  assert.equal(stop({ executionNum: 0 }).decision, "continue");
  // 한 턴의 재진입 한도 직전에는 백그라운드 대기로 새 턴을 연다.
  assert.match(stop({ executionNum: 8 }).reason, /bm goal wait/);
}));
