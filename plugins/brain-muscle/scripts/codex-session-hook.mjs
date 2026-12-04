#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { observeCodexState, endCodexState } from "./codex-state.mjs";

const MAX_HOOK_INPUT_BYTES = 1024 * 1024;

function parsedHookInput(raw) {
  try {
    const value = JSON.parse(raw);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

function readInput() {
  const chunks = [];
  let total = 0;
  try {
    const buffer = Buffer.allocUnsafe(64 * 1024);
    while (true) {
      const count = fs.readSync(0, buffer, 0, buffer.length, null);
      if (count === 0) break;
      total += count;
      if (total > MAX_HOOK_INPUT_BYTES) return {};
      chunks.push(Buffer.from(buffer.subarray(0, count)));
    }
    const raw = Buffer.concat(chunks).toString("utf8");
    return parsedHookInput(raw || "{}");
  } catch {
    return {};
  }
}

function textOf(value) {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value.map((part) => {
    if (typeof part === "string") return part;
    if (part && typeof part.text === "string") return part.text;
    if (part && typeof part.content === "string") return part.content;
    return "";
  }).filter(Boolean).join(" ");
}

function selectExcerpt(rows) {
  const selected = new Set();
  const firstUser = rows.find((row) => row.role === "user");
  if (firstUser) selected.add(firstUser.index);
  for (const role of ["user", "assistant"]) {
    rows.filter((row) => row.role === role).slice(-3).forEach((row) => selected.add(row.index));
  }
  return rows.filter((row) => selected.has(row.index))
    .sort((a, b) => a.index - b.index)
    .map((row) => `${row.role}: ${row.text}`)
    .slice(-8);
}

function redact(value) {
  return String(value).slice(0, 600)
    .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{12,}|xox[baprs]-[A-Za-z0-9-]{12,}|AKIA[0-9A-Z]{12,})\b/g, "[REDACTED_TOKEN]")
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~-]+/gi, "$1[REDACTED]")
    .replace(/(password|passwd|secret|api[_ -]?key)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]");
}

function sessionsRoot() {
  const home = process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex");
  return path.isAbsolute(home) ? path.join(home, "sessions") : null;
}

const FRONT_BYTES = 256 * 1024;
const TAIL_BYTES = 512 * 1024;
const MAX_LINE_BYTES = 256 * 1024;
const MAX_CANDIDATE_FILES = 128;
const MAX_CANDIDATE_BYTES = 64 * 1024 * 1024;
const MAX_WALK_ENTRIES = 10000;
const MAX_WALK_MS = 500;

function boundedReadBytes(size) {
  return Math.min(size, FRONT_BYTES + TAIL_BYTES);
}

function canonicalDirectory(value) {
  try {
    const real = fs.realpathSync(value);
    if (!fs.statSync(real).isDirectory()) return null;
    return process.platform === "win32" ? real.toLowerCase() : real;
  } catch { return null; }
}

function comparablePath(value) {
  return process.platform === "win32" ? value.toLowerCase() : value;
}

function readRegion(fd, start, length) {
  const buffer = Buffer.alloc(length);
  let offset = 0;
  while (offset < length) {
    const count = fs.readSync(fd, buffer, offset, length - offset, start + offset);
    if (count <= 0) break;
    offset += count;
  }
  return buffer.subarray(0, offset);
}

function completeLines(bytes, first, last) {
  let start = first ? 0 : bytes.indexOf(0x0a) + 1;
  if (!first && start <= 0) return [];
  let end = bytes.length;
  if (!last) {
    end = bytes.lastIndexOf(0x0a) + 1;
    if (end <= 0) return [];
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(start, end));
    return text.split("\n").filter(Boolean);
  } catch { return null; }
}

