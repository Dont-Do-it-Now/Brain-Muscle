import readline from "node:readline/promises";
import { emitKeypressEvents } from "node:readline";
import { stdin as input, stdout as output } from "node:process";
import { loadConfig, readScopedConfig, writeConfig } from "./config.mjs";

const markPattern = /\p{Mark}/u;
function charWidth(char) {
  const code = char.codePointAt(0);
  if (markPattern.test(char) || (code >= 0x200b && code <= 0x200f)) return 0;
  if (code >= 0x1100 && (code <= 0x115f || code === 0x2329 || code === 0x232a || (code >= 0x2e80 && code <= 0xa4cf) || (code >= 0xac00 && code <= 0xd7a3) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe10 && code <= 0xfe6f) || (code >= 0xff00 && code <= 0xffe6))) return 2;
  return 1;
}
export function displayWidth(value) { return [...String(value)].reduce((sum, char) => sum + charWidth(char), 0); }
export function clipToWidth(value, maxWidth) {
  const text = String(value); if (maxWidth <= 0) return ""; if (displayWidth(text) <= maxWidth) return text;
  let result = ""; let width = 0; const limit = Math.max(0, maxWidth - 1);
  for (const char of text) { const next = charWidth(char); if (width + next > limit) break; result += char; width += next; }
  return `${result}…`;
}

