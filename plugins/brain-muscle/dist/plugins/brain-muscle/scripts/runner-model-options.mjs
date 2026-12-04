// 공식 CLI 라우팅 옵션은 명시적 opt-in일 때만 전달한다.
// 실제 적용 모델/effort는 CLI 메타데이터를 확인하기 전까지 알 수 없다.
const SAFE_MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// P0 실측 전의 로컬 요청 후보다. 공식 지원 목록이나 실제 적용 증거로 사용하지 않는다.
// lastCheckedAt=null/actual=false인 후보는 CLI metadata가 확인되기 전까지 요청값으로만 취급한다.
const CLAUDE_REQUEST_CANDIDATES = new Map([
  ["claude-haiku-5-5", { source: "local-request-allowlist", lastCheckedAt: null, actual: false }],
  ["claude-sonnet-4-6", { source: "local-request-allowlist", lastCheckedAt: null, actual: false }],
  ["claude-opus-5-5", { source: "local-request-allowlist", lastCheckedAt: null, actual: false }],
]);
const CLAUDE_EFFORTS = new Set(["low", "medium", "high"]);
// OpenAI 공식 gpt-5.3-codex 문서에서 확인된 값만 허용한다. CLI 전체 모델군에 대한 P0 실측은 아직 없다.
const CODEX_EFFORTS = new Set(["low", "medium", "high", "xhigh"]);
const MODE_TIERS = {
  1: new Set(["local", "haiku"]),
  2: new Set(["haiku", "sonnet"]),
  3: new Set(["haiku", "sonnet", "opus"]),
  4: new Set(["sonnet", "opus"]),
  5: new Set(["sonnet", "opus"]),
};

function tierFor(provider, model) {
  if (provider === "claude") {
    if (model.includes("haiku")) return "haiku";
    if (model.includes("sonnet")) return "sonnet";
    if (model.includes("opus")) return "opus";
    return null;
  }
  return process.env.BM_CODEX_MODEL_TIER ?? null;
}

export function runnerModelOptions(provider) {
  if (process.env.BM_ROUTING_APPLY !== "1") {
    return { args: [], requestedModel: null, requestedEffort: null, actualModel: null, actualEffort: null, routing: "disabled" };
  }
  // Codex session_id와 명시 정책 상태를 안전하게 연결하는 provenance가 아직 없다.
  // 외부 BM_* 환경변수만으로 자동 runner의 정책 경계를 우회하지 않도록 항상 fail-closed다.
  if (provider === "codex") {
    return { args: [], requestedModel: null, requestedEffort: null, actualModel: null, actualEffort: null, routing: "degraded", reason: "Codex session policy provenance 미연결로 라우팅하지 않음" };
  }
  const model = (process.env[provider === "claude" ? "BM_CLAUDE_MODEL" : "BM_CODEX_MODEL"] ?? "").trim();
  const effort = (process.env[provider === "claude" ? "BM_CLAUDE_EFFORT" : "BM_CODEX_EFFORT"] ?? "").trim().toLowerCase();
  const mode = Number(process.env.BM_ROUTING_MODE);
  const tier = tierFor(provider, model);
  const candidate = provider === "claude" ? CLAUDE_REQUEST_CANDIDATES.get(model) : null;
  const knownModel = provider === "claude"
    ? candidate?.source === "local-request-allowlist"
    : process.env.BM_CODEX_MODEL_CONFIRMED === "1";
  if (!model || !SAFE_MODEL.test(model) || !knownModel || !MODE_TIERS[mode] || !tier || !MODE_TIERS[mode].has(tier)) {
    return { args: [], requestedModel: null, requestedEffort: null, actualModel: null, actualEffort: null, routing: "degraded", reason: "모델·mode·tier 정책을 확인할 수 없어 라우팅하지 않음" };
  }
  const allowed = provider === "claude" ? CLAUDE_EFFORTS : CODEX_EFFORTS;
  if (effort && !allowed.has(effort)) {
    return { args: [], requestedModel: model, requestedEffort: null, actualModel: null, actualEffort: null, routing: "degraded", reason: "지원 목록 밖 effort라 라우팅하지 않음" };
  }
  const args = provider === "claude"
    ? ["--model", model, ...(effort ? ["--effort", effort] : [])]
    : ["exec", "--model", model, ...(effort ? ["-c", `model_reasoning_effort=${effort}`] : []), "-"];
  return { args, requestedModel: model, requestedEffort: effort || null, actualModel: null, actualEffort: null, routing: "requested" };
}