function boundedSessionRows(file) {
  let fd;
  try {
    const before = fs.statSync(file);
    if (!before.isFile()) return null;
    fd = fs.openSync(file, "r");
    const opened = fs.fstatSync(fd);
    if (opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size || opened.mtimeMs !== before.mtimeMs) return null;
    const size = before.size;
    if (size > 0 && readRegion(fd, size - 1, 1)[0] !== 0x0a) return null;
    const tailStart = size <= FRONT_BYTES ? 0 : Math.max(FRONT_BYTES, size - TAIL_BYTES);
    const tailLength = size - tailStart;
    let lines;
    let tailLines = [];
    if (tailStart === 0) {
      lines = completeLines(readRegion(fd, 0, tailLength), true, false);
    } else if (tailStart === FRONT_BYTES) {
      lines = completeLines(Buffer.concat([readRegion(fd, 0, FRONT_BYTES), readRegion(fd, tailStart, tailLength)]), true, false);
    } else {
      const frontLines = completeLines(readRegion(fd, 0, FRONT_BYTES), true, false);
      tailLines = completeLines(readRegion(fd, tailStart, tailLength), readRegion(fd, tailStart - 1, 1)[0] === 0x0a, false);
      lines = frontLines && tailLines ? [...frontLines, ...tailLines] : null;
    }
    if (!lines || lines.some((line) => line === null)) return null;
    const after = fs.fstatSync(fd);
    if (after.dev !== before.dev || after.ino !== before.ino || after.size !== before.size || after.mtimeMs !== before.mtimeMs) return null;
    const rows = [];
    for (const line of lines) {
      if (Buffer.byteLength(line, "utf8") > MAX_LINE_BYTES) return null;
      try { rows.push(JSON.parse(line)); } catch { /* incomplete or non-record line */ }
    }
    const tailHasToken = tailStart <= FRONT_BYTES || tailLines.some((line) => {
      try { const row = JSON.parse(line); return row.type === "event_msg" && row.payload?.type === "token_count"; } catch { return false; }
    });
    return { rows, token_complete: tailHasToken, mtime: before.mtimeMs };
  } catch { return null; }
  finally { if (fd !== undefined) { try { fs.closeSync(fd); } catch {} } }
}

function matchingSessions(sessionId, cwd, transcriptPath) {
  const root = sessionsRoot();
  const rootReal = canonicalDirectory(root);
  const cwdReal = canonicalDirectory(cwd);
  if (!rootReal || !cwdReal) return [];
  const files = [];
  let candidateBytes = 0;
  let candidateLimitExceeded = false;
  let walkEntries = 0;
  const walkStarted = Date.now();
  const walk = (dir) => {
    if (candidateLimitExceeded) return;
    if (++walkEntries > MAX_WALK_ENTRIES || Date.now() - walkStarted > MAX_WALK_MS) { candidateLimitExceeded = true; return; }
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (candidateLimitExceeded) return;
      if (++walkEntries > MAX_WALK_ENTRIES || Date.now() - walkStarted > MAX_WALK_MS) { candidateLimitExceeded = true; return; }
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.name.endsWith(".jsonl")) {
        try { candidateBytes += boundedReadBytes(fs.statSync(file).size); } catch { candidateLimitExceeded = true; return; }
        files.push(file);
        if (files.length > MAX_CANDIDATE_FILES || candidateBytes > MAX_CANDIDATE_BYTES) candidateLimitExceeded = true;
      }
    }
  };
  let candidates;
  if (transcriptPath) {
    try {
      const rootReal = fs.realpathSync(root);
      const candidateReal = fs.realpathSync(transcriptPath);
      const relative = path.relative(rootReal, candidateReal);
      if (!fs.statSync(candidateReal).isFile() || relative.startsWith("..") || path.isAbsolute(relative)) return [];
      candidates = [candidateReal];
    } catch { return []; }
  } else {
    walk(root);
    if (candidateLimitExceeded) return [];
    candidates = files;
  }
  return candidates.map((file) => {
    try {
      let meta = null;
      let token = null;
      const messages = [];
      const bounded = boundedSessionRows(file);
      if (!bounded) return null;
      for (const row of bounded.rows) {
        if (row.type === "session_meta") meta = row.payload;
        if (row.type === "event_msg" && row.payload?.type === "token_count") token = row.payload.info;
        const message = row.payload?.message;
        const role = message?.role ?? row.payload?.role;
        const content = textOf(message?.content ?? row.payload?.content);
        if ((role === "user" || role === "assistant") && content) {
          messages.push({ role, text: redact(content).slice(0, 1000), index: messages.length });
        }
      }
      if (!meta || typeof meta.session_id !== "string" || typeof meta.cwd !== "string" || (sessionId && meta.session_id !== sessionId)) return null;
      if (canonicalDirectory(meta.cwd) !== cwdReal) return null;
      if (!bounded.token_complete) token = null;
      return { file, token, excerpt: selectExcerpt(messages), mtime: bounded.mtime, sessionId: meta.session_id, cwd: meta.cwd };
    } catch { return null; }
  }).filter(Boolean).sort((a, b) => b.mtime - a.mtime);
}

