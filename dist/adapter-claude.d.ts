import type { Adapter, AdapterCapabilities, TaskContract, TaskResult, ResolvedModel } from "./adapter.js";
import type { Mode } from "./policy.js";
import type { RegistryModelMetadata } from "./registry.js";
export declare class ClaudeCodeAdapter implements Adapter {
    private readonly metadata;
    constructor(metadata?: readonly RegistryModelMetadata[]);
    capabilities(): AdapterCapabilities;
    resolve(requested: string, mode: Mode): ResolvedModel | null;
    execute(_task: TaskContract, model: ResolvedModel, _effort: string | null): Promise<TaskResult>;
    cancel(_taskId: string): Promise<void>;
    observe(_taskId: string): AsyncIterable<string>;
    resumeActive(): Promise<string[]>;
}
export declare function pickModel(mode: Mode, preferTier: string, metadata?: readonly RegistryModelMetadata[]): string | null;