export async function runTui() {
  const config = loadConfig();
  const language = config.language === "auto" ? (process.env.LANG?.toLowerCase().startsWith("ko") ? "ko" : "en") : config.language;
  const text = language === "ko"
    ? { title: "Brain & Muscle 설정", current: "현재 최적화 강도", resume: "자동 재개", orchestration: "오케스트레이션", brain: "Brain provider", muscle: "Muscle provider", mode: "최적화 강도 1~5 (Enter=유지): ", askOrchestration: "모드 single/orchestrator/auto (Enter=유지): ", askBrain: "Brain provider codex/claude (Enter=유지): ", askMuscle: "Muscle provider codex/claude (Enter=유지): ", askResume: "자동 재개를 켤까요? (y/n, Enter=유지): ", saved: "설정을 저장했습니다.", hint: "Tab/↑↓ 이동 · Enter 변경/편집 · / 검색 · Esc 취소 · s 저장", search: "검색어" }
    : { title: "Brain & Muscle settings", current: "Optimization mode", resume: "Auto resume", orchestration: "Orchestration", brain: "Brain provider", muscle: "Muscle provider", mode: "Optimization mode 1-5 (Enter=keep): ", askOrchestration: "Mode single/orchestrator/auto (Enter=keep): ", askBrain: "Brain provider codex/claude (Enter=keep): ", askMuscle: "Muscle provider codex/claude (Enter=keep): ", askResume: "Enable auto resume? (y/n, Enter=keep): ", saved: "Settings saved.", hint: "Tab/↑↓ move · Enter edit · / search · Esc cancel · s save", search: "Search" };
  const project = readScopedConfig("project");
  if (!input.isTTY || !output.isTTY) return runPromptTui(config, project, text);

  const draft = structuredClone(config);
  const changed = new Set();
  const fields = [
    { key: "mode", label: text.current, get: () => draft.mode, set: (value) => { draft.mode = Number(value); changed.add("mode"); }, type: "number" },
    { key: "orchestration.mode", label: text.orchestration, get: () => draft.orchestrator.mode, set: (value) => { draft.orchestrator.mode = value; changed.add("orchestration.mode"); }, values: ["single", "orchestrator", "auto"] },
    { key: "brain.provider", label: text.brain, get: () => draft.orchestrator.brain.provider || "N/A", set: (value) => { draft.orchestrator.brain.provider = value; changed.add("brain.provider"); }, values: ["codex", "claude"] },
    { key: "brain.model", label: "Brain model", get: () => draft.orchestrator.brain.model || "N/A", set: (value) => { draft.orchestrator.brain.model = value || null; changed.add("brain.model"); }, type: "text" },
    { key: "brain.effort", label: "Brain effort", get: () => draft.orchestrator.brain.effort || "N/A", set: (value) => { draft.orchestrator.brain.effort = value || null; changed.add("brain.effort"); }, type: "text" },
    { key: "muscle.provider", label: text.muscle, get: () => draft.orchestrator.muscle.provider || "N/A", set: (value) => { draft.orchestrator.muscle.provider = value; changed.add("muscle.provider"); }, values: ["codex", "claude"] },
    { key: "muscle.model", label: "Muscle model", get: () => draft.orchestrator.muscle.model || "N/A", set: (value) => { draft.orchestrator.muscle.model = value || null; changed.add("muscle.model"); }, type: "text" },
    { key: "muscle.effort", label: "Muscle effort", get: () => draft.orchestrator.muscle.effort || "N/A", set: (value) => { draft.orchestrator.muscle.effort = value || null; changed.add("muscle.effort"); }, type: "text" },
    { key: "fallback.enabled", label: "Fallback", get: () => draft.orchestrator.fallback.enabled, set: (value) => { draft.orchestrator.fallback.enabled = value; changed.add("fallback.enabled"); }, type: "boolean" },
    { key: "review.enabled", label: "Review", get: () => draft.orchestrator.review.enabled, set: (value) => { draft.orchestrator.review.enabled = value; changed.add("review.enabled"); }, type: "boolean" },
    { key: "review.maxRounds", label: "Review max rounds", get: () => draft.orchestrator.review.maxRounds, set: (value) => { draft.orchestrator.review.maxRounds = Number(value); changed.add("review.maxRounds"); }, type: "number" },
    { key: "resume.enabled", label: text.resume, get: () => draft.resume.enabled, set: (value) => { draft.resume.enabled = value; changed.add("resume.enabled"); }, type: "boolean" },
    { key: "retry.enabled", label: "Retry", get: () => draft.retry.enabled, set: (value) => { draft.retry.enabled = value; changed.add("retry.enabled"); }, type: "boolean" },
    { key: "context.enabled", label: "Context compression", get: () => draft.context.enabled, set: (value) => { draft.context.enabled = value; changed.add("context.enabled"); }, type: "boolean" },
    { key: "save", label: language === "ko" ? "저장" : "Save", action: "save" },
    { key: "cancel", label: language === "ko" ? "취소" : "Cancel", action: "cancel" },
  ];
  let selected = 0; let search = ""; let busy = false; let done = false;
  const visible = () => fields.filter((field) => !search || field.label.toLowerCase().includes(search.toLowerCase()) || field.key.toLowerCase().includes(search.toLowerCase()));
  const render = () => {
    output.write("\x1b[2J\x1b[H");
    const shown = visible(); if (selected >= shown.length) selected = Math.max(0, shown.length - 1);
    const maxWidth = Math.max(20, (output.columns || 80) - 1);
    console.log(clipToWidth(`${text.title}  [${text.hint}]`, maxWidth)); if (search) console.log(clipToWidth(`${text.search}: ${search}`, maxWidth)); console.log("");
    shown.forEach((field, index) => console.log(clipToWidth(`${index === selected ? "❯" : " "} ${field.label}: ${field.action ? "" : String(field.get())}`, maxWidth)));
  };
  const promptEdit = async (field) => {
    input.setRawMode(false); input.pause();
    const rl = readline.createInterface({ input, output });
    const value = await rl.question(`${field.label} [${field.get()}]: `); rl.close();
    if (value.trim()) field.set(field.type === "number" ? value.trim() : value.trim());
    input.resume(); input.setRawMode(true); render();
  };
  const save = () => { writeConfig(projectFromDraft(draft, project, changed)); done = true; console.log(`\n${text.saved}`); };
  const onKey = async (value, key = {}) => {
    if (busy || done) return;
    if (key.ctrl && key.name === "c" || key.name === "escape") { done = true; return; }
    const count = visible().length;
    if (!count) return;
    if (key.name === "tab" || key.name === "down") { selected = (selected + 1) % count; render(); return; }
    if (key.name === "up") { selected = (selected + count - 1) % count; render(); return; }
    if (value === "/") {
      busy = true; input.setRawMode(false); input.pause(); const rl = readline.createInterface({ input, output }); search = await rl.question(`${text.search}: `); rl.close(); input.resume(); input.setRawMode(true); busy = false; selected = 0; render(); return;
    }
    if (value.toLowerCase() === "s") { save(); return; }
    if (key.name !== "return") return;
    const field = visible()[selected]; if (!field) return;
    if (field.action === "save") { save(); return; }
    if (field.action === "cancel") { done = true; return; }
    if (field.type === "boolean") { field.set(!field.get()); render(); return; }
    if (field.values) { field.set(field.values[(field.values.indexOf(field.get()) + 1) % field.values.length]); render(); return; }
    busy = true; await promptEdit(field); busy = false;
  };
  emitKeypressEvents(input); input.setRawMode(true); input.resume(); input.on("keypress", onKey); output.on("resize", render); render();
  await new Promise((resolve) => { const timer = setInterval(() => { if (done) { clearInterval(timer); resolve(); } }, 25); });
  input.off("keypress", onKey); output.off("resize", render); input.setRawMode(false); input.pause(); if (!done) save();
}

