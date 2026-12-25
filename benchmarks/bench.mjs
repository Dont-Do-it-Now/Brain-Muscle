// 사용법: node benchmarks/bench.mjs [--n 30] [--only 이름] <패키지 경로> [비교할 패키지 경로]
// 두 경로를 주면 표본마다 순서를 바꿔 번갈아 실행해 같은 조건에서 비교한다. 실제 모델은 호출하지 않는다.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const argv = process.argv.slice(2);
const option = (name, fallback) => { const index = argv.indexOf(name); return index < 0 ? fallback : argv.splice(index, 2)[1]; };
const n = Number(option("--n", 30)); const only = option("--only", "");
const packages = (argv.length ? argv : ["."]).map((path) => resolve(path));
const temp = mkdtempSync(join(tmpdir(), "bm-bench-"));
const env = { ...process.env, BM_INTERNAL_RUN_ID: "", BM_SESSION_ID: "", BM_PROJECT_DIR: "", BM_ACCELERATION_CWD: "" };
const load = (root, path) => import(pathToFileURL(join(root, path)).href);
const wants = (name) => !only || name.includes(only);

function project(name) {
  const root = join(temp, name); mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "package.json"), "{}"); return root;
}
function summary(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)];
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99), max: sorted.at(-1) };
}
async function compare(name, count, prepare) {
  if (!wants(name)) return;
  const runs = []; for (const [index, root] of packages.entries()) runs.push(await prepare(root, index));
  const samples = packages.map(() => []);
  for (const run of runs) await run(-1); // warm-up
  for (let i = 0; i < count; i += 1) for (let k = 0; k < runs.length; k += 1) {
    const which = (i + k) % runs.length; const started = performance.now();
    const own = await runs[which](i); samples[which].push(typeof own === "number" ? own : performance.now() - started);
  }
  samples.forEach((values, index) => {
    const s = summary(values);
    console.log(`| ${name} | ${index === 0 ? "A" : "B"} | ${values.length} | ${[s.p50, s.p95, s.p99, s.max].map((v) => v.toFixed(2)).join(" | ")} |`);
  });
  for (const run of runs) run.close?.();
}

console.log(`Node ${process.version}, ${cpus()[0].model} x${cpus().length}, RAM ${(totalmem() / 2 ** 30).toFixed(1)}GiB, ${process.platform}`);
packages.forEach((path, index) => console.log(`${index === 0 ? "A" : "B"} = ${path}`));
console.log("\n| 항목(ms) | 대상 | n | P50 | P95 | P99 | 최대 |\n|---|---|---:|---:|---:|---:|---:|");

const source = "export function sample(a, b) { return a + b; }\n".repeat(60);
const log = Array.from({ length: 1500 }, (_, i) => (i === 700 ? "Error: middle" : `line ${i} ${"x".repeat(40)}`)).join("\n");
function hook(script, args, payload) {
  return (root, index) => {
    const cwd = project(`hook-${index}-${args.join("-")}`); const file = join(cwd, "a.mjs"); writeFileSync(file, source);
    return (i) => {
      const result = spawnSync(process.execPath, [join(root, script), ...args], { cwd, env, input: JSON.stringify({ session_id: "bench", cwd, ...payload(file, i) }) });
      if (result.status !== 0) throw new Error(`${script}: ${result.stderr}`);
    };
  };
}
await compare("빈 node 시작(하한)", n, () => () => { spawnSync(process.execPath, ["-e", "0"], { env }); });
await compare("hook PreToolUse Read", n, hook("scripts/native-hook.mjs", ["claude", "PreToolUse"], (file, i) => ({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: file, offset: i + 2 } })));
await compare("hook PostToolUse 작은 출력", n, hook("scripts/native-hook.mjs", ["claude", "PostToolUse"], () => ({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "echo ok" }, tool_response: { stdout: "ok", stderr: "" } })));
await compare("hook PostToolUse 큰 출력(축약)", n, hook("scripts/native-hook.mjs", ["claude", "PostToolUse"], (_, i) => ({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "node gen.mjs" }, tool_response: { stdout: `${i}\n${log}`, stderr: "" } })));
await compare("hook Codex PostToolUse", n, hook("scripts/native-hook.mjs", ["codex", "PostToolUse"], () => ({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_response: "ok" })));
await compare("hook SessionStart", n, hook("scripts/claude-session-hook.mjs", ["session_start"], () => ({})));

