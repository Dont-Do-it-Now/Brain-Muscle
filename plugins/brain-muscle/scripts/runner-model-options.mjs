// 공식 CLI 라우팅 옵션은 명시적 opt-in일 때만 전달한다.
// 실제 적용 모델/effort는 CLI 메타데이터를 확인하기 전까지 알 수 없다.
const SAFE_MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MODE_TIERS = {
  1: new Set(["local", "haiku"]),
  2: new Set(["haiku", "sonnet"]),
  3: new Set(["haiku", "sonnet", "opus"]),
  4: new Set(["sonnet", "opus"]),
  5: new Set(["sonnet", "opus"]),
};

function hostCatalogEntry(provider, model) {
  const raw = (process.env.BM_MODEL_CATALOG ?? "").trim();
  if (!raw) return null;
  try {
    const catalog = JSON.parse(raw);
    if (!Array.isArray(catalog)) return null;
    const entry = catalog.find((item) => item && item.provider === provider && item.modelId === model);
    if (!entry || entry.lifecycle !== "active" || entry.availability !== "available") return null;
    if (!Array.isArray(entry.supportedEfforts) || !entry.supportedEfforts.every((value) => typeof value === "string")) return null;
    if (typeof entry.tier !== "string" || !SAFE_MODEL.test(entry.tier)) return null;
    return entry;
  } catch {
    return null;
  }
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
  if (process.env.BM_SUBAGENT_AUTO_SELECT !== "1") {
    return { args: [], requestedModel: null, requestedEffort: null, actualModel: null, actualEffort: null, routing: "degraded", reason: "하위 모델 자동 선택이 꺼져 있음" };
  }
  const model = (process.env[provider === "claude" ? "BM_CLAUDE_MODEL" : "BM_CODEX_MODEL"] ?? "").trim();
  const effort = (process.env[provider === "claude" ? "BM_CLAUDE_EFFORT" : "BM_CODEX_EFFORT"] ?? "").trim().toLowerCase();
  const mode = Number(process.env.BM_ROUTING_MODE);
  const catalogEntry = hostCatalogEntry(provider, model);
  const tier = catalogEntry?.tier ?? null;
  if (!model || !SAFE_MODEL.test(model) || !catalogEntry || !MODE_TIERS[mode] || !tier || !MODE_TIERS[mode].has(tier)) {
    return { args: [], requestedModel: null, requestedEffort: null, actualModel: null, actualEffort: null, routing: "degraded", reason: "모델·mode·tier 정책을 확인할 수 없어 라우팅하지 않음" };
  }
  if (effort && !catalogEntry.supportedEfforts.includes(effort)) {
    return { args: [], requestedModel: model, requestedEffort: null, actualModel: null, actualEffort: null, routing: "degraded", reason: "지원 목록 밖 effort라 라우팅하지 않음" };
  }
  const args = provider === "claude"
    ? ["--model", model, ...(effort ? ["--effort", effort] : [])]
    : ["exec", "--model", model, ...(effort ? ["-c", `model_reasoning_effort=${effort}`] : []), "-"];
  return { args, requestedModel: model, requestedEffort: effort || null, actualModel: null, actualEffort: null, routing: "requested" };
}
