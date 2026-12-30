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

## 2026-12-22 도구 응답 경량화

- `batch_search`/`quick_outline`/`read_slices`의 `results`+`text` 중복 제거, `maxChars` 실제 적용, 검색은 매칭 줄만 반환, 호출당 파일 1회 읽기
- `ctx_execute`/routed-command가 `signal: null`로 항상 실패하던 오류 수정, 출력 중복 제거, 복구 저장 전에 원문이 잘리던 문제 수정
- `run_checks.failures`는 실패 항목의 index만 반환, Reviewer prompt에 goal/acceptance/forbidden 포함
- 이 저장소 기준 MCP 응답 bytes(전→후): batch_search 218,799→8,972 (63.7→9.5ms), quick_outline 17,271→8,342, read_slices 11,640→5,602. 세션 전체 토큰 절감 측정은 아님
- MCP 서버 idle(Windows, 31.8GB): CPU 0ms/30s, working set 48.1MB(0.148%, 빈 Node 43.8MB), private 19.1MB(0.06%)
- `npm test` 38/38, `npm run build` 통과. host 실사용, AGY orchestration 비교는 미검증
- 다음 작업: 실제 provider usage로 BM 사용/미사용 세션 토큰 비교

## 2026-12-22 Claude 입력 토큰 절감

- Claude `PreToolUse` 명령 래핑과 `scripts/routed-command.mjs` 제거(명령 전체를 실행 파일명으로 spawn, node 경로 미인용). Codex hook은 그대로
- `PostToolUse`: 4,000자 기준 축약, Grep `content` 처리, 잘린 중간의 error 줄 보존, 원문 파일 경로 안내, 300B 미만 절감은 교체하지 않음
- 실측(Claude Code 2.1.354, haiku, `--setting-sources project --strict-mcp-config`, 400줄 로그 1회 실행, 각 2회): 세션 입력 토큰 합계 61,533 → 53,793 (-7,740, -12.6%), 두 쪽 모두 정답. plugin의 도구 정의 비용 포함
- `npm test` 40/40. context-mode와의 직접 비교는 하지 않음

## 2026-12-22 Claude/Codex/AGY 설치

- MCP 서버가 client `roots`를 작업 폴더로 사용(AGY는 서버를 plugin 폴더에서 실행), store는 첫 tool 호출 때 생성. AGY SessionStart hook은 stdin `cwd` 사용
- Claude: `claude plugin install brain-muscle@brain-muscle`(local marketplace, user scope)
- Codex: `codex plugin add` + `codex mcp add brain-muscle-acceleration -- node <repo>/src/acceleration-mcp.mjs`(plugin의 `${PLUGIN_ROOT}` args 미치환 우회). 저장소를 옮기면 다시 등록
- AGY: `agy plugin install`. 실행 중인 세션이 있으면 폴더 잠금으로 재설치 실패
- 확인: 세 CLI에서 `batch_search`가 작업 폴더의 파일을 찾음(Codex `exec`는 시험에서만 해당 도구 승인). `npm test` 41/41
- 미확인: Codex hook 실행(`/hooks` 승인 필요 여부, `exec`의 SessionStart/Stop 실패 원인), Codex/AGY 출력 축약(지원 안 함)

## 2026-12-22 host 내부 오케스트레이션, Codex/AGY 출력 축약

- MCP `orchestrate` 추가: 호출한 CLI 하나 안에서 brain 계획 → muscle 구현 → brain 검토, 모델 명시(`orchestrator.hosts`). CLI `orchestrate create`는 brain/muscle 동일 CLI만 허용
- 수정: AGY adapter 추가, Claude `workspace-write`→`acceptEdits`, Codex는 `node codex.js` 직접 실행(PowerShell stdin 한글 깨짐), stderr/stream-json 해석, muscle/reviewer에 원래 목표 전달
- 실측: 세 CLI 세션에서 `orchestrate` 호출 → 모두 COMPLETED, 대상 파일 생성(작은 함수 1개). 토큰·품질 비교는 하지 않음
- AGY `PostToolUse`(`overwriteResult`) 축약 동작 확인. Codex `PostToolUse`(`decision: block`)는 단위 테스트만, `/hooks` 승인 전까지 실행 안 됨
- 축약 제외: Read/Agent/Task/파일 보기 도구와 `cat`류 명령
- Codex `config.toml`의 BM MCP에 `tool_timeout_sec = 1800` 추가. `npm test` 45/45

## 2026-12-22 `/bm` 단일 명령

- skill을 `user-skills/bm` 하나로 통합(`bm-config` 흡수), plugin의 `skills/`는 제거. `bm setup --apply`가 `~/.claude/skills/bm`, `~/.agents/skills/bm`에 설치
- `orchestrate` 결과에 단계별 `stages`(모델·시간), MCP progress 알림 추가. `.bm/`·`.omc/`는 구현/검토 대상에서 제외
- `/bm orchestrate`(Codex `$bm`) 세 CLI에서 COMPLETED. `npm test` 46/46
- 미확인: 대화형 화면의 progress 알림 표시. Codex plugin 캐시의 옛 `bm-config`는 hook 재승인을 피하려 그대로 둠

## 2026-12-22 직접 확인

- Claude Code 대화형(가상 터미널): `/bm` 메뉴 1개, 실행 중 `계획 중 (opus)`→`구현 중 (sonnet)`→`검토 중 (opus)` 표시, 단계 표와 COMPLETED 확인
- Codex: `config.toml`에 `[[skills.config]] enabled = false`로 옛 `bm-config`를 숨김. plugin 캐시 파일을 바꾸면 hook 신뢰가 깨지는 것을 확인(원복 후 정상)
- 미확인: Codex/AGY 대화형 화면의 진행 표시

