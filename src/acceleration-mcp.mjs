#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { ACCELERATION_TOOLS, hostOf } from "./acceleration-contract.mjs";

const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const READ_ONLY = new Set(["ctx_search", "ctx_stats", "batch_search", "quick_outline", "read_slices"]);

const descriptions = {
  ctx_execute: "허용된 조회·테스트 명령(git 조회, rg, npm test 등)을 실행하고 결과를 압축해 반환합니다. node·npm 등은 script를 실행하므로 읽기 전용이 아닙니다.",
  ctx_index: "원문을 SQLite 검색 인덱스에 저장합니다.",
  ctx_search: "압축 때 생략된 원문과 ctx_index로 저장한 내용에서 필요한 부분만 검색합니다.",
  ctx_stats: "압축·검색·provider visibility 통계를 반환합니다.",
  batch_search: "여러 text/regex/glob/git 조회를 한 번에 수행하고 일치한 줄만 반환합니다.",
  quick_outline: "여러 파일의 제한된 심볼 개요를 반환합니다.",
  read_slices: "지정한 파일의 line slice만 읽습니다.",
  apply_edits: "workspace 안의 다중 hunk 편집을 사전 검증 후 적용합니다.",
  run_checks: "독립적인 검사 명령을 제한된 동시성으로 실행합니다.",
};

function schemaFor(name) {
  if (name === "ctx_execute") return { type: "object", properties: { command: { type: "string" }, args: { type: "array", items: { type: "string" } }, cwd: { type: "string" }, intent: { type: "string" }, sessionFiles: { type: "array", items: { type: "string" } }, maxChars: { type: "integer", minimum: 500, maximum: 8800 }, timeoutSec: { type: "integer", minimum: 1, maximum: 120 } }, required: ["command"], additionalProperties: false };
  if (name === "ctx_index") return { type: "object", properties: { sessionId: { type: "string" }, text: { type: "string" }, label: { type: "string" } }, required: ["text"], additionalProperties: false };
  if (name === "ctx_search") return { type: "object", properties: { query: { type: "string" }, sessionId: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 20 } }, required: ["query"], additionalProperties: false };
  if (name === "ctx_stats") return { type: "object", properties: { provider: { type: "string" }, sessionId: { type: "string" } }, additionalProperties: false };
  const field = name === "batch_search" ? "queries" : name === "quick_outline" ? "paths" : name === "read_slices" ? "slices" : name === "apply_edits" ? "edits" : "commands";
  const itemSchemas = {
    batch_search: { type: "object", properties: { type: { type: "string", enum: ["text", "regex", "glob", "fuzzy", "git"] }, pattern: { type: "string" }, flags: { type: "string" }, path: { type: "string" }, outputMode: { type: "string", enum: ["content", "files_with_matches", "count"] }, maxResults: { type: "integer", minimum: 1, maximum: 200 } }, required: ["pattern"] },
    quick_outline: { type: "string" },
    read_slices: { type: "object", properties: { path: { type: "string" }, startLine: { type: "integer", minimum: 1 }, endLine: { type: "integer", minimum: 1 } }, required: ["path"] },
    apply_edits: { type: "object", properties: { path: { type: "string" }, hunks: { type: "array", minItems: 1, items: { type: "object", properties: { target: { type: "string" }, replacement: { type: "string" }, replaceAll: { type: "boolean" } }, required: ["target"] } } }, required: ["path", "hunks"] },
    run_checks: { type: "object", properties: { command: { type: "string" }, args: { type: "array", items: { type: "string" } } }, required: ["command"] },
  };
  return { type: "object", properties: { cwd: { type: "string" }, maxChars: { type: "integer", minimum: 500, maximum: 8800 }, [field]: { type: "array", minItems: 1, maxItems: name === "batch_search" ? 20 : name === "quick_outline" ? 40 : name === "read_slices" ? 30 : name === "apply_edits" ? 50 : 12, items: itemSchemas[name] }, ...(name === "run_checks" ? { concurrency: { type: "integer", minimum: 1, maximum: 8 }, timeoutSec: { type: "integer", minimum: 1, maximum: 600 } } : name === "apply_edits" ? { dryRun: { type: "boolean" }, bestEffort: { type: "boolean" } } : {}) }, required: [field], additionalProperties: true };
}

