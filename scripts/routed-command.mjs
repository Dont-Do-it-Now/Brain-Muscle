#!/usr/bin/env node
import { projectRoot } from "../src/config.mjs";
import { ContextStore } from "../src/context-store.mjs";
import { routeToolRequest } from "../src/tool-router.mjs";

const payloadIndex = process.argv.indexOf("--payload");
if (payloadIndex < 0 || !process.argv[payloadIndex + 1]) process.exit(2);
let request;
try { request = JSON.parse(Buffer.from(process.argv[payloadIndex + 1], "base64url").toString("utf8")); } catch { process.exit(2); }
const root = projectRoot(request.cwd || process.cwd());
const store = new ContextStore(root);
const sessionId = process.env.BM_SESSION_ID || store.createSession({ provider: process.env.BM_PROVIDER || "claude" });
try {
  const result = await routeToolRequest(request, { cwd: root, provider: process.env.BM_PROVIDER || "claude", sessionId, store });
  if (result.result?.output) process.stdout.write(result.result.output);
  process.exitCode = result.result?.status === "failed" ? 1 : 0;
} catch (error) {
  process.stderr.write(`${error.message || error}\n`); process.exitCode = 1;
} finally {
  try { store.endSession(sessionId); } catch {}
  store.close();
}
