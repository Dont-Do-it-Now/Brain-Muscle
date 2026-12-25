import assert from "node:assert/strict";
import test from "node:test";
import { createMcpServer } from "../src/acceleration-mcp.mjs";
import { createSessionSnapshot } from "../src/acceleration-snapshot.mjs";

test("snapshot은 파일 원문 없이 크기 제한을 지킨다", () => {
  const snapshot = createSessionSnapshot({ cwd: process.cwd(), maxBytes: 1536 });
  assert.ok(snapshot.bytes <= 1536);
  assert.match(snapshot.text, /BM acceleration snapshot/);
  assert.doesNotMatch(snapshot.text, /password\s*[:=]/i);
});

test("stdio MCP는 initialize와 tools/list를 처리한다", async () => {
  const server = createMcpServer({ cwd: process.cwd(), coreFactory: () => ({}) });
  const initialized = await server.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  const listed = await server.handle({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  assert.equal(initialized.result.serverInfo.name, "brain-muscle-acceleration");
  assert.equal(listed.result.tools.length, 10);
  assert.deepEqual(listed.result.tools.slice(0, 4).map((tool) => tool.name), ["ctx_execute", "ctx_index", "ctx_search", "ctx_stats"]);
});
