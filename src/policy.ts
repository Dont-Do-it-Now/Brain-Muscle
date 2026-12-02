// 모델 라우팅 정책 (03_ROUTING_POLICY.md)
import { tierFromId } from "./registry.js";
import type { ModelTier } from "./registry.js";

export type Mode = 1 | 2 | 3 | 4 | 5;

export interface ModelPolicy {
  mode: Mode;
  label: string;
  allowedTiers: ModelTier[]; // tier 기반 — 모델 ID 하드코딩 없음
  claudeEffort: "low" | "medium" | "high";
  description: string;
}

// 테스트/참조용 — policy 로직에서는 사용 안 함
export const KNOWN_MODELS = {
  haiku: "claude-haiku-5-5",
  sonnet: "claude-sonnet-4-6",
  opus: "claude-opus-5-5",
  local: "local",
} as const;

export const POLICIES: Record<Mode, ModelPolicy> = {
  1: {
    mode: 1,
    label: "Ultra Low",
    allowedTiers: ["local", "haiku"],
    claudeEffort: "low",
    description: "로컬/Haiku만 허용, 비용 최소",
  },
  2: {
    mode: 2,
    label: "Low",
    allowedTiers: ["haiku", "sonnet"],
    claudeEffort: "low",
    description: "Haiku/Sonnet 허용, Opus 금지",
  },
  3: {
    mode: 3,
    label: "Balanced",
    allowedTiers: ["haiku", "sonnet", "opus"],
    claudeEffort: "medium",
    description: "Haiku/Sonnet/Opus 허용 (기본값)",
  },
  4: {
    mode: 4,
    label: "High",
    allowedTiers: ["sonnet", "opus"],
    claudeEffort: "high",
    description: "Sonnet/Opus 허용",
  },
  5: {
    mode: 5,
    label: "Ultra High",
    allowedTiers: ["sonnet", "opus"],
    claudeEffort: "high",
    description: "Sonnet/Opus 상위 중심, 독립 검증",
  },
};

export function getPolicy(mode: Mode): ModelPolicy {
  return POLICIES[mode];
}

export function isModelAllowed(mode: Mode, modelId: string): boolean {
  const tier = tierFromId(modelId);
  return getPolicy(mode).allowedTiers.includes(tier);
}

export function parseMode(raw: string): Mode | null {
  const n = parseInt(raw, 10);
  if (n >= 1 && n <= 5) return n as Mode;
  return null;
}

export function simpleModeToPolicy(simple: "low" | "balanced" | "high"): Mode {
  return simple === "low" ? 2 : simple === "high" ? 4 : 3;
}
