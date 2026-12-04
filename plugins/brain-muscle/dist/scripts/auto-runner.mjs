#!/usr/bin/env node
// Brain Muscle one-shot handoff runner. It inherits the host CLI's user config;
// no approval, sandbox, or permission flags are added here.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { runnerModelOptions } from "../plugins/brain-muscle/scripts/runner-model-options.mjs";

const provider = process.env.BM_RUNNER_PROVIDER;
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

function fail(message) {
  const owner = lockPath && nonce && (() => {
    try {
      const current = JSON.parse(fs.readFileSync(lockPath, "utf8"));
      return current.nonce === nonce && current.provider === provider;
    } catch { /* fail-open */ }
    return false;
  })();
  if (!childStarted && owner) {
    try { fs.unlinkSync(lockPath); } catch { /* preserve if ownership changed */ }
  } else {
    writeStatus("uncertain", { error: message, recovery: "프로세스와 후손 종료를 확인한 뒤 runner.lock을 수동 해제하세요." });
  }
  process.stderr.write(`[brain-muscle] runner 실패: ${message}\n`);
  process.exitCode = 1;
}

function resolveWindowsCli(command) {
  const entries = (process.env.Path ?? process.env.PATH ?? "")
    .split(";").map((v) => v.trim()).filter(Boolean);
  const extensions = [".exe", ".com", ".cmd", ".bat"];
  for (const entry of entries) {
    const dir = path.resolve(entry);
    for (const ext of extensions) {
      const candidate = path.join(dir, `${command}${ext}`);
      try {
        if (!fs.statSync(candidate).isFile()) continue;
        const viaShell = ext === ".cmd" || ext === ".bat";
        if (viaShell && /[%!^&|<>()]/.test(candidate)) return null;
        return { path: candidate, viaShell };
      } catch { /* next candidate */ }
    }
  }
  return null;
}

function sameLock() {
  try {
    const current = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    return current.nonce === nonce && current.provider === provider
      && fs.realpathSync(current.handoff) === fs.realpathSync(handoff)
      && current.snapshot === current.handoff && current.snapshot_sha256 === process.env.BM_RUNNER_SNAPSHOT_SHA256
      && fs.realpathSync(current.cwd) === fs.realpathSync(cwd);
  } catch { return false; }
}
function cleanupLock() {
  try { const current = JSON.parse(fs.readFileSync(lockPath, "utf8")); if (current.nonce === nonce) fs.unlinkSync(lockPath); } catch { /* already cleaned */ }
}
function markUncertain(reason) {
  // lock은 immutable 소유권 표식으로 유지한다. 상태는 run-<nonce>.json에 기록한다.
}

