# 개선 목록 (BACKLOG)

## 완료 (1~4사이클)
| ID | 사이클 | 발견 경로 | 내용 | 관련 파일 | 상태 |
|---|---:|---|---|---|---|
| IMP-001 | 1 | 전수 분석 | `drainSpool()` 커밋 후 삭제 + 원문 색인 실패 격리 | `src/context-store.mjs` | 완료 (99/99 통과) |
| IMP-002 | 1 | 전수 분석 | `writeSpool()` 원자적 쓰기 + `claimSpool`/`commitSpool`/`releaseSpool` + `utimesSync` | `src/spool.mjs` | 완료 (99/99 통과) |
| IMP-003 | 1 | 전수 분석 | `session-hook.mjs` `BM_INTERNAL_RUN_ID` 조기 반환을 `readFileSync(0)` 전으로 이동 | `src/session-hook.mjs` | 완료 (99/99 통과) |
| IMP-004 | 1 | PROGRESS/전수 | `cleanRecovery()` 1시간 초과 고아 `.tmp` 파일 안전 회수 | `src/context-store.mjs` | 완료 (99/99 통과) |
| IMP-005 | 1 | 보안 분석 | `redact.mjs`에 `AIza`, `glpat-`, `npm_`, URL 기본인증(`://user:pass@`) 추가 | `src/redact.mjs` | 완료 (99/99 통과) |
| IMP-006 | 1 | 압축 분석 | `boundedOutput()`의 `start` 줄 경계 정렬 | `src/tool-compressor.mjs` | 완료 (99/99 통과) |
| IMP-007 | 1 | 가속 분석 | `outline()` 주석 줄(`//`, `/*`, `*/`, `*`, `# `) 필터링 | `src/acceleration-core.mjs` | 완료 (99/99 통과) |
| IMP-008 | 1 | 정합성 분석 | `routeToolRequest()`에서 `recordCompression()` 전 `ensureSession()` 보장 | `src/tool-router.mjs` | 완료 (99/99 통과) |
| IMP-009 | 1 | 사용자 요청 | `.improvement/` 11종 관리 구조 + `docs/13_CONTINUOUS_GOAL_MODE.md` 설계 작성 | `.improvement/*`, `docs/13_CONTINUOUS_GOAL_MODE.md` | 완료 |
| IMP-010 | 1 | 동시성 분석 | `read-cache.mjs` `writeFileSync` → `replaceFile` 원자적 쓰기 전환 | `src/read-cache.mjs` | 완료 (99/99 통과) |
| IMP-011 | 3 | 외부 조사(RTK) | `tool-compressor.mjs`에 `lint`/`typecheck` 전용 필터 추가(오류·경고·요약 보존) | `src/tool-compressor.mjs` | 완료 (99/99 통과) |
| IMP-012 | 2 | 외부 조사(RTK) | `ContextStore.gain()` 반환값에 `processors`별 집계 추가 | `src/context-store.mjs` | 완료 (99/99 통과) |
| IMP-014 | 2 | 전수 분석 | `writeConfig()` 숫자/범위 검증 강화(음수/NaN/Infinity 차단) | `src/config.mjs` | 완료 (99/99 통과) |
| IMP-015 | 3 | 전수 분석 | `bm gain` CLI에 `필터별`(`gain.processors`) 집계 노출 | `src/cli.mjs` | 완료 (99/99 통과) |
| IMP-016 | 3 | 독립 재검토 | 1~3사이클 핵심 동작 회귀 테스트 작성 | `tests/improvement-cycle.test.mjs` | 완료 (99/99 통과) |
| IMP-013 | 4 | 외부 조사(context-mode) | 선택적 FTS5 trigram 색인(`trigramIndex: false` 기본값) 구현 + ADR-002 + 테스트 추가 | `src/config.mjs`, `src/context-store.mjs`, `docs/ADR-002-OPTIONAL-TRIGRAM-INDEX.md`, `tests/improvement-cycle.test.mjs` | 완료 |
| IMP-020 | 6 | 사용자 요청/외부 100선 조사 | `bm-grill` 근거 기반·모호도 게이트 그릴링 + 컨텍스트 압축(`bm grill context`, `-48.4%`) + 전역 설치 | `src/grill.mjs`, `src/cli.mjs`, `user-skills/bm-grill/SKILL.md`, `user-commands/bm/grill.md`, `docs/14_INTERVIEW_RESEARCH_100.md`, `docs/15_GRILL_TECHNICAL_PLAN.md`, `tests/grill.test.mjs` | 완료 (8/8 통과) |
| IMP-021 | 8 | 사용자 피드백 | `bm-goal` 조기 종료 근본 수정(`maxCyclesPerRun: 10`, `circuitBreakerMaxNoProgress: 5`, Stop hook 자동 발굴 지시, 전역 동기화) | `src/config.mjs`, `src/continuous-goal.mjs`, `user-skills/bm-goal/SKILL.md`, `user-commands/bm/goal.md` | 완료 (14/14 통과) |
| IMP-022 | 8 | UX 전수 조사 | `bm start` 온보딩, `bm help` 4그룹 정리, `bm doctor` 통합 진단, 오타 추천, `bm setup --update`(`.bak`), TUI `r` 기본값·`?` 도움말·`continuousGoal` 그룹 | `src/setup.mjs`, `src/tui.mjs`, `src/cli.mjs`, `docs/16_UX_AUDIT_AND_IMPROVEMENTS.md`, `tests/ux.test.mjs` | 완료 (28/28 통과) |
| IMP-023 | 9 | 보안·안정성 점검 | `src/grill.mjs` export path traversal 차단 및 `redact()` 비밀값 마스킹, `agy-session-hook` HANDOFF 시 `stop_blocks` 비차감 | `src/grill.mjs`, `src/continuous-goal.mjs`, `scripts/agy-session-hook.mjs`, `tests/grill.test.mjs`, `tests/improvement-cycle.test.mjs` | 완료 (29/29 통과) |
| IMP-024 | 10 | 리소스·안정성 점검 | `src/spool.mjs` `claimSpool()` 원본 `mtimeMs` 사전 측정으로 깨진 spool 파일 영구 방치 버그 수정 | `src/spool.mjs`, `tests/improvement-cycle.test.mjs` | 완료 (15/15 통과) |
| IMP-025 | 11 | 정확도 점검 | `src/tool-compressor.mjs` 다중 커밋 `git log` 생략 trailer 누적(`gitTrailersOmitted`) 및 `duplicate` 집계 수정 | `src/tool-compressor.mjs`, `tests/improvement-cycle.test.mjs` | 완료 (21/21 통과) |
| IMP-026 | 12 | 가속 안정성·성능 | `src/acceleration-process.mjs` `timeoutSec` NaN/0 방어, `src/acceleration-files.mjs` `.next`/`.nuxt`/`.turbo`/`.pytest_cache` 무시 | `src/acceleration-process.mjs`, `src/acceleration-files.mjs` | 완료 (124/124 통과) |
| IMP-027 | 14 | 보안·일관성 | `src/workspace-diff.mjs` 빌드 캐시 제외 목록 통일, `src/handoff.mjs` 계약 필드 `redact()` 비밀 마스킹 | `src/workspace-diff.mjs`, `src/handoff.mjs` | 완료 (26/26 smoke 통과) |
| IMP-028 | 15 | 원자적 저장 | `src/benchmark.mjs` 상태/보고서 저장 `replaceFile()` 전환 | `src/benchmark.mjs` | 완료 (`build.mjs` 통과) |
| IMP-029 | 16 | 설정 검증 | `src/config.mjs` `guardrails`/`resume` 음수·NaN 검증 및 `parseValue()` 음수·소수 파싱 | `src/config.mjs`, `tests/improvement-cycle.test.mjs` | 완료 (16/16 통과) |
| IMP-030 | 17 | 보안 | `src/redact.mjs` `github_pat_`, `ASIA` 마스킹 추가 | `src/redact.mjs`, `tests/improvement-cycle.test.mjs` | 완료 (16/16 통과) |
| IMP-031 | 18 | 문서·발견성 | `README.md`에 `Grill mode`, `bm start`, `bm setup --update` 현행화 | `README.md` | 완료 |
| IMP-032 | 19 | 호환성 | `src/find-command.mjs` Windows `env.Path` 폴백 추가 | `src/find-command.mjs` | 완료 (`build.mjs` 통과) |

## 대기
- 사이클 20: 전체 회귀 테스트(`npm test`) 최종 검증.
