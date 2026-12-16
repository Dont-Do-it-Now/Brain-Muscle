# P0 — 실제 CLI 기능 검증 (구현 전 필수)
2026-12-10 Windows 로컬 설치: Codex CLI 0.175.0, Claude Code 2.1.341. 공식 문서: [Codex hooks](https://learn.chatgpt.com/docs/hooks), [Codex plugin hooks](https://developers.openai.com/plugins/build/plugins), [Claude hooks](https://code.claude.com/docs/en/hooks), [Claude plugin manifest](https://code.claude.com/docs/en/plugins/manifest-reference). Codex는 현재 PascalCase lifecycle hook과 `PostToolUse` feedback을 지원하지만 tool result replacement는 지원하지 않는다. Claude는 `PostToolUse.updatedToolOutput`으로 결과 교체가 가능하나 built-in tool의 구조화된 출력 shape를 보존해야 한다. 각 CLI에서 스킬 자동 발견, hook 이벤트와 입력/출력 교체 여부, 네이티브 subagent 모델/effort 지정, 실제 모델 메타데이터, 로컬 명령 처리, quota/reset 정보, 살아 있는 세션 재개 인터페이스를 최소 재현 테스트한다. OpenAI/Anthropic 공식 문서 우선. 모델 ID나 환경변수를 추측하지 않는다.
지원 등급: native / session-wrapper / unsupported. Hook이 원문에 내용을 추가할 뿐이면 최초 입력 압축으로 표시하지 않는다. 네이티브 경로가 불가능할 때만 사용자 동의하에 세션 종속 wrapper 검토. PTY/ConPTY는 입력 버퍼, TUI, 권한 승인, Ctrl+C, resize, Unicode, 종료 처리 테스트를 통과해야 한다. 화면 텍스트만으로 안전한 재개 판단이 불가능하면 자동 재개 미지원 처리. 별도 앱/데몬/서버/종료 세션 복원 금지. 산출물 capability-matrix.md와 재현 로그(비밀 제거). P0 실패 기능은 비활성화하고 이유를 보고한다.

현재 로컬 재현 기록: [`p0-cli-probe-2026-12-10.md`](p0-cli-probe-2026-12-10.md). 실제 모델 호출과 PTY/host 수용 테스트는 별도 승인·검증 전까지 미지원/unknown으로 유지한다.

## 작업 가속 capability 추가 경계

공통 stdio MCP 계약, bounded `ctx_execute` routing/compression, SQLite compression metrics, and provider-specific wrapper boundaries are implemented. MCP discovery, tool listing, model tool selection, SessionStart snapshot acceptance, and host replacement acceptance still require runtime evidence. Therefore provider status must remain `adapter` or `unknown` until those checks pass; no provider is promoted to `native` from source inspection alone.
