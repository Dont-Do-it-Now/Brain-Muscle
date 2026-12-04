import { existsSync, readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith(".mjs") ? [join(dir, entry.name)] : []);
}
const required = ["src/cli.mjs", "scripts/native-hook.mjs", ".codex-plugin/plugin.json", ".claude-plugin/plugin.json"];
for (const path of required) if (!existsSync(path)) throw new Error(`missing package file: ${path}`);
for (const path of [".codex-plugin/plugin.json", ".claude-plugin/plugin.json", "config.schema.json"]) JSON.parse(readFileSync(path, "utf8"));
for (const path of [...files("src"), ...files("scripts")]) {
  const result = spawnSync(process.execPath, ["--check", path], { stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status || 1);
}
console.log("Brain & Muscle build check passed.");
