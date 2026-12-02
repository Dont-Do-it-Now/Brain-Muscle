// 모델 ID 감지 (플랫폼 중립: Claude Code / Codex / Antigravity 공통)
// 하드코딩 목록 없음 — BM_MODEL 환경변수 또는 null

export type ModelTier = "haiku" | "sonnet" | "opus" | "fable" | "local" | "unknown";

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

export function isKnown(id: string): boolean {
  return tierFromId(id) !== "unknown";
}
