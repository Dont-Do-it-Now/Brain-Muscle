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
    actualUsage?: {
        inputTokens: number;
        outputTokens: number;
    };
    originalTokens: number;
    submittedTokens: number;
    measurement: "estimated";
    skipped: boolean;
}
export declare function estimateTokens(text: string): number;
export declare function foldRepeatLines(text: string, threshold?: number): string;
export declare function hasCodeBlock(text: string): boolean;
export declare function optimize(text: string, opts?: {
    minSavingRatio?: number;
}): OptimizeResult;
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
export declare function assessSavings(baselineTokens: number, optimizedTokens: number, overheadTokens?: number): SavingsAssessment;
/** 논리 인터페이스. 호스트가 입력 교체를 지원하지 않으면 원문을 유지한다. */
export declare function optimizeInput(original: string, environment?: OptimizeEnvironment, policy?: OptimizePolicy, budget?: OptimizeBudget): OptimizeResult;
export interface Requirement {
    id: string;
    type: "goal" | "must" | "must-not" | "numeric" | "reference" | "decision" | "open" | "verify";
    content: string;
}
export declare function serializeLedger(reqs: Requirement[]): string;
export declare function buildSubagentContext(goal: string, reqs: Requirement[], refs: string[]): string;
