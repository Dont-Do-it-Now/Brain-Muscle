#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { brokenConfigs, loadConfig, projectDir, projectRoot, readScopedConfig, setKey, writeConfig } from "./config.mjs";

const [command = "help", ...args] = process.argv.slice(2);
const root = projectRoot();
const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
function help(topic) {
  const details = {
    setup: "  setup                 호스트 설치 상태를 확인하고 Skill 설치 계획을 표시\n  setup --apply         누락된 Skill만 설치\n  setup --update        구버전/수정된 Skill을 .bak 백업 후 갱신\n  setup --remove        B&M이 관리한 Skill 제거",
    start: "  start                 현재 프로젝트 상태 기반 온보딩 체크리스트와 다음 명령 안내",
    config: "  config                TUI 설정 화면 열기\n  config --host <cli>   해당 CLI(claude|codex|agy)의 orchestrate 설정만 열기\n  config get [키]       현재 설정 출력\n  config set <키> <값>  설정 저장(배열·객체는 JSON으로 입력)\n                        범위: --global | --project | --provider <id> | --session <id> | --task <id>",
    resume: "  resume status         자동 재개 설정 확인\n  resume on|off         자동 재개 켜기/끄기",
    status: "  status                프로젝트, 라우팅, provider 상태를 JSON으로 출력",
    route: "  route                 현재 라우팅 결과를 JSON으로 출력",
    acceleration: "  acceleration status   provider 가속 capability와 관측 metrics 출력",
    doctor: "  doctor                provider 설치·인증·연결·실행 가능 상태 진단",
    handoff: "  handoff check --to <provider>\n                        핸드오프 가능 상태 확인\n  handoff create --to <provider> --goal \"<목표>\"\n                        핸드오프 계약 생성",
    compress: "  compress              stdin 내용을 축약하고 결과를 stdout으로 출력",
    recover: "  recover sha256:<hash> 저장된 원문 복구",
    context: "  context measure       stdin 축약 전후 크기와 추정 토큰 절감량\n  context benchmark record <이름> --mode baseline|bm --input <토큰> [--source <종류>] [--provider-visible true|false]\n  context benchmark report <이름> [--task <설명>]\n  context session list [--limit N] 저장된 세션 확인\n  context session restore <id> [--seq N] 저장된 체크포인트 읽기\n  context stats         색인·세션 통계\n  context search <검색어> 색인 검색\n  gain [--days 30]      줄인 도구 출력 크기(--json 지원)\n  context restore <id>  저장된 문맥 복구\n  context trigram status|rebuild\n                        선택적 trigram 색인 상태·소급 색인\n  context gc            보존 기간이 지난 기록 정리\n  context doctor        문맥 저장소 진단",
    goal: "  goal status           지속 개선 상태(.improvement/STATE.json) 확인\n  goal init [--goal <목표>]\n                        지속 개선 상태 파일 초기화(기존 파일 보존)\n  goal pause|resume     Stop hook 자동 재진입 일시 중지/재개\n  goal wait             AGY 턴 한도 전에 새 턴으로 넘길 때 hook이 사용\n  goal record --progress true|false [--note <메모>]\n                        사이클 결과 기록 및 circuit breaker 갱신",
    grill: "  grill init --goal <목표> [--profile quick|standard|deep] [--id <id>]\n                        근거 기반 그릴링 세션 초기화\n  grill status [--id <id>]\n                        모호도·차원별 점수·남은 라운드 확인\n  grill filter --input <json|-> [--id <id>]\n                        후보 질문 헛소리/YAGNI/중복/근거 필터링\n  grill record --input <json|-> [--id <id>]\n                        라운드 답변·결정·점수 기록(긴 텍스트는 .bm/recovery 저장)\n  grill context [--id <id>]\n                        누적 히스토리를 압축한 재주입 패킷과 절감 토큰 지표 출력\n  grill export [--id <id>] [--out <path>] [--compact]\n                        확정 스펙 마크다운 생성(docs/specs/grill-<id>.md)\n  grill list            저장된 그릴링 세션 목록\n  grill finish [--id <id>] [--status completed|aborted]",
    run: "  run codex [인자...]   Codex CLI 실행\n  run claude [인자...]  Claude CLI 실행",
    tui: "  tui                   대화형 TUI 실행",
    orchestrate: "  orchestrate create --goal <목표> [--brain <cli>] [--muscle <같은 cli>]\n                        CLI를 생략하면 orchestrator.brain/muscle.provider 설정 사용\n  orchestrate list      실행 목록\n  orchestrate execute|status|retry <id>\n  orchestrate recover   중단된 실행을 NEEDS_USER로 전환",
  };
  if (topic && details[topic]) return console.log(`Brain & Muscle\n\n사용법:\n${details[topic]}\n\n상세 도움말: bm help`);
  const groups = [
    ["시작·진단", [
      ["start", "신규 사용자 맞춤 온보딩 체크리스트"],
      ["setup", "호스트 Skill 설치·업데이트·제거"],
      ["doctor", "환경·설정·goal·grill 통합 진단"],
      ["status", "전체 상태 JSON"],
      ["route", "라우팅 결과 JSON"],
    ]],
    ["설계·실행", [
      ["grill", "근거 기반 그릴링/인터뷰 및 스펙 압축"],
      ["orchestrate", "Brain/Muscle 작업 조정"],
      ["goal", "지속 개선(Stop hook) 상태 관리"],
      ["handoff", "provider 핸드오프 계약"],
      ["run", "provider CLI 실행"],
    ]],
    ["문맥·절감", [
      ["gain", "줄인 도구 출력 크기 요약"],
      ["context", "문맥 저장·검색·측정"],
      ["compress", "stdin 문맥 축약"],
      ["recover", "축약 전 원문 복구"],
      ["acceleration", "가속 capability·metrics"],
    ]],
    ["설정·유지보수", [
      ["config", "TUI/CLI 설정 조회·변경"],
      ["resume", "자동 재개 설정"],
      ["tui", "대화형 설정 화면 실행"],
    ]],
  ];
  const body = groups.map(([title, items]) => `  [${title}]\n${items.map(([name, desc]) => `    ${name.padEnd(13)} ${desc}`).join("\n")}`).join("\n\n");
  console.log(`Brain & Muscle\n\n사용법: bm <명령> [옵션]\n\n${body}\n\n예시:\n  bm start\n  bm grill init --goal "결제 웹훅 안정화"\n  bm context measure < input.txt\n\n명령별 도움말: bm <명령> --help 또는 bm help <명령>`);
}
function parseConfigScope(input) {
  const rest = []; let scope = "project";
  for (let i = 0; i < input.length; i += 1) {
    const arg = input[i];
    if (arg === "--global") scope = "global";
    else if (arg === "--project") scope = "project";
    else if (["--provider", "--session", "--task"].includes(arg)) {
      const value = input[++i]; if (!value) throw new Error(`${arg} 값이 필요합니다.`);
      scope = `${arg.slice(2)}:${value}`;
    } else rest.push(arg);
  }
  return { scope, args: rest };
}
async function main() {
  if (command === "help" || command === "--help") return help(args[0] === "--help" || args[0] === "-h" ? undefined : args[0]);
  if (args[0] === "--help" || args[0] === "-h") return help(command);
  if (command === "--version" || command === "-v" || command === "version") return console.log(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
  for (const path of brokenConfigs(root)) console.error(`[BM] 설정 파일의 JSON이 잘못되어 기본값을 사용합니다: ${path}`);
  if (command === "config") {
    const host = value(args, "--host");
    if (host && !["claude", "codex", "agy"].includes(host)) throw new Error("--host는 claude, codex, agy 중 하나여야 합니다.");
    if (args.length === (host ? 2 : 0) && process.stdin.isTTY && process.stdout.isTTY) return (await import("./tui.mjs")).runTui({ host });
    const parsed = parseConfigScope(args); const scope = parsed.scope; const cleanArgs = parsed.args;
    const config = loadConfig(root); const action = cleanArgs[0] || "get";
    if (action === "get") {
      const source = scope === "global" ? readScopedConfig(scope, root) : config;
      const found = cleanArgs[1] ? cleanArgs[1].split(".").reduce((cursor, key) => cursor?.[key], source) : source;
      if (found === undefined) throw new Error(`설정을 찾을 수 없습니다: ${cleanArgs[1]}`);
      return console.log(JSON.stringify(found, null, 2));
    }
    if (action === "set" && cleanArgs[1] && cleanArgs[2] !== undefined) {
      const scoped = readScopedConfig(scope, root); const known = setKey(scoped, cleanArgs[1], cleanArgs.slice(2).join(" "));
      writeConfig(scoped, scope, root);
      if (!known) console.error(`[BM] 기본 설정에 없는 키입니다. 오타인지 확인하세요: ${cleanArgs[1]}`);
      return console.log(`저장됨(${scope}): ${cleanArgs[1]}`);
    }
    throw new Error("사용법: bm config get [키] | bm config set <키> <값>");
  }
  if (command === "resume") {
    const state = args[0] || "status";
    if (!["on", "off", "status"].includes(state)) throw new Error("사용법: bm resume on|off|status");
    if (state !== "status") { const project = readScopedConfig("project", root); project.resume = { ...project.resume, enabled: state === "on" }; writeConfig(project, "project", root); }
    const { resume } = loadConfig(root); const { activeTaskCount } = await import("./state.mjs");
    return console.log(JSON.stringify({ enabled: resume.enabled, scope: resume.scope, active_tasks: activeTaskCount(root), automatic_submission: resume.enabled }, null, 2));
  }
  if (command === "start") {
    const [{ inspectSetup }, { detectProviders }, { readContinuousGoalStatus }, { listGrills }] = await Promise.all([
      import("./setup.mjs"),
      import("./providers.mjs"),
      import("./continuous-goal.mjs"),
      import("./grill.mjs"),
    ]);
    const providers = detectProviders();
    const installed = providers.filter((p) => p.installed);
    const setupPlan = inspectSetup({ providers: installed });
    const goal = readContinuousGoalStatus(root);
    const grills = listGrills(root);
    const step1 = setupPlan.missingCount === 0 && setupPlan.outdatedCount === 0
      ? "✓ 호스트 Skill 최신 설치 완료"
      : setupPlan.missingCount > 0
        ? `! 누락 Skill ${setupPlan.missingCount}개 -> bm setup --apply`
        : `! 갱신 가능한 Skill ${setupPlan.outdatedCount}개 -> bm setup --update`;
    const step2 = installed.length
      ? `✓ 감지된 CLI: ${installed.map((p) => p.id).join(", ")}`
      : "! 설치된 Codex/Claude/AGY CLI 없음 -> 먼저 CLI를 설치하세요";
    const step3 = goal.circuitBreaker.tripped
      ? "! goal 서킷 차단됨 -> bm goal resume"
      : `· goal 상태: ${goal.state?.status || "미초기화"} (사이클 ${goal.state?.cycle ?? 0})`;
    console.log(`Brain & Muscle 시작 체크리스트 (${root})\n`);
    console.log(`1. ${step1}`);
    console.log(`2. ${step2}`);
    console.log(`3. ${step3}`);
    console.log(`4. ${grills.length ? `· 최근 grill: ${grills[0].id} (모호도 ${grills[0].ambiguity})` : "· 설계 명확화가 필요하면 -> bm grill init --goal \"<목표>\""}`);
    console.log(`\n빠른 실행:\n  bm doctor      환경·설정·세션 통합 진단\n  bm config      대화형 TUI 설정 열기 (? 단축키, r 기본값)\n  bm gain        줄인 도구 출력 크기 확인\n  /bm:grill      설계 전 근거 기반 질문·모호도 게이트\n  /bm:goal       지속적 자율 개선 루프`);
    return;
  }
  if (command === "doctor") {
    const [{ detectProviders }, { readContinuousGoalStatus }, { listGrills }] = await Promise.all([
      import("./providers.mjs"),
      import("./continuous-goal.mjs"),
      import("./grill.mjs"),
    ]);
    const config = loadConfig(root);
    const broken = brokenConfigs(root);
    const providers = detectProviders();
    const goal = readContinuousGoalStatus(root);
    const grills = listGrills(root);
    console.log(`Brain & Muscle 진단`);
    console.log(`- 프로젝트: ${root}`);
    console.log(`- 데이터:   ${projectDir(root)}`);
    console.log(`- 설정:     ${broken.length ? `경고 (${broken.length}개 손상)` : "정상"} · 언어=${config.language} · 모드=${config.mode}`);
    console.log(`- 압축:     컨텍스트=${config.context?.enabled !== false ? "켜짐" : "꺼짐"} · 답변=${config.context?.conciseAnswers !== false ? config.context?.conciseStyle || "concise" : "꺼짐"}`);
    console.log(`- goal:     ${goal.enabled ? "활성" : "비활성"} · 상태=${goal.state?.status || "미초기화"} · 사이클=${goal.state?.cycle ?? 0} · 서킷=${goal.circuitBreaker.streak}/${goal.circuitBreaker.maxNoProgress}${goal.circuitBreaker.tripped ? " (차단됨 -> bm goal resume)" : ""}`);
    if (grills.length) {
      const latest = grills[0];
      console.log(`- grill:    최근 ${latest.id} (${latest.status}, R${latest.round}/${latest.maxRounds}, 모호도 ${latest.ambiguity})`);
    } else {
      console.log(`- grill:    세션 없음 (bm grill init --goal "<목표>")`);
    }
    console.log(`\nProviders:`);
    for (const p of providers) {
      const icon = p.installed ? (p.runnable === true ? "✓" : "!") : "·";
      console.log(`  ${icon} ${p.id}: 설치=${p.installed ? "예" : "아니오"}, 인증 흔적=${p.authenticated === null ? "확인 필요" : p.authenticated ? "있음" : "없음"}, 연결=${p.connected === "unknown" ? "확인 필요" : p.connected ? "예" : "아니오"}, 실행 가능=${p.runnable === "unknown" ? "확인 필요" : p.runnable ? "예" : "아니오"}`);
    }
    return;
  }
  if (command === "status") {
    const [{ probeProviders }, { resolveRouting }] = await Promise.all([import("./providers.mjs"), import("./routing.mjs")]);
    const config = loadConfig(root); const providers = await probeProviders();
    return console.log(JSON.stringify({ project: root, data: projectDir(root), routing: resolveRouting(root), resume: config.resume, providers }, null, 2));
  }
  if (command === "route") return console.log(JSON.stringify((await import("./routing.mjs")).resolveRouting(root), null, 2));
  if (command === "acceleration") {
    if ((args[0] || "status") !== "status") throw new Error("사용법: bm acceleration status");
    const [{ ContextStore }, { createAdapter }] = await Promise.all([import("./context-store.mjs"), import("./adapters.mjs")]); const store = new ContextStore(root);
    try {
      const probes = ["codex", "claude", "agy"].map((id) => createAdapter(id));
      return console.log(JSON.stringify({ providers: await Promise.all(probes.map(async (adapter) => ({ provider: adapter.provider, probe: await adapter.probe() }))), metrics: store.accelerationStats(), compression: store.compressionStats() }, null, 2));
    } finally { store.close(); }
  }
  if (command === "handoff") {
    if (args[0] === "check") {
      const { detectProviders } = await import("./providers.mjs"); const target = value(args, "--to"); const provider = detectProviders().find((item) => item.id === target);
      if (!provider) throw new Error("handoff 대상은 codex, claude 또는 agy여야 합니다.");
      return console.log(JSON.stringify({ target: provider.id, installed: provider.installed, authenticated_hint: provider.authenticated, connected: provider.connected, runnable: provider.runnable, execution: "not_started" }, null, 2));
    }
    if (args[0] !== "create") throw new Error("사용법: bm handoff create --to codex|claude --goal \"목표\"");
    const { createHandoff } = await import("./handoff.mjs");
    const collect = (name) => args.reduce((all, arg, index) => arg === name && args[index + 1] ? [...all, args[index + 1]] : all, []);
    const to = value(args, "--to"); const goal = value(args, "--goal");
    const result = createHandoff({ to, goal, files: collect("--file"), constraints: collect("--constraint"), acceptance: collect("--acceptance") }, root);
    console.log(`핸드오프 계약을 준비했습니다: ${result.path}`); console.log(`정책: ${result.contract.policy}`); console.log("실제 provider 세션 전환은 현재 지원되지 않습니다."); return;
  }
  if (command === "compress") { const { compressAndStore } = await import("./context.mjs"); const result = compressAndStore(readFileSync(0, "utf8"), root); process.stdout.write(result.output); if (result.changed) console.error(`\n[BM] 원문: ${result.reference}`); return; }
  if (command === "recover") { if (!args[0]) throw new Error("사용법: bm recover sha256:<hash>"); return process.stdout.write((await import("./context.mjs")).recover(args[0], root)); }
  if (command === "gain") {
    const days = Number(value(args, "--days") || 30);
    if (!(days > 0 && days <= 3650)) throw new Error("사용법: bm gain [--days <일수>] [--json]");
    const { ContextStore } = await import("./context-store.mjs"); const store = new ContextStore(root);
    let gain; try { gain = store.gain(days); } finally { store.close(); }
    if (args.includes("--json")) return console.log(JSON.stringify(gain, null, 2));
    if (!gain.total.events) return console.log(`최근 ${days}일 동안 줄인 도구 출력이 없습니다.`);
    const size = (bytes) => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)}MB` : `${(bytes / 1024).toFixed(1)}KB`;
    const show = ({ events, original, output }) => `${size(original)} → ${size(output)} (${Math.round((1 - output / original) * 100)}% 감소, ${events}회)`;
    const saved = ({ original, output }) => original - output;
    console.log(`최근 ${days}일 도구 출력: ${show(gain.total)}`);
    for (const [title, rows] of [["CLI별", gain.providers], ["도구별", gain.tools.slice(0, 8)], ["필터별", gain.processors || []], ["날짜별", gain.daily.slice(-14)]]) {
      if (!rows.length) continue;
      console.log(`\n${title}\n${rows.map((row) => `  ${row.name}: ${show(row)}`).join("\n")}`);
    }
    const share = Math.round(saved(gain.largest) / saved(gain.total) * 100);
    if (gain.total.events > 1 && share >= 50) console.log(`\n주의: 절감량의 ${share}%가 한 번의 실행에서 나왔습니다(${gain.largest.tool}, ${size(gain.largest.original)}). 나머지 ${gain.total.events - 1}회는 ${size(saved(gain.total) - saved(gain.largest))}를 줄였습니다.`);
    return console.log("\n도구 출력의 크기만 비교한 값입니다. CLI가 원래 자르는 양은 빼지 않았고, 요금 절감률과 다릅니다.");
  }
  if (command === "context") {
    const action = args[0] || "stats";
    if (action === "measure") {
      const { measureCompression } = await import("./context.mjs");
      const { output, ...measurement } = measureCompression(readFileSync(0, "utf8"));
      return console.log(JSON.stringify(measurement, null, 2));
    }
    if (action === "benchmark") {
      const { recordBenchmark, writeBenchmarkReport } = await import("./benchmark.mjs");
      const sub = args[1]; const name = args[2];
      if (sub === "record" && name) {
          const sample = recordBenchmark(name, { mode: value(args, "--mode"), provider: value(args, "--provider"), model: value(args, "--model"), input: value(args, "--input"), output: value(args, "--output"), cacheRead: value(args, "--cache-read"), cacheWrite: value(args, "--cache-write"), source: value(args, "--source"), providerVisible: value(args, "--provider-visible") }, root);
        return console.log(JSON.stringify({ name, recorded: sample }, null, 2));
      }
      if (sub === "report" && name) {
        const result = writeBenchmarkReport(name, value(args, "--task"), root);
        return console.log(JSON.stringify(result, null, 2));
      }
      throw new Error("사용법: bm context benchmark record <이름> --mode baseline|bm --input <토큰> | report <이름> [--task <설명>]");
    }
    const { ContextStore } = await import("./context-store.mjs"); const store = new ContextStore(root);
    try {
      if (action === "session") {
        const sub = args[1];
        if (sub === "list") {
          const limit = args.includes("--limit") ? Number(value(args, "--limit")) : 20;
          return console.log(JSON.stringify(store.listSessions(limit), null, 2));
        }
        if (sub === "restore" && args[2] && !args[2].startsWith("--")) {
          const seq = args.includes("--seq") ? Number(value(args, "--seq")) : null;
          return console.log(JSON.stringify(store.restoreCheckpoint(args[2], seq), null, 2));
        }
        if (sub === "start") return console.log(JSON.stringify({ session_id: store.createSession({ provider: value(args, "--provider") || process.env.BM_PROVIDER || "unknown", hostSessionId: value(args, "--host-session") }) }));
        if (sub === "end" && args[2]) { store.endSession(args[2]); return console.log(`세션 종료됨: ${args[2]}`); }
        if (sub === "checkpoint" && args[2]) { const seq = store.addCheckpoint(args[2], JSON.parse(readFileSync(0, "utf8").replace(/^\uFEFF/, ""))); return console.log(JSON.stringify({ session_id: args[2], seq })); }
        throw new Error("사용법: bm context session start|end <id>|checkpoint <id>|list [--limit N]|restore <id> [--seq N]");
      }
      if (action === "index" && args[1]) { const result = store.index(args[1], readFileSync(0, "utf8"), { kind: value(args, "--kind") || "tool-output", label: value(args, "--label") || "stdin" }); return console.log(JSON.stringify(result)); }
      if (action === "search" && args[1]) { const query = args.slice(1).filter((arg, index, list) => arg !== "--session" && (index === 0 || list[index - 1] !== "--session")).join(" "); return console.log(JSON.stringify(store.search(query, value(args, "--session")), null, 2)); }
      if (action === "restore" && args[1]) { const [sourceId, ordinal] = args[1].split("#"); return process.stdout.write(store.restore(sourceId.split("/").at(-1), ordinal === undefined ? null : Number(ordinal))); }
      if (action === "pin" && args[1]) { store.pinSession(args[1], true); return console.log(`세션 고정됨: ${args[1]}`); }
      if (action === "unpin" && args[1]) { store.pinSession(args[1], false); return console.log(`세션 고정 해제됨: ${args[1]}`); }
      if (action === "purge" && args[1]) { return console.log(JSON.stringify({ removed_sources: store.purge(args[1]) })); }
      if (action === "gc") return console.log(JSON.stringify(store.gc(), null, 2));
      if (action === "trigram") {
        const sub = args[1] || "status";
        if (sub === "status") return console.log(JSON.stringify({ enabled: store.trigramEnabled(), table: store.hasTrigramTable() }, null, 2));
        if (sub === "rebuild") return console.log(JSON.stringify({ indexed: store.backfillTrigram(), table: true }, null, 2));
        throw new Error("사용법: bm context trigram status|rebuild");
      }
      if (action === "doctor") return console.log(JSON.stringify(store.doctor(), null, 2));
      if (action === "stats") return console.log(JSON.stringify(store.stats(), null, 2));
      throw new Error("사용법: bm context session|index|search|restore|pin|unpin|purge|trigram|gc|stats|doctor ...");
    } finally { store.close(); }
  }
  if (command === "goal") {
    const { initContinuousGoal, markGoalWaiting, pauseContinuousGoal, readContinuousGoalStatus, recordCycleOutcome, resumeContinuousGoal } = await import("./continuous-goal.mjs");
    const action = args[0] || "status";
    // CLI끼리 중첩 실행되면 바깥 Claude의 값도 상속되므로 Codex·AGY 값을 먼저 본다.
    const { CODEX_SESSION_ID, CODEX_THREAD_ID, ANTIGRAVITY_ROOT_CONVERSATION_ID, ANTIGRAVITY_CONVERSATION_ID, CLAUDE_CODE_SESSION_ID } = process.env;
    const sessionId = CODEX_SESSION_ID || CODEX_THREAD_ID || ANTIGRAVITY_ROOT_CONVERSATION_ID || ANTIGRAVITY_CONVERSATION_ID || CLAUDE_CODE_SESSION_ID || null;
    if (action === "status") return console.log(JSON.stringify(readContinuousGoalStatus(root), null, 2));
    if (action === "init") return console.log(JSON.stringify(initContinuousGoal(root, { goal: value(args, "--goal") || "", sessionId }), null, 2));
    if (action === "pause") return console.log(JSON.stringify(pauseContinuousGoal(root, value(args, "--note") || "paused_by_user"), null, 2));
    if (action === "resume") return console.log(JSON.stringify(resumeContinuousGoal(root, { sessionId }), null, 2));
    // AGY가 백그라운드로 실행한다. 턴이 끝난 뒤에 완료되어야 새 턴이 열리므로 잠시 기다린다.
    if (action === "wait") {
      markGoalWaiting(root, 15_000);
      await new Promise((done) => setTimeout(done, 15_000));
      return console.log(readContinuousGoalStatus(root).shouldContinue
        ? "[BM Continuous Goal] 새 턴이 열렸다. 묻지 말고 .improvement/STATE.json·BACKLOG.md·NEXT.md의 다음 사이클을 지금 바로 실행하고 `bm goal record --progress true|false --note \"<요약>\"`으로 기록하라."
        : "[BM Continuous Goal] goal이 중지되었다. 더 진행하지 말고 종료하라.");
    }
    if (action === "record") {
      const progressArg = value(args, "--progress");
      if (progressArg !== "true" && progressArg !== "false") throw new Error("사용법: bm goal record --progress true|false [--note <메모>]");
      return console.log(JSON.stringify(recordCycleOutcome(root, { madeProgress: progressArg === "true", notes: value(args, "--note") || "" }), null, 2));
    }
    throw new Error("사용법: bm goal status | init [--goal <목표>] | pause | resume | record --progress true|false [--note <메모>]");
  }
  if (command === "grill") {
    const { buildGrillContext, exportGrillSpec, filterQuestions, finishGrill, initGrill, listGrills, loadGrillSession, readGrillStatus, recordGrillRound } = await import("./grill.mjs");
    const action = args[0] || "status";
    const id = value(args, "--id") || "";
    const readJsonInput = (flag) => {
      const target = value(args, flag);
      if (!target) throw new Error(`${flag} <json파일|->가 필요합니다.`);
      const raw = (target === "-" ? readFileSync(0, "utf8") : readFileSync(target, "utf8")).replace(/^\uFEFF/, "");
      return JSON.parse(raw);
    };
    if (action === "init") return console.log(JSON.stringify(initGrill(root, { goal: value(args, "--goal") || "", profile: value(args, "--profile") || "standard", id }), null, 2));
    if (action === "status") return console.log(JSON.stringify(readGrillStatus(root, id), null, 2));
    if (action === "context") return console.log(JSON.stringify(buildGrillContext(root, { id }), null, 2));
    if (action === "list") return console.log(JSON.stringify(listGrills(root), null, 2));
    if (action === "filter") {
      const { state } = loadGrillSession(root, id);
      const payload = readJsonInput("--input");
      const candidates = Array.isArray(payload) ? payload : (payload.questions || payload.candidates || []);
      return console.log(JSON.stringify(filterQuestions(state, candidates, { yagniFilter: payload.yagniFilter !== false }), null, 2));
    }
    if (action === "record") {
      const payload = readJsonInput("--input");
      return console.log(JSON.stringify(recordGrillRound(root, payload, id), null, 2));
    }
    if (action === "export") return console.log(JSON.stringify(exportGrillSpec(root, { id, out: value(args, "--out") || "", compact: args.includes("--compact") }), null, 2));
    if (action === "finish") return console.log(JSON.stringify(finishGrill(root, { id, status: value(args, "--status") || "completed" }), null, 2));
    throw new Error("사용법: bm grill init|status|context|list|filter|record|export|finish");
  }
  if (command === "tui") return (await import("./tui.mjs")).runTui();
  if (command === "orchestrate") {
    const { createOrchestration, executeOrchestration, getOrchestration, listOrchestrations, recoverOrchestrations, retryOrchestration, transitionOrchestration } = await import("./orchestrator.mjs");
    const action = args[0] || "list";
    if (action === "create") {
      const { orchestrator } = loadConfig(root);
      const providers = ["brain", "muscle"].map((role) => value(args, `--${role}`) || orchestrator[role]?.provider);
      const provider = providers.find(Boolean);
      if (!value(args, "--goal")) throw new Error("--goal이 필요합니다.");
      if (!provider) throw new Error("--brain <codex|claude|agy>이 필요합니다.");
      if (!orchestrator.hosts[provider]) throw new Error(`지원하지 않는 CLI입니다: ${provider}`);
      if (providers.some((item) => item && item !== provider)) throw new Error("brain과 muscle은 같은 CLI여야 합니다. 모델은 orchestrator.hosts 설정으로 지정합니다.");
      // orchestrator.brain/muscle에 직접 지정한 모델이 있으면 그 값을 우선한다.
      const role = (name) => { const own = orchestrator[name]?.provider === provider ? orchestrator[name] : {}; const base = orchestrator.hosts[provider][name]; return { ...base, ...(own.model ? { model: own.model, effort: null } : {}), ...(own.effort ? { effort: own.effort } : {}), provider }; };
      const run = createOrchestration({ goal: value(args, "--goal"), brain: role("brain"), muscle: role("muscle") }, root);
      return console.log(JSON.stringify(run, null, 2));
    }
    if (action === "list" || (action === "status" && !args[1])) return console.log(JSON.stringify(listOrchestrations(root).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map(({ id, goal, status, updated_at }) => ({ id, status, updated_at, goal: goal.slice(0, 100) })), null, 2));
    if (args[1] && !getOrchestration(args[1], root)) throw new Error(`오케스트레이션을 찾을 수 없습니다: ${args[1]}`);
    if (action === "status" && args[1]) return console.log(JSON.stringify(getOrchestration(args[1], root), null, 2));
    if (action === "recover") return console.log(JSON.stringify(recoverOrchestrations(root), null, 2));
    if (action === "transition" && args[1] && args[2]) return console.log(JSON.stringify(transitionOrchestration(args[1], args[2], {}, root), null, 2));
    if (action === "retry" && args[1]) return console.log(JSON.stringify(retryOrchestration(args[1], root), null, 2));
    if (action === "execute" && args[1]) {
      // Ctrl+C를 누르면 하위 CLI까지 멈추고 상태를 CANCELLED로 남긴다.
      const controller = new AbortController(); const stop = () => controller.abort();
      process.once("SIGINT", stop); process.once("SIGTERM", stop);
      const run = await executeOrchestration(args[1], { root, signal: controller.signal, timeoutMs: Number(loadConfig(root).guardrails?.max_runtime_minutes || 30) * 60000 });
      console.log(JSON.stringify(run, null, 2));
      if (run.status !== "COMPLETED") process.exitCode = 1;
      return;
    }
    throw new Error("사용법: bm orchestrate create --goal <목표> --brain codex | list | status <id> | recover | transition <id> <상태> | retry <id> | execute <id>");
  }
  if (command === "setup") return (await import("./setup.mjs")).setup({ apply: args.includes("--apply"), update: args.includes("--update"), remove: args.includes("--remove") });
  if (command === "run") {
    const agent = args.shift(); if (!agent || !["codex", "claude"].includes(agent)) throw new Error("사용법: bm run codex|claude [인자...]");
    const [{ beginTask, finishTask, newTaskId }, { providerInvocation, installedProvider }] = await Promise.all([import("./guardrails.mjs"), import("./adapters.mjs")]);
    if (!installedProvider(agent).installed) throw new Error(`${agent} CLI를 찾지 못했습니다. 설치한 뒤 다시 실행하세요.`);
    const taskId = process.env.BM_TASK_ID || newTaskId(); beginTask(taskId, root);
    const limit = Math.max(1, Number(loadConfig(root).guardrails?.max_runtime_minutes || 30)) * 60 * 1000;
    return new Promise((resolve, reject) => {
      const providerArgs = agent === "claude" && !args.includes("--plugin-dir") ? ["--plugin-dir", packageRoot, ...args] : args;
      const target = providerInvocation(agent);
      const child = spawn(target.command, [...target.prefix, ...providerArgs], { stdio: "inherit", windowsHide: true, env: { ...process.env, BM_PROJECT_DIR: projectDir(root), BM_ACCELERATION_CWD: root, BM_PROVIDER: agent, BM_TASK_ID: taskId } });
      const timer = setTimeout(() => child.kill(), limit);
      child.on("exit", (code, signal) => { clearTimeout(timer); finishTask(taskId, code === 0 ? "completed" : "failed", code, root); if (code === 0) resolve(); else reject(new Error(`${agent} 종료: ${code ?? signal}`)); });
      child.on("error", (error) => { clearTimeout(timer); finishTask(taskId, "failed", 1, root); reject(error); });
    });
  }
  const suggestion = suggestCommand(command);
  const hint = suggestion ? `\n혹시 이 명령을 찾으셨나요? bm ${suggestion}` : "";
  throw new Error(`알 수 없는 명령: ${command}${hint}\n명령 목록은 bm help로 확인하세요.`);
}
const KNOWN_COMMANDS = ["start", "setup", "config", "resume", "status", "route", "acceleration", "doctor", "handoff", "compress", "recover", "context", "gain", "goal", "grill", "run", "tui", "orchestrate", "help", "version"];
function editDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return dp[a.length][b.length];
}
function suggestCommand(input) {
  const name = String(input || "").toLowerCase();
  if (!name) return "";
  let best = ""; let bestDist = 3;
  for (const cmd of KNOWN_COMMANDS) {
    const dist = editDistance(name, cmd);
    if (dist < bestDist) { bestDist = dist; best = cmd; }
  }
  return best;
}
function value(input, name) { const index = input.indexOf(name); return index >= 0 ? input[index + 1] : undefined; }
main().catch((error) => { console.error(`bm: ${error.message}`); process.exitCode = 1; });
