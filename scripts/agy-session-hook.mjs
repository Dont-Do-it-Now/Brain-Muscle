#!/usr/bin/env node
import { createSessionSnapshot } from "../src/acceleration-snapshot.mjs";

const snapshot = createSessionSnapshot({ cwd: process.env.BM_PROJECT_DIR || process.cwd() });
if (snapshot.text) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: snapshot.text } }));
