import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// 실제 터미널 대신 pipe에 TTY 표시만 붙여 키 입력을 넣는다. 화면 크기 변경 등 실제 터미널 동작은 다루지 않는다.
const boot = `
for (const s of [process.stdin, process.stdout]) Object.defineProperty(s, "isTTY", { value: true });
process.stdin.setRawMode = () => process.stdin; Object.defineProperty(process.stdout, "columns", { value: Number(process.env.BM_TEST_COLUMNS) }); Object.defineProperty(process.stdout, "rows", { value: Number(process.env.BM_TEST_ROWS) });
const { runTui } = await import(${JSON.stringify(pathToFileURL(resolve("src/tui.mjs")).href)}); await runTui(); process.stdout.write("EXITED");`;
async function drive(keys, { columns = 130, rows = 40 } = {}) {
  const root = mkdtempSync(join(tmpdir(), "bm-tui-프로젝트-")); writeFileSync(join(root, "package.json"), "{}");
  const child = spawn(process.execPath, ["--input-type=module", "-e", boot], { cwd: root, env: { ...process.env, LANG: "ko_KR", LC_ALL: "", LC_MESSAGES: "", APPDATA: root, XDG_CONFIG_HOME: root, BM_TEST_COLUMNS: String(columns), BM_TEST_ROWS: String(rows) } });
  let out = ""; child.stdout.on("data", (chunk) => { out += chunk; }); let error = ""; child.stderr.on("data", (chunk) => { error += chunk; });
  const closed = new Promise((done) => child.once("close", done)); const killer = setTimeout(() => child.kill(), 15000);
  try {
    while (!out.includes("설정 항목")) { if (child.exitCode !== null) throw new Error(error); await new Promise((done) => setTimeout(done, 20)); }
    for (const key of keys) { child.stdin.write(key); await new Promise((done) => setTimeout(done, key === "\x1b" ? 700 : 120)); }
    child.stdin.end(); await closed;
    const config = join(root, ".bm", "config.json");
    return { out, root, exited: out.includes("EXITED"), config: existsSync(config) ? JSON.parse(readFileSync(config, "utf8")) : null };
  } finally { clearTimeout(killer); child.kill(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
}
const DOWN = "\x1b[B";

test("TUI는 프로젝트 이름을 표시하고 바꾼 값만 저장한다", async () => {
  const { out, exited, config } = await drive([DOWN, "\r", DOWN, "\r", "s"]);
  assert.ok(exited); assert.deepEqual(config, { mode: 4 }); assert.match(out, /bm-tui-프로젝트-/);
});
test("TUI는 저장하지 않은 변경을 한 번 확인한 뒤 버린다", async () => {
  const { out, exited, config } = await drive([DOWN, "\r", DOWN, "\r", "q", "q"]);
  assert.ok(exited); assert.equal(config, null); assert.match(out, /저장하지 않은 변경/);
});
test("TUI는 검색 결과가 없어도 빠져나올 수 있다", async () => {
  const { exited } = await drive(["/", "zzzz\r", "q", "q"]); assert.ok(exited);
});
test("좁은 TUI는 화면 높이를 지키고 검색 결과가 없어도 저장한다", async () => {
  const rows = 12;
  const { out, exited, config } = await drive([DOWN, "\r", DOWN, "\r", "/", "zzzz\r", "s"], { columns: 64, rows });
  assert.ok(exited);
  assert.deepEqual(config, { mode: 4 });
  assert.match(out, /검색 결과 없음/);
  const frames = [...out.matchAll(/\x1b\[H(.*?)\x1b\[J/gs)];
  assert.ok(frames.length > 1);
  const heights = frames.map(([, frame]) => frame.split("\n").length);
  assert.ok(heights.every((height) => height <= rows), `frame heights: ${heights.join(", ")}`);
});
