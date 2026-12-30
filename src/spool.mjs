import { readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { replaceFile } from "./atomic.mjs";
import { ensureDataDir, projectDir } from "./config.mjs";

const CLAIM_STALE_MS = 5 * 60 * 1000;
const CORRUPT_MAX_AGE_MS = 60 * 1000;

// hook은 SQLite를 열지 않고 기록 하나를 원자적으로 파일 하나로 남긴다. 다음에 ContextStore를 여는 쪽이 옮긴다.
export function writeSpool(root, record) {
  const name = `${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2, 8)}.json`;
  replaceFile(join(ensureDataDir(root, "spool"), name), JSON.stringify(record), 0o600);
}
export function pendingSpool(root) {
  const dir = join(projectDir(root), "spool");
  let entries;
  try { entries = readdirSync(dir); } catch { return []; }
  const ready = [];
  for (const name of entries) {
    if (name.endsWith(".json")) { ready.push(name); continue; }
    // 선점 후 비정상 종료된 .claim 파일은 5분이 지나면 다시 소비할 수 있게 되돌린다.
    const match = name.match(/^(.+\.json)\.\d+\.claim$/);
    if (!match) continue;
    try {
      const path = join(dir, name);
      if (Date.now() - statSync(path).mtimeMs >= CLAIM_STALE_MS) {
        renameSync(path, join(dir, match[1]));
        ready.push(match[1]);
      }
    } catch {}
  }
  return ready.sort();
}
export function claimSpool(root, name) {
  const dir = join(projectDir(root), "spool");
  const source = join(dir, name);
  const claimed = join(dir, `${name}.${process.pid}.claim`);
  // utimesSync로 선점 시각을 갱신하기 전에 원본 나이를 측정해야 깨진 파일이 영원히 남지 않는다.
  let originalAgeMs = 0;
  try { originalAgeMs = Date.now() - statSync(source).mtimeMs; } catch {}
  try { renameSync(source, claimed); } catch { return null; }
  // 선점 직후 mtime을 갱신해야, 쓰인 지 5분이 지난 파일이 다른 프로세스에 의해 즉시 stale로 되돌려지지 않는다.
  try { const now = new Date(); utimesSync(claimed, now, now); } catch {}
  try {
    return { path: claimed, origin: source, record: JSON.parse(readFileSync(claimed, "utf8")) };
  } catch {
    // 깨진 파일은 1분이 지났을 때만 버리고, 그렇지 않으면 되돌린다.
    try {
      if (originalAgeMs >= CORRUPT_MAX_AGE_MS) rmSync(claimed, { force: true });
      else renameSync(claimed, source);
    } catch {}
    return null;
  }
}
export function commitSpool(claimed) {
  if (claimed?.path) rmSync(claimed.path, { force: true });
}
export function releaseSpool(claimed) {
  if (!claimed?.path || !claimed?.origin) return;
  try { renameSync(claimed.path, claimed.origin); } catch {}
}
export function takeSpool(root, name) {
  const claimed = claimSpool(root, name);
  if (!claimed) return null;
  commitSpool(claimed);
  return claimed.record;
}
