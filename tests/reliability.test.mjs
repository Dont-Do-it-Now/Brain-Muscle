import assert from "node:assert/strict";
import test from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createAccelerationCore } from "../src/acceleration-core.mjs";
import { clipUtf8 } from "../src/acceleration-files.mjs";
import { runCommand, spawnTarget } from "../src/acceleration-process.mjs";
import { eventsFromChild } from "../src/adapters.mjs";
import { DEFAULT_CONFIG, loadConfig, readScopedConfig, setKey, writeConfig } from "../src/config.mjs";
import { ContextStore } from "../src/context-store.mjs";
import { beginTask } from "../src/guardrails.mjs";
import { redact } from "../src/redact.mjs";
import { readState, recordSession, writeState } from "../src/state.mjs";
import { compressToolOutput } from "../src/tool-compressor.mjs";
import { classifyToolRequest, routeToolRequest } from "../src/tool-router.mjs";

const cli = resolve("src/cli.mjs"); const hook = resolve("scripts/native-hook.mjs");
const env = { ...process.env, BM_INTERNAL_RUN_ID: "" };
async function withRoot(run) {
  const root = mkdtempSync(join(tmpdir(), "bm-rel-")); writeFileSync(join(root, "package.json"), "{}");
  try { return await run(root, (name, text) => { writeFileSync(join(root, name), text); return name; }, (name) => readFileSync(join(root, name), "utf8")); }
  finally { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
}
const bm = (cwd, ...args) => spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: "utf8" });

test("편집은 치환 기호·중복 target·같은 파일의 여러 편집·CRLF를 정확히 처리한다", () => withRoot((root, write, read) => {
  const core = createAccelerationCore({ cwd: root }); const edit = (path, target, replacement, more = {}) => ({ path, hunks: [{ target, replacement, ...more }] });
  write("a.txt", "price=X"); core.applyEdits({ edits: [edit("a.txt", "X", "$& $$1")] }); assert.equal(read("a.txt"), "price=$& $$1");
  write("b.txt", "a b"); core.applyEdits({ edits: [edit("b.txt", "a", "1"), edit("b.txt", "b", "2")] }); assert.equal(read("b.txt"), "1 2");
  write("c.txt", "x x"); assert.throws(() => core.applyEdits({ edits: [edit("a.txt", "price", "cost"), edit("c.txt", "x", "y")] }), /2곳/);
  assert.equal(read("a.txt"), "price=$& $$1"); assert.equal(read("c.txt"), "x x");
  assert.equal(core.applyEdits({ edits: [edit("c.txt", "x", "y", { replaceAll: true })] }).status, "applied"); assert.equal(read("c.txt"), "y y");
  write("d.txt", "one\r\ntwo\r\n"); core.applyEdits({ edits: [edit("d.txt", "one\ntwo", "1\n2\n3")] }); assert.equal(read("d.txt"), "1\r\n2\r\n3\r\n");
  const partial = core.applyEdits({ bestEffort: true, edits: [edit("c.txt", "none", ""), edit("b.txt", "1", "9")] });
  assert.equal(partial.status, "partial-failure"); assert.equal(read("b.txt"), "9 2");
  assert.equal(core.applyEdits({ dryRun: true, edits: [edit("b.txt", "9", "0")] }).status, "dry-run"); assert.equal(read("b.txt"), "9 2");
  assert.deepEqual(readdirSync(root).filter((name) => name.endsWith(".tmp")), []);
}));

