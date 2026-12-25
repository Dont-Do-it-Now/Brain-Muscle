#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { conciseContext, projectRoot } from "../src/config.mjs";
import { createSessionSnapshot } from "../src/acceleration-snapshot.mjs";

// agy는 hook을 plugin 폴더에서 실행하고 작업 폴더는 stdin의 cwd로 준다.
let payload = {};
try { payload = JSON.parse(readFileSync(0, "utf8")); } catch {}
if (process.env.BM_INTERNAL_RUN_ID) process.exit(0);
const cwd = process.env.BM_PROJECT_DIR || payload.cwd || process.cwd();
const snapshot = createSessionSnapshot({ cwd });
const additionalContext = [snapshot.text, conciseContext(projectRoot(cwd))].filter(Boolean).join("\n\n");
if (additionalContext) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } }));
