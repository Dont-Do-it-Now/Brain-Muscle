#!/usr/bin/env node
import { runSessionHook } from "../src/session-hook.mjs";

await runSessionHook("codex", process.argv[2]);
