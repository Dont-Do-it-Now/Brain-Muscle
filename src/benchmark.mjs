import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { replaceFile } from "./atomic.mjs";
import { projectDir, projectRoot } from "./config.mjs";

function safeName(name) {
  const value = String(name || "").trim().replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!value) throw new Error("벤치마크 이름이 필요합니다.");
  return value;
}
function number(value, name, optional = false) {
  if (value === undefined && optional) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`${name}은(는) 0 이상의 숫자여야 합니다.`);
  return parsed;
}
function paths(name, root) {
  const file = safeName(name);
  return { state: join(projectDir(root), "benchmarks", `${file}.json`), report: join(root, "benchmarks", "token-savings", `${file}.md`) };
}
function readState(name, root) {
  const target = paths(name, root);
  if (!existsSync(target.state)) throw new Error(`벤치마크를 찾을 수 없습니다: ${name}`);
  return { target, state: JSON.parse(readFileSync(target.state, "utf8")) };
}
function gitCommit(root) {
  try { return execFileSync("git", ["-C", root, "rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null; } catch { return null; }
}
function percent(value) { return `${(value * 100).toFixed(2)}%`; }

export function recordBenchmark(name, options, root = projectRoot()) {
  const mode = options.mode;
  if (!["baseline", "bm"].includes(mode)) throw new Error("--mode는 baseline 또는 bm이어야 합니다.");
  const target = paths(name, root);
  mkdirSync(join(projectDir(root), "benchmarks"), { recursive: true, mode: 0o700 });
  const state = existsSync(target.state) ? JSON.parse(readFileSync(target.state, "utf8")) : { name: safeName(name), createdAt: new Date().toISOString(), samples: {} };
  state.samples[mode] = { provider: options.provider || "unknown", model: options.model || null, source: options.source || "manual", providerVisible: options.providerVisible === "true", inputTokens: number(options.input, "--input"), outputTokens: number(options.output, "--output", true), cacheReadTokens: number(options.cacheRead, "--cache-read", true), cacheWriteTokens: number(options.cacheWrite, "--cache-write", true), recordedAt: new Date().toISOString() };
  replaceFile(target.state, JSON.stringify(state, null, 2) + "\n", 0o600);
  return state.samples[mode];
}

export function writeBenchmarkReport(name, task, root = projectRoot()) {
  const { target, state } = readState(name, root);
  const baseline = state.samples.baseline; const bm = state.samples.bm;
  if (!baseline || !bm) throw new Error("baseline과 bm 샘플을 모두 기록해야 합니다.");
  const savedInput = baseline.inputTokens - bm.inputTokens;
  const savedOutput = Number.isFinite(baseline.outputTokens) && Number.isFinite(bm.outputTokens) ? baseline.outputTokens - bm.outputTokens : null;
  const confidence = baseline.source === "provider" && bm.source === "provider" && baseline.providerVisible && bm.providerVisible ? "provider-confirmed" : "not-provider-confirmed";
  const report = ["# Token Savings Benchmark", "", `- Task: ${task || "Not provided"}`, `- Generated: ${new Date().toISOString()}`, `- Git commit: ${gitCommit(root) || "unknown"}`, `- Confidence: ${confidence}`, "", "| Metric | Without BM | With BM | Difference |", "|---|---:|---:|---:|", `| Provider | ${baseline.provider} | ${bm.provider} | - |`, `| Model | ${baseline.model || "unknown"} | ${bm.model || "unknown"} | - |`, `| Source | ${baseline.source} | ${bm.source} | - |`, `| Provider-visible replacement | ${baseline.providerVisible} | ${bm.providerVisible} | - |`, `| Input tokens | ${baseline.inputTokens} | ${bm.inputTokens} | ${savedInput} (${percent(baseline.inputTokens ? savedInput / baseline.inputTokens : 0)}) |`, `| Output tokens | ${baseline.outputTokens ?? "unknown"} | ${bm.outputTokens ?? "unknown"} | ${savedOutput ?? "unknown"} |`, `| Cache read tokens | ${baseline.cacheReadTokens ?? "unknown"} | ${bm.cacheReadTokens ?? "unknown"} | - |`, `| Cache write tokens | ${baseline.cacheWriteTokens ?? "unknown"} | ${bm.cacheWriteTokens ?? "unknown"} | - |`, "", "> This compares equivalent runs. A saving claim is valid only when both samples are provider-visible and provider usage was recorded.", ""].join("\n");
  mkdirSync(join(root, "benchmarks", "token-savings"), { recursive: true });
  replaceFile(target.report, report, 0o644);
  return { path: target.report, savedInputTokens: savedInput, inputReduction: baseline.inputTokens ? savedInput / baseline.inputTokens : 0 };
}
