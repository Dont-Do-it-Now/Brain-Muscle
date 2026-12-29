import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { createOrchestration, executeOrchestration, outputText, transitionOrchestration } from "../src/orchestrator.mjs";
import { buildRunArgs } from "../src/adapters.mjs";
import { hostOf, orchestrateOnHost } from "../src/orchestrate-host.mjs";

test("세 host 모두 모델을 명시해 실행 인자를 만든다", () => {
  assert.deepEqual(buildRunArgs({ provider: "agy", prompt: "계획", model: "m1", permissionPolicy: "read-only" }), ["-p", "계획", "--model", "m1", "--mode", "plan"]);
  assert.ok(buildRunArgs({ provider: "claude", prompt: "x", permissionPolicy: "workspace-write" }).includes("acceptEdits"));
  assert.match(buildRunArgs({ provider: "claude", prompt: "x", tools: "Read,Grep,Glob" }).join(" "), /--tools Read,Grep,Glob .*-- x$/);
  assert.deepEqual(buildRunArgs({ provider: "agy", prompt: "", model: "m1", permissionPolicy: "read-only" }).slice(0, 4), ["--input-format", "stream-json", "--output-format", "stream-json"]);
  assert.equal(outputText([{ type: "output", stream: "stdout", data: '{"event":"init"}\n{"event":"result","result":{"status":"SUCCESS","response":"PASS"}}\n' }]), "PASS");
  assert.equal(hostOf("codex-mcp-client"), "codex");
  assert.equal(hostOf("claude-code"), "claude");
  assert.equal(hostOf("antigravity-client"), "agy");
});

