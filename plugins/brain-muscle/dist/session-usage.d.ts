export type UsageMeasurement = "current" | "approximate" | "cumulative";
export interface SessionUsage {
    provider: "claude-code" | "codex";
    sessionId: string;
    source: string;
    measurement: UsageMeasurement;
    usedTokens: number | null;
    contextWindow: number | null;
    percentage: number | null;
    totalTokens: number | null;
    observedAt: string;
    excerpt?: string[];
}
/** Claude 호스트가 훅 입력에 직접 전달한 context_window 사용량. */
export declare function readClaudeHookUsage(input: Record<string, unknown>): SessionUsage | null;
export declare function readCodexUsage(cwd?: string, requestedFile?: string | undefined): SessionUsage | null;
export declare function readClaudeUsage(transcriptPath: string, expectedSessionId: string): SessionUsage | null;
/** Windows native reader 경계. 기본 비활성이고, reader가 없거나 검증에 실패하면 unknown이다. */
export declare function readClaudeNativeUsage(transcriptPath: string, expectedSessionId: string): SessionUsage | null;
