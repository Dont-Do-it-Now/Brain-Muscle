#!/usr/bin/env node
// brain-muscle install: Claude Code settings.json에 hook 등록
// 제거: node scripts/install.js --uninstall
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const HOOK_ID = "brain-muscle-hook";
const uninstall = process.argv.includes("--uninstall");
const projectRoot = path.resolve(import.meta.dirname, "..");
const hookScript = path.join(projectRoot, "dist", "hook.js");
const hookCommand = `node "${hookScript}"`;

function settingsPath() {
  return path.join(os.homedir(), ".claude", "settings.json");
}

function loadSettings(p) {
  if (!fs.existsSync(p)) return {};
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

function saveSettings(p, data) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + ".tmp." + Math.random().toString(36).slice(2);
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, p);
}

function install(settings) {
  if (!settings.hooks) settings.hooks = {};
  for (const event of ["PreToolUse", "UserPromptSubmit"]) {
    if (!settings.hooks[event]) settings.hooks[event] = [];
    // 중복 등록 방지
    const existing = settings.hooks[event].find(
      (h) => h._id === HOOK_ID || (h.hooks && h.hooks[0]?.command === hookCommand)
    );
    if (existing) {
      console.log(`[brain-muscle] ${event} 훅 이미 등록됨 — 건너뜀`);
      continue;
    }
    settings.hooks[event].push({
      _id: HOOK_ID,
      matcher: "",       // 모든 도구/입력에 적용
      hooks: [{ type: "command", command: hookCommand, timeout: 3 }],
    });
    console.log(`[brain-muscle] ${event} 훅 등록됨`);
  }
  return settings;
}

function uninstallHooks(settings) {
  if (!settings.hooks) return settings;
  for (const event of Object.keys(settings.hooks)) {
    settings.hooks[event] = settings.hooks[event].filter(
      (h) => h._id !== HOOK_ID
    );
    if (settings.hooks[event].length === 0) delete settings.hooks[event];
  }
  if (Object.keys(settings.hooks).length === 0) delete settings.hooks;
  console.log("[brain-muscle] 훅 제거 완료");
  return settings;
}

const p = settingsPath();
// 기존 설정 백업
if (fs.existsSync(p)) {
  const backup = p + ".bm-backup";
  if (!fs.existsSync(backup)) fs.copyFileSync(p, backup);
}

let settings = loadSettings(p);
settings = uninstall ? uninstallHooks(settings) : install(settings);
saveSettings(p, settings);
console.log(`[brain-muscle] settings.json 갱신: ${p}`);
