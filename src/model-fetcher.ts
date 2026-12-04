// 멀티 플랫폼 모델 자동 로딩 (API key 불필요, fail-open)
// Anthropic: deprecation 페이지 파싱
// Codex: ~/.codex/models_cache.json 읽기
// Antigravity(Gemini): models 페이지의 명시적 model-id 속성만 파싱

import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24h

// ── 공통 인터페이스 ────────────────────────────────────────────────────────

export type ModelLifecycle = "active" | "preview" | "deprecated" | "retired" | "hidden" | "unknown";
export type ModelMetadataConfidence = "official-lifecycle-only" | "host-catalog" | "unknown";
export type ModelSourceKind = "host-catalog" | "local-cache" | "deprecation-lifecycle" | "provider-catalog" | "unknown";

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
  sourceKind: ModelSourceKind;
  sourceTimestamp: string | null;
  observedAt: string;
  lastCheckedAt: string;
  // Anthropic deprecation data describes lifecycle rows, not a complete host-supported catalog.
  confidence: ModelMetadataConfidence;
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

function readJsonCache<T>(file: string, isValidData: (data: unknown) => data is T): { ts: number; data: T } | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(bmCacheDir(), file), "utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    const envelope = parsed as { ts?: unknown; data?: unknown };
    if (typeof envelope.ts !== "number" || !Number.isFinite(envelope.ts)
      || envelope.ts > Date.now() || !isValidData(envelope.data)) return null;
    return { ts: envelope.ts, data: envelope.data };
  } catch { return null; }
}

function isModelInfoArray(data: unknown): data is ModelInfo[] {
  if (!Array.isArray(data)) return false;
  return data.every((item) => {
    if (!item || typeof item !== "object") return false;
    const model = item as Partial<ModelInfo>;
    const nullableString = (value: unknown): value is string | null => value === null || typeof value === "string";
    return (model.provider === "anthropic" || model.provider === "openai" || model.provider === "gemini")
      && typeof model.modelId === "string" && model.modelId.length > 0
      && typeof model.displayName === "string" && model.displayName.length > 0
      && (model.lifecycle === "active" || model.lifecycle === "preview" || model.lifecycle === "deprecated"
        || model.lifecycle === "retired" || model.lifecycle === "hidden" || model.lifecycle === "unknown")
      && typeof model.source === "string" && model.source.length > 0
      && (model.sourceKind === "host-catalog" || model.sourceKind === "local-cache"
        || model.sourceKind === "deprecation-lifecycle" || model.sourceKind === "provider-catalog" || model.sourceKind === "unknown")
      && (model.sourceTimestamp === null || typeof model.sourceTimestamp === "string")
      && typeof model.observedAt === "string"
      && Number.isFinite(Date.parse(model.observedAt)) && Date.parse(model.observedAt) <= Date.now()
      && Array.isArray(model.reasoningEfforts) && model.reasoningEfforts.every((effort) => typeof effort === "string")
      && nullableString(model.defaultReasoningEffort)
      && nullableString(model.deprecatedAt)
      && nullableString(model.retirementAt)
      && typeof model.lastCheckedAt === "string"
      && Number.isFinite(Date.parse(model.lastCheckedAt)) && Date.parse(model.lastCheckedAt) <= Date.now()
      && Date.now() - Date.parse(model.lastCheckedAt) <= CACHE_TTL_MS
      && (model.confidence === "official-lifecycle-only" || model.confidence === "host-catalog" || model.confidence === "unknown");
  });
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
      sourceKind: "deprecation-lifecycle",
      sourceTimestamp: NOW,
      observedAt: NOW,
      lastCheckedAt: NOW,
      confidence: "official-lifecycle-only",
    });
  }
  return results;
}

export async function fetchAnthropicModels(): Promise<ModelInfo[] | null> {
  const cached = readJsonCache<ModelInfo[]>("anthropic-models.json", isModelInfoArray);
  const fresh = cached && Date.now() - cached.ts < CACHE_TTL_MS ? cached.data : null;
  if (fresh) return fresh;
  try {
    const html = await fetchHtml(ANTHROPIC_URL);
    const models = parseAnthropicHtml(html);
    if (models.length > 0) { writeJsonCache("anthropic-models.json", models); return models; }
  } catch { /* fail-open */ }
  return null;
}

