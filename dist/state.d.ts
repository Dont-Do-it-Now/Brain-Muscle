export type Status = "idle" | "running" | "waiting_for_quota" | "paused" | "completed" | "error";
export type ResumeScope = "task" | "session" | "global";
export type ContextMode = "auto" | "native-only" | "lightweight" | "disabled";
export interface BmSettings {
    contextMode: ContextMode;
    handoffEnabled: boolean;
    subagentAutoSelect: boolean;
    effortAutoReduce: boolean;
    explicitPromotion: boolean;
}
export interface BmState {
    schema_version: 1;
    plugin: "brain-muscle";
    provider: string;
    session_id: string;
    cwd_hash?: string;
    instance_id: string;
    task_id: string | null;
    sequence: number;
    updated_at: string;
    expires_at: string;
    mode: 1 | 2 | 3 | 4 | 5;
    mode_explicit?: boolean;
    status: Status;
    model: {
        requested: string | null;
        actual: string | null;
        effort: string | null;
    };
    context: {
        original_tokens: number | null;
        submitted_tokens: number | null;
        measurement: "actual" | "estimated" | "unknown";
        used_tokens?: number | null;
        window_tokens?: number | null;
        used_percentage?: number | null;
        source_session_id?: string | null;
        observed_at?: string | null;
    };
    resume: {
        enabled: boolean;
        scope: ResumeScope;
        retry_at: string | null;
        owner: "brain-muscle";
    };
    settings?: BmSettings;
}
export declare function writeState(state: BmState): void;
export declare function readState(instanceId: string): BmState | null;
export declare function deleteState(instanceId: string): void;
export declare function listStates(): BmState[];
export declare function newState(overrides?: Partial<BmState>): BmState;
export declare function touchState(state: BmState): BmState;
