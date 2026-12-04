export type ResumeStatus = "IDLE" | "RUNNING" | "QUOTA_BLOCKED" | "WAITING" | "READY" | "SUBMITTING" | "PAUSED" | "COMPLETED";
export type QuotaType = "token_5h" | "token_weekly" | "rpm" | "tpm" | "context" | "output" | "cost" | "auth" | "network" | "unknown";
export interface QuotaEvent {
    type: QuotaType;
    resetAt: Date | null;
    retryAfter: number | null;
}
export interface ResumeState {
    status: ResumeStatus;
    enabled: boolean;
    scope: "task" | "session" | "global";
    generation: number;
    retryAt: Date | null;
    owner: "brain-muscle";
    quotaEvent: QuotaEvent | null;
    taskId: string | null;
}
export declare function computeRetryAt(event: QuotaEvent, now: Date): Date | null;
export declare function initialResumeState(taskId?: string | null): ResumeState;
export declare function transition(state: ResumeState, action: {
    type: "START";
} | {
    type: "QUOTA_HIT";
    event: QuotaEvent;
    now: Date;
} | {
    type: "RESUME_ON";
} | {
    type: "RESUME_OFF";
} | {
    type: "TIMER_FIRED";
    generation: number;
    now: Date;
} | {
    type: "SUBMIT";
} | {
    type: "COMPLETE";
} | {
    type: "NEW_TASK";
} | {
    type: "SESSION_END";
}): ResumeState;
