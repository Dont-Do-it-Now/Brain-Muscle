import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
function textOf(value) {
    if (typeof value === "string") {
        const text = value.trim();
        return text ? text
            .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{12,}|xox[baprs]-[A-Za-z0-9-]{12,}|AKIA[0-9A-Z]{12,})\b/g, "[REDACTED_TOKEN]")
            .replace(/\b(Bearer\s+)[A-Za-z0-9._~-]+/gi, "$1[REDACTED]")
            .replace(/(password|passwd|secret|api[_ -]?key)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]") : null;
    }
    if (!Array.isArray(value))
        return null;
    const parts = value.flatMap((part) => {
        if (typeof part === "string")
            return [part];
        if (part && typeof part === "object" && typeof part.text === "string")
            return [part.text];
        if (part && typeof part === "object" && typeof part.content === "string")
            return [part.content];
        return [];
    });
    const text = parts.join(" ").trim();
    if (!text)
        return null;
    return text
        .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{12,}|xox[baprs]-[A-Za-z0-9-]{12,}|AKIA[0-9A-Z]{12,})\b/g, "[REDACTED_TOKEN]")
        .replace(/\b(Bearer\s+)[A-Za-z0-9._~-]+/gi, "$1[REDACTED]")
        .replace(/(password|passwd|secret|api[_ -]?key)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]");
}
function excerptFromRecords(records, provider) {
    const rows = [];
    for (const record of records) {
        const message = provider === "claude-code" ? record.message : record.payload?.message;
        const role = message?.role ?? record.payload?.role;
        if (role !== "user" && role !== "assistant")
            continue;
        const content = textOf(message?.content ?? record.payload?.content);
        if (!content)
            continue;
        rows.push({ role, text: content.slice(0, 1000), index: rows.length });
    }
    const selected = new Set();
    const firstUser = rows.find((row) => row.role === "user");
    if (firstUser)
        selected.add(firstUser.index);
    for (const role of ["user", "assistant"]) {
        rows.filter((row) => row.role === role).slice(-3).forEach((row) => selected.add(row.index));
    }
    return rows.filter((row) => selected.has(row.index)).map((row) => `${row.role}: ${row.text}`).slice(-8);
}
/** Claude 호스트가 훅 입력에 직접 전달한 context_window 사용량. */
export function readClaudeHookUsage(input) {
    const window = input.context_window;
    if (!window || typeof window !== "object")
        return null;
    const value = window;
    const percentage = Number(value.used_percentage);
    const size = Number(value.context_window_size);
    const current = value.current_usage;
    const used = current && typeof current === "object"
        ? sumInput(current)
        : null;
    const sessionId = typeof input.session_id === "string" ? input.session_id : "unknown";
    return {
        provider: "claude-code",
        sessionId,
        source: "claude-hook:context-window",
        measurement: Number.isFinite(percentage) ? "current" : "approximate",
        usedTokens: used,
        contextWindow: Number.isFinite(size) && size > 0 ? size : null,
        percentage: Number.isFinite(percentage) ? percentage : null,
        totalTokens: null,
        observedAt: new Date().toISOString(),
    };
}
function sumInput(value) {
    if (!value || typeof value !== "object")
        return null;
    const input = Number(value.input_tokens);
    const cached = Number(value.cached_input_tokens ?? value.cache_read_input_tokens ?? 0);
    const written = Number(value.cache_write_input_tokens ?? value.cache_creation_input_tokens ?? 0);
    if (!Number.isFinite(input))
        return null;
    return input + (Number.isFinite(cached) ? cached : 0) + (Number.isFinite(written) ? written : 0);
}
function codexInput(value) {
    const input = Number(value?.input_tokens);
    return Number.isFinite(input) ? input : null;
}
function codexTotal(value) {
    const total = Number(value?.total_tokens);
    return Number.isFinite(total) ? total : null;
}
function latestJsonl(dir, predicate) {
    if (!fs.existsSync(dir))
        return null;
    return fs.readdirSync(dir)
        .filter((file) => file.endsWith(".jsonl") && predicate(file))
        .map((file) => path.join(dir, file))
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] ?? null;
}
function codexSessionsRoot() {
    const home = process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex");
    if (!path.isAbsolute(home))
        return null;
    return path.join(home, "sessions");
}
function canonicalDirectory(value) {
    try {
        const real = fs.realpathSync(value);
        return fs.statSync(real).isDirectory() ? real : null;
    }
    catch {
        return null;
    }
}
function isWithin(root, candidate) {
    const relative = path.relative(root, candidate);
    return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}
