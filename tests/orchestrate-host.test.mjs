import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildRunArgs } from "../src/adapters.mjs";
import { hostOf, orchestrateOnHost } from "../src/orchestrate-host.mjs";

test("세 host 모두 모델을 명시해 실행 인자를 만든다", () => {
  assert.deepEqual(buildRunArgs({ provider: "agy", prompt: "계획", model: "m1", permissionPolicy: "read-only" }), ["-p", "계획", "--model", "m1", "--mode", "plan"]);
  assert.ok(buildRunArgs({ provider: "claude", prompt: "x", permissionPolicy: "workspace-write" }).includes("acceptEdits"));
  assert.equal(hostOf("codex-mcp-client"), "codex");
  assert.equal(hostOf("claude-code"), "claude");
  assert.equal(hostOf("antigravity-client"), "agy");
});

test("orchestrate는 현재 host의 모델만 쓰고 계획→실행→검토를 마친다", async () => {
  const root = mkdtempSync(join(tmpdir(), "bm-orch-"));
  const calls = [];
  const plan = JSON.stringify({ goal: "g", constraints: [], files: [], steps: [], acceptance: [], tests: [], forbidden: [] });
  // codex exec는 로그를 stderr로, 최종 답만 stdout으로 보낸다.
  const adapter = { run: async function* (request) {
    calls.push(request);
    yield { type: "output", stream: "stderr", data: "hook: SessionStart {noise}\n" };
    yield { type: "output", stream: "stdout", data: request.prompt.includes("검토") ? "PASS 확인" : request.permissionPolicy === "read-only" ? plan : "done" };
    yield { type: "completed" };
  } };
  try {
    const result = await orchestrateOnHost({ goal: "작업", host: "codex", root, adapters: { codex: adapter } });
    assert.equal(result.status, "COMPLETED");
    assert.deepEqual(calls.map((call) => call.provider), ["codex", "codex", "codex"]);
    assert.ok(calls.every((call) => call.model));
    assert.notEqual(calls[0].model, calls[1].model);
    assert.match(calls[1].prompt, /목표: 작업\n[^]*구현/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("orchestrate는 단계별 진행과 모델을 알려준다", async () => {
  const root = mkdtempSync(join(tmpdir(), "bm-orch-"));
  const plan = JSON.stringify({ goal: "g", constraints: [], files: [], steps: [], acceptance: [], tests: [], forbidden: [] });
  const adapter = { run: async function* (request) {
    yield { type: "output", data: request.prompt.includes("검토") ? "PASS" : request.permissionPolicy === "read-only" ? plan : "done" };
    yield { type: "completed" };
  } };
  const seen = [];
  try {
    const result = await orchestrateOnHost({ goal: "작업", host: "claude", root, adapters: { claude: adapter }, onStage: (message) => seen.push(message) });
    assert.deepEqual(result.stages.map((item) => [item.stage, item.model]), [["계획", "opus"], ["구현", "sonnet"], ["검토", "opus"]]);
    assert.match(seen.join(" / "), /계획.*opus.*구현.*sonnet.*검토/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
