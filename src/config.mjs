import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { replaceFile } from "./atomic.mjs";

export const DEFAULT_CONFIG = {
  language: "auto",
  mode: 3,
  orchestrator: {
    mode: "single",
    brain: { provider: null, model: null, effort: null },
    muscle: { provider: null, model: null, effort: null },
    review: { enabled: true, maxReworks: 1 },
    // orchestrate MCP 도구는 실행 중인 CLI 하나만 쓴다. 역할별 모델은 여기서 바꾼다.
    hosts: {
      claude: { brain: { model: "opus" }, muscle: { model: "sonnet" } },
      codex: { brain: { model: "gpt-6.2-sol", effort: "high" }, muscle: { model: "gpt-6-luna", effort: "medium" } },
      agy: { brain: { model: "gemini-4-neon-low" }, muscle: { model: "gemini-4-hydrogen-medium" } },
    },
    fallback: { enabled: false, brain: [], muscle: [] },
  },
  input_rewrite: false,
  providers: { codex: { enabled: true }, claude: { enabled: true } },
  handoff: { cross_provider: false, codex_to_claude: false, claude_to_codex: false },
  resume: { enabled: false, scope: "task", max_retries: 3 },
  retry: { enabled: false, baseMs: 30000, maxMs: 3600000, jitterMs: 0, graceMs: 60000 },
  guardrails: { max_attempts: 10, max_parallel: 3, max_runtime_minutes: 30 },
  continuousGoal: {
    enabled: false,
    stateDir: ".improvement",
    maxCyclesPerRun: 10,
    autoDiscoverNext: true,
    independentReview: true,
    externalResearchCycle: "when_exhausted",
    fallbackOnQuota: true,
    autoResumeOnQuotaReset: true,
    circuitBreakerMaxNoProgress: 5,
  },
  context: {
    enabled: true,
    preserve_original: true,
    max_json_bytes: 1048576,
    conciseAnswers: true,
    conciseStyle: "concise",
    concisePrompt: null,
    maxReadKiB: 40,
    maxReadLines: 800,
    readIgnoreExtensions: [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".pdf", ".ipynb"],
    dedupeReads: true,
    compression: {
      maxChars: 4000,
      minSavedBytes: 300,
      indexOriginal: true,
      filters: { git: true, test: true, package: true, directory: true, search: true },
    },
  },
  contextOptimization: {
    enabled: true,
    userPrompt: { mode: "auto-if-replace-supported", engine: "native", strictPreservation: true, aiAssist: false },
    toolOutput: { mode: "auto", preferExistingCaveman: true, sqliteRetrieval: true },
    memory: { backend: "sqlite-fts5", sessionSnapshots: true, scope: "project" },
    storage: {
      maxDbMiB: 256, maxSourceMiB: 16, minFreeDiskMiB: 512,
      retentionDays: 7, completedRetentionDays: 3, maxCheckpointsPerSession: 5,
      statsRetentionDays: 30, recoveryRetentionDays: 7, trigramIndex: false,
      activeSessionProtection: true, pinExempt: true,
    },
  },
};

const CONCISE_PROMPTS = {
  ko: {
    terse: "답변 스타일(BM/terse): 불필요한 서론과 반복을 줄이고 핵심 결론과 근거만 간결하게 답한다. 코드, 명령, 오류 메시지, 수치, 경고는 원문 그대로 둔다. 사용자가 자세한 설명을 요청하면 따른다.",
    concise: "답변 스타일(BM/concise): 인사말, 질문 반복, 작업 예고, 마무리 요약을 빼고 결론부터 짧게 답한다. 코드, 명령, 오류 메시지, 수치, 경고는 원문 그대로 둔다. 사용자가 자세한 설명을 요청하면 따른다.",
    ultra: "답변 스타일(BM/ultra): 결론·변경점·명령·경고만 최소한의 단문/항목으로 답한다. 서론, 예고, 요약, 부가 설명을 쓰지 않는다. 코드, 명령, 오류 메시지, 수치, 경고는 원문 그대로 둔다. 사용자가 자세한 설명을 요청하면 따른다.",
  },
  en: {
    terse: "Response style (BM/terse): Trim filler and repetition; give the conclusion and key facts briefly. Keep code, commands, errors, numbers, and warnings verbatim. Expand when the user asks for detail.",
    concise: "Response style (BM/concise): Skip greetings, question restatements, announcements, and closing recaps; lead with the answer. Keep code, commands, errors, numbers, and warnings verbatim. Expand when the user asks for detail.",
    ultra: "Response style (BM/ultra): Output only conclusions, changes, commands, and warnings in minimal bullets/sentences. No preamble, narration, or recap. Keep code, commands, errors, numbers, and warnings verbatim. Expand when the user asks for detail.",
  },
};