function claudeProjectsRoot() {
    const root = path.join(os.homedir(), ".claude", "projects");
    return canonicalDirectory(root);
}
function safeClaudeTranscriptPath(transcriptPath, expectedSessionId) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/.test(expectedSessionId))
        return null;
    const root = claudeProjectsRoot();
    if (!root || !path.isAbsolute(transcriptPath))
        return null;
    const candidate = path.resolve(transcriptPath);
    if (path.basename(candidate) !== `${expectedSessionId}.jsonl` || !isWithin(root, candidate))
        return null;
    try {
        const real = fs.realpathSync(candidate);
        return isWithin(root, real) && path.basename(real) === `${expectedSessionId}.jsonl` ? real : null;
    }
    catch {
        return null;
    }
}
const CODEX_FRONT_BYTES = 256 * 1024;
const CODEX_TAIL_BYTES = 512 * 1024;
const CODEX_MAX_LINE_BYTES = 256 * 1024;
const CODEX_MAX_CANDIDATE_FILES = 128;
const CODEX_MAX_CANDIDATE_BYTES = 64 * 1024 * 1024;
const CODEX_MAX_WALK_ENTRIES = 10000;
const CODEX_MAX_WALK_MS = 500;
const CLAUDE_FRONT_BYTES = 256 * 1024;
const CLAUDE_TAIL_BYTES = 512 * 1024;
const CLAUDE_MAX_LINE_BYTES = 256 * 1024;
function readRegion(fd, start, length) {
    const buffer = Buffer.alloc(length);
    let offset = 0;
    while (offset < length) {
        const count = fs.readSync(fd, buffer, offset, length - offset, start + offset);
        if (count <= 0)
            break;
        offset += count;
    }
    return buffer.subarray(0, offset);
}
function decodeCompleteLines(bytes, first, last) {
    let start = first ? 0 : bytes.indexOf(0x0a) + 1;
    if (!first && start <= 0)
        return [];
    let end = bytes.length;
    if (!last) {
        end = bytes.lastIndexOf(0x0a) + 1;
        if (end <= 0)
            return [];
    }
    try {
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(start, end));
        return text.split("\n").filter(Boolean);
    }
    catch {
        return null;
    }
}
function boundedCodexRows(file) {
    let fd;
    try {
        const before = fs.statSync(file);
        if (!before.isFile())
            return null;
        fd = fs.openSync(file, "r");
        const opened = fs.fstatSync(fd);
        if (opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size || opened.mtimeMs !== before.mtimeMs)
            return null;
        const size = before.size;
        if (size > 0 && readRegion(fd, size - 1, 1)[0] !== 0x0a)
            return null;
        const tailStart = size <= CODEX_FRONT_BYTES ? 0 : Math.max(CODEX_FRONT_BYTES, size - CODEX_TAIL_BYTES);
        const tailLength = size - tailStart;
        let lines;
        let tokenLines;
        if (tailStart === 0) {
            lines = decodeCompleteLines(readRegion(fd, 0, tailLength), true, true);
            tokenLines = lines;
        }
        else if (tailStart === CODEX_FRONT_BYTES) {
            const all = decodeCompleteLines(Buffer.concat([readRegion(fd, 0, CODEX_FRONT_BYTES), readRegion(fd, tailStart, tailLength)]), true, true);
            lines = all;
            tokenLines = all;
        }
        else {
            const front = decodeCompleteLines(readRegion(fd, 0, CODEX_FRONT_BYTES), true, false);
            const tail = decodeCompleteLines(readRegion(fd, tailStart, tailLength), readRegion(fd, tailStart - 1, 1)[0] === 0x0a, true);
            lines = front && tail ? [...front, ...tail] : null;
            tokenLines = tail;
        }
        if (!lines || !tokenLines)
            return null;
        const rows = [];
        for (const line of lines) {
            if (Buffer.byteLength(line, "utf8") > CODEX_MAX_LINE_BYTES)
                return null;
            try {
                const record = JSON.parse(line);
                if (!record || typeof record !== "object" || Array.isArray(record))
                    return null;
                rows.push(record);
            }
            catch {
                return null;
            }
        }
        const tokenComplete = tokenLines.some((line) => {
            try {
                const record = JSON.parse(line);
                return !!record && typeof record === "object" && !Array.isArray(record)
                    && record.type === "event_msg" && record.payload?.type === "token_count";
            }
            catch {
                return false;
            }
        });
        const after = fs.fstatSync(fd);
        if (after.dev !== before.dev || after.ino !== before.ino || after.size !== before.size || after.mtimeMs !== before.mtimeMs)
            return null;
        return { rows, mtime: before.mtimeMs, tokenComplete };
    }
    catch {
        return null;
    }
    finally {
        if (fd !== undefined) {
            try {
                fs.closeSync(fd);
            }
            catch { }
        }
    }
}
function boundedClaudeRows(file) {
    let fd;
    try {
        const before = fs.statSync(file);
        if (!before.isFile())
            return null;
        fd = fs.openSync(file, "r");
        const opened = fs.fstatSync(fd);
        if (opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size || opened.mtimeMs !== before.mtimeMs)
            return null;
        const size = before.size;
        // Claude transcript의 마지막 row가 아직 기록 중이면 이전 usage로 fallback하지 않는다.
        if (size > 0 && readRegion(fd, size - 1, 1)[0] !== 0x0a)
            return null;
        const tailStart = size <= CLAUDE_FRONT_BYTES ? 0 : Math.max(CLAUDE_FRONT_BYTES, size - CLAUDE_TAIL_BYTES);
        const tailLength = size - tailStart;
        const hasGap = tailStart > CLAUDE_FRONT_BYTES;
        const tailLines = tailStart === 0
            ? decodeCompleteLines(readRegion(fd, 0, tailLength), true, true)
            : decodeCompleteLines(readRegion(fd, tailStart, tailLength), readRegion(fd, tailStart - 1, 1)[0] === 0x0a, true);
        const frontLines = tailStart === 0 ? [] : decodeCompleteLines(readRegion(fd, 0, CLAUDE_FRONT_BYTES), true, false);
        if (!tailLines || (tailStart !== 0 && !frontLines))
            return null;
        const parse = (lines) => {
            const rows = [];
            for (const line of lines) {
                if (Buffer.byteLength(line, "utf8") > CLAUDE_MAX_LINE_BYTES)
                    return null;
                try {
                    const record = JSON.parse(line);
                    if (!record || typeof record !== "object" || Array.isArray(record))
                        return null;
                    rows.push(record);
                }
                catch {
                    return null;
                }
            }
            return rows;
        };
        const parsedTail = parse(tailLines);
        const parsedFront = frontLines ? parse(frontLines) : [];
        if (!parsedTail || !parsedFront)
            return null;
        const after = fs.fstatSync(fd);
        if (after.dev !== before.dev || after.ino !== before.ino || after.size !== before.size || after.mtimeMs !== before.mtimeMs)
            return null;
        return { rows: [...parsedFront, ...parsedTail], tailRows: parsedTail, hasGap, mtime: before.mtimeMs };
    }
    catch {
        return null;
    }
    finally {
        if (fd !== undefined) {
            try {
                fs.closeSync(fd);
            }
            catch { }
        }
    }
}
export function readCodexUsage(cwd = process.cwd(), requestedFile = process.env.BM_CODEX_SESSION) {
    const configuredRoot = codexSessionsRoot();
    const root = configuredRoot ? canonicalDirectory(configuredRoot) : null;
    const cwdReal = canonicalDirectory(cwd);
    if (!root || !cwdReal)
        return null;
    const files = [];
    let walkFailed = false;
    let walkEntries = 0;
    let candidateBytes = 0;
    const walkStarted = Date.now();
    const walk = (dir) => {
        if (walkFailed || ++walkEntries > CODEX_MAX_WALK_ENTRIES || Date.now() - walkStarted > CODEX_MAX_WALK_MS) {
            walkFailed = true;
            return;
        }
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        }
        catch {
            walkFailed = true;
            return;
        }
        for (const entry of entries) {
            if (++walkEntries > CODEX_MAX_WALK_ENTRIES || Date.now() - walkStarted > CODEX_MAX_WALK_MS) {
                walkFailed = true;
                return;
            }
            const full = path.join(dir, entry.name);
            if (entry.isDirectory())
                walk(full);
            else if (entry.name.endsWith(".jsonl")) {
                try {
                    const real = fs.realpathSync(full);
                    const size = fs.statSync(real).size;
                    candidateBytes += Math.min(size, CODEX_FRONT_BYTES + CODEX_TAIL_BYTES);
                    if (isWithin(root, real) && fs.statSync(real).isFile() && files.length < CODEX_MAX_CANDIDATE_FILES && candidateBytes <= CODEX_MAX_CANDIDATE_BYTES)
                        files.push(real);
                    else
                        walkFailed = true;
                }
                catch {
                    walkFailed = true;
                }
            }
        }
    };
    if (requestedFile) {
        try {
            const real = fs.realpathSync(requestedFile);
            if (isWithin(root, real) && fs.statSync(real).isFile() && real.endsWith(".jsonl"))
                files.push(real);
            else
                return null;
        }
        catch {
            return null;
        }
    }
    else {
        walk(root);
    }
    if (walkFailed)
        return null;
    let best = null;
    for (const file of files) {
        let sessionId = null;
        let fileCwd = null;
        let current = null;
        let total = null;
        let window = null;
        try {
            const bounded = boundedCodexRows(file);
            if (!bounded)
                continue;
            const records = bounded.rows;
            for (const record of records) {
                if (record.type === "session_meta") {
                    sessionId = record.payload?.session_id ?? record.payload?.id ?? null;
                    fileCwd = record.payload?.cwd ?? null;
                }
                if (bounded.tokenComplete && record.type === "event_msg" && record.payload?.type === "token_count") {
                    const info = record.payload.info;
                    current = info?.last_token_usage ?? current;
                    total = info?.total_token_usage ?? total;
                    window = Number.isFinite(Number(info?.model_context_window)) ? Number(info.model_context_window) : window;
                }
            }
            const fileCwdReal = fileCwd ? canonicalDirectory(fileCwd) : null;
            if (typeof sessionId !== "string" || !sessionId || !current || !fileCwdReal || fileCwdReal !== cwdReal)
                continue;
            if (!best || bounded.mtime > best.mtime) {
                best = { file, mtime: bounded.mtime, sessionId, current, total, window, excerpt: excerptFromRecords(records, "codex") };
            }
        }
        catch { /* ignore incomplete or unreadable sessions */ }
    }
    if (!best)
        return null;
    const used = codexInput(best.current);
    const totalTokens = codexTotal(best.total);
    return {
        provider: "codex",
        sessionId: best.sessionId,
        source: best.file,
        measurement: "approximate",
        usedTokens: used,
        contextWindow: best.window,
        percentage: used !== null && best.window ? Math.round(used / best.window * 1000) / 10 : null,
        totalTokens,
        observedAt: new Date(best.mtime).toISOString(),
        excerpt: best.excerpt,
    };
}
export function readClaudeUsage(transcriptPath, expectedSessionId) {
    if (!transcriptPath || !expectedSessionId.trim())
        return null;
    const realTranscript = safeClaudeTranscriptPath(transcriptPath, expectedSessionId.trim());
    if (!realTranscript)
        return null;
    let sessionId = null;
    let sawExpectedSession = false;
    let latest = null;
    let boundedRows = [];
    let boundedMtime = 0;
    const configuredWindow = Number(process.env.BM_CLAUDE_CONTEXT_WINDOW ?? "");
    const configuredModel = process.env.BM_CLAUDE_MODEL?.trim() || null;
    try {
        const bounded = boundedClaudeRows(realTranscript);
        if (!bounded)
            return null;
        boundedRows = bounded.hasGap ? bounded.tailRows : bounded.rows;
        boundedMtime = bounded.mtime;
        for (const record of boundedRows) {
            const recordSession = record.sessionId ?? record.session_id ?? null;
            if (typeof recordSession === "string" && recordSession.trim()) {
                if (expectedSessionId && recordSession !== expectedSessionId)
                    continue;
                sawExpectedSession = true;
            }
            else
                continue;
            sessionId = expectedSessionId;
            const usage = record.message?.usage;
            if (record.message?.role === "assistant") {
                latest = null;
            }
            if (usage && record.message?.role === "assistant") {
                const candidateWindow = Number(record.context_window_size);
                const model = record.message?.model;
                latest = {
                    usage,
                    window: Number.isFinite(candidateWindow) && candidateWindow > 0 ? candidateWindow : null,
                    model: typeof model === "string" && model.trim() ? model.trim() : null,
                };
            }
        }
    }
    catch {
        return null;
    }
    if (!sessionId || !latest || !sawExpectedSession)
        return null;
    const used = sumInput(latest.usage);
    const modelMatches = configuredModel !== null && latest.model !== null && configuredModel === latest.model;
    const manualWindow = Number.isFinite(configuredWindow) && configuredWindow > 0 && modelMatches
        ? configuredWindow
        : null;
    const effectiveWindow = Number.isFinite(configuredWindow) && configuredWindow > 0
        ? manualWindow
        : latest.window;
    return {
        provider: "claude-code",
        sessionId,
        source: "claude-transcript (session-validated path)",
        measurement: "approximate",
        usedTokens: used,
        contextWindow: effectiveWindow,
        percentage: used !== null && effectiveWindow ? Math.round(used / effectiveWindow * 1000) / 10 : null,
        totalTokens: null,
        observedAt: new Date(boundedMtime).toISOString(),
        excerpt: excerptFromRecords(boundedRows, "claude-code"),
    };
}
/** Windows native reader 경계. 기본 비활성이고, reader가 없거나 검증에 실패하면 unknown이다. */
export function readClaudeNativeUsage(transcriptPath, expectedSessionId) {
    if (process.platform !== "win32" || process.env.BM_CLAUDE_NATIVE_TRANSCRIPT !== "1")
        return null;
    if (!transcriptPath || !expectedSessionId.trim())
        return null;
    const root = claudeProjectsRoot();
    if (!root || !path.isAbsolute(transcriptPath))
        return null;
    const readerCandidates = [
        process.env.BM_NATIVE_TRANSCRIPT_READER?.trim(),
        path.resolve(path.dirname(fileURLToPath(import.meta.url)), "native", "windows-transcript-reader.exe"),
        path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "native", "windows-transcript-reader.exe"),
    ].filter((value) => !!value);
    const reader = readerCandidates.find((value) => path.isAbsolute(value) && fs.existsSync(value));
    if (!reader)
        return null;
    try {
        const result = spawnSync(reader, [transcriptPath, root, expectedSessionId.trim()], {
            encoding: "buffer", windowsHide: true, maxBuffer: 2 * 1024 * 1024,
            timeout: 1000,
        });
        if (result.error || result.status !== 0 || !Buffer.isBuffer(result.stdout))
            return null;
        const bytes = result.stdout;
        if (bytes.length < 32 || bytes.subarray(0, 8).toString("ascii") !== "BMTR1\0\0")
            return null;
        const size = Number(bytes.readBigUInt64LE(8));
        const front = Number(bytes.readBigUInt64LE(16));
        const tail = Number(bytes.readBigUInt64LE(24));
        if (!Number.isSafeInteger(size) || !Number.isSafeInteger(front) || !Number.isSafeInteger(tail) ||
            front < 0 || tail < 0 || front + tail + 32 !== bytes.length || front + tail > 1024 * 1024)
            return null;
        const frontLines = decodeCompleteLines(bytes.subarray(32, 32 + front), true, tail === 0);
        const tailLines = tail === 0 ? [] : decodeCompleteLines(bytes.subarray(32 + front), false, true);
        if (!frontLines || !tailLines)
            return null;
        const rows = [];
        for (const line of [...frontLines, ...tailLines]) {
            if (Buffer.byteLength(line, "utf8") > CLAUDE_MAX_LINE_BYTES)
                return null;
            const record = JSON.parse(line);
            if (!record || typeof record !== "object" || Array.isArray(record))
                return null;
            rows.push(record);
        }
        const stat = fs.statSync(transcriptPath);
        if (!stat.isFile() || stat.size !== size || path.basename(transcriptPath) !== `${expectedSessionId.trim()}.jsonl`)
            return null;
        let latest = null;
        let sawExpectedSession = false;
        for (const record of tail ? rows.slice(-tailLines.length) : rows) {
            const recordSession = record.sessionId ?? record.session_id ?? null;
            if (typeof recordSession !== "string" || recordSession !== expectedSessionId.trim())
                continue;
            sawExpectedSession = true;
            if (record.message?.role === "assistant")
                latest = null;
            if (record.message?.role === "assistant" && record.message?.usage) {
                const candidateWindow = Number(record.context_window_size);
                latest = { usage: record.message.usage,
                    window: Number.isFinite(candidateWindow) && candidateWindow > 0 ? candidateWindow : null,
                    model: typeof record.message.model === "string" ? record.message.model : null };
            }
        }
        if (!sawExpectedSession || !latest)
            return null;
        const used = sumInput(latest.usage);
        return { provider: "claude-code", sessionId: expectedSessionId.trim(),
            source: "claude-transcript (native-reader)", measurement: "approximate", usedTokens: used,
            contextWindow: latest.window, percentage: used !== null && latest.window ? Math.round(used / latest.window * 1000) / 10 : null,
            totalTokens: null, observedAt: stat.mtime.toISOString(), excerpt: excerptFromRecords(rows, "claude-code") };
    }
    catch {
        return null;
    }
}
