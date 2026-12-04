// 모델 ID 감지 (플랫폼 중립: Claude Code / Codex / Antigravity 공통)
// 하드코딩 목록 없음 — BM_MODEL 환경변수 또는 null.
// 계열명으로 tier를 추정하는 것은 정책 분류일 뿐, 공식 지원/실제 적용 판정이 아니다.

export type ModelTier = "haiku" | "sonnet" | "opus" | "fable" | "local" | "unknown";
export type RegistryProvider = "anthropic" | "openai" | "gemini";
export type RegistrySourceKind = "host-catalog" | "local-cache" | "deprecation-lifecycle" | "provider-catalog" | "unknown";

export function tierFromId(id: string): ModelTier {
  if (!id) return "unknown";
  const lower = id.toLowerCase();
  if (lower.includes("haiku")) return "haiku";
  if (lower.includes("opus")) return "opus";
  if (lower.includes("fable")) return "fable";
  if (lower.includes("sonnet")) return "sonnet";
  if (lower.includes("local") || lower.includes("ollama") || lower.includes("lm-studio")) return "local";
  return "unknown";
}

export function detectModel(): string | null {
  return process.env.BM_MODEL ?? null;
}

export interface RegistryModelMetadata {
  provider: RegistryProvider;
  modelId: string;
  lifecycle?: string;
  source?: string | null;
  sourceKind: RegistrySourceKind;
  lastCheckedAt?: string | null;
  confidence?: "official-lifecycle-only" | "host-catalog" | "unknown";
  tier?: ModelTier;
  supportedEfforts?: string[];
  defaultEffort?: string | null;
  availability?: "available" | "unavailable" | "unknown";
  costUsageBasis?: "observed" | "catalog" | "unknown";
}

const REGISTRY_METADATA_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** 출처·freshness·신뢰도가 확인된 active metadata만 known으로 판정한다. */
export function isKnown(
  id: string,
  metadata: readonly RegistryModelMetadata[] = [],
  provider: RegistryProvider = "anthropic",
): boolean {
  if (!id) return false;
  return metadata.some((entry) => {
    if (entry.provider !== provider || entry.modelId !== id || entry.lifecycle !== "active" || !entry.source) return false;
    // lifecycle/deprecation pages, local caches, and guessed provider catalogs are not host support proof.
    if (entry.sourceKind !== "host-catalog" || entry.confidence !== "host-catalog") return false;
    if (!entry.lastCheckedAt) return false;
    const checkedAt = Date.parse(entry.lastCheckedAt);
    return Number.isFinite(checkedAt)
      && checkedAt <= Date.now()
      && Date.now() - checkedAt <= REGISTRY_METADATA_MAX_AGE_MS;
  });
}
