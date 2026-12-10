#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { loadConfig, projectRoot } from "../src/config.mjs";
import { compressAndStore } from "../src/context.mjs";
import { writeState } from "../src/state.mjs";

const agent = process.argv[2] === "claude" || process.argv[2] === "codex" ? process.argv[2] : "unknown";
const fallbackEvent = process.argv[3] || "Unknown";
let raw;
try { raw = readFileSync(0); } catch { process.exit(0); }
if (raw.length > 2 * 1024 * 1024) process.exit(0);
let event;
try { event = JSON.parse(raw.toString("utf8") || "{}"); } catch { process.exit(0); }
if (!event || typeof event !== "object" || Array.isArray(event)) process.exit(0);
if (process.env.BM_INTERNAL_RUN_ID) process.exit(0);
const input = event;
const eventName = String(input.hook_event_name || input.event_name || input.event || fallbackEvent);
const sessionId = String(input.session_id || input.sessionId || process.env.BM_SESSION_ID || "current").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100);
const root = projectRoot(typeof input.cwd === "string" ? input.cwd : process.cwd());
const metadata = { payload_sha256: `sha256:${createHash("sha256").update(raw).digest("hex")}`, payload_bytes: raw.length };
if (typeof input.model === "string") metadata.model = input.model;
if (typeof input.effort === "string") metadata.effort = input.effort;
writeState(`session-${sessionId}`, { schema: "bm.session.v1", session_id: sessionId, event: eventName, observed_at: new Date().toISOString(), status: eventName === "SessionEnd" ? "ended" : eventName === "Stop" ? "stopped" : "active", host: agent, metadata }, root);

// B&M never rewrites the user prompt. Only Claude's documented tool-output
// response shape is prepared here; Codex remains record-only until its host
// replacement contract is independently verified.
if (agent !== "claude" || eventName !== "PostToolUse") process.exit(0);
const config = loadConfig(root);
if (config.context?.enabled === false) process.exit(0);
const output = input.tool_response ?? input.tool_output ?? input.output ?? input.result;
function replaceText(value) {
  if (typeof value !== "string") return { value, changed: false };
  const result = compressAndStore(value, root);
  return result.changed ? { value: `${result.output}\n\n[BM recovery: ${result.reference}]`, changed: true } : { value, changed: false };
}
function replaceOutput(value) {
  if (typeof value === "string") return replaceText(value);
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      if (!item || typeof item !== "object" || typeof item.text !== "string") return item;
      const result = replaceText(item.text); changed ||= result.changed;
      return result.changed ? { ...item, text: result.value } : item;
    });
    return { value: next, changed };
  }
  if (!value || typeof value !== "object") return { value, changed: false };
  let changed = false;
  const next = { ...value };
  for (const key of ["stdout", "stderr"]) {
    const result = replaceText(value[key]); changed ||= result.changed;
    if (result.changed) next[key] = result.value;
  }
  if (Array.isArray(value.content)) {
    const result = replaceOutput(value.content); changed ||= result.changed;
    if (result.changed) next.content = result.value;
  }
  return { value: next, changed };
}
const result = replaceOutput(output);
if (!result.changed) process.exit(0);
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: result.value } }));
