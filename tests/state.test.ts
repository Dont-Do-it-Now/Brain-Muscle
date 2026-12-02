import { describe, it, expect, beforeEach, afterEach } from "@jest/globals";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { newState, writeState, readState, deleteState, touchState, listStates } from "../src/state.js";

// 임시 디렉토리로 interop dir 격리
const tmpDir = path.join(os.tmpdir(), "bm-test-" + process.pid);
beforeEach(() => {
  process.env.LOCALAPPDATA = tmpDir;
  process.env.XDG_STATE_HOME = tmpDir;
  process.env.XDG_RUNTIME_DIR = "";
  fs.mkdirSync(tmpDir, { recursive: true });
});
afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("newState", () => {
  it("기본값 생성", () => {
    const s = newState();
    expect(s.schema_version).toBe(1);
    expect(s.plugin).toBe("brain-muscle");
    expect(s.mode).toBe(3);
    expect(s.status).toBe("idle");
    expect(s.resume.enabled).toBe(false);
  });

  it("override 반영", () => {
    const s = newState({ mode: 2 });
    expect(s.mode).toBe(2);
  });
});

describe("writeState / readState", () => {
  it("쓰고 읽기 왕복", () => {
    const s = newState();
    writeState(s);
    const loaded = readState(s.instance_id);
    expect(loaded?.instance_id).toBe(s.instance_id);
    expect(loaded?.mode).toBe(3);
  });

  it("stale 파일은 null 반환", () => {
    const s = newState();
    // 만료 시간을 과거로 설정
    const stale = { ...s, expires_at: new Date(0).toISOString() };
    writeState(stale);
    expect(readState(s.instance_id)).toBeNull();
  });

  it("존재하지 않는 ID → null", () => {
    expect(readState("00000000-0000-0000-0000-000000000000")).toBeNull();
  });
});

describe("deleteState", () => {
  it("삭제 후 readState null", () => {
    const s = newState();
    writeState(s);
    deleteState(s.instance_id);
    expect(readState(s.instance_id)).toBeNull();
  });
});

describe("touchState", () => {
  it("sequence 증가, expires_at 갱신", () => {
    const s = newState();
    const t = touchState(s);
    expect(t.sequence).toBe(1);
    expect(new Date(t.expires_at) >= new Date(s.expires_at)).toBe(true);
  });
});

describe("listStates", () => {
  it("살아 있는 세션만 반환", () => {
    const a = newState();
    const b = newState();
    const stale = { ...newState(), expires_at: new Date(0).toISOString() };
    writeState(a);
    writeState(b);
    writeState(stale);
    const list = listStates();
    expect(list.length).toBe(2);
  });

  it("디렉토리 없으면 빈 배열", () => {
    expect(listStates()).toEqual([]);
  });
});
