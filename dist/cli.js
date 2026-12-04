#!/usr/bin/env node
// bm CLI — 모델 미경유 로컬 명령 처리 (07_LOCAL_CONTROL.md)
import { newState, readState, writeState, listStates, touchState } from "./state.js";
import { parseMode, getPolicy, POLICIES } from "./policy.js";
import { fetchAvailableModels, fetchAntigravityModels, readCodexModels } from "./model-fetcher.js";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { readClaudeUsage, readCodexUsage } from "./session-usage.js";
const INSTANCE_ENV = "BM_INSTANCE_ID";
function resolveWindowsCli(command) {
    const pathEntries = (process.env.Path ?? process.env.PATH ?? "").split(";").filter((entry) => entry.length > 0);
    const extensions = (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD")
        .split(";")
        .map((value) => value.trim().toLowerCase())
        .filter((value) => value === ".exe" || value === ".com" || value === ".cmd" || value === ".bat");
    const seen = new Set();
    for (const entry of pathEntries) {
        const directory = path.resolve(entry);
        if (seen.has(directory.toLowerCase()))
            continue;
        seen.add(directory.toLowerCase());
        for (const extension of extensions) {
            const candidate = path.join(directory, `${command}${extension}`);
            try {
                if (fs.statSync(candidate).isFile()) {
                    const viaShell = extension === ".cmd" || extension === ".bat";
                    if (viaShell && /[%!^&|<>()]/.test(candidate)) {
                        throw new Error(`PATH의 ${extension} 실행 경로에 cmd.exe 메타문자가 포함되어 실행을 거부했습니다: ${candidate}`);
                    }
                    return { path: candidate, viaShell };
                }
            }
            catch { /* try the next PATH candidate */ }
        }
    }
    return null;
}
function getInstance(preferLatestForTui = false) {
    const id = process.env[INSTANCE_ENV];
    if (id) {
        const s = readState(id);
        if (s)
            return s;
        throw new Error(`BM_INSTANCE_ID 대상 상태를 찾을 수 없거나 만료되었습니다: ${id}`);
    }
    // 환경변수가 없을 때만 유효 상태가 정확히 하나인 경우 자동 선택
    const all = listStates();
    if (all.length === 1)
        return all[0];
    if (all.length > 1) {
        if (preferLatestForTui) {
            const latest = [...all].sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))[0];
            if (latest)
                return latest;
        }
        throw new Error("대상 세션이 여러 개입니다. BM_INSTANCE_ID로 대상 instance_id를 지정하세요.");
    }
    // 유효 상태가 없으면 새 상태 생성 (첫 실행)
    const s = newState();
    writeState(s);
    return s;
}
function save(s) {
    const updated = touchState(s);
    writeState(updated);
    return updated;
}
const DEFAULT_SETTINGS = {
    contextMode: "auto",
    handoffEnabled: true,
    subagentAutoSelect: false,
    effortAutoReduce: false,
    explicitPromotion: false,
};
function settingsOf(state) {
    return { ...DEFAULT_SETTINGS, ...(state.settings ?? {}) };
}
function cmdResume(state, arg) {
    switch (arg) {
        case "on": {
            const s = save({ ...state, resume: { ...state.resume, enabled: true } });
            console.log(`resume ON (scope: ${s.resume.scope})`);
            break;
        }
        case "off": {
            save({ ...state, resume: { ...state.resume, enabled: false, retry_at: null } });
            console.log("resume OFF");
            break;
        }
        case "toggle": {
            const next = !state.resume.enabled;
            save({ ...state, resume: { ...state.resume, enabled: next } });
            console.log(`resume ${next ? "ON" : "OFF"}`);
            break;
        }
        case "status": {
            const r = state.resume;
            console.log(`enabled=${r.enabled} scope=${r.scope} retry_at=${r.retry_at ?? "none"}`);
            break;
        }
        case "cancel": {
            save({ ...state, resume: { ...state.resume, enabled: false, retry_at: null } });
            console.log("resume 취소됨");
            break;
        }
        case "now": {
            // quota/권한/예산 우회하지 않음 — 상태를 READY로만 전환
            if (!state.resume.enabled) {
                console.error("resume이 OFF입니다. 먼저 `bm resume on`");
                process.exitCode = 1;
                return;
            }
            save({ ...state, status: "idle", resume: { ...state.resume, retry_at: null } });
            console.log("재개 준비 상태로 전환됨 (quota/권한 조건은 여전히 적용)");
            break;
        }
        default:
            console.error(`알 수 없는 resume 하위 명령: ${arg}`);
            printHelp();
            process.exitCode = 1;
    }
}
function cmdMode(state, arg) {
    const mode = parseMode(arg);
    if (mode === null) {
        console.error(`잘못된 모드: ${arg} (1–5 사이 값 필요)`);
        process.exitCode = 1;
        return;
    }
    save({ ...state, mode, mode_explicit: true });
    const policy = getPolicy(mode);
    console.log(`모드 ${mode} (${policy.label}) 설정됨 — ${policy.description}`);
}
function cmdStatus(state) {
    const policy = getPolicy(state.mode);
    console.log([
        `status   : ${state.status}`,
        `mode     : ${state.mode} (${policy.label})`,
        `resume   : ${state.resume.enabled ? "ON" : "OFF"} [${state.resume.scope}]`,
        `model    : requested=${state.model.requested ?? "none"} actual=${state.model.actual ?? "unknown"}`,
        `context  : used=${state.context.used_tokens ?? "unknown"} window=${state.context.window_tokens ?? "unknown"} percent=${state.context.used_percentage ?? "unknown"} (${state.context.measurement})`,
        `ctx source: ${state.context.source_session_id ?? "unknown"}`,
        `updated  : ${state.updated_at}`,
        `instance : ${state.instance_id}`,
    ].join("\n"));
}
function selectedUsage() {
    const provider = (process.env.BM_PROVIDER ?? "").toLowerCase();
    const transcript = process.env.BM_CLAUDE_TRANSCRIPT;
    if (provider === "claude" || provider === "claude-code") {
        const sessionId = process.env.BM_CLAUDE_SESSION_ID?.trim();
        if (!transcript || !sessionId) {
            console.error("Claude transcript 판독에는 BM_CLAUDE_TRANSCRIPT와 BM_CLAUDE_SESSION_ID를 함께 지정해야 합니다.");
            return null;
        }
        return readClaudeUsage(transcript, sessionId);
    }
    if (provider === "codex")
        return readCodexUsage();
    if (provider) {
        console.error(`알 수 없는 BM_PROVIDER: ${process.env.BM_PROVIDER}`);
        return null;
    }
    if (transcript) {
        console.error("Claude transcript를 읽으려면 BM_PROVIDER=claude를 명시하세요.");
        return null;
    }
    return readCodexUsage();
}
function printUsage(usage) {
    if (!usage) {
        console.log("현재 프로젝트의 활성 세션 사용량을 찾지 못했습니다.");
        return;
    }
    console.log([
        `provider : ${usage.provider}`,
        `session  : ${usage.sessionId}`,
        `current  : ${usage.usedTokens ?? "unknown"} tokens (${usage.measurement})`,
        `window   : ${usage.contextWindow ?? "unknown"}`,
        `percent  : ${usage.percentage == null ? "unknown" : `${usage.percentage}%`}`,
        `total    : ${usage.totalTokens ?? "unknown"} tokens`,
        `observed : ${usage.observedAt}`,
        `source   : ${usage.source}`,
        `selection: ${usage.provider === "codex" && process.env.BM_CODEX_SESSION ? "requested session" : usage.provider === "codex" ? "latest matching session" : "specified transcript (CLI)"}`,
    ].join("\n"));
}
function cmdUsage() {
    const usage = selectedUsage();
    printUsage(usage);
}
function cmdGuard() {
    const raw = Number(process.env.BM_CONTEXT_THRESHOLD ?? "80");
    const limit = Number.isFinite(raw) && raw > 0 && raw < 100 ? raw : 80;
    const usage = selectedUsage();
    if (!usage || usage.percentage == null) {
        console.log("ctx 임계치 판단 불가: 현재 세션의 사용률 또는 컨텍스트 창 크기가 없습니다.");
        return;
    }
    if (usage.percentage < limit) {
        console.log(`ctx ${usage.percentage}% — handoff 임계치 ${limit}% 미만`);
        return;
    }
    console.log(`ctx ${usage.percentage}% — handoff 필요 (임계치 ${limit}% 도달)`);
    const dir = path.join(process.cwd(), ".brain-muscle");
    fs.mkdirSync(dir, { recursive: true });
    const safeId = usage.sessionId.replace(/[^a-zA-Z0-9._-]/g, "_");
    const target = path.join(dir, `handoff-${safeId}.md`);
    const start = "<!-- brain-muscle:observation:start -->";
    const end = "<!-- brain-muscle:observation:end -->";
    const block = `${start}\n## 최신 관측\n- context: ${usage.percentage}% (${usage.usedTokens ?? "unknown"}/${usage.contextWindow ?? "unknown"})\n- observed: ${usage.observedAt}\n${end}`;
    const goal = usage.excerpt?.find((line) => line.startsWith("user: "))?.slice(6) ?? "자동 추출되지 않음";
    const progress = [...(usage.excerpt ?? [])].reverse().find((line) => line.startsWith("assistant: "))?.slice(10) ?? "자동 추출되지 않음";
    const contextStart = "<!-- brain-muscle:context:start -->";
    const contextEnd = "<!-- brain-muscle:context:end -->";
    const contextBlock = `${contextStart}\n## 자동 추출 문맥(후보)\n- 목표 후보: ${goal}\n- 최근 진행 후보: ${progress}\n- 다음 작업: 원래 사용자 요구와 현재 변경을 대조해 미완료 작업을 확정\n${contextEnd}`;
    if (fs.existsSync(target)) {
        const existing = fs.readFileSync(target, "utf8");
        if (existing.includes("<!-- brain-muscle:auto-handoff -->")) {
            let managed = existing.includes(start) && existing.includes(end)
                ? existing.slice(0, existing.indexOf(start)) + block + existing.slice(existing.indexOf(end) + end.length)
                : `${existing.trimEnd()}\n\n${block}\n`;
            managed = managed.includes(contextStart) && managed.includes(contextEnd)
                ? managed.slice(0, managed.indexOf(contextStart)) + contextBlock + managed.slice(managed.indexOf(contextEnd) + contextEnd.length)
                : `${managed.trimEnd()}\n\n${contextBlock}\n`;
            fs.writeFileSync(target, managed, "utf8");
        }
    }
    else {
        fs.writeFileSync(target, [
            "# Brain Muscle 자동 인계",
            "<!-- brain-muscle:auto-handoff -->",
            contextBlock,
            "",
            block,
            "",
            "> 컨텍스트 임계치 도달 시 로컬 판독기가 만든 초안입니다. 목표와 완료 내용은 새 세션에서 보완해야 합니다.",
            "",
            `- provider: ${usage.provider}`,
            `- session: ${usage.sessionId}`,
            `- context: ${usage.percentage}% (${usage.usedTokens ?? "unknown"}/${usage.contextWindow ?? "unknown"})`,
            `- observed: ${usage.observedAt}`,
            `- source: ${usage.source}`,
            "",
            "## 최근 세션 기록(자동 추출, 참고용)",
            ...(usage.excerpt?.length ? usage.excerpt.map((line) => `- ${line.replace(/\r?\n/g, " ")}`) : ["- 기록된 텍스트 없음"]),
            "",
            "## 새 세션에서 수행할 일",
            "- 원래 사용자 목표와 현재 변경 사항을 확인합니다.",
            "- 목표, 완료 내용, 다음 작업, 제약을 이 문서에 보완합니다.",
            "",
        ].join("\n"), "utf8");
        console.log(`자동 handoff 초안 생성: ${target}`);
    }
    console.log("현재 세션을 자동으로 종료하거나 새 세션으로 전환하지 않습니다. 생성된 handoff를 새 세션에 전달하세요.");
}
function cmdRecover(args) {
    const nonce = args[0];
    if (!nonce || !/^[0-9a-f-]{36}$/i.test(nonce)) {
        console.error("복구할 runner nonce(UUID)가 필요합니다. `bm recover <nonce>` 형식으로 실행하세요.");
        process.exitCode = 1;
        return;
    }
    const root = path.resolve(process.cwd());
    const dir = path.join(root, ".brain-muscle");
    const statusPath = path.join(dir, `run-${nonce}.json`);
    try {
        const status = JSON.parse(fs.readFileSync(statusPath, "utf8"));
        if (status.nonce !== nonce || (status.provider !== "claude" && status.provider !== "codex") || !status.snapshot || !status.snapshot_sha256 || !status.cwd) {
            throw new Error("runner 상태의 nonce/provider/cwd가 현재 작업 폴더와 일치하지 않습니다");
        }
        const statusCwd = fs.realpathSync(status.cwd);
        if (statusCwd !== fs.realpathSync(root)) {
            throw new Error("runner 상태의 cwd가 현재 작업 폴더와 일치하지 않습니다");
        }
        const brainDir = fs.realpathSync(dir);
        if (!(brainDir === statusCwd || brainDir.startsWith(statusCwd + path.sep))) {
            throw new Error(".brain-muscle 경로가 현재 작업 폴더 밖에 있습니다");
        }
        const snapshot = path.resolve(status.snapshot);
        const realRoot = fs.realpathSync(root);
        const realSnapshot = fs.realpathSync(snapshot);
        if (!(realSnapshot.startsWith(brainDir + path.sep))) {
            throw new Error("snapshot이 현재 작업 폴더 밖에 있습니다");
        }
        const fd = fs.openSync(realSnapshot, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
        let content;
        try {
            const stat = fs.fstatSync(fd);
            if (!stat.isFile() || stat.size > 1024 * 1024)
                throw new Error("snapshot이 없거나 1MiB 제한을 초과했습니다");
            content = Buffer.alloc(stat.size);
            let offset = 0;
            while (offset < content.length) {
                const read = fs.readSync(fd, content, offset, content.length - offset, offset);
                if (read <= 0)
                    throw new Error("snapshot을 끝까지 읽지 못했습니다");
                offset += read;
            }
        }
        finally {
            fs.closeSync(fd);
        }
        if (status.snapshot_sha256 && crypto.createHash("sha256").update(content).digest("hex") !== status.snapshot_sha256) {
            throw new Error("snapshot SHA-256이 runner 상태와 일치하지 않습니다");
        }
        const text = content.toString("utf8");
        const pattern = /<!-- brain-muscle:prompt:start -->\r?\n([\s\S]*?)\r?\n<!-- brain-muscle:prompt:end -->/g;
        const markers = [...text.matchAll(pattern)];
        if (markers.length !== 1)
            throw new Error("복구 가능한 원문 marker가 없거나 중복되었습니다");
        const original = JSON.parse(markers[0][1]);
        if (typeof original !== "string" || !original)
            throw new Error("복구 원문이 유효하지 않습니다");
        const body = text.slice(0, markers[0].index) + text.slice(markers[0].index + markers[0][0].length);
        const recovery = `${body.trimEnd()}\n\n원래 사용자 요청(복구 원문):\n${original}\n`;
        const output = path.join(dir, `recovery-${nonce}.md`);
        if (fs.existsSync(output))
            throw new Error(`복구 파일이 이미 존재합니다: ${output}`);
        const temp = `${output}.tmp.${crypto.randomBytes(6).toString("hex")}`;
        try {
            fs.writeFileSync(temp, recovery, { encoding: "utf8", flag: "wx", mode: 0o600 });
            fs.renameSync(temp, output);
        }
        catch (error) {
            try {
                fs.rmSync(temp, { force: true });
            }
            catch { /* best effort */ }
            throw error;
        }
        console.log(`복구 파일 생성됨: ${output}`);
        console.log(`현재 runner.lock은 자동 삭제하지 않았습니다. 프로세스와 후손 종료를 확인한 뒤 필요하면 수동 해제하세요.`);
    }
    catch (error) {
        console.error(`runner 복구 실패: ${error.message}`);
        process.exitCode = 1;
    }
}
function cmdHandoff(state, args) {
    const output = args[0];
    if (!output) {
        console.error("handoff 출력 파일이 필요합니다");
        process.exitCode = 1;
        return;
    }
    const fields = {};
    for (let i = 1; i < args.length; i += 1) {
        const key = args[i];
        if (!key.startsWith("--") || !args[i + 1])
            continue;
        fields[key.slice(2)] = args[i + 1];
        i += 1;
    }
    if (!fields.goal || !fields.next) {
        console.error("handoff에는 --goal과 --next가 필요합니다");
        process.exitCode = 1;
        return;
    }
    const context = state.context.used_tokens != null || state.context.window_tokens != null
        ? `used=${state.context.used_tokens ?? "unknown"}/${state.context.window_tokens ?? "unknown"} (${state.context.used_percentage ?? "unknown"}%, ${state.context.measurement})`
        : state.context.original_tokens != null && state.context.submitted_tokens != null
            ? `${state.context.submitted_tokens}/${state.context.original_tokens} tokens (${state.context.measurement})`
            : "측정값 없음";
    const markdown = [
        "# Brain Muscle Handoff",
        "",
        "> 새 세션에 전달할 작업 요약입니다. 이 파일만으로 원래 대화 전체를 복원하지 않습니다.",
        "",
        "## 목표",
        fields.goal,
        "",
        "## 완료한 내용",
        fields.done ?? "아직 기록되지 않음",
        "",
        "## 다음 작업",
        fields.next,
        "",
        "## Handoff 패킷",
        `- taskId: ${state.task_id ?? "unknown"}`,
        `- 관련 파일: ${fields.files ?? "unknown"}`,
        `- 완료 기준: ${fields.criteria ?? "unknown"}`,
        `- 허용 도구: ${fields.tools ?? "unknown"}`,
        `- 원문 참조: ${fields["original-ref"] ?? "unknown"}`,
        `- 선택 모델: ${fields.model ?? state.model.requested ?? "unknown"}`,
        `- 선택 effort: ${fields.effort ?? state.model.effort ?? "unknown"}`,
        `- 예산: ${fields.budget ?? "unknown"}`,
        "",
        "## 필수 제약",
        fields.constraints ?? "없음",
        "",
        "## Brain Muscle 상태",
        `- provider: ${state.provider}`,
        `- session: ${state.session_id}`,
        `- mode: ${state.mode}`,
        `- model: ${state.model.actual ?? state.model.requested ?? "unknown"}`,
        `- context: ${context}`,
        `- context.source_session_id: ${state.context.source_session_id ?? "unknown"}`,
        `- context.observed_at: ${state.context.observed_at ?? "unknown"}`,
        "",
        "## 새 세션에서 먼저 확인할 것",
        "- 이 파일의 목표·다음 작업·제약을 원래 사용자 요구와 대조합니다.",
        "- 실제 호스트 컨텍스트 사용률과 세션 재개 가능 여부를 별도로 확인합니다.",
        "",
    ].join("\n");
    const target = path.resolve(output);
    if (fs.existsSync(target)) {
        console.error(`handoff 파일이 이미 존재합니다: ${target}`);
        console.error("기존 파일을 보존하기 위해 저장하지 않았습니다. 새 경로를 사용하세요.");
        process.exitCode = 1;
        return;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, markdown, "utf8");
    console.log(`handoff 저장됨: ${target}`);
    if (args.includes("--launch")) {
        const provider = (process.env.BM_PROVIDER ?? (state.provider === "codex" ? "codex" : "claude")).toLowerCase();
        if (provider !== "claude" && provider !== "codex") {
            console.error(`알 수 없는 BM_PROVIDER: ${process.env.BM_PROVIDER}`);
            process.exitCode = 1;
            return;
        }
        const command = provider === "codex" ? "codex" : "claude";
        const newSessionId = crypto.randomUUID();
        const commandArgs = provider === "codex"
            ? []
            : ["--session-id", newSessionId];
        // 새 프로세스의 SessionStart 훅이 동일한 handoff만 주입하도록 명시적으로 바인딩한다.
        // 환경변수 없이 최신 파일을 추측하면 동시 세션의 문맥이 섞일 수 있다.
        const handoffNonce = crypto.randomUUID();
        let binding = null;
        try {
            const realCwd = fs.realpathSync(process.cwd());
            const realTarget = fs.realpathSync(target);
            if (!(realTarget === realCwd || realTarget.startsWith(realCwd + path.sep))) {
                throw new Error("handoff 파일이 현재 작업 폴더 밖에 있습니다.");
            }
            const bindingsDir = path.join(process.cwd(), ".brain-muscle", "bindings");
            fs.mkdirSync(bindingsDir, { recursive: true });
            const realBindings = fs.realpathSync(bindingsDir);
            const realRoot = fs.realpathSync(process.cwd());
            if (!(realBindings === realRoot || realBindings.startsWith(realRoot + path.sep))) {
                throw new Error("handoff binding 경로가 현재 작업 폴더 밖에 있습니다.");
            }
            binding = path.join(realBindings, `${handoffNonce}.json`);
            fs.writeFileSync(binding, JSON.stringify({
                nonce: handoffNonce,
                provider,
                handoff_path: realTarget,
                expected_session_id: provider === "claude" ? newSessionId : null,
                created_at: new Date().toISOString(),
            }) + "\n", { encoding: "utf8", mode: 0o600, flag: "wx" });
            try {
                fs.chmodSync(binding, 0o600);
            }
            catch { /* Windows ACLs may ignore POSIX mode */ }
            let spawnCommand = command;
            let spawnArgs = commandArgs;
            let useShell = false;
            if (process.platform === "win32") {
                const resolved = resolveWindowsCli(command);
                if (!resolved)
                    throw new Error(`${command}.exe 또는 ${command}.cmd를 PATH에서 찾지 못했습니다.`);
                const safeArgs = commandArgs.map((arg) => {
                    if (!/^[0-9a-f-]{36}$/i.test(arg))
                        throw new Error("새 세션 인자가 허용된 UUID 형식이 아닙니다.");
                    return `"${arg}"`;
                });
                if (resolved.viaShell) {
                    spawnCommand = process.env.ComSpec ?? "cmd.exe";
                    spawnArgs = ["/d", "/s", "/c", [`"${resolved.path}"`, ...safeArgs].join(" ")];
                }
                else {
                    spawnCommand = resolved.path;
                    spawnArgs = commandArgs;
                }
                useShell = false;
            }
            const child = spawn(spawnCommand, spawnArgs, {
                cwd: process.cwd(),
                stdio: "inherit",
                detached: false,
                // Windows npm installations expose these CLIs as .cmd shims. Invoke
                // cmd.exe explicitly; user paths stay in env/metadata and never enter
                // the command line.
                shell: useShell,
                env: { ...process.env, BM_HANDOFF_FILE: target, BM_HANDOFF_NONCE: handoffNonce, BM_HANDOFF_PROVIDER: provider },
            });
            const cleanupUnclaimedBinding = () => {
                try {
                    if (binding && fs.existsSync(binding))
                        fs.unlinkSync(binding);
                }
                catch { /* cleanup is best effort */ }
            };
            child.once("error", (error) => {
                cleanupUnclaimedBinding();
                console.error(`새 ${provider} 세션 실행 실패: ${error.message}`);
                process.exitCode = 1;
            });
            child.once("close", (code, signal) => {
                if (code !== 0 || signal || (binding && fs.existsSync(binding)))
                    cleanupUnclaimedBinding();
                if (code !== 0 || signal) {
                    console.error(`새 ${provider} 세션이 종료되었습니다 (code=${code ?? "unknown"}, signal=${signal ?? "none"}).`);
                    process.exitCode = 1;
                }
            });
            console.log(`새 ${provider} 세션 실행을 요청했습니다.`);
        }
        catch (error) {
            try {
                if (binding && fs.existsSync(binding))
                    fs.unlinkSync(binding);
            }
            catch { /* cleanup is best effort */ }
            console.error(`새 ${provider} 세션 준비 실패: ${error.message}`);
            process.exitCode = 1;
        }
    }
}
function printModelSection(title, models, fallback) {
    console.log(`\n=== ${title} ===`);
    if (!models) {
        console.log(`  (${fallback})`);
        return;
    }
    const active = models.filter((m) => m.lifecycle === "active");
    const deprecated = models.filter((m) => m.lifecycle === "deprecated" || m.lifecycle === "retired");
    const hidden = models.filter((m) => m.lifecycle === "hidden");
    active.forEach((m) => {
        const effort = m.reasoningEfforts.length ? `  effort: ${m.reasoningEfforts.join("/")}` : "";
        const ret = m.retirementAt ? `  retirement: ${m.retirementAt}` : "";
        const availability = m.sourceKind === "host-catalog" && m.confidence === "host-catalog"
            ? "host catalog 근거"
            : m.sourceKind === "deprecation-lifecycle"
                ? "lifecycle만 확인; 호스트 사용 가능 여부 unknown"
                : "호스트 사용 가능 여부 unknown";
        console.log(`  • ${m.modelId}  (${availability}; source=${m.sourceKind}; source_ts=${m.sourceTimestamp ?? "unknown"}; observed=${m.observedAt})${effort}${ret}`);
    });
    if (deprecated.length) {
        console.log("  --- deprecated ---");
        deprecated.forEach((m) => console.log(`  ✗ ${m.modelId}  (deprecated: ${m.deprecatedAt ?? "?"})`));
    }
    if (hidden.length) {
        console.log("  --- hidden ---");
        hidden.forEach((m) => console.log(`  ~ ${m.modelId}`));
    }
}
async function cmdModels() {
    const [anthropic, antigravity] = await Promise.all([
        fetchAvailableModels(),
        fetchAntigravityModels(),
    ]);
    const codex = readCodexModels();
    printModelSection("Anthropic (Claude)", anthropic, "fetch 실패 — 오프라인이거나 페이지 구조 변경");
    printModelSection("Codex (OpenAI)", codex, "~/.codex/models_cache.json 없음 — Codex 실행 후 재시도");
    printModelSection("Antigravity (Gemini)", antigravity, "fetch 실패");
}
function runTui(state) {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) {
        cmdStatus(state);
        return;
    }
    let current = state;
    const tabs = ["mode", "context", "handoff", "review"];
    let tabIndex = 0;
    let modeCursor = current.mode - 1;
    let contextCursor = ["auto", "native-only", "lightweight", "disabled"].indexOf(settingsOf(current).contextMode);
    let handoffCursor = 0;
    const render = (s) => {
        const tab = tabs[tabIndex];
        const settings = settingsOf(s);
        const ctx = s.context.used_percentage != null
            ? `${s.context.used_percentage}% (${s.context.used_tokens ?? "?"}/${s.context.window_tokens ?? "?"})`
            : "unknown";
        stdout.write("\x1Bc");
        stdout.write(`Brain Muscle\n${"─".repeat(72)}\n`);
        stdout.write(`  ←  ${tabs.map((name) => tab === name ? `[${name[0].toUpperCase() + name.slice(1)}]` : ` ${name[0].toUpperCase() + name.slice(1)} `).join("    ")}  →\n`);
        stdout.write(`${"─".repeat(72)}\n`);
        if (tab === "mode") {
            const focusedPolicy = getPolicy((modeCursor + 1));
            stdout.write("  개입 강도를 선택합니다. 메인 모델과 effort는 자동으로 바꾸지 않습니다.\n");
            stdout.write("  기본 추천은 3 - Balanced 입니다.\n\n");
            for (const [index, policy] of Object.values(POLICIES).entries()) {
                const checked = s.mode === policy.mode ? "x" : " ";
                const focused = modeCursor === index;
                const prefix = focused ? ">" : " ";
                const recommendation = policy.mode === 3 ? "  추천" : "";
                const line = `  ${prefix} [${checked}] ${policy.mode}. ${policy.label.padEnd(11)}${recommendation}`;
                stdout.write(`${focused ? "\x1b[7m" : ""}${line}${focused ? "\x1b[0m" : ""}\n`);
            }
            stdout.write(`\n  ┌─ ${focusedPolicy.label} ─────────────────────────────┐\n`);
            stdout.write(`  │ 현재 모델 : ${s.model.actual ?? s.model.requested ?? "unknown"}\n`);
            stdout.write(`  │ 현재 effort: ${s.model.effort ?? "unknown"}\n`);
            stdout.write(`  │ 개입      : ${focusedPolicy.description}\n`);
            stdout.write("  └──────────────────────────────────────────────┘\n");
        }
        else if (tab === "context") {
            const options = [
                ["auto", "Auto", "Native 우선, 필요할 때만 경량 경로 검토"],
                ["native-only", "Native Only", "추가 AI 호출 없이 CPU 규칙만 사용"],
                ["lightweight", "Lightweight Model", "의미 재구성을 허용하되 안전/이득 검사 유지"],
                ["disabled", "Disabled", "입력 최적화를 사용하지 않음"],
            ];
            stdout.write("  사용자 입력을 어떻게 최적화할지 선택합니다.\n\n");
            options.forEach(([value, label, description], index) => {
                const focused = contextCursor === index;
                const checked = settings.contextMode === value ? "x" : " ";
                const line = `  ${focused ? ">" : " "} [${checked}] ${label}`;
                stdout.write(`${focused ? "\x1b[7m" : ""}${line}${focused ? "\x1b[0m" : ""}\n`);
                stdout.write(`      ${description}\n`);
            });
            stdout.write("\n  원문 교체가 불가능한 호스트에서는 원문을 유지합니다.\n");
        }
        else if (tab === "handoff") {
            const options = [
                ["Handoff", settings.handoffEnabled, "고컨텍스트 작업의 handoff 초안 생성"],
                ["하위 모델 자동 선택", settings.subagentAutoSelect, "검증된 catalog가 있을 때만 선택"],
                ["effort 자동 감소", settings.effortAutoReduce, "지원 metadata가 있을 때만 하위 작업에 적용"],
                ["명시적 승격 허용", settings.explicitPromotion, "사용자 허용 없이는 자동 승격하지 않음"],
                ["Resume", s.resume.enabled, "quota reset 후 같은 작업 재개"],
            ];
            stdout.write("  Handoff와 하위 작업 정책을 선택합니다.\n\n");
            options.forEach(([label, enabled, description], index) => {
                const focused = handoffCursor === index;
                const line = `  ${focused ? ">" : " "} [${enabled ? "x" : " "}] ${label}`;
                stdout.write(`${focused ? "\x1b[7m" : ""}${line}${focused ? "\x1b[0m" : ""}\n`);
                stdout.write(`      ${description}\n`);
            });
        }
        else {
            const policy = getPolicy(s.mode);
            stdout.write("  저장된 설정이 실제로 어떤 의미인지 확인합니다.\n\n");
            stdout.write(`  개입 모드  : ${policy.mode} - ${policy.label}\n`);
            stdout.write(`  현재 모델  : ${s.model.actual ?? s.model.requested ?? "unknown"}\n`);
            stdout.write(`  현재 effort: ${s.model.effort ?? "unknown"}\n`);
            stdout.write(`  Context    : ${settings.contextMode}\n`);
            stdout.write(`  Handoff    : ${settings.handoffEnabled ? "켜짐" : "꺼짐"}\n`);
            stdout.write(`  하위 자동선택: ${settings.subagentAutoSelect ? "켜짐" : "꺼짐"}\n`);
            stdout.write(`  effort 자동감소: ${settings.effortAutoReduce ? "켜짐" : "꺼짐"}\n`);
            stdout.write(`  명시적 승격: ${settings.explicitPromotion ? "허용" : "차단"}\n`);
            stdout.write(`  Resume     : ${s.resume.enabled ? "켜짐" : "꺼짐"}\n`);
            stdout.write("\n  local LLM 다운로드/추론은 지원하지 않습니다.\n");
        }
        stdout.write(`\n${"─".repeat(72)}\n`);
        stdout.write(`  status: ${s.status}    context: ${ctx}\n`);
        stdout.write(`  [↑/↓] 이동  [Enter/Space] 선택  [←/→/Tab] 탭  [q] 종료\n`);
    };
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    render(current);
    stdin.on("data", (key) => {
        if (key === "q" || key === "\x03") {
            stdin.setRawMode(false);
            stdout.write("\n");
            process.exit(0);
        }
        if (key === "\x1b[D") {
            tabIndex = (tabIndex + tabs.length - 1) % tabs.length;
            render(current);
            return;
        }
        if (key === "\x1b[C" || key === "\t") {
            tabIndex = (tabIndex + 1) % tabs.length;
            render(current);
            return;
        }
        const tab = tabs[tabIndex];
        if (key === "\x1b[A" || key === "k") {
            if (tab === "mode")
                modeCursor = Math.max(0, modeCursor - 1);
            if (tab === "context")
                contextCursor = Math.max(0, contextCursor - 1);
            if (tab === "handoff")
                handoffCursor = Math.max(0, handoffCursor - 1);
            render(current);
            return;
        }
        if (key === "\x1b[B" || key === "j") {
            if (tab === "mode")
                modeCursor = Math.min(4, modeCursor + 1);
            if (tab === "context")
                contextCursor = Math.min(3, contextCursor + 1);
            if (tab === "handoff")
                handoffCursor = Math.min(4, handoffCursor + 1);
            render(current);
            return;
        }
        if (key === "\r" || key === "\n" || key === " ") {
            if (tab === "mode") {
                const mode = (modeCursor + 1);
                current = save({ ...current, mode, mode_explicit: true });
            }
            else if (tab === "context") {
                const contextMode = ["auto", "native-only", "lightweight", "disabled"][contextCursor];
                current = save({ ...current, settings: { ...settingsOf(current), contextMode } });
            }
            else if (tab === "handoff") {
                const settings = settingsOf(current);
                if (handoffCursor === 0)
                    current = save({ ...current, settings: { ...settings, handoffEnabled: !settings.handoffEnabled } });
                if (handoffCursor === 1)
                    current = save({ ...current, settings: { ...settings, subagentAutoSelect: !settings.subagentAutoSelect } });
                if (handoffCursor === 2)
                    current = save({ ...current, settings: { ...settings, effortAutoReduce: !settings.effortAutoReduce } });
                if (handoffCursor === 3)
                    current = save({ ...current, settings: { ...settings, explicitPromotion: !settings.explicitPromotion } });
                if (handoffCursor === 4)
                    current = save({ ...current, resume: { ...current.resume, enabled: !current.resume.enabled } });
            }
            render(current);
            return;
        }
        if (key >= "1" && key <= "5") {
            const mode = parseMode(key);
            if (mode === null)
                return;
            modeCursor = mode - 1;
            current = save({ ...current, mode, mode_explicit: true });
            render(current);
            return;
        }
        if (key === "r") {
            current = save({ ...current, resume: { ...current.resume, enabled: !current.resume.enabled } });
            render(current);
        }
    });
}
function printHelp() {
    console.log(`bm — brain-muscle 로컬 제어 CLI

사용법:
  bm resume on|off|toggle|status|cancel|now
  bm mode <1–5>
  bm status
  bm usage [BM_CLAUDE_TRANSCRIPT=... BM_CLAUDE_SESSION_ID=...|BM_CODEX_SESSION=...]
  bm guard [BM_CONTEXT_THRESHOLD=80]
  bm recover <nonce>             실패한 runner의 원문을 검증해 복구 파일 생성
  bm handoff <파일.md> --goal <목표> --next <다음 작업> [--done <완료 내용>] [--constraints <제약>]
  bm models
  bm help

모드:
${Object.values(POLICIES).map((p) => `  ${p.mode}  ${p.label.padEnd(12)} ${p.description}`).join("\n")}

usage의 BM_CODEX_SESSION은 sessions root 내부 파일 선택일 뿐 현재 호스트 세션 증명이 아닙니다.
Claude transcript usage는 BM_CLAUDE_TRANSCRIPT와 정확한 BM_CLAUDE_SESSION_ID를 수동 지정해 판독합니다. 훅의 transcript_path는 자동 판독하지 않습니다.

환경변수:
  BM_INSTANCE_ID   대상 인스턴스 ID (지정값이 없을 때만 유효 상태 1개를 자동 선택; 여러 개면 오류)`);
}
function main() {
    const [cmd, ...args] = process.argv.slice(2);
    if (cmd === "models") {
        cmdModels().catch((e) => { console.error(e); process.exitCode = 1; });
        return;
    }
    let state;
    try {
        state = getInstance(cmd === undefined);
    }
    catch (e) {
        console.error("상태 읽기 실패:", e.message);
        process.exitCode = 1;
        return;
    }
    switch (cmd) {
        case undefined:
            runTui(state);
            break;
        case "help":
        case "--help":
        case "-h":
            printHelp();
            break;
        case "resume":
            if (!args[0]) {
                console.error("resume subcommand required");
                printHelp();
                process.exitCode = 1;
                return;
            }
            cmdResume(state, args[0]);
            break;
        case "mode":
            if (!args[0]) {
                console.error("mode number required");
                printHelp();
                process.exitCode = 1;
                return;
            }
            cmdMode(state, args[0]);
            break;
        case "status":
            cmdStatus(state);
            break;
        case "usage":
            cmdUsage();
            break;
        case "guard":
            cmdGuard();
            break;
        case "recover":
            cmdRecover(args);
            break;
        case "handoff":
            cmdHandoff(state, args);
            break;
        default:
            console.error(`unknown command: ${cmd}`);
            printHelp();
            process.exitCode = 1;
    }
}
main();
