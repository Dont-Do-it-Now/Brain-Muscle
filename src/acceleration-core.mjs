import { realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { relative, resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { normalizeAccelerationRequest } from "./acceleration-contract.mjs";
import { MAX_FILES, clipUtf8, decodeText, isBinary, readForSearch, readWorkspaceText, resolveWorkspacePath, walkWorkspace } from "./acceleration-files.mjs";
import { runCommands } from "./acceleration-process.mjs";
import { renameRetry } from "./atomic.mjs";
import { compressToolOutput } from "./tool-compressor.mjs";

// '/'가 없는 '*'는 하위 폴더까지, 있으면 한 단계만 일치한다. '**'와 '{a,b}'를 지원한다.
function globRegex(pattern) {
  const star = pattern.includes("/") ? "[^/]*" : ".*";
  let depth = 0;
  const source = pattern.replace(/\*\*\/|\*\*|\*|\?|\{|\}|,|[.+^$()|[\]\\]/g, (token) => {
    if (token === "**/") return "(?:.*/)?";
    if (token === "**") return ".*";
    if (token === "*") return star;
    if (token === "?") return "[^/]";
    if (token === "{") { depth += 1; return "(?:"; }
    if (token === "}") { if (!depth) return "\\}"; depth -= 1; return ")"; }
    if (token === ",") return depth ? "|" : ",";
    return `\\${token}`;
  });
  return new RegExp(`^${source}${")".repeat(depth)}$`, "i");
}

// 파일 전체를 한 번에 검사하므로 ^와 $가 줄마다 맞도록 m을 항상 켠다.
function matcher(query) {
  if (query.type !== "regex") return (text) => text.includes(query.pattern);
  const regex = new RegExp(query.pattern, [...new Set(`${query.flags || ""}m`.replace(/[gy]/g, ""))].join(""));
  return (text) => regex.test(text);
}

function matchingLines(text, test) {
  const found = [];
  // Stop once the fixed preview count is reached instead of splitting the
  // entire file. Retain split(/\r?\n/) semantics, including a trailing
  // empty line and standalone CR characters.
  let start = 0;
  let lineNumber = 1;
  while (start <= text.length && found.length < 10) {
    const newline = text.indexOf("\n", start);
    const end = newline < 0 ? text.length : newline;
    const lineEnd = newline >= 0 && end > start && text[end - 1] === "\r" ? end - 1 : end;
    const line = text.slice(start, lineEnd);
    if (test(line)) found.push(`${lineNumber}: ${line.trim().slice(0, 200)}`);
    if (newline < 0) break;
    start = newline + 1;
    lineNumber += 1;
  }
  return found.join("\n") || "(여러 줄에 걸친 일치: read_slices로 확인)";
}

function gitQuery(root, command) {
  if (!["status", "diff", "log", "branch", "ls-files", "rev-parse"].includes(command)) throw new Error(`허용되지 않은 read-only git 질의입니다: ${command}`);
  try { return { command, content: execFileSync("git", ["--no-optional-locks", command, ...(command === "log" ? ["-n", "50"] : [])], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 30000 }).slice(0, 4000) }; }
  catch (error) { return { command, error: String(error.stderr || error.message || error) }; }
}

// 질의 하나를 준비한다. scan은 파일을 읽지 않는 검사, match는 내용 검사다.
function prepareQuery(query) {
  const type = query.type || "text";
  const prefix = query.path ? query.path.replaceAll("\\", "/").replace(/^(?:\.\/)+|\/+$/g, "").replace(/^\.$/, "") : "";
  const glob = type === "glob" ? globRegex(query.pattern) : null;
  const needle = type === "text" ? Buffer.from(query.pattern, "utf8") : null;
  const test = type === "text" || type === "regex" ? matcher(query) : null;
  const matches = []; const max = query.maxResults || 20;
  return {
    result: { type, pattern: query.pattern, matches },
    done: () => matches.length >= max,
    scan(path) {
      if (prefix && path !== prefix && !path.startsWith(`${prefix}/`)) return false;
      if (glob ? glob.test(path) : type === "fuzzy" && path.toLowerCase().includes(query.pattern.toLowerCase())) matches.push(path);
      return test !== null;
    },
    match(path, data, text) {
      if (needle && !data.includes(needle)) return;
      const value = text();
      if (value === null || !test(value)) return;
      if (query.outputMode === "files_with_matches") matches.push(path);
      else if (query.outputMode === "count") matches.push({ path, count: value.split(/\r?\n/).filter(test).length || 1 });
      else matches.push({ path, content: matchingLines(value, test) });
    },
  };
}

// 응답에는 results 또는 잘린 text 중 하나만 싣는다. 잘릴 때는 항목마다 같은 몫을 준다.
function bounded(results, maxChars) {
  if (Buffer.byteLength(JSON.stringify(results), "utf8") <= maxChars) return { results, clipped: false };
  const share = Math.floor(maxChars / results.length) - 1;
  return { text: results.map((item) => clipUtf8(JSON.stringify(item), share).text).join("\n"), clipped: true };
}

function linesFor(text, startLine, endLine) {
  const lines = text.split(/\r?\n/);
  return lines.slice(Math.max(0, (startLine || 1) - 1), endLine || lines.length).join("\n");
}

export function outline(text) {
  return text.split(/\r?\n/).map((line, index) => {
    const trimmed = line.trim();
    if (!trimmed || /^(?:\/\/|\/\*|\*\/|\*(?:\s|$)|#\s)/.test(trimmed)) return null;
    if (/\b(class|function|interface|type|enum|struct|fn|def|export)\b/.test(trimmed)) return `${index + 1}: ${trimmed.slice(0, 240)}`;
    return null;
  }).filter(Boolean);
}

// 치환 문자열의 '$&' 같은 표기를 해석하지 않는다. CRLF 파일에는 줄바꿈을 맞춰 넣는다.
function applyHunk(text, { target, replacement = "", replaceAll }, crlf, path) {
  if (!target) throw new Error(`편집 target이 비어 있습니다: ${path}`);
  const windows = (value) => value.replace(/\r?\n/g, "\r\n");
  const wanted = crlf && !text.includes(target) ? windows(target) : target;
  const parts = text.split(wanted);
  if (parts.length === 1) throw new Error(`편집 target을 찾을 수 없습니다: ${path}`);
  if (parts.length > 2 && !replaceAll) throw new Error(`편집 target이 ${parts.length - 1}곳에 있습니다. 앞뒤 줄을 더 넣어 하나로 좁히거나 replaceAll을 쓰세요: ${path}`);
  return parts.join(crlf ? windows(replacement) : replacement);
}

export function createAccelerationCore({ cwd, signal, limits = {} } = {}) {
  const root = realpathSync(resolve(cwd));
  const maxChars = limits.maxChars || 8800;
  const batchSearch = (request) => {
    const input = normalizeAccelerationRequest("batch_search", request);
    const results = []; const queries = [];
    for (const query of input.queries) {
      if (query.type === "git") { results.push({ type: "git", pattern: query.pattern, matches: [gitQuery(root, query.pattern)] }); continue; }
      const prepared = prepareQuery(query); queries.push(prepared); results.push(prepared.result);
    }
    let truncated = false;
    if (queries.length) {
      const walked = walkWorkspace(root); truncated = walked.truncated;
      const scan = () => {
        for (const file of walked.files) {
          const active = queries.filter((query) => !query.done());
          if (!active.length) break;
          const path = file.slice(root.length).replaceAll("\\", "/").replace(/^\//, "");
          const readers = active.filter((query) => query.scan(path));
          if (!readers.length) continue;
          const data = readForSearch(file);
          if (!data || isBinary(data)) continue;
          let text;
          const decoded = () => { if (text === undefined) { try { text = decodeText(data); } catch { text = null; } } return text; };
          for (const query of readers) query.match(path, data, decoded);
        }
      };
      // 사용자가 준 정규식이 폭주하면 서버 전체가 멈추므로 시간을 제한한다. 감싸는 비용(약 8ms)은 필요한 검색에만 든다.
      if (!input.queries.some((query) => query.type === "regex" || query.type === "glob")) scan();
      else try { runInNewContext("scan()", { scan }, { timeout: limits.searchTimeoutMs || 10000 }); }
      catch (error) {
        if (error.code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") throw error;
        for (const query of queries) if (!query.done()) query.result.error = "검색 시간이 초과되어 일부만 찾았습니다. pattern을 단순하게 하거나 path로 범위를 좁히세요.";
      }
    }
    return { ...bounded(results, input.maxChars || maxChars), ...(truncated ? { truncated: `파일이 많아 앞의 ${MAX_FILES}개만 검색했습니다. query.path로 폴더를 좁히세요.` } : {}) };
  };
  // 한 항목의 오류가 나머지 결과를 버리지 않게 한다. 전부 실패하면 오류로 돌려준다.
  const each = (items, pathOf, run) => {
    let failed = 0; let last;
    const results = items.map((item) => { try { return run(item); } catch (error) { failed += 1; last = error; return { path: pathOf(item), error: error.message }; } });
    if (failed === items.length) throw last;
    return results;
  };
  const quickOutline = (request) => {
    const input = normalizeAccelerationRequest("quick_outline", request);
    return bounded(each(input.paths, (path) => path, (path) => {
      const item = readWorkspaceText(root, path);
      return { path, binary: item.binary, outline: item.binary ? [] : outline(item.text) };
    }), input.maxChars || maxChars);
  };
  const readSlices = (request) => {
    const input = normalizeAccelerationRequest("read_slices", request);
    return bounded(each(input.slices, (slice) => slice.path, (slice) => {
      const item = readWorkspaceText(root, slice.path);
      return { path: slice.path, startLine: slice.startLine || 1, endLine: slice.endLine || null, content: item.binary ? null : linesFor(item.text, slice.startLine, slice.endLine), binary: item.binary };
    }), input.maxChars || maxChars);
  };
  const applyEdits = (request) => {
    const input = normalizeAccelerationRequest("apply_edits", request);
    const staged = new Map(); const failedFiles = []; const committed = [];
    const failure = (path, error) => { if (!input.bestEffort) throw error; failedFiles.push({ path, error: error.message }); };
    try {
      for (const edit of input.edits) {
        try {
          const target = resolveWorkspacePath(root, edit.path);
          // 같은 파일을 여러 번 고치면 앞의 결과에 이어서 적용한다.
          const previous = staged.get(target);
          const item = previous || readWorkspaceText(root, edit.path);
          if (item.binary) throw new Error(`binary 파일은 편집할 수 없습니다: ${edit.path}`);
          const next = edit.hunks.reduce((text, hunk) => applyHunk(text, hunk, item.crlf, edit.path), previous?.next ?? item.text);
          staged.set(target, { target, crlf: item.crlf, original: previous?.original ?? item.text, next });
        } catch (error) { failure(edit.path, error); }
      }
      const names = (items) => items.map((item) => relative(root, item.target));
      if (input.dryRun) return { status: failedFiles.length ? "partial-failure" : "dry-run", changedFiles: names([...staged.values()]), failedFiles };
      for (const item of staged.values()) {
        item.mode = statSync(item.target).mode;
        item.temp = `${item.target}.${process.pid}.bm.tmp`;
        writeFileSync(item.temp, item.next, { encoding: "utf8", mode: item.mode });
      }
      try {
        for (const item of staged.values()) {
          try { renameRetry(item.temp, item.target); committed.push(item); } catch (error) { failure(relative(root, item.target), error); }
        }
      } catch (error) {
        for (const item of committed) { try { writeFileSync(item.target, item.original, { encoding: "utf8", mode: item.mode }); } catch {} }
        throw error;
      }
      return { status: failedFiles.length ? "partial-failure" : "applied", changedFiles: names(committed), failedFiles };
    } finally {
      for (const item of staged.values()) if (item.temp) rmSync(item.temp, { force: true });
    }
  };
  const runChecks = async (request) => {
    const input = normalizeAccelerationRequest("run_checks", request);
    const results = await runCommands(input.commands, { cwd: root, concurrency: input.concurrency, timeoutSec: input.timeoutSec, signal });
    const perResult = Math.max(500, Math.floor(((input.maxChars || maxChars) - 256) / results.length));
    // 앞부분만 남기면 끝에 나오는 실패 요약이 사라지므로 오류 줄과 끝부분을 살리는 축약을 쓴다.
    const compact = results.map((item, index) => {
      const { command, args = [] } = input.commands[index];
      return { ...item, output: clipUtf8(compressToolOutput(item.output, { command: [command, ...args].join(" "), maxChars: perResult }).output, perResult).text };
    });
    return { status: compact.every((item) => item.status === "passed") ? "passed" : "failed", results: compact, failures: compact.flatMap((item, index) => item.status === "passed" ? [] : [index]) };
  };
  return { batchSearch, quickOutline, readSlices, applyEdits, runChecks };
}
