import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { listOrchestrations } from "../src/orchestrator.mjs";
import { parseSwarmPlan, swarmOnHost } from "../src/swarm.mjs";

const plan = (...workers) => JSON.stringify({ contract: "c", acceptance: ["a"], workers });
const two = plan({ name: "a", files: ["a.txt"], task: "A" }, { name: "b", files: ["b.txt"], task: "B" });
const NODE = process.execPath;

async function swarm(options, body) {
  const root = mkdtempSync(join(tmpdir(), "bm-swarm-"));
  writeFileSync(join(root, "package.json"), "{}");
  const calls = []; const state = { active: 0, peak: 0, reviews: 0 };
  const adapter = { run: async function* (request) {
    const kind = request.permissionPolicy === "read-only" ? (request.prompt.includes("PASS 또는 FAIL") ? "review" : "plan") : request.prompt.includes("문제가 나왔습니다") ? "fix" : "work";
    calls.push({ kind, ...request });
    state.active += 1; state.peak = Math.max(state.peak, state.active);
    await new Promise((done) => setTimeout(done, 30));
    const out = await options.reply?.(kind, request, root, state);
    state.active -= 1;
    if (out === "fail") { yield { type: "failed", errorKind: "auth_required" }; return; }
    yield { type: "output", stream: "stdout", data: out ?? (kind === "plan" ? options.plan || two : kind === "review" ? "PASS" : "done") };
    yield { type: "completed" };
  } };
  try { await body(await swarmOnHost({ goal: "g", host: "claude", root, adapters: { claude: adapter }, check: options.check }), calls, state, root); }
  finally { rmSync(root, { recursive: true, force: true }); }
}
const write = (kind, request, root) => { if (kind === "work") { const name = request.prompt.includes("작업자 'a'") ? "a" : "b"; writeFileSync(join(root, `${name}.txt`), name); } };

test("swarm은 작업자를 동시에 실행하고 검토를 통과해야 완료한다", () => swarm({ reply: write }, (result, calls, state, root) => {
  assert.equal(result.status, "COMPLETED");
  assert.equal(state.peak, 2);
  assert.deepEqual(calls.map((call) => [call.kind, call.model]), [["plan", "opus"], ["work", "sonnet"], ["work", "sonnet"], ["review", "opus"]]);
  assert.deepEqual(result.outside, []);
  assert.equal(listOrchestrations(root)[0].lease, null);
}));

test("나눌 수 없는 작업은 구현 호출 없이 멈춘다", () => swarm({ plan: plan({ name: "a", files: ["a.txt"], task: "A" }) }, (result, calls) => {
  assert.equal(result.status, "NEEDS_USER");
  assert.match(result.error, /not_splittable/);
  assert.deepEqual(calls.map((call) => call.kind), ["plan"]);
}));

test("계획은 겹치는 파일과 작업 폴더 밖 경로를 거부한다", () => {
  const root = process.cwd(); const worker = (name, file) => ({ name, files: [file], task: "t" });
  assert.throws(() => parseSwarmPlan(plan(worker("a", "x.js"), worker("b", "./x.js")), root), /같은 파일/);
  for (const file of ["../x", "/etc/x", ".git/config", ".bm/config.json", "src/*.js", "src", "."]) assert.throws(() => parseSwarmPlan(plan(worker("a", file)), root), /경로|폴더/, file);
  assert.throws(() => parseSwarmPlan(plan(...["a", "b", "c", "d", "e", "f"].map((name) => worker(name, name))), root), /최대/);
});

test("검사가 실패하면 한 번 고치고 검토는 생략하며, 계속 실패하면 사용자에게 넘긴다", async () => {
  const check = { command: NODE, args: ["-e", "process.exit(require('fs').existsSync('fixed') ? 0 : 1)"] };
  await swarm({ check, reply: (kind, request, root) => { write(kind, request, root); if (kind === "fix") writeFileSync(join(root, "fixed"), ""); } }, (result, calls) => {
    assert.equal(result.status, "COMPLETED"); assert.equal(result.check, "passed");
    assert.deepEqual(calls.map((call) => call.kind), ["plan", "work", "work", "fix"]);
  });
  await swarm({ check, reply: write }, (result, calls) => {
    assert.equal(result.status, "NEEDS_USER"); assert.match(result.error, /not_passed/);
    assert.ok(!calls.some((call) => call.kind === "review"));
  });
});

test("검토 지적은 한 번 고친 뒤 다시 검토한다", () => swarm({ reply: (kind, request, root, state) => { write(kind, request, root); if (kind === "review") return (state.reviews += 1) === 1 ? "FAIL 누락" : "PASS"; } }, (result, calls) => {
  assert.equal(result.status, "COMPLETED");
  assert.match(calls.find((call) => call.kind === "fix").prompt, /누락/);
}));

test("맡지 않은 파일 변경과 작업자 실패를 보고한다", async () => {
  await swarm({ reply: (kind, request, root) => { write(kind, request, root); if (kind === "work") writeFileSync(join(root, "extra.txt"), "x"); } }, (result) => assert.deepEqual(result.outside, ["extra.txt"]));
  await swarm({ reply: (kind, request, root) => (kind === "work" && request.prompt.includes("작업자 'b'") ? "fail" : write(kind, request, root)) }, (result) => {
    assert.equal(result.status, "NEEDS_USER"); assert.match(result.error, /auth_required/);
    assert.deepEqual(result.workers.map((worker) => worker.status), ["done", "failed"]);
  });
});
