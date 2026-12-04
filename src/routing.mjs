import { loadConfig, projectRoot } from "./config.mjs";
import { readState } from "./state.mjs";

const tiers = {
  1: { name: "ultra-low", allowed: ["native", "local"] },
  2: { name: "low", allowed: ["native", "local", "cloud-low"] },
  3: { name: "balanced", allowed: ["native", "local", "cloud-standard"] },
  4: { name: "high", allowed: ["native", "local", "cloud-standard", "cloud-high"] },
  5: { name: "ultra-high", allowed: ["native", "local", "cloud-standard", "cloud-high"] },
};
export function resolveRouting(root = projectRoot()) {
  const config = loadConfig(root); const mode = Number(config.mode); const tier = tiers[mode] || tiers[3];
  const session = process.env.BM_SESSION_ID ? readState(`session-${process.env.BM_SESSION_ID}`, root) : undefined;
  const metadata = session?.metadata && typeof session.metadata === "object" ? session.metadata : {};
  const model = typeof metadata.model === "string" ? metadata.model : null;
  const effort = typeof metadata.effort === "string" ? metadata.effort : null;
  return { mode, tier: tier.name, allowed: tier.allowed, model, effort, provenance: model || effort ? "session_event" : "unknown" };
}
