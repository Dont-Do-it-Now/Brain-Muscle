import type { ModelTier } from "./registry.js";
export type Mode = 1 | 2 | 3 | 4 | 5;
export interface ModelPolicy {
    mode: Mode;
    label: string;
    allowedTiers: ModelTier[];
    claudeEffort: "low" | "medium" | "high";
    description: string;
}
export declare const POLICIES: Record<Mode, ModelPolicy>;
export declare function getPolicy(mode: Mode): ModelPolicy;
export declare function isModelAllowed(mode: Mode, modelId: string): boolean;
export declare function parseMode(raw: string): Mode | null;
export declare function simpleModeToPolicy(simple: "low" | "balanced" | "high"): Mode;
