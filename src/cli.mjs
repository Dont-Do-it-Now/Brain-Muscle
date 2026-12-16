#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { loadConfig, projectDir, projectRoot, readScopedConfig, setKey, writeConfig } from "./config.mjs";
import { compressAndStore, recover } from "./context.mjs";
import { detectProviders } from "./providers.mjs";
import { createAdapter, providerInvocation } from "./adapters.mjs";
import { runTui } from "./tui.mjs";
import { createHandoff } from "./handoff.mjs";
import { setup } from "./setup.mjs";
import { resolveRouting } from "./routing.mjs";
import { beginTask, finishTask, newTaskId } from "./guardrails.mjs";
import { activeTaskCount } from "./state.mjs";
import { createOrchestration, executeOrchestration, getOrchestration, recoverOrchestrations, retryOrchestration, transitionOrchestration } from "./orchestrator.mjs";

const [command = "help", ...args] = process.argv.slice(2);
const root = projectRoot();
const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
function help(topic) {
  const details = {
    setup: "  setup                 호스트 설치 상태를 확인하고 Skill 설치 계획을 표시\n  setup --apply         누락된 Skill만 설치\n  setup --remove        B&M이 관리한 Skill 제거",
    config: "  config get            현재 설정 출력\n  config set <키> <값>  설정 저장\n                        범위: --global | --project | --provider <id> | --session <id> | --task <id>",
    resume: "  resume status         자동 재개 설정 확인\n  resume on|off         자동 재개 켜기/끄기",
    status: "  status                프로젝트, 라우팅, provider 상태를 JSON으로 출력",
    route: "  route                 현재 라우팅 결과를 JSON으로 출력",
    acceleration: "  acceleration status   provider 가속 capability와 관측 metrics 출력",
    doctor: "  doctor                provider 설치·인증·연결·실행 가능 상태 진단",
    handoff: "  handoff check --to <provider>\n                        핸드오프 가능 상태 확인\n  handoff create --to <provider> --goal \"<목표>\"\n                        핸드오프 계약 생성",
    compress: "  compress              stdin 내용을 축약하고 결과를 stdout으로 출력",
    recover: "  recover sha256:<hash> 저장된 원문 복구",
    context: "  context measure       stdin 축약 전후 크기와 추정 토큰 절감량\n  context benchmark record <이름> --mode baseline|bm --input <토큰> [--source <종류>] [--provider-visible true|false]\n  context benchmark report <이름> [--task <설명>]\n  context stats         색인·세션 통계\n  context search <검색어> 색인 검색\n  context restore <id>  저장된 문맥 복구\n  context doctor        문맥 저장소 진단",
    run: "  run codex [인자...]   Codex CLI 실행\n  run claude [인자...]  Claude CLI 실행",
    tui: "  tui                   대화형 TUI 실행",
    orchestrate: "  orchestrate create --goal <목표> --brain <provider> --muscle <provider>\n  orchestrate status|recover|retry|execute ...",
  };
  if (topic && details[topic]) return console.log(`Brain & Muscle\n\n사용법:\n${details[topic]}\n\n상세 도움말: bm help`);
  console.log(`Brain & Muscle\n\n사용법: bm <명령> [옵션]\n\n명령:\n${Object.entries({
    setup: "호스트 Skill 설치 준비",
    config: "설정 조회·변경",
    resume: "자동 재개 설정",
    status: "전체 상태 JSON",
    route: "라우팅 결과 JSON",
    acceleration: "가속 capability·metrics",
    doctor: "환경 진단",
    handoff: "provider 핸드오프 계약",
    compress: "stdin 문맥 축약",
    recover: "축약 전 원문 복구",
    context: "문맥 저장·검색·측정",
    run: "provider CLI 실행",
    tui: "대화형 화면 실행",
    orchestrate: "Brain/Muscle 작업 조정",
  }).map(([name, description]) => `  ${name.padEnd(12)} ${description}`).join("\n")}\n\n예시:\n  bm status\n  bm context measure < input.txt\n  bm run codex \"작업 내용\"\n\n명령별 도움말: bm <명령> --help 또는 bm help <명령>`);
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
  if (command === "config") {
    const parsed = parseConfigScope(args); const scope = parsed.scope; const cleanArgs = parsed.args;
    const config = loadConfig(root); const action = cleanArgs[0] || "get";
    if (action === "get") return console.log(JSON.stringify(scope === "global" ? readScopedConfig(scope, root) : config, null, 2));
    if (action === "set" && cleanArgs[1] && cleanArgs[2] !== undefined) { const scoped = readScopedConfig(scope, root); setKey(scoped, cleanArgs[1], cleanArgs.slice(2).join(" ")); writeConfig(scoped, scope, root); return console.log(`저장됨(${scope}): ${cleanArgs[1]}`); }
    throw new Error("사용법: bm config get | bm config set <키> <값>");
  }
  if (command === "resume") {
    const config = loadConfig(root); const state = args[0] || "status";
    if (state === "on" || state === "off") { const project = readScopedConfig("project", root); project.resume = { ...(config.resume || {}), ...(project.resume || {}), enabled: state === "on" }; writeConfig(project, "project", root); }
    if (!["on", "off", "status"].includes(state)) throw new Error("사용법: bm resume on|off|status");
    return console.log(JSON.stringify({ enabled: config.resume.enabled, scope: config.resume.scope, active_tasks: activeTaskCount(root), automatic_submission: config.resume.enabled }, null, 2));
  }
  if (command === "doctor") {
    const providers = detectProviders(); console.log(`프로젝트: ${root}\n데이터: ${projectDir(root)}`);
    for (const p of providers) console.log(`${p.id}: 설치=${p.installed ? "예" : "아니오"}, 인증 흔적=${p.authenticated ? "있음" : "없음"}, 연결=${p.connected === "unknown" ? "확인 필요" : p.connected ? "예" : "아니오"}, 실행 가능=${p.runnable === "unknown" ? "확인 필요" : p.runnable ? "예" : "아니오"}`);
    return;
  }
  if (command === "status") {
    const config = loadConfig(root); const providers = detectProviders();
    return console.log(JSON.stringify({ project: root, data: projectDir(root), routing: resolveRouting(root), resume: config.resume, providers }, null, 2));
  }
  if (command === "route") return console.log(JSON.stringify(resolveRouting(root), null, 2));
  if (command === "acceleration") {
    if ((args[0] || "status") !== "status") throw new Error("사용법: bm acceleration status");
    const { ContextStore } = await import("./context-store.mjs"); const store = new ContextStore(root);
    try {
      const probes = ["codex", "claude", "agy"].map((id) => createAdapter(id));
      return console.log(JSON.stringify({ providers: await Promise.all(probes.map(async (adapter) => ({ provider: adapter.provider, probe: await adapter.probe() }))), metrics: store.accelerationStats(), compression: store.compressionStats() }, null, 2));
    } finally { store.close(); }
  }
  if (command === "handoff") {
    if (args[0] === "check") {
      const target = args[args.indexOf("--to") + 1]; const provider = detectProviders().find((item) => item.id === target);
      if (!provider) throw new Error("handoff 대상은 codex, claude 또는 agy여야 합니다.");
      return console.log(JSON.stringify({ target: provider.id, installed: provider.installed, authenticated_hint: provider.authenticated, connected: provider.connected, runnable: provider.runnable, execution: "not_started" }, null, 2));
    }
    if (args[0] !== "create") throw new Error("사용법: bm handoff create --to codex|claude --goal \"목표\"");
    const value = (name) => args[args.indexOf(name) + 1];
    const collect = (name) => args.reduce((all, arg, index) => arg === name && args[index + 1] ? [...all, args[index + 1]] : all, []);
    const to = value("--to"); const goal = value("--goal");
    const result = createHandoff({ to, goal, files: collect("--file"), constraints: collect("--constraint"), acceptance: collect("--acceptance") }, root);
    console.log(`핸드오프 계약을 준비했습니다: ${result.path}`); console.log(`정책: ${result.contract.policy}`); console.log("실제 provider 세션 전환은 현재 지원되지 않습니다."); return;
  }
  if (command === "compress") { const result = compressAndStore(readFileSync(0, "utf8"), root); process.stdout.write(result.output); if (result.changed) console.error(`\n[BM] 원문: ${result.reference}`); return; }
  if (command === "recover") { if (!args[0]) throw new Error("사용법: bm recover sha256:<hash>"); return process.stdout.write(recover(args[0], root)); }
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
        if (sub === "start") return console.log(JSON.stringify({ session_id: store.createSession({ provider: value(args, "--provider") || process.env.BM_PROVIDER || "unknown", hostSessionId: value(args, "--host-session") }) }));
        if (sub === "end" && args[2]) { store.endSession(args[2]); return console.log(`세션 종료됨: ${args[2]}`); }
        if (sub === "checkpoint" && args[2]) { const seq = store.addCheckpoint(args[2], JSON.parse(readFileSync(0, "utf8").replace(/^\uFEFF/, ""))); return console.log(JSON.stringify({ session_id: args[2], seq })); }
        throw new Error("사용법: bm context session start|end <id>|checkpoint <id>");
      }
      if (action === "index" && args[1]) { const result = store.index(args[1], readFileSync(0, "utf8"), { kind: value(args, "--kind") || "tool-output", label: value(args, "--label") || "stdin" }); return console.log(JSON.stringify(result)); }
      if (action === "search" && args[1]) { const query = args.slice(1).filter((arg, index, list) => arg !== "--session" && (index === 0 || list[index - 1] !== "--session")).join(" "); return console.log(JSON.stringify(store.search(query, value(args, "--session")), null, 2)); }
      if (action === "restore" && args[1]) { const [sourceId, ordinal] = args[1].split("#"); return process.stdout.write(store.restore(sourceId.split("/").at(-1), ordinal === undefined ? null : Number(ordinal))); }
      if (action === "pin" && args[1]) { store.pinSession(args[1], true); return console.log(`세션 고정됨: ${args[1]}`); }
      if (action === "unpin" && args[1]) { store.pinSession(args[1], false); return console.log(`세션 고정 해제됨: ${args[1]}`); }
      if (action === "purge" && args[1]) { return console.log(JSON.stringify({ removed_sources: store.purge(args[1]) })); }
      if (action === "gc") return console.log(JSON.stringify(store.gc(), null, 2));
      if (action === "doctor") return console.log(JSON.stringify(store.doctor(), null, 2));
      if (action === "stats") return console.log(JSON.stringify(store.stats(), null, 2));
      throw new Error("사용법: bm context session|index|search|restore|pin|unpin|purge|gc|stats|doctor ...");
    } finally { store.close(); }
  }
  if (command === "tui") return runTui();
  if (command === "orchestrate") {
    const action = args[0] || "status";
    if (action === "create") {
      const value = (name) => args[args.indexOf(name) + 1];
      const run = createOrchestration({ goal: value("--goal"), brain: { provider: value("--brain") }, muscle: { provider: value("--muscle") } }, root);
      return console.log(JSON.stringify(run, null, 2));
    }
    if (action === "status" && args[1]) return console.log(JSON.stringify(getOrchestration(args[1], root), null, 2));
    if (action === "recover") return console.log(JSON.stringify(recoverOrchestrations(root), null, 2));
    if (action === "transition" && args[1] && args[2]) return console.log(JSON.stringify(transitionOrchestration(args[1], args[2], {}, root), null, 2));
    if (action === "retry" && args[1]) return console.log(JSON.stringify(retryOrchestration(args[1], root), null, 2));
    if (action === "execute" && args[1]) return console.log(JSON.stringify(await executeOrchestration(args[1], { root }), null, 2));
    throw new Error("사용법: bm orchestrate create --goal <목표> --brain codex --muscle claude | status <id> | recover | transition <id> <상태> | retry <id> | execute <id>");
  }
  if (command === "setup") return setup({ apply: args.includes("--apply"), remove: args.includes("--remove") });
  if (command === "run") {
    const agent = args.shift(); if (!agent || !["codex", "claude"].includes(agent)) throw new Error("사용법: bm run codex|claude [인자...]");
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
  throw new Error(`알 수 없는 명령: ${command}`);
}
function value(input, name) { const index = input.indexOf(name); return index >= 0 ? input[index + 1] : undefined; }
main().catch((error) => { console.error(`bm: ${error.message}`); process.exitCode = 1; });