function writeStatus(status, extra = {}) {
  try {
    const dir = path.dirname(lockPath);
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, `run-${nonce}.json`);
    const temp = `${target}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(temp, JSON.stringify({
      provider, nonce, handoff, snapshot: handoff, snapshot_sha256: snapshotSha256 ?? null, cwd, status, started_at: new Date(startedAt).toISOString(),
      observed_at: new Date().toISOString(), ...extra,
    }, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 });
    fs.renameSync(temp, target);
  } catch { /* status is best effort */ }
}

function openLog(file) {
  const fd = fs.openSync(file, "wx", 0o600);
  return fs.createWriteStream(null, { fd, autoClose: true });
}
function pipeBounded(stream, output) {
  const max = 1024 * 1024;
  let size = 0;
  let truncated = false;
  output.on("error", (error) => {
    ioFailed = true;
    writeStatus("uncertain", { error: `로그 기록 실패: ${error.message}`, recovery: "프로세스와 후손 종료를 확인한 뒤 runner.lock을 수동 해제하세요." });
    stream.resume();
    process.exitCode = 1;
  });
  stream.on("data", (chunk) => {
    if (size >= max) { truncated = true; return; }
    const remaining = max - size;
    const part = chunk.subarray(0, remaining);
    if (!output.write(part)) {
      stream.pause();
      output.once("drain", () => stream.resume());
    }
    size += part.length;
    if (part.length < chunk.length) truncated = true;
  });
  stream.on("error", (error) => {
    ioFailed = true;
    writeStatus("uncertain", { error: `CLI 출력 스트림 오류: ${error.message}`, recovery: "프로세스와 후손 종료를 확인한 뒤 runner.lock을 수동 해제하세요." });
    output.destroy();
    process.exitCode = 1;
  });
  stream.on("end", () => { if (truncated) output.write("\n[brain-muscle] log truncated at 1 MiB\n"); output.end(); });
}

if (!provider || !cwd || !handoff || !nonce || !lockPath || !["claude", "codex"].includes(provider)) {
  fail("runner 환경이 불완전합니다");
} else if (!sameLock()) {
  fail("runner 잠금과 실행 환경이 일치하지 않습니다");
} else {
  try {
    if (!sameLock()) throw new Error("잠금 소유권 확인 실패");
  } catch (error) {
    fail(`잠금 갱신 실패: ${error.message}`);
  }
  if (process.exitCode !== 1) {
    let command = provider;
    const routing = runnerModelOptions(provider);
    let args = provider === "codex" ? (routing.args.length ? routing.args : ["exec", "-"]) : ["-p", ...routing.args];
    if (process.platform === "win32") {
      const resolved = resolveWindowsCli(provider);
      if (!resolved) { fail(`${provider} 실행 파일을 찾지 못했습니다`); }
      else if (resolved.viaShell) {
        command = process.env.ComSpec ?? "cmd.exe";
        args = ["/d", "/s", "/c", [`"${resolved.path}"`, ...args].join(" ")];
      } else {
        command = resolved.path;
      }
    }
    if (process.exitCode !== 1) {
      let handoffPrompt;
      try {
        handoffPrompt = readHandoffPrompt(handoff);
      } catch (error) {
        fail(`handoff 읽기 실패: ${error.message}`);
      }
      if (process.exitCode === 1) {
        // handoff read failed; fail() recorded the owner-safe status.
      } else {
      const logDir = path.dirname(lockPath);
      fs.mkdirSync(logDir, { recursive: true });
      const stdoutFile = path.join(logDir, `run-${nonce}.stdout.log`);
      const stderrFile = path.join(logDir, `run-${nonce}.stderr.log`);
      if (fs.existsSync(stdoutFile) || fs.existsSync(stderrFile)) throw new Error("runner 로그 파일이 이미 존재합니다");
      let stdoutLog;
      let stderrLog;
      try {
        stdoutLog = openLog(stdoutFile);
        stderrLog = openLog(stderrFile);
      } catch (error) {
        stdoutLog?.destroy();
        stderrLog?.destroy();
        fail(`로그 파일 준비 실패: ${error.message}`);
      }
      if (process.exitCode !== 1) {
      const child = spawn(command, args, {
        cwd, stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, BM_RUNNER_CHILD: "1" },
        shell: false,
      });
      childStarted = true;
      pipeBounded(child.stdout, stdoutLog);
      pipeBounded(child.stderr, stderrLog);
      let stdinErrorRecorded = false;
      child.stdin.once("error", (error) => {
        if (stdinErrorRecorded) return;
        stdinErrorRecorded = true;
        ioFailed = true;
        writeStatus("uncertain", { error: `handoff stdin 오류: ${error.message}`, recovery: "프로세스와 후손 종료를 확인한 뒤 runner.lock을 수동 해제하세요." });
        process.exitCode = 1;
      });
      writeStatus("running", { child_pid: child.pid ?? null, routing: routing.routing, requested_model: routing.requestedModel, requested_effort: routing.requestedEffort, actual_model: routing.actualModel, actual_effort: routing.actualEffort, routing_reason: routing.reason ?? null });
      const configuredTimeout = Number(process.env.BM_RUNNER_TIMEOUT_MS ?? 1_800_000);
      const timeoutMs = Number.isFinite(configuredTimeout) ? Math.max(60_000, Math.min(configuredTimeout, 7_200_000)) : 1_800_000;
      let timedOut = false;
      const timeout = setTimeout(() => {
        timedOut = true;
        writeStatus("uncertain", { error: `timeout after ${timeoutMs}ms`, recovery: "프로세스와 후손 종료를 확인한 뒤 runner.lock을 수동 해제하세요." });
        try { child.kill(); } catch {}
        setTimeout(() => process.exit(1), 10_000).unref();
      }, timeoutMs);
      child.once("error", (error) => {
        clearTimeout(timeout);
        writeStatus("failed", { error: error.message });
        fail(error.message);
      });
      child.once("close", (code, signal) => {
        clearTimeout(timeout);
        const completed = code === 0 && !signal && !timedOut && !ioFailed;
        writeStatus("uncertain", {
          exit_code: code,
          signal: signal ?? null,
          completed: completed,
          recovery: "프로세스와 후손 종료를 확인한 뒤 runner.lock을 수동 해제하세요.",
        });
        process.exitCode = completed ? 0 : 1;
      });
      child.stdin.end(handoffPrompt);
      }
      }
    }
  }
}
