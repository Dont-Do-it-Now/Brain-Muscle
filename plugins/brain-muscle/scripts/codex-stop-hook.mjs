#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function input() {
  try { return JSON.parse(fs.readFileSync(0, "utf8") || "{}"); } catch { return {}; }
}

function redact(value) {
  return String(value).slice(0, 600)
    .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{12,}|xox[baprs]-[A-Za-z0-9-]{12,}|AKIA[0-9A-Z]{12,})\b/g, "[REDACTED_TOKEN]")
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~-]+/gi, "$1[REDACTED]")
    .replace(/(password|passwd|secret|api[_ -]?key)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]");
}

function contentText(value) {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return null;
  const text = value.map((part) => {
    if (typeof part === "string") return part;
    if (part && typeof part.text === "string") return part.text;
    if (part && typeof part.content === "string") return part.content;
    return "";
  }).filter(Boolean).join(" ").trim();
  return text || null;
}

function latestUsage(sessionId, cwd) {
  const root = path.join(os.homedir(), ".codex", "sessions");
  if (!fs.existsSync(root)) return null;
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.name.endsWith(".jsonl")) files.push(file);
    }
  };
  walk(root);
  let best = null;
  for (const file of files) {
    try {
      let meta = null;
      let token = null;
      const excerpt = [];
      for (const line of fs.readFileSync(file, "utf8").split("\n")) {
        if (!line) continue;
        const row = JSON.parse(line);
        if (row.type === "session_meta") meta = row.payload;
        if (row.type === "event_msg" && row.payload?.type === "token_count") token = row.payload.info;
        const message = row.payload?.message;
        const role = message?.role ?? row.payload?.role;
        const content = contentText(message?.content ?? row.payload?.content);
        if ((role === "user" || role === "assistant") && content) excerpt.push(`${role}: ${redact(content)}`);
      }
      if (!meta || !token || meta.session_id !== sessionId || path.resolve(meta.cwd ?? "") !== path.resolve(cwd ?? process.cwd())) continue;
      const mtime = fs.statSync(file).mtimeMs;
      if (!best || mtime > best.mtime) best = { file, mtime, token, excerpt: excerpt.slice(-6) };
    } catch { /* incomplete session file */ }
  }
  if (!best) return null;
  const used = Number(best.token.last_token_usage?.input_tokens);
  const window = Number(best.token.model_context_window);
  if (!Number.isFinite(used) || !Number.isFinite(window) || window <= 0) return null;
  return { ...best, used, window, percentage: Math.round(used / window * 1000) / 10 };
}

function main() {
  const data = input();
  const usage = latestUsage(data.session_id, data.cwd || process.cwd());
  if (!usage) return;
  const threshold = Number(process.env.BM_CONTEXT_THRESHOLD ?? "80");
  if (!Number.isFinite(threshold) || usage.percentage < threshold) return;
  const dir = path.join(data.cwd || process.cwd(), ".brain-muscle");
  fs.mkdirSync(dir, { recursive: true });
  const id = String(data.session_id).replace(/[^a-zA-Z0-9._-]/g, "_");
  const file = path.join(dir, `handoff-${id}.md`);
  const blockStart = "<!-- brain-muscle:observation:start -->";
  const blockEnd = "<!-- brain-muscle:observation:end -->";
  const block = `${blockStart}\n## 최신 관측\n- provider: codex\n- session: ${data.session_id}\n- context: ${usage.percentage}% (${usage.used}/${usage.window})\n- observed: ${new Date(usage.mtime).toISOString()}\n${blockEnd}`;
  const goal = usage.excerpt.find((line) => line.startsWith("user: "))?.slice(6) ?? "자동 추출되지 않음";
  const progress = [...usage.excerpt].reverse().find((line) => line.startsWith("assistant: "))?.slice(10) ?? "자동 추출되지 않음";
  const contextStart = "<!-- brain-muscle:context:start -->";
  const contextEnd = "<!-- brain-muscle:context:end -->";
  const contextBlock = `${contextStart}\n## 자동 추출 문맥(후보)\n- 목표 후보: ${goal}\n- 최근 진행 후보: ${progress}\n- 다음 작업: 원래 사용자 요구와 현재 변경을 대조해 미완료 작업을 확정\n${contextEnd}`;
  if (fs.existsSync(file)) {
    const existing = fs.readFileSync(file, "utf8");
    if (!existing.includes("<!-- brain-muscle:auto-handoff -->")) return;
    let updated = existing.includes(blockStart) && existing.includes(blockEnd)
      ? existing.slice(0, existing.indexOf(blockStart)) + block + existing.slice(existing.indexOf(blockEnd) + blockEnd.length)
      : `${existing.trimEnd()}\n\n${block}\n`;
    updated = updated.includes(contextStart) && updated.includes(contextEnd)
      ? updated.slice(0, updated.indexOf(contextStart)) + contextBlock + updated.slice(updated.indexOf(contextEnd) + contextEnd.length)
      : `${updated.trimEnd()}\n\n${contextBlock}\n`;
    fs.writeFileSync(file, updated, "utf8");
    process.stderr.write(`[brain-muscle] ctx ${usage.percentage}% — handoff 관측을 갱신했습니다: ${file}\n`);
    return;
  }
  fs.writeFileSync(file, ["# Brain Muscle 자동 인계", "<!-- brain-muscle:auto-handoff -->", contextBlock, "", block, "", "> Codex Stop hook이 만든 참고용 초안입니다. 목표와 다음 작업을 보완하세요.", ""].join("\n"), "utf8");
  process.stderr.write(`[brain-muscle] ctx ${usage.percentage}% — handoff 초안을 만들었습니다: ${file}\n`);
}

main();
