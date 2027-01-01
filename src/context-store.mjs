import Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import fs, { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { ensureDataDir, loadConfig, projectDir, projectRoot } from "./config.mjs";
import { redact } from "./redact.mjs";
import { claimSpool, commitSpool, pendingSpool, releaseSpool } from "./spool.mjs";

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
const SCHEMA_VERSION = 1;
const PROTECTED_STATUS = "('RESUMABLE', 'HANDOFF_PENDING', 'QUOTA_WAIT', 'PINNED')";
function fileBytes(path) { return existsSync(path) ? statSync(path).size : 0; }

export class ContextStore {
  constructor(root = projectRoot(), { busyTimeout = 5000, drainBudgetMs = Infinity } = {}) {
    this.root = root;
    this.dir = ensureDataDir(root, "context");
    this.path = join(this.dir, "context.sqlite");
    this.db = new Database(this.path, { timeout: Math.max(0, Math.min(30000, Number(busyTimeout) || 5000)) });
    try {
      this.db.pragma("synchronous = NORMAL");
      if (this.db.pragma("user_version", { simple: true }) !== SCHEMA_VERSION) {
        this.db.pragma("auto_vacuum = INCREMENTAL"); // 새 DB에만 적용된다. 기존 DB는 gc가 바꾼다.
        this.db.pragma("journal_mode = WAL");
        // 문장마다 디스크에 기록하면 느린 디스크에서 첫 실행이 오래 걸리므로 한 번에 묶는다.
        this.db.transaction(() => { this.db.exec(SCHEMA); this.db.pragma(`user_version = ${SCHEMA_VERSION}`); }).immediate();
      }
      this.db.pragma("foreign_keys = ON");
    } catch (error) { this.db.close(); throw error; }
    this.drainSpool({ budgetMs: drainBudgetMs });
  }
  close() { this.db.close(); }
  // hook이 파일로 남긴 압축 기록을 옮긴다. DB 커밋에 성공한 뒤에야 파일을 지우므로 실패해도 유실되지 않는다.
  drainSpool({ limit = 500, budgetMs = Infinity } = {}) {
    const deadline = Date.now() + budgetMs; const names = pendingSpool(this.root).slice(0, limit);
    if (!names.length) return 0;
    const claimed = [];
    for (const name of names) {
      if (Date.now() > deadline) break;
      const item = claimSpool(this.root, name);
      if (item) claimed.push(item);
    }
    if (!claimed.length) return 0;
    const tx = this.db.transaction(() => {
      let moved = 0;
      for (const item of claimed) {
        const record = item.record;
        if (!record?.sessionId || !record.compression) continue;
        this.ensureSession({ id: record.sessionId, provider: record.provider });
        this.recordCompression({ ...record.compression, sessionId: record.sessionId, provider: record.provider, at: record.at });
        const hash = record.source?.reference?.match(/^sha256:([a-f0-9]{64})$/)?.[1];
        if (hash) {
          const originalPath = join(projectDir(this.root), "recovery", hash);
          // 원문 파일이 이미 지워졌거나 읽을 수 없어도 압축 통계까지 롤백하지 않는다.
          if (existsSync(originalPath)) {
            try { this.indexCompressedSource(record.sessionId, readFileSync(originalPath, "utf8"), { label: record.source.label, originalPath }); } catch {}
          }
        }
        moved += 1;
      }
      return moved;
    });
    try {
      const moved = tx.immediate();
      for (const item of claimed) commitSpool(item);
      return moved;
    } catch {
      for (const item of claimed) releaseSpool(item);
      return 0;
    }
  }
  createSession({ provider = "unknown", hostSessionId = null, id = randomUUID() } = {}) {
    const timestamp = now();
    this.db.prepare(`INSERT INTO sessions (id, provider, host_session_id, project_id, started_at, last_active_at, status) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE')`).run(id, provider, hostSessionId, safeProject(this.root), timestamp, timestamp);
    this.gc();
    return id;
  }
  ensureSession({ id, provider = "unknown", hostSessionId = null } = {}) {
    const timestamp = now();
    this.db.prepare(`INSERT INTO sessions (id, provider, host_session_id, project_id, started_at, last_active_at, status) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE') ON CONFLICT(id) DO UPDATE SET last_active_at = excluded.last_active_at`).run(id, provider, hostSessionId, safeProject(this.root), timestamp, timestamp);
    return id;
  }
  touchSession(id, status = "ACTIVE") { this.db.prepare("UPDATE sessions SET status = ?, last_active_at = ? WHERE id = ?").run(status, now(), id); }
  endSession(id) { this.touchSession(id, "COMPLETED"); this.db.prepare("UPDATE sessions SET ended_at = ? WHERE id = ?").run(now(), id); this.gc(); }
  pinSession(id, pinned = true) { this.db.prepare("UPDATE sessions SET pinned = ?, status = CASE WHEN ? = 1 THEN 'PINNED' WHEN status = 'PINNED' THEN 'COMPLETED' ELSE status END WHERE id = ?").run(pinned ? 1 : 0, pinned ? 1 : 0, id); }
  listSessions(limit = 20) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error("session list limit must be 1–100");
    return this.db.prepare(`SELECT id, provider, status, pinned, started_at, last_active_at, last_checkpoint_at,
      (SELECT MAX(seq) FROM checkpoints WHERE session_id = sessions.id) AS latest_checkpoint_seq
      FROM sessions ORDER BY last_active_at DESC, id ASC LIMIT ?`).all(limit);
  }
  restoreCheckpoint(sessionId, seq = null) {
    if (seq !== null && (!Number.isSafeInteger(seq) || seq < 1)) throw new Error("checkpoint sequence must be a positive integer");
    const row = seq === null
      ? this.db.prepare("SELECT seq, created_at, state_json FROM checkpoints WHERE session_id = ? ORDER BY seq DESC LIMIT 1").get(sessionId)
      : this.db.prepare("SELECT seq, created_at, state_json FROM checkpoints WHERE session_id = ? AND seq = ?").get(sessionId, seq);
    if (!row) throw new Error("saved checkpoint not found");
    return { session_id: sessionId, seq: row.seq, created_at: row.created_at, state: JSON.parse(row.state_json) };
  }
  addCheckpoint(sessionId, state) {
    const max = Number(loadConfig(this.root).contextOptimization?.storage?.maxCheckpointsPerSession || 5);
    const stateJson = JSON.stringify(state);
    // Serialize writers before choosing the sequence. A failed prune or metadata
    // update must not leave a new checkpoint committed or discard older recovery.
    return this.db.transaction(() => {
      const seq = Number(this.db.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM checkpoints WHERE session_id = ?").get(sessionId).seq);
      const timestamp = now();
      this.db.prepare("INSERT INTO checkpoints (session_id, seq, state_json, created_at) VALUES (?, ?, ?, ?)").run(sessionId, seq, stateJson, timestamp);
      this.db.prepare("DELETE FROM checkpoints WHERE session_id = ? AND seq <= (SELECT COALESCE(MAX(seq), 0) - ? FROM checkpoints WHERE session_id = ?)").run(sessionId, max, sessionId);
      this.db.prepare("UPDATE sessions SET last_checkpoint_at = ?, last_active_at = ? WHERE id = ?").run(timestamp, timestamp, sessionId);
      return seq;
    }).immediate();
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
  recordCompression({ sessionId = null, runId = null, provider = "unknown", tool = "unknown", command = null, processor = "generic", originalBytes = 0, outputBytes = 0, originalTokens = null, outputTokens = null, savedTokens = 0, status = "unchanged", replacementAccepted = false, providerVisible = false, recoveryReference = null, source = "local", at = null }) {
    this.db.prepare("INSERT INTO compression_events (session_id, run_id, provider, tool, command, processor, original_bytes, output_bytes, original_tokens, output_tokens, saved_tokens, status, replacement_accepted, provider_visible, recovery_reference, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(sessionId, runId, provider, tool, command ? redact(command) : null, processor, originalBytes, outputBytes, originalTokens, outputTokens, savedTokens, status, replacementAccepted ? 1 : 0, providerVisible ? 1 : 0, recoveryReference, source, at || now());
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
  trigramEnabled() {
    return loadConfig(this.root).contextOptimization?.storage?.trigramIndex === true;
  }
  hasTrigramTable() {
    return Boolean(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'chunks_fts_trigram'").get());
  }
  ensureTrigramIndex() {
    if (this.hasTrigramTable()) return true;
    this.db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts_trigram USING fts5(text, source_id UNINDEXED, ordinal UNINDEXED, tokenize='trigram')");
    return true;
  }
  // 기존 chunks 중 아직 trigram 색인에 없는 행을 소급 추가한다.
  backfillTrigram() {
    // Select and insert under one writer lock: simultaneous rebuilds must
    // not both choose the same missing rows. FTS source_id and ordinal are
    // unindexed, so a correlated lookup scans the virtual table repeatedly.
    // Compute the key difference once, then look up bodies through chunks'
    // unique (source_id, ordinal) index without materializing text in JS.
    return this.db.transaction(() => {
      this.ensureTrigramIndex();
      return this.db.prepare(`
        WITH missing AS (
          SELECT source_id, ordinal FROM chunks
          EXCEPT
          SELECT source_id, CAST(ordinal AS NUMERIC) FROM chunks_fts_trigram
          WHERE CAST(ordinal AS NUMERIC) = ordinal
        )
        INSERT INTO chunks_fts_trigram (text, source_id, ordinal)
        SELECT c.text, c.source_id, c.ordinal FROM missing m
        JOIN chunks c ON c.source_id = m.source_id AND c.ordinal = m.ordinal
      `).run().changes;
    }).immediate();
  }
  index(sessionId, text, { kind = "tool-output", label = "stdin", originalPath = null, maintain = true } = {}) {
    const config = loadConfig(this.root); const limit = Number(config.contextOptimization?.storage?.maxSourceMiB || 16) * 1024 * 1024;
    const size = bytes(text); if (size > limit) return { stored: false, reason: "source-too-large", maxBytes: limit };
    if (this.lowDisk(config)) return { stored: false, reason: "low-disk-space" };
    const redacted = redact(text);
    const sourceId = randomUUID(); const timestamp = now(); const chunkSize = 12000;
    const useTrigram = config.contextOptimization?.storage?.trigramIndex === true && this.ensureTrigramIndex();
    const insertSource = this.db.prepare("INSERT INTO sources (id, session_id, kind, label, content_hash, byte_size, created_at, last_accessed_at, original_path) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const insertChunk = this.db.prepare("INSERT INTO chunks (source_id, ordinal, text, byte_size, checksum) VALUES (?, ?, ?, ?, ?)");
    const insertFts = this.db.prepare("INSERT INTO chunks_fts (text, source_id, ordinal) VALUES (?, ?, ?)");
    const insertTrigram = useTrigram ? this.db.prepare("INSERT INTO chunks_fts_trigram (text, source_id, ordinal) VALUES (?, ?, ?)") : null;
    const tx = this.db.transaction(() => {
      insertSource.run(sourceId, sessionId, kind, label ? redact(label) : null, "sha256:" + hash(text), size, timestamp, timestamp, originalPath);
      let ordinal = 0;
      for (let i = 0; i < redacted.length;) {
        let end = Math.min(i + chunkSize, redacted.length);
        // SQLite encodes each chunk separately. A UTF-16 surrogate pair
        // split across chunks would be replaced by two invalid characters.
        if (end < redacted.length &&
            redacted.charCodeAt(end - 1) >= 0xD800 && redacted.charCodeAt(end - 1) <= 0xDBFF &&
            redacted.charCodeAt(end) >= 0xDC00 && redacted.charCodeAt(end) <= 0xDFFF) end--;
        const part = redacted.slice(i, end);
        insertChunk.run(sourceId, ordinal, part, bytes(part), "sha256:" + hash(part));
        insertFts.run(part, sourceId, ordinal);
        if (insertTrigram) insertTrigram.run(part, sourceId, ordinal);
        ordinal += 1;
        i = end;
      }
    });
    tx(); this.touchSession(sessionId); if (maintain) this.gc();
    return { stored: true, handle: `bm://${safeProject(this.root)}/${sessionId}/${sourceId}#0`, sourceId, bytes: size };
  }
  indexCompressedSource(sessionId, text, options = {}) { return this.index(sessionId, text, { ...options, maintain: false, kind: options.kind || "compressed-omission" }); }
  lowDisk(config) {
    const min = Number(config.contextOptimization?.storage?.minFreeDiskMiB || 0) * 1024 * 1024;
    if (!min || !fs.statfsSync) return false; // Node 18.15부터 있다.
    try { const disk = fs.statfsSync(this.dir); return disk.bavail * disk.bsize < min; } catch { return false; }
  }
  // FTS5 문법으로 먼저 찾는다. 오류이거나 결과가 없으면 단어를 그대로 앞부분 일치로 찾는다(한글 조사, 'fn(' 등).
  search(query, sessionId = null, limit = 10) {
    this.drainSpool();
    const find = this.db.prepare(`SELECT source_id, ordinal, snippet(chunks_fts, 0, '[', ']', '…', 24) AS excerpt FROM chunks_fts WHERE chunks_fts MATCH ? AND (? IS NULL OR source_id IN (SELECT id FROM sources WHERE session_id = ?)) ORDER BY rank LIMIT ?`);
    const run = (match) => find.all(match, sessionId, sessionId, Math.max(1, Math.min(100, Number(limit) || 10)));
    const words = String(query || "").split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).map((word) => `"${word.replaceAll('"', "")}"*`).join(" ");
    let rows = [];
    try { rows = run(String(query)); } catch (error) { if (!/fts5|no such column|unterminated/i.test(error.message)) throw error; }
    if (!rows.length && words) rows = run(words);
    if (!rows.length && words) rows = this.searchTrigram(query, sessionId, limit);
    if (!rows.length && words) rows = this.searchInside(query, sessionId, limit);
    return rows.map((row) => ({ ...row, handle: `bm://${safeProject(this.root)}/${sessionId || "*"}/${row.source_id}#${row.ordinal}` }));
  }
  // 선택적 trigram 색인(3자 이상 부분 일치 전용). 테이블이 없거나 짧은 단어면 빈 배열을 돌려 searchInside로 fallback한다.
  searchTrigram(query, sessionId, limit) {
    if (!this.hasTrigramTable()) return [];
    const terms = String(query || "").split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).slice(0, 8);
    if (!terms.length || terms.some((word) => [...word].length < 3)) return [];
    const match = terms.map((word) => `"${word.replaceAll('"', "")}"`).join(" ");
    try {
      return this.db.prepare(`SELECT source_id, ordinal, snippet(chunks_fts_trigram, 0, '[', ']', '…', 24) AS excerpt FROM chunks_fts_trigram WHERE chunks_fts_trigram MATCH ? AND (? IS NULL OR source_id IN (SELECT id FROM sources WHERE session_id = ?)) ORDER BY rank LIMIT ?`)
        .all(match, sessionId, sessionId, Math.max(1, Math.min(100, Number(limit) || 10)));
    } catch { return []; }
  }
  restore(sourceId, ordinal = null) {
    this.db.prepare("UPDATE sources SET last_accessed_at = ? WHERE id = ?").run(now(), sourceId);
    return this.db.prepare("SELECT text FROM chunks WHERE source_id = ? AND (? IS NULL OR ordinal = ?) ORDER BY ordinal").all(sourceId, ordinal, ordinal).map((row) => row.text).join("");
  }
  // chunks_fts는 source_id 색인이 없어 삭제마다 전체를 훑는다. 여러 건을 한 문장으로 지운다.
  removeSources(ids) {
    const list = JSON.stringify(ids);
    this.db.prepare("DELETE FROM chunks_fts WHERE source_id IN (SELECT value FROM json_each(?))").run(list);
    if (this.hasTrigramTable()) this.db.prepare("DELETE FROM chunks_fts_trigram WHERE source_id IN (SELECT value FROM json_each(?))").run(list);
    this.db.prepare("DELETE FROM sources WHERE id IN (SELECT value FROM json_each(?))").run(list);
  }
  removeSessions(sessionIds) {
    if (!sessionIds.length) return 0;
    const list = JSON.stringify(sessionIds);
    return this.db.transaction(() => {
      const ids = this.db.prepare("SELECT id FROM sources WHERE session_id IN (SELECT value FROM json_each(?))").all(list).map((row) => row.id);
      if (ids.length) this.removeSources(ids);
      this.db.prepare("DELETE FROM sessions WHERE id IN (SELECT value FROM json_each(?))").run(list);
      return ids.length;
    })();
  }
  purge(sessionId) { const removed = this.removeSessions([sessionId]); this.maintenance(); return removed; }
  // 파일 크기는 삭제해도 바로 줄지 않으므로 실제로 쓰는 page만 센다.
  usedBytes() { const page = (name) => this.db.pragma(name, { simple: true }); return (page("page_count") - page("freelist_count")) * page("page_size"); }
  gc() {
    const storage = loadConfig(this.root).contextOptimization?.storage || {}; const day = 86400000;
    const before = (days, fallback) => new Date(Date.now() - (Number(days) || fallback) * day).toISOString();
    if (!this.maintenance()) return this.stats();
    // 강제 종료된 세션은 ACTIVE로 남으므로 보존 기간 동안 활동이 없으면 함께 정리한다.
    this.removeSessions(this.db.prepare(`SELECT id FROM sessions WHERE pinned = 0 AND status NOT IN ${PROTECTED_STATUS} AND (last_active_at < ? OR (status = 'COMPLETED' AND last_active_at < ?))`).all(before(storage.retentionDays, 7), before(storage.completedRetentionDays, 3)).map((row) => row.id));
    for (const table of ["compression_events", "acceleration_events"]) this.db.prepare(`DELETE FROM ${table} WHERE created_at < ?`).run(before(storage.statsRetentionDays, 30));
    const cap = Number(storage.maxDbMiB || 256) * 1024 * 1024;
    for (let excess = this.usedBytes() - cap; excess > 0; excess = this.usedBytes() - cap) {
      const oldest = this.db.prepare(`SELECT x.id, x.byte_size FROM sources x JOIN sessions s ON s.id = x.session_id WHERE x.protected = 0 AND s.pinned = 0 AND s.status != 'ACTIVE' AND s.status NOT IN ${PROTECTED_STATUS} ORDER BY x.last_accessed_at ASC LIMIT 500`).all();
      const ids = [];
      // 본문이 chunks와 FTS에 한 번씩 있으므로 한 건이 최소 두 배를 차지한다.
      for (const source of oldest) { if (excess <= 0) break; ids.push(source.id); excess -= source.byte_size * 2; }
      if (!ids.length) break;
      this.db.transaction(() => this.removeSources(ids))();
    }
    this.cleanRecovery(Number(storage.recoveryRetentionDays || 0) * day);
    this.maintenance({ compact: true }); return this.stats();
  }
  // 원문 파일은 bm recover가 쓰므로 recoveryRetentionDays(기본 7일)가 지난 것만 지운다. 0이면 지우지 않는다.
  // 강제 종료로 남은 고아 .tmp 파일은 보존 설정과 무관하게 1시간이 지나면 회수한다.
  cleanRecovery(maxAgeMs) {
    const dir = join(projectDir(this.root), "recovery"); let removed = 0;
    if (!existsSync(dir)) return 0;
    const nowMs = Date.now();
    const orphanTmpAgeMs = 60 * 60 * 1000;
    const kept = maxAgeMs > 0
      ? new Set(this.db.prepare(`SELECT x.original_path AS path FROM sources x JOIN sessions s ON s.id = x.session_id WHERE x.original_path IS NOT NULL AND (x.protected = 1 OR s.pinned = 1 OR s.status = 'ACTIVE' OR s.status IN ${PROTECTED_STATUS})`).all().map((row) => row.path))
      : null;
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      try {
        if (/^[a-f0-9]{64}\.\d+\.\d+\.tmp$/.test(name) && nowMs - statSync(path).mtimeMs > orphanTmpAgeMs) { rmSync(path, { force: true }); removed += 1; continue; }
        if (kept && /^[a-f0-9]{64}$/.test(name) && !kept.has(path) && nowMs - statSync(path).mtimeMs > maxAgeMs) { rmSync(path, { force: true }); removed += 1; }
      } catch {}
    }
    return removed;
  }
  maintenance({ compact = false } = {}) {
    try {
      const checkpoint = this.db.pragma("wal_checkpoint(TRUNCATE)");
      const busy = Array.isArray(checkpoint) ? checkpoint[0]?.busy : checkpoint?.busy;
      if (Number(busy) !== 0) return false;
      const page = (name) => this.db.pragma(name, { simple: true });
      if (!page("freelist_count")) return true;
      if (page("auto_vacuum") === 2) this.db.pragma("incremental_vacuum");
      else if (compact && page("freelist_count") * page("page_size") > 4 * 1024 * 1024) { this.db.pragma("auto_vacuum = INCREMENTAL"); this.db.exec("VACUUM"); }
      this.db.pragma("wal_checkpoint(TRUNCATE)"); // 여기서 파일이 실제로 줄어든다.
      return true;
    } catch { return false; }
  }
  // FTS5는 단어의 앞부분만 찾는다. 'Needle'로 rareNeedle을, '베이스'로 데이터베이스를 찾을 수 있게 본문을 훑는다.
  // ponytail: 결과가 없을 때만 도는 전체 스캔. DB가 커져 느려지면 trigram 색인으로 바꾼다.
  searchInside(query, sessionId, limit) {
    const words = String(query).toLowerCase().split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).slice(0, 8);
    if (words.some((word) => [...word].length < 2)) return [];
    const where = words.map(() => "instr(lower(c.text), ?) > 0").join(" AND ");
    return this.db.prepare(`SELECT c.source_id, c.ordinal, substr(c.text, max(1, instr(lower(c.text), ?) - 80), 240) AS excerpt FROM chunks c WHERE ${where} AND (? IS NULL OR c.source_id IN (SELECT id FROM sources WHERE session_id = ?)) ORDER BY c.id DESC LIMIT ?`)
      .all(words[0], ...words, sessionId, sessionId, Math.max(1, Math.min(100, Number(limit) || 10)));
  }
  // 모델에 실제로 보인 교체만 센다. 한 건이 합계를 좌우하는지 알 수 있게 가장 큰 건도 돌려준다.
  gain(days = 30) {
    this.drainSpool();
    const since = new Date(Date.now() - days * 86400000).toISOString();
    const rows = (group) => this.db.prepare(`SELECT ${group} AS name, COUNT(*) AS events, SUM(original_bytes) AS original, SUM(output_bytes) AS output FROM compression_events WHERE provider_visible = 1 AND created_at >= ? GROUP BY 1 ORDER BY SUM(original_bytes - output_bytes) DESC`).all(since);
    const largest = this.db.prepare("SELECT tool, command, original_bytes AS original, output_bytes AS output FROM compression_events WHERE provider_visible = 1 AND created_at >= ? ORDER BY original_bytes - output_bytes DESC LIMIT 1").get(since) || null;
    return { days, total: rows("'total'")[0] || { name: "total", events: 0, original: 0, output: 0 }, providers: rows("provider"), tools: rows("tool"), processors: rows("COALESCE(processor, 'generic')"), daily: rows("substr(created_at, 1, 10)").sort((a, b) => a.name.localeCompare(b.name)), largest };
  }
  stats() {
    this.drainSpool();
    const count = (table) => this.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count;
    const compression = this.db.prepare("SELECT COUNT(*) AS events, COALESCE(SUM(saved_tokens), 0) AS saved_tokens, COALESCE(SUM(original_bytes - output_bytes), 0) AS saved_bytes, COALESCE(SUM(provider_visible), 0) AS provider_visible FROM compression_events").get();
    const recovery = { files: 0, bytes: 0 };
    try { for (const name of readdirSync(join(projectDir(this.root), "recovery"))) { recovery.files += 1; recovery.bytes += fileBytes(join(projectDir(this.root), "recovery", name)); } } catch {}
    return { path: this.path, dbBytes: ["", "-wal", "-shm"].reduce((sum, suffix) => sum + fileBytes(this.path + suffix), 0), usedBytes: this.usedBytes(), sessions: count("sessions"), sources: count("sources"), chunks: count("chunks"), recovery, compression };
  }
  doctor() { const stats = this.stats(); return { ...stats, sqlite: this.db.prepare("SELECT sqlite_version() AS version").get().version, journalMode: this.db.pragma("journal_mode", { simple: true }), fts5: true, trigram: this.hasTrigramTable() }; }
}

