#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { conciseContext, projectRoot } from "../src/config.mjs";
import { createSessionSnapshot } from "../src/acceleration-snapshot.mjs";

// agy는 hook을 plugin 폴더에서 실행하고 작업 폴더는 stdin의 cwd로 준다.
let payload = {};
try { payload = JSON.parse(readFileSync(0, "utf8")); } catch {}
if (process.env.BM_INTERNAL_RUN_ID) process.exit(0);
const cwd = process.env.BM_PROJECT_DIR || payload.cwd || process.cwd();
// agy(1.6.4)는 한 턴에서 Stop hook의 continue를 10번(executionNum 0~9)까지만 따른다.
// 백그라운드 명령이 끝나면 agy가 새 턴을 열고 횟수를 초기화하므로, 한도 직전에 bm goal wait로 넘긴다. 9는 8을 놓쳤을 때의 재시도다.
const HANDOFF_AT = 8;
const HANDOFF = "[BM Continuous Goal] 턴 한도에 가까워 새 턴으로 넘긴다. 지금은 다음 사이클을 시작하지 말고 셸 명령 `bm goal wait`를 백그라운드로 실행한 뒤(WaitMsBeforeAsync 500) 기다리지 말고 바로 턴을 끝내라. 명령이 끝났다는 알림이 오면 출력된 지시를 따르라.";
if (process.argv[2] === "stop") {
  let output = {};
  // 정상적으로 턴이 끝났을 때만 이어간다. 취소·오류·한도 종료와 백그라운드 작업 대기 중에는 그대로 둔다.
  if (payload.terminationReason === "NO_TOOL_CALL" && payload.fullyIdle !== false) {
    try {
      const { evaluateStopHook } = await import("../src/continuous-goal.mjs");
      const block = evaluateStopHook(projectRoot(cwd), { session_id: payload.conversationId });
      if (block) output = { decision: "continue", reason: Number(payload.executionNum) >= HANDOFF_AT ? HANDOFF : block.reason };
    } catch {}
  }
  process.stdout.write(JSON.stringify(output));
  process.exit(0);
}
const snapshot = createSessionSnapshot({ cwd });
const additionalContext = [snapshot.text, conciseContext(projectRoot(cwd))].filter(Boolean).join("\n\n");
if (additionalContext) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } }));