export function createMcpServer({ cwd = process.cwd(), provider = "unknown", coreFactory = null, onMetric = null, store = null, sessionId = null, host = null, orchestrate = null, swarm = null, notify = null } = {}) {
  const tools = ACCELERATION_TOOLS.map((name) => ({ name, description: descriptions[name], inputSchema: schemaFor(name), annotations: { readOnlyHint: READ_ONLY.has(name), openWorldHint: false } }));
  const checkSchema = { type: "object", description: "구현한 뒤 실행할 검사 명령. 사용자가 지정한 경우에만 넣으세요.", properties: { command: { type: "string" }, args: { type: "array", items: { type: "string" } } }, required: ["command"], additionalProperties: false };
  tools.push({ name: "orchestrate", description: "지금 쓰는 CLI 안에서 빠른 모델이 구현하고 상위 모델이 정리된 변경분을 검토합니다. 여러 파일을 고치는 큰 작업에만 사용하세요.", inputSchema: { type: "object", properties: { goal: { type: "string" }, review: { type: "boolean" }, check: checkSchema }, required: ["goal"], additionalProperties: false } });
  tools.push({ name: "swarm", description: "상위 모델이 파일을 겹치지 않게 나누고 빠른 모델 2~5개가 동시에 구현한 뒤 검사하거나 검토합니다. 사용량이 많이 드니 사용자가 swarm을 직접 요청했을 때만 사용하세요.", inputSchema: { type: "object", properties: { goal: { type: "string" }, check: checkSchema }, required: ["goal"], additionalProperties: false } });
  // 무거운 모듈(SQLite, orchestrator)은 쓰는 도구를 부를 때만 읽는다.
  const needStore = () => { if (!store) throw new Error("context store가 준비되지 않았습니다."); return store; };
  const ownSession = (args) => args.sessionId || sessionId || process.env.BM_SESSION_ID || null;
  const call = async (name, args = {}, { progressToken, signal } = {}) => {
    if (name === "orchestrate" || name === "swarm") {
      let progress = 0;
      const onStage = (message) => { if (progressToken !== undefined) notify?.({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken, progress: ++progress, message } }); };
      if (name === "swarm") return (swarm || (await import("./swarm.mjs")).swarmOnHost)({ goal: args.goal, check: args.check, host, root: cwd, signal, onStage });
      const run = orchestrate || (await import("./orchestrate-host.mjs")).orchestrateOnHost;
      return run({ goal: args.goal, review: args.review, check: args.check, host, root: cwd, signal, onStage });
    }
    if (name === "ctx_execute") return (await import("./tool-router.mjs")).routeToolRequest(args, { cwd, provider, sessionId: ownSession(args), runId: process.env.BM_TASK_ID || null, store, signal });
    if (name === "ctx_index") {
      if (typeof args.text !== "string" || !args.text) throw new Error("ctx_index에는 text가 필요합니다.");
      const id = needStore().ensureSession({ id: ownSession(args) || "mcp", provider });
      return { sessionId: id, ...store.index(id, args.text, { label: args.label || "mcp-index", maintain: false }) };
    }
    if (name === "ctx_search") return needStore().search(args.query, args.sessionId || null, args.limit || 10);
    if (name === "ctx_stats") return { storage: needStore().stats(), compression: store.compressionStats({ provider: args.provider || null, sessionId: args.sessionId || null }) };
    const method = { batch_search: "batchSearch", quick_outline: "quickOutline", read_slices: "readSlices", apply_edits: "applyEdits", run_checks: "runChecks" }[name];
    if (!method) throw new Error(`지원하지 않는 MCP tool: ${name}`);
    const request = args;
    if (request.cwd && resolve(request.cwd) !== resolve(cwd)) throw new Error("MCP tool의 cwd는 연결된 workspace와 달라질 수 없습니다.");
    const factory = coreFactory || (await import("./acceleration-core.mjs")).createAccelerationCore;
    const activeCore = factory({ cwd, signal });
    const startedAt = Date.now();
    let result; let status = "failed";
    try { result = await activeCore[method]({ ...request, cwd }); status = result?.status || "completed"; return result; }
    finally {
      if (onMetric) onMetric({ provider, tool: name, inBytes: Buffer.byteLength(JSON.stringify(request), "utf8"), outBytes: Buffer.byteLength(JSON.stringify(result || {}), "utf8"), durationMs: Date.now() - startedAt, status });
    }
  };
  return {
    async handle(message, { signal } = {}) {
      if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") throw new Error("잘못된 JSON-RPC 요청입니다.");
      if (message.method === "initialize") return { jsonrpc: "2.0", id: message.id, result: { protocolVersion: message.params?.protocolVersion || "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "brain-muscle-acceleration", version: VERSION } } };
      if (message.method === "ping") return { jsonrpc: "2.0", id: message.id, result: {} };
      if (message.method === "tools/list") return { jsonrpc: "2.0", id: message.id, result: { tools } };
      if (message.method === "tools/call") {
        try { return { jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: JSON.stringify(await call(message.params?.name, message.params?.arguments || {}, { progressToken: message.params?._meta?.progressToken, signal })) }], isError: false } }; }
        catch (error) { return { jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: error.message }], isError: true } }; }
      }
      if (message.id === undefined) return null;
      return { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: `지원하지 않는 method: ${message.method}` } };
    },
  };
}

