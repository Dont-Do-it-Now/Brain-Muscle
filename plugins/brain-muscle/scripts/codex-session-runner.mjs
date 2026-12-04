#!/usr/bin/env node
// One-shot Codex handoff runner. User config and permissions are inherited unchanged.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { runnerModelOptions } from "./runner-model-options.mjs";

const cwd = process.env.BM_RUNNER_CWD;
const handoff = process.env.BM_RUNNER_HANDOFF;
const snapshotSha256 = process.env.BM_RUNNER_SNAPSHOT_SHA256;
const nonce = process.env.BM_RUNNER_NONCE;
const lockPath = process.env.BM_RUNNER_LOCK;
const startedAt = Date.now();
let childStarted = false;
let ioFailed = false;
const MAX_HANDOFF_BYTES = 1024 * 1024;

function readHandoffPrompt(file) {
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
  const fd = fs.openSync(file, flags);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_HANDOFF_BYTES) throw new Error("handoff 파일이 없거나 1MiB 제한을 초과했습니다");
    const content = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < content.length) {
      const read = fs.readSync(fd, content, offset, content.length - offset, offset);
      if (read <= 0) throw new Error("handoff 파일을 끝까지 읽지 못했습니다");
      offset += read;
    }
    const text = content.toString("utf8");
    const expectedHash = process.env.BM_RUNNER_SNAPSHOT_SHA256;
    if (!expectedHash || crypto.createHash("sha256").update(content).digest("hex") !== expectedHash) throw new Error("runner snapshot 해시가 일치하지 않습니다");
    const promptPattern = /<!-- brain-muscle:prompt:start -->\r?\n([\s\S]*?)\r?\n<!-- brain-muscle:prompt:end -->/g;
    const markers = [...text.matchAll(promptPattern)];
    if (markers.length !== 1) throw new Error("handoff 원문 필드가 없거나 중복되었습니다");
    let originalPrompt;
    try {
      const decoded = JSON.parse(markers[0][1]);
      if (typeof decoded !== "string") throw new Error("prompt field is not a string");
      originalPrompt = decoded;
    } catch { throw new Error("handoff 원문 필드가 유효한 JSON이 아닙니다"); }
    const body = text.slice(0, markers[0].index) + text.slice(markers[0].index + markers[0][0].length);
    const prefix = Buffer.from("Brain Muscle handoff입니다. 원래 사용자 요구와 제약을 유지하고 이 작업을 이어서 처리하세요.\n\n", "utf8");
    const exact = Buffer.from(`\n\n원래 사용자 요청(복원 원문):\n${originalPrompt}\n`, "utf8");
    return Buffer.concat([prefix, Buffer.from(body, "utf8"), exact]);
  } finally {
    fs.closeSync(fd);
  }
}

