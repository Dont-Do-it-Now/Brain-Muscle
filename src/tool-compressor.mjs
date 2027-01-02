const PROTECTED = /(?:error|warning|failed|failure|exception|panic|traceback|stack trace|fatal|assert|conflict|diff --|@@ |^\s*(?:at |PS [^>]+>|[$>#✕✗✘×✖●]))/i;
const TEST_SUMMARY = /^(?:#\s*(?:tests|pass|fail|cancelled|skipped|todo|duration_ms)\b|test result:|tests?:|test files?:|passed\b|failed\b|duration\b|total:|=\s*\d+\s+(?:passed|failed|error|skipped))/i;
const GIT_NOISE = /^(?:\s*\(use "git .*\)|index [0-9a-f]+\.\.[0-9a-f]+(?:\s+\d+)?|warning:\s+in the working copy of .+, LF will be replaced by CRLF.*|The file will have its original line endings.*|no changes added to commit.*|nothing added to commit but untracked files present.*)$/i;
const GIT_TRAILER = /^(?:signed-off-by|co-authored-by|reviewed-by|acked-by|tested-by):/i;
const TEST_PASS = /^(?:(?:pass|passed|ok)\b|✓|✔|√|test\s+\d+(?:\s|$)|PASS\s+\S+)|^test .+ \.\.\. ok$|\sPASSED(?:\s+\[\s*\d+%\])?$/i;
const TEST_PROGRESS = /^(?:\s*[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏|/\\-]\s+|\s*\.{5,}\s*$|.*\(\d+\s*ms\)\s*$|^\s*Running\s+\d+\s+tests?\b)/i;
const PACKAGE_NOISE = /^(?:added|changed|removed|downloaded|downloading|progress|fetching|audited|resolving|resolved|unpacking|collecting|using cached|requirement already satisfied|compiling|checking|up to date|looking in indexes|prepared|installed)\b/i;
const LINT_NOISE = /^(?:checked\s+\d+\s+files?\b|linting\s+|formatting\s+|no fixes applied\b|all files use prettier code style\b)/i;
const TYPECHECK_NOISE = /^(?:\d{1,2}:\d{2}:\d{2}\s+(?:AM|PM)\s*-\s*starting compilation|file change detected\.\s*starting incremental compilation)/i;

// 목록 뒤쪽을 버리는 필터라, 모든 구간이 목록 명령일 때만 적용한다. 'ls; cat a'의 cat 출력은 목록이 아니다.
function isDirectoryListing(command) {
  const segments = command.split(/[;\n]|&&|\|\|/).map((part) => part.trim())
    .filter((part) => part && !/^(?:cd|pushd|popd|Set-Location)\b/i.test(part));
  return segments.length > 0 && segments.every((part) => /^(?:dir|ls|find|tree|Get-ChildItem|gci)(?![\w-])/i.test(part)
    && !/\bxargs\b|\s-exec|\bForEach-Object\b|\|\s*%|\b(?:cat|Get-Content|gc)\b/i.test(part));
}

const PROCESSORS = [
  { name: "git", pattern: /\bgit\s+(?:status|diff|log|show|branch|fetch|pull|push|stash)\b/i },
  { name: "test", pattern: /\b(?:npm|pnpm|yarn|cargo|dotnet)\s+(?:test|run\s+test|build)\b|\bnode\s+--test\b|(?:^|[\s;&|])(?:npx\s+|uv\s+run\s+|python3?\s+-m\s+|pnpm\s+exec\s+|yarn\s+)?(?:pytest|vitest|jest)\b/i },
  { name: "package", pattern: /\b(?:npm|pnpm|yarn|pip3?|cargo|uv)\s+(?:install|ci|add|build|update|upgrade)\b/i },
  { name: "lint", pattern: /(?:^|[\s;&|])(?:npx\s+|pnpm\s+exec\s+|yarn\s+|uv\s+run\s+|python3?\s+-m\s+)?(?:eslint|biome|ruff|flake8|oxlint)\b/i },
  { name: "typecheck", pattern: /(?:^|[\s;&|])(?:npx\s+|pnpm\s+exec\s+|yarn\s+|uv\s+run\s+|python3?\s+-m\s+)?(?:tsc|mypy|pyright)\b/i },
  { name: "directory", pattern: { test: isDirectoryListing } },
  // 마지막에 둬 'npm test | grep fail' 같은 명령은 앞의 처리를 유지한다.
  { name: "search", pattern: /(?:^|[\s;&|])(?:grep|rg|findstr|Select-String)\b/i },
];

// '경로:줄번호:내용'. Windows 드라이브 문자(E:\)를 경로에 포함한다.
const SEARCH_MATCH = /^((?:[A-Za-z]:)?[^:]+):(\d+):(.*)$/;

// The common line has exactly the same delimiter grammar as SEARCH_MATCH.
// Parse positions rather than allocating a RegExp result and three captures.
// Unusual line terminators retain the regex's exact end-anchor behavior.
function asciiDigits(value, start, end) {
  if (start >= end) return false;
  for (let i = start; i < end; i++) {
    const ch = value.charCodeAt(i);
    if (ch < 48 || ch > 57) return false;
  }
  return true;
}

function searchPathEnd(line) {
  const first = line.indexOf(":");
  if (first <= 0) return -1;
  const second = line.indexOf(":", first + 1);
  if (second < 0) return -1;
  // Prefer the optional ASCII Windows drive prefix only when the rest
  // of the expression can match; otherwise the original regex backtracks.
  const initial = line.charCodeAt(0) | 32;
  if (first === 1 && initial >= 97 && initial <= 122 && second > first + 1) {
    const third = line.indexOf(":", second + 1);
    if (third >= 0 && asciiDigits(line, second + 1, third)) return second;
  }
  if (!asciiDigits(line, first + 1, second) || asciiDigits(line, 0, first)) return -1;
  return first;
}

// Reuse the existing non-match list as the full output accumulator.
// Preserve insertion order without materializing map entries, per-file
// arrays, a flattened list, and an additional spread copy.
function joinFullSearchGroups(others, groups) {
  for (const [file, found] of groups) {
    others.push(file);
    if (typeof found === "string") others.push(found);
    else for (const entry of found) others.push(entry);
  }
  return others.join("\n");
}

// 경로를 파일마다 한 번만 쓴다. 검색 형식이 80% 미만이면 null.
function groupSearch(input, maxChars) {
  const lines = input.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim());
  const groups = new Map();
  const others = [];
  // Every output line contributes its UTF-16 length and a newline, except
  // for the last line. Count as we group instead of building a full string
  // which will be immediately discarded when the output exceeds the budget.
  const measureLength = Number.isInteger(maxChars) && maxChars >= 500 && input.length > maxChars;
  let fullLength = -1;
  for (const line of lines) {
    let file, entry;
    if (/[\r\u2028\u2029]/.test(line)) {
      const match = line.match(SEARCH_MATCH);
      if (match && !/^\d+$/.test(match[1])) {
        file = match[1];
        entry = `${match[2]}:${match[3]}`;
      }
    } else {
      const pathEnd = searchPathEnd(line);
      if (pathEnd >= 0) {
        file = line.slice(0, pathEnd);
        entry = line.slice(pathEnd + 1);
      }
    }
    if (file === undefined) { others.push(line); if (measureLength) fullLength += line.length + 1; continue; }
    const found = groups.get(file);
    // Most broad searches may have only one match in each file. Store
    // that match directly and allocate a list only when a second arrives.
    if (found === undefined) {
      groups.set(file, entry);
      if (measureLength) fullLength += file.length + 1;
    } else if (typeof found === "string") {
      groups.set(file, [found, entry]);
    } else {
      found.push(entry);
    }
    if (measureLength) fullLength += entry.length + 1;
  }
  const matches = lines.length - others.length;
  if (!matches || matches < lines.length * 0.8) return null;
  // Grouping cannot make output longer than the original input, so a
  // fitting input needs no additional length accounting.
  if (!measureLength || fullLength <= maxChars) return joinFullSearchGroups(others, groups);
  // 가운데를 자르면 경로 없는 줄이 남으므로 줄 단위로 담는다.
  const output = [];
  let budget = maxChars - 120;
  const fits = (length) => (length <= budget ? ((budget -= length), true) : false);
  let omittedOthers = 0; let omittedMatches = 0; let omittedFiles = 0;
  for (const line of others) if (fits(line.length + 1)) output.push(line); else omittedOthers += 1;
  for (const [file, found] of groups) {
    if (typeof found === "string") {
      if (fits(file.length + 1 + found.length + 1)) output.push(file, found);
      else { omittedMatches += 1; omittedFiles += 1; }
      continue;
    }
    let headed = false; let omitted = 0;
    for (const line of found) {
      if (!fits(line.length + 1 + (headed ? 0 : file.length + 1))) { omitted += 1; continue; }
      if (!headed) { output.push(file); headed = true; }
      output.push(line);
    }
    omittedMatches += omitted;
    if (omitted) omittedFiles += 1;
  }
  output.push(`[BM] search: ${omittedFiles}개 파일의 일치 ${omittedMatches}건${omittedOthers ? `, 기타 ${omittedOthers}줄` : ""} 생략.`);
  return output.join("\n");
}

const DEFAULT_DIRECTORY_LIMIT = 80;

function bytes(value) { return Buffer.byteLength(value, "utf8"); }
function protectedLine(line) { return PROTECTED.test(line); }

function singleCommandProcessor(command) {
  return PROCESSORS.find((item) => item.pattern.test(command))?.name || "generic";
}

// Classification only: never execute or rewrite a command. Hide quoted
// arguments so text such as 'npm test' or a separator inside a search term
// cannot choose a lossy processor. Ambiguous unfinished quoting is generic.
function maskShellArguments(command) {
  if (!/['"`\\]/.test(command)) return command;
  let masked = "";
  let quote = "";
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      if (ch === "\\" && i + 1 < command.length) { i++; continue; }
      if (ch === quote) quote = "";
    } else if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      masked += "@"; // not whitespace: a quoted executable is ambiguous
    } else if (ch === "\\" && i + 1 < command.length && /['"`;&|\s]/.test(command[i + 1])) {
      masked += "@";
      i++;
    } else {
      masked += ch;
    }
  }
  return quote ? null : masked;
}

// The shell route requires an executable-position match, not a search
// through arbitrary unquoted arguments. Compile this bounded list once.
const SHELL_PROCESSORS = PROCESSORS.map((item) => item.name === "directory" ? item : {
  name: item.name,
  pattern: new RegExp(`^(?:${item.pattern.source})`, item.pattern.flags),
});

function executableStart(stage) {
  // Common simple environment prefixes are not command arguments. Other
  // wrappers/options remain generic rather than guessing a command.
  const trimmed = stage.trim();
  if (!trimmed.includes("=") && !/^env\s/i.test(trimmed)) return trimmed;
  return trimmed.replace(/^(?:env\s+)?(?:[A-Za-z_][A-Za-z0-9_]*=[^\s]+\s+)*/i, "");
}

function shellSegmentProcessor(command) {
  const stages = command.includes("|") ? command.split("|").map(executableStart) : null;
  const single = stages ? "" : executableStart(command);
  for (const item of SHELL_PROCESSORS) {
    if (item.name === "directory") {
      if (item.pattern.test(command)) return item.name;
      continue;
    }
    // Existing precedence is retained across actual pipeline stages.
    if (stages ? stages.some((stage) => item.pattern.test(stage)) : item.pattern.test(single)) return item.name;
  }
  return "generic";
}

export function detectCommandProcessor(command = "", { directArgv = false } = {}) {
  // Direct argv is already bounded by the MCP caller and intentionally
  // retains the established processor selection.
  if (directArgv) return singleCommandProcessor(command);
  const masked = maskShellArguments(command);
  if (masked === null) return "generic";
  // Sequential stages do not carry output boundaries. Never apply one
  // stage's lossy filter to a later heterogeneous stage's output.
  if (/[;\n]|&&|\|\|/.test(masked)) {
    const stages = masked.split(/[;\n]|&&|\|\|/).map((part) => part.trim())
      .filter((part) => part && !/^(?:cd|pushd|popd|Set-Location)\b/i.test(part));
    if (stages.length > 1) {
      const processor = shellSegmentProcessor(stages[0]);
      return stages.every((stage) => shellSegmentProcessor(stage) === processor) ? processor : "generic";
    }
    if (stages.length === 1) return shellSegmentProcessor(stages[0]);
  }
  return shellSegmentProcessor(masked);
}

function normalizeLine(line) {
  // Most log lines contain none of these characters. Avoid scanning them with
  // three replacement regexes while retaining the exact normalization order.
  if (line.includes("\u001b[")) line = line.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "");
  if (line.includes("\r")) line = line.replace(/\r/g, "");
  let end = line.length;
  while (end > 0) {
    const ch = line.charCodeAt(end - 1);
    if (ch !== 32 && ch !== 9) break;
    end -= 1;
  }
  return end === line.length ? line : line.slice(0, end);
}

function createFilterState() {
  return {
    gitNoise: 0,
    gitTrailers: 0,
    gitTrailersOmitted: 0,
    testPassed: 0,
    testProgress: 0,
    packageNoise: 0,
    lintNoise: 0,
    typecheckNoise: 0,
    directoryEntries: 0,
    directoryOmitted: 0,
    lowRelevance: 0,
    duplicates: 0,
  };
}

function isGitNoise(line, state) {
  if (GIT_NOISE.test(line)) {
    state.gitNoise += 1;
    return true;
  }
  return false;
}

function isGitTrailerNoise(line, state) {
  const trimmed = line.trim();
  if (/^commit [0-9a-f]{7,40}/i.test(trimmed)) {
    state.gitTrailers = 0;
    return false;
  }
  if (GIT_TRAILER.test(trimmed)) {
    state.gitTrailers += 1;
    if (state.gitTrailers > 2) {
      state.gitTrailersOmitted += 1;
      return true;
    }
  }
  return false;
}

function isTestNoise(line, state) {
  const trimmed = line.trim();
  if (TEST_SUMMARY.test(trimmed)) return false;
  if (TEST_PASS.test(trimmed)) {
    state.testPassed += 1;
    return true;
  }
  if (TEST_PROGRESS.test(line)) {
    state.testProgress += 1;
    return true;
  }
  return false;
}

function isPackageNoise(line, state) {
  const trimmed = line.trim();
  if (/vulnerabilit|deprecated|peer dep|ERR!|warn\b|failed|error/i.test(trimmed)) return false;
  if (PACKAGE_NOISE.test(trimmed)) {
    state.packageNoise += 1;
    return true;
  }
  return false;
}

function isDirectoryOverflow(line, state, maxDirectoryEntries) {
  const trimmed = line.trim();
  if (!trimmed || /^(?:Directory:|Mode\s+|----|\d+\s+files?|\d+\s+dirs?|total\s+\d+)/i.test(trimmed)) return false;
  state.directoryEntries += 1;
  if (state.directoryEntries > maxDirectoryEntries) {
    state.directoryOmitted += 1;
    return true;
  }
  return false;
}

function isLintNoise(line, state) {
  const trimmed = line.trim();
  if (/error|warning|fatal|failed|\d+\s+problems?\b|\d+\s+errors?\b/i.test(trimmed)) return false;
  if (LINT_NOISE.test(trimmed)) {
    state.lintNoise += 1;
    return true;
  }
  return false;
}

function isTypecheckNoise(line, state) {
  const trimmed = line.trim();
  if (/error\s+TS\d+|error:|warning:|note:|found\s+\d+\s+errors?\b/i.test(trimmed)) return false;
  if (TYPECHECK_NOISE.test(trimmed)) {
    state.typecheckNoise += 1;
    return true;
  }
  return false;
}

const PROCESSOR_FILTERS = {
  git: (line, state) => isGitNoise(line, state),
  test: (line, state) => isTestNoise(line, state),
  package: (line, state) => isPackageNoise(line, state),
  lint: (line, state) => isLintNoise(line, state),
  typecheck: (line, state) => isTypecheckNoise(line, state),
  directory: (line, state, opts) => isDirectoryOverflow(line, state, opts.maxDirectoryEntries),
};

function summaryLines(processor, state) {
  const notes = [];
  if (state.gitNoise > 0) notes.push(`[BM] git: ${state.gitNoise} hint/index/metadata lines omitted; diffs and errors preserved.`);
  if (state.gitTrailersOmitted > 0) notes.push(`[BM] git: ${state.gitTrailersOmitted} repeated commit trailer lines omitted.`);
  if (state.testPassed > 0 || state.testProgress > 0) {
    const parts = [];
    if (state.testPassed > 0) parts.push(`${state.testPassed} passed`);
    if (state.testProgress > 0) parts.push(`${state.testProgress} progress`);
    notes.push(`[BM] ${processor}: ${parts.join(", ")} lines omitted; failures and summaries preserved.`);
  }
  if (state.packageNoise > 0) notes.push(`[BM] package: ${state.packageNoise} progress/install lines omitted; warnings and errors preserved.`);
  if (state.lintNoise > 0) notes.push(`[BM] lint: ${state.lintNoise} progress/metadata lines omitted; issues preserved.`);
  if (state.typecheckNoise > 0) notes.push(`[BM] typecheck: ${state.typecheckNoise} incremental status lines omitted; diagnostics preserved.`);
  if (state.directoryOmitted > 0) notes.push(`[BM] directory: ${state.directoryOmitted} additional entries omitted.`);
  if (state.lowRelevance > 0) notes.push(`[BM] ${state.lowRelevance} low-relevance lines omitted; use context search for the indexed original.`);
  return notes;
}

function compactLines(input, processor, { intent = "", sessionFiles = [], filters = {}, maxDirectoryEntries = DEFAULT_DIRECTORY_LIMIT } = {}) {
  const lines = input.replace(/^\uFEFF/, "").split(/\r?\n/);
  const output = [];
  const state = createFilterState();
  const activeFilter = filters?.[processor] === false ? null : PROCESSOR_FILTERS[processor] || null;
  let previous = null;
  let duplicateCount = 0;
  let blankCount = 0;
  let inCode = false;
  const intentTerms = String(intent).toLowerCase().split(/\s+/).filter((term) => term.length > 2);
  const useRelevance = intentTerms.length > 0 && sessionFiles.length > 0;
  const filterOptions = { maxDirectoryEntries };

  for (const raw of lines) {
    const line = normalizeLine(raw);
    if (/^\s*```/.test(line)) { inCode = !inCode; output.push(line); previous = line; duplicateCount = 0; blankCount = 0; continue; }
    if (inCode) { output.push(line); previous = line; duplicateCount = 0; blankCount = 0; continue; }
    if (line.trim() === "") { if (++blankCount <= 2) output.push(line); continue; }
    blankCount = 0;

    // git 안내·index·CRLF 경고는 보호 키워드("warning:")보다 먼저 제거한다.
    if (processor === "git" && activeFilter && isGitNoise(line, state)) continue;
    if (protectedLine(line)) { output.push(line); previous = line; duplicateCount = 0; continue; }
    if (processor === "git" && activeFilter && isGitTrailerNoise(line, state)) continue;
    if (activeFilter && processor !== "git" && activeFilter(line, state, filterOptions)) continue;

    if (useRelevance) {
      const lower = line.toLowerCase();
      if (intentTerms.every((term) => !lower.includes(term)) && sessionFiles.every((file) => !line.includes(file))) {
        state.lowRelevance += 1;
        continue;
      }
    }
    if (line === previous) {
      duplicateCount += 1;
      state.duplicates += 1;
      if (duplicateCount === 3) output.push(`[BM] repeated ${processor} line omitted: ${line}`);
      continue;
    }
    duplicateCount = 0; previous = line; output.push(line);
  }

  const notes = summaryLines(processor, state);
  const omittedLines = state.gitNoise + state.gitTrailersOmitted + state.testPassed + state.testProgress + state.packageNoise + state.lintNoise + state.typecheckNoise + state.directoryOmitted + state.lowRelevance + state.duplicates;
  const text = notes.length ? `${output.join("\n")}\n${notes.join("\n")}` : output.join("\n");
  return { text, omittedLines, omittedByReason: state };
}

// Avoid creating half of a surrogate pair at a UTF-16 budget boundary.
function splitsSurrogate(value, index) {
  return index > 0 && index < value.length &&
    value.charCodeAt(index - 1) >= 0xD800 && value.charCodeAt(index - 1) <= 0xDBFF &&
    value.charCodeAt(index) >= 0xDC00 && value.charCodeAt(index) <= 0xDFFF;
}
function safePrefix(value, count) {
  let end = Math.max(0, Math.min(count, value.length));
  if (splitsSurrogate(value, end)) end--;
  return value.slice(0, end);
}
function safeSuffix(value, count) {
  let start = Math.max(0, value.length - count);
  if (splitsSurrogate(value, start)) start++;
  return value.slice(start);
}

function boundedOutput(value, maxChars) {
  if (!Number.isInteger(maxChars) || maxChars < 500 || value.length <= maxChars) return value;
  const marker = "\n[BM] output clipped; use the recovery handle or context search for omitted content.\n";
  const rescueMarker = "\n[BM] ...\n";
  const contentBudget = maxChars - marker.length;
  const rescueLimit = Math.floor((contentBudget - rescueMarker.length) / 3);
  const end = value.length - Math.floor(contentBudget * 0.25);
  const rescued = [];
  let rescuedLength = 0;
  let start = Math.floor(contentBudget * 0.4);
  if (start > 0 && value[start - 1] !== "\n") start = value.lastIndexOf("\n", start - 1) + 1;
  while (start < end && rescuedLength < rescueLimit) {
    const newline = value.indexOf("\n", start);
    const lineEnd = newline === -1 ? end : Math.min(newline, end);
    // Include one lookahead code unit so the safe boundary can see a pair.
    const line = safePrefix(value.slice(start, lineEnd + 1), lineEnd - start);
    if (protectedLine(line)) {
      const separator = rescued.length ? 1 : 0;
      const snippet = safePrefix(line, Math.min(300, rescueLimit - rescuedLength - separator));
      if (snippet) {
        rescued.push({ text: snippet, start, end: start + snippet.length });
        rescuedLength += snippet.length + separator;
      }
    }
    start = lineEnd + 1;
  }
  const rescuePart = rescued.length ? rescued.map(part => part.text).join("\n") + rescueMarker : "";
  const budget = contentBudget - rescuePart.length;
  const head = Math.floor(budget * 0.65);
  // Rescued spans are disjoint from both ends. Otherwise duplicated multi-byte
  // warning text can make an ostensibly smaller output larger than its input.
  const headCount = rescued.length ? Math.min(head, rescued[0].start) : head;
  const tailCount = rescued.length ? Math.min(budget - head, value.length - rescued[rescued.length - 1].end) : budget - head;
  return safePrefix(value, headCount) + marker + rescuePart + safeSuffix(value, tailCount);
}

export function compressToolOutput(input, { command = "", maxChars = 8800, protectedInput = false, intent = "", sessionFiles = [], filters = {}, maxDirectoryEntries = DEFAULT_DIRECTORY_LIMIT, directArgv = false } = {}) {
  if (typeof input !== "string") {
    return { output: input, changed: false, processor: "generic", omittedLines: 0, omittedByReason: {}, originalBytes: 0, outputBytes: 0, estimatedOriginalTokens: 0, estimatedOutputTokens: 0, savedEstimatedTokens: 0, recoveryRequired: false, protectedReasons: ["non-text"] };
  }
  const processor = detectCommandProcessor(command, { directArgv });
  const grouped = processor === "search" && filters?.search !== false ? groupSearch(input, maxChars) : null;
  let compacted = grouped === null ? compactLines(input, processor, { intent, sessionFiles, filters, maxDirectoryEntries }) : { omittedLines: 0, omittedByReason: createFilterState() };
  let output = grouped ?? boundedOutput(compacted.text, maxChars);
  const originalBytes = bytes(input);
  let outputBytes = bytes(output);
  if (!protectedInput && Number.isInteger(maxChars) && maxChars >= 500 && input.length > maxChars &&
      (output.length > maxChars || outputBytes >= originalBytes)) {
    // In rare cases generated summary text consumes more bytes than it saves.
    // Clip the original directly rather than return an over-budget result.
    output = boundedOutput(input, maxChars);
    outputBytes = bytes(output);
    compacted = { omittedLines: 0, omittedByReason: createFilterState() };
  }
  const changed = !protectedInput && outputBytes < originalBytes;
  const estimatedOriginalTokens = Math.ceil(originalBytes / 4);
  const estimatedOutputTokens = changed ? Math.ceil(outputBytes / 4) : estimatedOriginalTokens;
  return {
    output: changed ? output : input,
    changed,
    processor,
    omittedLines: changed ? compacted.omittedLines : 0,
    omittedByReason: compacted.omittedByReason,
    originalBytes,
    outputBytes: changed ? outputBytes : originalBytes,
    estimatedOriginalTokens,
    estimatedOutputTokens,
    savedEstimatedTokens: estimatedOriginalTokens - estimatedOutputTokens,
    recoveryRequired: changed,
    protectedReasons: protectedInput ? ["protected-input"] : [],
  };
}