function usageFor(record) {
  const used = Number(record?.token?.last_token_usage?.input_tokens);
  const window = Number(record?.token?.model_context_window);
  if (!Number.isFinite(used) || !Number.isFinite(window) || window <= 0) return null;
  return { used, window, percentage: Math.round(used / window * 1000) / 10 };
}

function debugCode(code) {
  if (process.env.BM_DEBUG === "1") process.stderr.write(`[brain-muscle:debug] ${code}\n`);
}

function setupNoticePath() {
  const root = process.env.LOCALAPPDATA ?? os.homedir();
  return path.join(root, "BrainMuscle", "codex-setup-notice.v1");
}

function writeSetupNotice(pluginRoot) {
  const notice = setupNoticePath();
  try {
    if (fs.existsSync(notice)) return false;
    fs.mkdirSync(path.dirname(notice), { recursive: true });
    fs.writeFileSync(notice, `${new Date().toISOString()}\n`, { encoding: "utf8", flag: "wx" });
    process.stdout.write(
      `[Brain Muscle] Codex 플러그인이 활성화되었습니다. 승인 처리는 설치 단계에서 완료되었습니다.\n` +
      `[Brain Muscle] 설정 TUI를 열려면 다음 명령을 실행하세요:\n` +
      `node "${path.join(pluginRoot, "dist", "cli.js")}"\n`
    );
    return true;
  } catch {
    return false;
  }
}

function handoffPath(cwd, sessionId) {
  const id = String(sessionId).replace(/[^a-zA-Z0-9._-]/g, "_");
  const dir = localBrainDir(cwd);
  return dir ? path.join(dir, `handoff-${id}.md`) : null;
}

function localBrainDir(cwd) {
  try {
    const root = fs.realpathSync(cwd);
    const storageRoot = process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
    const projectKey = crypto.createHash("sha256").update(comparablePath(root)).digest("hex").slice(0, 32);
    const dir = path.join(storageRoot, "BrainMuscle", "projects", projectKey);
    if (fs.existsSync(dir)) {
      if (!fs.statSync(dir).isDirectory()) return null;
    } else fs.mkdirSync(dir, { recursive: true });
    return fs.realpathSync(dir);
  } catch { return null; }
}

function latestHandoff(cwd, requested, sessionId) {
  if (!requested) return null;
  try {
    const root = fs.realpathSync(cwd);
    const exact = path.resolve(requested);
    if (!fs.existsSync(exact) || !fs.statSync(exact).isFile()) return null;
    const realTarget = fs.realpathSync(exact);
    const comparableTarget = comparablePath(realTarget);
    const dir = localBrainDir(cwd);
    if (!dir) return null;
    const comparableRoot = comparablePath(root);
    const comparableDir = comparablePath(dir);
    if (!((comparableTarget === comparableRoot || comparableTarget.startsWith(comparableRoot + path.sep))
      || comparableTarget === comparableDir || comparableTarget.startsWith(comparableDir + path.sep))) return null;
    const nonce = process.env.BM_HANDOFF_NONCE?.trim();
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!nonce || !uuid.test(nonce)) return null;
    const binding = path.join(dir, "bindings", `${nonce}.json`);
    if (!fs.existsSync(binding)) return null;
    const metadata = JSON.parse(fs.readFileSync(binding, "utf8"));
    if (metadata.nonce !== nonce || metadata.provider !== "codex" || metadata.handoff_path !== realTarget || metadata.expected_session_id !== null) return null;
    fs.readFileSync(exact, "utf8");
    fs.renameSync(binding, `${binding}.claimed`);
    return exact;
  } catch {
    return null;
  }
}

