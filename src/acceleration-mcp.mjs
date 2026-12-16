#!/usr/bin/env node
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createAccelerationCore } from "./acceleration-core.mjs";
import { ACCELERATION_TOOLS } from "./acceleration-contract.mjs";
import { ContextStore } from "./context-store.mjs";
import { routeToolRequest } from "./tool-router.mjs";

const descriptions = {
  ctx_execute: "read-only 명령을 실행하고 결과를 압축해 반환합니다.",
  ctx_index: "원문을 SQLite 검색 인덱스에 저장합니다.",
  ctx_search: "저장된 원문에서 필요한 부분만 검색합니다.",
  ctx_stats: "압축·검색·provider visibility 통계를 반환합니다.",
  batch_search: "여러 text/regex 검색을 한 번에 수행합니다.",
  quick_outline: "여러 파일의 제한된 심볼 개요를 반환합니다.",
  read_slices: "지정한 파일의 line slice만 읽습니다.",
  apply_edits: "workspace 안의 다중 hunk 편집을 사전 검증 후 적용합니다.",
  run_checks: "독립적인 검사 명령을 제한된 동시성으로 실행합니다.",
};

function schemaFor(name) {
  if (name === "ctx_execute") return { type: "object", properties: { command: { type: "string" }, args: { type: "array", items: { type: "string" } }, cwd: { type: "string" }, intent: { type: "string" }, sessionFiles: { type: "array", items: { type: "string" } }, maxChars: { type: "integer", minimum: 500, maximum: 8800 }, timeoutSec: { type: "integer", minimum: 1, maximum: 120 } }, required: ["command"], additionalProperties: false };
  if (name === "ctx_index") return { type: "object", properties: { sessionId: { type: "string" }, text: { type: "string" }, label: { type: "string" } }, required: ["sessionId", "text"], additionalProperties: false };
  if (name === "ctx_search") return { type: "object", properties: { query: { type: "string" }, sessionId: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 20 } }, required: ["query"], additionalProperties: false };
  if (name === "ctx_stats") return { type: "object", properties: { provider: { type: "string" }, sessionId: { type: "string" } }, additionalProperties: false };
  const field = name === "batch_search" ? "queries" : name === "quick_outline" ? "paths" : name === "read_slices" ? "slices" : name === "apply_edits" ? "edits" : "commands";
  const itemSchemas = {
    batch_search: { type: "object", properties: { type: { type: "string", enum: ["text", "regex", "glob", "fuzzy", "git"] }, pattern: { type: "string" }, path: { type: "string" }, outputMode: { type: "string", enum: ["content", "files_with_matches", "count"] }, maxResults: { type: "integer", minimum: 1, maximum: 200 } }, required: ["pattern"] },
    quick_outline: { type: "string" },
    read_slices: { type: "object", properties: { path: { type: "string" }, startLine: { type: "integer", minimum: 1 }, endLine: { type: "integer", minimum: 1 } }, required: ["path"] },
    apply_edits: { type: "object", properties: { path: { type: "string" }, hunks: { type: "array", minItems: 1, items: { type: "object", properties: { target: { type: "string" }, replacement: { type: "string" }, replaceAll: { type: "boolean" } }, required: ["target"] } } }, required: ["path", "hunks"] },
    run_checks: { type: "object", properties: { command: { type: "string" }, args: { type: "array", items: { type: "string" } } }, required: ["command"] },
  };
  return { type: "object", properties: { cwd: { type: "string" }, maxChars: { type: "integer", minimum: 500, maximum: 8800 }, [field]: { type: "array", minItems: 1, maxItems: name === "batch_search" ? 20 : name === "quick_outline" ? 40 : name === "read_slices" ? 30 : name === "apply_edits" ? 50 : 12, items: itemSchemas[name] } }, required: [field], additionalProperties: true };
}

