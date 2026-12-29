// 실제 명령 출력을 Claude PostToolUse hook에 그대로 넣어 모델이 받는 크기를 비교한다. 모델은 호출하지 않는다.
// 사용법: node benchmarks/savings.mjs [--json]   (git 기록이 있는 저장소 복제본에서 실행)
// Claude Code가 스스로 30,000자에서 자르는 것을 반영해, 비교 기준도 30,000자까지만 센다.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { recover } from "../src/context.mjs";

const repo = resolve(import.meta.dirname ?? ".", "..");
const HOST_LIMIT = 30_000;
const { BM_INTERNAL_RUN_ID, BM_PROJECT_DIR, NODE_TEST_CONTEXT, ...env } = process.env;
const run = (file, args) => { const r = spawnSync(file, args, { cwd: repo, encoding: "utf8", env, maxBuffer: 64 * 2 ** 20 }); if (r.error) throw r.error; return r.stdout + r.stderr; };
// 커밋을 고정해 저장소가 바뀌어도 같은 입력을 쓴다.
const REF = "fdf4af4";
// 400줄 중 5줄만 오류인 합성 로그. 오류 줄이 남는지 확인한다.
const errors = [13, 120, 199, 277, 391];
const log = Array.from({ length: 400 }, (_, i) => errors.includes(i) ? `ERROR E${i}: connection refused` : `2026-12-28T10:00:00Z INFO worker ${i % 8} processed job ${i} in ${i % 37}ms`).join("\n");

const cases = [
  ["Test run", "node --test", () => run(process.execPath, ["--test", "--test-reporter=spec", "tests/hook.test.mjs", "tests/read-hook.test.mjs", "tests/improvement-cycle.test.mjs", "tests/tui.test.mjs", "tests/smoke.test.mjs"])],
  ["App log, 5 errors", "node server.js", () => log],
  ["Git history", "git log --stat -60", () => run("git", ["log", "--stat", "-60", REF])],
  ["Git diff", "git diff", () => run("git", ["diff", "61f667f", REF])],
  ["Code search", "grep -rn const src", () => run("git", ["grep", "-n", "const ", REF, "--", "src"]).replaceAll(`${REF}:`, "")],
  ["File listing", "ls -R", () => run("git", ["ls-tree", "-r", "--name-only", REF])],
  ["Commit summary", "git show --stat", () => run("git", ["show", "--stat", "--format=%s", REF])],
];

const root = mkdtempSync(join(tmpdir(), "bm-savings-"));
writeFileSync(join(root, "package.json"), "{}");
const rows = [];
try {
  for (const [name, command, output] of cases) {
    const full = output(); const stdout = full.slice(0, HOST_LIMIT);
    const hook = spawnSync(process.execPath, [join(repo, "scripts/native-hook.mjs"), "claude", "PostToolUse"], {
      cwd: root, env, encoding: "utf8", input: JSON.stringify({ session_id: "savings", cwd: root, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command }, tool_response: { stdout, stderr: "" } }),
    });
    if (hook.status !== 0) throw new Error(hook.stderr);
    const after = hook.stdout.trim() ? JSON.parse(hook.stdout).hookSpecificOutput.updatedToolOutput.stdout : stdout;
    const hash = after.match(/recovery[\\/]([a-f0-9]{64})/)?.[1];
    const before = Buffer.byteLength(stdout); const size = Buffer.byteLength(after);
    rows.push({ name, command, rawBytes: Buffer.byteLength(full), before, after: size, saved: Math.round((1 - size / before) * 1000) / 10, recovered: hash ? recover(hash, root) === stdout : null,
      ...(full === log ? { errorsKept: errors.filter((i) => stdout.includes(`E${i}:`) && after.includes(`E${i}:`)).length, errorsSeen: errors.filter((i) => stdout.includes(`E${i}:`)).length } : {}) });
  }
} finally { rmSync(root, { recursive: true, force: true }); }

const sum = (key) => rows.reduce((total, row) => total + row[key], 0);
if (process.argv.includes("--json")) console.log(JSON.stringify(rows, null, 2));
else {
  console.log("| Output | Before (B) | After (B) | Saved | Original restored |\n|---|---:|---:|---:|---|");
  for (const r of rows) console.log(`| ${r.name} | ${r.before} | ${r.after} | ${r.saved}% | ${r.recovered === null ? "not changed" : r.recovered ? "yes" : "NO"} |`);
  console.log(`| Total | ${sum("before")} | ${sum("after")} | ${(100 - sum("after") / sum("before") * 100).toFixed(1)}% | |`);
  const l = rows.find((r) => r.errorsSeen); console.log(`\nError lines kept: ${l.errorsKept}/${l.errorsSeen}`);
}