function handoffContext(file) {
  try {
    const content = fs.readFileSync(file, "utf8").slice(0, 12000);
    return `Brain Muscle handoff를 새 세션의 작업 맥락으로 사용하세요. 원래 사용자 요구와 대조해 확인한 뒤 진행하세요.\n파일: ${file}\n\n${content}`;
  } catch {
    return `Brain Muscle handoff 파일을 확인하세요: ${file}`;
  }
}

const MAX_SUBMITTED_PROMPT_CHARS = 16_384;

function serializeSubmittedPrompt(prompt) {
  const redacted = prompt
    .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{12,}|xox[baprs]-[A-Za-z0-9-]{12,}|AKIA[0-9A-Z]{12,})\b/g, "[REDACTED_TOKEN]")
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~-]+/gi, "$1[REDACTED]")
    .replace(/(password|passwd|secret|api[_ -]?key)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]");
  const clipped = redacted.length > MAX_SUBMITTED_PROMPT_CHARS;
  const value = clipped ? `${redacted.slice(0, MAX_SUBMITTED_PROMPT_CHARS)}\n[brain-muscle: prompt truncated]` : redacted;
  return JSON.stringify(value);
}

function canForwardSubmittedPrompt(prompt) {
  if (!prompt) return true;
  if (prompt.length > MAX_SUBMITTED_PROMPT_CHARS) return false;
  return !/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{12,}|xox[baprs]-[A-Za-z0-9-]{12,}|AKIA[0-9A-Z]{12,})\b|\bBearer\s+[A-Za-z0-9._~-]+|(?:password|passwd|secret|api[_ -]?key)\s*[:=]\s*[^\s,;]+/i.test(prompt);
}

function handoffContainsPrompt(handoff, prompt) {
  if (!handoff || !prompt) return false;
  try {
    const content = readBoundedHandoff(handoff).toString("utf8");
    const markers = [...content.matchAll(/<!-- brain-muscle:prompt:start -->\r?\n([\s\S]*?)\r?\n<!-- brain-muscle:prompt:end -->/g)];
    return markers.length === 1 ? JSON.parse(markers[0][1]) === prompt : false;
  } catch { return false; }
}

function readBoundedHandoff(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error("handoff snapshot이 1MiB 제한을 초과했습니다");
    const content = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < content.length) {
      const read = fs.readSync(fd, content, offset, content.length - offset, offset);
      if (read <= 0) throw new Error("handoff snapshot을 끝까지 읽지 못했습니다");
      offset += read;
    }
    return content;
  } finally { fs.closeSync(fd); }
}

