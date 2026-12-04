import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { projectDir, projectRoot } from "./config.mjs";

export function stateDir(root = projectRoot()) { const dir = join(projectDir(root), "state"); mkdirSync(dir, { recursive: true, mode: 0o700 }); return dir; }
export function writeState(name, value, root = projectRoot()) {
  const path = join(stateDir(root), `${name}.json`); const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  try { chmodSync(temp, 0o600); } catch {}
  renameSync(temp, path); return path;
}
export function readState(name, root = projectRoot()) {
  const path = join(stateDir(root), `${name}.json`);
  if (!existsSync(path)) return undefined;
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return undefined; }
}
export function activeTaskCount(root = projectRoot()) {
  return readdirSync(stateDir(root), { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.startsWith("task-") && entry.name.endsWith(".json")).reduce((count, entry) => {
    try { return JSON.parse(readFileSync(join(stateDir(root), entry.name), "utf8")).status === "running" ? count + 1 : count; } catch { return count; }
  }, 0);
}
