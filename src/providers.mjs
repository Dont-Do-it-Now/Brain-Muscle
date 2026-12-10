import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { probeProvider } from "./adapters.mjs";

function installed(command) { try { execFileSync(process.platform === "win32" ? "where.exe" : "which", [command], { stdio: "ignore" }); return true; } catch { return false; } }
export function detectProviders() {
  const home = homedir();
  return ["codex", "claude", "agy"].map((id) => {
    const provider = id === "codex"
      ? { id, authenticated: existsSync(join(home, ".codex", "auth.json")), config: join(home, ".codex") }
      : id === "claude"
        ? { id, authenticated: existsSync(join(home, ".claude", "credentials.json")) || existsSync(join(home, ".claude", "settings.json")), config: join(home, ".claude") }
        : { id, authenticated: false, config: null };
    const probe = probeProvider(id);
    return { ...provider, ...probe, connected: "unknown", runnable: probe.installed && provider.authenticated ? "unknown" : false };
  });
}
