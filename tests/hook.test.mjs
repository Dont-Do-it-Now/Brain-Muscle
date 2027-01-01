import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { ContextStore } from "../src/context-store.mjs";
import { compressToolOutput, detectCommandProcessor } from "../src/tool-compressor.mjs";

const hook = resolve("scripts/native-hook.mjs");
const claudeSessionHook = resolve("scripts/claude-session-hook.mjs");
const codexSessionHook = resolve("scripts/codex-session-hook.mjs");
const agySessionHook = resolve("scripts/agy-session-hook.mjs");

function run(tool_name, tool_response, tool_input = {}) {
  const root = mkdtempSync(join(tmpdir(), "bm-hook-"));
  const env = { ...process.env, BM_INTERNAL_RUN_ID: "" };
  const out = spawnSync(process.execPath, [hook, "claude", "PostToolUse"], { cwd: root, env, encoding: "utf8", input: JSON.stringify({ hook_event_name: "PostToolUse", session_id: "s", tool_name, tool_input, tool_response }) });
  return { root, output: out.stdout ? JSON.parse(out.stdout).hookSpecificOutput.updatedToolOutput : null };
}

function writeProjectConfig(root, config) {
  mkdirSync(join(root, ".bm"), { recursive: true });
  writeFileSync(join(root, ".bm", "config.json"), JSON.stringify(config), "utf8");
}

const log = Array.from({ length: 600 }, (_, i) => (i === 300 ? "Error: boom-in-the-middle" : `line ${i} ${"x".repeat(40)}`)).join("\n");