function status(status, extra = {}) {
  try {
    const dir = path.dirname(lockPath);
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, `run-${nonce}.json`);
    const temp = `${target}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(temp, JSON.stringify({ provider: "codex", nonce, handoff, snapshot: handoff, snapshot_sha256: snapshotSha256 ?? null, cwd, status, observed_at: new Date().toISOString(), ...extra }, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 });
    fs.renameSync(temp, target);
  } catch { /* 상태 기록은 best effort */ }
}
function ownerLock() {
  try {
    const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    return lock.nonce === nonce && lock.provider === "codex";
  } catch { return false; }
}
function fail(message) {
  if (!childStarted && ownerLock()) {
    try { fs.unlinkSync(lockPath); } catch { /* ownership changed */ }
  } else {
    status("uncertain", { error: message, recovery: "프로세스와 후손 종료를 확인한 뒤 runner.lock을 수동 해제하세요." });
  }
  process.stderr.write(`[brain-muscle] runner 실패: ${message}\n`);
  process.exitCode = 1;
}
function openLog(file) {
  const fd = fs.openSync(file, "wx", 0o600);
  return fs.createWriteStream(null, { fd, autoClose: true });
}
function pipeBounded(stream, output) {
  const max = 1024 * 1024;
  let size = 0; let truncated = false;
  output.on("error", (error) => {
    ioFailed = true;
    status("uncertain", { error: `로그 기록 실패: ${error.message}`, recovery: "프로세스와 후손 종료를 확인한 뒤 runner.lock을 수동 해제하세요." });
    stream.resume();
    process.exitCode = 1;
  });
  stream.on("data", (chunk) => {
    if (size >= max) { truncated = true; return; }
    const part = chunk.subarray(0, max - size);
    if (!output.write(part)) {
      stream.pause();
      output.once("drain", () => stream.resume());
    }
    size += part.length;
    if (part.length < chunk.length) truncated = true;
  });
  stream.on("error", (error) => {
    ioFailed = true;
    status("uncertain", { error: `CLI 출력 스트림 오류: ${error.message}`, recovery: "프로세스와 후손 종료를 확인한 뒤 runner.lock을 수동 해제하세요." });
    output.destroy();
    process.exitCode = 1;
  });
  stream.on("end", () => { if (truncated) output.write("\n[brain-muscle] log truncated at 1 MiB\n"); output.end(); });
}
function resolveCodex(args = ["exec", "-"]) {
  if (process.platform !== "win32") return { command: "codex", args, shell: false };
  const dirs = (process.env.Path ?? process.env.PATH ?? "").split(";").map((v) => v.trim()).filter(Boolean);
  for (const dir of dirs) for (const ext of [".exe", ".com", ".cmd", ".bat"]) {
    const file = path.join(dir, `codex${ext}`);
    try { if (!fs.statSync(file).isFile()) continue;
      if (ext === ".cmd" || ext === ".bat") {
        if (/[%!^&|<>()]/.test(file)) return null;
        return { command: process.env.ComSpec ?? "cmd.exe", args: ["/d", "/s", "/c", [`"${file}"`, ...args].join(" ")], shell: false };
      }
      return { command: file, args, shell: false };
    } catch { /* next PATH entry */ }
  }
  return null;
}
function sameLock() {
  try {
    const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    const sameRealPath = (left, right) => {
      const a = fs.realpathSync(left);
      const b = fs.realpathSync(right);
      return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
    };
    return lock.nonce === nonce && lock.provider === "codex"
      && sameRealPath(lock.handoff, handoff)
      && lock.snapshot === lock.handoff && lock.snapshot_sha256 === process.env.BM_RUNNER_SNAPSHOT_SHA256
      && sameRealPath(lock.cwd, cwd);
  } catch { return false; }
}
if (!cwd || !handoff || !nonce || !lockPath || !sameLock()) {
  fail("runner 잠금과 실행 환경이 일치하지 않습니다");
} else {
  try {
    if (!sameLock()) throw new Error("잠금 소유권 확인 실패");
    const handoffPrompt = readHandoffPrompt(handoff);
    const dir = path.dirname(lockPath);
    fs.mkdirSync(dir, { recursive: true });
    const routing = runnerModelOptions("codex");
    const command = resolveCodex(routing.args.length ? routing.args : ["exec", "-"]);
    if (!command) throw new Error("codex 실행 파일을 찾지 못했습니다");
    const stdoutFile = path.join(dir, `run-${nonce}.stdout.log`);
    const stderrFile = path.join(dir, `run-${nonce}.stderr.log`);
    if (fs.existsSync(stdoutFile) || fs.existsSync(stderrFile)) throw new Error("runner 로그 파일이 이미 존재합니다");
    let stdoutLog;
    let stderrLog;
    try {
      stdoutLog = openLog(stdoutFile);
      stderrLog = openLog(stderrFile);
    } catch (error) {
      stdoutLog?.destroy();
      stderrLog?.destroy();
      throw new Error(`로그 파일 준비 실패: ${error.message}`);
    }
    const child = spawn(command.command, command.args, { cwd, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, BM_RUNNER_CHILD: "1" }, shell: command.shell });
    childStarted = true;
    pipeBounded(child.stdout, stdoutLog);
    pipeBounded(child.stderr, stderrLog);
    let stdinErrorRecorded = false;
    child.stdin.once("error", (error) => {
      if (stdinErrorRecorded) return;
      stdinErrorRecorded = true;
      ioFailed = true;
      status("uncertain", { error: `handoff stdin 오류: ${error.message}`, recovery: "프로세스와 후손 종료를 확인한 뒤 runner.lock을 수동 해제하세요." });
      process.exitCode = 1;
    });
    status("running", { child_pid: child.pid ?? null, started_at: new Date(startedAt).toISOString(), routing: routing.routing, requested_model: routing.requestedModel, requested_effort: routing.requestedEffort, actual_model: routing.actualModel, actual_effort: routing.actualEffort, routing_reason: routing.reason ?? null });
    const configuredTimeout = Number(process.env.BM_RUNNER_TIMEOUT_MS ?? 1_800_000);
    const timeoutMs = Number.isFinite(configuredTimeout) ? Math.max(60_000, Math.min(configuredTimeout, 7_200_000)) : 1_800_000;
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      status("uncertain", { error: `timeout after ${timeoutMs}ms`, recovery: "프로세스와 후손 종료를 확인한 뒤 runner.lock을 수동 해제하세요." });
      try { child.kill(); } catch {}
      setTimeout(() => process.exit(1), 10_000).unref();
    }, timeoutMs);
    child.once("error", (error) => { clearTimeout(timeout); fail(error.message); });
    child.once("close", (code, signal) => {
      clearTimeout(timeout);
      const completed = code === 0 && !signal && !timedOut && !ioFailed;
      status("uncertain", {
        exit_code: code,
        signal: signal ?? null,
        completed,
        recovery: "프로세스와 후손 종료를 확인한 뒤 runner.lock을 수동 해제하세요.",
      });
      process.exitCode = completed ? 0 : 1;
    });
    child.stdin.end(handoffPrompt);
  } catch (error) { fail(error.message); }
}
