import { loadConfig, projectRoot } from "./config.mjs";
import { readState } from "./state.mjs";

const tiers = {
  1: { name: "ultra-low", allowed: ["native", "local"] },
  2: { name: "low", allowed: ["native", "local", "cloud-low"] },
  3: { name: "balanced", allowed: ["native", "local", "cloud-standard"] },
  4: { name: "high", allowed: ["native", "local", "cloud-standard", "cloud-high"] },
  5: { name: "ultra-high", allowed: ["native", "local", "cloud-standard", "cloud-high"] },
};
export function recommendAcceleration(task = {}) {
  const searches = Number(task.searches || task.queries || 0);
  const files = Number(task.files || 0);
  const edits = Number(task.edits || task.hunks || 0);
  const checks = Number(task.checks || 0);
  const recommended = [];
  if (searches >= 2) recommended.push("batch_search");
  if (files >= 3) recommended.push("quick_outline");
  if (edits >= 2 || files >= 2) recommended.push("apply_edits");
  if (checks >= 2) recommended.push("run_checks");
  return { enabled: true, recommended, nativePreferred: searches <= 1 && files <= 2 && edits <= 1 && checks <= 1, reason: recommended.length ? "반복 작업을 배치할 수 있습니다." : "작은 작업은 host native 도구를 우선합니다." };
}

export function resolveRouting(root = projectRoot(), task = {}) {
  const config = loadConfig(root); const mode = Number(config.mode); const tier = tiers[mode] || tiers[3];
  const session = process.env.BM_SESSION_ID ? readState(`session-${process.env.BM_SESSION_ID}`, root) : undefined;
  const metadata = session?.metadata && typeof session.metadata === "object" ? session.metadata : {};
  const model = typeof metadata.model === "string" ? metadata.model : null;
  const effort = typeof metadata.effort === "string" ? metadata.effort : null;
  return { mode, tier: tier.name, allowed: tier.allowed, model, effort, provenance: model || effort ? "session_event" : "unknown", acceleration: recommendAcceleration(task) };
}