function writeObservation(cwd, sessionId, usage, excerpt, submittedPrompt = "") {
  const dir = localBrainDir(cwd);
  if (!dir) return null;
  const file = handoffPath(cwd, sessionId);
  if (!file) return null;
  const start = "<!-- brain-muscle:observation:start -->";
  const end = "<!-- brain-muscle:observation:end -->";
  const block = `${start}\n## 최신 관측\n- provider: codex\n- session: ${sessionId}\n- context: ${usage.percentage}% (${usage.used}/${usage.window})\n- observed: ${new Date().toISOString()}\n${end}`;
  const contextStart = "<!-- brain-muscle:context:start -->";
  const contextEnd = "<!-- brain-muscle:context:end -->";
  const excerptStart = "<!-- brain-muscle:excerpt:start -->";
  const excerptEnd = "<!-- brain-muscle:excerpt:end -->";
  const promptStart = "<!-- brain-muscle:prompt:start -->";
  const promptEnd = "<!-- brain-muscle:prompt:end -->";
  const safeExcerpt = submittedPrompt.length > 1000 ? [] : [...excerpt];
  if (safeExcerpt.length > 0) {
    const target = `user: ${submittedPrompt}`;
    const index = safeExcerpt.findLastIndex((line) => line === target);
    if (index >= 0) safeExcerpt.splice(index, 1);
  }
  const goal = safeExcerpt.find((line) => line.startsWith("user: "))?.slice(6) ?? "자동 추출되지 않음";
  const progress = [...safeExcerpt].reverse().find((line) => line.startsWith("assistant: "))?.slice(10) ?? "자동 추출되지 않음";
  const promptLine = "";
  const promptBlock = submittedPrompt ? `\n${promptStart}\n${serializeSubmittedPrompt(submittedPrompt)}\n${promptEnd}` : "";
  const context = `${contextStart}\n## 자동 추출 문맥(후보)\n- 목표 후보: ${goal}\n- 최근 진행 후보: ${progress}${promptLine}\n- 다음 작업: 원래 사용자 요구와 현재 변경을 대조해 미완료 작업을 확정${promptBlock}\n${contextEnd}`;
  const excerptBlock = `${excerptStart}\n## 최근 세션 기록(자동 추출, 참고용)\n${safeExcerpt.length ? safeExcerpt.map((line) => `- ${line}`).join("\n") : "- 기록된 텍스트 없음"}\n${excerptEnd}`;
  if (fs.existsSync(file)) {
    const existing = fs.readFileSync(file, "utf8");
    // 사용자가 만든 파일은 절대 덮어쓰거나 중단 알림의 근거로 사용하지 않는다.
    if (!existing.includes("<!-- brain-muscle:auto-handoff -->")) return null;
    let updated = existing.includes(start) && existing.includes(end)
      ? existing.slice(0, existing.indexOf(start)) + block + existing.slice(existing.indexOf(end) + end.length)
      : `${existing.trimEnd()}\n\n${block}\n`;
    if (!updated.includes(excerptStart)) {
      const oldStart = updated.indexOf("## 최근 세션 기록");
      const oldEnd = updated.indexOf("\n## ", oldStart + 1);
      if (oldStart >= 0 && oldEnd > oldStart) updated = updated.slice(0, oldStart) + updated.slice(oldEnd + 1);
    }
    updated = updated.includes(contextStart) && updated.includes(contextEnd)
      ? updated.slice(0, updated.indexOf(contextStart)) + context + updated.slice(updated.indexOf(contextEnd) + contextEnd.length)
      : `${updated.trimEnd()}\n\n${context}\n`;
    updated = updated.includes(excerptStart) && updated.includes(excerptEnd)
      ? updated.slice(0, updated.indexOf(excerptStart)) + excerptBlock + updated.slice(updated.indexOf(excerptEnd) + excerptEnd.length)
      : `${updated.trimEnd()}\n\n${excerptBlock}\n`;
    if (!atomicWrite(file, updated)) return null;
    return file;
  }
  if (!atomicWrite(file, ["# Brain Muscle 자동 인계", "<!-- brain-muscle:auto-handoff -->", context, "", block, "", "> Codex hook이 만든 참고용 초안입니다. 새 세션에서 내용을 확인하세요.", "", excerptBlock, ""].join("\n"))) return null;
  return file;
}

function atomicWrite(target, content) {
  const temp = `${target}.tmp.${crypto.randomBytes(6).toString("hex")}`;
  try {
    fs.writeFileSync(temp, content, { encoding: "utf8", flag: "wx" });
    fs.renameSync(temp, target);
    return true;
  } catch { try { fs.rmSync(temp, { force: true }); } catch {} return false; }
}

