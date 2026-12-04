export interface LockHandle {
    key: string;
    token: string;
    release(): void;
}
export declare function tryAcquire(key: string): LockHandle | null;
export declare function acquireWithRetry(key: string, maxWaitMs?: number, intervalMs?: number): Promise<LockHandle | null>;
