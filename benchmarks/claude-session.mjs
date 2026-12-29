// 같은 작업을 BM 없이/있이 실제 Claude Code로 실행해 입력 토큰을 비교한다. 모델을 호출하므로 사용량이 든다.
// 사용법: node benchmarks/claude-session.mjs [반복 수=5] [모델=claude-haiku-5-5]
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const n = Number(process.argv[2] || 5); const model = process.argv[3] || "claude-haiku-5-5";
const repo = resolve(import.meta.dirname ?? ".", "..");
const files = {
  "package.json": "{}",
  "build.cjs": `for(let i=0;i<400;i++)console.log(i===211?"ERROR E4821: cannot resolve module 'ledger-core'":\`[build] compiled module \${i} -> dist/chunk-\${(i*7919)%9973}.js in \${i%37}ms\`)`,
  "suite.cjs": `for(let i=0;i<320;i++)console.log(i===187?"✖ refund rounds half-even (3.1ms)\\n  AssertionError: 10.13 !== 10.12":\`✔ case \${i} handles input \${(i*31)%997} (\${i%9}.2ms)\`);console.log("# tests 320\\n# pass 319\\n# fail 1")`,
  "jobs.cjs": `for(let i=0;i<350;i++)console.log(i===264?"FATAL job 9137 failed: disk quota exceeded":\`2026-12-28T10:00:00Z INFO worker \${i%8} finished job \${8000+i} in \${i%53}ms\`)`,
};
const prompt = "Run these commands one at a time, each in its own Bash call: `node build.cjs`, then `node --no-warnings suite.cjs`, then `node jobs.cjs`. Do not pipe or filter them. Then reply with one line: the build error code, the failing test name, the failed job number.";
const correct = (text) => /E4821/.test(text) && /half-even/.test(text) && /9137/.test(text);
const { CLAUDECODE, CLAUDE_CODE_SESSION_ID, CLAUDE_CODE_ENTRYPOINT, BM_INTERNAL_RUN_ID, BM_PROJECT_DIR, ...env } = process.env;

function session(withBm) {
  const cwd = mkdtempSync(join(tmpdir(), "bm-ab-"));
  try {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(cwd, name), text);
    // --strict-mcp-config는 plugin의 MCP도 빼므로, 도구 정의 비용이 포함되도록 직접 연결한다.
    if (withBm) writeFileSync(join(cwd, "bm-mcp.json"), JSON.stringify({ mcpServers: { "brain-muscle-acceleration": { command: "node", args: [join(repo, "src/acceleration-mcp.mjs")] } } }));
    const args = ["-p", "--model", model, "--setting-sources", "project", "--strict-mcp-config", "--no-session-persistence", "--allowedTools", "Bash(node:*)", "--output-format", "stream-json", "--verbose", ...(withBm ? ["--plugin-dir", repo, "--mcp-config", join(cwd, "bm-mcp.json")] : [])];
    const result = spawnSync("claude", args, { cwd, env, input: prompt, encoding: "utf8", timeout: 180_000, maxBuffer: 64 * 2 ** 20 });
    const events = (result.stdout || "").split("\n").filter((line) => line.startsWith("{")).map((line) => JSON.parse(line));
    const init = events.find((e) => e.subtype === "init"); const end = events.find((e) => e.type === "result");
    if (!end) throw new Error(result.stderr || String(result.error));
    const u = end.usage;
    return { bm: withBm, input: u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens, output: u.output_tokens, cost: end.total_cost_usd, turns: end.num_turns, seconds: end.duration_ms / 1000,
      correct: correct(end.result || ""), replaced: (result.stdout.match(/\[BM 원문/g) || []).length, plugins: init?.plugins?.map((p) => p.name), mcp: init?.mcp_servers?.map((m) => `${m.name}:${m.status}`) };
  } finally { rmSync(cwd, { recursive: true, force: true, maxRetries: 5 }); }
}
const rows = [];
// 순서 효과를 줄이려고 회차마다 먼저 실행할 쪽을 바꾼다.
for (let i = 0; i < n; i += 1) for (const bm of i % 2 ? [true, false] : [false, true]) { const row = session(bm); rows.push(row); console.error(JSON.stringify(row)); }
const median = (values) => { const s = [...values].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
console.log(`model ${model}, n=${n} per side\n| | Without BM | With BM | Change |\n|---|---:|---:|---:|`);
for (const [label, key] of [["Input tokens (median)", "input"], ["Output tokens (median)", "output"], ["Cost USD (median)", "cost"], ["Turns (median)", "turns"], ["Seconds (median)", "seconds"]]) {
  const [a, b] = [false, true].map((bm) => median(rows.filter((r) => r.bm === bm).map((r) => r[key])));
  console.log(`| ${label} | ${+a.toFixed(4)} | ${+b.toFixed(4)} | ${((b / a - 1) * 100).toFixed(1)}% |`);
}
console.log(`| Correct answers | ${rows.filter((r) => !r.bm && r.correct).length}/${n} | ${rows.filter((r) => r.bm && r.correct).length}/${n} | |`);