## 2026-12-22 bm 명령 UX
- 인자 없는 `bm config`는 TTY에서 TUI를 연다. `/bm config`는 새 터미널 창으로 연다.
- `/bm stats` → `/bm status`(상태+절감량). test 미실행.
- 남음: 하위 명령 Tab 자동완성(분리 skill 여부 결정 필요).
- Claude는 `/bm:orchestrate|status|config`(~/.claude/commands/bm), Codex는 `bm` skill 유지. `bm config --host <cli>`는 `orchestrator.hosts.<cli>`를 편집. TUI 화면 확인·test 미실행.
- Codex·AGY는 `bm-orchestrate|status|config` skill(~/.agents/skills 공유). colon namespace 미지원. 각 CLI에서 호출 확인 필요.

## 2026-12-22 Claude 모델 카탈로그 갱신
- `src/tui.mjs`: Claude Code `/model` 목록 기준으로 Opus 5.6·Sonnet 5.6 추가, Sonnet 4.6 제거. 테스트 미실행.
- 다음: agy 카탈로그는 Antigravity 화면 확인 후 갱신.
- `review.maxRounds` TUI 설명을 실제 동작(검토 횟수, 2 = 재구현 1번)에 맞게 수정. 테스트 미실행.
- TUI의 `review.maxRounds`를 "재구현 횟수"(저장값 - 1)로 표시. 저장 형식은 그대로. 문법 확인만, 테스트 미실행.
- 설정 키를 `review.maxReworks`(재구현 횟수, 기본 1)로 변경. 기존 `maxRounds`는 읽을 때 변환. 문법 확인만, 테스트 미실행.
- RTK·context-mode·caveman 대응 기능 추가: 명령별 필터(git/test), 큰 파일 Read 차단(`context.maxReadKiB`, Claude 전용), 답변 압축 지시(`context.conciseAnswers`). `tests/hook.test.mjs` 5/5 통과, 전체 테스트 미실행.
- 다음: 설치된 plugin 캐시 갱신 후 실제 세션에서 확인.

## 2026-12-22 Claude 훅 대기 시간·토큰 절감 (일부 적용)
- 적용: PostToolUse matcher 축소, UserPromptSubmit·Stop `async`, 검색 결과 파일별 묶기(`filters.search`), `src/read-cache.mjs`(아직 호출하는 곳 없음), `outline()` export, `context.dedupeReads` 설정(아직 효과 없음).
- 미적용: `scripts/native-hook.mjs`, `scripts/claude-session-hook.mjs`가 민감 파일 권한에서 거부됨. 재읽기 차단·개요·Grep 도구 묶기·안내문 축소·recovery_reference 수정은 `docs/claude-hook-pending.patch`에 있음.
- 테스트: `npm test`, `npm run build`, patch 적용 모두 미실행(실행도 승인 필요).
- 리뷰 반영 재실행: `git apply`, `claude-session-hook.mjs` Edit, `npm test`·`npm run build`가 다시 권한에서 거부됨. 훅 스크립트는 변경 없음. 완료 기준 2·3·5·6 미충족, 4·7 일부.
- patch의 재읽기 차단 예외(계획 3단계의 의도): 2KiB 미만 파일, `limit` 50 미만, 제외 확장자, Claude 외 호스트, `session_id` 없음.
- 확인 필요: `async`인 `Stop`이 `SessionEnd`보다 늦게 끝나면 상태가 `ended`→`stopped`로 덮일 수 있음(미확인).
- 측정(계획 분석 시): 빈 node 시작 108~120ms, context.mjs import 119~124ms, context-store.mjs import 131~135ms. 변경 후 측정·provider 토큰 비교는 미검증.
- 다음: `git apply --recount --ignore-whitespace docs/claude-hook-pending.patch` → `npm test` → `npm run build` → plugin 캐시 갱신 후 새 세션에서 재읽기 차단·재시도·Edit·/compact·async 상태 기록 확인.

## 2026-12-22 hook patch 적용
- 사용자 승인 후 `docs/claude-hook-pending.patch` 적용(재읽기 차단, 심볼 개요, Grep 도구 결과 묶기, `recovery_reference` 수정)
- `npm test` 57/57, `npm run build` 통과
- 미확인: 설치된 plugin을 쓰는 실제 세션 동작, 속도·토큰 절감 측정. patch 적용 후 opus 재검토는 하지 않음

## 2026-12-24 Codex PostToolUse 실패 차단 수정 및 5s 타임아웃 완화
- 원인: `scripts/native-hook.mjs`가 Codex `PostToolUse`에 `{ decision: "block", reason: "[BM] 도구 실행은 끝났습니다..." }`를 반환하여 정상 도구 출력이 `Script failed` / `Script error`로 변환됨. 또한 `ContextStore`의 `busy_timeout = 5000`이 훅 `timeout: 5`와 동일하고 무거운 모듈(`better-sqlite3`, `context.mjs`, `read-cache.mjs`)을 정적 import하여 동시 호출 시 `hook timed out after 5s`가 발생할 수 있었음.
- 수정: `scripts/native-hook.mjs`에서 Codex `PostToolUse`는 출력 교체 및 `block` 응답 없이 그대로 통과(`exit 0`)하도록 변경하고 `tests/hook.test.mjs` 기대값을 갱신. `ContextStore`·`compressAndStore`·`checkRepeatRead`를 동적 import로 전환하고 `writeState` 경합을 방어하며, 훅에서 여는 `ContextStore`의 `busyTimeout`을 `1500`ms로 낮춤.
- 미실행/다음 작업: 테스트 명령(`npm test`)은 사용자 요청 시 실행. 실제 반영을 위해 Codex plugin 캐시(`~/.codex/plugins/cache/brain-muscle/brain-muscle/0.2.2/`) 동기화 및 필요 시 `/hooks` 재승인 필요.