// 실제 adapter 대신 단계별로 답하고, 호출한 요청을 모은다.
async function go(work, { review = () => "PASS", setup = () => {}, ...options } = {}) {
  const root = mkdtempSync(join(tmpdir(), "bm-orch-")); const calls = []; const seen = []; let round = 0; let reviews = 0;
  // codex exec는 로그를 stderr로, 최종 답만 stdout으로 보낸다.
  const adapter = { run: async function* (request) {
    calls.push(request);
    const answer = request.permissionPolicy === "read-only" ? review(reviews += 1) : work(root, round += 1) || "done";
    yield { type: "output", stream: "stderr", data: "hook: SessionStart {noise}\n" };
    yield { type: "output", stream: "stdout", data: answer };
    yield { type: "completed" };
  } };
  try {
    writeFileSync(join(root, "old.txt"), "before\n"); setup(root);
    const host = options.host || "claude";
    const result = await orchestrateOnHost({ goal: "작업", host, root, adapters: { [host]: adapter }, onStage: (message) => seen.push(message), ...options });
    return { result, calls, seen, stages: result.stages.map((item) => item.stage) };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const check = { command: process.execPath, args: ["-e", "process.exit(require('fs').existsSync('ok') ? 0 : 1)"] };
const ok = (root) => { writeFileSync(join(root, "ok"), ""); };

test("orchestrate는 현재 host의 모델로 바로 구현하고 정리된 변경분을 한 번 검토한다", async () => {
  const run = await go((root) => { writeFileSync(join(root, "old.txt"), "after\n"); writeFileSync(join(root, "new.txt"), "새 파일\n"); }, { host: "codex" });
  assert.equal(run.result.status, "COMPLETED"); assert.deepEqual(run.stages, ["구현", "검토"]);
  assert.ok(run.calls.every((call) => call.provider === "codex" && call.model)); assert.notEqual(run.calls[0].model, run.calls[1].model);
  assert.match(run.seen.join(" / "), /구현.*검토/);
  const prompt = run.calls[1].prompt;
  for (const text of ["목표:\n작업", "-before", "+after", "+새 파일", "검사: 실행하지 않음"]) assert.ok(prompt.includes(text), text);
  assert.ok(!prompt.includes(".bm/state") && !prompt.includes("noise"));
});

test("git 저장소에서는 작업 전 변경을 빼고, 사용자의 index와 커밋을 건드리지 않는다", async () => {
  const git = (root, ...args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8" }).stdout;
  let before; let after; let objects;
  const state = (root) => git(root, "status", "--porcelain", "--", "old.txt", "mine.txt", "secret.env") + git(root, "rev-parse", "HEAD");
  const count = (root) => git(root, "count-objects");
  const run = await go((root) => { assert.equal(count(root), objects); before = state(root); writeFileSync(join(root, "made.txt"), "made\n"); after = () => state(root) + count(root); }, {
    setup: (root) => { git(root, "init", "-q"); writeFileSync(join(root, ".gitignore"), "secret.env\n"); git(root, "add", "."); git(root, "commit", "-qm", "base"); writeFileSync(join(root, "mine.txt"), "내 작업\n"); writeFileSync(join(root, "old.txt"), "내 수정\n"); writeFileSync(join(root, "secret.env"), "KEY=1\n"); objects = count(root); },
    review: () => { assert.equal(after(), before + objects); return "PASS"; },
  });
  assert.equal(run.result.status, "COMPLETED");
  const prompt = run.calls[1].prompt;
  assert.ok(prompt.includes("+made")); for (const text of ["내 작업", "내 수정", "KEY=1"]) assert.ok(!prompt.includes(text), text);
});

test("검사 실패, 막힘, 검토 지적은 한 번 고치고 그래도 안 되면 사용자에게 넘긴다", async () => {
  const direct = await go(ok, { check });
  assert.equal(direct.result.status, "COMPLETED"); assert.match(direct.calls[1].prompt, /검사: 통과/);
  const fixed = await go((root, round) => { if (round === 2) ok(root); }, { check, review: (n) => (n === 1 ? "PASS 라고 해도 검사 실패가 우선" : "PASS") });
  assert.equal(fixed.result.status, "COMPLETED"); assert.deepEqual(fixed.stages, ["구현", "검토", "구현", "검토"]); assert.match(fixed.calls[1].prompt, /검사 failed/); assert.match(fixed.calls[2].prompt, /검사 실패가 우선/);
  const blocked = await go((root, round) => (round === 1 ? "BLOCKED: 모순" : "done")); assert.deepEqual(blocked.stages, ["구현", "검토", "구현", "검토"]); assert.match(blocked.calls[1].prompt, /모순/);
  const rejected = await go(() => {}, { review: (n) => (n === 1 ? "FAIL 누락" : "PASS") }); assert.equal(rejected.result.status, "COMPLETED"); assert.match(rejected.calls[2].prompt, /누락/);
  const stuck = await go(() => {}, { check }); assert.equal(stuck.result.status, "NEEDS_USER"); assert.deepEqual(stuck.stages, ["구현", "검토", "구현"]);
  await assert.rejects(go(ok, { check: { command: 1 } }), /check/);
});

test("check 실행은 quota로 멈춘 진단 단계부터 이어간다", async () => {
  const root = mkdtempSync(join(tmpdir(), "bm-orch-")); const kinds = []; let limited = true;
  const adapter = { run: async function* (request) {
    const kind = request.permissionPolicy; kinds.push(kind);
    if (kind === "read-only" && limited) { limited = false; yield { type: "failed", errorKind: "quota_exhausted" }; return; }
    if (kinds.length > 2 && kind !== "read-only") writeFileSync(join(root, "ok"), "");
    yield { type: "output", stream: "stdout", data: kinds.length > 4 ? "PASS" : "x" }; yield { type: "completed" };
  } };
  try {
    const role = { provider: "claude", model: "m" };
    const run = createOrchestration({ goal: "g", brain: role, muscle: role, check: { command: process.execPath, args: ["-e", "process.exit(require('fs').existsSync('ok') ? 0 : 1)"] } }, root);
    assert.equal((await executeOrchestration(run.id, { root, adapters: { claude: adapter } })).status, "WAITING_QUOTA");
    transitionOrchestration(run.id, "RETRY_WAIT", {}, root);
    assert.equal((await executeOrchestration(run.id, { root, adapters: { claude: adapter } })).status, "COMPLETED");
    assert.deepEqual(kinds, ["workspace-write", "read-only", "read-only", "workspace-write", "read-only"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
