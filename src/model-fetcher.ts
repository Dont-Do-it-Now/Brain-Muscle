// 멀티 플랫폼 모델 자동 로딩 (API key 불필요, fail-open)
// Anthropic: deprecation 페이지 파싱
// Codex: ~/.codex/models_cache.json 읽기
// Antigravity(Gemini): models 페이지 href 파싱

import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24h

// ── 공통 인터페이스 ────────────────────────────────────────────────────────

export type ModelLifecycle = "active" | "preview" | "deprecated" | "retired" | "hidden" | "unknown";

export interface ModelInfo {
  provider: "anthropic" | "openai" | "gemini";
  modelId: string;
  displayName: string;
  lifecycle: ModelLifecycle;
  deprecatedAt: string | null;
  retirementAt: string | null;
  reasoningEfforts: string[];
  defaultReasoningEffort: string | null;
  source: string;
  lastCheckedAt: string;
}

// ── 공통 유틸 ──────────────────────────────────────────────────────────────

function fetchHtml(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 8000 }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("timeout")); });
  });
}

function bmCacheDir(): string {
  const base =
    process.env.LOCALAPPDATA ??
    process.env.XDG_STATE_HOME ??
    path.join(os.homedir(), ".local", "state");
  return path.join(base, "brain-muscle", "v1");
}

function readJsonCache<T>(file: string): { ts: number; data: T } | null {
  try { return JSON.parse(fs.readFileSync(path.join(bmCacheDir(), file), "utf8")); }
  catch { return null; }
}

function writeJsonCache<T>(file: string, data: T): void {
  try {
    fs.mkdirSync(bmCacheDir(), { recursive: true });
    fs.writeFileSync(path.join(bmCacheDir(), file), JSON.stringify({ ts: Date.now(), data }), "utf8");
  } catch { /* fail silently */ }
}

const NOW = new Date().toISOString();

// ── Anthropic ──────────────────────────────────────────────────────────────

const ANTHROPIC_URL = "https://platform.claude.com/docs/en/about-claude/model-deprecations";

function parseAnthropicHtml(html: string): ModelInfo[] {
  const results: ModelInfo[] = [];
  const rowPattern = /<tr>([\s\S]*?)<\/tr>/g;
  let m: RegExpExecArray | null;
  while ((m = rowPattern.exec(html)) !== null) {
    const row = m[1];
    const idMatch = /class="docs-model-id[^"]*">([^<]+)<\/code>/.exec(row);
    if (!idMatch) continue;
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(
      (c) => c[1].replace(/<[^>]+>/g, "").trim()
    );
    if (cells.length < 4) continue;
    const state = cells[1].toLowerCase();
    results.push({
      provider: "anthropic",
      modelId: idMatch[1].trim(),
      displayName: idMatch[1].trim(),
      lifecycle: state === "active" ? "active" : state === "deprecated" ? "deprecated" : "unknown",
      deprecatedAt: cells[2] !== "N/A" ? cells[2] : null,
      retirementAt: cells[3] !== "N/A" ? cells[3] : null,
      reasoningEfforts: [],
      defaultReasoningEffort: null,
      source: ANTHROPIC_URL,
      lastCheckedAt: NOW,
    });
  }
  return results;
}

export async function fetchAnthropicModels(): Promise<ModelInfo[] | null> {
  const cached = readJsonCache<ModelInfo[]>("anthropic-models.json");
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.data;
  try {
    const html = await fetchHtml(ANTHROPIC_URL);
    const models = parseAnthropicHtml(html);
    if (models.length > 0) { writeJsonCache("anthropic-models.json", models); return models; }
  } catch { /* fail-open */ }
  return cached?.data ?? null;
}

// ── Codex (OpenAI) ──────────────────────────────────────────────────────────

function codexCachePath(): string {
  return path.join(os.homedir(), ".codex", "models_cache.json");
}

export function readCodexModels(): ModelInfo[] | null {
  try {
    const raw = fs.readFileSync(codexCachePath(), "utf8");
    const json = JSON.parse(raw) as {
      models?: Array<{
        slug?: string;
        display_name?: string;
        visibility?: string;
        default_reasoning_level?: string;
        supported_reasoning_levels?: Array<{ effort: string }>;
      }>;
    };
    if (!Array.isArray(json.models)) return null;
    return json.models
      .map((m): ModelInfo => ({
        provider: "openai",
        modelId: m.slug ?? "",
        displayName: m.display_name ?? m.slug ?? "",
        lifecycle: m.visibility === "list" ? "active" : m.visibility === "hidden" ? "hidden" : "unknown",
        deprecatedAt: null,
        retirementAt: null,
        reasoningEfforts: (m.supported_reasoning_levels ?? []).map((e) => e.effort),
        defaultReasoningEffort: m.default_reasoning_level ?? null,
        source: codexCachePath(),
        lastCheckedAt: NOW,
      }))
      .filter((m) => m.modelId);
  } catch {
    return null;
  }
}

// ── Antigravity (Google Gemini) ────────────────────────────────────────────

const ANTIGRAVITY_URL = "https://antigravity.google/docs/models/";

function displayNameToId(name: string): string {
  // "Gemini 4 Neon" → "gemini-4-neon"
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function parseAntigravityHtml(html: string): ModelInfo[] {
  const results: ModelInfo[] = [];
  const rowPattern = /<tr[^>]*>([\s\S]*?)<\/tr>/g;
  let m: RegExpExecArray | null;
  while ((m = rowPattern.exec(html)) !== null) {
    const row = m[1];
    // 모델 이름: <a href="...">DisplayName</a>
    const linkMatch = /href="[^"#]*"[^>]*>([^<]+)<\/a>/.exec(row);
    if (!linkMatch) continue;
    const displayName = linkMatch[1].trim();
    if (!displayName || displayName.length < 3) continue;
    const modelId = displayNameToId(displayName);
    // tier 가용 여부 (td 텍스트에 비ASCII 체크 기호 포함 여부)
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(
      (c) => c[1].replace(/<[^>]+>/g, "").trim()
    );
    const available = cells.slice(1).some((c) => /\S/.test(c));
    results.push({
      provider: "gemini",
      modelId,
      displayName,
      lifecycle: available ? "active" : "unknown",
      deprecatedAt: null,
      retirementAt: null,
      reasoningEfforts: [],
      defaultReasoningEffort: null,
      source: ANTIGRAVITY_URL,
      lastCheckedAt: NOW,
    });
  }
  return results;
}

export async function fetchAntigravityModels(): Promise<ModelInfo[] | null> {
  const cached = readJsonCache<ModelInfo[]>("antigravity-models.json");
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.data;
  try {
    const html = await fetchHtml(ANTIGRAVITY_URL);
    const models = parseAntigravityHtml(html);
    if (models.length > 0) { writeJsonCache("antigravity-models.json", models); return models; }
  } catch { /* fail-open */ }
  return cached?.data ?? null;
}

// ── 하위 호환 (기존 코드에서 사용 중인 함수명 유지) ────────────────────────

export async function fetchAvailableModels(): Promise<ModelInfo[] | null> {
  return fetchAnthropicModels();
}

export function getActiveModels(models: ModelInfo[]): ModelInfo[] {
  return models.filter((m) => m.lifecycle === "active");
}

/** @deprecated use ModelInfo */
export type ModelStatus = ModelInfo;
/** @deprecated use readCodexModels */
export const readCodexCache = readCodexModels;