## 2026-12-25 전수 점검: 성능·안정성·미완성 기능

측정값은 `benchmarks/RESULTS.md`, 회귀 테스트는 `tests/reliability`, `orchestrator-recovery`, `tui`에 있다.

- 연결 안 됨: `.claude-plugin/plugin.json`이 최적화된 `claude-hooks.json`을 가리키지 않던 것을 연결. 테스트가 manifest에서 출발하도록 변경
- hook: SQLite를 열지 않고 `.bm/spool`에 기록, 다음 명령·MCP·세션 종료 때 이관. session hook은 `src/session-hook.mjs`로 통합
- 편집·검색: `$&` 치환 손상, 같은 파일 여러 편집, 모호한 target, CRLF, 줄 단위 regex, `count`, glob `**`/`{}` 수정. 폭주하는 정규식은 10초에 멈추고 그때까지 찾은 결과를 돌려준다
- 실행: Windows `npm` ENOENT, 손자 프로세스 잔류, UTF-8 분할 깨짐, provider 실행 실패 시 crash 수정. `ctx_execute`는 git 읽기 명령만 허용
- MCP: 긴 호출 중 ping·취소 처리, 연결 종료 시 하위 프로세스 정리
- orchestrator: 죽은 실행자의 lease·작업이 막지 않음, stream의 reset 시각 사용, 멈춘 단계부터 재개, `resume.max_retries`·`retry.enabled`·`orchestrator.fallback` 실제 적용
- 저장소: 용량 초과 때 색인 전체를 지우던 정리를 오래된 것부터 필요한 만큼만으로 변경, DB 파일 실제 축소, JSON 비밀값 가림
- 설정·CLI·TUI: 깨진 설정 덮어쓰기 거부, 값 형식 검사, `config get <키>`, `orchestrate list`, `--version`, TUI polling 제거·저장 안 한 변경 확인·검색 0건 멈춤 수정
- 유사 제품 비교(`docs/12_COMPARISON.md`) 후 `bm gain`과 단어 중간 검색 추가

### 동작이 바뀐 점

- `retentionDays`(7일) 동안 쓰지 않은 `ACTIVE` 세션과 30일 지난 통계가 정리된다. 고정 세션은 남는다
- `.bm/recovery` 원문은 기본으로 지우지 않는다. `recoveryRetentionDays`를 정했을 때만 지운다
- `apply_edits`는 target이 여러 곳이면 거부한다(`replaceAll`로 허용)
- `bm orchestrate execute`는 `COMPLETED`가 아니면 종료 코드 1을 돌려준다

### 남은 한계

- 실제 host 세션에서의 새 hook 동작, 실제 quota 소진 응답, 유료 모델 호출, macOS/Linux, Node 18(실행은 Node 22에서만)은 미검증
- 설정 키 `input_rewrite`, `preserve_original`, `max_json_bytes`, `contextOptimization.userPrompt/toolOutput/memory`, `activeSessionProtection`, `pinExempt`는 코드에서 쓰지 않는다. 호환성 때문에 남겼다. `orchestrator.mode`는 선호 기록일 뿐 자동 전환하지 않는다
- Codex는 출력 교체를 지원하지 않아 `PostToolUse` hook이 매번 프로세스만 띄운다. 제거하면 Codex `/hooks` 재승인이 필요하다

### 다음 작업(승인 필요)

- Codex를 다시 시작해 0.2.3 hook이 신뢰 상태로 실행되는지 확인(필요하면 `/hooks` 재승인)
- Codex `PostToolUse` hook 제거, `recoveryRetentionDays` 기본값, 실제 모델 호출 검증

### 0.2.3 설치(2026-12-25)

- 버그 수정: `ls`나 `find`가 섞인 복합 명령에서 다른 명령의 출력까지 디렉터리 목록으로 보고 80줄에서 잘랐다. 모든 구간이 목록 명령일 때만 적용한다. `npm test` 90/90, build 통과
- Claude·Codex plugin을 0.2.3으로 갱신. 두 캐시의 src·scripts·plugins 등은 저장소와 일치. 이전 Codex 설치본과 설정은 `~/.brain-muscle-backup-0.2.2`에 백업
- 정정: 로컬 directory marketplace로 설치한 Claude plugin은 캐시가 아니라 저장소를 직접 읽는다(`claude plugin list`의 Read from). 저장소 수정은 설치 전에도 Claude에 바로 적용된다
- 저장소의 Claude hook과 설치된 Codex hook의 session_start/session_end/PostToolUse, 두 MCP의 ctx_index/ctx_search를 직접 실행해 확인. 모델 호출 없음
- 한계: Claude 캐시(0.2.2, 0.2.3)에는 better-sqlite3 native 파일이 없어 캐시에서 실행하면 `ctx_*`가 실패한다. 이 PC는 저장소를 읽어 영향이 없지만, GitHub marketplace로 설치하면 생길 수 있다(미검증)
- AGY 설치본은 GitHub master에서 받으므로 push 전에는 갱신되지 않는다

## 2026-12-26 성능·안정성·사용성 점검

