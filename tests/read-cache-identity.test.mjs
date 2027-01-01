import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { checkRepeatRead } from "../src/read-cache.mjs";

const hook = resolve("scripts/native-hook.mjs");
const savedTime = new Date("2020-01-02T03:04:05Z");
const content = (value) => `const ${value} = 1;\n`.repeat(300);
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "bm-read-identity-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".git"));
  const file = join(root, "synthetic.mjs");
  writeFileSync(file, content("a"));
  utimesSync(file, savedTime, savedTime);
  return { root, file };
}
function read(root, file) {
  const result = spawnSync(process.execPath, [hook, "claude", "PreToolUse"], {
    cwd: root,
    env: { ...process.env, BM_INTERNAL_RUN_ID: "" },
    encoding: "utf8",
    timeout: 10000,
    input: JSON.stringify({ hook_event_name: "PreToolUse", session_id: "synthetic-session", tool_name: "Read", tool_input: { file_path: file } }),
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout ? JSON.parse(result.stdout).hookSpecificOutput?.permissionDecision ?? null : null;
}

for (const replace of [false, true]) {
  test(`Read hook permits same-size timestamp-preserving ${replace ? "atomic replacement" : "edit"}`, t => {
    const { root, file } = fixture(t);
    const before = statSync(file);
    assert.equal(read(root, file), null);
    if (replace) {
      const temp = join(root, "replacement.mjs");
      writeFileSync(temp, content("b"));
      utimesSync(temp, savedTime, savedTime);
      renameSync(temp, file);
    } else {
      writeFileSync(file, content("b"));
      utimesSync(file, savedTime, savedTime);
    }
    const after = statSync(file);
    assert.equal(after.size, before.size);
    assert.equal(after.mtimeMs, before.mtimeMs);
    assert.equal(readFileSync(file, "utf8"), content("b"));
    if (after.ctimeMs === before.ctimeMs && after.ino === before.ino && after.dev === before.dev) {
      t.skip("filesystem does not expose changed metadata for this operation");
      return;
    }
    assert.equal(read(root, file), null, "changed file was incorrectly blocked");
    assert.equal(read(root, file), "deny", "unchanged repeat should still be blocked once");
    assert.equal(read(root, file), null, "next repeat must still be admitted");
  });
}

test("legacy read-cache entry without identity is treated as a safe cache miss", t => {
  const { root, file } = fixture(t);
  assert.equal(read(root, file), null);
  const base = join(root, ".bm", "state", "reads");
  const dir = join(base, readdirSync(base)[0]);
  const cached = join(dir, readdirSync(dir)[0]);
  const old = JSON.parse(readFileSync(cached, "utf8"));
  writeFileSync(cached, JSON.stringify({ mtimeMs: old.mtimeMs, size: old.size, denied: false }));
  assert.equal(read(root, file), null);
  assert.equal(read(root, file), "deny");
});

test("missing file identity metadata fails open rather than blocking a read", t => {
  const { root, file } = fixture(t);
  for (const stat of [
    { size: 3000, mtimeMs: 1000 },
    { size: 3000, mtimeMs: 1000, ctimeMs: 2000, dev: 1, ino: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    const request = { sessionId: "synthetic-session", file, stat };
    assert.equal(checkRepeatRead(root, request), false);
    assert.equal(checkRepeatRead(root, request), false);
  }
});