export function resolveConfigLanguage(config = loadConfig()) {
  const configured = config?.language || "auto";
  if (configured === "ko" || configured === "en") return configured;
  // Windows에는 보통 LANG이 없으므로 OS 언어를 쓴다. DateTimeFormat은 첫 호출에 약 20ms가 걸려 PluralRules로 읽는다.
  const envLang = String(process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || new Intl.PluralRules().resolvedOptions().locale).toLowerCase();
  return envLang.startsWith("ko") ? "ko" : "en";
}

// 세션 시작 때 넣는 답변 압축 지시. context.conciseAnswers가 false이거나 conciseStyle이 off면 넣지 않는다.
export function conciseContext(root) {
  const config = loadConfig(root);
  const ctx = config.context || {};
  const style = typeof ctx.conciseStyle === "string" ? ctx.conciseStyle.toLowerCase() : "concise";
  if (ctx.conciseAnswers === false || style === "off") return "";
  if (typeof ctx.concisePrompt === "string" && ctx.concisePrompt.trim()) return ctx.concisePrompt.trim();
  const lang = resolveConfigLanguage(config);
  const table = CONCISE_PROMPTS[lang] || CONCISE_PROMPTS.en;
  return table[style] || table.concise;
}

export function projectRoot(start = process.cwd()) {
  let current = resolve(start);
  while (true) {
    if (existsSync(join(current, ".git")) || existsSync(join(current, "package.json"))) return current;
    const parent = dirname(current);
    if (parent === current) return resolve(start);
    current = parent;
  }
}

export function projectDir(root = projectRoot()) { return join(root, ".bm"); }
// 원문·상태가 사용자 저장소에 커밋되지 않도록 .bm 자체를 git에서 제외한다.
export function ensureDataDir(root, ...parts) {
  const base = projectDir(root); const dir = join(base, ...parts);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const ignore = join(base, ".gitignore");
  if (!existsSync(ignore)) try { writeFileSync(ignore, "*\n", { flag: "wx" }); } catch {}
  return dir;
}
export function globalDir() {
  if (process.platform === "win32") return join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "BrainMuscle");
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "brain-muscle");
}

