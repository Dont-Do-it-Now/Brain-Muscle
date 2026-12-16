import Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { loadConfig, projectDir, projectRoot } from "./config.mjs";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, provider TEXT, host_session_id TEXT, project_id TEXT NOT NULL,
  started_at TEXT NOT NULL, last_active_at TEXT NOT NULL, ended_at TEXT,
  status TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, recover_until TEXT,
  last_checkpoint_at TEXT
);
CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, label TEXT, content_hash TEXT NOT NULL, byte_size INTEGER NOT NULL,
  created_at TEXT NOT NULL, last_accessed_at TEXT NOT NULL, expires_at TEXT,
  protected INTEGER NOT NULL DEFAULT 0, original_path TEXT
);
CREATE TABLE IF NOT EXISTS chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL, text TEXT NOT NULL, byte_size INTEGER NOT NULL, checksum TEXT NOT NULL,
  UNIQUE(source_id, ordinal)
);
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(text, source_id UNINDEXED, ordinal UNINDEXED);
CREATE TABLE IF NOT EXISTS checkpoints (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, state_json TEXT NOT NULL, created_at TEXT NOT NULL,
  UNIQUE(session_id, seq)
);
CREATE TABLE IF NOT EXISTS operations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, source_id TEXT, kind TEXT NOT NULL,
  in_bytes INTEGER DEFAULT 0, out_bytes INTEGER DEFAULT 0, estimated_in_tokens INTEGER,
  estimated_out_tokens INTEGER, result TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY, goal TEXT NOT NULL, brain_json TEXT NOT NULL, muscle_json TEXT NOT NULL,
  status TEXT NOT NULL, attempt INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS run_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  from_status TEXT, to_status TEXT NOT NULL, details_json TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS usage_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT, provider TEXT NOT NULL, account_group TEXT,
  input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER,
  reasoning_tokens INTEGER, source TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS quota_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT, provider TEXT NOT NULL, account_group TEXT,
  status TEXT NOT NULL, reset_at TEXT, source TEXT, confidence TEXT, raw_json TEXT, checked_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS retry_jobs (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  provider TEXT, role TEXT, due_at TEXT, attempts INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS acceleration_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT, provider TEXT NOT NULL, tool TEXT NOT NULL,
  in_bytes INTEGER DEFAULT 0, out_bytes INTEGER DEFAULT 0, duration_ms INTEGER,
  status TEXT NOT NULL, estimated_tokens INTEGER, source TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS compression_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, run_id TEXT, provider TEXT NOT NULL,
  tool TEXT NOT NULL, command TEXT, processor TEXT, original_bytes INTEGER NOT NULL,
  output_bytes INTEGER NOT NULL, original_tokens INTEGER, output_tokens INTEGER,
  saved_tokens INTEGER DEFAULT 0, status TEXT NOT NULL, replacement_accepted INTEGER NOT NULL DEFAULT 0,
  provider_visible INTEGER NOT NULL DEFAULT 0, recovery_reference TEXT, source TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sources_session_idx ON sources(session_id);
CREATE INDEX IF NOT EXISTS sources_access_idx ON sources(last_accessed_at);
CREATE INDEX IF NOT EXISTS compression_events_session_idx ON compression_events(session_id);
`;

function now() { return new Date().toISOString(); }
function bytes(value) { return Buffer.byteLength(value, "utf8"); }
function hash(value) { return createHash("sha256").update(value).digest("hex"); }
function safeProject(root) { return Buffer.from(root).toString("base64url").slice(0, 24); }
function fileBytes(path) { return existsSync(path) ? statSync(path).size : 0; }

export class ContextStore {
  constructor(root = projectRoot()) {
    this.root = root;
    this.dir = join(projectDir(root), "context");
    this.path = join(this.dir, "context.sqlite");
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    this.db = new Database(this.path);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("busy_timeout = 5000");
    this.db.pragma("foreign_keys = ON");
    this.db.exec(SCHEMA);
  }
  close() { this.db.close(); }
  createSession({ provider = "unknown", hostSessionId = null, id = randomUUID() } = {}) {
    const timestamp = now();
    this.db.prepare(`INSERT INTO sessions (id, provider, host_session_id, project_id, started_at, last_active_at, status) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE')`).run(id, provider, hostSessionId, safeProject(this.root), timestamp, timestamp);
    this.gc();
    return id;
  }
  touchSession(id, status = "ACTIVE") { this.db.prepare("UPDATE sessions SET status = ?, last_active_at = ? WHERE id = ?").run(status, now(), id); }
  endSession(id) { this.touchSession(id, "COMPLETED"); this.db.prepare("UPDATE sessions SET ended_at = ? WHERE id = ?").run(now(), id); this.gc(); }
  pinSession(id, pinned = true) { this.db.prepare("UPDATE sessions SET pinned = ?, status = CASE WHEN ? = 1 THEN 'PINNED' WHEN status = 'PINNED' THEN 'COMPLETED' ELSE status END WHERE id = ?").run(pinned ? 1 : 0, pinned ? 1 : 0, id); }
  addCheckpoint(sessionId, state) {
    const max = Number(loadConfig(this.root).contextOptimization?.storage?.maxCheckpointsPerSession || 5);
    const seq = Number(this.db.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM checkpoints WHERE session_id = ?").get(sessionId).seq);
    this.db.prepare("INSERT INTO checkpoints (session_id, seq, state_json, created_at) VALUES (?, ?, ?, ?)").run(sessionId, seq, JSON.stringify(state), now());
    this.db.prepare("DELETE FROM checkpoints WHERE session_id = ? AND seq <= (SELECT COALESCE(MAX(seq), 0) - ? FROM checkpoints WHERE session_id = ?)").run(sessionId, max, sessionId);
    this.db.prepare("UPDATE sessions SET last_checkpoint_at = ?, last_active_at = ? WHERE id = ?").run(now(), now(), sessionId);
    return seq;
  }
  createRun({ id, goal, brain, muscle, status = "QUEUED", attempt = 0 }) {
    const timestamp = now();
    this.db.prepare("INSERT OR REPLACE INTO runs (id, goal, brain_json, muscle_json, status, attempt, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM runs WHERE id = ?), ?), ?)").run(id, goal, JSON.stringify(brain), JSON.stringify(muscle), status, attempt, id, timestamp, timestamp);
    this.db.prepare("INSERT INTO run_events (run_id, from_status, to_status, details_json, created_at) VALUES (?, NULL, ?, ?, ?)").run(id, status, "{}", timestamp);
    return id;
  }
  transitionRun(id, fromStatus, toStatus, details = {}) {
    const timestamp = now();
    const tx = this.db.transaction(() => {
      const result = this.db.prepare("UPDATE runs SET status = ?, updated_at = ? WHERE id = ? AND status = ?").run(toStatus, timestamp, id, fromStatus);
      if (result.changes !== 1) throw new Error("SQLite run 상태가 예상과 다릅니다.");
      this.db.prepare("INSERT INTO run_events (run_id, from_status, to_status, details_json, created_at) VALUES (?, ?, ?, ?, ?)").run(id, fromStatus, toStatus, JSON.stringify(details), timestamp);
    });
    tx();
  }
  recordUsage({ runId = null, provider, accountGroup = null, inputTokens = null, outputTokens = null, cacheReadTokens = null, cacheWriteTokens = null, reasoningTokens = null, source = "provider" }) {
    this.db.prepare("INSERT INTO usage_events (run_id, provider, account_group, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(runId, provider, accountGroup, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, reasoningTokens, source, now());
  }
  recordQuota({ provider, accountGroup = null, status, resetAt = null, source = null, confidence = "unknown", raw = null }) {
    this.db.prepare("INSERT INTO quota_snapshots (provider, account_group, status, reset_at, source, confidence, raw_json, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(provider, accountGroup, status, resetAt, source, confidence, raw ? JSON.stringify(raw) : null, now());
  }
  recordAcceleration({ runId = null, provider = "unknown", tool, inBytes = 0, outBytes = 0, durationMs = null, status, estimatedTokens = null, source = "local" }) {
    if (!tool || !status) throw new Error("가속 이벤트에는 tool과 status가 필요합니다.");
    this.db.prepare("INSERT INTO acceleration_events (run_id, provider, tool, in_bytes, out_bytes, duration_ms, status, estimated_tokens, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(runId, provider, tool, inBytes, outBytes, durationMs, status, estimatedTokens, source, now());
  }
  accelerationStats() {
    return this.db.prepare("SELECT tool, provider, status, COUNT(*) AS count, COALESCE(SUM(in_bytes), 0) AS in_bytes, COALESCE(SUM(out_bytes), 0) AS out_bytes, COALESCE(SUM(estimated_tokens), 0) AS estimated_tokens FROM acceleration_events GROUP BY tool, provider, status ORDER BY tool, provider, status").all();
  }
  recordCompression({ sessionId = null, runId = null, provider = "unknown", tool = "unknown", command = null, processor = "generic", originalBytes = 0, outputBytes = 0, originalTokens = null, outputTokens = null, savedTokens = 0, status = "unchanged", replacementAccepted = false, providerVisible = false, recoveryReference = null, source = "local" }) {
    this.db.prepare("INSERT INTO compression_events (session_id, run_id, provider, tool, command, processor, original_bytes, output_bytes, original_tokens, output_tokens, saved_tokens, status, replacement_accepted, provider_visible, recovery_reference, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(sessionId, runId, provider, tool, command, processor, originalBytes, outputBytes, originalTokens, outputTokens, savedTokens, status, replacementAccepted ? 1 : 0, providerVisible ? 1 : 0, recoveryReference, source, now());
  }
  compressionStats({ provider = null, sessionId = null } = {}) {
    return this.db.prepare("SELECT provider, tool, processor, status, COUNT(*) AS count, COALESCE(SUM(original_bytes), 0) AS original_bytes, COALESCE(SUM(output_bytes), 0) AS output_bytes, COALESCE(SUM(saved_tokens), 0) AS saved_tokens, SUM(provider_visible) AS provider_visible, SUM(replacement_accepted) AS replacement_accepted FROM compression_events WHERE (? IS NULL OR provider = ?) AND (? IS NULL OR session_id = ?) GROUP BY provider, tool, processor, status ORDER BY provider, tool, processor, status").all(provider, provider, sessionId, sessionId);
  }
  scheduleRetry({ id = randomUUID(), runId, provider = null, role = null, dueAt = null, attempts = 0, status = "SCHEDULED" }) {
    this.db.prepare("INSERT INTO retry_jobs (id, run_id, provider, role, due_at, attempts, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, runId, provider, role, dueAt, attempts, status, now());
    return id;
  }
  updateRetry(id, status) { return this.db.prepare("UPDATE retry_jobs SET status = ? WHERE id = ? AND status = 'SCHEDULED'").run(status, id).changes === 1; }
  setRetryStatus(id, status) { return this.db.prepare("UPDATE retry_jobs SET status = ? WHERE id = ?").run(status, id).changes === 1; }
  index(sessionId, text, { kind = "tool-output", label = "stdin", originalPath = null, maintain = true } = {}) {
    const config = loadConfig(this.root); const limit = Number(config.contextOptimization?.storage?.maxSourceMiB || 16) * 1024 * 1024;
    const size = bytes(text); if (size > limit) return { stored: false, reason: "source-too-large", maxBytes: limit };
    const redacted = text.replace(/(api[_-]?key|token|password|secret)(\s*[:=]\s*)([^\s,;]+)/gi, "$1$2[REDACTED]");
    const sourceId = randomUUID(); const timestamp = now(); const chunkSize = 12000;
    const insertSource = this.db.prepare("INSERT INTO sources (id, session_id, kind, label, content_hash, byte_size, created_at, last_accessed_at, original_path) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const insertChunk = this.db.prepare("INSERT INTO chunks (source_id, ordinal, text, byte_size, checksum) VALUES (?, ?, ?, ?, ?)");
    const insertFts = this.db.prepare("INSERT INTO chunks_fts (text, source_id, ordinal) VALUES (?, ?, ?)");
    const tx = this.db.transaction(() => { insertSource.run(sourceId, sessionId, kind, label, "sha256:" + hash(text), size, timestamp, timestamp, originalPath); let ordinal = 0; for (let i = 0; i < redacted.length; i += chunkSize) { const part = redacted.slice(i, i + chunkSize); insertChunk.run(sourceId, ordinal, part, bytes(part), "sha256:" + hash(part)); insertFts.run(part, sourceId, ordinal); ordinal += 1; } });
    tx(); this.touchSession(sessionId); if (maintain) this.gc();
    return { stored: true, handle: `bm://${safeProject(this.root)}/${sessionId}/${sourceId}#0`, sourceId, bytes: size };
  }
  indexCompressedSource(sessionId, text, options = {}) { return this.index(sessionId, text, { ...options, maintain: false, kind: options.kind || "compressed-omission" }); }
  search(query, sessionId = null, limit = 10) {
    const rows = this.db.prepare(`SELECT source_id, ordinal, snippet(chunks_fts, 0, '[', ']', '…', 24) AS excerpt FROM chunks_fts WHERE chunks_fts MATCH ? AND (? IS NULL OR source_id IN (SELECT id FROM sources WHERE session_id = ?)) LIMIT ?`).all(query, sessionId, sessionId, limit);
    return rows.map((row) => ({ ...row, handle: `bm://${safeProject(this.root)}/${sessionId || "*"}/${row.source_id}#${row.ordinal}` }));
  }
  restore(sourceId, ordinal = null) { this.db.prepare("UPDATE sources SET last_accessed_at = ? WHERE id = ?").run(now(), sourceId); const rows = this.db.prepare(`SELECT ordinal, text FROM chunks WHERE source_id = ? ${ordinal === null ? "" : "AND ordinal = ?"} ORDER BY ordinal`).all(...(ordinal === null ? [sourceId] : [sourceId, ordinal])); return rows.map((row) => row.text).join("\n"); }
  purge(sessionId) { const ids = this.db.prepare("SELECT id FROM sources WHERE session_id = ?").all(sessionId).map((row) => row.id); const tx = this.db.transaction(() => { for (const id of ids) { this.db.prepare("DELETE FROM chunks_fts WHERE source_id = ?").run(id); } this.db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId); }); tx(); this.maintenance(); return ids.length; }
  gc() {
    const storage = loadConfig(this.root).contextOptimization?.storage || {}; const cutoff = Date.now() - Number(storage.retentionDays || 7) * 86400000; const completedCutoff = Date.now() - Number(storage.completedRetentionDays || 3) * 86400000;
    if (!this.maintenance()) return this.stats();
    const candidates = this.db.prepare("SELECT s.id, s.pinned, s.status, s.last_active_at FROM sessions s WHERE s.pinned = 0 AND s.status NOT IN ('ACTIVE', 'RESUMABLE', 'HANDOFF_PENDING', 'QUOTA_WAIT', 'PINNED') ORDER BY s.last_active_at ASC").all();
    for (const row of candidates) { const age = Date.parse(row.last_active_at); if ((row.status === "COMPLETED" && age < completedCutoff) || age < cutoff) this.purge(row.id); }
    const cap = Number(storage.maxDbMiB || 256) * 1024 * 1024;
    while (this.stats().dbBytes > cap) {
      const source = this.db.prepare("SELECT x.id FROM sources x JOIN sessions s ON s.id = x.session_id WHERE x.protected = 0 AND s.pinned = 0 AND s.status NOT IN ('ACTIVE', 'RESUMABLE', 'HANDOFF_PENDING', 'QUOTA_WAIT', 'PINNED') ORDER BY x.last_accessed_at ASC LIMIT 1").get();
      if (!source) break;
      this.db.prepare("DELETE FROM chunks_fts WHERE source_id = ?").run(source.id);
      this.db.prepare("DELETE FROM sources WHERE id = ?").run(source.id);
    }
    this.maintenance(); return this.stats();
  }
  maintenance() {
    try {
      const checkpoint = this.db.pragma("wal_checkpoint(TRUNCATE)");
      const busy = Array.isArray(checkpoint) ? checkpoint[0]?.busy : checkpoint?.busy;
      if (Number(busy) !== 0) return false;
      this.db.pragma("incremental_vacuum(100)");
      return true;
    } catch { return false; }
  }
  stats() { const dbSize = fileBytes(this.path) + fileBytes(`${this.path}-wal`) + fileBytes(`${this.path}-shm`); const compression = this.db.prepare("SELECT COUNT(*) AS events, COALESCE(SUM(saved_tokens), 0) AS saved_tokens, COALESCE(SUM(original_bytes - output_bytes), 0) AS saved_bytes, COALESCE(SUM(provider_visible), 0) AS provider_visible FROM compression_events").get(); return { path: this.path, dbBytes: dbSize, sessions: this.db.prepare("SELECT COUNT(*) AS count FROM sessions").get().count, sources: this.db.prepare("SELECT COUNT(*) AS count FROM sources").get().count, chunks: this.db.prepare("SELECT COUNT(*) AS count FROM chunks").get().count, compression }; }
  doctor() { const stats = this.stats(); return { ...stats, sqlite: this.db.prepare("SELECT sqlite_version() AS version").get().version, journalMode: this.db.pragma("journal_mode", { simple: true }), fts5: true }; }
}

