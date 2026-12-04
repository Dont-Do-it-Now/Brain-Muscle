#!/usr/bin/env node
// brain-muscle install: Claude Code settings.json에 hook 등록
// 제거: node scripts/install.js --uninstall
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const uninstall = process.argv.includes("--uninstall");
const cleanup = process.argv.includes("--cleanup");
const projectRoot = path.resolve(import.meta.dirname, "..");
const hookScript = path.join(projectRoot, "dist", "hook.js");
const hookCommand = `node "${hookScript}"`;

function settingsPath() {
  return path.join(os.homedir(), ".claude", "settings.json");
}

function backupPath(p) {
  return p + ".bm-backup";
}

function loadSettings(p) {
  if (!fs.existsSync(p)) return {};
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch (error) {
    throw new Error(`[brain-muscle] settings.json JSON 파싱 실패: ${p}\n` +
      `기존 설정은 수정하지 않았습니다. 백업 확인: ${backupPath(p)}\n` +
      `원인: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function saveSettings(p, data) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + ".tmp." + Math.random().toString(36).slice(2);
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, p);
}

function install(settings) {
  settings = removeHooks(settings, (command) => isBrainMuscleHook(command));
  if (!settings.hooks) settings.hooks = {};
  for (const event of ["SessionStart", "PreToolUse", "UserPromptSubmit", "Stop"]) {
    if (!settings.hooks[event]) settings.hooks[event] = [];
    // 중복 등록 방지
    const existing = settings.hooks[event].find(
      (h) => h.hooks && h.hooks.some((hook) => hook.command === hookCommand)
    );
    if (existing) {
      console.log(`[brain-muscle] ${event} 훅 이미 등록됨 — 건너뜀`);
      continue;
    }
    settings.hooks[event].push({
      matcher: "",       // 모든 도구/입력에 적용
      hooks: [{ type: "command", command: hookCommand, timeout: 3 }],
    });
    console.log(`[brain-muscle] ${event} 훅 등록됨`);
  }
  return settings;
}

function validateHookArrays(settings) {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    throw new Error("[brain-muscle] settings.json 최상위 값이 객체가 아닙니다. 기존 설정은 수정하지 않았습니다.");
  }
  if (settings.hooks === undefined) return;
  if (!settings.hooks || typeof settings.hooks !== "object" || Array.isArray(settings.hooks)) {
    throw new Error("[brain-muscle] settings.hooks가 객체가 아닙니다. 기존 설정은 수정하지 않았습니다.");
  }
  for (const event of Object.keys(settings.hooks)) {
    if (!Array.isArray(settings.hooks[event])) {
      throw new Error(`[brain-muscle] settings.hooks.${event}가 배열이 아닙니다. 기존 설정은 수정하지 않았습니다.`);
    }
  }
}

function uninstallHooks(settings) {
  return removeHooks(settings, (command) => isBrainMuscleHook(command));
}

function isBrainMuscleHook(command) {
  return command === hookCommand || command.includes("brain-muscle") && /dist[\\/]hook\.js/.test(command);
}

function removeHooks(settings, shouldRemove) {
  if (!settings.hooks) return settings;
  for (const event of Object.keys(settings.hooks)) {
    settings.hooks[event] = settings.hooks[event].flatMap((group) => {
      if (!Array.isArray(group.hooks)) return [group];
      const hooks = group.hooks.filter((hook) => typeof hook.command !== "string" || !shouldRemove(hook.command));
      return hooks.length > 0 ? [{ ...group, hooks }] : [];
    });
    if (settings.hooks[event].length === 0) delete settings.hooks[event];
  }
  if (Object.keys(settings.hooks).length === 0) delete settings.hooks;
  console.log("[brain-muscle] 훅 제거 완료");
  return settings;
}

function cleanupHooks(settings) {
  return removeHooks(settings, (command) =>
    command.includes("brain-muscle") && /dist[\\/]hook\.js/.test(command)
    || command.toLowerCase().includes("caveman-blocks")
  );
}

const p = settingsPath();
// 기존 설정 백업
if (fs.existsSync(p)) {
  const backup = backupPath(p);
  if (!fs.existsSync(backup)) fs.copyFileSync(p, backup);
}

try {
  let settings = loadSettings(p);
  validateHookArrays(settings);
  settings = uninstall ? uninstallHooks(settings) : cleanup ? cleanupHooks(settings) : install(settings);
  if (cleanup) settings = install(settings);
  saveSettings(p, settings);
  console.log(`[brain-muscle] settings.json 갱신: ${p}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  console.error(`[brain-muscle] 백업 경로: ${backupPath(p)}`);
  process.exitCode = 1;
}
