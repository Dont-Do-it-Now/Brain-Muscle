import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildRunArgs, classifyProviderError, eventsFromChild } from "../src/adapters.mjs";
import { writeConfig } from "../src/config.mjs";
import { ContextStore } from "../src/context-store.mjs";
import { orchestrateOnHost } from "../src/orchestrate-host.mjs";
import { acquireLease, createOrchestration, executeOrchestration, leaseActive, getOrchestration, recoverOrchestrations, transitionOrchestration } from "../src/orchestrator.mjs";

const PLAN = JSON.stringify({ goal: "g", constraints: [], files: [], steps: [], acceptance: [], tests: [], forbidden: [] });
const FAST = { baseMs: 0, maxMs: 0, jitterMs: 0, graceMs: 0 };
const stageOf = (request) => request.permissionPolicy !== "read-only" ? "구현" : request.prompt.includes("검토하고 PASS") ? "검토" : "계획";
// respond(stage, n)이 문자열이면 답변, 객체면 실패 이벤트로 끝난다.
function fake(respond) {
  const calls = []; const counts = {};
  return { calls, run: async function* (request) {
    const stage = stageOf(request); counts[stage] = (counts[stage] || 0) + 1; calls.push([stage, request.model, request.prompt]);
    const answer = respond(stage, counts[stage], request);
    if (typeof answer === "string") { yield { type: "output", stream: "stdout", data: answer }; yield { type: "completed" }; return; }
    if (answer.quota) yield { type: "quota", quota: answer.quota };
    yield { type: "failed", errorKind: answer.errorKind };
  } };
}
async function scenario(config, respond, fallback) {
  const root = mkdtempSync(join(tmpdir(), "bm-rec-"));
  try {
    writeConfig(config, "project", root); const adapter = fake(respond);
    const run = createOrchestration({ goal: "작업", brain: { provider: "claude", model: "opus" }, muscle: { provider: "claude", model: "sonnet" }, fallback }, root);
    const result = await executeOrchestration(run.id, { root, adapters: { claude: adapter } });
    const store = new ContextStore(root); const jobs = store.db.prepare("SELECT status FROM retry_jobs").all().map((row) => row.status); store.close();
    return { result, jobs, calls: adapter.calls, stages: adapter.calls.map(([stage]) => stage) };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const done = (stage) => stage === "계획" ? PLAN : stage === "검토" ? "**PASS** 확인" : "완료";
const past = () => new Date(Date.now() - 1000).toISOString();

test("stream이 알려준 reset 시각으로 재개하고 끝난 단계는 다시 하지 않는다", async () => {
  const exhausted = { errorKind: "quota_exhausted", quota: { status: "rejected", resetAt: past() } };
  const { result, stages, jobs } = await scenario({ resume: { enabled: true }, retry: FAST }, (stage, n) => (stage !== "계획" && n === 1 ? exhausted : done(stage)));
  assert.equal(result.status, "COMPLETED"); assert.deepEqual(stages, ["계획", "구현", "구현", "검토", "검토"]);
  assert.deepEqual(jobs, ["REPLACED", "COMPLETED"]);
});

test("quota 재개는 max_retries에서 멈춘다", async () => {
  const { result, stages } = await scenario({ resume: { enabled: true, max_retries: 2 }, retry: FAST }, () => ({ errorKind: "quota_exhausted", quota: { status: "rejected", resetAt: past() } }));
  assert.equal(result.status, "WAITING_QUOTA"); assert.equal(stages.length, 3); assert.equal(result.attempt, 3);
});

test("fallback을 켜면 같은 CLI의 후보 모델로 이어서 실행한다", async () => {
  const fallback = { enabled: true, brain: [], muscle: [{ provider: "codex", model: "other-cli" }, { model: "haiku" }] };
  const respond = (stage, _, request) => (stage === "구현" && request.model === "sonnet" ? { errorKind: "quota_exhausted" } : done(stage));
  const on = await scenario({}, respond, fallback);
  assert.equal(on.result.status, "COMPLETED"); assert.deepEqual(on.calls.map(([stage, model]) => `${stage}:${model}`), ["계획:opus", "구현:sonnet", "구현:haiku", "검토:opus"]);
  assert.equal(on.result.fallback.enabled, true);
  const off = await scenario({}, respond, { ...fallback, enabled: false }); assert.equal(off.result.status, "WAITING_QUOTA");
  const none = await scenario({}, (stage) => (stage === "구현" ? { errorKind: "quota_exhausted" } : done(stage)), fallback); assert.equal(none.result.status, "WAITING_QUOTA"); assert.equal(none.stages.length, 3);
});

test("일시 오류 재시도는 켰을 때 읽기 전용 단계에만 적용한다", async () => {
  const flaky = (target) => (stage, n) => (stage === target && n === 1 ? { errorKind: "transient" } : done(stage));
  assert.equal((await scenario({ retry: { ...FAST, enabled: true } }, flaky("계획"))).result.status, "COMPLETED");
  await assert.rejects(scenario({ retry: FAST }, flaky("계획")), /Planner/);
  await assert.rejects(scenario({ retry: { ...FAST, enabled: true } }, flaky("구현")), /Executor/);
});

test("비정상 종료한 실행자의 lease는 막지 않고 복구 대상이 된다", async () => {
  const root = mkdtempSync(join(tmpdir(), "bm-rec-"));
  try {
    const run = createOrchestration({ goal: "x", brain: { provider: "claude" }, muscle: { provider: "claude" } }, root);
    transitionOrchestration(run.id, "PLANNING", {}, root);
    acquireLease(run.id, process.pid, 60000, root); assert.ok(leaseActive(getOrchestration(run.id, root)));
    await assert.rejects(orchestrateOnHost({ goal: "y", host: "claude", root, adapters: { claude: fake(done) } }), /이미 orchestrate/);
    transitionOrchestration(run.id, "PLAN_READY", { lease: { owner: spawnSync(process.execPath, ["-e", "0"]).pid, expires_at: new Date(Date.now() + 60000).toISOString() } }, root);
    assert.equal(recoverOrchestrations(root)[0].action, "NEEDS_USER");
    assert.equal((await orchestrateOnHost({ goal: "y", host: "claude", root, adapters: { claude: fake(done) } })).status, "COMPLETED");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("답변 본문의 단어를 provider 오류로 분류하지 않는다", async () => {
  const { spawn } = await import("node:child_process");
  const run = async (code) => { let last; for await (const event of eventsFromChild(spawn(process.execPath, ["-e", code]), "x")) last = event; return last.errorKind; };
  assert.equal(await run("console.log('authentication 기능 구현');console.log('y'.repeat(4000));console.error('segfault');process.exitCode=1"), "unknown");
  assert.equal(await run("console.error('usage limit reached');process.exitCode=1"), "quota_exhausted");
  assert.equal(classifyProviderError(""), "unknown");
});

test("설정 파일의 fallback과 maxReworks가 host 실행까지 전달된다", async () => {
  const root = mkdtempSync(join(tmpdir(), "bm-rec-"));
  try {
    writeConfig({ orchestrator: { review: { maxReworks: 1 }, fallback: { enabled: true, brain: [], muscle: [{ model: "haiku" }] } } }, "project", root);
    const adapter = fake((stage, n, request) => (stage === "구현" && request.model === "sonnet" ? { errorKind: "quota_exhausted" } : stage === "검토" && n === 1 ? "FAIL 고쳐 주세요" : done(stage)));
    const result = await orchestrateOnHost({ goal: "x", host: "claude", root, adapters: { claude: adapter } });
    assert.equal(result.status, "COMPLETED"); assert.deepEqual(adapter.calls.map(([stage, model]) => `${stage}:${model}`), ["계획:opus", "구현:sonnet", "구현:haiku", "검토:opus", "구현:haiku", "검토:opus"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("stdin으로 보내는 prompt는 명령줄에 남지 않는다", () => {
  const args = buildRunArgs({ provider: "claude", model: "opus", prompt: "", permissionPolicy: "read-only" });
  assert.ok(args.includes("-p") || args.includes("--print")); assert.ok(!args.includes("--") && !args.includes("") && !args.includes("null"), args.join(" "));
});
