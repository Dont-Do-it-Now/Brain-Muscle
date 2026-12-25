export const ACCELERATION_TOOLS = Object.freeze([
  "ctx_execute",
  "ctx_index",
  "ctx_search",
  "ctx_stats",
  "batch_search",
  "quick_outline",
  "read_slices",
  "apply_edits",
  "run_checks",
]);

export function hostOf(clientName = "") {
  if (/claude/i.test(clientName)) return "claude";
  if (/codex/i.test(clientName)) return "codex";
  if (/antigravity|agy/i.test(clientName)) return "agy";
  return null;
}

const TOOL_LIMITS = Object.freeze({
  batch_search: { min: 1, max: 20, field: "queries" },
  quick_outline: { min: 1, max: 40, field: "paths" },
  read_slices: { min: 1, max: 30, field: "slices" },
  apply_edits: { min: 1, max: 50, field: "edits" },
  run_checks: { min: 1, max: 12, field: "commands" },
});

const CAPABILITY_STATUSES = new Set(["native", "adapter", "unsupported", "unknown"]);

export function capabilityStatus(value) {
  if (!CAPABILITY_STATUSES.has(value)) throw new Error(`알 수 없는 acceleration capability 상태: ${value}`);
  return value;
}

function listValue(request, field) {
  const value = request?.[field];
  if (!Array.isArray(value)) throw new Error(`${field}는 배열이어야 합니다.`);
  return value;
}

export function normalizeAccelerationRequest(tool, request = {}) {
  const limits = TOOL_LIMITS[tool];
  if (!limits) throw new Error(`지원하지 않는 acceleration tool: ${tool}`);
  const items = listValue(request, limits.field);
  if (items.length < limits.min || items.length > limits.max) throw new Error(`${tool}.${limits.field}는 ${limits.min}개부터 ${limits.max}개까지 허용됩니다.`);
  const allowStrings = tool === "quick_outline";
  if (items.some((item) => item === null || (allowStrings ? typeof item !== "string" : typeof item !== "object" || Array.isArray(item)))) throw new Error(`${tool}.${limits.field}의 항목 형식이 올바르지 않습니다.`);
  if (tool === "batch_search" && items.some((item) => typeof item.pattern !== "string" || !["text", "regex", "glob", "fuzzy", "git"].includes(item.type || "text"))) throw new Error("batch_search query의 type과 pattern이 올바르지 않습니다.");
  if (tool === "read_slices" && items.some((item) => typeof item.path !== "string" || (item.startLine !== undefined && !Number.isInteger(item.startLine)) || (item.endLine !== undefined && !Number.isInteger(item.endLine)))) throw new Error("read_slices slice의 path와 line 범위가 올바르지 않습니다.");
  if (tool === "apply_edits" && items.some((item) => typeof item.path !== "string" || !Array.isArray(item.hunks) || item.hunks.some((hunk) => typeof hunk.target !== "string" || (hunk.replacement !== undefined && typeof hunk.replacement !== "string")))) throw new Error("apply_edits edit의 path와 hunks가 올바르지 않습니다.");
  if (tool === "batch_search" && items.some((item) => !item.pattern)) throw new Error("batch_search query의 pattern이 비어 있습니다.");
  if (tool === "run_checks" && items.some((item) => typeof item.command !== "string" || (item.args !== undefined && (!Array.isArray(item.args) || item.args.some((arg) => typeof arg !== "string"))))) throw new Error("run_checks command와 args가 올바르지 않습니다.");
  return {
    ...request,
    cwd: typeof request.cwd === "string" && request.cwd.trim() ? request.cwd : process.cwd(),
    [limits.field]: items,
    maxChars: Number.isInteger(request.maxChars) ? Math.min(Math.max(request.maxChars, 500), 8800) : 8800,
  };
}

export function providerAccelerationCapability(provider, evidence = {}) {
  const known = provider === "agy" || provider === "claude" || provider === "codex";
  return {
    provider,
    version: typeof evidence.version === "string" ? evidence.version : null,
    mcp: evidence.mcp === true ? "observed" : evidence.mcp === false ? "unsupported" : "unknown",
    hooks: evidence.hooks === true ? "observed" : evidence.hooks === false ? "unsupported" : "unknown",
    toolInjection: evidence.toolInjection === true ? "observed" : evidence.toolInjection === false ? "unsupported" : "unknown",
    resultReplacement: evidence.resultReplacement === true ? "observed" : evidence.resultReplacement === false ? "unsupported" : "unknown",
    status: capabilityStatus(evidence.status || (known ? "unknown" : "unsupported")),
    evidence: Array.isArray(evidence.evidence) ? [...evidence.evidence] : [],
  };
}
