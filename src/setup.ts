#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const uninstall = process.argv.includes("--uninstall");
const cleanup = process.argv.includes("--cleanup");
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const hookScript = path.join(projectRoot, "dist", "hook.js");
const hookCommand = `node "${hookScript}"`;

function settingsPath() {
  return path.join(os.homedir(), ".claude", "settings.json");
}

function backupPath(p: string) {
  return p + ".bm-backup";
}

function loadSettings(p: string): Record<string, unknown> {
  if (!fs.existsSync(p)) return {};
  try {
    return JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
  } catch (error) {
    throw new Error(
      `[brain-muscle] settings.json JSON 파싱 실패: ${p}\n` +
      `기존 설정은 수정하지 않았습니다. 백업 확인: ${backupPath(p)}\n` +
      `원인: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

function saveSettings(p: string, data: unknown) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + ".tmp." + Math.random().toString(36).slice(2);
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  try {
    fs.renameSync(tmp, p);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EPERM") {
      fs.writeFileSync(p, fs.readFileSync(tmp, "utf8"), "utf8");
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    } else { throw e; }
  }
}

type HookEntry = { hooks?: Array<{ command?: string; type?: string; timeout?: number }>; matcher?: string };
type Settings = { hooks?: Record<string, HookEntry[]> };

function validateHookArrays(settings: unknown) {
  if (!settings || typeof settings !== "object" || Array.isArray(settings))
    throw new Error("[brain-muscle] settings.json 최상위 값이 객체가 아닙니다.");
  const s = settings as Settings;
  if (s.hooks === undefined) return;
  if (!s.hooks || typeof s.hooks !== "object" || Array.isArray(s.hooks))
    throw new Error("[brain-muscle] settings.hooks가 객체가 아닙니다.");
  for (const event of Object.keys(s.hooks)) {
    if (!Array.isArray(s.hooks[event]))
      throw new Error(`[brain-muscle] settings.hooks.${event}가 배열이 아닙니다.`);
  }
}

function install(settings: Settings): Settings {
  settings = removeHooks(settings, (command) => isBrainMuscleHook(command));
  if (!settings.hooks) settings.hooks = {};
  for (const event of ["SessionStart", "PreToolUse", "UserPromptSubmit", "Stop"]) {
    if (!settings.hooks[event]) settings.hooks[event] = [];
    const existing = settings.hooks[event].find(
      (h) => h.hooks && h.hooks.some((hook) => hook.command === hookCommand)
    );
    if (existing) { console.log(`[brain-muscle] ${event} 훅 이미 등록됨 — 건너뜀`); continue; }
    settings.hooks[event].push({ matcher: "", hooks: [{ type: "command", command: hookCommand, timeout: 3 }] });
    console.log(`[brain-muscle] ${event} 훅 등록됨`);
  }
  return settings;
}

function isBrainMuscleHook(command?: string) {
  return Boolean(command && (command === hookCommand || /brain-muscle[\\/]dist[\\/]hook\.js/i.test(command)));
}

function removeHooks(settings: Settings, shouldRemove: (command?: string) => boolean): Settings {
  if (!settings.hooks) return settings;
  for (const event of Object.keys(settings.hooks)) {
    settings.hooks[event] = settings.hooks[event].flatMap((group) => {
      if (!Array.isArray(group.hooks)) return [group];
      const hooks = group.hooks.filter((hook) => !shouldRemove(hook.command));
      return hooks.length > 0 ? [{ ...group, hooks }] : [];
    });
    if (settings.hooks[event].length === 0) delete settings.hooks[event];
  }
  if (Object.keys(settings.hooks).length === 0) delete settings.hooks;
  return settings;
}

function uninstallHooks(settings: Settings): Settings {
  settings = removeHooks(settings, (command) => isBrainMuscleHook(command));
  console.log("[brain-muscle] 훅 제거 완료");
  return settings;
}

function cleanupHooks(settings: Settings): Settings {
  settings = removeHooks(settings, (command) =>
    isBrainMuscleHook(command) || /caveman-blocks/i.test(command ?? "")
  );
  console.log("[brain-muscle] Brain Muscle 및 caveman 훅 정리 완료");
  return install(settings);
}

const p = settingsPath();
if (fs.existsSync(p)) {
  const backup = backupPath(p);
  if (!fs.existsSync(backup)) fs.copyFileSync(p, backup);
}

try {
  let settings = loadSettings(p) as Settings;
  validateHookArrays(settings);
  settings = uninstall ? uninstallHooks(settings) : cleanup ? cleanupHooks(settings) : install(settings);
  saveSettings(p, settings);
  console.log(`[brain-muscle] settings.json 갱신: ${p}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