test("검색은 줄 단위 정규식·count·glob을 지원하고 BM 내부 자료를 제외한다", () => withRoot((root, write) => {
  mkdirSync(join(root, "src", "deep"), { recursive: true }); mkdirSync(join(root, "src2")); mkdirSync(join(root, ".bm"));
  write("src/a.mjs", "// c\nexport const one = 1;\nexport const two = 2;\n"); write("src/deep/b.ts", "한글 needle\n"); write("src2/c.mjs", "needle"); write(".bm/raw", "needle"); write("bin", Buffer.from([0, 1, 2]));
  const core = createAccelerationCore({ cwd: root }); const find = (query) => core.batchSearch({ queries: [query] }).results[0].matches;
  assert.equal(find({ type: "regex", pattern: "^export const two" })[0].content, "3: export const two = 2;");
  assert.deepEqual(find({ pattern: "export", outputMode: "count" }), [{ path: "src/a.mjs", count: 2 }]);
  assert.deepEqual(find({ pattern: "needle", outputMode: "files_with_matches" }).sort(), ["src/deep/b.ts", "src2/c.mjs"]);
  assert.deepEqual(find({ pattern: "needle", path: "./src/", outputMode: "files_with_matches" }), ["src/deep/b.ts"]);
  assert.deepEqual(find({ type: "glob", pattern: "src/**/*.{mjs,ts}" }).sort(), ["src/a.mjs", "src/deep/b.ts"]);
  assert.deepEqual(find({ type: "glob", pattern: "src/*.mjs" }), ["src/a.mjs"]);
  assert.deepEqual(find({ type: "glob", pattern: "*.ts" }), ["src/deep/b.ts"]);
  const mixed = core.quickOutline({ paths: ["src/a.mjs", "none.js"] }).results; assert.equal(mixed[0].outline.length, 2); assert.match(mixed[1].error, /찾을 수 없습니다/);
}));

test("UTF-8 상한은 글자 중간을 자르지 않는다", () => {
  for (let limit = 40; limit < 60; limit += 1) { const { text, bytes } = clipUtf8("한글😀".repeat(50), limit); assert.ok(bytes <= limit); assert.doesNotMatch(text, /\uFFFD/); }
});

test("명령 실행은 npm·없는 명령·timeout·취소·쪼개진 한글을 구분한다", async () => withRoot(async (root) => {
  const node = (code, options) => runCommand({ command: "node", args: ["-e", code] }, { cwd: root, ...options });
  assert.equal((await runCommand({ command: "npm", args: ["--version"] }, { cwd: root })).status, "passed");
  assert.match((await runCommand({ command: "bm-no-such-command" }, { cwd: root })).output, /ENOENT/);
  assert.equal((await node("setInterval(()=>{},1e3)", { timeoutSec: 1 })).status, "timeout");
  const controller = new AbortController(); setTimeout(() => controller.abort(), 200);
  assert.equal((await node("setInterval(()=>{},1e3)", { signal: controller.signal })).status, "cancelled");
  const split = await node("const b=Buffer.from('한'.repeat(5000));let i=0;(function f(){if(i<b.length)process.stdout.write(b.subarray(i,i+=1001),f)})()");
  assert.equal(split.output, "한".repeat(5000));
}));

test("Windows .cmd는 공백 인자를 보존하고 cmd 특수문자를 거부한다", { skip: process.platform !== "win32" }, async () => withRoot(async (root, write) => {
  write("echo args.cmd", "@node -p \"JSON.stringify(process.argv.slice(1))\" -- %*\r\n");
  const command = join(root, "echo args.cmd");
  const result = await runCommand({ command, args: ["a b", "c\\"] }, { cwd: root });
  assert.deepEqual(JSON.parse(result.output), ["a b", "c\\"]);
  for (const bad of ["a&calc", "%PATH%", "a\"b", "x|y"]) assert.throws(() => spawnTarget(command, [bad], root), /넘길 수 없습니다/);
}));

