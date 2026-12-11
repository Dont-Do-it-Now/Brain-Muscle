#!/usr/bin/env node
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createAccelerationCore } from "./acceleration-core.mjs";
import { ACCELERATION_TOOLS } from "./acceleration-contract.mjs";
import { ContextStore } from "./context-store.mjs";

const descriptions = {
  batch_search: "여러 text/regex 검색을 한 번에 수행합니다.",
  quick_outline: "여러 파일의 제한된 심볼 개요를 반환합니다.",
  read_slices: "지정한 파일의 line slice만 읽습니다.",
  apply_edits: "workspace 안의 다중 hunk 편집을 사전 검증 후 적용합니다.",
  run_checks: "독립적인 검사 명령을 제한된 동시성으로 실행합니다.",
};

function schemaFor(name) {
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

export function createMcpServer({ cwd = process.cwd(), provider = "unknown", coreFactory = createAccelerationCore, onMetric = null } = {}) {
  const tools = ACCELERATION_TOOLS.map((name) => ({ name, description: descriptions[name], inputSchema: schemaFor(name), annotations: { provider, localOnly: true } }));
  const call = async (name, args) => {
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
  const server = createMcpServer({ cwd: workspace, provider: process.env.BM_PROVIDER || "unknown", onMetric: (event) => metricsStore.recordAcceleration(event) });
  const input = createInterface({ input: process.stdin });
  for await (const line of input) {
    const normalizedLine = line.replace(/^\uFEFF/, "");
    if (!normalizedLine.trim()) continue;
    try { const response = await server.handle(JSON.parse(normalizedLine)); if (response) process.stdout.write(`${JSON.stringify(response)}\n`); }
    catch (error) { process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: error.message } })}\n`); }
  }
  metricsStore.close();
}
