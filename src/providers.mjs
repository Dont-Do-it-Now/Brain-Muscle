import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

function installed(command) { try { execFileSync(process.platform === "win32" ? "where.exe" : "which", [command], { stdio: "ignore" }); return true; } catch { return false; } }
export function detectProviders() {
  const home = homedir();
  return [
    { id: "codex", installed: installed("codex"), authenticated: existsSync(join(home, ".codex", "auth.json")), config: join(home, ".codex") },
    { id: "claude", installed: installed("claude"), authenticated: existsSync(join(home, ".claude", "credentials.json")) || existsSync(join(home, ".claude", "settings.json")), config: join(home, ".claude") },
  ].map((provider) => ({ ...provider, connected: "unknown", runnable: provider.installed && provider.authenticated ? "unknown" : false }));
}
