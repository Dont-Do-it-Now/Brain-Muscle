#!/usr/bin/env node
// Claude Code hook 연동 (STATUS_PROTOCOL.md, P6)
// PreToolUse/PostToolUse hook으로 실행 — stdout에 상태 context 출력
// Claude Code가 이를 `additional context`로 삽입함 (입력 교체 불가 — P0 판정)
import { listStates } from "./state.js";
import type { BmState } from "./state.js";
import { getPolicy } from "./policy.js";

function formatStateContext(state: BmState): string {
  const policy = getPolicy(state.mode);
  const lines = [
    `[brain-muscle] mode=${state.mode}(${policy.label}) status=${state.status}`,
    `  resume=${state.resume.enabled ? "ON" : "OFF"}[${state.resume.scope}]`,
  ];
  if (state.resume.enabled && state.resume.retry_at) {
    lines.push(`  retry_at=${state.resume.retry_at}`);
  }
  if (state.model.actual) {
    lines.push(`  model.actual=${state.model.actual}`);
  }
  if (state.context.original_tokens != null && state.context.submitted_tokens != null) {
    const ratio = ((state.context.original_tokens - state.context.submitted_tokens) / state.context.original_tokens * 100).toFixed(1);
    lines.push(`  ctx=${state.context.submitted_tokens}/${state.context.original_tokens}tok(${ratio}% saved,${state.context.measurement})`);
  }
  return lines.join("\n");
}

function main(): void {
  const states = listStates();
  if (states.length === 0) return; // 활성 세션 없음 — context 없음

  const context = states.map(formatStateContext).join("\n---\n");
  process.stdout.write(context + "\n");
}

main();
