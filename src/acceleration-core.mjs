import { chmodSync, copyFileSync, existsSync, mkdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { basename, extname, relative, resolve } from "node:path";
import { normalizeAccelerationRequest } from "./acceleration-contract.mjs";
import { clipUtf8, readWorkspaceText, resolveWorkspacePath, walkWorkspace } from "./acceleration-files.mjs";
import { runCommands } from "./acceleration-process.mjs";

function globRegex(pattern) {
  const escaped = String(pattern).replace(/[.+^$()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`, "i");
}

function matchesPath(path, query) {
  if (query.type === "fuzzy") return path.toLowerCase().includes(String(query.pattern).toLowerCase());
  if (query.type === "glob") return globRegex(query.pattern).test(path);
  return true;
}

function matches(text, query) {
  if (query.type === "regex") return new RegExp(query.pattern, query.flags || "").test(text);
  return text.includes(query.pattern);
}

function linesFor(text, startLine, endLine) {
  const lines = text.split(/\r?\n/);
  return lines.slice(Math.max(0, (startLine || 1) - 1), endLine || lines.length).join("\n");
}

function outline(text) {
  return text.split(/\r?\n/).map((line, index) => {
    if (/\b(class|function|interface|type|enum|struct|fn|def|export)\b/.test(line)) return `${index + 1}: ${line.trim().slice(0, 240)}`;
    return null;
  }).filter(Boolean);
}

export function createAccelerationCore({ cwd, signal, limits = {} } = {}) {
  const root = realpathSync(resolve(cwd));
  const maxChars = limits.maxChars || 8800;
  const batchSearch = (request) => {
    const input = normalizeAccelerationRequest("batch_search", request);
    const files = walkWorkspace(root);
    const results = [];
    for (const query of input.queries) {
      const found = [];
      if (query.type === "git") {
        const gitCommands = new Set(["status", "diff", "log", "branch", "ls-files", "rev-parse"]);
        if (!gitCommands.has(query.pattern)) throw new Error(`허용되지 않은 read-only git 질의입니다: ${query.pattern}`);
        try { found.push({ command: query.pattern, content: execFileSync("git", [query.pattern], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).slice(0, 4000) }); }
        catch (error) { found.push({ command: query.pattern, error: String(error.stderr || error.message || error) }); }
        results.push({ type: query.type, pattern: query.pattern, matches: found });
        continue;
      }
      for (const file of files) {
        const relativePath = relative(root, file).replaceAll("\\", "/");
        if (query.path && !relativePath.startsWith(query.path.replaceAll("\\", "/"))) continue;
        if (!matchesPath(relativePath, query)) continue;
        let item;
        try { item = readWorkspaceText(root, relative(root, file)); } catch { continue; }
        if (query.type !== "glob" && query.type !== "fuzzy" && (item.binary || !matches(item.text, query))) continue;
        found.push(query.outputMode === "files_with_matches" || query.type === "glob" || query.type === "fuzzy" ? relativePath : { path: relativePath, content: item.text.slice(0, 4000) });
        if (found.length >= (query.maxResults || 20)) break;
      }
      results.push({ type: query.type || "text", pattern: query.pattern, matches: found });
    }
    return { results, ...clipUtf8(JSON.stringify(results), input.maxChars || maxChars) };
  };
  const quickOutline = (request) => {
    const input = normalizeAccelerationRequest("quick_outline", request);
    const results = input.paths.map((path) => {
      const item = readWorkspaceText(root, path);
      return { path, binary: item.binary, outline: item.binary ? [] : outline(item.text) };
    });
    return { results, ...clipUtf8(JSON.stringify(results), input.maxChars || maxChars) };
  };
  const readSlices = (request) => {
    const input = normalizeAccelerationRequest("read_slices", request);
    const results = input.slices.map((slice) => {
      const item = readWorkspaceText(root, slice.path);
      return { path: slice.path, startLine: slice.startLine || 1, endLine: slice.endLine || null, content: item.binary ? null : linesFor(item.text, slice.startLine, slice.endLine), binary: item.binary };
    });
    return { results, ...clipUtf8(JSON.stringify(results), input.maxChars || maxChars) };
  };
  const applyEdits = (request) => {
    const input = normalizeAccelerationRequest("apply_edits", request);
    const staged = []; const failedFiles = [];
    let currentTemp = null;
    try {
      for (const edit of input.edits) {
        try {
          const item = readWorkspaceText(root, edit.path);
          if (item.binary) throw new Error(`binary 파일은 편집할 수 없습니다: ${edit.path}`);
          let next = item.text;
          for (const hunk of edit.hunks || []) {
            const count = hunk.replaceAll ? next.split(hunk.target).length - 1 : next.includes(hunk.target) ? 1 : 0;
            if (!hunk.target || count === 0 || (!hunk.replaceAll && count !== 1)) throw new Error(`편집 target을 정확히 찾을 수 없습니다: ${edit.path}`);
            next = hunk.replaceAll ? next.split(hunk.target).join(hunk.replacement ?? "") : next.replace(hunk.target, hunk.replacement ?? "");
          }
          const target = resolveWorkspacePath(root, edit.path);
          const temp = `${target}.${process.pid}.bm.tmp`;
          currentTemp = temp;
          writeFileSync(temp, next, { encoding: "utf8" });
          try { chmodSync(temp, statSync(target).mode); } catch {}
          staged.push({ target, temp, original: item.text, mode: statSync(target).mode });
          currentTemp = null;
        } catch (error) {
          if (!input.bestEffort) throw error;
          if (currentTemp && existsSync(currentTemp)) rmSync(currentTemp, { force: true });
          currentTemp = null;
          failedFiles.push({ path: edit.path, error: error.message });
        }
      }
      if (input.dryRun) {
        for (const item of staged) if (existsSync(item.temp)) rmSync(item.temp, { force: true });
        return { status: failedFiles.length ? "partial-failure" : "dry-run", changedFiles: staged.map((item) => relative(root, item.target)), failedFiles, diff: null, verification: null };
      }
      const committed = [];
      try {
        for (const item of staged) {
          try { renameSync(item.temp, item.target); committed.push(item); }
          catch (error) { if (!input.bestEffort) throw error; failedFiles.push({ path: relative(root, item.target), error: error.message }); }
        }
      } catch (error) {
        for (const item of committed) { try { writeFileSync(item.target, item.original, { encoding: "utf8", mode: item.mode }); } catch {} }
        throw error;
      }
      return { status: failedFiles.length ? "partial-failure" : "applied", changedFiles: committed.map((item) => relative(root, item.target)), failedFiles, diff: null, verification: null };
    } catch (error) {
      if (currentTemp && existsSync(currentTemp)) rmSync(currentTemp, { force: true });
      for (const item of staged) if (existsSync(item.temp)) rmSync(item.temp, { force: true });
      throw error;
    }
  };
  const runChecks = async (request) => {
    const input = normalizeAccelerationRequest("run_checks", request);
    const results = await runCommands(input.commands, { cwd: root, concurrency: input.concurrency, timeoutSec: input.timeoutSec, signal, maxChars: input.maxChars || maxChars });
    const perResult = Math.max(100, Math.floor(((input.maxChars || maxChars) - 256) / Math.max(results.length, 1)));
    const compact = results.map((item) => ({ ...item, output: clipUtf8(item.output || "", perResult).text }));
    return { status: compact.every((item) => item.status === "passed") ? "passed" : "failed", results: compact, failures: compact.filter((item) => item.status !== "passed") };
  };
  return { batchSearch, quickOutline, readSlices, applyEdits, runChecks };
}
