import { describe, it, expect, beforeEach, afterEach } from "@jest/globals";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { tryAcquire, acquireWithRetry } from "../src/lock.js";

const tmpDir = path.join(os.tmpdir(), "bm-lock-test-" + process.pid);
beforeEach(() => {
  process.env.LOCALAPPDATA = tmpDir;
  process.env.XDG_STATE_HOME = tmpDir;
  process.env.XDG_RUNTIME_DIR = "";
  fs.mkdirSync(tmpDir, { recursive: true });
});
afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("tryAcquire", () => {
  it("첫 획득 성공", () => {
    const h = tryAcquire("submit-t1");
    expect(h).not.toBeNull();
    h!.release();
  });

  it("동일 키 중복 획득 → null", () => {
    const h1 = tryAcquire("submit-t2");
    expect(h1).not.toBeNull();
    const h2 = tryAcquire("submit-t2");
    expect(h2).toBeNull(); // 잠금 중
    h1!.release();
  });

  it("release 후 재획득 가능", () => {
    const h1 = tryAcquire("submit-t3");
    h1!.release();
    const h2 = tryAcquire("submit-t3");
    expect(h2).not.toBeNull();
    h2!.release();
  });

  it("stale 잠금 TTL 초과 시 자동 정리", () => {
    // 잠금 파일을 직접 생성하되 mtime을 과거로 설정
    const dir = path.join(tmpDir, "agent-interop", "v1", "locks");
    fs.mkdirSync(dir, { recursive: true });
    const p = path.join(dir, "submit-t4.lock");
    fs.writeFileSync(p, "old-token");
    // mtime을 60초 전으로 조작
    const past = new Date(Date.now() - 60_000);
    fs.utimesSync(p, past, past);

    const h = tryAcquire("submit-t4");
    expect(h).not.toBeNull(); // stale 정리 후 획득
    h!.release();
  });
});

describe("acquireWithRetry", () => {
  it("대기 후 획득 성공", async () => {
    const h1 = tryAcquire("submit-t5");
    // 100ms 후 release
    setTimeout(() => h1!.release(), 100);
    const h2 = await acquireWithRetry("submit-t5", 1000, 50);
    expect(h2).not.toBeNull();
    h2!.release();
  }, 3000);

  it("시간 초과 → null", async () => {
    const h1 = tryAcquire("submit-t6");
    const h2 = await acquireWithRetry("submit-t6", 200, 50);
    expect(h2).toBeNull();
    h1!.release();
  }, 3000);
});
