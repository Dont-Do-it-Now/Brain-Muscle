import { randomUUID } from "node:crypto";
import { writeState } from "./state.mjs";
import { loadConfig, projectRoot } from "./config.mjs";
import { redact } from "./redact.mjs";

export function createHandoff({ to, goal, files = [], constraints = [], acceptance = [] }, root = projectRoot()) {
  if (!["codex", "claude", "agy"].includes(to)) throw new Error("handoff 대상은 codex, claude 또는 agy여야 합니다.");
  if (!goal?.trim()) throw new Error("handoff 목표가 필요합니다.");
  const source = process.env.BM_PROVIDER || "unknown";
  if (source !== "unknown" && source !== to) {
    const config = loadConfig(root);
    if (config.handoff?.cross_provider !== true && config.handoff?.[`${source}_to_${to}`] !== true) throw new Error("교차 provider handoff는 설정에서 명시적으로 허용해야 합니다.");
  }
  const clean = (list) => list.map((item) => redact(String(item || "").trim())).filter(Boolean);
  const contract = { schema: "bm.handoff.v1", id: randomUUID(), created_at: new Date().toISOString(), source, target: to, goal: redact(goal.trim()), files, constraints: clean(constraints), acceptance: clean(acceptance), policy: source !== "unknown" && source !== to ? "cross_provider_consent_required" : "same_provider_preferred", status: "prepared", execution: "not_started" };
  const path = writeState(`handoff-${contract.id}`, contract, root);
  return { contract, path };
}