async function serve() {
  const pinned = process.env.BM_ACCELERATION_CWD || process.env.BM_PROJECT_DIR;
  let workspace = pinned || process.cwd();
  let host = null; let useRoots = false; let session = null;
  let rootsReady = null; let rootsArrived = null; let rootsRequestId = null; let rootsSequence = 0;
  const running = new Map();
  const pending = new Set();
  const track = (task) => { pending.add(task); task.finally(() => pending.delete(task)); };
  const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
  // store는 작업 폴더가 정해진 뒤 첫 도구 호출에서 연다. 그 전에 열면 plugin 폴더에 .bm이 생긴다.
  const openWorkspace = async (root, client) => {
    const { ContextStore } = await import("./context-store.mjs");
    const provider = process.env.BM_PROVIDER || client || "unknown";
    const store = new ContextStore(root);
    let id;
    try { id = process.env.BM_SESSION_ID ? store.ensureSession({ id: process.env.BM_SESSION_ID, provider }) : store.createSession({ provider }); }
    catch (error) { store.close(); throw error; }
    const calls = new Set();
    return { calls, server: createMcpServer({ cwd: root, provider, sessionId: id, store, host: client, notify: send, onMetric: (event) => store.recordAcceleration(event) }), close: async () => { await Promise.allSettled(calls); try { store.endSession(id); } finally { store.close(); } } };
  };
  const open = () => {
    if (!session) {
      const opening = openWorkspace(workspace, host).catch((error) => { if (session === opening) session = null; throw error; });
      session = opening;
    }
    return session;
  };
  const closeSession = async () => { const current = session; session = null; if (current) await (await current).close(); };
  const askRoots = () => {
    // 응답이 오기 전의 도구 호출은 잠시 기다린다. 응답하지 않는 client 때문에 멈추지는 않는다.
    rootsReady ||= new Promise((done) => {
      const timer = setTimeout(() => rootsArrived(), 2000);
      rootsArrived = () => { clearTimeout(timer); rootsReady = null; rootsArrived = null; done(); };
    });
    rootsRequestId = `bm-roots-${++rootsSequence}`;
    send({ jsonrpc: "2.0", id: rootsRequestId, method: "roots/list" });
  };
  const callTool = async (message) => {
    const controller = new AbortController();
    if (message.id !== undefined) running.set(message.id, controller);
    try {
      await rootsReady;
      if (controller.signal.aborted) return;
      let opening = open();
      let current = await opening;
      while (opening !== session && !controller.signal.aborted) {
        await rootsReady;
        if (controller.signal.aborted) return;
        opening = open();
        current = await opening;
      }
      if (controller.signal.aborted) return;
      const response = current.server.handle(message, { signal: controller.signal });
      current.calls.add(response);
      const value = await response.finally(() => current.calls.delete(response));
      if (!controller.signal.aborted && message.id !== undefined) send(value);
    } catch (error) {
      if (!controller.signal.aborted) send({ jsonrpc: "2.0", id: message.id ?? null, error: { code: -32603, message: error.message } });
    } finally { running.delete(message.id); }
  };
  const handshake = createMcpServer({ cwd: workspace });
  // host가 먼저 끝나도 정리(stdout 오류로 인한 crash 방지)를 마친다.
  process.stdout.on("error", () => {});
  for await (const line of createInterface({ input: process.stdin })) {
    const text = line.replace(/^\uFEFF/, "");
    if (!text.trim()) continue;
    let message;
    try { message = JSON.parse(text); } catch (error) { send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: error.message } }); continue; }
    try {
      if (typeof message?.id === "string" && message.id.startsWith("bm-roots-") && !message.method) {
        if (message.id !== rootsRequestId) continue;
        rootsRequestId = null;
        // agy처럼 서버를 plugin 폴더에서 띄우는 host는 roots로만 작업 폴더를 알 수 있다.
        try {
          const uri = message.result?.roots?.[0]?.uri;
          if (typeof uri === "string" && uri.startsWith("file:")) {
            const next = fileURLToPath(uri);
            if (resolve(next) !== resolve(workspace)) { workspace = next; track(closeSession().catch(() => {})); }
          }
        } finally {
          rootsArrived?.();
        }
        continue;
      }
      if (message?.method === "initialize") { host = hostOf(message.params?.clientInfo?.name); useRoots = !pinned && Boolean(message.params?.capabilities?.roots); }
      if (message?.method === "notifications/cancelled") { running.get(message.params?.requestId)?.abort(); continue; }
      if (useRoots && ["notifications/initialized", "notifications/roots/list_changed"].includes(message?.method)) { askRoots(); continue; }
      // 긴 도구 호출 중에도 ping·취소·다른 호출을 받을 수 있게 기다리지 않는다.
      if (message?.method === "tools/call") { track(callTool(message)); continue; }
      const response = await handshake.handle(message);
      if (response) send(response);
    } catch (error) { send({ jsonrpc: "2.0", id: message?.id ?? null, error: { code: -32600, message: error.message } }); }
  }
  // host가 연결을 끊으면 실행 중인 하위 프로세스를 멈추고 저장소를 닫는다.
  for (const controller of running.values()) controller.abort();
  rootsArrived?.();
  await Promise.allSettled(pending);
  await closeSession();
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) await serve();
