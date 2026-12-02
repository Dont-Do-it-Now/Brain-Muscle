#!/usr/bin/env node
// bm CLI — 모델 미경유 로컬 명령 처리 (07_LOCAL_CONTROL.md)
import { newState, readState, writeState, listStates, touchState, BmState } from "./state.js";
import { parseMode, getPolicy, POLICIES } from "./policy.js";
import { fetchAvailableModels, fetchAntigravityModels, getActiveModels, readCodexModels, ModelInfo } from "./model-fetcher.js";
import { detectModel } from "./registry.js";

const INSTANCE_ENV = "BM_INSTANCE_ID";

function getInstance(): BmState {
  const id = process.env[INSTANCE_ENV];
  if (id) {
    const s = readState(id);
    if (s) return s;
  }
  // 살아 있는 세션 중 첫 번째
  const all = listStates();
  if (all.length > 0) return all[0];
  // 새 상태 생성 (첫 실행)
  const s = newState();
  writeState(s);
  return s;
}

function save(s: BmState): BmState {
  const updated = touchState(s);
  writeState(updated);
  return updated;
}

function cmdResume(state: BmState, arg: string): void {
  switch (arg) {
    case "on": {
      const s = save({ ...state, resume: { ...state.resume, enabled: true } });
      console.log(`resume ON (scope: ${s.resume.scope})`);
      break;
    }
    case "off": {
      save({ ...state, resume: { ...state.resume, enabled: false, retry_at: null } });
      console.log("resume OFF");
      break;
    }
    case "toggle": {
      const next = !state.resume.enabled;
      save({ ...state, resume: { ...state.resume, enabled: next } });
      console.log(`resume ${next ? "ON" : "OFF"}`);
      break;
    }
    case "status": {
      const r = state.resume;
      console.log(`enabled=${r.enabled} scope=${r.scope} retry_at=${r.retry_at ?? "none"}`);
      break;
    }
    case "cancel": {
      save({ ...state, resume: { ...state.resume, enabled: false, retry_at: null } });
      console.log("resume 취소됨");
      break;
    }
    case "now": {
      // quota/권한/예산 우회하지 않음 — 상태를 READY로만 전환
      if (!state.resume.enabled) {
        console.error("resume이 OFF입니다. 먼저 `bm resume on`");
        process.exitCode = 1;
        return;
      }
      save({ ...state, status: "idle", resume: { ...state.resume, retry_at: null } });
      console.log("재개 준비 상태로 전환됨 (quota/권한 조건은 여전히 적용)");
      break;
    }
    default:
      console.error(`알 수 없는 resume 하위 명령: ${arg}`);
      printHelp();
      process.exitCode = 1;
  }
}

function cmdMode(state: BmState, arg: string): void {
  const mode = parseMode(arg);
  if (mode === null) {
    console.error(`잘못된 모드: ${arg} (1–5 사이 값 필요)`);
    process.exitCode = 1;
    return;
  }
  save({ ...state, mode });
  const policy = getPolicy(mode);
  console.log(`모드 ${mode} (${policy.label}) 설정됨 — ${policy.description}`);
}

function cmdStatus(state: BmState): void {
  const policy = getPolicy(state.mode);
  console.log([
    `status   : ${state.status}`,
    `mode     : ${state.mode} (${policy.label})`,
    `resume   : ${state.resume.enabled ? "ON" : "OFF"} [${state.resume.scope}]`,
    `model    : requested=${state.model.requested ?? "none"} actual=${state.model.actual ?? "unknown"}`,
    `updated  : ${state.updated_at}`,
    `instance : ${state.instance_id}`,
  ].join("\n"));
}

function printModelSection(title: string, models: ModelInfo[] | null, fallback: string): void {
  console.log(`\n=== ${title} ===`);
  if (!models) { console.log(`  (${fallback})`); return; }
  const active = models.filter((m) => m.lifecycle === "active");
  const deprecated = models.filter((m) => m.lifecycle === "deprecated" || m.lifecycle === "retired");
  const hidden = models.filter((m) => m.lifecycle === "hidden");
  active.forEach((m) => {
    const effort = m.reasoningEfforts.length ? `  effort: ${m.reasoningEfforts.join("/")}` : "";
    const ret = m.retirementAt ? `  retirement: ${m.retirementAt}` : "";
    console.log(`  ✓ ${m.modelId}${effort}${ret}`);
  });
  if (deprecated.length) {
    console.log("  --- deprecated ---");
    deprecated.forEach((m) => console.log(`  ✗ ${m.modelId}  (deprecated: ${m.deprecatedAt ?? "?"})`));
  }
  if (hidden.length) {
    console.log("  --- hidden ---");
    hidden.forEach((m) => console.log(`  ~ ${m.modelId}`));
  }
}

async function cmdModels(): Promise<void> {
  const [anthropic, antigravity] = await Promise.all([
    fetchAvailableModels(),
    fetchAntigravityModels(),
  ]);
  const codex = readCodexModels();
  printModelSection("Anthropic (Claude)", anthropic, "fetch 실패 — 오프라인이거나 페이지 구조 변경");
  printModelSection("Codex (OpenAI)", codex, "~/.codex/models_cache.json 없음 — Codex 실행 후 재시도");
  printModelSection("Antigravity (Gemini)", antigravity, "fetch 실패");
}

function printHelp(): void {
  console.log(`bm — brain-muscle 로컬 제어 CLI

사용법:
  bm resume on|off|toggle|status|cancel|now
  bm mode <1–5>
  bm status
  bm models
  bm help

모드:
${Object.values(POLICIES).map((p) => `  ${p.mode}  ${p.label.padEnd(12)} ${p.description}`).join("\n")}

환경변수:
  BM_INSTANCE_ID   대상 인스턴스 ID (지정 없으면 첫 번째 살아 있는 세션 사용)`);
}

function main(): void {
  const [cmd, ...args] = process.argv.slice(2);

  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    printHelp();
    return;
  }

  if (cmd === "models") {
    cmdModels().catch((e) => { console.error(e); process.exitCode = 1; });
    return;
  }

  let state: BmState;
  try {
    state = getInstance();
  } catch (e) {
    console.error("상태 읽기 실패:", (e as Error).message);
    process.exitCode = 1;
    return;
  }

  switch (cmd) {
    case "resume":
      if (!args[0]) { console.error("resume 하위 명령 필요"); printHelp(); process.exitCode = 1; return; }
      cmdResume(state, args[0]);
      break;
    case "mode":
      if (!args[0]) { console.error("모드 번호 필요"); printHelp(); process.exitCode = 1; return; }
      cmdMode(state, args[0]);
      break;
    case "status":
      cmdStatus(state);
      break;
    default:
      console.error(`알 수 없는 명령: ${cmd}`);
      printHelp();
      process.exitCode = 1;
  }
}

main();
