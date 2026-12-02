// OS 배타 파일 잠금 (STATUS_PROTOCOL.md)
// Node.js 순수 구현: O_CREAT|O_EXCL atomic exclusive 생성
// ponytail: NFS/SMB에서는 취약. 로컬 파일시스템 단일 호스트 전용.
//           진짜 LockFileEx/flock이 필요하면 native addon 추가.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

const LOCK_TTL_MS = 30_000; // 제출 중 최대 잠금 유지

function lockDir(): string {
  if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA ?? os.homedir(), "agent-interop", "v1", "locks");
  }
  const xdgRuntime = process.env.XDG_RUNTIME_DIR;
  const xdgState = process.env.XDG_STATE_HOME ?? path.join(os.homedir(), ".local", "state");
  return path.join(xdgRuntime ?? xdgState, "agent-interop", "v1", "locks");
}

function lockPath(key: string): string {
  return path.join(lockDir(), `${key}.lock`);
}

export interface LockHandle {
  key: string;
  token: string;
  release(): void;
}

// stale 잠금 TTL 정리
function cleanStale(p: string): void {
  try {
    const stat = fs.statSync(p);
    if (Date.now() - stat.mtimeMs > LOCK_TTL_MS) {
      fs.unlinkSync(p);
    }
  } catch {
    // 없거나 이미 삭제됨 — 무시
  }
}

// 잠금 획득 시도. 실패 시 null 반환 (throw 없음)
export function tryAcquire(key: string): LockHandle | null {
  const dir = lockDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const p = lockPath(key);

  // stale 잠금 정리
  cleanStale(p);

  const token = crypto.randomBytes(8).toString("hex");
  try {
    // O_EXCL: 이미 존재하면 EEXIST → atomic exclusive
    const fd = fs.openSync(p, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, 0o600);
    fs.writeSync(fd, token);
    fs.closeSync(fd);
  } catch (e: unknown) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return null;
    throw e;
  }

  return {
    key,
    token,
    release() {
      try { fs.unlinkSync(p); } catch { /* 이미 삭제됨 */ }
    },
  };
}

// 잠금 획득 대기 (최대 maxWaitMs, intervalMs 간격)
export async function acquireWithRetry(
  key: string,
  maxWaitMs = 5_000,
  intervalMs = 100
): Promise<LockHandle | null> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    const h = tryAcquire(key);
    if (h) return h;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return null;
}
