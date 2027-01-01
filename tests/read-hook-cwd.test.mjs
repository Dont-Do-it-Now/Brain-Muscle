import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const hook = resolve("scripts/native-hook.mjs");
function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), "bm-hook-cwd-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "project");
  const workspace = join(root, "nested");
  const launcher = join(base, "launcher");
  for (const dir of [join(root, ".git"), workspace, launcher]) mkdirSync(dir, { recursive: true });
  return { workspace, launcher, root };
}
function read(f, file, host = "claude") {
  const result = spawnSync(process.execPath, [hook, host, "PreToolUse"], {
    cwd: f.launcher,
    env: { ...process.env, BM_INTERNAL_RUN_ID: "" },
    encoding: "utf8",
    timeout: 10000,
    input: JSON.stringify({
      cwd: f.workspace, hook_event_name: "PreToolUse", session_id: "synthetic-cwd",
      tool_name: host === "agy" ? "view_file" : "Read",
      tool_input: host === "agy" ? { Path: file } : { file_path: file }
    }),
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout ? JSON.parse(result.stdout).hookSpecificOutput ?? null : null;
}
const big = (symbol) => Array.from({ length: 2000 }, (_, i) =>
  i % 20 === 0 ? `export function ${symbol}${i}() {}` : "  // " + "x".repeat(50)).join("\n");

for (const host of ["claude", "agy"]) {
  test(`${host} relative read guard uses nested event cwd and not launch directory or project root`, t => {
    const f = fixture(t);
    writeFileSync(join(f.workspace, "big.mjs"), big("workspaceSymbol"));
    writeFileSync(join(f.launcher, "big.mjs"), "small");
    writeFileSync(join(f.root, "big.mjs"), "small");
    const result = read(f, "big.mjs", host);
    assert.equal(result?.permissionDecision, "deny");
    assert.match(result.permissionDecisionReason, /workspaceSymbol0/);
  });
}
test("small relative target is not confused with a same-named large file in launcher", t => {
  const f = fixture(t);
  writeFileSync(join(f.workspace, "same.mjs"), "const small = 1;");
  writeFileSync(join(f.launcher, "same.mjs"), big("launcherSymbol"));
  assert.equal(read(f, "same.mjs"), null);
});
test("relative and absolute requests for the same file share the same read identity", t => {
  const f = fixture(t);
  const absolute = join(f.workspace, "repeat.mjs");
  writeFileSync(absolute, "const repeat = 1;\n".repeat(300));
  writeFileSync(join(f.launcher, "repeat.mjs"), "small");
  assert.equal(read(f, "repeat.mjs"), null);
  assert.equal(read(f, absolute)?.permissionDecision, "deny");
  assert.equal(read(f, "./repeat.mjs"), null);
  assert.equal(read(f, "./repeat.mjs")?.permissionDecision, "deny");
});
