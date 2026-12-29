import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

test("MCP 서버는 최신 roots에서만 대기 중인 도구를 실행한다", { timeout: 60000 }, async () => {
  const project = mkdtempSync(join(tmpdir(), "bm roots (a)-"));
  const elsewhere = mkdtempSync(join(tmpdir(), "bm-plugin-"));
  writeFileSync(join(project, "a.txt"), "roots-marker\n", "utf8");
  const env = { ...process.env, BM_ACCELERATION_CWD: "", BM_PROJECT_DIR: "" };
  const child = spawn(process.execPath, [resolve("src/acceleration-mcp.mjs")], { cwd: elsewhere, env });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const next = async () => JSON.parse((await lines.next()).value);
  try {
    send({ id: 1, method: "initialize", params: { capabilities: { roots: {} } } });
    await next();
    send({ method: "notifications/initialized" });
    const request = await next();
    assert.equal(request.method, "roots/list");
    send({ id: 3, method: "tools/call", params: { name: "ctx_index", arguments: { text: "cancelled-index-marker" } } });
    send({ method: "notifications/cancelled", params: { requestId: 3 } });
    send({ method: "notifications/roots/list_changed" });
    const latest = await next();
    assert.notEqual(latest.id, request.id);
    send({ id: request.id, result: { roots: [{ uri: pathToFileURL(elsewhere).href }] } });
    send({ id: 2, method: "tools/call", params: { name: "batch_search", arguments: { queries: [{ pattern: "roots-marker" }] } } });
    send({ id: latest.id, result: { roots: [{ uri: pathToFileURL(project).href }] } });
    assert.match((await next()).result.content[0].text, /a\.txt/);
    send({ id: 4, method: "tools/call", params: { name: "ctx_search", arguments: { query: "cancelled-index-marker" } } });
    assert.equal((await next()).result.content[0].text, "[]");
    assert.ok(existsSync(join(project, ".bm")));
    assert.ok(!existsSync(join(elsewhere, ".bm")));
  } finally {
    const closed = new Promise((done) => child.once("close", done));
    child.stdin.end(); await closed;
    for (const dir of [project, elsewhere]) rmSync(dir, { recursive: true, force: true });
  }
});
