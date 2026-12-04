export type ModelLifecycle = "active" | "preview" | "deprecated" | "retired" | "hidden" | "unknown";
export type ModelMetadataConfidence = "official-lifecycle-only" | "host-catalog" | "unknown";
export type ModelSourceKind = "host-catalog" | "local-cache" | "deprecation-lifecycle" | "provider-catalog" | "unknown";
export interface ModelInfo {
    provider: "anthropic" | "openai" | "gemini";
    modelId: string;
    displayName: string;
    lifecycle: ModelLifecycle;
    deprecatedAt: string | null;
    retirementAt: string | null;
    reasoningEfforts: string[];
    defaultReasoningEffort: string | null;
    source: string;
    sourceKind: ModelSourceKind;
    sourceTimestamp: string | null;
    observedAt: string;
    lastCheckedAt: string;
    confidence: ModelMetadataConfidence;
}
export declare function fetchAnthropicModels(): Promise<ModelInfo[] | null>;
export declare function readCodexModels(): ModelInfo[] | null;
export declare function fetchAntigravityModels(): Promise<ModelInfo[] | null>;
export declare function fetchAvailableModels(): Promise<ModelInfo[] | null>;
export declare function getActiveModels(models: ModelInfo[]): ModelInfo[];
/** @deprecated use ModelInfo */
export type ModelStatus = ModelInfo;
/** @deprecated use readCodexModels */
export declare const readCodexCache: typeof readCodexModels;
