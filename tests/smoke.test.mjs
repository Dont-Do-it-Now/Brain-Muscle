import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { compressAndStore, recover } from "../src/context.mjs";
import { DEFAULT_CONFIG, writeConfig } from "../src/config.mjs";
import { ContextStore } from "../src/context-store.mjs";
import { beginTask, finishTask } from "../src/guardrails.mjs";

test("축약 원문은 SHA-256으로 복구된다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  try {
    const line = "repeated output line that is long enough to make recoverable shrinking useful ".repeat(4);
    const original = `${line}\n${line}\n${line}\n${line}\n\n\n\n끝`;
    const result = compressAndStore(original, root);
    assert.equal(result.changed, true);
    assert.equal(recover(result.reference, root), original);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("설정 저장은 mode 범위를 지킨다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  try {
    writeConfig({ ...DEFAULT_CONFIG, mode: 4 }, "project", root);
    assert.equal(JSON.parse(readFileSync(join(root, ".bm", "config.json"), "utf8")).mode, 4);
    assert.throws(() => writeConfig({ ...DEFAULT_CONFIG, mode: 6 }, "project", root));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("작업 상태는 완료 후 다시 시도할 수 있다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  try {
    const first = beginTask("one", root); assert.equal(first.attempts, 1);
    finishTask("one", "completed", 0, root);
    const second = beginTask("one", root); assert.equal(second.attempts, 2);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("WAL 정리만으로 DB가 한도 아래가 되면 기록을 삭제하지 않는다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  const store = new ContextStore(root);
  try {
    writeConfig({ contextOptimization: { storage: { maxDbMiB: 1 } } }, "project", root);
    const sessionId = store.createSession();
    store.index(sessionId, "source to retain");
    store.db.prepare("UPDATE sessions SET status = 'COMPLETED', last_active_at = ? WHERE id = ?").run(new Date().toISOString(), sessionId);
    const originalStats = store.stats.bind(store);
    let statsCalls = 0;
    store.maintenance = () => true;
    store.stats = () => {
      statsCalls += 1;
      const stats = originalStats();
      return statsCalls === 1 ? { ...stats, dbBytes: 512 * 1024 } : stats;
    };
    store.gc();
    assert.equal(store.db.prepare("SELECT COUNT(*) AS count FROM sources").get().count, 1);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test("WAL 정리가 막히면 기록 삭제를 보류한다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  const store = new ContextStore(root);
  let reader;
  try {
    const sessionId = store.createSession();
    store.index(sessionId, "source to retain");
    store.db.prepare("UPDATE sessions SET status = 'COMPLETED', last_active_at = ? WHERE id = ?").run(new Date(0).toISOString(), sessionId);
    reader = new Database(store.path);
    reader.pragma("busy_timeout = 0");
    reader.exec("BEGIN; SELECT COUNT(*) FROM sources;");
    store.db.pragma("busy_timeout = 0");
    store.db.prepare("UPDATE sessions SET last_active_at = ? WHERE id = ?").run(new Date(0).toISOString(), sessionId);
    store.gc();
    assert.equal(store.db.prepare("SELECT COUNT(*) AS count FROM sources").get().count, 1);
  } finally {
    try { reader?.exec("ROLLBACK"); } catch {}
    reader?.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Claude PostToolUse hook은 축약 응답과 복구 참조를 반환한다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-test-"));
  try {
    const line = "repeated tool output that is long enough to make recoverable shrinking useful ".repeat(4);
    const payload = { hook_event_name: "PostToolUse", session_id: "s1", tool_response: `${line}\n${line}\n${line}\n${line}` };
    const result = spawnSync(process.execPath, [join(process.cwd(), "scripts/native-hook.mjs"), "claude", "PostToolUse"], { cwd: root, input: JSON.stringify(payload), encoding: "utf8" });
    assert.equal(result.status, 0);
    const output = JSON.parse(result.stdout);
    assert.match(output.hookSpecificOutput.updatedToolOutput, /BM recovery: sha256:/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
