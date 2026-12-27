import { readFileSync } from "node:fs";
import { conciseContext, projectDir, projectRoot } from "./config.mjs";
import { pendingSpool } from "./spool.mjs";
import { recordSession, safeSessionId } from "./state.mjs";

const STATUS = { session_end: "ended", stop: "stopped" };

// Claude·Codex 세션 hook의 공통 처리. 어떤 오류도 host 세션을 막지 않는다.
export async function runSessionHook(host, event = "unknown") {
  if (process.env.BM_INTERNAL_RUN_ID) return;
  let payload = {};
  try { payload = JSON.parse(readFileSync(0, "utf8")) || {}; } catch {}
  const root = projectRoot(typeof payload.cwd === "string" && payload.cwd ? payload.cwd : process.cwd());
  const sessionId = safeSessionId(payload); const session = payload.session_id || payload.sessionId;
  const metadata = {};
  for (const key of ["source", "model", "effort", "version", "surface"]) if (typeof payload[key] === "string") metadata[key] = payload[key];
  try { recordSession(root, { sessionId, event, status: STATUS[event] || "active", host, metadata, extra: host === "codex" ? { path_diagnostics: { process_cwd: process.cwd(), project_root: root, project_dir: projectDir(root) } } : {} }); } catch {}
  // 새 문맥에는 앞의 읽기 내용이 없으므로 재읽기 기록을 지운다. root 계산은 native-hook과 같아야 한다.
  if (host === "claude" && (event === "session_start" || event === "session_end") && session) {
    try { (await import("./read-cache.mjs")).clearReads(root, session); } catch {}
  }
  if (event === "session_start") {
    const additionalContext = [await snapshotText(root), conciseContext(root)].filter(Boolean).join("\n\n");
    if (additionalContext) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } }));
  }
  if (event === "stop") {
    try {
      const { evaluateStopHook } = await import("./continuous-goal.mjs");
      const block = evaluateStopHook(root, payload);
      if (block) process.stdout.write(JSON.stringify(block));
    } catch {}
  }
  // 도구마다 열지 않은 SQLite 기록은 세션이 끝날 때 한 번에 옮긴다. 시간이 모자라면 다음에 이어서 옮긴다.
  if (event === "session_end" && pendingSpool(root).length) {
    try {
      const { ContextStore } = await import("./context-store.mjs");
      const store = new ContextStore(root, { busyTimeout: 500, drainBudgetMs: 1000 });
      try { store.touchSession(sessionId, "COMPLETED"); } finally { store.close(); }
    } catch {}
  }
  if (process.env.BM_DEBUG === "1") process.stderr.write(`[bm] ${event} ${sessionId}\n`);
}
async function snapshotText(cwd) {
  if (process.env.BM_ACCELERATION_SNAPSHOT !== "1") return "";
  return (await import("./acceleration-snapshot.mjs")).createSessionSnapshot({ cwd }).text;
}
