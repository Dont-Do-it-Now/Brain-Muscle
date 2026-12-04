#!/usr/bin/env node
// Claude Code 전용 얇은 launcher. 실제 입력 계약은 빌드된 src/hook.ts가 담당한다.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const handler = path.join(pluginRoot, "dist", "hook.js");

if (!fs.existsSync(handler)) {
  process.stderr.write("[brain-muscle] Claude hook 비활성: plugin dist/hook.js가 없습니다. 루트에서 npm run build 후 다시 설치하세요.\n");
  process.exitCode = 0;
} else {
  const child = spawn(process.execPath, [handler], {
    cwd: pluginRoot,
    env: process.env,
    stdio: "inherit",
    windowsHide: true,
  });
  child.once("error", (error) => {
    process.stderr.write(`[brain-muscle] Claude hook 실행 실패: ${error.message}\n`);
    process.exitCode = 0;
  });
  child.once("close", (code) => {
    process.exitCode = code ?? 0;
  });
}
