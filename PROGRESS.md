# Brain & Muscle 진행 상태

## 현재 구현

- `bm` npm 진입점과 Apache-2.0/NOTICE 고지 추가
- 전역·프로젝트 설정 병합 및 원자적 JSON 저장
- `.bm/` 프로젝트 데이터 경계와 `.bm/recovery/` 원문 저장
- stdin 축약 및 SHA-256 무결성 복구
- Codex/Claude 설치·인증 흔적·실행 가능 상태 분리 진단
- `bm config`, `bm resume`, `bm doctor`, `bm compress`, `bm recover`, `bm run`, `bm tui`
- TUI와 Skill/CLI가 동일한 JSON 설정 스키마 사용
- Codex/Claude session hook 골격: 세션 상태만 기록하고 prompt 원문은 제거
- 전역→프로젝트→공급자→세션→작업 설정 scope 및 우선순위
- `bm setup` 미리보기와 명시적 `--apply` create-only Skill 설치
- 원본 일치 파일에 한정한 명시적 Skill 제거
- `bm run` 작업별 시도 횟수·실행 시간·동시 실행 guardrail
- 세션 이벤트 provenance가 있을 때만 model/Effort를 표시하는 routing 결과
- Codex/Claude plugin hook manifest와 create-only Skill setup
- Claude `PostToolUse` recoverable output replacement 경계와 Codex record-only 경계
- `bm run claude`의 명시적 self-plugin 연결(`--plugin-dir` 사용자 지정 시 보존)
- handoff 계약의 파일·제약·완료 기준 및 교차 provider consent 정책
- `bm handoff check`와 `bm resume status`의 보수적 실행 가능성 표시
- Ubuntu/macOS/Windows package CI matrix 추가(원격 실행 전)
- Context Pipeline SQLite/FTS5 저장소, 세션 체크포인트, Source Handle, Storage Governor CLI 추가
- P0 실제 CLI probe: Codex 0.175.0, Claude Code 2.1.341, AGY 미설치. help 기반 capability 기록
- P1 공통 provider adapter와 Windows PowerShell shim 대응, argv 기반 실행 경로 추가
- P2 orchestrator 역할 설정/schema, P3 상태 머신·계획 검증·lease 추가
- P4 기존 context.sqlite에 runs/run_events/usage_events/quota_snapshots/retry_jobs 확장
- P5 quota exhausted에서만 fallback, reset 미확인 시 NEEDS_USER 정책 추가
- P6 내부 runId hook 재귀 차단 및 `bm orchestrate create|status|transition|retry|execute` 추가
- provider stream usage 구조화, review `maxRounds` 재작업, quota exhausted의 `WAITING_QUOTA` 전이 및 Codex resume argv 수정
- P0 비밀 제거 재현 로그 `docs/p0-cli-probe-2026-12-10.md` 추가 및 capability matrix/스파이크 문서 링크 정리
- quota retry job의 due/backoff 검증과 명시적 `bm orchestrate retry <id>` 재개 경로 추가
- P7 프로세스 재시작 복구: 만료된 orchestration lease를 자동 재실행하지 않고 `NEEDS_USER`로 보수적 전환
- P7 cancellation/timeout 및 provider 오류 분류·stream envelope 회귀 테스트 추가
- 실제 Codex/Claude 인증·모델 smoke, Claude usage/rate-limit reset envelope 보존, Codex/Claude session resume 확인
- Windows 경로 공백을 포함한 Claude/Codex hook command 인용 수정 및 local Codex plugin 재설치 후 host dispatch 확인
- Claude adapter의 `--verbose`/`--` prompt 경계 및 provider 주입 수정, `bm context measure`의 압축·추정 토큰 측정 추가
- `resume.enabled`와 provider reset timestamp가 함께 있을 때 살아 있는 orchestrator가 grace 후 동일 run을 자동 재개하는 경로 추가
- `agy-fast` 기반 공통 가속 설계와 provider adapter plan 추가
- 공통 acceleration contract 및 workspace 경계 Core 추가: batch search, outline, slices, staged edits, argv 기반 checks
- Codex/Claude/AGY stdio MCP manifest와 SessionStart snapshot 경계 추가
- Codex/Claude MCP 설정을 plugin root `.mcp.json`으로 정리하고 AGY root plugin 경로로 교정
- 정적 review에서 발견된 MCP cwd 탈출, JSON secret redaction, UTF-8 상한, best-effort 편집, metrics 미기록 문제를 수정
- 후속 정적 점검에서 BOM 보존과 acceleration nested request validation을 보완
- read-only git 질의가 빈 workspace에서도 동작하도록 batch search 경계를 보완
- Codex/Claude plugin root 변수 차이와 Claude root MCP 자동 발견 중복을 host별 설정으로 분리
- 가속 capability·추천 routing·SQLite metrics·`bm acceleration status` 추가
- Context-mode-style bounded `ctx_execute` routing, layered tool-output compression, recovery/search indexing, provider-visible compression metrics, and Claude PreToolUse wrapper boundary added

