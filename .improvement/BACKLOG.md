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
| IMP-013 | 4 | 외부 조사(context-mode) | 선택적 FTS5 trigram 색인(`trigramIndex: false` 기본값) 구현 + ADR-002 + 테스트 추가 | `src/config.mjs`, `src/context-store.mjs`, `docs/ADR-002-OPTIONAL-TRIGRAM-INDEX.md`, `tests/improvement-cycle.test.mjs` | 코드·테스트 작성 완료(실행 대기) |

## 대기
현재 백로그 소진. 다음 사이클은 `IMP-013` 검증 후 신규 재분석·외부 조사·독립 재검토로 항목 발굴.
