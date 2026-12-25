import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensureDataDir, projectDir } from "./config.mjs";

// hook은 SQLite를 열지 않고 기록 하나를 파일 하나로 남긴다. 다음에 ContextStore를 여는 쪽이 옮긴다.
export function writeSpool(root, record) {
  const name = `${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2, 8)}.json`;
  writeFileSync(join(ensureDataDir(root, "spool"), name), JSON.stringify(record), { mode: 0o600 });
}
export function pendingSpool(root) {
  try { return readdirSync(join(projectDir(root), "spool")).filter((name) => name.endsWith(".json")).sort(); } catch { return []; }
}
export function takeSpool(root, name) {
  const path = join(projectDir(root), "spool", name);
  let record = null;
  try { record = JSON.parse(readFileSync(path, "utf8")); }
  catch {
    // 아직 쓰는 중일 수 있으므로 1분이 지난 깨진 파일만 버린다.
    try { if (Date.now() - statSync(path).mtimeMs < 60000) return null; } catch { return null; }
  }
  rmSync(path, { force: true });
  return record;
}
