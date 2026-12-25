// 사용법: node benchmarks/soak.mjs [호출 수=5000] [idle 초=300]   (메모리·CPU는 Windows에서만 잰다)
// MCP 서버 하나에 여러 도구를 반복 호출해 메모리 증가를 보고, 이어서 아무 요청 없이 두고 CPU를 잰다.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

const calls = Number(process.argv[2] || 5000); const idle = Number(process.argv[3] || 300);
const cwd = mkdtempSync(join(tmpdir(), "bm-soak-")); writeFileSync(join(cwd, "package.json"), "{}");
for (let i = 0; i < 50; i += 1) writeFileSync(join(cwd, `f${i}.mjs`), `export const v${i} = ${i};\n`.repeat(50));
const child = spawn(process.execPath, [resolve("src/acceleration-mcp.mjs")], { cwd, env: { ...process.env, BM_ACCELERATION_CWD: cwd, BM_INTERNAL_RUN_ID: "" }, stdio: ["pipe", "pipe", "inherit"] });
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
const info = () => process.platform === "win32" ? JSON.parse(spawnSync("powershell.exe", ["-NoProfile", "-Command", `$p=Get-Process -Id ${child.pid}; @{cpu=$p.TotalProcessorTime.TotalMilliseconds;pm=$p.PrivateMemorySize64;handles=$p.HandleCount}|ConvertTo-Json -Compress`], { encoding: "utf8" }).stdout) : { cpu: 0, pm: 0, handles: 0 };
let errors = 0;
const ask = async (id, method, params = {}) => { child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`); const reply = JSON.parse((await lines.next()).value); if (reply.id !== id || reply.error || reply.result?.isError) errors += 1; };
await ask(0, "initialize");
for (let i = 1; i <= calls; i += 1) {
  const [name, args] = [["batch_search", { queries: [{ pattern: `v${i % 50} ` }] }], ["read_slices", { slices: [{ path: `f${i % 50}.mjs`, start: 1, end: 20 }] }], ["ctx_index", { text: `memo ${i} ${"x".repeat(500)}` }], ["ctx_search", { query: `memo ${i - 1}` }]][i % 4];
  await ask(i, "tools/call", { name, arguments: args });
  if (i % Math.ceil(calls / 5) === 0) { const p = info(); console.log(`호출 ${i}: private ${(p.pm / 1e6).toFixed(1)}MB, handle ${p.handles}, 오류 ${errors}`); }
}
await new Promise((done) => setTimeout(done, 3000));
const before = info(); await new Promise((done) => setTimeout(done, idle * 1000)); const after = info();
console.log(`idle ${idle}초: CPU ${(after.cpu - before.cpu).toFixed(1)}ms (${((after.cpu - before.cpu) / idle / 10).toFixed(4)}%/1코어), private ${(after.pm / 1e6).toFixed(1)}MB`);
await new Promise((done) => { child.once("close", done); child.stdin.end(); });
rmSync(cwd, { recursive: true, force: true, maxRetries: 5 });
process.exitCode = errors ? 1 : 0;
