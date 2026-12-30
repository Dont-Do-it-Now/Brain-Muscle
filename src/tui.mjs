import readline from "node:readline/promises";
import { emitKeypressEvents } from "node:readline";
import { stdin as input, stdout as output } from "node:process";
import { basename } from "node:path";
import { loadConfig, projectRoot, readScopedConfig, resolveConfigLanguage, writeConfig, DEFAULT_CONFIG } from "./config.mjs";
import { detectProviders } from "./providers.mjs";

const markPattern = /\p{Mark}/u;
function charWidth(char) {
  const code = char.codePointAt(0);
  if (markPattern.test(char) || (code >= 0x200b && code <= 0x200f)) return 0;
  if (code >= 0x1100 && (code <= 0x115f || code === 0x2329 || code === 0x232a || (code >= 0x2e80 && code <= 0xa4cf) || (code >= 0xac00 && code <= 0xd7a3) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe10 && code <= 0xfe6f) || (code >= 0xff00 && code <= 0xffe6))) return 2;
  if ((code >= 0x2600 && code <= 0x26ff) || (code >= 0x1f300 && code <= 0x1faff)) return 2;
  return 1;
}
export function displayWidth(value) { return [...String(value)].reduce((sum, char) => sum + charWidth(char), 0); }
export function terminalWidth(columns) { const width = Number(columns); return Math.max(20, (Number.isFinite(width) && width > 0 ? width : 80) - 1); }
export function clipToWidth(value, maxWidth) {
  const text = String(value); if (maxWidth <= 0) return ""; if (displayWidth(text) <= maxWidth) return text;
  let result = ""; let width = 0; const limit = Math.max(0, maxWidth - 1);
  for (const char of text) { const next = charWidth(char); if (width + next > limit) break; result += char; width += next; }
  return `${result}…`;
}
function wrapText(value, width) {
  if (width <= 0) return [String(value)];
  const words = String(value).split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines = []; let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && displayWidth(candidate) > width) { lines.push(line); line = word; }
    else line = candidate;
  }
  if (line) lines.push(line);
  return lines;
}
function fitWidth(value, width) {
  const clipped = clipToWidth(value, width);
  return `${clipped}${" ".repeat(Math.max(0, width - displayWidth(clipped)))}`;
}
function boxLines(title, lines, width, bodyHeight = null) {
  const inner = Math.max(4, width - 2);
  const heading = clipToWidth(`─ ${title} `, Math.max(1, inner - 1));
  const top = `┌${heading}${"─".repeat(Math.max(1, inner - displayWidth(heading)))}┐`;
  const body = bodyHeight === null ? [...lines] : lines.slice(0, bodyHeight);
  while (bodyHeight !== null && body.length < bodyHeight) body.push("");
  return [top, ...body.map((line) => `│${fitWidth(line, inner)}│`), `└${"─".repeat(inner)}┘`];
}

