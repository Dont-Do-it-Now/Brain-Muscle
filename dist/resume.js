// 사용량 소진 및 살아 있는 세션 자동 재개 (06_QUOTA_RESUME.md)
// P0 판정: 세션 재개 unsupported → 타이머 계산 + 알림만 제공
// 타이머 계산: reset_at + 60초 기본
export function computeRetryAt(event, now) {
    if (event.type === "unknown")
        return null; // unknown → 자동 제출 금지
    if (event.retryAfter != null) {
        return new Date(now.getTime() + event.retryAfter * 1000 + 60_000);
    }
    if (event.resetAt != null) {
        return new Date(event.resetAt.getTime() + 60_000);
    }
    return null;
}
export function initialResumeState(taskId = null) {
    return {
        status: "IDLE",
        enabled: false,
        scope: "task",
        generation: 0,
        retryAt: null,
        owner: "brain-muscle",
        quotaEvent: null,
        taskId,
    };
}
// 상태 전이 함수 (순수 — 사이드 이펙트 없음)
export function transition(state, action) {
    switch (action.type) {
        case "START":
            if (state.status === "IDLE")
                return { ...state, status: "RUNNING" };
            return state;
        case "QUOTA_HIT": {
            const retryAt = state.enabled ? computeRetryAt(action.event, action.now) : null;
            return {
                ...state,
                status: state.enabled && retryAt != null ? "WAITING" : "QUOTA_BLOCKED",
                quotaEvent: action.event,
                retryAt,
                generation: state.generation + 1,
            };
        }
        case "RESUME_ON": {
            if (state.status === "QUOTA_BLOCKED" && state.quotaEvent && state.retryAt) {
                return { ...state, enabled: true, status: "WAITING" };
            }
            return { ...state, enabled: true };
        }
        case "RESUME_OFF":
            // OFF: WAITING/READY 취소; 이미 제출된 호출은 자동 취소 불가
            return {
                ...state,
                enabled: false,
                retryAt: null,
                generation: state.generation + 1, // 이전 타이머 무효화
                status: state.status === "WAITING" || state.status === "READY" ? "QUOTA_BLOCKED" : state.status,
            };
        case "TIMER_FIRED": {
            // generation 불일치 → 무효화된 타이머
            if (action.generation !== state.generation)
                return state;
            if (state.status !== "WAITING")
                return state;
            if (!state.enabled)
                return state;
            // 재검사: retryAt 아직 안 됐으면 대기 유지
            if (state.retryAt && action.now < state.retryAt)
                return state;
            return { ...state, status: "READY" };
        }
        case "SUBMIT":
            if (state.status === "READY")
                return { ...state, status: "SUBMITTING" };
            return state;
        case "COMPLETE":
            return { ...state, status: "COMPLETED", enabled: false, retryAt: null };
        case "NEW_TASK":
        case "SESSION_END":
            // 완료/새 작업/세션 종료 시 예약 취소 및 OFF
            return {
                ...state,
                enabled: false,
                retryAt: null,
                generation: state.generation + 1,
                status: "IDLE",
                quotaEvent: null,
            };
        default:
            return state;
    }
}
