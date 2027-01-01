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
  const old = statSync(file);
  writeFileSync(cached, JSON.stringify({ mtimeMs: old.mtimeMs, size: old.size, denied: false }));
  assert.equal(read(root, file), null);
  assert.equal(read(root, file), "deny");
  // Cache from the intermediate number-based implementation is also a miss.
  writeFileSync(cached, JSON.stringify({ mtimeMs: old.mtimeMs, ctimeMs: old.ctimeMs,
    size: old.size, dev: old.dev, ino: old.ino, denied: false }));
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

test("native hook retains lossless 64-bit file IDs and does not conflate neighboring IDs", t => {
  const { root, file } = fixture(t);
  const wrapper = join(root, "synthetic-stat.mjs");
  // Simulate a filesystem that returns a 64-bit inode beyond the range of
  // Number (e.g. NTFS). All other metadata comes from the real fixture file.
  // Only this disposable child process's stat call is adapted.
  writeFileSync(wrapper, `
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const original = fs.statSync;
fs.statSync = (name, options) => {
  const stat = original(name, options);
  if (typeof name === "string" && resolve(name) === resolve(process.env.BM_FIXTURE_TARGET)) {
    const inode = BigInt(process.env.BM_FIXTURE_INODE);
    stat.ino = options?.bigint ? inode : Number(inode);
  }
  return stat;
};
syncBuiltinESMExports();
const hook = ${JSON.stringify(hook)};
process.argv = [process.execPath, hook, "claude", "PreToolUse"];
await import(pathToFileURL(hook).href);
`);
  const first = 9007199254740996n;
  const next = first + 1n;
  assert.equal(Number(first), Number(next), "fixture IDs must collide when rounded");
  function readWithInode(inode) {
    const result = spawnSync(process.execPath, [wrapper], {
      cwd: root,
      env: { ...process.env, BM_INTERNAL_RUN_ID: "", BM_FIXTURE_TARGET: file, BM_FIXTURE_INODE: String(inode) },
      encoding: "utf8",
      timeout: 10000,
      input: JSON.stringify({ hook_event_name: "PreToolUse", session_id: "synthetic-64bit", tool_name: "Read", tool_input: { file_path: file } }),
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout ? JSON.parse(result.stdout).hookSpecificOutput?.permissionDecision ?? null : null;
  }
  assert.equal(readWithInode(first), null);
  assert.equal(readWithInode(first), "deny", "unchanged 64-bit identity should dedupe");
  const base = join(root, ".bm", "state", "reads");
  const cached = join(base, readdirSync(base)[0]);
  const record = JSON.parse(readFileSync(join(cached, readdirSync(cached)[0]), "utf8"));
  assert.equal(record.identity.ino, String(first));
  assert.equal(readWithInode(first), null);
  assert.equal(readWithInode(next), null, "adjacent 64-bit identity must not be blocked");
  assert.equal(readWithInode(next), "deny");
});
