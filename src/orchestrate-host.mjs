import { loadConfig, projectRoot } from "./config.mjs";
import { createAdapter } from "./adapters.mjs";
import { createOrchestration, executeOrchestration, leaseActive, listOrchestrations } from "./orchestrator.mjs";

export { hostOf } from "./acceleration-contract.mjs";

// 실행 중인 CLI 하나 안에서 muscle이 구현하고, BM이 정리한 변경분을 brain이 한 번 검토한다.
// check가 있으면 검토 전에 실행하고 그 결과도 함께 넘긴다.
export async function orchestrateOnHost({ goal, host, root = projectRoot(), adapters = {}, review, check = null, signal = null, onStage = () => {} }) {
  const config = loadConfig(root);
  const roles = config.orchestrator.hosts?.[host];
  if (!roles) throw new Error("orchestrate는 Claude Code, Codex, AGY에서만 실행할 수 있습니다.");
  // 하위 CLI가 다시 orchestrate를 부르는 재귀를 막는다.
  if (listOrchestrations(root).some(leaseActive)) throw new Error("이 workspace에서 이미 orchestrate가 실행 중입니다.");
  const run = createOrchestration({ goal, check, brain: { ...roles.brain, provider: host }, muscle: { ...roles.muscle, provider: host }, review: { enabled: review ?? config.orchestrator.review.enabled } }, root);
  const base = adapters[host] || createAdapter(host);
  const stages = [];
  const tracked = { run: async function* (request, abort) {
    const stage = request.permissionPolicy !== "read-only" ? "구현" : "검토";
    onStage(`${stage} 중 (${request.model})`);
    const started = Date.now();
    try { yield* base.run(request, abort); }
    finally { stages.push({ stage, model: request.model, sec: Math.round((Date.now() - started) / 1000) }); }
  } };
  const done = await executeOrchestration(run.id, { root, adapters: { [host]: tracked }, signal, timeoutMs: Number(config.guardrails.max_runtime_minutes) * 60000 });
  return { id: done.id, status: done.status, stages, models: { brain: roles.brain.model, muscle: roles.muscle.model }, reviewRound: done.reviewRound || 0, ...(check ? { check: done.status === "COMPLETED" ? "passed" : "not_passed", problem: String(done.problem || "").slice(-1000) } : {}), result: String(done.executorOutput || "").slice(-2000), review: String(done.reviewOutput || "").slice(0, 1000) };
}
