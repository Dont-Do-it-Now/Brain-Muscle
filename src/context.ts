// 컨텍스트 최적화 (02_CONTEXT.md)
// P0 판정: hook 입력 교체 불가 → 최초 입력 압축 경로 없음
// 로컬/규칙 기반 우선. 클라우드 압축은 사용자 허용 시만.
import crypto from "node:crypto";

export type OptimizeAction = "passthrough" | "native" | "lightweight";

export interface OptimizeValidation {
  originalPreserved: boolean;
  protectedInput: boolean;
  duplicateSubmission: false;
  semanticEquivalence: "not-claimed" | "rule-checked";
}

export interface OptimizeResult {
  text: string;
  effectivePrompt: string;
  action: OptimizeAction;
  originalRef: string;
  reason: string | null;
  estimatedTokens: number;
  validation: OptimizeValidation;
  actualUsage?: { inputTokens: number; outputTokens: number };
  originalTokens: number;
  submittedTokens: number;
  measurement: "estimated";
  skipped: boolean;      // 압축 불필요 or 검증 실패(fail-open)
}

// 토큰 추정 (provider tokenizer 미사용 시 chars/4)
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

// 연속 중복 라인 접기 (로그 반복 감소)
// 코드/명령/오류 블록은 손실 압축 금지
export function foldRepeatLines(text: string, threshold = 3): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    let count = 1;
    while (i + count < lines.length && lines[i + count] === line) count++;
    if (count >= threshold && line.trim() !== "") {
      out.push(line);
      out.push(`... (${count - 1}회 반복 생략)`);
    } else {
      for (let j = 0; j < count; j++) out.push(line);
    }
    i += count;
  }
  return out.join("\n");
}

// 코드 블록 보호 여부 확인 — 코드/명령/오류는 손실 압축 금지
export function hasCodeBlock(text: string): boolean {
  return /```[\s\S]*?```/.test(text) || /^\s{4,}/m.test(text);
}

function originalRef(text: string): string {
  return `sha256:${crypto.createHash("sha256").update(text, "utf8").digest("hex")}`;
}

function makeOptimizeResult(
  original: string,
  effectivePrompt: string,
  action: OptimizeAction,
  reason: string | null,
  protectedInput: boolean,
): OptimizeResult {
  const originalTokens = estimateTokens(original);
  const submittedTokens = estimateTokens(effectivePrompt);
  return {
    text: effectivePrompt,
    effectivePrompt,
    action,
    originalRef: originalRef(original),
    reason,
    estimatedTokens: submittedTokens,
    validation: {
      originalPreserved: effectivePrompt === original || effectivePrompt.length <= original.length,
      protectedInput,
      duplicateSubmission: false,
      semanticEquivalence: action === "native" ? "rule-checked" : "not-claimed",
    },
    originalTokens,
    submittedTokens,
    measurement: "estimated",
    skipped: action === "passthrough",
  };
}

// 연속 공백 라인 압축 (2개 초과 → 2개)
function collapseBlankLines(text: string): string {
  return text.replace(/(\n\s*){3,}/g, "\n\n");
}

// 메인 optimizer
// fail-open: 검증 실패 시 원문 반환
export function optimize(text: string, opts: { minSavingRatio?: number } = {}): OptimizeResult {
  const { minSavingRatio = 0.1 } = opts;
  const originalTokens = estimateTokens(text);

  // 짧은 입력 bypass (< 200 토큰)
  if (originalTokens < 200) {
    return makeOptimizeResult(text, text, "passthrough", "입력 짧음", hasCodeBlock(text));
  }

  // 코드·명령·인덴트 블록은 의미 손실 없는 native 축약을 적용하지 않는다.
  if (hasCodeBlock(text)) {
    return makeOptimizeResult(text, text, "passthrough", "보호 블록 포함", true);
  }

  // 코드 블록 포함 시 로그 접기만 적용, 구조 압축 금지
  let compressed = collapseBlankLines(text);
  compressed = foldRepeatLines(compressed);

  const submittedTokens = estimateTokens(compressed);
  const savingRatio = (originalTokens - submittedTokens) / originalTokens;

  // 절감 미달 시 원문 반환
  if (savingRatio < minSavingRatio) {
    return makeOptimizeResult(text, text, "passthrough", "절감 미달", false);
  }

  // 검증: 압축 결과가 원문보다 길면 fail-open
  if (compressed.length > text.length) {
    return makeOptimizeResult(text, text, "passthrough", "fail-open: 압축 결과 더 큼", false);
  }

  return makeOptimizeResult(text, compressed, "native", null, false);
}

export interface OptimizeEnvironment {
  inputAlreadySubmitted?: boolean;
  canReplaceInput?: boolean;
}

export interface OptimizePolicy {
  contextMode?: "auto" | "native-only" | "lightweight" | "disabled";
}

export interface OptimizeBudget {
  minSavingRatio?: number;
  overheadTokens?: number;
}

export interface SavingsAssessment {
  shouldOptimize: boolean;
  baselineTokens: number;
  optimizedTokens: number;
  overheadTokens: number;
  netTokensSaved: number;
  measurement: "estimated";
  reason: string;
}

export function assessSavings(
  baselineTokens: number,
  optimizedTokens: number,
  overheadTokens = 0,
): SavingsAssessment {
  const netTokensSaved = baselineTokens - optimizedTokens - Math.max(0, overheadTokens);
  const shouldOptimize = netTokensSaved > 0;
  return {
    shouldOptimize,
    baselineTokens,
    optimizedTokens,
    overheadTokens: Math.max(0, overheadTokens),
    netTokensSaved,
    measurement: "estimated",
    reason: shouldOptimize ? "추정 절감이 overhead보다 큼" : "추정 절감이 없거나 overhead 이하",
  };
}

/** 논리 인터페이스. 호스트가 입력 교체를 지원하지 않으면 원문을 유지한다. */
export function optimizeInput(
  original: string,
  environment: OptimizeEnvironment = {},
  policy: OptimizePolicy = {},
  budget: OptimizeBudget = {},
): OptimizeResult {
  if (policy.contextMode === "disabled" || environment.inputAlreadySubmitted || environment.canReplaceInput === false) {
    return makeOptimizeResult(original, original, "passthrough", environment.inputAlreadySubmitted ? "이미 호스트에 전달됨" : "입력 교체 경로 없음", false);
  }
  const optimized = optimize(original, { minSavingRatio: budget.minSavingRatio });
  if (optimized.action === "native" && !assessSavings(
    optimized.originalTokens,
    optimized.submittedTokens,
    budget.overheadTokens,
  ).shouldOptimize) {
    return makeOptimizeResult(original, original, "passthrough", "추정 절감이 overhead 이하", false);
  }
  return optimized;
}

// 요구사항 ledger 직렬화 (task contract용)
export interface Requirement {
  id: string;
  type: "goal" | "must" | "must-not" | "numeric" | "reference" | "decision" | "open" | "verify";
  content: string;
}

export function serializeLedger(reqs: Requirement[]): string {
  return reqs.map((r) => `[${r.type.toUpperCase()}:${r.id}] ${r.content}`).join("\n");
}

// 하위 에이전트 context 준비: task contract + 필요 참조만
export function buildSubagentContext(goal: string, reqs: Requirement[], refs: string[]): string {
  const ledger = serializeLedger(reqs);
  const refSection = refs.length > 0 ? `\n\n## 참조\n${refs.join("\n")}` : "";
  return `## 목표\n${goal}\n\n## 요구사항\n${ledger}${refSection}`;
}