- 압축 과정에서 정규화한 줄 배열 복사와 진단 줄 전체 탐색을 줄였다. 같은 환경에서 수정 전후 100회 교차 측정, P50 51.03→39.49ms. P99 68.24→68.13ms, 최대 69.83→72.82ms. 반환값 동등성 비교 1,000건 통과. [측정 결과](benchmarks/RESULTS.md)
- MCP 작업 폴더 갱신이 겹칠 때 최신 응답만 사용하며, 취소된 대기 호출은 저장소를 열거나 변경하지 않는다. 이전 작업 폴더의 저장소는 진행 중인 호출이 끝난 뒤 닫는다.
- 원문 복구 파일은 임시 파일에 작성한 뒤 원자적으로 게시한다. 동시 hook 24개에 서로 같은 원문이 포함된 경우도 검증했다. 프로세스 강제 종료로 남은 임시 파일의 회수는 후속 작업이다.
- `ctx_execute`는 압축 켜기/끄기, 필터, 최소 절감량과 원문 색인 설정을 반영한다. 복구 안내를 포함한 실제 출력 바이트로 절감량을 계산한다. `README.md`에 실행 권한 범위를 명시했다.
- 좁은 터미널에서 선택 항목과 조작 안내를 화면 높이에 맞춰 표시한다. 검색 결과가 없어도 변경을 저장할 수 있다.
- Windows Node 22에서 수정 전 빌드·테스트 90/90, 수정 후 빌드 통과. 수정 후 Windows Node 18·22에서 테스트 각각 91/91 통과. 임시 경로의 npm 패키지에서 `bm --version`, SQLite WAL·FTS5 초기화를 확인했다. npm 감사에서 알려진 취약점 0건. 전이 의존성 `prebuild-install@7.1.3`의 유지보수 종료 경고는 남아 있다.
- 로컬 CLI 버전은 Codex 0.180.0, Claude Code 2.1.358, AGY 1.6.4였다. Claude plugin manifest 검증 통과. 작성자·아이콘 경고와 네트워크 호스트 미선언 안내가 남았다. 실제 host 세션에서의 hook·도구 호출 검증은 별도다.
- MCP 반복 호출 5,000회 오류 0건. 이후 300초 유휴 CPU 0.0365%(1코어 기준), private memory 24.8MB.
- RTK는 셸 출력 처리와 절감량 집계가 중심이며, Context Mode는 로컬 검색·호스트 통합과 더 넓은 도구 범위를 제공한다. Brain & Muscle의 차별화 범위는 원문 복구와 모델 역할·쿼터 재개다. 이번에는 실제 압축 출력 크기를 기준으로 집계하도록 고쳤다. [RTK 기능 문서](https://github.com/rtk-ai/rtk/blob/develop/docs/usage/FEATURES.md) [Context Mode 동작 문서](https://github.com/mksglu/context-mode/blob/main/docs/how-it-works.md)
- 다음 검증은 실제 Claude/Codex/AGY 내 도구 선택·권한·hook 응답 및 모델 사용량, 쿼터 소진 후 재개, macOS/Linux 설치와 키 입력·리사이즈다. 설정 중 미연결 항목은 위 0.2.3 기록에 남아 있다. 전체 제품 전수 검증, 구형 장치 실측, GPU·VRAM·전력과 장시간 실호스트 검증은 미완료다.

### 실호스트·플랫폼 후속 검증

- Codex 0.180.0에서 현재 저장소의 MCP를 임시 프로젝트에 연결했다. 실제 모델이 `batch_search`를 호출해 `marker.txt`를 찾았다. CLI의 완료 이벤트와 MCP 성공 응답을 확인했다. 이 시험은 모델 사용량 절감 비교나 설치된 plugin의 hook 검증을 포함하지 않는다.
- Claude Code 2.1.358에서 `--plugin-dir`로 현재 플러그인을 불러왔다. SessionStart hook 응답 성공과 MCP 연결을 확인했다. 모델 요청은 `Failed to authenticate: OAuth session expired and could not be refreshed`로 중단됐다. [Claude Code CLI](https://code.claude.com/docs/en/cli-reference)
- AGY 1.6.4에서 전역 설치본 0.2.2와 현재 0.2.3 패키지 복사본이 각각 검증 파일을 반환했다. 0.2.3은 이름만 `bm-check`로 바꿔 임시 프로젝트의 `.agents/plugins`에 놓고 MCP 실행 파일이 저장소와 일치하는지 확인했다. 호스트의 도구 완료 이벤트에서 `mcp_bm-check_brain-muscle-acceleration_batch_search`와 `marker.txt` 응답을 확인했다. `agy usage --json` 조회에 성공했고 쿼터가 남아 있었다. `bm doctor`와 TUI의 AGY 인증·실행 상태는 확인 전까지 미확인으로 표시한다. [AGY 플러그인 문서](https://antigravity.google/docs/plugins/?tab=ide)
- Windows Node 22 빌드와 테스트 91/91 통과. Debian bookworm Linux 컨테이너의 Node 22에서 새 npm 패키지 설치, `bm --version`, SQLite WAL·FTS5 초기화 확인. 테스트 88개 통과, 실패 0개. Windows 전용 테스트 1개와 설치되지 않은 Claude·Codex CLI 테스트 2개는 건너뛰었다.
- Windows ConPTY에서 실제 130×40 → 64×12 → 130×40 크기 변경 이벤트, 한글 출력, 방향키·Enter·저장 키를 확인했다. 저장된 설정값도 읽어 비교했다.
- Windows GPU 카운터에서 MCP 유휴 5표본과 검색 158회 수행 중 5표본에 해당 프로세스의 GPU 엔진·VRAM 인스턴스가 없었다. NVIDIA 드라이버는 `power.draw`를 `N/A`로 보고했다. GPU·VRAM의 0 수치나 전력 절감률을 추정하지 않는다.
- Claude 재인증 후 `claude-sonnet-5-6`에서 재검증했다. SessionStart와 MCP 연결이 성공했고, PostToolUse가 훅에 들어온 Bash stdout 30,000바이트를 336바이트로 교체했다. Claude가 받은 도구 결과와 최종 답변에 오류 문구와 복구 안내가 나타났다. 모델이 MCP `batch_search`로 `marker.txt`를 찾았으며, `bm recover`의 출력이 저장된 원문 및 SHA-256과 일치했다. 이 바이트 감소는 모델 토큰 절감률과 별개다.
- 남은 항목은 macOS 실제 실행, 실제 provider 쿼터 소진 후 자동 재개, 전력 실측이다. 쿼터 재개는 모의 테스트 범위에서 확인했다.

## 2026-12-26 Codex `hook timed out after 5s` 완화

- 원인 후보: 설치된 Codex 플러그인 캐시(`0.2.4`)와 저장소의 `plugins/brain-muscle/hooks/hooks.json`에서 모든 hook이 `timeout: 5`(SessionEnd `3`)이고, `PreToolUse`·`PostToolUse`가 `matcher` 없이 모든 도구 호출마다 실행됨. 특히 Codex `PostToolUse`는 출력 교체를 지원하지 않아 아무 작업도 하지 않는데도 매 호출마다 `node` 기동 + `stdin` 전체 읽기/파싱(`readFileSync(0)` → `JSON.parse`)을 수행했음.
- 수정:
  - `plugins/brain-muscle/hooks/hooks.json`: Codex `PostToolUse` 제거, `PreToolUse`에 `matcher: "^(Read|read_file|view_file)$"` 추가, `timeout`을 `15`s(`SessionEnd` `10`s)로 상향.
  - `scripts/native-hook.mjs`: `BM_INTERNAL_RUN_ID` 및 `codex PostToolUse`를 `readFileSync(0)`/`JSON.parse` 전에 즉시 종료하도록 fast-path 추가.
- 검증/동기화: `npm run build` 통과, `npm test` 91/91 통과(실패 0). 전역 Codex 플러그인 캐시(`~/.codex/plugins/cache/brain-muscle/brain-muscle/0.2.4/`)에 `plugins/brain-muscle/hooks/hooks.json`·`scripts/native-hook.mjs` 동기화 및 SHA-256 해시 일치 확인. 이후 `tests/hook.test.mjs`에 Codex manifest(`PostToolUse` 제거·`PreToolUse` matcher·`timeout >= 10`) 회귀 테스트 추가(미실행). Codex에서 `/hooks` 재승인 필요.

## 2026-12-27 지속적 자율 개선 1~2사이클 (`.improvement/` 구축 및 핵심 버그 수정)

- `.improvement/` 상태 관리 구조 11종(`GOAL`, `STATE.json`, `BACKLOG`, `NEXT`, `BASELINE`, `BENCHMARKS`, `FEATURE_GAP`, `REFERENCES`, `REJECTED`, `HISTORY`, `BLOCKERS`)과 [13_CONTINUOUS_GOAL_MODE.md](docs/13_CONTINUOUS_GOAL_MODE.md) 설계 문서 작성.
- 외부 사례 조사(`rtk-ai/rtk`, `mksglu/context-mode`, Ralph Wiggum Loop) 결과를 `REFERENCES.md`/`FEATURE_GAP.md`에 반영.
- 코드 수정(9개 파일, +121/-36):
  - `src/spool.mjs`: `writeSpool` 원자적 쓰기(`replaceFile`), `claimSpool`/`commitSpool`/`releaseSpool` 선점 소비, 선점 시각 `utimesSync` 갱신, 5분 초과 `.claim` 자동 복구.
  - `src/context-store.mjs`: `drainSpool` 커밋 후 삭제·원문 색인 실패 격리(데이터 유실 방지), `cleanRecovery` 1시간 초과 고아 `.tmp` 회수, `gain()`에 `processors`별 집계 추가.
  - `src/session-hook.mjs`: `BM_INTERNAL_RUN_ID` 조기 반환을 `readFileSync(0)` 전으로 이동.
  - `src/redact.mjs`: `AIza`, `glpat-`, `npm_`, URL 기본인증(`://user:pass@`) 마스킹 추가.
  - `src/tool-compressor.mjs`: `boundedOutput()`의 탐색 `start` 줄 경계 정렬.
  - `src/acceleration-core.mjs`: `outline()` 주석 줄 노이즈 필터링.
  - `src/tool-router.mjs`: 미압축 이벤트 기록 전 `ensureSession()` 보장.
  - `src/read-cache.mjs`: `replaceFile` 원자적 쓰기 전환.
  - `src/config.mjs`: `writeConfig()` 숫자/범위 검증 강화(음수/NaN/Infinity 차단).
- 검증 상태: 사용자 전역 규칙(빌드·테스트 임의 실행 금지)으로 `npm run build` 및 `npm test` 미실행(정적 검토 완료).
- 다음 작업: 사용자 승인 시 빌드·테스트 1회 실행, 이후 3사이클(`IMP-016`, `IMP-011`, `IMP-015`, `IMP-013`).

### 3사이클 (2026-12-27)
- `src/cli.mjs` (`IMP-015`): `bm gain`에 `필터별`(`gain.processors`) 집계 출력 추가.
- `src/tool-compressor.mjs` (`IMP-011`): `lint`(`eslint`/`biome`/`ruff`/`flake8`/`oxlint`)·`typecheck`(`tsc`/`mypy`/`pyright`) 전용 필터 추가(오류·경고·요약 줄 보존).
- `tests/improvement-cycle.test.mjs` (`IMP-016`): `spool`, `drainSpool`, `cleanRecovery`, `redact`, `lint`/`typecheck`, `outline`, `writeConfig` 회귀 테스트 7종 작성.
- 검증 상태: 2026-12-27 사용자 요청으로 1회 실행 완료 — `npm run build` 통과, `npm test` **99/99 통과** (`fail 0`, `8456.8ms`). 다음 작업은 4사이클(`IMP-013`).

### 4사이클 (2026-12-27)
- `IMP-013`: 선택적 FTS5 trigram 색인 구현(`contextOptimization.storage.trigramIndex`, 기본값 `false`). `index()` 지연 생성·색인, `search()`의 `searchTrigram()`(3자 이상) → `searchInside()`(2자 이하) fallback, `removeSources()` 동시 삭제, `doctor().trigram` 보고.
- 문서: [ADR-002-OPTIONAL-TRIGRAM-INDEX.md](docs/ADR-002-OPTIONAL-TRIGRAM-INDEX.md) 작성.
- 테스트: [improvement-cycle.test.mjs](tests/improvement-cycle.test.mjs)에 trigram 회귀 테스트 추가(미실행).
- 검증 상태: 4사이클 변경분은 빌드·테스트 미실행(사용자 요청 시 1회 실행 대기).

### 5사이클 (2026-12-27)
- `IMP-017`: [continuous-goal.mjs](src/continuous-goal.mjs) 런타임 구현(`initContinuousGoal`, `readContinuousGoalStatus`, `recordCycleOutcome` + `circuitBreakerMaxNoProgress`), `config.mjs` `continuousGoal` 스키마·검증, `bm goal status|init|record` CLI 추가.
- `IMP-018`: `ContextStore.backfillTrigram()` 및 `bm context trigram status|rebuild` CLI 추가(기존 청크 소급 색인, 중복 재실행 안전).
- `IMP-019`: [improvement-cycle.test.mjs](tests/improvement-cycle.test.mjs)에 5사이클 회귀 테스트 3종 추가.
- 검증 상태: 2026-12-27 사용자 요청으로 1회 실행 완료 — `npm run build` 통과, `npm test` **103/103 통과** (`fail 0`, `7957.6ms`). 정책·외부 환경 제약 항목(`ctx_resume`, 임의 언어 샌드박스, macOS 실실행, 실제 quota 소진 검증)은 `.improvement/BLOCKERS.md`에 보류 유지.

### goal Stop hook 세션 구분 (2026-12-27)
- `STATE.json`의 `session_id`와 일치하는 세션만 자동 재진입한다. `bm goal init|resume`이 CLI별 세션 환경변수(`CODEX_SESSION_ID`, `ANTIGRAVITY_ROOT_CONVERSATION_ID`, `CLAUDE_CODE_SESSION_ID`)로 지정하며, `/bm:goal`은 시작할 때 항상 `resume`을 실행한다.
- AGY `Stop` hook 추가(`hooks.json`, `scripts/agy-session-hook.mjs stop`): `NO_TOOL_CALL` 정상 종료에서만 `decision: "continue"`로 재진입한다.
- `maxCyclesPerRun`은 진전 기록 없는 연속 재진입 한도로 문서화(동작 유지).
- 검증 상태: 회귀 테스트 2종 추가, goal 관련 4종 통과(전체 `npm run build`·`npm test` 미실행). 실제 CLI 시험: Claude 11사이클 연속, AGY 20사이클 연속(한 턴 10회 한도는 `bm goal wait` 백그라운드 완료 알림으로 새 턴을 열어 해결), Codex는 재설치 후 `/hooks` 승인을 거쳐 11사이클 연속.

### AGY goal이 한 번 만에 끝나는 문제 (2026-12-28)
- 원인: 응답 없이 멈춘 비daemon 명령(`Invoke-WebRequest`)이 남아 `fullyIdle`이 계속 `false`였고, Stop hook이 이때 재진입을 포기했다. `IsDaemon: true`로 켠 서버는 `fullyIdle`에 영향을 주지 않는다.
- 수정: `fullyIdle: false`여도 재진입한다. `bm goal wait`가 새 턴을 열려고 대기하는 동안(`STATE.json`의 `wait_until`)에만 턴을 끝낸다.
- 환경: `better-sqlite3`가 Node 22용(ABI 127)이라 Node 24에서 로드되지 않아 `npm rebuild better-sqlite3`로 복구했다. Node 주 버전을 바꾸면 다시 필요하다.
- 검증: `npm run build` 통과, `npm test` 106/106 통과. 실제 AGY 1.6.4 비대화형 시험에서 비daemon 서버를 켠 채(`fullyIdle: false`) 12사이클 연속, 턴 넘김 1회 포함. 대화형 화면은 미확인.

### README 성능 지표 (2026-12-28)
- `benchmarks/savings.mjs`(출력 크기), `benchmarks/claude-session.mjs`(실제 Claude 세션 비교) 추가. 결과와 한계는 [RESULTS.md](benchmarks/RESULTS.md).
- `benchmarks/orchestrate-compare.mjs` 추가. orchestrate는 opus 단독 대비 비용 약 2배, 테스트 통과율은 세 방식 모두 100%라 README에 비용 절감 기능이 아님을 명시했다.
- README 첫 화면을 실측 지표와 차트(`docs/assets/`, 라이트·다크)로 교체했다. `bm gain`의 94%는 한 번의 실행이 86%를 차지해 싣지 않았다.

### 별도 swarm 기능 (2026-12-29)
- 사용량이 많아 orchestrate와 분리했다. `src/swarm.mjs`, MCP `swarm`, `/bm:swarm`·`bm-swarm` 추가. brain이 파일을 겹치지 않게 나누고 muscle 2~5개가 동시에 구현한 뒤, 지정한 검사(없으면 brain 검토)를 거친다.
- AGY `/swarm`의 메시지 보드·상시 작업자·전용 화면은 데몬·GUI 금지 원칙에 맞지 않아 넣지 않았다.
- 제한: 작업자는 같은 workspace를 쓰므로 맡지 않은 파일의 변경은 막지 못하고 찾아서 보고한다. quota로 멈추면 자동 재개하지 않는다.
- 검증: 실제 Claude에서 1회 완료(51/51). Codex·AGY 실제 실행은 미확인. 결과는 [RESULTS.md](benchmarks/RESULTS.md).

### orchestrate를 구현→검토로 단순화 (2026-12-29)
- 계획 단계를 없애고, BM이 목표·변경분·검사 결과를 정리해 brain에게 검토받는다. 이유와 대안은 [ADR-003](docs/ADR-003-ORCHESTRATE-REVIEW-PACK.md).
- AGY 기본 모델을 Hydrogen Medium(구현)과 Neon Low(검토)로 바꿨다. 긴 prompt는 AGY에서도 stdin으로 넘긴다.
- AGY에서 Carbon Low 단독보다 시간 −41%, 5시간 한도 −77%, 통과율 동일(과제 2종, 3회씩). 수치와 한계는 [RESULTS.md](benchmarks/RESULTS.md).
- 미완료: Claude에서 새 방식의 반복 측정, Terminal-Bench, AGY·Codex의 swarm 실제 실행, Codex의 새 orchestrate 실제 실행.

### 근거 기반·모호도 게이트 그릴링 `bm-grill` (2026-12-31)
- 유사 프로젝트·스킬·프레임워크·기법 100개 조사 및 장단점 정리: [14_INTERVIEW_RESEARCH_100.md](docs/14_INTERVIEW_RESEARCH_100.md).
- 기술 설계서: [15_GRILL_TECHNICAL_PLAN.md](docs/15_GRILL_TECHNICAL_PLAN.md).
- 구현:
  - `src/grill.mjs`: 5차원 가중 모호도 점수(`goal`, `constraints`, `success_criteria`, `edge_cases`, `non_goals`), 프로필(`quick`/`standard`/`deep`), 근거 검증·YAGNI/헛소리 필터(영문 단어 경계 오탐 방지 및 기존 `decisions` 허용)·중복 차단(`Jaccard >= 0.85`)·Low-impact Two-Way Door 자동 기본값, 연속 2회 저진전 `stalled` 서킷 브레이커, 마크다운 스펙 export(`docs/specs/grill-<id>.md`).
  - `src/cli.mjs`: `bm grill init|status|list|filter|record|export|finish` 서브커맨드 추가(stdin/파일 UTF-8 BOM 제거 포함).
  - `src/setup.mjs`, `user-skills/bm-grill/SKILL.md`, `user-commands/bm/grill.md`: Claude(`/bm:grill`) 및 Codex/AGY(`bm-grill`) 스킬 등록 및 미리보기 확인.
- 검증: `node scripts/build.mjs` 통과, `node --test tests/grill.test.mjs` 8/8 통과, 전체 `npm test` 117/117 통과(`bm-grill` 보강 전 전체 suite 실행 기준).
- 컨텍스트 압축·토큰 최적화 보강(2026-12-31):
  - `recordGrillRound`에서 긴 `question`/`decision`/`evidence`/`nonGoals`/`openRisks`/`parkedIdeas`/`note`를 상한으로 정리하고 원문은 `.bm/recovery/`(`sha256:...`)에 저장.
  - `buildGrillContext`(`bm grill context`) 추가: 전체 히스토리 대비 압축 패킷(핵심 결정·비목표·리스크·취약 차원·최근 1라운드, `[복구: ...]` 내부 참조 제거)과 bytes/추정 토큰 절감률 반환. 전역 `bm` 1라운드 실측: `905B → 467B`(**48.4%** 감소), 추정 토큰 `259 → 134`(**48.3%** 절감).
  - `exportGrillSpec --compact` 지원.
  - `bm setup --apply`로 `bm-grill/SKILL.md` 및 `claude/commands/bm/grill.md` 전역 설치 완료, 전역 `bm help grill` 확인.
- `bm-goal` 조기 종료 근본 수정(2026-12-31):
  - `src/config.mjs`, `src/continuous-goal.mjs`: 기본 `maxCyclesPerRun` `3 → 10`, `circuitBreakerMaxNoProgress` `2 → 5`.
  - `evaluateStopHook` 문구에서 조기 종료 유도(`circuit breaker로 안전하게 종료하라`)를 제거하고, `pending_items`가 비었을 때 외부 조사·보안/성능/안정성 점검·엣지케이스/회귀 테스트 확장·리팩터링 후보를 발굴해 계속 진행하도록 지시.
  - `user-skills/bm-goal/SKILL.md`, `user-commands/bm/goal.md` 및 전역 설치본(`~/.agents/skills/bm-goal/SKILL.md`, `~/.claude/commands/bm/goal.md`) 동기화 완료.
  - 검증: `node --test tests/improvement-cycle.test.mjs` 14/14 통과, `node scripts/build.mjs` 통과.
- 제품 전체 UX/UI 고도화(2026-12-31):
  - `src/tui.mjs`: `continuousGoal` 설정 그룹(`enabled`, `maxCyclesPerRun`, `circuitBreakerMaxNoProgress`, `externalResearchCycle`) 추가, 미저장 변경 배지(`미저장 N개` 및 항목별 `•`), 검색 범위 확장(라벨·키·카테고리·설명).
  - `src/cli.mjs`: `bm doctor` 체크리스트형 요약(설정 건전성, 컨텍스트/답변 압축, `goal` 상태 및 서킷 해제 명령, 최근 `grill` 세션, provider 아이콘 표시) 및 알 수 없는 명령 Levenshtein 오타 추천(`bm gril → bm grill`).
  - 검증: `node scripts/build.mjs` 통과, `node --test tests/tui.test.mjs` 4/4 통과, `bm doctor` 및 `bm gril` 실제 출력 확인.
- 제품 전체 UX/UI 전수 조사 및 추가 고도화(2026-12-31):
  - 감사·계획 문서: [16_UX_AUDIT_AND_IMPROVEMENTS.md](docs/16_UX_AUDIT_AND_IMPROVEMENTS.md) (`UX-01`~`UX-07`).
  - `src/setup.mjs`: `inspectSetup()` 상태 분류(`missing`/`up_to_date`/`outdated`) 및 `bm setup --update`(`.bak` 백업 후 안전 갱신).
  - `src/tui.mjs`: `r` 키 개별 기본값 복원, `?` 키 단축키 도움말 토글, 비-TTY `runPromptTui` 기본값 표시 및 `language`/`continuousGoal.enabled` 추가.
  - `src/cli.mjs`: `bm start` 상태 기반 온보딩 체크리스트, `bm help` 4개 그룹 정리(`[시작·진단]`, `[설계·실행]`, `[문맥·절감]`, `[설정·유지보수]`), `bm setup --update` 연동.
  - `README.md`: `bm-goal` 기본값 설명을 `5회` 및 자동 발굴 규칙으로 현행화.
  - 검증: `node scripts/build.mjs` 통과, `node --test tests/ux.test.mjs tests/tui.test.mjs tests/grill.test.mjs tests/improvement-cycle.test.mjs` **28/28 통과**, 실제 `bm help`/`bm start` 출력 확인.
- 지속 개선 사이클 9~11(2026-12-31):
  - 사이클 9(보안·안정성): `src/grill.mjs` `exportGrillSpec()` 프로젝트 외부 경로(path traversal) 차단 및 `recordGrillRound`/`exportGrillSpec`에 `redact()` 비밀값 마스킹 적용. `scripts/agy-session-hook.mjs` `HANDOFF` 판정 시 `stop_blocks` 비차감(`countBlock: false`) 수정.
  - 사이클 10(리소스·안정성): `src/spool.mjs` `claimSpool()`이 `utimesSync` 이전 원본 `mtimeMs`를 측정하도록 수정하여 깨진 spool 파일이 영구 방치되던 버그 해결.
  - 사이클 11(정확도): `src/tool-compressor.mjs` 다중 커밋 `git log`의 생략 trailer 누적(`gitTrailersOmitted`) 및 `duplicate` 생략 줄 수(`omittedLines`) 집계 버그 수정.
  - 회귀 테스트 추가 및 통과: `tests/grill.test.mjs`, `tests/improvement-cycle.test.mjs` (15/15), `tests/read-hook.test.mjs` (합산 21/21).
  - 사이클 12(가속 안정성·성능): `src/acceleration-process.mjs` `timeoutSec` NaN/0/음수 방어(기본 30초), `src/acceleration-files.mjs` `.next`/`.nuxt`/`.turbo`/`.pytest_cache` 무시 목록 추가 (`tests/acceleration-core.test.mjs` 2/2, `build.mjs` 통과).
  - 사이클 13(전체 회귀 검증): **`npm test` 124/124 통과** (실패 0, 50.9s). `STATE.json` `cycle: 13`, `no_progress_streak: 0`.
  - 사이클 14(보안·일관성): `src/workspace-diff.mjs` 빌드 캐시 제외 목록 통일(`.next`/`.nuxt`/`.turbo`/`.pytest_cache`), `src/handoff.mjs` 계약 필드 `redact()` 비밀 마스킹 적용 (`build.mjs` 및 `tests/smoke.test.mjs` 26/26 통과).
  - 사이클 15(원자적 저장): `src/benchmark.mjs` 상태/보고서 저장을 `replaceFile()`로 전환 (`build.mjs` 통과).
  - 사이클 16(설정 검증): `src/config.mjs` `guardrails.max_attempts`/`max_parallel`/`max_runtime_minutes`, `resume.max_retries` 음수·NaN 검증 추가 및 `parseValue()` 음수·소수 숫자 파싱 개선 (`tests/improvement-cycle.test.mjs` 16/16 통과).
  - 사이클 17(보안): `src/redact.mjs`에 GitHub fine-grained PAT(`github_pat_`) 및 AWS 임시 키(`ASIA`) 마스킹 추가 (`build.mjs` 및 `tests/improvement-cycle.test.mjs` 16/16 통과).
  - 사이클 18(문서·발견성): `README.md`에 `Grill mode` 섹션 및 `bm start`/`bm setup --update`/그룹형 `bm help`/`bm doctor`/오타 추천 안내 현행화.
  - 사이클 19(호환성): `src/find-command.mjs` `env.PATH ?? env.Path ?? ""` 폴백 추가.
  - 사이클 20(최종 검증): **`npm test` 124/124 통과** (실패 0, 51.5s). `STATE.json` `cycle: 20`, `no_progress_streak: 0`. AGY 실행 중 플러그인 복사본(`~/.gemini/config/plugins/brain-muscle/src/continuous-goal.mjs`)이 구버전임을 확인 — 다음 세션 전 `agy plugin install` 재설치 필요.
