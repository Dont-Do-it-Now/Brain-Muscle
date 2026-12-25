import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { ContextStore } from "../src/context-store.mjs";

const hook = resolve("scripts/native-hook.mjs");
const sessionHook = resolve("scripts/claude-session-hook.mjs");

function hookRun(script, args, root, payload) {
  const out = spawnSync(process.execPath, [script, ...args], { cwd: root, env: { ...process.env, BM_INTERNAL_RUN_ID: "" }, encoding: "utf8", input: JSON.stringify(payload) });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout ? JSON.parse(out.stdout) : null;
}
const preRead = (root, file, extra = {}, args = {}) => hookRun(hook, ["claude", "PreToolUse"], root, { hook_event_name: "PreToolUse", session_id: "s", tool_name: "Read", tool_input: { file_path: file, ...args }, ...extra })?.hookSpecificOutput ?? null;
const post = (root, tool_name, tool_response) => hookRun(hook, ["claude", "PostToolUse"], root, { hook_event_name: "PostToolUse", session_id: "s", tool_name, tool_response })?.hookSpecificOutput.updatedToolOutput ?? null;
const session = (root, event, session_id) => hookRun(sessionHook, [event], root, { session_id, cwd: root });
function config(root, value) {
  mkdirSync(join(root, ".bm"), { recursive: true });
  writeFileSync(join(root, ".bm", "config.json"), JSON.stringify(value));
}
function withRoot(run) {
  const root = mkdtempSync(join(tmpdir(), "bm-new-"));
  try { run(root); } finally { rmSync(root, { recursive: true, force: true }); }
}

test("변경 없는 재읽기는 한 번만 막고 파일·구간·agent·세션이 다르면 통과한다", () => withRoot((root) => {
  const file = join(root, "a.mjs");
  writeFileSync(file, "const a = 1;\n".repeat(300));
  assert.equal(preRead(root, file), null);
  assert.equal(preRead(root, file).permissionDecision, "deny");
  assert.equal(preRead(root, file), null);
  writeFileSync(file, "const b = 2;\n".repeat(310));
  assert.equal(preRead(root, file), null);
  assert.equal(preRead(root, file, {}, { offset: 10, limit: 100 }), null);
  assert.equal(preRead(root, file, { agent_id: "sub" }), null);
  assert.equal(preRead(root, file, { session_id: "other" }), null);
  assert.equal(preRead(root, file, { session_id: undefined }), null);
  assert.equal(preRead(root, file, { session_id: undefined }), null);
  session(root, "session_start", "s");
  assert.equal(preRead(root, file), null);
  config(root, { context: { dedupeReads: false } });
  assert.equal(preRead(root, file), null);
}));

test("session_id가 '..'여도 다른 상태 파일은 지우지 않는다", () => withRoot((root) => {
  const keep = join(root, ".bm", "state", "keep.json");
  mkdirSync(join(root, ".bm", "state"), { recursive: true });
  writeFileSync(keep, "{}");
  session(root, "session_end", "..");
  assert.equal(readFileSync(keep, "utf8"), "{}");
}));

test("큰 코드 파일 차단에는 줄 번호 개요를 붙이고 데이터·workspace 밖 파일은 제외한다", () => withRoot((root) => {
  const body = Array.from({ length: 2000 }, (_, i) => (i % 10 === 0 ? `export function symbol${i}() {}` : `  // ${"x".repeat(30)}`)).join("\n");
  for (const name of ["big.mjs", "big.log", ".env"]) writeFileSync(join(root, name), body);
  const outline = preRead(root, join(root, "big.mjs")).permissionDecisionReason.split("[BM 개요]\n")[1];
  assert.match(outline, /^1: export function symbol0/);
  assert.match(outline, /19\d\d: export function symbol19\d0/);
  assert.ok(outline.length <= 1500, String(outline.length));
  for (const name of ["big.log", ".env"]) assert.doesNotMatch(preRead(root, join(root, name)).permissionDecisionReason, /symbol/);
  withRoot((outside) => {
    const file = join(outside, "out.mjs");
    writeFileSync(file, body);
    assert.doesNotMatch(preRead(root, file).permissionDecisionReason, /symbol/);
  });
}));

test("Grep 도구 결과를 묶고 원문과 recovery_reference를 남긴다", () => withRoot((root) => {
  const grep = Array.from({ length: 300 }, (_, i) => `src/some/long/path/module.mjs:${i + 1}:match ${"y".repeat(30)}`).join("\n");
  const output = post(root, "Grep", { mode: "content", content: grep, numFiles: 1 });
  assert.match(output.content, /생략/);
  assert.equal(readFileSync(output.content.match(/\[BM 원문: (.+?)\]/)[1], "utf8"), grep);
  const store = new ContextStore(root);
  try { assert.match(store.db.prepare("SELECT recovery_reference AS ref FROM compression_events").get().ref, /^sha256:[a-f0-9]{64}$/); } finally { store.close(); }
}));

test("안내문을 더해 이득이 없으면 교체하지 않는다", () => withRoot((root) => {
  config(root, { context: { compression: { minSavedBytes: 0 } } });
  assert.equal(post(root, "Bash", "ok   \nok\n"), null);
}));