function onOff(value, language) { return value ? (language === "ko" ? "켜짐" : "ON") : (language === "ko" ? "꺼짐" : "OFF"); }
function modeName(value, language) {
  const names = language === "ko" ? ["", "초저강도", "저강도", "균형", "고강도", "최고강도"] : ["", "ultra-low", "low", "balanced", "high", "ultra-high"];
  return names[Number(value)] || names[3];
}
function modeDetail(value, language) {
  const ko = ["", "가장 단순하고 반복적인 작업만 허용합니다.\n예: 오타 수정, 변수명 변경, 주석 추가.", "간단한 작업에 적합합니다.\n예: 포맷팅, 작은 버그 수정, 간단한 리팩토링.", "일반적인 기능 추가와 버그 수정에 적합한 균형 정책입니다.\n예: API 엔드포인트 추가, 중간 규모 리팩토링.", "복잡한 설계가 필요한 작업에 적합합니다.\n예: 모듈 구조 변경, 다중 파일 리팩토링.", "가장 복잡하고 위험도가 큰 작업에만 사용합니다.\n예: 아키텍처 전면 개편, 대규모 마이그레이션."];
  const en = ["", "Allows only the simplest, repetitive work.\nExample: typo fixes, renaming variables, adding comments.", "Fits simple tasks.\nExample: formatting, small bug fixes, light refactors.", "A balanced policy for everyday features and fixes.\nExample: adding an API endpoint, a mid-size refactor.", "For work that needs real design thought.\nExample: restructuring a module, multi-file refactors.", "Reserved for the most complex, highest-risk work.\nExample: a full architecture overhaul, a large migration."];
  const list = language === "ko" ? ko : en;
  return list[Number(value)] || list[3];
}
function languageDetail(value, language) {
  if (value === "auto") return language === "ko" ? "LANG 환경 변수, 없으면 OS 언어로 한국어/영어를 고릅니다." : "Uses LANG when set, otherwise the OS language.";
  if (value === "ko") return language === "ko" ? "화면 전체를 한국어로 표시합니다." : "Shows all labels in Korean.";
  return language === "ko" ? "화면 전체를 영어로 표시합니다." : "Shows all labels in English.";
}
function orchestrationName(value, language) {
  if (value === "orchestrator") return language === "ko" ? "Orchestrator" : "Orchestrator";
  if (value === "auto") return language === "ko" ? "Auto" : "Auto";
  return language === "ko" ? "Single" : "Single";
}
function orchestrationDetail(value, language) {
  if (value === "orchestrator") return language === "ko" ? "Brain(계획) → Muscle(실행) → Brain(검토)\n역할을 분리해 복잡한 작업을 다룹니다." : "Brain(planning) → Muscle(execution) → Brain(review)\nSplits roles for complex work.";
  if (value === "auto") return language === "ko" ? "작업 조건에 따라 Single 또는 Orchestrator 흐름을 선택합니다.\n선택 근거가 확인되지 않으면 보수적으로 동작합니다." : "Chooses Single or Orchestrator by task conditions.\nUnknown evidence keeps behavior conservative.";
  return language === "ko" ? "한 provider의 단일 실행 흐름입니다.\n가장 단순하고 예측하기 쉽습니다." : "One provider handles a single execution flow.\nThe simplest and most predictable path.";
}
function providerLabel(id, providers, language = "en") {
  const provider = providers.find((item) => item.id === id);
  if (!provider) return id || (language === "ko" ? "미지정" : "unset");
  const state = provider.runnable === true ? (language === "ko" ? "준비됨" : "ready") : provider.installed ? provider.status || (language === "ko" ? "미확인" : "unknown") : (language === "ko" ? "사용 불가" : "unavailable");
  return `${id} · ${state}`;
}
function providerDetail(id, providers, language) {
  const provider = providers.find((item) => item.id === id);
  if (!provider) return language === "ko" ? "provider가 선택되지 않았습니다." : "No provider is selected.";
  const installed = provider.installed ? (language === "ko" ? "설치됨" : "installed") : (language === "ko" ? "미설치" : "not installed");
  const auth = provider.authenticated === null ? (language === "ko" ? "인증 확인 필요" : "auth unknown") : provider.authenticated ? (language === "ko" ? "인증 흔적 있음" : "auth hint") : (language === "ko" ? "인증 흔적 없음" : "no auth hint");
  const runnable = provider.runnable === true ? (language === "ko" ? "실행 가능" : "runnable") : provider.runnable === false ? (language === "ko" ? "실행 불가" : "not runnable") : (language === "ko" ? "실행 여부 미확인" : "runnable unknown");
  const reason = provider.reason ? `\n${provider.reason}` : provider.status === "unsupported" ? (language === "ko" ? "\nCLI 또는 capability가 지원되지 않습니다." : "\nCLI or capability is unsupported.") : "";
  return `${installed} · ${auth} · ${runnable}${reason}`;
}
function modelLines(providers, draft, language) {
  const unset = language === "ko" ? "미지정" : "unset";
  const children = (provider) => {
    const brain = provider.id === draft.orchestrator.brain.provider ? draft.orchestrator.brain.model : null;
    const muscle = provider.id === draft.orchestrator.muscle.provider ? draft.orchestrator.muscle.model : null;
    return `B:${brain || unset} · M:${muscle || unset}`;
  };
  return providers.map((provider, index) => {
    const branch = index === providers.length - 1 ? "└─" : "├─";
    const state = !provider.installed
      ? (language === "ko" ? "CLI 미설치" : "CLI not installed")
      : provider.capabilities?.modelSelection
        ? language === "ko" ? "입력 지원 · 카탈로그 미제공" : "input supported · no catalog"
        : language === "ko" ? "capability 미확인" : "capability unknown";
    return `${branch} ${provider.id} [${state}] · ${children(provider)}`;
  });
}
const MODEL_CATALOG = {
  claude: [
    { id: "claude-opus-5-6", ko: "일상적인 복잡한 작업에 적합 (기본 추천).", en: "For complex work and everyday tasks (default)." },
    { id: "claude-sonnet-5-6", ko: "간단한 작업에 가장 효율적.", en: "Most efficient for simpler tasks." },
    { id: "claude-fable-5-2", ko: "가장 어려운 도전 과제에.", en: "For your toughest challenges." },
    { id: "claude-haiku-5-5", ko: "가장 빠른 응답.", en: "Fastest for quick answers." },
    { id: "claude-opus-5-5", ko: "일상적인 복잡한 작업에 적합 (이전 세대).", en: "Best for everyday, complex tasks (previous generation)." },
    { id: "claude-sonnet-5-5", ko: "간단한 작업에 효율적 (이전 세대).", en: "Efficient for simpler tasks (previous generation)." },
    { id: "claude-fable-5-1", ko: "가장 어렵고 오래 걸리는 작업에 적합 (이전 세대).", en: "Most capable for your hardest and longest-running tasks (previous generation)." },
    { id: "claude-haiku-4-5", ko: "가장 빠른 응답 (이전 세대).", en: "Fastest for quick answers (previous generation)." },
    { id: "claude-sonnet-5", ko: "일상 작업에 효율적 (이전 세대).", en: "Efficient for routine tasks (previous generation)." },
    { id: "claude-opus-5", ko: "일상적인 복잡한 작업에 적합 (이전 세대).", en: "Best for everyday, complex tasks (previous generation)." },
    { id: "claude-fable-5", ko: "가장 어렵고 오래 걸리는 작업에 적합 (이전 세대).", en: "Most capable for your hardest and longest-running tasks (previous generation)." },
    { id: "claude-opus-4-8", ko: "일상적인 복잡한 작업에 적합 (이전 세대).", en: "Best for everyday, complex tasks (previous generation)." },
    { id: "claude-opus-4-7", ko: "일상적인 복잡한 작업에 적합 (이전 세대).", en: "Best for everyday, complex tasks (previous generation)." },
    { id: "claude-opus-4-6", ko: "일상적인 복잡한 작업에 적합 (이전 세대).", en: "Best for everyday, complex tasks (previous generation)." },  ],
  codex: [
    { id: "gpt-6.2-sol", ko: "빠르고 코딩·일상 작업에 기본으로 쓰는 모델.", en: "Fast, go-to model for coding and everyday work." },
    { id: "gpt-6.2-astra", ko: "복잡한 코딩·전문 작업에 가장 강력한 모델.", en: "Our most capable model for complex coding and professional work." },
    { id: "gpt-6.1-terra", ko: "시각적 이해와 컴퓨터 사용에 강한 효율적 모델.", en: "Efficient model that excels at visual understanding and computer use." },
    { id: "gpt-6.1-sol", ko: "코딩·일상 작업용 이전 세대 모델.", en: "Previous generation model for coding and everyday work." },
    { id: "gpt-6-astra", ko: "복잡한 코딩·전문 작업용 이전 세대 모델.", en: "Previous generation model for complex coding and professional work." },
    { id: "gpt-6-sol", ko: "코딩·일상 작업용 레거시 모델.", en: "Legacy model for coding and everyday work." },
    { id: "gpt-6-luna", ko: "쉬운 작업에 빠르고 저렴한 모델.", en: "Fast and affordable model for easier tasks." },
    { id: "gpt-5.6-luna", ko: "간단한 작업용 레거시 빠른 모델 (현재 세션).", en: "Legacy fast model for simpler tasks (current)." },
  ],
  agy: [
    { id: "gemini-4-neon", ko: "Antigravity의 Gemini 4 계열 모델.", en: "Antigravity's Gemini 4 family model." },
    { id: "gemini-4-carbon", ko: "Antigravity의 Gemini 4 계열 모델.", en: "Antigravity's Gemini 4 family model." },
    { id: "gemini-4-hydrogen", ko: "Antigravity의 Gemini 4 계열 모델.", en: "Antigravity's Gemini 4 family model." },
    { id: "orchestrator", ko: "여러 모델을 조합해 계획·실행을 나누는 Antigravity 전용 모드.", en: "Antigravity's own mode that splits planning/execution across models." },
    { id: "claude-opus-5-5", ko: "Antigravity에서 선택 가능한 Claude Opus 모델.", en: "Claude Opus model selectable inside Antigravity." },
    { id: "claude-sonnet-5-5", ko: "Antigravity에서 선택 가능한 Claude Sonnet 모델 (현재 세션).", en: "Claude Sonnet model selectable inside Antigravity (current)." },
  ],
};
const EFFORT_DESCRIPTIONS = {
  low: { ko: "가장 빠르고 추론이 적음. 간단한 작업에.", en: "Fastest, least reasoning. For simple tasks." },
  medium: { ko: "균형 잡힌 추론 수준.", en: "Balanced reasoning level." },
  high: { ko: "더 깊은 추론. 복잡한 작업에.", en: "Deeper reasoning, for complex tasks." },
  xhigh: { ko: "매우 깊은 추론. 어려운 문제에.", en: "Very deep reasoning, for hard problems." },
  max: { ko: "가장 깊은 추론. 가장 어렵고 중요한 작업에.", en: "Maximum reasoning, for the hardest, highest-stakes work." },
};
// claude: `claude --help`로 직접 확인한 값. codex: 실제 Codex CLI의 reasoning 선택 화면(스크린샷)에 보인 4단계 — "More reasoning..."은 하위 메뉴로 보여 제외.
const EFFORT_LEVELS = {
  claude: ["low", "medium", "high", "xhigh", "max"],
  codex: ["low", "medium", "high", "xhigh"],
};
// agy(Antigravity)는 모델마다 선택 가능한 추론 단계 수가 다름 — 실제 CLI 화면(스크린샷)에서 모델별로 확인한 값만 기재.
const AGY_EFFORT_BY_MODEL = {
  "gemini-4-hydrogen": ["low", "medium", "high", "xhigh"],
  "gemini-4-carbon": ["low", "medium", "high"],
  "claude-opus-5-5": ["low", "medium", "high"],
  "claude-sonnet-5-5": ["low", "medium", "high"],
};
const effortIdsFor = (providerId, modelId) => {
  if (providerId === "agy") return AGY_EFFORT_BY_MODEL[modelId] || [];
  return EFFORT_LEVELS[providerId] || [];
};
const RECOMMENDED = {
  language: DEFAULT_CONFIG.language,
  mode: DEFAULT_CONFIG.mode,
  "orchestration.mode": DEFAULT_CONFIG.orchestrator.mode,
  "fallback.enabled": DEFAULT_CONFIG.orchestrator.fallback.enabled,
  "review.enabled": DEFAULT_CONFIG.orchestrator.review.enabled,
  "review.maxReworks": DEFAULT_CONFIG.orchestrator.review.maxReworks,
  "resume.enabled": DEFAULT_CONFIG.resume.enabled,
  "retry.enabled": DEFAULT_CONFIG.retry.enabled,
  "context.enabled": DEFAULT_CONFIG.context.enabled,
  "context.conciseAnswers": DEFAULT_CONFIG.context.conciseAnswers,
  "context.conciseStyle": DEFAULT_CONFIG.context.conciseStyle,
  "context.maxReadKiB": DEFAULT_CONFIG.context.maxReadKiB,
  "context.maxReadLines": DEFAULT_CONFIG.context.maxReadLines,
  "continuousGoal.enabled": DEFAULT_CONFIG.continuousGoal.enabled,
  "continuousGoal.maxCyclesPerRun": DEFAULT_CONFIG.continuousGoal.maxCyclesPerRun,
  "continuousGoal.circuitBreakerMaxNoProgress": DEFAULT_CONFIG.continuousGoal.circuitBreakerMaxNoProgress,
  "continuousGoal.externalResearchCycle": DEFAULT_CONFIG.continuousGoal.externalResearchCycle,
};
function recommendedFor(field, providers) {
  if (field.key === "brain.provider" || field.key === "muscle.provider") return providers.find((item) => item.runnable === true)?.id;
  return RECOMMENDED[field.key];
}
function draftValue(draft, key) {
  if (key === "language") return draft.language;
  if (key === "mode") return draft.mode;
  const parts = key.split(".");
  if (parts[0] === "orchestration") return draft.orchestrator[parts[1]];
  if (parts[0] === "brain" || parts[0] === "muscle") return draft.orchestrator[parts[0]][parts[1]];
  if (parts[0] === "fallback" || parts[0] === "review") return draft.orchestrator[parts[0]][parts[1]];
  return draft[parts[0]]?.[parts[1]];
}

