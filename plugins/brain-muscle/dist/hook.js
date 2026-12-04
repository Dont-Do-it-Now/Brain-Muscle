#!/usr/bin/env node
// Claude Code hook 연동 (STATUS_PROTOCOL.md, P6)
// PreToolUse/PostToolUse hook으로 실행 — stdout에 상태 context 출력
// Claude Code가 이를 `additional context`로 삽입함 (입력 교체 불가 — P0 판정)
import { listStates, writeState, newState, touchState } from "./state.js";
import { getPolicy } from "./policy.js";
import { readClaudeHookUsage, readClaudeNativeUsage } from "./session-usage.js";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
export function buildHookOutput(eventName, context) {
    if (eventName === "PreToolUse") {
        return JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: context } }) + "\n";
    }
    return context + "\n";
}
function formatStateContext(state) {
    const policy = getPolicy(state.mode);
    const lines = [
        `[brain-muscle] mode=${state.mode}(${policy.label}) status=${state.status}`,
        `  resume=${state.resume.enabled ? "ON" : "OFF"}[${state.resume.scope}]`,
    ];
    if (state.resume.enabled && state.resume.retry_at) {
        lines.push(`  retry_at=${state.resume.retry_at}`);
    }
    if (state.model.actual) {
        lines.push(`  model.actual=${state.model.actual}`);
    }
    if (state.context.original_tokens != null && state.context.submitted_tokens != null) {
        const ratio = ((state.context.original_tokens - state.context.submitted_tokens) / state.context.original_tokens * 100).toFixed(1);
        lines.push(`  ctx=${state.context.submitted_tokens}/${state.context.original_tokens}tok(${ratio}% saved,${state.context.measurement})`);
    }
    if (state.context.used_tokens != null || state.context.window_tokens != null || state.context.used_percentage != null) {
        lines.push(`  ctx.used=${state.context.used_tokens ?? "unknown"}/${state.context.window_tokens ?? "unknown"}tok(${state.context.used_percentage ?? "unknown"}%,${state.context.measurement},${state.context.source_session_id ?? "unknown"})`);
    }
    return lines.join("\n");
}
function threshold() {
    const value = Number(process.env.BM_CONTEXT_THRESHOLD ?? "80");
    return Number.isFinite(value) && value > 0 && value < 100 ? value : 80;
}
function canonicalCwdHash(cwd) {
    try {
        const real = fs.realpathSync.native(cwd);
        const canonical = process.platform === "win32" ? real.toLowerCase() : real;
        return crypto.createHash("sha256").update(canonical, "utf8").digest("hex");
    }
    catch {
        return null;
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
    if (!prompt)
        return true;
    if (prompt.length > MAX_SUBMITTED_PROMPT_CHARS)
        return false;
    return !/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{12,}|xox[baprs]-[A-Za-z0-9-]{12,}|AKIA[0-9A-Z]{12,})\b|\bBearer\s+[A-Za-z0-9._~-]+|(?:password|passwd|secret|api[_ -]?key)\s*[:=]\s*[^\s,;]+/i.test(prompt);
}
function handoffContainsPrompt(handoff, prompt) {
    if (!handoff || !prompt)
        return false;
    try {
        const content = readBoundedHandoff(handoff).toString("utf8");
        const markers = [...content.matchAll(/<!-- brain-muscle:prompt:start -->\r?\n([\s\S]*?)\r?\n<!-- brain-muscle:prompt:end -->/g)];
        return markers.length === 1 ? JSON.parse(markers[0][1]) === prompt : false;
    }
    catch {
        return false;
    }
}
function readBoundedHandoff(file) {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.size > 1024 * 1024)
            throw new Error("handoff snapshot이 1MiB 제한을 초과했습니다");
        const content = Buffer.alloc(stat.size);
        let offset = 0;
        while (offset < content.length) {
            const read = fs.readSync(fd, content, offset, content.length - offset, offset);
            if (read <= 0)
                throw new Error("handoff snapshot을 끝까지 읽지 못했습니다");
            offset += read;
        }
        return content;
    }
    finally {
        fs.closeSync(fd);
    }
}
const MAX_HOOK_INPUT_BYTES = 1024 * 1024;
function parsedHookInput(raw) {
    try {
        const value = JSON.parse(raw);
        return value !== null && typeof value === "object" && !Array.isArray(value)
            ? value
            : {};
    }
    catch {
        return {};
    }
}
async function readInput() {
    const chunks = [];
    let total = 0;
    try {
        for await (const chunk of process.stdin) {
            const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            total += value.byteLength;
            if (total > MAX_HOOK_INPUT_BYTES)
                return {};
            chunks.push(value);
        }
    }
    catch {
        return {};
    }
    const raw = Buffer.concat(chunks).toString("utf8");
    if (!raw.trim())
        return {};
    return parsedHookInput(raw);
}
function writeAutoHandoff(usage, cwd, submittedPrompt = "") {
    const dir = localBrainDir(cwd);
    if (!dir)
        return null;
    const safeId = usage.sessionId.replace(/[^a-zA-Z0-9._-]/g, "_");
    const target = path.join(dir, `handoff-${safeId}.md`);
    const start = "<!-- brain-muscle:observation:start -->";
    const end = "<!-- brain-muscle:observation:end -->";
    const block = `${start}\n## 최신 관측\n- context: ${usage.percentage ?? "unknown"}% (${usage.usedTokens ?? "unknown"}/${usage.contextWindow ?? "unknown"})\n- observed: ${usage.observedAt}\n${end}`;
    const contextStart = "<!-- brain-muscle:context:start -->";
    const contextEnd = "<!-- brain-muscle:context:end -->";
    const excerptStart = "<!-- brain-muscle:excerpt:start -->";
    const excerptEnd = "<!-- brain-muscle:excerpt:end -->";
    const promptStart = "<!-- brain-muscle:prompt:start -->";
    const promptEnd = "<!-- brain-muscle:prompt:end -->";
    const promptLine = "";
    const promptBlock = submittedPrompt ? `\n${promptStart}\n${serializeSubmittedPrompt(submittedPrompt)}\n${promptEnd}` : "";
    const excerpt = submittedPrompt.length > 1000 ? [] : [...(usage.excerpt ?? [])];
    if (excerpt.length > 0) {
        const target = `user: ${submittedPrompt}`;
        let index = -1;
        for (let i = excerpt.length - 1; i >= 0; i--) {
            if (excerpt[i] === target) {
                index = i;
                break;
            }
        }
        if (index >= 0)
            excerpt.splice(index, 1);
    }
    const safeGoal = excerpt.find((line) => line.startsWith("user: "))?.slice(6) ?? "자동 추출되지 않음";
    const safeProgress = [...excerpt].reverse().find((line) => line.startsWith("assistant: "))?.slice(10) ?? "자동 추출되지 않음";
    const contextBlock = `${contextStart}\n## 자동 추출 문맥(후보)\n- 목표 후보: ${safeGoal}\n- 최근 진행 후보: ${safeProgress}${promptLine}\n- 다음 작업: 원래 사용자 요구와 현재 변경을 대조해 미완료 작업을 확정${promptBlock}\n${contextEnd}`;
    const excerptBlock = `${excerptStart}\n## 최근 세션 기록(자동 추출, 참고용)\n${excerpt.length ? excerpt.map((line) => `- ${line.replace(/\r?\n/g, " ")}`).join("\n") : "- 기록된 텍스트 없음"}\n${excerptEnd}`;
    if (fs.existsSync(target)) {
        const existing = fs.readFileSync(target, "utf8");
        if (!existing.includes("<!-- brain-muscle:auto-handoff -->"))
            return null;
        let managed = existing.includes(start) && existing.includes(end)
            ? existing.slice(0, existing.indexOf(start)) + block + existing.slice(existing.indexOf(end) + end.length)
            : `${existing.trimEnd()}\n\n${block}\n`;
        if (!managed.includes(excerptStart)) {
            const oldStart = managed.indexOf("## 최근 세션 기록(자동 추출, 참고용)");
            const oldEnd = managed.indexOf("## 새 세션에서 수행할 일", oldStart + 1);
            if (oldStart >= 0 && oldEnd > oldStart)
                managed = managed.slice(0, oldStart) + managed.slice(oldEnd);
        }
        managed = managed.includes(contextStart) && managed.includes(contextEnd)
            ? managed.slice(0, managed.indexOf(contextStart)) + contextBlock + managed.slice(managed.indexOf(contextEnd) + contextEnd.length)
            : `${managed.trimEnd()}\n\n${contextBlock}\n`;
        managed = managed.includes(excerptStart) && managed.includes(excerptEnd)
            ? managed.slice(0, managed.indexOf(excerptStart)) + excerptBlock + managed.slice(managed.indexOf(excerptEnd) + excerptEnd.length)
            : `${managed.trimEnd()}\n\n${excerptBlock}\n`;
        if (!atomicWrite(target, managed))
            return null;
        return target;
    }
    const text = [
        "# Brain Muscle 자동 인계",
        "<!-- brain-muscle:auto-handoff -->",
        contextBlock,
        "",
        block,
        "",
        "> 컨텍스트 임계치 도달 시 로컬 훅이 만든 초안입니다. 원래 대화의 목표와 완료 내용은 새 세션에서 보완해야 합니다.",
        "",
        `- provider: ${usage.provider}`,
        `- session: ${usage.sessionId}`,
        `- context: ${usage.percentage ?? "unknown"}% (${usage.usedTokens ?? "unknown"}/${usage.contextWindow ?? "unknown"})`,
        `- observed: ${usage.observedAt}`,
        `- source: ${usage.source}`,
        "",
        excerptBlock,
        "",
        "## 새 세션에서 수행할 일",
        "- 원래 사용자 목표와 현재 변경 사항을 확인합니다.",
        "- 이 문서에 목표, 완료 내용, 다음 작업, 제약을 추가합니다.",
        "",
    ].join("\n");
    if (!atomicWrite(target, text))
        return null;
    return target;
}
function atomicWrite(target, content) {
    const temp = `${target}.tmp.${crypto.randomBytes(6).toString("hex")}`;
    try {
        fs.writeFileSync(temp, content, { encoding: "utf8", flag: "wx" });
        fs.renameSync(temp, target);
        return true;
    }
    catch {
        try {
            fs.rmSync(temp, { force: true });
        }
        catch { /* fail-open */ }
        return false;
    }
}
function localBrainDir(cwd) {
    try {
        const root = fs.realpathSync(cwd);
        const dir = path.join(cwd, ".brain-muscle");
        if (fs.existsSync(dir)) {
            if (!fs.statSync(dir).isDirectory())
                return null;
            const realDir = fs.realpathSync(dir);
            return realDir === root || realDir.startsWith(root + path.sep) ? realDir : null;
        }
        fs.mkdirSync(dir, { recursive: true });
        const realDir = fs.realpathSync(dir);
        return realDir === root || realDir.startsWith(root + path.sep) ? realDir : null;
    }
    catch {
        return null;
    }
}
function runnerLockPath(cwd) {
    const dir = localBrainDir(cwd);
    return dir ? path.join(dir, "runner.lock") : null;
}
function processAlive(pid) {
    if (!Number.isInteger(pid) || Number(pid) <= 0)
        return false;
    try {
        process.kill(Number(pid), 0);
        return true;
    }
    catch {
        return false;
    }
}
function activeRunner(lockPath) {
    try {
        const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
        if (!lock || typeof lock.nonce !== "string" || typeof lock.provider !== "string" || typeof lock.state !== "string") {
            return { nonce: "unknown", provider: "unknown", handoff: "", snapshot: "", snapshot_sha256: "", cwd: "", pid: 0, state: "uncertain", started_at: new Date().toISOString() };
        }
        const age = Date.now() - Date.parse(lock.started_at);
        if (lock.state === "uncertain")
            return lock;
        if (lock.state === "running" && processAlive(lock.pid))
            return lock;
        if (lock.state === "starting" && Number.isFinite(age) && age >= 0 && age < 60_000)
            return lock;
        // 소유 프로세스가 죽어도 후손·PID 재사용 여부를 판정할 수 없으므로 자동 복구하지 않는다.
        return lock;
    }
    catch (error) {
        if (error.code === "ENOENT")
            return null;
        return { nonce: "unknown", provider: "unknown", handoff: "", snapshot: "", snapshot_sha256: "", cwd: "", pid: 0, state: "uncertain", started_at: new Date().toISOString() };
    }
}
function writeRunnerHookStatus(lockPath, lock, status, extra = {}) {
    const target = path.join(path.dirname(lockPath), `run-${lock.nonce}.json`);
    const payload = {
        provider: lock.provider, nonce: lock.nonce, handoff: lock.handoff, snapshot: lock.snapshot,
        snapshot_sha256: lock.snapshot_sha256, cwd: lock.cwd, status,
        started_at: lock.started_at, observed_at: new Date().toISOString(), ...extra,
    };
    atomicWrite(target, JSON.stringify(payload, null, 2) + "\n");
}
function startRunner(cwd, handoff, sessionId, submittedPrompt, mode, settings) {
    if (process.env.BM_RUNNER_CHILD === "1")
        return "active";
    const lockPath = runnerLockPath(cwd);
    if (!lockPath)
        return "failed";
    const existing = activeRunner(lockPath);
    if (existing)
        return "active";
    const nonce = crypto.randomUUID();
    let snapshot;
    let snapshotSha256;
    let snapshotCreated = false;
    let childStarted = false;
    try {
        const source = readBoundedHandoff(handoff);
        const text = source.toString("utf8");
        const markers = [...text.matchAll(/<!-- brain-muscle:prompt:start -->\r?\n([\s\S]*?)\r?\n<!-- brain-muscle:prompt:end -->/g)];
        if (markers.length !== 1 || JSON.parse(markers[0][1]) !== submittedPrompt)
            throw new Error("handoff 원문 검증 실패");
        snapshot = path.join(path.dirname(handoff), `runner-handoff-${nonce}.md`);
        fs.writeFileSync(snapshot, source, { flag: "wx" });
        snapshotCreated = true;
        snapshotSha256 = crypto.createHash("sha256").update(source).digest("hex");
    }
    catch {
        return "failed";
    }
    const lock = {
        nonce, provider: "claude", handoff: path.resolve(snapshot), snapshot: path.resolve(snapshot), snapshot_sha256: snapshotSha256, cwd: path.resolve(cwd),
        pid: process.pid, state: "starting", started_at: new Date().toISOString(),
    };
    try {
        const tempLock = `${lockPath}.${nonce}.tmp`;
        fs.writeFileSync(tempLock, JSON.stringify(lock) + "\n", { encoding: "utf8", flag: "wx" });
        try {
            fs.linkSync(tempLock, lockPath);
            fs.unlinkSync(tempLock);
        }
        catch (error) {
            try {
                fs.rmSync(tempLock, { force: true });
            }
            catch { }
            throw error;
        }
        const runStatus = path.join(path.dirname(lockPath), `run-${nonce}.json`);
        const statusTemp = `${runStatus}.${nonce}.tmp`;
        fs.writeFileSync(statusTemp, JSON.stringify({
            provider: lock.provider, nonce: lock.nonce, handoff: lock.handoff, snapshot: lock.snapshot,
            snapshot_sha256: lock.snapshot_sha256, cwd: lock.cwd, status: "starting",
            started_at: lock.started_at, observed_at: new Date().toISOString(),
        }, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 });
        fs.renameSync(statusTemp, runStatus);
        const hookDir = path.dirname(fileURLToPath(import.meta.url));
        const runner = [
            path.resolve(hookDir, "scripts/auto-runner.mjs"),
            path.resolve(hookDir, "../scripts/auto-runner.mjs"),
        ].find((candidate) => {
            try {
                return fs.lstatSync(candidate).isFile();
            }
            catch {
                return false;
            }
        });
        if (!runner)
            throw new Error("runner 파일이 설치되지 않았습니다");
        const child = spawn(process.execPath, [runner], {
            cwd, detached: true, stdio: "ignore", windowsHide: true,
            env: { ...process.env, BM_RUNNER_PROVIDER: "claude", BM_RUNNER_CWD: cwd,
                BM_RUNNER_HANDOFF: snapshot, BM_RUNNER_SNAPSHOT_SHA256: snapshotSha256, BM_RUNNER_NONCE: nonce, BM_RUNNER_LOCK: lockPath,
                BM_RUNNER_SOURCE_SESSION: sessionId ?? "", BM_ROUTING_MODE: String(mode), BM_RUNNER_CHILD: "1",
                BM_SUBAGENT_AUTO_SELECT: settings.subagentAutoSelect ? "1" : "0",
                BM_EFFORT_AUTO_REDUCE: settings.effortAutoReduce ? "1" : "0",
                BM_EXPLICIT_PROMOTION: settings.explicitPromotion ? "1" : "0",
                BM_CONTEXT_MODE: settings.contextMode },
        });
        childStarted = true;
        child.once("error", (error) => {
            writeRunnerHookStatus(lockPath, lock, "failed", {
                error: `runner 시작 실패: ${error.message}`,
                recovery: `프로세스와 후손 종료를 확인한 뒤 runner.lock을 수동 해제하세요. node dist/cli.js recover ${nonce}`,
            });
        });
        child.once("spawn", () => {
            writeRunnerHookStatus(lockPath, lock, "running", { child_pid: child.pid ?? null });
        });
        child.unref();
        return `started:${nonce}`;
    }
    catch {
        if (snapshotCreated && !childStarted) {
            try {
                fs.rmSync(snapshot, { force: true });
            }
            catch { }
        }
        try {
            const current = JSON.parse(fs.readFileSync(lockPath, "utf8"));
            if (current.nonce === nonce)
                fs.unlinkSync(lockPath);
        }
        catch { /* preserve unknown owner */ }
        try {
            const statusPath = path.join(path.dirname(lockPath), `run-${nonce}.json`);
            const current = JSON.parse(fs.readFileSync(statusPath, "utf8"));
            if (current.nonce === nonce)
                fs.unlinkSync(statusPath);
        }
        catch { /* preserve uncertain status */ }
        return "failed";
    }
}
function readBoundHandoff(cwd, sessionId, inputFile) {
    const requested = inputFile ?? process.env.BM_HANDOFF_FILE;
    if (!requested || !path.isAbsolute(cwd))
        return null;
    const target = path.resolve(requested);
    try {
        const root = fs.realpathSync(cwd);
        if (!fs.existsSync(target) || !fs.statSync(target).isFile())
            return null;
        const realTarget = fs.realpathSync(target);
        if (!(realTarget === root || realTarget.startsWith(root + path.sep)))
            return null;
        const markerDir = localBrainDir(cwd);
        if (!markerDir)
            return null;
        const nonce = process.env.BM_HANDOFF_NONCE?.trim();
        const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        if (!nonce || !uuid.test(nonce))
            return null;
        const binding = path.join(markerDir, "bindings", `${nonce}.json`);
        if (!fs.existsSync(binding))
            return null;
        const metadata = JSON.parse(fs.readFileSync(binding, "utf8"));
        if (metadata.nonce !== nonce || metadata.provider !== "claude" || metadata.handoff_path !== realTarget)
            return null;
        if (metadata.expected_session_id !== sessionId)
            return null;
        const content = fs.readFileSync(target, "utf8");
        fs.renameSync(binding, `${binding}.claimed`);
        return content.slice(0, 12000);
    }
    catch {
        return null;
    }
}
async function main() {
    const input = await readInput();
    // Stop 훅이 자체 출력으로 재호출되는 호스트에서는 같은 turn을 반복 처리하지 않는다.
    if (input.stop_hook_active === true)
        return;
    const states = listStates();
    const eventName = typeof input.hook_event_name === "string" ? input.hook_event_name : "";
    const inputSession = typeof input.session_id === "string" ? input.session_id : null;
    const submittedPrompt = typeof input.prompt === "string" ? input.prompt : "";
    // SessionEnd에서는 세션 귀속을 추정하거나 상태를 새로 만들지 않는다.
    // 종료 상태 삭제는 별도의 소유권 검증 경로가 없으므로 수행하지 않는다.
    if (eventName === "SessionEnd")
        return;
    // 기본값은 transcript를 읽지 않는다. 명시 활성화 시에도 native reader가
    // 핸들 기반 검증을 통과한 경우에만 보조 사용량으로 사용한다.
    const candidateUsage = readClaudeHookUsage(input) ??
        (process.env.BM_CLAUDE_NATIVE_TRANSCRIPT === "1" &&
            typeof input.transcript_path === "string" && inputSession
            ? readClaudeNativeUsage(input.transcript_path, inputSession)
            : null);
    const usage = candidateUsage && inputSession && candidateUsage.sessionId !== "unknown" && candidateUsage.sessionId !== inputSession
        ? null
        : candidateUsage;
    let hookCwd = null;
    try {
        if (typeof input.cwd === "string" && path.isAbsolute(input.cwd)
            && fs.existsSync(input.cwd) && fs.statSync(input.cwd).isDirectory())
            hookCwd = input.cwd;
    }
    catch { /* invalid or inaccessible cwd: skip handoff I/O */ }
    // 검증된 작업 폴더에서는 세션 ID가 없어도 병행 runner 충돌을 먼저 차단한다.
    if (eventName === "UserPromptSubmit" && hookCwd && process.env.BM_RUNNER_CHILD !== "1") {
        const lockPath = runnerLockPath(hookCwd);
        if (lockPath && activeRunner(lockPath)) {
            process.stdout.write(JSON.stringify({ decision: "block", reason: "Brain Muscle가 같은 프로젝트에서 handoff 후속 작업을 실행 중입니다. runner 상태와 로그를 확인한 뒤 다시 입력하세요." }) + "\n");
            return;
        }
    }
    // 공식 호스트 세션과 검증된 작업 폴더가 없으면 상태 소유권을 추정하지 않는다.
    if (!inputSession || !hookCwd)
        return;
    const hookCwdHash = canonicalCwdHash(hookCwd);
    if (!hookCwdHash)
        return;
    if (eventName === "SessionStart" && hookCwd) {
        const inputHandoff = typeof input.handoff_file === "string" ? input.handoff_file : undefined;
        const handoff = readBoundHandoff(hookCwd, inputSession, inputHandoff);
        if (handoff) {
            process.stdout.write(`Brain Muscle handoff를 새 세션의 작업 맥락으로 사용하세요. 원래 사용자 요구와 대조해 확인한 뒤 진행하세요.\n\n${handoff}\n`);
        }
    }
    const hostSession = inputSession;
    const matchingStates = hostSession
        ? states.filter((state) => state.provider === "claude-code"
            && state.session_id === hostSession
            && state.cwd_hash === hookCwdHash)
        : [];
    const anySessionStates = hostSession
        ? states.filter((state) => state.provider === "claude-code" && state.session_id === hostSession)
        : [];
    const ambiguousHost = anySessionStates.length > 1;
    let selected = !ambiguousHost && matchingStates.length === 1 ? matchingStates : [];
    let createdForHost = false;
    if (selected.length === 0 && hostSession && !ambiguousHost && anySessionStates.length === 0) {
        const created = newState({ provider: "claude-code", session_id: hostSession, cwd_hash: hookCwdHash });
        writeState(created);
        selected = [created];
        createdForHost = true;
    }
    if (usage) {
        selected = selected.map((state) => {
            const updated = touchState({
                ...state,
                context: {
                    ...state.context,
                    used_tokens: usage.usedTokens,
                    window_tokens: usage.contextWindow,
                    used_percentage: usage.percentage,
                    source_session_id: usage.sessionId,
                    observed_at: usage.observedAt,
                    measurement: usage.measurement === "current" ? "actual" : "estimated",
                },
            });
            writeState(updated);
            return updated;
        });
    }
    const limit = threshold();
    if (usage?.percentage != null && usage.percentage >= limit && hookCwd) {
        const selectedState = !createdForHost && hostSession
            ? selected.filter((state) => state.session_id === hostSession && state.mode_explicit === true).length === 1
                ? selected.find((state) => state.session_id === hostSession && state.mode_explicit === true) ?? null
                : null
            : null;
        const settings = {
            handoffEnabled: selectedState?.settings?.handoffEnabled ?? true,
            subagentAutoSelect: selectedState?.settings?.subagentAutoSelect ?? false,
            effortAutoReduce: selectedState?.settings?.effortAutoReduce ?? false,
            explicitPromotion: selectedState?.settings?.explicitPromotion ?? false,
            contextMode: selectedState?.settings?.contextMode ?? "auto",
        };
        let handoff = null;
        try {
            if (settings.handoffEnabled)
                handoff = writeAutoHandoff(usage, hookCwd, submittedPrompt);
        }
        catch { /* hook must fail-open */ }
        const promptSafe = eventName === "UserPromptSubmit" && submittedPrompt.length > 0
            && canForwardSubmittedPrompt(submittedPrompt) && handoffContainsPrompt(handoff, submittedPrompt);
        const runner = process.env.BM_RUNNER_CHILD === "1" ? "child-skipped"
            : process.env.BM_AUTO_RUNNER === "1" ? (handoff && eventName === "UserPromptSubmit" && promptSafe
                && selectedState ? startRunner(hookCwd, handoff, inputSession, submittedPrompt, selectedState.mode, settings) : "not-started")
                : "disabled";
        const runnerNonce = runner.startsWith("started:") ? runner.slice("started:".length) : null;
        const runnerLabel = runnerNonce ? "started" : runner;
        const recovery = runnerNonce ? ` nonce=${runnerNonce}; 실패 시 'node dist/cli.js recover ${runnerNonce}'` : "";
        const notice = `[brain-muscle] ctx=${usage.percentage}% (threshold=${limit}%) — handoff=${handoff ?? "생성 실패"}, runner=${runnerLabel}.${recovery}\n`;
        if (process.env.BM_RUNNER_CHILD !== "1" && eventName === "UserPromptSubmit" && (runner === "active" || runnerLabel === "started")) {
            process.stdout.write(JSON.stringify({ decision: "block", reason: notice.trim() }) + "\n");
            return;
        }
        // Stop 훅의 stdout은 호스트별로 중단 피드백으로 해석될 수 있으므로 stderr만 사용한다.
        if (eventName === "Stop")
            process.stderr.write(notice);
        else
            process.stdout.write(notice);
    }
    if (selected.length === 0)
        return; // 귀속 가능한 활성 세션 없음
    // Stop 훅에서는 상태를 추가 컨텍스트로 재주입하지 않는다.
    // PreToolUse는 JSON hookSpecificOutput.additionalContext 형식만 모델 요청에 포함된다.
    if (eventName !== "Stop") {
        const context = selected.map(formatStateContext).join("\n---\n");
        process.stdout.write(buildHookOutput(eventName, context));
    }
}
void main().catch((error) => {
    process.stderr.write(`[brain-muscle] hook 내부 오류: ${error instanceof Error ? error.message : String(error)}\n`);
    // 훅은 보조 기능이므로 호스트 세션을 실패시키지 않는다.
});