// ── Codex (OpenAI) ──────────────────────────────────────────────────────────

function codexCachePath(): string {
  const codexHome = process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex");
  return path.join(codexHome, "models_cache.json");
}

export function readCodexModels(): ModelInfo[] | null {
  try {
    const source = codexCachePath();
    const stat = fs.statSync(source);
    if (!Number.isFinite(stat.mtimeMs) || stat.mtimeMs > Date.now() || Date.now() - stat.mtimeMs > CACHE_TTL_MS) return null;
    const sourceTimestamp = new Date(stat.mtimeMs).toISOString();
    const observedAt = new Date().toISOString();
    const raw = fs.readFileSync(source, "utf8");
    const json = JSON.parse(raw) as {
      models?: unknown;
    };
    if (!Array.isArray(json.models)) return null;
    const models = json.models
      .map((item): ModelInfo | null => {
        if (!item || typeof item !== "object") return null;
        const m = item as {
        slug?: string;
        display_name?: string;
        visibility?: string;
        default_reasoning_level?: string;
        supported_reasoning_levels?: unknown;
        };
        const safeSlug = typeof m.slug === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(m.slug);
        const safeDisplay = typeof m.display_name === "string" && m.display_name.trim().length > 0;
        const safeVisibility = typeof m.visibility === "string"
          && ["list", "hide", "hidden", "unlisted"].includes(m.visibility);
        const safeDefault = m.default_reasoning_level === undefined || (typeof m.default_reasoning_level === "string" && m.default_reasoning_level.length > 0);
        const levels = m.supported_reasoning_levels;
        const safeLevels = levels === undefined || (Array.isArray(levels) && levels.every((level) => {
          if (!level || typeof level !== "object") return false;
          const effort = (level as { effort?: unknown }).effort;
          return typeof effort === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(effort);
        }));
        if (!safeSlug || !safeDisplay || !safeVisibility || !safeDefault || !safeLevels) return null;
        return {
        provider: "openai",
        modelId: m.slug!,
        displayName: m.display_name!,
        lifecycle: m.visibility === "list" ? "active" : (m.visibility === "hide" || m.visibility === "hidden") ? "hidden" : "unknown",
        deprecatedAt: null,
        retirementAt: null,
        reasoningEfforts: (m.supported_reasoning_levels as Array<{ effort: string }> | undefined ?? []).map((e) => e.effort),
        defaultReasoningEffort: m.default_reasoning_level ?? null,
        source,
        sourceKind: "local-cache",
        sourceTimestamp,
        observedAt,
        lastCheckedAt: sourceTimestamp,
        // 로컬 cache는 provider catalog의 실제 적용/공식 지원 증거가 아니다.
        confidence: "unknown",
        };
      });
    if (models.some((model) => model === null)) return null;
    return models as ModelInfo[];
  } catch {
    return null;
  }
}

// ── Antigravity (Google Gemini) ────────────────────────────────────────────

const ANTIGRAVITY_URL = "https://antigravity.google/docs/models/";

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
    // 표시명만으로 provider model ID를 추측하지 않는다.
    const modelIdMatch = /(?:data-model-id|data-model|model-id)=["']([^"']+)["']/i.exec(row);
    if (!modelIdMatch) continue;
    const modelId = modelIdMatch[1].trim();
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
      sourceKind: "provider-catalog",
      sourceTimestamp: NOW,
      observedAt: NOW,
      lastCheckedAt: NOW,
      confidence: "official-lifecycle-only",
    });
  }
  return results;
}

export async function fetchAntigravityModels(): Promise<ModelInfo[] | null> {
  const cached = readJsonCache<ModelInfo[]>("antigravity-models.json", isModelInfoArray);
  const fresh = cached && Date.now() - cached.ts < CACHE_TTL_MS ? cached.data : null;
  if (fresh) return fresh;
  try {
    const html = await fetchHtml(ANTIGRAVITY_URL);
    const models = parseAntigravityHtml(html);
    if (models.length > 0) { writeJsonCache("antigravity-models.json", models); return models; }
  } catch { /* fail-open */ }
  return null;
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
