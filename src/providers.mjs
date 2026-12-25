import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { installedProvider, probeProviderAsync } from "./adapters.mjs";

const IDS = ["codex", "claude", "agy"];
function withAuth(probe) {
  const home = homedir(); const { id } = probe;
  const has = (...parts) => existsSync(join(home, ...parts));
  const authenticated = id === "codex" ? has(".codex", "auth.json") : id === "claude" ? has(".claude", ".credentials.json") || has(".claude", "credentials.json") || has(".claude", "settings.json") : null;
  const runnable = probe.installed && authenticated !== false ? "unknown" : false;
  return { id, authenticated, config: id === "agy" ? null : join(home, `.${id}`), ...probe, connected: "unknown", runnable };
}
// 설치·인증 흔적만 확인한다. 버전과 capability까지 필요하면 probeProviders를 쓴다.
export function detectProviders() { return IDS.map((id) => withAuth(installedProvider(id))); }
export async function probeProviders() { return (await Promise.all(IDS.map(probeProviderAsync))).map(withAuth); }
