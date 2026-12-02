import { describe, it, expect } from "@jest/globals";
import { initialResumeState, transition, computeRetryAt } from "../src/resume.js";
import type { QuotaEvent } from "../src/resume.js";

const BASE = new Date("2026-12-02T08:00:00Z");

function quotaEvent(opts: Partial<QuotaEvent> = {}): QuotaEvent {
  return { type: "token_5h", resetAt: new Date("2026-12-02T09:00:00Z"), retryAfter: null, ...opts };
}

describe("initialResumeState", () => {
  it("기본값", () => {
    const s = initialResumeState("task-1");
    expect(s.status).toBe("IDLE");
    expect(s.enabled).toBe(false);
    expect(s.generation).toBe(0);
  });
});

describe("computeRetryAt", () => {
  it("retryAfter 우선: retryAfter + 60초", () => {
    const e = quotaEvent({ retryAfter: 300 });
    const r = computeRetryAt(e, BASE);
    expect(r?.getTime()).toBe(BASE.getTime() + 360_000);
  });

  it("resetAt: resetAt + 60초", () => {
    const reset = new Date("2026-12-02T09:00:00Z");
    const e = quotaEvent({ retryAfter: null, resetAt: reset });
    const r = computeRetryAt(e, BASE);
    expect(r?.getTime()).toBe(reset.getTime() + 60_000);
  });

  it("unknown quota → null (자동 제출 금지)", () => {
    const e = quotaEvent({ type: "unknown", resetAt: null, retryAfter: null });
    expect(computeRetryAt(e, BASE)).toBeNull();
  });
});

describe("transition", () => {
  it("IDLE → RUNNING on START", () => {
    const s = transition(initialResumeState(), { type: "START" });
    expect(s.status).toBe("RUNNING");
  });

  it("QUOTA_HIT with resume OFF → QUOTA_BLOCKED", () => {
    let s = transition(initialResumeState(), { type: "START" });
    s = transition(s, { type: "QUOTA_HIT", event: quotaEvent(), now: BASE });
    expect(s.status).toBe("QUOTA_BLOCKED");
  });

  it("QUOTA_HIT with resume ON → WAITING", () => {
    let s = { ...initialResumeState(), enabled: true };
    s = transition(s, { type: "START" });
    s = transition(s, { type: "QUOTA_HIT", event: quotaEvent(), now: BASE });
    expect(s.status).toBe("WAITING");
    expect(s.retryAt).not.toBeNull();
  });

  it("TIMER_FIRED 올바른 generation → READY", () => {
    let s = { ...initialResumeState(), enabled: true };
    s = transition(s, { type: "START" });
    s = transition(s, { type: "QUOTA_HIT", event: quotaEvent({ retryAfter: 0 }), now: BASE });
    const afterRetry = new Date(BASE.getTime() + 61_000);
    s = transition(s, { type: "TIMER_FIRED", generation: s.generation, now: afterRetry });
    expect(s.status).toBe("READY");
  });

  it("TIMER_FIRED 오래된 generation → 무시", () => {
    let s = { ...initialResumeState(), enabled: true };
    s = transition(s, { type: "START" });
    s = transition(s, { type: "QUOTA_HIT", event: quotaEvent({ retryAfter: 0 }), now: BASE });
    const gen = s.generation - 1; // 이전 세대
    const afterRetry = new Date(BASE.getTime() + 61_000);
    s = transition(s, { type: "TIMER_FIRED", generation: gen, now: afterRetry });
    expect(s.status).toBe("WAITING"); // 무시됨
  });

  it("RESUME_OFF → QUOTA_BLOCKED + 타이머 취소", () => {
    let s = { ...initialResumeState(), enabled: true };
    s = transition(s, { type: "START" });
    s = transition(s, { type: "QUOTA_HIT", event: quotaEvent(), now: BASE });
    expect(s.status).toBe("WAITING");
    s = transition(s, { type: "RESUME_OFF" });
    expect(s.status).toBe("QUOTA_BLOCKED");
    expect(s.retryAt).toBeNull();
  });

  it("READY → SUBMITTING on SUBMIT", () => {
    let s = { ...initialResumeState(), enabled: true };
    s = transition(s, { type: "START" });
    s = transition(s, { type: "QUOTA_HIT", event: quotaEvent({ retryAfter: 0 }), now: BASE });
    s = transition(s, { type: "TIMER_FIRED", generation: s.generation, now: new Date(BASE.getTime() + 61_000) });
    s = transition(s, { type: "SUBMIT" });
    expect(s.status).toBe("SUBMITTING");
  });

  it("NEW_TASK → IDLE + OFF", () => {
    let s = { ...initialResumeState(), enabled: true };
    s = transition(s, { type: "START" });
    s = transition(s, { type: "NEW_TASK" });
    expect(s.status).toBe("IDLE");
    expect(s.enabled).toBe(false);
  });
});
