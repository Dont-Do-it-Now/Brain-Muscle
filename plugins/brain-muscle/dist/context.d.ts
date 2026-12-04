export interface OptimizeResult {
    text: string;
    originalTokens: number;
    submittedTokens: number;
    measurement: "estimated";
    skipped: boolean;
    reason: string | null;
}
export declare function estimateTokens(text: string): number;
export declare function foldRepeatLines(text: string, threshold?: number): string;
export declare function hasCodeBlock(text: string): boolean;
export declare function optimize(text: string, opts?: {
    minSavingRatio?: number;
}): OptimizeResult;
export interface Requirement {
    id: string;
    type: "goal" | "must" | "must-not" | "numeric" | "reference" | "decision" | "open" | "verify";
    content: string;
}
export declare function serializeLedger(reqs: Requirement[]): string;
export declare function buildSubagentContext(goal: string, reqs: Requirement[], refs: string[]): string;