function runnerLockPath(cwd) {
  const dir = localBrainDir(cwd);
  return dir ? path.join(dir, "runner.lock") : null;
}
function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}
function activeRunner(lockPath) {
  try {
    const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    if (!lock || typeof lock.nonce !== "string" || typeof lock.provider !== "string" || typeof lock.state !== "string") return { state: "uncertain" };
    const age = Date.now() - Date.parse(lock.started_at);
    if (lock.state === "uncertain") return lock;
    if (lock.state === "running" && processAlive(lock.pid)) return lock;
    if (lock.state === "starting" && Number.isFinite(age) && age >= 0 && age < 60_000) return lock;
    // 후손 프로세스와 PID 재사용을 판정할 수 없으므로 자동 복구하지 않는다.
    return lock;
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    return { state: "uncertain" };
  }
}
function writeRunnerHookStatus(lockPath, lock, status, extra = {}) {
  const target = path.join(path.dirname(lockPath), `run-${lock.nonce}.json`);
  const payload = { provider: lock.provider, nonce: lock.nonce, handoff: lock.handoff, snapshot: lock.snapshot,
    snapshot_sha256: lock.snapshot_sha256, cwd: lock.cwd, status, started_at: lock.started_at,
    observed_at: new Date().toISOString(), ...extra };
  const temp = `${target}.${lock.nonce}.hook.tmp`;
  try { fs.writeFileSync(temp, JSON.stringify(payload, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 }); fs.renameSync(temp, target); }
  catch { try { fs.rmSync(temp, { force: true }); } catch {} }
}
function startRunner(cwd, handoff, sessionId, submittedPrompt) {
  if (process.env.BM_RUNNER_CHILD === "1") return "active";
  const lockPath = runnerLockPath(cwd);
  if (!lockPath) return "failed";
  if (activeRunner(lockPath)) return "active";
  const nonce = crypto.randomUUID();
  let snapshot;
  let snapshotSha256;
  let snapshotCreated = false;
  let childStarted = false;
  try {
    const source = readBoundedHandoff(handoff);
    const text = source.toString("utf8");
    const markers = [...text.matchAll(/<!-- brain-muscle:prompt:start -->\r?\n([\s\S]*?)\r?\n<!-- brain-muscle:prompt:end -->/g)];
    if (markers.length !== 1 || JSON.parse(markers[0][1]) !== submittedPrompt) throw new Error("handoff 원문 검증 실패");
    snapshot = path.join(path.dirname(handoff), `runner-handoff-${nonce}.md`);
    fs.writeFileSync(snapshot, source, { flag: "wx" });
    snapshotCreated = true;
    snapshotSha256 = crypto.createHash("sha256").update(source).digest("hex");
  } catch { return "failed"; }
  const lock = { nonce, provider: "codex", handoff: path.resolve(snapshot), snapshot: path.resolve(snapshot), snapshot_sha256: snapshotSha256, cwd: path.resolve(cwd), pid: process.pid, state: "starting", started_at: new Date().toISOString(), source_session_id: sessionId };
  try {
    const tempLock = `${lockPath}.${nonce}.tmp`;
    fs.writeFileSync(tempLock, JSON.stringify(lock) + "\n", { encoding: "utf8", flag: "wx" });
    try { fs.linkSync(tempLock, lockPath); fs.unlinkSync(tempLock); } catch (error) { try { fs.rmSync(tempLock, { force: true }); } catch {} throw error; }
    const runStatus = path.join(path.dirname(lockPath), `run-${nonce}.json`);
    const statusTemp = `${runStatus}.${nonce}.tmp`;
    fs.writeFileSync(statusTemp, JSON.stringify({ provider: lock.provider, nonce: lock.nonce, handoff: lock.handoff, snapshot: lock.snapshot, snapshot_sha256: lock.snapshot_sha256, cwd: lock.cwd, status: "starting", started_at: lock.started_at, observed_at: new Date().toISOString() }, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 });
    fs.renameSync(statusTemp, runStatus);
    const runner = path.join(path.dirname(fileURLToPath(import.meta.url)), "codex-session-runner.mjs");
    if (!fs.existsSync(runner)) throw new Error("runner 파일이 설치되지 않았습니다");
    const childEnv = { ...process.env };
    // 인증·권한 환경변수는 유지하고, 외부 라우팅 변수만 child에 상속하지 않는다.
    for (const key of ["BM_ROUTING_APPLY", "BM_ROUTING_MODE", "BM_CODEX_MODEL", "BM_CODEX_EFFORT", "BM_CODEX_MODEL_TIER", "BM_CODEX_MODEL_CONFIRMED"]) delete childEnv[key];
    const child = spawn(process.execPath, [runner], { cwd, detached: true, stdio: "ignore", windowsHide: true,
      env: { ...childEnv, BM_RUNNER_PROVIDER: "codex", BM_RUNNER_CWD: cwd, BM_RUNNER_HANDOFF: snapshot, BM_RUNNER_SNAPSHOT_SHA256: snapshotSha256,
        BM_RUNNER_NONCE: nonce, BM_RUNNER_LOCK: lockPath, BM_RUNNER_SOURCE_SESSION: sessionId ?? "", BM_RUNNER_CHILD: "1" } });
    childStarted = true;
    child.once("error", (error) => writeRunnerHookStatus(lockPath, lock, "failed", {
      error: `runner 시작 실패: ${error.message}`,
      recovery: `프로세스와 후손 종료를 확인한 뒤 runner.lock을 수동 해제하세요. node dist/cli.js recover ${nonce}`,
    }));
    child.once("spawn", () => writeRunnerHookStatus(lockPath, lock, "running", { child_pid: child.pid ?? null }));
    child.unref();
    return `started:${nonce}`;
  } catch {
    if (snapshotCreated && !childStarted) { try { fs.rmSync(snapshot, { force: true }); } catch {} }
    try { const current = JSON.parse(fs.readFileSync(lockPath, "utf8")); if (current.nonce === nonce) fs.unlinkSync(lockPath); } catch { /* unknown owner remains protected */ }
    try {
      const runStatus = path.join(path.dirname(lockPath), `run-${nonce}.json`);
      const current = JSON.parse(fs.readFileSync(runStatus, "utf8"));
      if (current.nonce === nonce) fs.unlinkSync(runStatus);
    } catch { /* preserve uncertain status */ }
    return "failed";
  }
}

