import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { ContextStore } from "../src/context-store.mjs";

const cli = resolve("src/cli.mjs");
test("discover saved context sessions and restore the selected checkpoint without submitting a provider request", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-context-session-"));
  try {
    mkdirSync(join(root, ".git"));
    const store = new ContextStore(root);
    try {
      store.ensureSession({ id: "a", provider: "claude" });
      store.ensureSession({ id: "b", provider: "codex" });
      store.addCheckpoint("a", { task: "first" });
      store.addCheckpoint("a", { task: "latest" });
      store.addCheckpoint("b", { task: "other session" });
      store.db.prepare("UPDATE sessions SET last_active_at = ? WHERE id = ?").run("2026-01-01T00:00:00.000Z", "a");
      store.db.prepare("UPDATE sessions SET last_active_at = ? WHERE id = ?").run("2026-01-02T00:00:00.000Z", "b");
    } finally { store.close(); }
    const run = (...args) => spawnSync(process.execPath, [cli, "context", "session", ...args], { cwd: root, encoding: "utf8" });
    const json = (...args) => { const result = run(...args); assert.equal(result.status, 0, result.stderr); return JSON.parse(result.stdout); };
    const list = json("list");
    assert.deepEqual(list.map(row => row.id), ["b", "a"]);
    assert.equal(list[1].latest_checkpoint_seq, 2);
    assert.equal(list[1].provider, "claude");
    assert.ok(!JSON.stringify(list).includes("other session"));
    assert.deepEqual(json("list", "--limit", "1").map(row => row.id), ["b"]);
    assert.deepEqual(json("restore", "a").state, { task: "latest" });
    assert.deepEqual(json("restore", "a", "--seq", "1").state, { task: "first" });
    assert.equal(json("restore", "a").seq, 2);
    for (const args of [["restore", "missing"], ["restore", "a", "--seq", "999"], ["restore", "a", "--seq", "0"], ["list", "--limit", "0"], ["list", "--limit"]]) assert.notEqual(run(...args).status, 0, args.join(" "));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("checkpoint insertion and retention rollback together if pruning fails", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-context-rollback-"));
  try {
    mkdirSync(join(root, ".git"));
    let store = new ContextStore(root);
    try {
      store.ensureSession({ id: "s" });
      for (let i = 1; i <= 5; i++) store.addCheckpoint("s", { step: i });
      store.db.exec("CREATE TRIGGER block_checkpoint_prune BEFORE DELETE ON checkpoints BEGIN SELECT RAISE(ABORT, 'synthetic prune error'); END");
    } finally { store.close(); }
    const run = spawnSync(process.execPath, [cli, "context", "session", "checkpoint", "s"], {cwd: root, input:'{"step":6}', encoding:"utf8"});
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /synthetic prune error/);
    store = new ContextStore(root);
    try {
      assert.equal(store.restoreCheckpoint("s").seq, 5);
      assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM checkpoints WHERE session_id = ?").get("s").n, 5);
      assert.deepEqual(store.restoreCheckpoint("s", 1).state, { step: 1 });
      store.db.exec("DROP TRIGGER block_checkpoint_prune");
      assert.equal(store.addCheckpoint("s", {step: 6}), 6);
      assert.equal(store.restoreCheckpoint("s").seq, 6);
      assert.throws(() => store.restoreCheckpoint("s", 1), /checkpoint not found/);
      assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM checkpoints WHERE session_id = ?").get("s").n, 5);
    } finally { store.close(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("checkpoint metadata failure does not discard retained recovery state", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-context-metadata-"));
  try {
    mkdirSync(join(root, ".git"));
    const store = new ContextStore(root);
    try {
      store.ensureSession({ id: "s" });
      for (let i = 1; i <= 5; i++) store.addCheckpoint("s", {step: i});
      const before = store.listSessions();
      store.db.exec("CREATE TRIGGER block_checkpoint_metadata BEFORE UPDATE OF last_checkpoint_at ON sessions BEGIN SELECT RAISE(ABORT, 'synthetic metadata error'); END");
      assert.throws(() => store.addCheckpoint("s", {step:6}), /synthetic metadata error/);
      assert.deepEqual(store.listSessions(), before);
      assert.deepEqual(store.restoreCheckpoint("s", 1).state, {step:1});
      assert.equal(store.restoreCheckpoint("s").seq, 5);
    } finally {store.close();}
  } finally {rmSync(root,{recursive:true,force:true});}
});