test("취소하면 손자 프로세스까지 끝나고 provider 실행 실패가 crash로 번지지 않는다", async () => withRoot(async (root) => {
  const beat = join(root, "beat");
  const grandchild = `setInterval(()=>require('fs').writeFileSync(${JSON.stringify(beat)},String(Date.now())),50)`;
  const child = spawn(process.execPath, ["-e", `require('child_process').spawn(process.execPath,['-e',${JSON.stringify(grandchild)}],{stdio:'inherit'});setInterval(()=>{},1e3)`], { detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
  const controller = new AbortController(); setTimeout(() => controller.abort(), 1000);
  const collect = async (events) => { const all = []; for await (const event of events) all.push(event); return all.at(-1); };
  assert.equal((await collect(eventsFromChild(child, "x", controller.signal))).type, "cancelled");
  await new Promise((done) => setTimeout(done, 300)); const last = readFileSync(beat, "utf8");
  await new Promise((done) => setTimeout(done, 400)); assert.equal(readFileSync(beat, "utf8"), last);
  assert.equal((await collect(eventsFromChild(spawn("bm-no-such-command", []), "x"))).type, "failed");
}));

test("ctx_execute는 쓰기 명령을 거르고 유효한 복구 참조를 돌려준다", async () => withRoot(async (root) => {
  const allowed = (command, ...args) => classifyToolRequest({ command, args }).supported;
  for (const args of [["status"], ["log", "--oneline"], ["--no-pager", "diff"]]) assert.ok(allowed("git", ...args));
  for (const args of [["push"], ["commit"], ["reset"], ["diff", "--output=x"], ["-c", "x=y", "log"], []]) assert.ok(!allowed("git", ...args), args.join(" "));
  assert.ok(allowed("find", ".", "-name", "x")); assert.ok(!allowed("find", ".", "-delete")); assert.ok(!allowed("find", ".", "-exec", "x"));
  assert.ok(allowed("rg", "format")); assert.ok(allowed("npm", "test")); assert.ok(!allowed("npm", "install")); assert.ok(!allowed("yarn"));
  const request = { command: "node", args: ["-e", "for(let i=0;i<100;i++)console.log('ok '+i+' pytest')", "pytest"] };
  const routed = await routeToolRequest(request, { cwd: root });
  const hash = routed.result.output.match(/\[BM recovery: sha256:([a-f0-9]{64})\]/)[1];
  const original = readFileSync(join(root, ".bm", "recovery", hash), "utf8");
  assert.match(original, /ok 99 pytest/);
  assert.equal(routed.compression.outputBytes, Buffer.byteLength(routed.result.output));
  assert.ok(routed.replacementAccepted);
  writeConfig({ context: { enabled: false } }, "project", root);
  const uncompressed = await routeToolRequest(request, { cwd: root });
  assert.equal(uncompressed.result.output, original);
  assert.equal(uncompressed.compression.savedEstimatedTokens, 0);
  assert.equal(uncompressed.replacementAccepted, false);
}));

test("비밀값은 JSON·환경변수·알려진 token 형태에서 가려진다", () => {
  for (const [text, secret] of [['{"token": "abcSECRET"}', "abcSECRET"], ["API_KEY=abc,def", "abc"], ["Authorization: Bearer abcdefghijklmnop123", "abcdefghijklmnop123"], [`x ghp_${"a".repeat(30)}`, "aaaa"], ["password='p}w'", "p}w"]]) assert.ok(!redact(text).includes(secret), redact(text));
  assert.equal(redact('{"token": "a", "b": 1}'), '{"token": "[REDACTED]", "b": 1}');
  assert.equal(redact("max_tokens: 500"), "max_tokens: 500");
});

test("저장소는 특수문자 검색·긴 원문 복원·모르는 세션을 처리한다", () => withRoot((root) => {
  const store = new ContextStore(root);
  try {
    const id = store.createSession(); store.index(id, "call foo-bar.baz fn(x) 설정을 저장한다");
    for (const query of ["foo-bar.baz", "fn(", "설정", '"foo'] ) assert.equal(store.search(query).length, 1, query);
    assert.deepEqual(store.search("()"), []);
    const long = "가나다 ".repeat(9000); assert.equal(store.restore(store.index(id, long).sourceId), long);
  } finally { store.close(); }
}));

test("용량 정리는 오래된 것부터 필요한 만큼만 지우고 파일을 줄인다", () => withRoot((root) => {
  writeConfig({ contextOptimization: { storage: { maxDbMiB: 2 } } }, "project", root);
  const store = new ContextStore(root);
  try {
    const id = store.createSession(); const ids = [];
    for (let i = 0; i < 40; i += 1) ids.push(store.index(id, `${i} ${Math.random().toString(36).repeat(8000)}`, { maintain: false }).sourceId);
    store.db.prepare("UPDATE sources SET last_accessed_at = ? WHERE id = ?").run("2020-01-01T00:00:00.000Z", ids[39]);
    store.touchSession(id, "COMPLETED"); store.gc();
    const left = store.db.prepare("SELECT id FROM sources").all().map((row) => row.id);
    assert.ok(left.length >= 3 && left.length < 40, String(left.length)); assert.ok(!left.includes(ids[39])); assert.ok(left.includes(ids[38]));
    assert.ok(statSync(store.path).size <= 2.2 * 1024 * 1024, String(statSync(store.path).size));
    assert.equal(store.db.prepare("SELECT COUNT(DISTINCT source_id) AS n FROM chunks_fts").get().n, left.length);
  } finally { store.close(); }
}));

test("보존 정리는 버려진 ACTIVE 세션을 지우고 고정 세션과 원문 파일은 남긴다", () => withRoot((root) => {
  const store = new ContextStore(root); const old = "2020-01-01T00:00:00.000Z";
  try {
    const dead = store.createSession(); const pinned = store.createSession(); const live = store.createSession();
    store.pinSession(pinned); store.db.prepare("UPDATE sessions SET last_active_at = ? WHERE id IN (?, ?)").run(old, dead, pinned);
    const dir = join(root, ".bm", "recovery"); mkdirSync(dir, { recursive: true }); const file = join(dir, "a".repeat(64)); writeFileSync(file, "x"); utimesSync(file, new Date(old), new Date(old));
    assert.equal(DEFAULT_CONFIG.contextOptimization.storage.recoveryRetentionDays, 7);
    writeConfig({ contextOptimization: { storage: { recoveryRetentionDays: 0 } } }, "project", root);
    store.gc();
    assert.deepEqual(new Set(store.db.prepare("SELECT id FROM sessions").all().map((row) => row.id)), new Set([pinned, live]));
    assert.ok(existsSync(file)); // 0이면 원문을 지우지 않는다.
    writeConfig({ contextOptimization: { storage: { recoveryRetentionDays: 7 } } }, "project", root); store.gc(); assert.ok(!existsSync(file));
  } finally { store.close(); }
}));

test("이전 버전이 만든 DB도 그대로 열리고 데이터가 남는다", () => withRoot((root) => {
  let store = new ContextStore(root); const id = store.createSession(); store.index(id, "legacy row"); store.db.pragma("user_version = 0"); store.close();
  store = new ContextStore(root); try { assert.equal(store.search("legacy").length, 1); } finally { store.close(); }
}));

test("깨진 설정은 덮어쓰지 않고 BOM·잘못된 값·배열을 처리한다", () => withRoot((root) => {
  mkdirSync(join(root, ".bm"), { recursive: true }); const path = join(root, ".bm", "config.json");
  writeFileSync(path, '{"mode": 5,}'); const failed = bm(root, "config", "set", "context.maxReadKiB", "10");
  assert.equal(failed.status, 1); assert.equal(readFileSync(path, "utf8"), '{"mode": 5,}');
  writeFileSync(path, '\uFEFF{"mode": 5}'); assert.equal(loadConfig(root).mode, 5);
  assert.throws(() => setKey({}, "context.maxReadKiB", "abc"), /숫자/); assert.throws(() => setKey({}, "__proto__.x", "1"), /올바르지 않은/);
  const value = {}; setKey(value, "context.readIgnoreExtensions", '[".svg"]'); assert.deepEqual(value.context.readIgnoreExtensions, [".svg"]);
  assert.equal(setKey({}, "contxt.maxReadKiB", "1"), false);
  assert.match(bm(root, "resume", "on").stdout, /"enabled": true/); assert.equal(readScopedConfig("project", root).resume.enabled, true);
  assert.equal(readFileSync(join(root, ".bm", ".gitignore"), "utf8"), "*\n");
}));

test("orchestrate create는 목표를 요구하고 host 모델을 채운다", () => withRoot((root) => {
  assert.match(bm(root, "orchestrate", "create", "--brain", "claude").stderr, /--goal/);
  const run = JSON.parse(bm(root, "orchestrate", "create", "--goal", "x", "--brain", "claude").stdout);
  assert.deepEqual([run.goal, run.brain.model, run.muscle.model], ["x", "opus", "sonnet"]);
  assert.equal(JSON.parse(bm(root, "orchestrate", "list").stdout)[0].id, run.id);
}));

test("비정상 종료로 남은 작업은 새 작업을 막지 않는다", () => withRoot((root) => {
  const dead = spawnSync(process.execPath, ["-e", "0"]).pid;
  for (const id of ["1", "2", "3"]) writeState(`task-${id}`, { status: "running", owner: dead, attempts: 1 }, root);
  assert.equal(beginTask("new", root).attempts, 1); assert.equal(beginTask("1", root).attempts, 2);
  assert.throws(() => beginTask("new", root), /이미 실행 중/);
}));

test("세션 기록은 model을 보존하고 늦은 stop이 ended를 덮지 않는다", () => withRoot((root) => {
  const record = (event, status, metadata) => recordSession(root, { sessionId: "s", event, status, host: "claude", metadata });
  record("session_start", "active", { model: "opus" }); record("user_prompt_submit", "active"); assert.equal(readState("session-s", root).metadata.model, "opus");
  record("session_end", "ended"); record("stop", "stopped"); assert.equal(readState("session-s", root).status, "ended");
}));

test("실패한 테스트 이름은 실행 시간이 붙어도 생략하지 않는다", () => {
  const log = [...Array.from({ length: 40 }, (_, i) => `  ✓ works ${i} (3 ms)`), "  ✕ adds numbers (5 ms)", "password rejected"].join("\n");
  const { output } = compressToolOutput(log, { command: "npx jest" });
  assert.match(output, /✕ adds numbers/); assert.match(output, /password rejected/); assert.doesNotMatch(output, /works 5 /);
});

test("hook 24개가 동시에 돌아도 응답·원문·통계를 잃지 않는다", async () => withRoot(async (root) => {
  const run = (i) => new Promise((done) => {
    const child = spawn(process.execPath, [hook, "claude", "PostToolUse"], { cwd: root, env, stdio: ["pipe", "pipe", "pipe"] }); let out = "";
    child.stdout.on("data", (chunk) => { out += chunk; }); child.once("close", (code) => done({ code, out }));
    const label = i < 20 ? `unique${i}` : "shared";
    child.stdin.end(JSON.stringify({ hook_event_name: "PostToolUse", session_id: `s${i % 3}`, cwd: root, tool_name: "Bash", tool_input: { command: `gen ${i}` }, tool_response: { stdout: `${label}\n${"filler line\n".repeat(1000)}`, stderr: "" } }));
  });
  const results = await Promise.all(Array.from({ length: 24 }, (_, i) => run(i)));
  for (const { code, out } of results) { assert.equal(code, 0); assert.match(JSON.parse(out).hookSpecificOutput.updatedToolOutput.stdout, /BM 원문/); }
  const recovered = readdirSync(join(root, ".bm", "recovery"));
  assert.equal(recovered.length, 21);
  assert.ok(recovered.every((name) => /^[a-f0-9]{64}$/.test(name)));
  const store = new ContextStore(root);
  try { assert.equal(store.stats().compression.events, 24); assert.equal(store.search("unique17").length, 1); assert.deepEqual(readdirSync(join(root, ".bm", "spool")), []); } finally { store.close(); }
}));

test("MCP는 긴 호출 중에도 ping에 답하고 취소·연결 종료 때 하위 프로세스를 멈춘다", async () => withRoot(async (root) => {
  const child = spawn(process.execPath, [resolve("src/acceleration-mcp.mjs")], { cwd: root, env: { ...env, BM_ACCELERATION_CWD: root, BM_SESSION_ID: "" } });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator](); const next = async () => JSON.parse((await lines.next()).value);
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const slow = (id) => send({ id, method: "tools/call", params: { name: "run_checks", arguments: { commands: [{ command: "node", args: ["-e", "setTimeout(()=>{},110000)"] }], timeoutSec: 120 } } });
  const started = Date.now();
  slow(1); send({ id: 2, method: "ping" }); assert.deepEqual(await next(), { jsonrpc: "2.0", id: 2, result: {} });
  await new Promise((done) => setTimeout(done, 500)); send({ method: "notifications/cancelled", params: { requestId: 1 } });
  send({ id: 3, method: "tools/call", params: { name: "ctx_index", arguments: { text: "mcp memo" } } }); const indexed = await next(); assert.equal(indexed.id, 3); assert.equal(JSON.parse(indexed.result.content[0].text).stored, true);
  slow(4); await new Promise((done) => setTimeout(done, 300));
  const closed = new Promise((done) => child.once("close", done)); child.stdin.end(); assert.equal(await closed, 0);
  assert.ok(Date.now() - started < 90000);
}));

test("이미 열린 저장소에서도 나중에 hook이 축약한 원문을 찾고 두 번 집계하지 않는다", () => withRoot((root) => {
  const first = new ContextStore(root); const second = new ContextStore(root);
  try {
    assert.deepEqual(first.search("latecomer"), []);
    const input = JSON.stringify({ hook_event_name: "PostToolUse", session_id: "s", cwd: root, tool_name: "Bash", tool_input: { command: "gen" }, tool_response: { stdout: `${"filler line\n".repeat(600)}latecomer\n${"filler line\n".repeat(600)}`, stderr: "" } });
    assert.equal(spawnSync(process.execPath, [hook, "claude", "PostToolUse"], { cwd: root, env, input }).status, 0);
    assert.equal(first.search("latecomer").length, 1); assert.equal(second.search("latecomer").length, 1);
    assert.equal(second.stats().compression.events, 1);
  } finally { first.close(); second.close(); }
}));

test("폭주하는 정규식은 시간 제한에서 멈추고 다음 검색은 정상 동작한다", () => withRoot((root, write) => {
  write("a.txt", `${"a".repeat(60)}b\nneedle`); const core = createAccelerationCore({ cwd: root, limits: { searchTimeoutMs: 300 } }); const started = Date.now();
  assert.match(core.batchSearch({ queries: [{ type: "regex", pattern: "^(a+)+$" }] }).results[0].error, /시간이 초과/);
  assert.ok(Date.now() - started < 5000);
  assert.equal(core.batchSearch({ queries: [{ type: "regex", pattern: "need.e" }] }).results[0].matches.length, 1);
}));

test("단어 중간도 찾고, gain은 한 건이 좌우하는 합계를 알린다", () => withRoot((root) => {
  assert.match(bm(root, "gain").stdout, /없습니다/); assert.match(bm(root, "gain", "--days", "x").stderr, /사용법/);
  const store = new ContextStore(root);
  try {
    const id = store.createSession(); store.index(id, "const rareNeedle = 1; 데이터베이스를 초기화한다"); store.index(id, "other");
    for (const query of ["Needle", "베이스", "needle 초기화"]) { const [row, ...rest] = store.search(query); assert.equal(rest.length, 0); assert.match(row.excerpt, /rareNeedle/); assert.match(row.handle, /^bm:/); }
    assert.deepEqual(store.search("없는단어"), []); assert.deepEqual(store.search("Needle", "other-session"), []);
    const add = (originalBytes, outputBytes, more) => store.recordCompression({ provider: "claude", tool: "Bash", originalBytes, outputBytes, providerVisible: true, ...more });
    add(900000, 1000); add(9000, 4000); add(5000000, 1, { providerVisible: false }); add(5000000, 1, { at: "2020-01-01T00:00:00.000Z" });
  } finally { store.close(); }
  const gain = JSON.parse(bm(root, "gain", "--json").stdout); assert.equal(gain.total.events, 2); assert.equal(gain.total.original, 909000);
  assert.match(bm(root, "gain").stdout, /99%가 한 번의 실행/);
}));

test("recovery cleanup retains active and protected source originals", () => withRoot((root) => {
  const store = new ContextStore(root);
  try {
    const dir = join(root, ".bm", "recovery");
    mkdirSync(dir, { recursive: true });
    const old = new Date("2020-01-01T00:00:00.000Z");
    const active = store.createSession();
    const completed = store.createSession();
    const entries = [active, completed, completed].map((session, i) => {
      const path = join(dir, String(i + 1).repeat(64));
      writeFileSync(path, "original " + i);
      utimesSync(path, old, old);
      const source = store.index(session, "body " + i, { originalPath: path, maintain: false });
      assert.ok(source.stored);
      return { path, id: source.sourceId };
    });
    store.touchSession(completed, "COMPLETED");
    store.db.prepare("UPDATE sources SET protected = 1 WHERE id = ?").run(entries[1].id);
    store.cleanRecovery(7 * 86400000);
    assert.ok(existsSync(entries[0].path), "active recovery file was deleted");
    assert.ok(existsSync(entries[1].path), "protected source recovery file was deleted");
    assert.ok(!existsSync(entries[2].path), "expired completed recovery file was retained");
  } finally { store.close(); }
}));