// 같은 도구 순서를 각 패키지가 자기 manifest에 등록한 hook으로 처리할 때 host가 기다리는 총 시간.
// async hook은 host가 기다리지 않으므로 대기 시간에서 빼고 프로세스 수에만 넣는다.
function manifestHooks(root) {
  const { hooks } = JSON.parse(readFileSync(join(root, ".claude-plugin/plugin.json"), "utf8"));
  return typeof hooks === "string" ? JSON.parse(readFileSync(join(root, hooks), "utf8")).hooks : hooks;
}
const REPLAY = [["SessionStart"], ["UserPromptSubmit"], ...["Read", "Edit", "Bash", "Read", "Grep", "Write", "Bash", "TodoWrite", "Read", "Edit", "Bash", "Glob"].flatMap((tool) => [["PreToolUse", tool], ["PostToolUse", tool]]), ["Stop"], ["SessionEnd"]];
await compare("세션 replay 총 대기(도구 12회)", Math.min(n, 20), (root, index) => {
  const cwd = project(`replay-${index}`); const file = join(cwd, "a.mjs"); writeFileSync(file, source); const hooks = manifestHooks(root) || {}; let blocking = 0; let background = 0;
  const run = (i) => {
    let waited = 0; blocking = 0; background = 0;
    REPLAY.forEach(([event, tool], step) => {
      for (const group of hooks[event] || []) {
        if (group.matcher && tool && !new RegExp(`^(?:${group.matcher})$`).test(tool)) continue;
        for (const item of group.hooks) {
          const args = [...item.command.matchAll(/"([^"]+)"|(\S+)/g)].map((m) => m[1] || m[2]).slice(1).map((arg) => arg.replace("${CLAUDE_PLUGIN_ROOT}", root));
          const input = JSON.stringify({ session_id: `r${i}`, cwd, hook_event_name: event, tool_name: tool, tool_input: tool === "Read" ? { file_path: file, offset: step + 1 } : { command: "node gen.mjs" }, tool_response: { stdout: step % 3 ? "ok" : log, stderr: "" } });
          const started = performance.now(); const result = spawnSync(process.execPath, args, { cwd, env, input });
          if (result.status !== 0) throw new Error(`${event}: ${result.stderr}`);
          if (item.async) background += 1; else { blocking += 1; waited += performance.now() - started; }
        }
      }
    });
    return waited;
  };
  run.close = () => console.log(`|  └ hook 프로세스: 대기 ${blocking}, 비동기 ${background} | ${index === 0 ? "A" : "B"} | | | | | |`);
  return run;
});
await compare("PostToolUse 큰 출력 20개 동시", Math.min(n, 15), (root, index) => {
  const cwd = project(`parallel-${index}`);
  return (i) => Promise.all(Array.from({ length: 20 }, (_, k) => new Promise((done, fail) => {
    const child = spawn(process.execPath, [join(root, "scripts/native-hook.mjs"), "claude", "PostToolUse"], { cwd, env, stdio: ["pipe", "ignore", "ignore"] });
    child.once("close", (code) => (code === 0 ? done() : fail(new Error(`exit ${code}`))));
    child.stdin.end(JSON.stringify({ hook_event_name: "PostToolUse", session_id: `p${k}`, cwd, tool_name: "Bash", tool_input: { command: "node gen.mjs" }, tool_response: { stdout: `${i}-${k}\n${log}`, stderr: "" } }));
  }))).then(() => undefined);
});