export async function runTui({ host = null } = {}) {
  const config = loadConfig();
  // host를 지정하면 그 CLI의 orchestrator.hosts.<host> 설정만 편집한다.
  if (host) for (const role of ["brain", "muscle"]) config.orchestrator[role] = { effort: null, ...config.orchestrator.hosts[host]?.[role], provider: host };
  const resolveLanguage = (value) => resolveConfigLanguage({ language: value });
  let language = resolveLanguage(config.language);
  const buildText = () => language === "ko"
    ? { title: "Brain & Muscle 설정", project: "프로젝트", scope: "설정 범위: project", presets: "프리셋", choices: "설정 항목", selectValues: "값 선택", details: "상세 설명", promptSelect: "변경할 설정값을 선택하세요.", language: "언어", current: "현재 값", resume: "자동 재개", unsaved: "저장하지 않은 변경이 있습니다. s 저장 · 한 번 더 누르면 버리고 종료", saved: "설정을 저장했습니다.", hint: "↑↓ 이동 · Enter 선택 · r 기본값 · / 검색 · ? 도움말 · s 저장 · q 종료", search: "검색어", mode: "최적화 강도", orchestration: "실행 방식", brain: "Brain", muscle: "Muscle", fallback: "실패 대응", review: "검토·재개", goal: "지속 개선", context: "컨텍스트", enforced: "항상 적용", helpTitle: "단축키 도움말", resetDone: "기본값으로 되돌렸습니다.", askOrchestration: "실행 방식(single/orchestrator/auto): ", askBrain: "Brain provider(codex/claude/agy): ", askMuscle: "Muscle provider(codex/claude/agy): ", askResume: "자동 재개를 켤까요? (y/n): ", askLanguage: "언어(auto/ko/en): ", askGoal: "지속 개선(bm-goal) 자동 재진입을 켤까요? (y/n): " }
    : { title: "Brain & Muscle settings", project: "Project", scope: "Scope: project", presets: "Presets", choices: "Settings", selectValues: "Select Values", details: "Details", promptSelect: "Select a setting value to change.", language: "Language", current: "Current", resume: "Auto resume", unsaved: "Unsaved changes. s to save · press again to discard and exit", saved: "Settings saved.", hint: "↑↓ move · Enter select · r reset · / search · ? help · s save · q exit", search: "Search", mode: "Optimization", orchestration: "Execution", brain: "Brain", muscle: "Muscle", fallback: "Failure handling", review: "Review & resume", goal: "Continuous goal", context: "Context", enforced: "Always enforced", helpTitle: "Keyboard shortcuts", resetDone: "Reset to default.", askOrchestration: "Execution mode (single/orchestrator/auto): ", askBrain: "Brain provider (codex/claude/agy): ", askMuscle: "Muscle provider (codex/claude/agy): ", askResume: "Enable auto resume? (y/n): ", askLanguage: "Language (auto/ko/en): ", askGoal: "Enable continuous goal auto re-entry? (y/n): " };
  let text = buildText();
  const project = readScopedConfig("project");
  if (!input.isTTY || !output.isTTY) return runPromptTui(config, project, text);

  const draft = structuredClone(config);
  const changed = new Set();
  const providers = detectProviders();
  const providerIds = providers.map((provider) => provider.id);
  let presetDefinitions; let fields;
  const rebuild = () => {
    text = buildText();
    presetDefinitions = [
    { id: "closed", label: language === "ko" ? "안전하게 닫힘" : "Fully closed", description: language === "ko" ? "검증된 실행 경계와 보수적인 자동화를 사용합니다." : "Uses verified execution boundaries and conservative automation.", apply: (value) => { value.orchestrator.mode = "single"; value.orchestrator.fallback.enabled = false; value.resume.enabled = false; value.retry.enabled = false; } },
    { id: "developer", label: language === "ko" ? "개발자용" : "For developers", description: language === "ko" ? "Brain/Muscle 분리와 검토 흐름을 적극 사용합니다." : "Uses separated Brain/Muscle roles and review flow.", apply: (value) => { value.orchestrator.mode = "orchestrator"; value.orchestrator.fallback.enabled = true; value.resume.enabled = false; value.retry.enabled = true; } },
    { id: "open", label: language === "ko" ? "대부분 열림" : "Mostly open", description: language === "ko" ? "자동화 기능을 넓게 허용합니다. 실행 경계는 별도로 유지됩니다." : "Allows more automation while keeping execution boundaries.", apply: (value) => { value.orchestrator.mode = "auto"; value.orchestrator.fallback.enabled = true; value.resume.enabled = true; value.retry.enabled = true; } },
  ];
    fields = [
    { key: "language", category: text.language, label: text.language, get: () => draft.language, set: (value) => { draft.language = value; changed.add("language"); }, values: ["auto", "ko", "en"], description: language === "ko" ? "화면에 사용할 언어입니다. 선택 즉시 전체 문구에 적용되며, 다음 실행에도 유지하려면 저장하세요." : "Language used by the TUI. Changes apply immediately; save to keep it for the next launch.", detail: () => language === "ko" ? "auto는 Windows 환경의 언어를 감지합니다." : "auto detects the Windows environment language." },
    { key: "mode", category: text.mode, label: language === "ko" ? "최적화 강도" : "Optimization intensity", get: () => `${draft.mode} · ${modeName(draft.mode, language)}`, set: (value) => { draft.mode = Number(value); changed.add("mode"); }, type: "number", values: [1, 2, 3, 4, 5], description: language === "ko" ? "모델 번호가 아니라 작업에 허용하는 라우팅 정책입니다." : "A routing policy, not a model number.", detail: () => `1 ultra-low · 2 low · 3 balanced · 4 high · 5 ultra-high\n${language === "ko" ? "현재 3은 balanced 정책입니다." : "3 currently means balanced."}` },
    { key: "orchestration.mode", category: text.orchestration, label: language === "ko" ? "실행 흐름" : "Execution flow", get: () => orchestrationName(draft.orchestrator.mode, language), set: (value) => { draft.orchestrator.mode = value; changed.add("orchestration.mode"); }, values: ["single", "orchestrator", "auto"], description: language === "ko" ? "선호하는 방식을 기록합니다. 자동으로 전환하지는 않으며, 역할 분리는 /bm:orchestrate로 실행합니다." : "Records your preference. It does not switch automatically; run /bm:orchestrate to split roles.", detail: () => orchestrationDetail(draft.orchestrator.mode, language) },
    { key: "brain.provider", category: text.brain, label: language === "ko" ? "계획·검토 담당" : "Planning & review", get: () => providerLabel(draft.orchestrator.brain.provider, providers, language), set: (value) => { draft.orchestrator.brain.provider = value; changed.add("brain.provider"); }, values: providerIds, description: language === "ko" ? "계획을 만들고 실행 결과를 검토하는 provider입니다." : "Provider used for planning and review.", detail: () => providerDetail(draft.orchestrator.brain.provider, providers, language) },
    { key: "brain.model", category: text.brain, label: language === "ko" ? "Brain 모델" : "Brain model", get: () => draft.orchestrator.brain.model || (language === "ko" ? "미지정·세션 미확인" : "unset · session unknown"), set: (value) => { draft.orchestrator.brain.model = value || null; changed.add("brain.model"); }, type: "text", description: language === "ko" ? "검증된 세션에서 사용할 모델 ID입니다." : "Model ID used by the verified session.", detail: () => language === "ko" ? "실제 모델 목록이 확인되지 않으면 예시와 현재 설정을 구분해 표시합니다." : "When the actual model list is unknown, examples are separated from the current setting." },
    { key: "brain.effort", category: text.brain, label: language === "ko" ? "Brain 추론 노력" : "Brain effort", get: () => draft.orchestrator.brain.effort || (language === "ko" ? "미지정" : "unset"), set: (value) => { draft.orchestrator.brain.effort = value || null; changed.add("brain.effort"); }, type: "text", description: language === "ko" ? "Brain의 추론 노력 수준입니다." : "Reasoning effort for Brain.", detail: () => language === "ko" ? "provider가 허용하는 값만 사용해야 하며, 미확인 값은 추측하지 않습니다." : "Use only values accepted by the provider; unknown values are not guessed." },
    { key: "muscle.provider", category: text.muscle, label: language === "ko" ? "파일 변경 담당" : "File-change executor", get: () => providerLabel(draft.orchestrator.muscle.provider, providers, language), set: (value) => { draft.orchestrator.muscle.provider = value; changed.add("muscle.provider"); }, values: providerIds, description: language === "ko" ? "계획을 실제 작업으로 실행하는 provider입니다." : "Provider that executes the plan.", detail: () => providerDetail(draft.orchestrator.muscle.provider, providers, language) },
    { key: "muscle.model", category: text.muscle, label: language === "ko" ? "Muscle 모델" : "Muscle model", get: () => draft.orchestrator.muscle.model || (language === "ko" ? "미지정·세션 미확인" : "unset · session unknown"), set: (value) => { draft.orchestrator.muscle.model = value || null; changed.add("muscle.model"); }, type: "text", description: language === "ko" ? "실행에 사용할 모델 ID입니다." : "Model ID used for execution.", detail: () => language === "ko" ? "현재 설정과 실제 provider 모델 목록은 별도로 표시합니다." : "The current setting and actual provider model list are shown separately." },
    { key: "muscle.effort", category: text.muscle, label: language === "ko" ? "Muscle 추론 노력" : "Muscle effort", get: () => draft.orchestrator.muscle.effort || (language === "ko" ? "미지정" : "unset"), set: (value) => { draft.orchestrator.muscle.effort = value || null; changed.add("muscle.effort"); }, type: "text", description: language === "ko" ? "Muscle의 추론 노력 수준입니다." : "Reasoning effort for Muscle.", detail: () => language === "ko" ? "provider별 허용 범위가 다를 수 있습니다." : "Accepted ranges may differ by provider." },
    { key: "fallback.enabled", category: text.fallback, label: language === "ko" ? "Fallback 사용" : "Enable fallback", get: () => onOff(draft.orchestrator.fallback.enabled, language), set: (value) => { draft.orchestrator.fallback.enabled = value; changed.add("fallback.enabled"); }, type: "boolean", description: language === "ko" ? "quota 소진이 확인되면 설정한 후보 모델로 이어서 실행합니다." : "Continues with a configured candidate model after confirmed quota exhaustion.", detail: () => language === "ko" ? `현재 ${draft.orchestrator.fallback.enabled ? "켜짐" : "꺼짐"}. 후보는 orchestrator.fallback.brain/muscle에 [{"model":"..."}]로 지정합니다. 후보가 없으면 전환하지 않습니다.` : `Currently ${draft.orchestrator.fallback.enabled ? "ON" : "OFF"}. Set candidates in orchestrator.fallback.brain/muscle as [{"model":"..."}]. Nothing happens without candidates.` },
    { key: "review.enabled", category: text.review, label: language === "ko" ? "결과 검토" : "Review result", get: () => onOff(draft.orchestrator.review.enabled, language), set: (value) => { draft.orchestrator.review.enabled = value; changed.add("review.enabled"); }, type: "boolean", description: language === "ko" ? "실행 결과를 Brain이 다시 확인합니다." : "Brain checks the execution result again.", detail: () => `${language === "ko" ? "재구현" : "re-implementations"}: ${draft.orchestrator.review.maxReworks}` },
    { key: "review.maxReworks", category: text.review, label: language === "ko" ? "재구현 횟수" : "Re-implementations", get: () => draft.orchestrator.review.maxReworks, set: (value) => { draft.orchestrator.review.maxReworks = Number(value); changed.add("review.maxReworks"); }, type: "number", values: [0, 1, 2, 3, 4], description: language === "ko" ? "검토가 FAIL일 때 다시 구현하는 최대 횟수입니다." : "Maximum re-implementations after a failed review.", detail: () => language === "ko" ? "다 쓰고도 FAIL이면 NEEDS_USER로 멈춥니다. 결과 검토가 꺼져 있으면 쓰지 않습니다." : "If it still fails, the run stops as NEEDS_USER. Unused when review is off." },
    { key: "resume.enabled", category: text.review, label: language === "ko" ? "자동 재개" : "Auto resume", get: () => onOff(draft.resume.enabled, language), set: (value) => { draft.resume.enabled = value; changed.add("resume.enabled"); }, type: "boolean", description: language === "ko" ? "검증된 범위에서 대기 작업을 다시 시도합니다." : "Retries waiting work within verified boundaries.", detail: () => language === "ko" ? "닫힌 세션을 부활시키거나 미확인 quota를 추측하지 않습니다." : "It does not resurrect closed sessions or guess unknown quotas." },
    { key: "retry.enabled", category: text.fallback, label: language === "ko" ? "일시 오류 재시도" : "Retry transient errors", get: () => onOff(draft.retry.enabled, language), set: (value) => { draft.retry.enabled = value; changed.add("retry.enabled"); }, type: "boolean", description: language === "ko" ? "계획·검토 단계의 일시적인 연결 오류를 다시 시도합니다." : "Retries transient connection errors in the planning and review steps.", detail: () => language === "ko" ? "파일을 고치는 구현 단계는 다시 시도하지 않습니다. 횟수는 resume.max_retries를 따릅니다." : "The implementation step is never retried. The limit is resume.max_retries." },
    { key: "continuousGoal.enabled", category: text.goal, label: language === "ko" ? "지속 개선 자동 재진입" : "Continuous goal hook", get: () => onOff(draft.continuousGoal?.enabled, language), set: (value) => { draft.continuousGoal.enabled = value; changed.add("continuousGoal.enabled"); }, type: "boolean", description: language === "ko" ? "/bm:goal 실행 시 Stop hook으로 다음 사이클을 자동으로 이어갑니다." : "Uses Stop hook to automatically continue cycles during /bm:goal.", detail: () => language === "ko" ? "진전 기록 시 stop_blocks가 초기화되며, bm goal pause로 언제든 중단할 수 있습니다." : "Progress resets stop_blocks; pause anytime with bm goal pause." },
    { key: "continuousGoal.maxCyclesPerRun", category: text.goal, label: language === "ko" ? "실행당 재진입 한도" : "Max stop blocks per run", get: () => draft.continuousGoal?.maxCyclesPerRun ?? 10, set: (value) => { draft.continuousGoal.maxCyclesPerRun = Number(value); changed.add("continuousGoal.maxCyclesPerRun"); }, type: "number", values: [3, 5, 10, 20, 50], description: language === "ko" ? "진전 기록 없이 턴이 끝날 때 자동으로 다시 붙잡는 최대 횟수입니다." : "Max automatic re-entries without recorded progress.", detail: () => language === "ko" ? "bm goal record --progress true가 호출될 때마다 0으로 초기화됩니다." : "Resets to 0 whenever bm goal record --progress true runs." },
    { key: "continuousGoal.circuitBreakerMaxNoProgress", category: text.goal, label: language === "ko" ? "무진행 서킷 브레이커" : "No-progress circuit breaker", get: () => draft.continuousGoal?.circuitBreakerMaxNoProgress ?? 5, set: (value) => { draft.continuousGoal.circuitBreakerMaxNoProgress = Number(value); changed.add("continuousGoal.circuitBreakerMaxNoProgress"); }, type: "number", values: [2, 3, 5, 10, 20], description: language === "ko" ? "연속 --progress false가 이 횟수에 도달하면 안전 중단합니다." : "Stops safely after this many consecutive --progress false records.", detail: () => language === "ko" ? "기본값은 5회입니다. 더 길게 돌리려면 10 이상으로 설정하세요." : "Default is 5. Raise to 10+ for longer unattended runs." },
    { key: "continuousGoal.externalResearchCycle", category: text.goal, label: language === "ko" ? "외부 조사 주기" : "External research cycle", get: () => draft.continuousGoal?.externalResearchCycle || "when_exhausted", set: (value) => { draft.continuousGoal.externalResearchCycle = value; changed.add("continuousGoal.externalResearchCycle"); }, values: ["when_exhausted", "every_cycle", "every_3_cycles", "every_5_cycles"], description: language === "ko" ? "새 개선 후보가 필요할 때 외부 사례·GitHub 조사를 수행하는 주기입니다." : "How often to run external research for new improvement items.", detail: () => language === "ko" ? "when_exhausted는 백로그가 비었을 때 바로 조사를 요청합니다." : "when_exhausted triggers research when pending_items is empty." },
    { key: "context.enabled", category: text.context, label: language === "ko" ? "컨텍스트 압축" : "Context compression", get: () => onOff(draft.context.enabled, language), set: (value) => { draft.context.enabled = value; changed.add("context.enabled"); }, type: "boolean", description: language === "ko" ? "반복·불필요한 컨텍스트를 줄이는 정책입니다." : "Reduces repeated or unnecessary context.", detail: () => language === "ko" ? "원문 보존 정책은 별도로 유지됩니다." : "Original preservation remains a separate policy." },
    { key: "context.conciseAnswers", category: text.context, label: language === "ko" ? "답변 압축" : "Concise answers", get: () => onOff(draft.context.conciseAnswers, language), set: (value) => { draft.context.conciseAnswers = value; changed.add("context.conciseAnswers"); }, type: "boolean", description: language === "ko" ? "인사말·예고·마무리 요약 없이 짧게 답하게 합니다." : "Asks the model to skip filler and answer briefly.", detail: () => language === "ko" ? "다음에 시작하는 세션부터 적용됩니다. 코드·오류·경고는 그대로 둡니다." : "Applies from the next session. Code, errors and warnings stay verbatim." },
    { key: "context.conciseStyle", category: text.context, label: language === "ko" ? "답변 압축 강도" : "Concise style", get: () => draft.context.conciseStyle || "concise", set: (value) => { draft.context.conciseStyle = value; changed.add("context.conciseStyle"); }, values: ["off", "terse", "concise", "ultra"], description: language === "ko" ? "답변 압축 지시의 강도입니다. 언어 설정(ko/en/auto)에 맞게 생성됩니다." : "Intensity of concise response instructions, localized by language setting.", detail: () => language === "ko" ? "off 끔 · terse 완만 · concise 기본 · ultra 최소 단문. context.concisePrompt가 있으면 사용자 문구가 우선됩니다." : "off disables · terse mild · concise default · ultra minimal. context.concisePrompt overrides when set." },
    { key: "context.maxReadKiB", category: text.context, label: language === "ko" ? "큰 파일 읽기 차단(KiB)" : "Large read limit (KiB)", get: () => draft.context.maxReadKiB, set: (value) => { draft.context.maxReadKiB = Number(value) || 0; changed.add("context.maxReadKiB"); }, type: "number", values: [0, 20, 40, 80, 160], description: language === "ko" ? "이 크기를 넘는 파일은 통째로 읽지 못하게 합니다. 0은 끄기입니다." : "Blocks whole-file reads above this size. 0 turns it off.", detail: () => language === "ko" ? "PreToolUse가 전달되는 host(Claude Code·Codex)에서 동작합니다. 예외 확장자는 context.readIgnoreExtensions로 설정합니다." : "Runs on hosts that send PreToolUse (Claude Code, Codex). Configure exceptions via context.readIgnoreExtensions." },
    { key: "context.maxReadLines", category: text.context, label: language === "ko" ? "구간 읽기 최대 줄 수" : "Max read lines", get: () => draft.context.maxReadLines, set: (value) => { draft.context.maxReadLines = Number(value) || 0; changed.add("context.maxReadLines"); }, type: "number", values: [0, 200, 400, 800, 1600], description: language === "ko" ? "큰 파일에서 limit만으로 과도하게 읽는 것을 막습니다. 0은 제한 없음." : "Prevents bypassing large-read guards with huge limit values. 0 disables.", detail: () => language === "ko" ? "큰 파일 읽기 한도(maxReadKiB)와 함께 동작합니다." : "Applies together with maxReadKiB." },
    { key: "guardrails", category: text.enforced, label: language === "ko" ? "보안 경계" : "Security boundaries", get: () => language === "ko" ? "항상 적용" : "Always on", readonly: true, description: language === "ko" ? "샌드박스, 승인 저장 위치, 자격 증명 폴더 거부 같은 보호 규칙입니다." : "Protection rules such as sandboxing, external approval storage, and credential-folder refusal.", detail: () => language === "ko" ? "이 화면의 프리셋이나 provider 선택으로 해제되지 않습니다." : "Presets and provider choices cannot disable these rules." },
    ];
    if (host) {
      presetDefinitions = [];
      fields = fields.filter((field) => /^(language|brain\.(model|effort)|muscle\.(model|effort)|review\.(enabled|maxReworks)|context\.(conciseAnswers|conciseStyle|maxReadKiB|maxReadLines))$/.test(field.key));
    }
  };
  rebuild();
  let selected = 0; let valueSelected = 0; let preset = 0; let search = ""; let busy = false; let panel = "settings"; let notice = ""; let saved = false; let showHelp = false;
  let finish; const finished = new Promise((resolve) => { finish = resolve; });
  const projectName = basename(projectRoot());
  const visible = () => fields.filter((field) => {
    if (!search) return true;
    const q = search.toLowerCase();
    return field.label.toLowerCase().includes(q)
      || field.key.toLowerCase().includes(q)
      || field.category.toLowerCase().includes(q)
      || (field.description || "").toLowerCase().includes(q);
  });
  const optionsFor = (field) => {
    if (!field) return [];
    if (field.key === "brain.model" || field.key === "muscle.model") {
      const providerId = field.key === "brain.model" ? draft.orchestrator.brain.provider : draft.orchestrator.muscle.provider;
      const catalog = MODEL_CATALOG[providerId] || [];
      const options = catalog.map((model) => ({ value: model.id, label: model.id, description: language === "ko" ? model.ko : model.en }));
      options.push({ value: "__edit__", label: language === "ko" ? "직접 입력..." : "Edit manually...", description: language === "ko" ? "목록에 없는 모델 ID를 직접 입력합니다. 새 모델이 나왔는데 목록이 아직 안 바뀌었을 때 사용하세요." : "Type a model ID not in the list. Use this when a new model exists but the catalog hasn't been updated yet." });
      return options;
    }
    if (field.key === "brain.effort" || field.key === "muscle.effort") {
      const role = field.key === "brain.effort" ? "brain" : "muscle";
      const ids = effortIdsFor(draft.orchestrator[role].provider, draft.orchestrator[role].model);
      const options = ids.map((id) => ({ value: id, label: id, description: language === "ko" ? EFFORT_DESCRIPTIONS[id]?.ko : EFFORT_DESCRIPTIONS[id]?.en }));
      options.push({ value: "__edit__", label: language === "ko" ? "직접 입력..." : "Edit manually...", description: language === "ko" ? "목록에 없는 값을 직접 입력합니다." : "Type a value not in the list." });
      return options;
    }
    const recommended = recommendedFor(field, providers);
    const tag = (value) => value === recommended ? (language === "ko" ? " (추천)" : " (Recommended)") : "";
    if (field.values) return field.values.map((value) => {
      const label = field.key === "language" ? (value === "auto" ? (language === "ko" ? "auto · 환경 감지" : "auto · detect environment") : value === "ko" ? "한국어" : "English")
        : field.key === "mode" ? `${value} · ${modeName(value, language)}`
        : field.key === "orchestration.mode" ? orchestrationName(value, language)
          : field.key.endsWith("provider") ? providerLabel(value, providers, language)
            : field.type === "boolean" ? onOff(value, language) : String(value);
      const description = field.key === "mode" ? modeDetail(value, language)
        : field.key === "orchestration.mode" ? orchestrationDetail(value, language)
          : field.key === "language" ? languageDetail(value, language)
            : field.key.endsWith("provider") ? providerDetail(value, providers, language) : field.description;
      return { value, label: `${label}${tag(value)}`, description };
    });
    if (field.type === "boolean") return [{ value: true, label: `${onOff(true, language)}${tag(true)}`, description: field.description }, { value: false, label: `${onOff(false, language)}${tag(false)}`, description: field.description }];
    return [{ value: "__edit__", label: language === "ko" ? "직접 입력..." : "Edit manually...", description: field.description }];
  };
  const render = () => {
    // 한 번에 써서 깜박임을 줄인다. 줄 끝과 화면 아래의 이전 내용은 지운다.
    const frame = []; const print = (line) => frame.push(line.replace(/[\x00-\x1f\x7f-\x9f]/g, " "));
    const shown = visible(); if (selected >= shown.length) selected = Math.max(0, shown.length - 1);
    const maxWidth = terminalWidth(output.columns);
    const screenHeight = output.rows || 24;
    const narrow = maxWidth < 110 || screenHeight < 16; const current = shown[selected];
    const dirtyBadge = changed.size ? (language === "ko" ? `  ·  미저장 ${changed.size}개` : `  ·  ${changed.size} unsaved`) : "";
    print(clipToWidth(`${text.title}  ·  ${text.project}: ${projectName}${host ? ` (${host})` : ""}  ·  ${text.scope}${dirtyBadge}`, maxWidth));
    if (presetDefinitions.length) {
      print(clipToWidth(`${text.presets}  ←/→ preview · p apply`, maxWidth));
      print(clipToWidth(presetDefinitions.map((item, index) => `${index === preset ? "[✓ " : "[  "}${item.label}]`).join("  "), maxWidth));
    }
    if (search) print(clipToWidth(`${text.search}: ${search} (${shown.length})`, maxWidth));
    const leftWidth = narrow ? maxWidth : Math.floor(maxWidth * 0.43); const rightWidth = narrow ? maxWidth : maxWidth - leftWidth - 3;
    const categoryIcon = (category) => category === text.language ? "🌐"
      : category === text.mode ? "⚙️"
      : category === text.orchestration ? "🔀"
      : category === text.brain ? "🧠"
      : category === text.muscle ? "💪"
      : category === text.fallback ? "🛟"
      : category === text.review ? "🔍"
      : category === text.goal ? "♾️"
      : category === text.context ? "📦"
      : category === text.enforced ? "🔒" : "▸";
    const rows = [];
    let lastCategory = null; let selectedRow = 0;
    shown.forEach((field, index) => {
      if (field.category !== lastCategory) { rows.push(`${categoryIcon(field.category)} ${field.category}`); lastCategory = field.category; }
      const cursor = panel === "settings" && index === selected ? "❯" : " ";
      const dirty = changed.has(field.key) ? "• " : "";
      rows.push(`${cursor} ${dirty}${field.label}: ${field.get()}`);
      if (index === selected) selectedRow = rows.length - 1;
    });
    if (!rows.length) rows.push(language === "ko" ? "검색 결과 없음" : "No matching settings");
    const options = optionsFor(current);
    const selectedOption = options[valueSelected] || options[0];
    const values = panel === "values" ? options.map((option, index) => `${index === valueSelected ? "❯" : " "} ${option.label}`) : [text.promptSelect];
    const innerWidth = Math.max(4, rightWidth - 2);
    const wrap = (value) => String(value).split("\n").flatMap((part) => wrapText(part, innerWidth));
    const detail = showHelp
      ? [
          text.helpTitle,
          "",
          ...(language === "ko"
            ? [
                "↑ / ↓       항목·옵션 이동",
                "← / →       프리셋 미리보기",
                "p           현재 프리셋 적용",
                "Enter/Space 값 선택 열기/확정",
                "Tab         설정 ↔ 값 포커스 전환",
                "/           라벨·키·설명 검색",
                "r           선택 항목 기본값 복원",
                "?           이 도움말 닫기/열기",
                "s           변경 사항 저장 후 종료",
                "Esc / q     검색 해제 · 뒤로 · 종료",
              ]
            : [
                "↑ / ↓       Move selection",
                "← / →       Preview preset",
                "p           Apply preset",
                "Enter/Space Open/confirm value",
                "Tab         Switch settings/values",
                "/           Search label/key/desc",
                "r           Reset item to default",
                "?           Toggle this help",
                "s           Save and exit",
                "Esc / q     Clear search/back/exit",
              ]),
        ]
      : current ? [
      current.label,
      ...wrap(`${text.current}: ${current.get()}`),
      "",
      ...wrap(current.description),
      ...(panel === "values" && selectedOption && selectedOption.description && selectedOption.description !== current.description ? ["", ...wrap(selectedOption.description)] : []),
    ] : [];
    const footer = narrow ? wrapText(notice || text.hint, maxWidth) : [notice || text.hint];
    const footerLines = footer.slice(0, Math.max(1, screenHeight - frame.length - 3));
    const bodyHeight = Math.max(1, screenHeight - frame.length - footerLines.length - 2);
    const windowOf = (items, index, height) => {
      const start = Math.min(Math.max(0, index - Math.floor(height / 2)), Math.max(0, items.length - height));
      return items.slice(start, start + height);
    };
    if (narrow) {
      const choosing = panel === "values";
      const description = choosing ? selectedOption?.description : current?.description;
      const listHeight = Math.max(1, bodyHeight - (description && bodyHeight > 3 ? 1 : 0));
      const items = choosing ? values : rows;
      boxLines(choosing ? text.selectValues : text.choices, windowOf(items, choosing ? valueSelected : selectedRow, listHeight), leftWidth).forEach(print);
      if (description && bodyHeight > 3) print(clipToWidth(description, maxWidth));
    } else {
      const left = boxLines(text.choices, windowOf(rows, selectedRow, bodyHeight), leftWidth, bodyHeight);
      const valueHeight = Math.min(values.length, Math.max(1, bodyHeight - 5));
      const settingsBox = boxLines(text.selectValues, windowOf(values, valueSelected, valueHeight), rightWidth);
      const detailHeight = Math.max(0, left.length - settingsBox.length - 3);
      const right = [...settingsBox, "", ...boxLines(text.details, detail, rightWidth, detailHeight)];
      for (let index = 0; index < left.length; index += 1) print(`${fitWidth(left[index], leftWidth)} │ ${fitWidth(right[index] || "", rightWidth)}`);
    }
    footerLines.forEach((line) => print(clipToWidth(line, maxWidth)));
    output.write(`\x1b[H${frame.map((line) => `${line}\x1b[K`).join("\n")}\x1b[J`);
  };
  const promptEdit = async (field) => {
    input.off("keypress", onKey);
    input.setRawMode(false); input.pause();
    const rl = readline.createInterface({ input, output });
    let value = "";
    try { value = await rl.question(`${field.label} [${field.get()}]: `); }
    catch (error) { if (error?.code !== "ABORT_ERR") throw error; }
    finally { rl.close(); input.resume(); input.setRawMode(true); input.on("keypress", onKey); }
    if (value.trim()) field.set(value.trim());
    render();
  };
  const save = () => {
    try { writeConfig(projectFromDraft(draft, project, changed, host)); saved = true; finish(); }
    catch (error) { notice = error.message; render(); }
  };
  // 저장하지 않은 변경이 있으면 한 번 더 눌러야 종료한다.
  const quit = () => { if (!changed.size || notice === text.unsaved) return finish(); notice = text.unsaved; render(); };
  const onKey = async (value, key = {}) => {
    if (busy) return;
    if (key.ctrl && key.name === "c") return finish();
    const quitting = key.name === "escape" || String(value).toLowerCase() === "q";
    if (!quitting) notice = "";
    const count = visible().length;
    if (value === "?") { showHelp = !showHelp; render(); return; }
    if (quitting && showHelp) { showHelp = false; render(); return; }
    if (typeof value === "string" && value.toLowerCase() === "r" && panel === "settings") {
      const field = visible()[selected];
      const rec = field && !field.readonly ? recommendedFor(field, providers) : undefined;
      if (rec !== undefined) {
        field.set(rec); changed.add(field.key);
        if (field.key === "language") { language = resolveLanguage(draft.language); rebuild(); }
        notice = `${field.label}: ${text.resetDone}`;
        render();
      }
      return;
    }
    if (quitting && search) { search = ""; selected = 0; panel = "settings"; render(); return; }
    if (typeof value === "string" && value.toLowerCase() === "s") { save(); return; }
    if (!count && !quitting && value !== "/") return;
    if (key.name === "tab") { panel = panel === "settings" ? "values" : "settings"; render(); return; }
    if (key.name === "down" || key.name === "up") {
      if (panel === "values") {
        const options = optionsFor(visible()[selected]); if (options.length) valueSelected = (valueSelected + (key.name === "down" ? 1 : options.length - 1)) % options.length;
      } else selected = (selected + (key.name === "down" ? 1 : count - 1)) % count;
      render(); return;
    }
    if (presetDefinitions.length && (key.name === "left" || key.name === "right")) { preset = (preset + (key.name === "right" ? 1 : presetDefinitions.length - 1)) % presetDefinitions.length; render(); return; }
    if (value === "/") {
      busy = true; input.off("keypress", onKey); input.setRawMode(false); input.pause(); const rl = readline.createInterface({ input, output }); output.write("\n"); try { search = (await rl.question(`${text.search}: `)).trim(); } catch { search = ""; } rl.close(); input.resume(); input.setRawMode(true); input.on("keypress", onKey); busy = false; selected = 0; panel = "settings"; render(); return;
    }
    if (typeof value === "string" && value.toLowerCase() === "p" && presetDefinitions.length) { presetDefinitions[preset].apply(draft); for (const key of ["orchestration.mode", "fallback.enabled", "resume.enabled", "retry.enabled"]) changed.add(key); render(); return; }
    if (key.name === "escape") { if (panel === "values") { panel = "settings"; render(); return; } quit(); return; }
    if (typeof value === "string" && value.toLowerCase() === "q") { quit(); return; }
    if (key.name !== "return" && value !== " ") return;
    const field = visible()[selected]; if (!field) return;
    if (panel === "settings") { if (field.readonly) return; panel = "values"; const options = optionsFor(field); const currentValue = draftValue(draft, field.key); valueSelected = Math.max(0, options.findIndex((option) => option.value === currentValue)); render(); return; }
    const option = optionsFor(field)[valueSelected];
    if (!option) return;
    if (option.value === "__edit__") { panel = "settings"; busy = true; await promptEdit(field); busy = false; return; }
    field.set(option.value); changed.add(field.key);
    if (field.key === "language") { language = resolveLanguage(draft.language); rebuild(); }
    panel = "settings"; render();
  };
  output.write("\x1b[2J"); emitKeypressEvents(input); input.setRawMode(true); input.resume(); input.on("keypress", onKey); output.on("resize", render); render();
  await finished;
  input.off("keypress", onKey); output.off("resize", render); input.setRawMode(false); input.pause();
  console.log(saved ? `\n${text.saved}` : "");
}

function projectFromDraft(draft, project, changed, host) {
  const next = structuredClone(project);
  if (changed.has("language")) next.language = draft.language;
  if (changed.has("mode")) next.mode = draft.mode;
  for (const key of ["orchestration.mode", "brain.provider", "brain.model", "brain.effort", "muscle.provider", "muscle.model", "muscle.effort", "fallback.enabled", "review.enabled", "review.maxReworks"]) {
    if (!changed.has(key)) continue;
    const [section, field] = key.split(".");
    next.orchestrator ??= {};
    if (host && (section === "brain" || section === "muscle")) {
      next.orchestrator.hosts ??= {}; next.orchestrator.hosts[host] ??= {}; next.orchestrator.hosts[host][section] ??= {};
      next.orchestrator.hosts[host][section][field] = draft.orchestrator[section][field];
      continue;
    }
    if (section === "orchestration") next.orchestrator.mode = draft.orchestrator.mode;
    else { next.orchestrator[section] ??= {}; next.orchestrator[section][field] = draft.orchestrator[section][field]; }
  }
  if (changed.has("resume.enabled")) { next.resume ??= {}; next.resume.enabled = draft.resume.enabled; }
  if (changed.has("retry.enabled")) { next.retry ??= {}; next.retry.enabled = draft.retry.enabled; }
  for (const field of ["enabled", "maxCyclesPerRun", "circuitBreakerMaxNoProgress", "externalResearchCycle"]) {
    if (changed.has(`continuousGoal.${field}`)) { next.continuousGoal ??= {}; next.continuousGoal[field] = draft.continuousGoal[field]; }
  }
  for (const field of ["enabled", "conciseAnswers", "conciseStyle", "maxReadKiB", "maxReadLines"]) if (changed.has(`context.${field}`)) { next.context ??= {}; next.context[field] = draft.context[field]; }
  return next;
}

async function runPromptTui(config, project, text) {
  const rl = readline.createInterface({ input, output });
  console.log(`${text.title}\n`);
  console.log(`${text.current}: ${config.mode}, ${text.resume}: ${config.resume.enabled ? "ON" : "OFF"}`);
  const orchestration = config.orchestrator || {};
  console.log(`${text.orchestration}: ${orchestration.mode || "single"}, ${text.brain}: ${orchestration.brain?.provider || "N/A"}, ${text.muscle}: ${orchestration.muscle?.provider || "N/A"}`);
  const mode = (await rl.question(`${text.mode} [${config.mode}]: `)).trim();
  if (/^[1-5]$/.test(mode)) project.mode = Number(mode);
  const lang = (await rl.question(`${text.askLanguage}[${config.language}]: `)).trim();
  if (["auto", "ko", "en"].includes(lang)) project.language = lang;
  const runMode = (await rl.question(`${text.askOrchestration}[${orchestration.mode || "single"}]: `)).trim();
  if (["single", "orchestrator", "auto"].includes(runMode)) project.orchestrator = { ...(config.orchestrator || {}), ...(project.orchestrator || {}), mode: runMode };
  const brain = (await rl.question(`${text.askBrain}[${orchestration.brain?.provider || ""}]: `)).trim();
  if (["codex", "claude", "agy"].includes(brain)) project.orchestrator = { ...(config.orchestrator || {}), ...(project.orchestrator || {}), brain: { ...(config.orchestrator?.brain || {}), ...(project.orchestrator?.brain || {}), provider: brain } };
  const muscle = (await rl.question(`${text.askMuscle}[${orchestration.muscle?.provider || ""}]: `)).trim();
  if (["codex", "claude", "agy"].includes(muscle)) project.orchestrator = { ...(config.orchestrator || {}), ...(project.orchestrator || {}), muscle: { ...(config.orchestrator?.muscle || {}), ...(project.orchestrator?.muscle || {}), provider: muscle } };
  const resume = (await rl.question(`${text.askResume}[${config.resume.enabled ? "y" : "n"}]: `)).trim();
  if (/^[yn]$/i.test(resume)) project.resume = { ...(config.resume || {}), ...(project.resume || {}), enabled: resume.toLowerCase() === "y" };
  const goalEnabled = (await rl.question(`${text.askGoal}[${config.continuousGoal?.enabled ? "y" : "n"}]: `)).trim();
  if (/^[yn]$/i.test(goalEnabled)) project.continuousGoal = { ...(config.continuousGoal || {}), ...(project.continuousGoal || {}), enabled: goalEnabled.toLowerCase() === "y" };
  writeConfig(project); rl.close(); console.log(text.saved);
}