test("큰 출력은 4000자 안팎으로 줄이고 중간의 error 줄과 원문 경로를 남긴다", () => {
  const { root, output } = run("Bash", { stdout: log, stderr: "", interrupted: false, isImage: false });
  try {
    assert.ok(output.stdout.length < 4600, String(output.stdout.length));
    assert.match(output.stdout, /boom-in-the-middle/);
    assert.equal(output.interrupted, false);
    const path = output.stdout.match(/\[BM 원문: (.+?)\]/)[1];
    assert.equal(readFileSync(path, "utf8"), log);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("Grep의 content 문자열도 줄이고 작은 출력은 건드리지 않는다", () => {
  const grep = run("Grep", { mode: "content", content: log, numFiles: 1 });
  const small = run("Bash", { stdout: "ok   \nok\n", stderr: "" });
  try {
    assert.ok(grep.output.content.length < 4600);
    assert.equal(grep.output.numFiles, 1);
    assert.equal(small.output, null);
  } finally { for (const item of [grep, small]) rmSync(item.root, { recursive: true, force: true }); }
});

function raw(agent, event, cwd) {
  const out = spawnSync(process.execPath, [hook, agent, "PostToolUse"], { cwd, encoding: "utf8", env: { ...process.env, BM_INTERNAL_RUN_ID: "" }, input: JSON.stringify(event) });
  return out.stdout ? JSON.parse(out.stdout) : null;
}

test("subagent 보고서와 파일 읽기 출력은 자르지 않는다", () => {
  for (const event of [{ tool_name: "Agent", tool_response: { content: [{ type: "text", text: log }] } }, { tool_name: "Read", tool_response: log }, { tool_name: "Bash", tool_input: { command: "cd x && cat a.mjs" }, tool_response: { stdout: log } }]) {
    const root = mkdtempSync(join(tmpdir(), "bm-hook-"));
    try { assert.equal(raw("claude", event, root), null, event.tool_name); } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

test("Codex PostToolUse는 block 없이 통과하고, AGY는 overwriteResult로 축약 출력을 돌려준다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-hook-"));
  try {
    const codex = raw("codex", { cwd: root, tool_name: "Bash", tool_input: { command: "node gen.mjs" }, tool_response: log }, root);
    assert.equal(codex, null);
    const full = join(root, "output.txt");
    writeFileSync(full, log, "utf8");
    const preview = `The tool's output was truncated. You can find the full output in a file at ${pathToFileURL(full).href}.\n\n${log.slice(0, 6000)}`;
    const agy = raw("agy", { cwd: root, toolCall: { name: "run_command", args: { CommandLine: "node gen.mjs" } }, result: preview }, tmpdir());
    assert.match(agy.overwriteResult, /boom-in-the-middle/);
    assert.ok(agy.overwriteResult.length < 4800);
    assert.deepEqual(raw("agy", { cwd: root, toolCall: { name: "view_file", args: {} }, result: log }, root), {});
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("명령별 필터가 PostToolUse hook에서 command를 전달받아 실제 processor를 적용·기록하고 원문을 인덱싱한다", () => {
  const gitOutput = [
    ...Array.from({ length: 20 }, (_, i) => [
      `diff --git a/file${i}.js b/file${i}.js`,
      `index 1111111..2222222 100644`,
      `warning: in the working copy of 'file${i}.js', LF will be replaced by CRLF the next time Git touches it`,
      `  (use "git restore --staged <file>..." to unstage)`,
      `@@ -1,1 +1,1 @@`,
      `+const x${i} = ${i};`,
    ]).flat(),
  ].join("\n");
  const { root, output } = run("Bash", { stdout: gitOutput, stderr: "" }, { command: "git diff" });
  try {
    assert.ok(output !== null);
    assert.doesNotMatch(output.stdout, /index 1111111\.\.2222222/);
    assert.match(output.stdout, /diff --git a\/file0\.js b\/file0\.js/);
    assert.match(output.stdout, /\[BM\] git:/);
    const store = new ContextStore(root);
    try {
      const rows = store.compressionStats({ provider: "claude" });
      assert.ok(rows.some((row) => row.processor === "git"));
      assert.ok(store.stats().sources >= 1);
    } finally { store.close(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("명령어 감지는 단독 pytest/vitest/jest 및 node --test, package, directory를 지원하고 통과 줄만 생략한다", () => {
  assert.equal(detectCommandProcessor("pytest"), "test");
  assert.equal(detectCommandProcessor("npx vitest"), "test");
  assert.equal(detectCommandProcessor("npx jest"), "test");
  assert.equal(detectCommandProcessor("node --test"), "test");
  assert.equal(detectCommandProcessor("pip install requests"), "package");
  assert.equal(detectCommandProcessor("Get-ChildItem -Recurse"), "directory");
  assert.equal(detectCommandProcessor("cd src && ls -la | sort; find . -name '*.mjs'"), "directory");
  for (const command of ["ls; cat package.json", "find . -name a | xargs cat", "find . -exec cat {} +", "git ls-files", "node a.mjs\nls"]) {
    assert.notEqual(detectCommandProcessor(command), "directory", command);
  }

  const testLog = [
    ...Array.from({ length: 30 }, (_, i) => `test case_${i} ... ok`),
    "AssertionError: expected 1 to equal 2",
    "test result: FAILED. 30 passed; 1 failed",
  ].join("\n");
  const res = compressToolOutput(testLog, { command: "pytest", maxChars: 8800 });
  assert.equal(res.processor, "test");
  assert.equal(res.changed, true);
  assert.match(res.output, /AssertionError: expected 1 to equal 2/);
  assert.match(res.output, /test result: FAILED/);
  assert.match(res.output, /\[BM\] test: 30 passed/);
  assert.ok(!res.output.includes("case_15 ... ok"));
});

test("큰 파일 통째 읽기와 과도한 limit 읽기는 막고 적정 구간·예외 확장자·0 설정은 통과시킨다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-read-"));
  const file = join(root, "big.txt");
  const pdf = join(root, "doc.pdf");
  writeFileSync(file, Array.from({ length: 1500 }, (_, i) => `line ${i} ${"x".repeat(35)}`).join("\n"));
  writeFileSync(pdf, "x".repeat(50 * 1024));
  const preRead = (agent, input) => spawnSync(process.execPath, [hook, agent, "PreToolUse"], { cwd: root, env: { ...process.env, BM_INTERNAL_RUN_ID: "" }, encoding: "utf8", input: JSON.stringify({ hook_event_name: "PreToolUse", session_id: "s", ...input }) }).stdout;
  try {
    const denied = JSON.parse(preRead("claude", { tool_name: "Read", tool_input: { file_path: file } }));
    assert.equal(denied.hookSpecificOutput.permissionDecision, "deny");
    assert.match(denied.hookSpecificOutput.permissionDecisionReason, /약 \d+줄/);
    assert.equal(JSON.parse(preRead("claude", { tool_name: "Read", tool_input: { file_path: file, limit: 1200 } })).hookSpecificOutput.permissionDecision, "deny");
    assert.equal(preRead("claude", { tool_name: "Read", tool_input: { file_path: file, limit: 100 } }), "");
    assert.equal(preRead("claude", { tool_name: "Read", tool_input: { file_path: pdf } }), "");
    const codexDenied = JSON.parse(preRead("codex", { tool_name: "Read", tool_input: { file_path: file } }));
    assert.equal(codexDenied.decision, "block");
    writeProjectConfig(root, { context: { maxReadKiB: 0 } });
    assert.equal(preRead("claude", { tool_name: "Read", tool_input: { file_path: file } }), "");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("검색 결과는 파일별로 묶고 넘치면 생략 수를 표시한다", () => {
  for (const path of ["E:\\work\\src\\very\\long\\directory\\name\\file.mjs", "/home/work/src/very/long/directory/name/file.mjs"]) {
    const text = Array.from({ length: 20 }, (_, i) => `${path}:${i + 1}:hit ${i} ${"z".repeat(30)}`).join("\n");
    const result = compressToolOutput(text, { command: "rg hit", maxChars: 4000 });
    assert.equal(result.output.split(path).length - 1, 1);
    assert.match(result.output, /\n20:hit 19/);
    const clipped = compressToolOutput(text, { command: "grep hit", maxChars: 500 }).output;
    assert.match(clipped, /1개 파일의 일치 \d+건 생략/);
    assert.ok(clipped.length <= 500);
    assert.equal(compressToolOutput(text, { command: "rg hit", filters: { search: false } }).output, text);
  }
  const mixed = "a.js:1:x\none\ntwo\nthree";
  assert.equal(compressToolOutput(mixed, { command: "grep x" }).output, mixed);
  assert.equal(detectCommandProcessor("npm test | grep fail"), "test");
});

test("PostToolUse matcher는 출력 축약 대상만 고른다", () => {
  // host가 실제로 읽는 manifest에서 출발해야 연결이 끊긴 것을 잡는다.
  const manifest = JSON.parse(readFileSync(resolve(".claude-plugin/plugin.json"), "utf8"));
  const { hooks } = JSON.parse(readFileSync(resolve(manifest.hooks), "utf8"));
  assert.equal(hooks.UserPromptSubmit[0].hooks[0].async, true);
  // Stop은 Continuous Goal Mode의 decision:"block" 자동 재진입을 반환해야 하므로 동기 실행한다.
  assert.notEqual(hooks.Stop[0].hooks[0].async, true);
  const matcher = new RegExp(hooks.PostToolUse[0].matcher);
  for (const name of ["Bash", "PowerShell", "Grep", "mcp__x__y"]) assert.match(name, matcher);
  for (const name of ["Read", "Edit", "NotebookEdit", "Agent"]) assert.doesNotMatch(name, matcher);
});

test("Codex hooks manifest는 PostToolUse를 빼고 PreToolUse를 읽기 도구로 한정하며 timeout 여유를 둔다", () => {
  const manifest = JSON.parse(readFileSync(resolve(".codex-plugin/plugin.json"), "utf8"));
  const { hooks } = JSON.parse(readFileSync(resolve(manifest.hooks), "utf8"));
  assert.equal(hooks.PostToolUse, undefined);
  const matcher = new RegExp(hooks.PreToolUse[0].matcher);
  for (const name of ["Read", "read_file", "view_file"]) assert.match(name, matcher);
  for (const name of ["Bash", "PowerShell", "Edit", "Grep"]) assert.doesNotMatch(name, matcher);
  for (const [event, groups] of Object.entries(hooks)) {
    for (const group of groups) {
      for (const entry of group.hooks) {
        assert.ok(entry.timeout >= 10, `${event} timeout=${entry.timeout}`);
      }
    }
  }
});

test("답변 압축 세션 훅 3종은 언어·스타일·사용자 지정 문구·off 설정을 반영한다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-session-"));
  const runSession = (script, payload) => {
    const out = spawnSync(process.execPath, [script, "session_start"], { cwd: root, env: { ...process.env, BM_INTERNAL_RUN_ID: "" }, encoding: "utf8", input: JSON.stringify(payload) }).stdout;
    return out ? JSON.parse(out) : null;
  };
  try {
    writeProjectConfig(root, { language: "en", context: { conciseStyle: "ultra" } });
    const claudeOut = runSession(claudeSessionHook, { session_id: "c1" });
    const codexOut = runSession(codexSessionHook, { session_id: "x1" });
    const agyOut = runSession(agySessionHook, { cwd: root });
    for (const res of [claudeOut, codexOut, agyOut]) {
      assert.match(res.hookSpecificOutput.additionalContext, /BM\/ultra/);
    }
    writeProjectConfig(root, { language: "ko", context: { concisePrompt: "커스텀 압축 지시문" } });
    assert.match(runSession(claudeSessionHook, { session_id: "c2" }).hookSpecificOutput.additionalContext, /커스텀 압축 지시문/);
    writeProjectConfig(root, { context: { conciseStyle: "off" } });
    assert.equal(runSession(claudeSessionHook, { session_id: "c3" }), null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("normalization preserves non-CSI escapes and meaningful whitespace while removing log noise", () => {
  const input = "\uFEFFplain line\r\n\u001b[32mcolored\u001b[0m \t\nembedded\rcarriage\nline \u2028\n\u001b]not-csi\n\u001bXpartial escape\n    indented\t \n";
  const result = compressToolOutput(input, { command: "node test.js" });
  assert.equal(result.changed, true);
  assert.equal(result.output, "plain line\ncolored\nembeddedcarriage\nline \u2028\n\u001b]not-csi\n\u001bXpartial escape\n    indented\n");
});

test("grouped search clips by exact UTF-16 length and preserves file/order metadata", () => {
  const path = "C:\\long\\한글\\project\\file.mjs";
  const matches = Array.from({ length: 12 }, (_, i) => `${i + 1}:${i % 2 ? "😀" : "한글"} ${"x".repeat(40)}`);
  const text = ["\uFEFFnotice: heading", ...matches.map((line) => `${path}:${line}`), "999:1:not a file", "other.ts:2:tail"].join("\r\n");
  const prefix = ["notice: heading", "999:1:not a file", path];
  const tail = ["other.ts", "2:tail"];
  const full = [...prefix, ...matches, ...tail].join("\n");
  for (const maxChars of [0, 499, full.length, full.length + 1, Infinity]) {
    assert.equal(compressToolOutput(text, { command: "rg x", maxChars }).output, full);
  }
  assert.equal(compressToolOutput(text, { command: "rg x", maxChars: full.length - 1 }).output,
    [...prefix, ...matches.slice(0, 9), ...tail, "[BM] search: 1개 파일의 일치 3건 생략."].join("\n"));
  assert.equal(compressToolOutput(text, { command: "rg x", maxChars: 500 }).output,
    [...prefix, ...matches.slice(0, 6), ...tail, "[BM] search: 1개 파일의 일치 6건 생략."].join("\n"));
});
