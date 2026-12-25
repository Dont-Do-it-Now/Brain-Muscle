#!/usr/bin/env node
import { runSessionHook } from "../src/session-hook.mjs";

await runSessionHook("claude", process.argv[2]);
