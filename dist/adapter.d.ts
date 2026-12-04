import type { Mode } from "./policy.js";
export interface AdapterCapabilities {
    nativeModelSpec: boolean;
    nativeEffortSpec: boolean;
    cancel: boolean;
    observe: boolean;
    resumeActive: boolean;
}
export interface TaskContract {
    id: string;
    goal: string;
    fileScope: string[];
    permissions: "read" | "read-write";
    requirements: string[];
    verifyCommand: string | null;
    budgetUsd: number | null;
    resultSchema: Record<string, unknown>;
}
export interface TaskResult {
    taskId: string;
    status: "completed" | "failed" | "cancelled" | "budget_exceeded";
    changedFiles: string[];
    testsPassed: boolean | null;
    failures: string[];
    rationale: string;
    incomplete: string[];
    actualModel: string | null;
    actualEffort: string | null;
}
export interface ResolvedModel {
    id: string;
    source: "registry" | "unknown";
    effortSupported: boolean;
}
export interface Adapter {
    capabilities(): AdapterCapabilities;
    resolve(requested: string, mode: Mode): ResolvedModel | null;
    execute(task: TaskContract, model: ResolvedModel, effort: string | null): Promise<TaskResult>;
    cancel(taskId: string): Promise<void>;
    observe(taskId: string): AsyncIterable<string>;
    resumeActive(): Promise<string[]>;
}