export function createMcpServer({ cwd = process.cwd(), provider = "unknown", coreFactory = createAccelerationCore, onMetric = null, store = null, sessionId = null } = {}) {
  const tools = ACCELERATION_TOOLS.map((name) => ({ name, description: descriptions[name], inputSchema: schemaFor(name), annotations: { provider, localOnly: true } }));
  const call = async (name, args) => {
    if (name === "ctx_execute") return routeToolRequest(args || {}, { cwd, provider, sessionId: args?.sessionId || sessionId || process.env.BM_SESSION_ID || null, runId: process.env.BM_TASK_ID || null, store });
    if (name === "ctx_index") { if (!store) throw new Error("context store가 준비되지 않았습니다."); return store.index(args.sessionId, args.text, { label: args.label || "mcp-index", maintain: false }); }
    if (name === "ctx_search") { if (!store) throw new Error("context store가 준비되지 않았습니다."); return store.search(args.query, args.sessionId || null, args.limit || 10); }
    if (name === "ctx_stats") { if (!store) throw new Error("context store가 준비되지 않았습니다."); return { storage: store.stats(), compression: store.compressionStats({ provider, sessionId: args?.sessionId || null }) }; }
    const method = { batch_search: "batchSearch", quick_outline: "quickOutline", read_slices: "readSlices", apply_edits: "applyEdits", run_checks: "runChecks" }[name];
    if (!method) throw new Error(`지원하지 않는 MCP tool: ${name}`);
    const request = args || {};
    if (request.cwd && resolve(request.cwd) !== resolve(cwd)) throw new Error("MCP tool의 cwd는 연결된 workspace와 달라질 수 없습니다.");
    const activeCore = coreFactory({ cwd });
    const startedAt = Date.now();
    let result; let status = "failed";
    try { result = await activeCore[method]({ ...request, cwd }); status = result?.status || "completed"; return result; }
    finally {
      if (onMetric) onMetric({ provider, tool: name, inBytes: Buffer.byteLength(JSON.stringify(request), "utf8"), outBytes: Buffer.byteLength(JSON.stringify(result || {}), "utf8"), durationMs: Date.now() - startedAt, status });
    }
  };
  return {
    async handle(message) {
      if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") throw new Error("잘못된 JSON-RPC 요청입니다.");
      if (message.method === "initialize") return { jsonrpc: "2.0", id: message.id, result: { protocolVersion: message.params?.protocolVersion || "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "brain-muscle-acceleration", version: "0.2.1" } } };
      if (message.method === "notifications/initialized") return null;
      if (message.method === "tools/list") return { jsonrpc: "2.0", id: message.id, result: { tools } };
      if (message.method === "tools/call") {
        try { return { jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: JSON.stringify(await call(message.params?.name, message.params?.arguments)) }], isError: false } }; }
        catch (error) { return { jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: error.message }], isError: true } }; }
      }
      if (message.id === undefined) return null;
      return { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: `지원하지 않는 method: ${message.method}` } };
    },
  };
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  const workspace = process.env.BM_ACCELERATION_CWD || process.env.BM_PROJECT_DIR || process.cwd();
  const metricsStore = new ContextStore(workspace);
  const provider = process.env.BM_PROVIDER || "unknown";
  const sessionId = process.env.BM_SESSION_ID || metricsStore.createSession({ provider });
  const server = createMcpServer({ cwd: workspace, provider, sessionId, store: metricsStore, onMetric: (event) => metricsStore.recordAcceleration(event) });
  const input = createInterface({ input: process.stdin });
  for await (const line of input) {
    const normalizedLine = line.replace(/^\uFEFF/, "");
    if (!normalizedLine.trim()) continue;
    try { const response = await server.handle(JSON.parse(normalizedLine)); if (response) process.stdout.write(`${JSON.stringify(response)}\n`); }
    catch (error) { process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: error.message } })}\n`); }
  }
  metricsStore.endSession(sessionId);
  metricsStore.close();
}