function main() {
  const event = process.argv[2] ?? "stop";
  debugCode(`start_${event}`);
  const data = readInput();
  debugCode(typeof data.session_id === "string" && typeof data.cwd === "string" ? "input_valid" : "input_invalid");
  if (data.stop_hook_active === true) return;
  const cwd = typeof data.cwd === "string" ? data.cwd : process.cwd();
  const sessionId = typeof data.session_id === "string" ? data.session_id : null;
  const submittedPrompt = typeof data.prompt === "string" ? data.prompt : "";
  // 상태 기록 실패는 호스트 훅 동작을 막지 않는다.
  // OS 배타 락/ACL/heartbeat의 실제 호스트 검증 전에는 상태 내보내기를 활성화하지 않는다.
  const stateExportEnabled = false;
  if (stateExportEnabled && sessionId && event === "session_end") {
    try { endCodexState(sessionId, cwd); } catch { /* fail-open */ }
    return;
  }
  if (event === "user_prompt_submit" && process.env.BM_RUNNER_CHILD !== "1") {
    const lockPath = runnerLockPath(cwd);
    if (lockPath && activeRunner(lockPath)) {
      process.stdout.write(JSON.stringify({ decision: "block", reason: "Brain Muscle가 같은 프로젝트에서 handoff 후속 작업을 실행 중입니다. runner 상태와 로그를 확인한 뒤 다시 입력하세요." }) + "\n");
      return;
    }
  }
  if (event === "session_start") {
    if (stateExportEnabled && sessionId) { try { observeCodexState(sessionId, cwd); } catch { /* fail-open */ } }
    const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    writeSetupNotice(pluginRoot);
    const requested = typeof data.handoff_file === "string" ? data.handoff_file : process.env.BM_HANDOFF_FILE;
    const file = latestHandoff(cwd, requested, sessionId);
    if (file) process.stdout.write(`${handoffContext(file)}\n`);
    return;
  }
  if (!sessionId) return;
  const transcriptPath = typeof data.transcript_path === "string" ? data.transcript_path : null;
  const record = matchingSessions(sessionId, cwd, transcriptPath)[0];
  if (!record) { debugCode("record_missing"); return; }
  const usage = usageFor(record);
  if (stateExportEnabled) { try { observeCodexState(sessionId, cwd, usage); } catch { /* fail-open */ } }
  if (!usage) { debugCode("usage_invalid"); return; }
  const configuredThreshold = Number(process.env.BM_CONTEXT_THRESHOLD ?? "80");
  const threshold = Number.isFinite(configuredThreshold) && configuredThreshold > 0 && configuredThreshold < 100
    ? configuredThreshold : 80;
  if (usage.percentage < threshold) { debugCode("below_threshold"); return; }
  if (process.env.BM_AUTO_RUNNER !== "1") { debugCode("handoff_disabled"); return; }
  let file = null;
  try { file = writeObservation(cwd, sessionId, usage, record.excerpt, submittedPrompt); } catch { /* hook must fail-open */ }
  if (!file) { debugCode("handoff_write_failed"); return; }
  debugCode("handoff_written");
  const promptSafe = event === "user_prompt_submit" && submittedPrompt.length > 0
    && canForwardSubmittedPrompt(submittedPrompt) && handoffContainsPrompt(file, submittedPrompt);
  const runner = process.env.BM_RUNNER_CHILD === "1" ? "child-skipped"
    : process.env.BM_AUTO_RUNNER === "1" && promptSafe ? startRunner(cwd, file, sessionId, submittedPrompt) : "disabled";
  const runnerNonce = runner.startsWith("started:") ? runner.slice("started:".length) : null;
  const runnerLabel = runnerNonce ? "started" : runner;
  const recovery = runnerNonce ? ` nonce=${runnerNonce}; 실패 시 'node dist/cli.js recover ${runnerNonce}'` : "";
  if (process.env.BM_RUNNER_CHILD !== "1" && event === "user_prompt_submit" && (runnerLabel === "started" || runner === "active")) {
    process.stdout.write(JSON.stringify({ decision: "block", reason: `[brain-muscle] ctx ${usage.percentage}% — handoff runner가 실행 중입니다: ${file}.${recovery}` }) + "\n");
    return;
  }
  if (event === "stop") {
    // 근사 사용량만으로 현재 작업을 강제 중단하지 않는다. 알림만 추가한다.
    process.stdout.write(JSON.stringify({
      continue: true,
      systemMessage: `Brain Muscle: 컨텍스트 ${usage.percentage}% — handoff runner=${runner}.\n${file}`,
    }) + "\n");
    return;
  }
  process.stderr.write(`[brain-muscle] ctx ${usage.percentage}% — handoff 초안: ${file}\n`);
  if (event === "user_prompt_submit") process.stderr.write(`[brain-muscle] ctx ${usage.percentage}% — handoff 초안을 만들었습니다: ${file}\n자동 세션 전환은 하지 않습니다. 현재 작업을 마친 뒤 새 세션에서 이 파일을 확인하세요.\n`);
}

try {
  main();
} catch (error) {
  debugCode("hook_error");
  process.stderr.write(`[brain-muscle] Codex hook 내부 오류: ${error instanceof Error ? error.message : String(error)}\n`);
  // 훅은 보조 기능이므로 호스트 세션을 실패시키지 않는다.
}