if (wants("batch_search")) {
  const tree = project("tree");
  for (let d = 0; d < 38; d += 1) { mkdirSync(join(tree, `d${d}`)); for (let f = 0; f < 50; f += 1) writeFileSync(join(tree, `d${d}`, `f${f}.mjs`), `// file ${d}-${f} 한글\n${source.repeat(3)}${f === 7 ? "const rareNeedle = 1;\n" : ""}`); }
  const search = (queries) => async (root) => { const { createAccelerationCore } = await load(root, "src/acceleration-core.mjs"); const core = createAccelerationCore({ cwd: tree }); return () => { core.batchSearch({ queries }); }; };
  await compare("batch_search 1,900개 파일 text 1건", n, search([{ pattern: "rareNeedle", maxResults: 200 }]));
  await compare("batch_search 1,900개 파일 regex+text 6건", n, search(["rareNeedle", "absentOne", "absentTwo", "absentThree"].map((pattern) => ({ pattern, maxResults: 200 })).concat([{ type: "regex", pattern: "rare\\w+ = \\d", maxResults: 200 }, { type: "glob", pattern: "*f7.mjs" }])));
}
await compare("축약 4.8MB 로그", n, async (root) => { const { compressToolOutput } = await load(root, "src/tool-compressor.mjs"); const big = Array.from({ length: 90000 }, (_, i) => `2026-12-25 line ${i} ${"y".repeat(30)}${i % 500 ? "" : " error"}`).join("\n"); return () => { compressToolOutput(big, { command: "node x", maxChars: 4000 }); }; });
await compare("clipUtf8 한글 1MB", n, async (root) => { const { clipUtf8 } = await load(root, "src/acceleration-files.mjs"); const text = "한글 문장입니다. ".repeat(40000); return () => { clipUtf8(text, 8800); }; });
await compare("SQLite 열기+닫기", n, async (root, index) => { const { ContextStore } = await load(root, "src/context-store.mjs"); const cwd = project(`open-${index}`); return () => { new ContextStore(cwd).close(); }; });
await compare("SQLite 세션 삭제(source 400개)", Math.min(n, 8), async (root, index) => {
  const { ContextStore } = await load(root, "src/context-store.mjs"); const store = new ContextStore(project(`purge-${index}`));
  const run = () => { const id = store.createSession(); for (let k = 0; k < 400; k += 1) store.index(id, `${k} ${source}`, { maintain: false }); const started = performance.now(); store.purge(id); return performance.now() - started; };
  run.close = () => store.close(); return run;
});
await compare("bm help", n, (root) => () => { spawnSync(process.execPath, [join(root, "src/cli.mjs"), "help"], { cwd: temp, env }); });
await compare("bm status", Math.min(n, 5), (root) => () => { spawnSync(process.execPath, [join(root, "src/cli.mjs"), "status"], { cwd: temp, env }); });

function server(root, index) {
  const cwd = project(`mcp-${index}`); const child = spawn(process.execPath, [join(root, "src/acceleration-mcp.mjs")], { cwd, env: { ...env, BM_ACCELERATION_CWD: cwd }, stdio: ["pipe", "pipe", "ignore"] });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const ask = async (id, method, params = {}) => { child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`); return JSON.parse((await lines.next()).value); };
  const close = () => new Promise((done) => { child.once("close", done); child.stdin.end(); });
  return { child, ask, close };
}
await compare("MCP 시작→tools/list", n, (root, index) => async () => { const s = server(root, index); await s.ask(1, "initialize"); await s.ask(2, "tools/list"); await s.close(); });
await compare("MCP 시작→첫 도구 호출→종료", Math.min(n, 15), (root, index) => async () => { const s = server(root, index); await s.ask(1, "initialize"); await s.ask(2, "tools/call", { name: "batch_search", arguments: { queries: [{ pattern: "x" }] } }); await s.close(); });

if (wants("idle") && process.platform === "win32") {
  console.log("\n| MCP idle 20초 | CPU ms | 점유율(1코어) | working set MB | private MB |\n|---|---:|---:|---:|---:|");
  const info = (pid) => JSON.parse(spawnSync("powershell.exe", ["-NoProfile", "-Command", `$p=Get-Process -Id ${pid}; @{cpu=$p.TotalProcessorTime.TotalMilliseconds;ws=$p.WorkingSet64;pm=$p.PrivateMemorySize64}|ConvertTo-Json -Compress`], { encoding: "utf8" }).stdout);
  for (const [index, root] of packages.entries()) for (const called of [false, true]) {
    const s = server(root, `idle-${index}-${called}`); await s.ask(1, "initialize"); await s.ask(2, "tools/list");
    if (called) await s.ask(3, "tools/call", { name: "batch_search", arguments: { queries: [{ pattern: "x" }] } });
    await new Promise((done) => setTimeout(done, 2000)); const before = info(s.child.pid);
    await new Promise((done) => setTimeout(done, 20000)); const after = info(s.child.pid);
    console.log(`| ${index === 0 ? "A" : "B"} ${called ? "도구 호출 후" : "호출 전"} | ${(after.cpu - before.cpu).toFixed(1)} | ${((after.cpu - before.cpu) / 200).toFixed(3)}% | ${(after.ws / 1e6).toFixed(1)} | ${(after.pm / 1e6).toFixed(1)} |`);
    await s.close();
  }
}
rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