function projectFromDraft(draft, project, changed) {
  const next = structuredClone(project);
  if (changed.has("mode")) next.mode = draft.mode;
  for (const key of ["orchestration.mode", "brain.provider", "brain.model", "brain.effort", "muscle.provider", "muscle.model", "muscle.effort", "fallback.enabled", "review.enabled", "review.maxRounds"]) {
    if (!changed.has(key)) continue;
    const [section, field] = key.split(".");
    next.orchestrator ??= {};
    if (section === "orchestration") next.orchestrator.mode = draft.orchestrator.mode;
    else { next.orchestrator[section] ??= {}; if (["fallback", "review"].includes(section)) next.orchestrator[section][field] = draft.orchestrator[section][field]; else next.orchestrator[section][field] = draft.orchestrator[section][field]; }
  }
  if (changed.has("resume.enabled")) { next.resume ??= {}; next.resume.enabled = draft.resume.enabled; }
  if (changed.has("retry.enabled")) { next.retry ??= {}; next.retry.enabled = draft.retry.enabled; }
  if (changed.has("context.enabled")) { next.context ??= {}; next.context.enabled = draft.context.enabled; }
  return next;
}

async function runPromptTui(config, project, text) {
  const rl = readline.createInterface({ input, output });
  console.log(`${text.title}\n`);
  console.log(`${text.current}: ${config.mode}, ${text.resume}: ${config.resume.enabled ? "ON" : "OFF"}`);
  const orchestration = config.orchestrator || {};
  console.log(`${text.orchestration}: ${orchestration.mode || "single"}, ${text.brain}: ${orchestration.brain?.provider || "N/A"}, ${text.muscle}: ${orchestration.muscle?.provider || "N/A"}`);
  const mode = await rl.question(text.mode);
  if (/^[1-5]$/.test(mode)) project.mode = Number(mode);
  const runMode = await rl.question(text.askOrchestration);
  if (["single", "orchestrator", "auto"].includes(runMode)) project.orchestrator = { ...(config.orchestrator || {}), ...(project.orchestrator || {}), mode: runMode };
  const brain = await rl.question(text.askBrain);
  if (["codex", "claude"].includes(brain)) project.orchestrator = { ...(config.orchestrator || {}), ...(project.orchestrator || {}), brain: { ...(config.orchestrator?.brain || {}), ...(project.orchestrator?.brain || {}), provider: brain } };
  const muscle = await rl.question(text.askMuscle);
  if (["codex", "claude"].includes(muscle)) project.orchestrator = { ...(config.orchestrator || {}), ...(project.orchestrator || {}), muscle: { ...(config.orchestrator?.muscle || {}), ...(project.orchestrator?.muscle || {}), provider: muscle } };
  const resume = await rl.question(text.askResume);
  if (/^[yn]$/i.test(resume)) project.resume = { ...(config.resume || {}), ...(project.resume || {}), enabled: resume.toLowerCase() === "y" };
  writeConfig(project); rl.close(); console.log(text.saved);
}
