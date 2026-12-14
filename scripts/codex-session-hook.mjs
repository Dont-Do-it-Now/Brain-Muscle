#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { projectDir, projectRoot } from "../src/config.mjs";
import { writeState } from "../src/state.mjs";
import { createSessionSnapshot, sessionSnapshotOutput } from "../src/acceleration-snapshot.mjs";

const event = process.argv[2] || "unknown";
let payload = {};
try { payload = JSON.parse(readFileSync(0, "utf8")); } catch {}
if (process.env.BM_INTERNAL_RUN_ID) process.exit(0);
const sessionId = String(payload.session_id || payload.sessionId || process.env.BM_SESSION_ID || "current").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100);
const root = projectRoot();
const metadata = {};
for (const key of ["source", "model", "effort", "version", "surface"]) if (typeof payload?.[key] === "string") metadata[key] = payload[key];
const state = { schema: "bm.session.v1", session_id: sessionId, event, observed_at: new Date().toISOString(), status: event === "session_end" ? "ended" : event === "stop" ? "stopped" : "active", host: "codex", metadata, path_diagnostics: { process_cwd: process.cwd(), project_root: root, project_dir: projectDir(root) } };
writeState(`session-${sessionId}`, state, root);
if (event === "session_start" && process.env.BM_ACCELERATION_SNAPSHOT !== "0") {
  const output = sessionSnapshotOutput("codex", createSessionSnapshot({ cwd: root }));
  if (output) process.stdout.write(JSON.stringify(output));
}
if (process.env.BM_DEBUG === "1") process.stderr.write(`[bm] ${event} ${sessionId}\n`);
