import { loadConfig, projectRoot } from "./config.mjs";
import { createAdapter } from "./adapters.mjs";
import { createOrchestration, executeOrchestration, leaseActive, listOrchestrations } from "./orchestrator.mjs";

export { hostOf } from "./acceleration-contract.mjs";

// 실행 중인 CLI 하나 안에서 계획(brain)→실행(muscle)→검토(brain)를 모델 지정해 돌린다.
export async function orchestrateOnHost({ goal, host, root = projectRoot(), adapters = {}, review, signal = null, onStage = () => {} }) {
  const config = loadConfig(root);
  const roles = config.orchestrator.hosts?.[host];
  if (!roles) throw new Error("orchestrate는 Claude Code, Codex, AGY에서만 실행할 수 있습니다.");
  // 하위 CLI가 다시 orchestrate를 부르는 재귀를 막는다.
  if (listOrchestrations(root).some(leaseActive)) throw new Error("이 workspace에서 이미 orchestrate가 실행 중입니다.");
  const run = createOrchestration({ goal, brain: { ...roles.brain, provider: host }, muscle: { ...roles.muscle, provider: host }, review: { enabled: review ?? config.orchestrator.review.enabled } }, root);
  const base = adapters[host] || createAdapter(host);
  const stages = [];
  let built = false;
  const tracked = { run: async function* (request, abort) {
    const stage = request.permissionPolicy !== "read-only" ? "구현" : built ? "검토" : "계획";
    built ||= stage === "구현";
    onStage(`${stage} 중 (${request.model})`);
    const started = Date.now();
    try { yield* base.run(request, abort); }
    finally { stages.push({ stage, model: request.model, sec: Math.round((Date.now() - started) / 1000) }); }
  } };
  const done = await executeOrchestration(run.id, { root, adapters: { [host]: tracked }, signal, timeoutMs: Number(config.guardrails.max_runtime_minutes) * 60000 });
  return { id: done.id, status: done.status, stages, models: { brain: roles.brain.model, muscle: roles.muscle.model }, reviewRound: done.reviewRound || 0, result: String(done.executorOutput || "").slice(-2000), review: String(done.reviewOutput || "").slice(0, 1000) };
}
