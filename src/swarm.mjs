import { existsSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { createAdapter } from "./adapters.mjs";
import { walkWorkspace } from "./acceleration-files.mjs";
import { runCommand } from "./acceleration-process.mjs";
import { loadConfig, projectRoot } from "./config.mjs";
import { acquireLease, collectEvents, createOrchestration, failureTail, leaseActive, listOrchestrations, outputText, quotaFailure, releaseLease, safeOutput, transitionOrchestration } from "./orchestrator.mjs";

export const MAX_WORKERS = 5;
const KEEP = ".bm/과 .omc/는 도구 내부 기록이므로 건드리지 마세요.";
// Windows와 macOS는 대소문자만 다른 경로가 같은 파일이다.
const key = (path) => (process.platform === "linux" ? path : path.toLowerCase());

// 두 작업자가 같은 파일을 맡으면 서로 덮어쓰므로, 계획 단계에서 거부한다.
export function parseSwarmPlan(text, root) {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("Planner가 JSON 계획을 반환하지 않았습니다.");
  const plan = JSON.parse(match[0]);
  if (!Array.isArray(plan.workers) || !plan.workers.length) throw new Error("swarm 계획에 workers가 없습니다.");
  if (plan.workers.length > MAX_WORKERS) throw new Error(`swarm 작업자는 최대 ${MAX_WORKERS}개입니다.`);
  const owners = new Map(); const names = new Set();
  const workers = plan.workers.map((worker) => {
    const name = String(worker?.name || "").trim();
    if (!name || names.has(name)) throw new Error("swarm 작업자 이름은 비어 있거나 겹칠 수 없습니다.");
    names.add(name);
    if (typeof worker.task !== "string" || !worker.task.trim() || !Array.isArray(worker.files) || !worker.files.length) throw new Error(`swarm 작업자에 task와 files가 필요합니다: ${name}`);
    const files = worker.files.map((file) => {
      const path = relative(root, resolve(root, String(file))).split(sep).join("/");
      if (!path || path === ".." || path.startsWith("../") || isAbsolute(path) || /^\.(git|bm|omc)(\/|$)/i.test(path) || /[*?]/.test(path)) throw new Error(`swarm 작업자가 맡을 수 없는 경로입니다: ${file}`);
      if (existsSync(resolve(root, path)) && statSync(resolve(root, path)).isDirectory()) throw new Error(`폴더가 아니라 파일을 지정해야 합니다: ${file}`);
      if (owners.has(key(path))) throw new Error(`두 작업자가 같은 파일을 맡았습니다: ${path} (${owners.get(key(path))}, ${name})`);
      owners.set(key(path), name);
      return path;
    });
    return { name, task: worker.task.trim(), files };
  });
  return { contract: String(plan.contract || ""), acceptance: Array.isArray(plan.acceptance) ? plan.acceptance.map(String) : [], workers };
}

function snapshot(root) {
  const files = new Map(); const base = realpathSync(root);
  for (const path of walkWorkspace(root).files) {
    try { const stat = statSync(path); files.set(relative(base, path).split(sep).join("/"), `${stat.size}:${stat.mtimeMs}`); } catch {}
  }
  return files;
}
function changedSince(before, root) {
  const after = snapshot(root);
  return [...new Set([...before.keys(), ...after.keys()])].filter((path) => before.get(path) !== after.get(path)).sort();
}

// brain이 파일을 겹치지 않게 나누고, muscle 여러 개가 동시에 구현한 뒤, 지정한 검사(없으면 brain 검토)를 거친다.
// ponytail: 작업자는 같은 workspace를 쓴다. 맡지 않은 파일의 변경은 막지 못하고 찾아서 보고한다. 충돌이 실제로 잦으면 작업자별 git worktree로 바꾼다.
export async function swarmOnHost({ goal, host, root = projectRoot(), check = null, adapters = {}, signal = null, onStage = () => {} }) {
  const config = loadConfig(root);
  const roles = config.orchestrator.hosts?.[host];
  if (!roles) throw new Error("swarm은 Claude Code, Codex, AGY에서만 실행할 수 있습니다.");
  if (listOrchestrations(root).some(leaseActive)) throw new Error("이 workspace에서 이미 orchestrate 또는 swarm이 실행 중입니다.");
  const run = createOrchestration({ goal, check, brain: { ...roles.brain, provider: host }, muscle: { ...roles.muscle, provider: host } }, root);
  const adapter = adapters[host] || createAdapter(host);
  const timeoutMs = Number(config.guardrails.max_runtime_minutes) * 60000;
  const controller = new AbortController(); const abort = () => controller.abort();
  if (signal?.aborted) abort(); else signal?.addEventListener("abort", abort, { once: true });
  const timer = timeoutMs > 0 ? setTimeout(abort, timeoutMs) : null;
  const stages = []; const result = { workers: [], outside: [], check: null, review: "" };
  let status = "QUEUED";
  const move = (next, details = {}) => { status = transitionOrchestration(run.id, next, details, root).status; };
  const finish = () => ({ id: run.id, status, stages, models: { brain: roles.brain.model, muscle: roles.muscle.model }, ...result });

  const ask = async (stage, role, prompt, permissionPolicy) => {
    onStage(`${stage} 중 (${role.model})`);
    const started = Date.now();
    const events = await collectEvents(adapter, { provider: host, model: role.model, effort: role.effort, cwd: root, runId: run.id, prompt, permissionPolicy }, root, controller.signal);
    stages.push({ stage, model: role.model, sec: Math.round((Date.now() - started) / 1000) });
    const last = events.at(-1);
    if (controller.signal.aborted || last?.type === "cancelled") return { state: "cancelled" };
    if (last?.type !== "completed") return { state: "failed", reason: quotaFailure(events) ? "quota_exhausted" : last?.errorKind || "unknown", text: failureTail(events) };
    return { state: "done", text: safeOutput(outputText(events)) };
  };
  // 끝나지 않은 단계는 이유와 함께 사용자에게 넘긴다. 이미 고친 파일은 그대로 둔다.
  const stop = (answer) => {
    if (answer.state === "cancelled") move("CANCELLED", { reason: "timeout_or_abort" });
    else { result.error = `${answer.reason}: ${answer.text}`.slice(0, 1000); move("NEEDS_USER", { reason: answer.reason }); }
    return finish();
  };

  try {
    acquireLease(run.id, process.pid, Math.max(timeoutMs, 30 * 60000) + 5 * 60000, root);
    move("PLANNING");
    // 목적이 속도이므로 계획은 나누는 일만 짧게 시킨다. effort를 직접 지정했으면 그 값을 쓴다.
    const planner = host === "claude" ? { ...roles.brain, effort: roles.brain.effort || "low" } : roles.brain;
    const planned = await ask("계획", planner, `${goal}\n\n위 작업을 동시에 진행할 작업자 2~${MAX_WORKERS}명에게 나누세요. 읽기 전용으로 분석하고 파일을 수정하지 마세요. 반드시 JSON 객체만 반환하세요: {"contract": "작업자들이 함께 지킬 인터페이스(함수 이름, 인자, 반환값, 오류, 파일 간 import)", "acceptance": ["완료 기준"], "workers": [{"name": "짧은 이름", "files": ["맡을 파일의 상대 경로"], "task": "할 일"}]}\n빨리 끝내는 것이 목적입니다. 나누는 데 필요한 파일만 읽고, 구현 방법은 설계하지 마세요. 작업자도 전체 목표를 그대로 받으니 요구사항을 옮겨 적지 말고, contract에는 작업자 사이에 맞춰야 할 것만 짧게 적으세요. 가장 오래 걸리는 작업자가 전체 시간을 정하므로 양을 고르게 나누세요.
규칙: 한 파일은 한 작업자만 맡습니다. 새로 만들 파일과 테스트·문서도 누군가 맡아야 합니다. 작업자는 서로 대화할 수 없고 이 대화도 보지 못하므로 contract만으로 맞물리게 적으세요. 서로 강하게 얽혀 나눌 이득이 없으면 workers를 1명만 두세요.`, "read-only");
    if (planned.state !== "done") return stop(planned);
    let plan;
    try { plan = parseSwarmPlan(planned.text, root); } catch (error) { return stop({ state: "failed", reason: "invalid_plan", text: error.message }); }
    move("PLAN_READY", { plan });
    if (plan.workers.length === 1) return stop({ state: "failed", reason: "not_splittable", text: "나눠서 얻을 이득이 없는 작업입니다. 파일은 수정하지 않았습니다. 단일 모델이나 orchestrate를 쓰세요." });

    const before = snapshot(root);
    const owned = new Set(plan.workers.flatMap((worker) => worker.files).map(key));
    const shared = `전체 목표: ${goal}\n\n공통 약속:\n${plan.contract}\n\n완료 기준:\n- ${plan.acceptance.join("\n- ")}`;
    move("EXECUTING");
    const answers = await Promise.all(plan.workers.map((worker) => ask(`구현:${worker.name}`, roles.muscle, `${shared}\n\n당신은 작업자 '${worker.name}'입니다. 다른 작업자가 같은 workspace에서 동시에 나머지를 구현하고 있습니다.\n맡은 파일(이 파일만 수정): ${worker.files.join(", ")}\n할 일: ${worker.task}\n다른 파일은 읽기만 하고, 아직 없으면 공통 약속대로 있을 것으로 보고 작성하세요. ${KEEP} 끝나면 바꾼 내용을 짧게 보고하세요.`, "workspace-write")));
    result.workers = plan.workers.map((worker, index) => ({ name: worker.name, files: worker.files, status: answers[index].state, report: String(answers[index].text || "").slice(-600) }));
    const broken = answers.find((answer) => answer.state === "cancelled") || answers.find((answer) => answer.state !== "done");
    if (broken) return stop(broken);

    const { enabled: reviewing, maxReworks } = config.orchestrator.review;
    for (let round = 0; ; round += 1) {
      move("VERIFYING");
      const changed = changedSince(before, root);
      result.outside = changed.filter((path) => !owned.has(key(path)));
      let problem = "";
      if (check) {
        onStage("검사 중");
        const checked = await runCommand(check, { cwd: root, timeoutSec: 600, signal: controller.signal });
        if (controller.signal.aborted) return stop({ state: "cancelled" });
        result.check = checked.status;
        if (checked.status !== "passed") problem = `검사 실패(${[check.command, ...(check.args || [])].join(" ")}):\n${checked.output.slice(-6000)}`;
      }
      // 검사가 이미 실패했으면 비싼 검토를 부르지 않고 바로 고친다.
      if (!problem) {
        // 지정한 검사가 합친 결과를 통과했으면 검토를 생략해 시간을 줄인다.
        if (!reviewing || check) { move("COMPLETED"); return finish(); }
        move("REVIEWING");
        const reviewed = await ask("검토", roles.brain, `여러 작업자가 나눠 구현한 결과를 workspace에서 읽어 검토하고 PASS 또는 FAIL로 시작해 주세요. 특히 작업자 사이의 연결(이름, 인자, import)과 빠진 요구사항을 확인하세요. .bm/과 .omc/는 변경 사항으로 보지 마세요.\n${shared}\n\n바뀐 파일: ${changed.join(", ")}\n아무도 맡지 않았는데 바뀐 파일: ${result.outside.join(", ") || "없음"}`, "read-only");
        if (reviewed.state !== "done") return stop(reviewed);
        result.review = reviewed.text.slice(0, 2000);
        if (/^[\s*#_`"]*PASS\b/i.test(reviewed.text)) { move("COMPLETED"); return finish(); }
        problem = `검토 지적:\n${reviewed.text}`;
      }
      if (round >= Number(maxReworks || 0)) return stop({ state: "failed", reason: "not_passed", text: problem });
      move("EXECUTING", { reviewRound: round + 1 });
      const fixed = await ask("수정", roles.muscle, `${shared}\n\n여러 작업자가 나눠 구현한 결과를 합친 뒤 문제가 나왔습니다. 필요한 파일을 모두 고치세요. ${KEEP}\n${problem}`, "workspace-write");
      if (fixed.state !== "done") return stop(fixed);
      for (const path of changedSince(before, root)) owned.add(key(path)); // 수정 단계는 모든 파일을 고칠 수 있다.
    }
  } catch (error) {
    if (!["COMPLETED", "CANCELLED", "NEEDS_USER", "FAILED"].includes(status)) { try { move(status === "PLAN_READY" ? "NEEDS_USER" : status === "QUEUED" ? "CANCELLED" : "FAILED", { error: String(error.message).slice(0, 500) }); } catch {} }
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    try { releaseLease(run.id, process.pid, root); } catch {}
  }
}
