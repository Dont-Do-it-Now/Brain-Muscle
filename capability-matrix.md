# Brain & Muscle capability matrix

기준일: 2026-12-10. 현재 Windows 설치 확인: Codex CLI 0.175.0, Claude Code 2.1.341, AGY 미설치. 실행 증거가 없는 항목은 구현 코드가 있어도 지원 완료로 표시하지 않는다. 참고: [Codex hooks](https://learn.chatgpt.com/docs/hooks), [Codex plugin hooks](https://developers.openai.com/plugins/build/plugins), [Claude hooks](https://code.claude.com/docs/en/hooks), [Claude plugin manifest](https://code.claude.com/docs/en/plugins/manifest-reference).

| 기능 | Codex | Claude Code | 등급/근거 |
|---|---|---|---|
| 설치 감지 | `where` 기반 | `where` 기반 | session-wrapper: 로컬 CLI 탐색 |
| 인증 상태 | `.codex/auth.json` 흔적 | Claude 설정/credentials 흔적 | session-wrapper: 인증 성공이 아닌 흔적 |
| 현재 연결·실행 가능 | unknown | unknown | 실제 세션을 임의 선택하지 않음 |
| 세션 hook 발견 | `SessionStart`/`SessionEnd`/`UserPromptSubmit`/`Stop` 및 tool hook schema | `claude plugin validate`에서 5개 hook 인식 | Codex 공식 schema, Claude manifest validation |
| 세션 상태 기록 | hook 스크립트 제공 | hook 스크립트 제공 | session-wrapper: 프로젝트 승인·신뢰 필요 |
| 사용자 prompt 교체 | 미지원 | 미지원 | unsupported: additionalContext가 원문 교체 증거가 아님 |
| tool output 전처리 | `ctx_execute` wrapper/MCP route; hook record-only | PreToolUse wrapper + `PostToolUse.updatedToolOutput` | provider host 수용은 별도 검증 필요 |
| 로컬 context 축약 | `bm compress` stdin 경계 | 동일 | native local: provider와 독립 |
| 원문 복구 | SHA-256 `.bm/recovery` | 동일 | native local |
| 모델/Effort 실제 적용 | 모델 선택 flag와 `model_reasoning_effort` 키 확인, 허용 값·실제 적용 unknown | 모델/`--effort` flag 확인, 허용 값·실제 적용 unknown | session-wrapper: 현재 세션 provenance 미확인 |
| 양방향 handoff 실행 | 미지원 | 미지원 | unsupported: 계약 파일 생성만 제공 |
| quota 기반 자동 resume | 미지원 | 미지원 | unsupported: reset 이벤트·재개 API 미확인 |
| Planner/Executor 교차 실행 | adapter/실행 경로 구현, Codex Brain/Claude Muscle mock 검증 | adapter/실행 경로 구현, Claude Brain/Codex Muscle mock 검증 | session-wrapper: 실제 provider 호출 미검증 |
| AGY | 미설치 | 미설치 | unsupported/unavailable: CLI 미발견 |
| Dashboard 연동 | 없음 | 없음 | unsupported by design: 읽기 전용 계약도 후속 |

P0 재현 기록은 [`docs/p0-cli-probe-2026-12-10.md`](docs/p0-cli-probe-2026-12-10.md)에 저장되어 있으며, hook 발견과 hook이 원문을 교체한다는 주장은 분리한다.

## 공통 작업 가속 capability

`ctx_execute`, `ctx_index`, `ctx_search`, `ctx_stats` now provide the bounded routing/compression path; `batch_search`, `quick_outline`, `read_slices`, `apply_edits`, and `run_checks` remain available. Actual MCP discovery, model tool selection, and host result acceptance still require provider-specific evidence. AGY execution remains `unsupported` when its CLI is absent.

| 가속 경계 | Codex | Claude Code | AGY |
|---|---|---|---|
| MCP 설정 | root `.codex.mcp.json`, `${PLUGIN_ROOT}` | root `.claude.mcp.json`, `${CLAUDE_PLUGIN_ROOT}` | root `mcp_config.json`, `${PLUGIN_ROOT}` |
| SessionStart snapshot | explicit opt-in only | explicit opt-in only | explicit opt-in only |
| Context route | wrapper/MCP implementation | PreToolUse wrapper + PostToolUse fallback | MCP implementation, host selection unknown |
| Current source state | adapter + route implementation | adapter + route implementation | plugin + route implementation |
| 실제 host 수용 | 미검증 | 미검증 | 미검증 |