function readJson(path) {
  try { return parseJson(readFileSync(path, "utf8")); } catch { return {}; }
}
// PowerShell 5.1이 저장한 파일에는 BOM이 붙는다.
function parseJson(text) {
  return requireConfigObject(JSON.parse(text.replace(/^\uFEFF/, "")));
}
function requireConfigObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("설정은 JSON 객체여야 합니다.");
  return value;
}
export function brokenConfigs(root = projectRoot()) {
  return ["global", "project"].map((scope) => configPath(scope, root)).filter((path) => {
    if (!existsSync(path)) return false;
    try { parseJson(readFileSync(path, "utf8")); return false; } catch { return true; }
  });
}
// 예전 review.maxRounds(검토 횟수)는 maxReworks(재구현 횟수)로 바꿔 읽는다.
function readConfig(path) {
  const value = readJson(path); const review = value.orchestrator?.review;
  if (review?.maxRounds !== undefined) {
    review.maxReworks ??= Math.max(0, Number(review.maxRounds) - 1);
    delete review.maxRounds;
  }
  return value;
}
function merge(base, value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return base;
  const result = { ...base };
  for (const [key, child] of Object.entries(value)) {
    result[key] = child && typeof child === "object" && !Array.isArray(child)
      ? merge(result[key] && typeof result[key] === "object" ? result[key] : {}, child) : child;
  }
  return result;
}
export function loadConfig(root = projectRoot()) {
  const global = readConfig(join(globalDir(), "config.json"));
  const project = readConfig(join(projectDir(root), "config.json"));
  let result = merge(merge(structuredClone(DEFAULT_CONFIG), global), project);
  if (process.env.BM_PROVIDER) result = merge(result, readScopedConfig(`provider:${process.env.BM_PROVIDER}`, root));
  if (process.env.BM_SESSION_ID) result = merge(result, readScopedConfig(`session:${process.env.BM_SESSION_ID}`, root));
  if (process.env.BM_TASK_ID) result = merge(result, readScopedConfig(`task:${process.env.BM_TASK_ID}`, root));
  return result;
}
function safePart(value) { return String(value || "current").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100); }
export function configPath(scope, root = projectRoot()) {
  if (scope === "global") return join(globalDir(), "config.json");
  if (scope === "project") return join(projectDir(root), "config.json");
  if (scope.startsWith("provider:")) return join(projectDir(root), "providers", `${safePart(scope.slice(9))}.json`);
  if (scope.startsWith("session:")) return join(projectDir(root), "state", `session-${safePart(scope.slice(8))}-config.json`);
  if (scope.startsWith("task:")) return join(projectDir(root), "state", `task-${safePart(scope.slice(5))}-config.json`);
  throw new Error(`알 수 없는 설정 범위: ${scope}`);
}
export function readScopedConfig(scope, root = projectRoot()) { return readConfig(configPath(scope, root)); }
export function writeConfig(value, scope = "project", root = projectRoot()) {
  requireConfigObject(value);
  if (value.language !== undefined && !["auto", "ko", "en"].includes(value.language)) throw new Error("language는 auto, ko 또는 en이어야 합니다.");
  if (value.mode !== undefined && (!Number.isInteger(value.mode) || value.mode < 1 || value.mode > 5)) throw new Error("mode는 1부터 5까지의 정수여야 합니다.");
  if (value.resume?.scope !== undefined && !["task", "session"].includes(value.resume.scope)) throw new Error("resume.scope는 task 또는 session이어야 합니다.");
  const nonNegative = (v, label) => {
    if (v !== undefined && (typeof v !== "number" || !Number.isFinite(v) || v < 0)) throw new Error(`${label}는 0 이상의 유한한 숫자여야 합니다.`);
  };
  nonNegative(value.context?.maxReadKiB, "context.maxReadKiB");
  nonNegative(value.context?.maxReadLines, "context.maxReadLines");
  nonNegative(value.context?.compression?.maxChars, "context.compression.maxChars");
  nonNegative(value.context?.compression?.minSavedBytes, "context.compression.minSavedBytes");
  nonNegative(value.contextOptimization?.storage?.retentionDays, "contextOptimization.storage.retentionDays");
  nonNegative(value.continuousGoal?.maxCyclesPerRun, "continuousGoal.maxCyclesPerRun");
  nonNegative(value.continuousGoal?.circuitBreakerMaxNoProgress, "continuousGoal.circuitBreakerMaxNoProgress");
  nonNegative(value.guardrails?.max_attempts, "guardrails.max_attempts");
  nonNegative(value.guardrails?.max_parallel, "guardrails.max_parallel");
  nonNegative(value.guardrails?.max_runtime_minutes, "guardrails.max_runtime_minutes");
  nonNegative(value.resume?.max_retries, "resume.max_retries");
  if (value.continuousGoal?.externalResearchCycle !== undefined && !["every_cycle", "every_3_cycles", "every_5_cycles", "when_exhausted"].includes(value.continuousGoal.externalResearchCycle)) {
    throw new Error("continuousGoal.externalResearchCycle 값이 올바르지 않습니다.");
  }
  const path = configPath(scope, root);
  // 읽지 못한 파일을 덮어쓰면 기존 설정이 사라진다.
  if (existsSync(path)) {
    try { parseJson(readFileSync(path, "utf8")); } catch (error) { throw new Error(`설정 파일의 JSON이 잘못되어 저장하지 않았습니다. 먼저 고쳐 주세요: ${path} (${error.message})`); }
  }
  if (scope === "global") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  else ensureDataDir(root, ...(scope === "project" ? [] : [scope.startsWith("provider:") ? "providers" : "state"]));
  return replaceFile(path, `${JSON.stringify(value, null, 2)}
`);
}
export function setKey(value, dotted, next) {
  const keys = dotted.split(".");
  if (keys.some((key) => !key || ["__proto__", "constructor", "prototype"].includes(key))) throw new Error(`올바르지 않은 설정 키입니다: ${dotted}`);
  const known = keys.reduce((cursor, key) => (cursor && typeof cursor === "object" ? cursor[key] : undefined), DEFAULT_CONFIG);
  const parsed = parseValue(next, known);
  if (["number", "boolean"].includes(typeof known) && typeof parsed !== typeof known) throw new Error(`${dotted}에는 ${typeof known === "number" ? "숫자" : "true 또는 false"}가 필요합니다: ${next}`);
  if (known && typeof known === "object" && (!parsed || typeof parsed !== "object" || Array.isArray(parsed) !== Array.isArray(known))) throw new Error(`${dotted}에는 JSON ${Array.isArray(known) ? "배열" : "객체"}이 필요합니다: ${next}`);
  let cursor = value;
  for (const key of keys.slice(0, -1)) {
    if (!cursor[key] || typeof cursor[key] !== "object") cursor[key] = {};
    cursor = cursor[key];
  }
  cursor[keys.at(-1)] = parsed;
  return known !== undefined;
}
function parseValue(text, known) {
  if (text === "null") return null;
  if (typeof known === "string") return text;
  if (text === "true" || text === "false") return text === "true";
  if (/^-?\d+(?:\.\d+)?$/.test(text) && known !== null) return Number(text);
  if (/^[[{]/.test(text)) { try { return JSON.parse(text); } catch {} }
  return text;
}
