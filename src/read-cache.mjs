import { createHash } from "node:crypto";
import { readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { replaceFile } from "./atomic.mjs";
import { ensureDataDir, projectDir } from "./config.mjs";

// 세션 ID를 그대로 경로에 쓰면 '..'로 다른 상태 파일을 지울 수 있어 해시로만 만든다.
const hash = (value) => createHash("sha256").update(value).digest("hex");
const sessionDir = (root, sessionId) => join(projectDir(root), "state", "reads", hash(String(sessionId)));

// 같은 구간을 변경 없이 다시 읽으면 true(차단). 차단 직후의 같은 요청은 통과시킨다.
export function checkRepeatRead(root, { sessionId, agentId, file, offset, limit, stat }) {
  const dir = sessionDir(root, sessionId);
  const path = join(dir, `${hash(JSON.stringify([agentId || "", resolve(file), offset ?? null, limit ?? null]))}.json`);
  let last = null;
  try { last = JSON.parse(readFileSync(path, "utf8")); } catch {}
  const denied = last?.mtimeMs === stat.mtimeMs && last?.size === stat.size && !last.denied;
  ensureDataDir(root, "state", "reads", hash(String(sessionId)));
  replaceFile(path, JSON.stringify({ mtimeMs: stat.mtimeMs, size: stat.size, denied }), 0o600);
  return denied;
}

export function clearReads(root, sessionId) {
  rmSync(sessionDir(root, sessionId), { recursive: true, force: true });
  // 강제 종료된 세션이 남긴 기록은 7일이 지나면 지운다.
  const base = join(projectDir(root), "state", "reads");
  let names = []; try { names = readdirSync(base); } catch {}
  for (const name of names) try { if (Date.now() - statSync(join(base, name)).mtimeMs > 7 * 86400000) rmSync(join(base, name), { recursive: true, force: true }); } catch {}
}
