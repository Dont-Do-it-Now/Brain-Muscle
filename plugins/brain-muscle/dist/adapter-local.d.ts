import type { Adapter, AdapterCapabilities, TaskContract, TaskResult, ResolvedModel } from "./adapter.js";
import type { Mode } from "./policy.js";
export interface LocalEndpoint {
    baseUrl: string;
    modelId: string;
    allowRemote: boolean;
}
export declare class LocalAdapter implements Adapter {
    private endpoint;
    constructor(endpoint: LocalEndpoint);
    capabilities(): AdapterCapabilities;
    resolve(requested: string, mode: Mode): ResolvedModel | null;
    private validateEndpoint;
    execute(task: TaskContract, model: ResolvedModel, _effort: string | null): Promise<TaskResult>;
    cancel(_taskId: string): Promise<void>;
    observe(_taskId: string): AsyncIterable<string>;
    resumeActive(): Promise<string[]>;
}
export declare function probeOllama(baseUrl?: string): Promise<boolean>;
