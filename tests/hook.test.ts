import { describe, it, expect, beforeEach, afterEach } from "@jest/globals";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { newState, writeState } from "../src/state.js";
import { listStates } from "../src/state.js";
import { buildHookOutput } from "../src/hook.js";

const tmpDir = path.join(os.tmpdir(), "bm-hook-test-" + process.pid);
beforeEach(() => {
  process.env.LOCALAPPDATA = tmpDir;
  process.env.XDG_STATE_HOME = tmpDir;
  process.env.XDG_RUNTIME_DIR = "";
  fs.mkdirSync(tmpDir, { recursive: true });
});
afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("buildHookOutput — 이벤트별 출력 형식", () => {
  const ctx = "[brain-muscle] mode=3(balanced) status=idle";

  it("PreToolUse는 JSON hookSpecificOutput.additionalContext 반환", () => {
    const out = buildHookOutput("PreToolUse", ctx);
    const parsed = JSON.parse(out.trim());
    expect(parsed).toEqual({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: ctx } });
  });

  it("UserPromptSubmit는 평문 반환", () => {
    expect(buildHookOutput("UserPromptSubmit", ctx)).toBe(ctx + "\n");
  });

  it("SessionStart는 평문 반환", () => {
    expect(buildHookOutput("SessionStart", ctx)).toBe(ctx + "\n");
  });
});

describe("hook 상태 조회", () => {
  it("살아 있는 세션이 없으면 빈 목록", () => {
    expect(listStates()).toHaveLength(0);
  });

  it("활성 세션 있으면 목록에 포함", () => {
    const s = newState({ mode: 2, status: "running" });
    writeState(s);
    const states = listStates();
    expect(states).toHaveLength(1);
    expect(states[0].mode).toBe(2);
  });

  it("stale 세션은 목록에서 제외", () => {
    const s = { ...newState(), expires_at: new Date(0).toISOString() };
    writeState(s);
    expect(listStates()).toHaveLength(0);
  });

  it("여러 세션 혼합 — 살아 있는 것만", () => {
    const alive = newState({ status: "running" });
    const stale = { ...newState(), expires_at: new Date(0).toISOString() };
    writeState(alive);
    writeState(stale);
    expect(listStates()).toHaveLength(1);
  });
});