## 아직 미검증 또는 미지원

- CI 원격 실행 전의 macOS/Linux package 통합
- 실제 Claude/Codex SessionStart/SessionEnd/PreToolUse host dispatch 및 Claude 반복 도구 출력의 PostToolUse replacement 수용 확인
- 양방향 handoff, 실제 provider quota exhausted 응답의 자동 재개 실사용 검증
- Caveman Go proxy/engine 바이너리와 서명된 배포 번들
- TUI의 한글 폭·기본 저장/종료는 PTY에서 확인했으나 실제 resize 이벤트 QA는 미완료
- 실제 model 지정과 Claude low effort/Codex effort 인자 실행은 확인했으나 모델별 허용 범위와 Low 금지 정책은 미검증
- 실제 provider 유료 호출 기반 Planner/Executor/Reviewer smoke 및 실제 quota exhausted/reset 수치
- better-sqlite3 Windows 로드, WAL, FTS5, `bm context doctor/stats`는 확인했으나 실제 장기 GC/WAL 회수 시나리오는 추가 검증 필요
- 새 acceleration Core/MCP의 문법·단위·host acceptance는 아직 검증 명령을 실행하지 않아 미검증
- Context routing/compression host acceptance for Codex, Claude, and AGY remains unverified until the final provider update and runtime smoke sequence

## 최종 로컬 검증

- `npm run build`: 2026-12-10 통과
- `npm test`: 2026-12-10 29/29 통과(실제 Codex/Claude help smoke, provider usage/rate-limit parser, quota auto-resume, cancellation/timeout, provider stream, context measure, 한글 TUI 폭·resize 폭 경계 포함)
- `node src/cli.mjs status`: Codex/Claude 설치·인증 흔적, 연결/runnable unknown, AGY unsupported 확인
- 로컬 `npm pack` tarball의 `npm exec --package ... -- bm --help`: 통과
- 설치된 Codex 0.175.0/Claude Code 2.1.341 감지 및 `bm doctor/status/route`: 통과; 연결·실행 가능은 확인 필요로 표시
- `claude plugin validate .`: manifest 통과(아이콘·author 경고만 존재)
- 실제 Codex persisted session 생성→resume 및 Claude session resume 통과; Codex hook state에 실제 PreToolUse/model metadata 기록
- 실제 Claude stream에서 usage와 `rate_limit_event` reset 시각 관측; quota exhausted 자동 resume은 provider 소진 이벤트 미발생으로 미검증
- Codex manifest의 path traversal 경로 제거 및 `.codex-plugin` skill discovery 경로 정리
- `npm pack` tarball의 `npm exec` 실행 재확인
- packed CLI의 `bm handoff check` 및 `bm resume status`: 통과
- 공개 npm의 `@latest` 설치는 패키지를 publish하지 않았으므로 검증하지 않음

## 최종 지원 구분

실제 구현: `bm` 진입점, `.bm` 설정·상태·복구 저장소, scope 병합, context 축약/복구, Claude PostToolUse 응답 생성, Codex record-only hook, provider 진단/adapter, setup/제거, routing provenance, run guardrail, orchestrator 상태·SQLite 기록, mock 교차 실행, quota 정책, 재시작 복구·취소·timeout 경계.

가속 계층 구현: 공통 MCP tool contract, bounded workspace search/read, staged edit/check core, SessionStart snapshot, Codex/Claude/AGY manifest/config, capability·routing·metrics 연결. Host가 실제 도구를 노출·선택·수용했다는 proof는 아직 없다.

미지원 또는 host 검증 전: 사용자 prompt 교체, Codex tool-output 교체, 양방향 provider handoff 실행, 실제 provider quota exhausted 응답, Dashboard 계약, 완전한 TUI 키보드·리사이즈 QA.
