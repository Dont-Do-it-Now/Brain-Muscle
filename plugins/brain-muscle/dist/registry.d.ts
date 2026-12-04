export type ModelTier = "haiku" | "sonnet" | "opus" | "fable" | "local" | "unknown";
export type RegistryProvider = "anthropic" | "openai" | "gemini";
export type RegistrySourceKind = "host-catalog" | "local-cache" | "deprecation-lifecycle" | "provider-catalog" | "unknown";
export declare function tierFromId(id: string): ModelTier;
export declare function detectModel(): string | null;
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
/** 출처·freshness·신뢰도가 확인된 active metadata만 known으로 판정한다. */
export declare function isKnown(id: string, metadata?: readonly RegistryModelMetadata[], provider?: RegistryProvider): boolean;
