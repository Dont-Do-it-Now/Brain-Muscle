# 완료된 개선 이력 (HISTORY)

## 1~2사이클 (2026-12-27)
- `.improvement/` 11종 관리 구조 및 `docs/13_CONTINUOUS_GOAL_MODE.md` 설계 문서 작성.
- 외부 사례 조사(`rtk-ai/rtk`, `mksglu/context-mode`, Ralph Wiggum Loop) 반영.
- `IMP-001`~`IMP-010`, `IMP-012`, `IMP-014` 코드 수정 완료(`spool` 선점 시각 갱신 `utimesSync` 포함).

## 3사이클 (2026-12-27)
- `IMP-015`: `src/cli.mjs` `bm gain`에 `필터별`(`gain.processors`) 집계 출력 추가(빈 목록은 생략).
- `IMP-011`: `src/tool-compressor.mjs`에 `lint`(`eslint`/`biome`/`ruff`/`flake8`/`oxlint`) 및 `typecheck`(`tsc`/`mypy`/`pyright`) 전용 필터 추가(진단/오류/경고/요약 보존).
- `IMP-016`: `tests/improvement-cycle.test.mjs` 회귀 테스트 7종 작성(실행은 사용자 승인 대기).
- **독립 재검토**: 정규식 길이(`AIza`+35, `glpat-`+20, `npm_`+36), `cleanRecovery` `.tmp` 패턴, `PROCESSORS` 우선순위(`test`>`lint`>`search`) 이상 없음.
- **검증 상태**: 사용자 요청으로 1회 실행 완료 — `npm run build` 통과, `npm test` **99/99 통과** (`fail 0`, `duration_ms 8456.7753`).

## 4사이클 (2026-12-27)
- `IMP-013`: 선택적 FTS5 trigram 색인 구현(`contextOptimization.storage.trigramIndex`, 기본값 `false`).
  - `src/context-store.mjs`: `trigramEnabled()`, `hasTrigramTable()`, `ensureTrigramIndex()`, `searchTrigram()`(3자 이상 한정), `removeSources()` 동시 삭제, `doctor().trigram` 보고.
  - `docs/ADR-002-OPTIONAL-TRIGRAM-INDEX.md`: 용량·속도 trade-off 및 기본값 `false` 근거 기록.
  - `tests/improvement-cycle.test.mjs`: trigram 색인·3자 이상 부분 일치·2자 이하 fallback·삭제 정리 테스트 추가.
- **검증 상태**: 4사이클 변경분은 `npm run build`/`npm test` 미실행(사용자 요청 시 1회 실행 대기).

## 5사이클 (2026-12-27)
- `IMP-017`: Continuous Goal Mode 런타임 구현(`src/continuous-goal.mjs`, `config.mjs` `continuousGoal` 스키마·검증, `bm goal status|init|record`).
- `IMP-018`: 기존 DB trigram 소급 색인 구현(`ContextStore.backfillTrigram()`, `bm context trigram status|rebuild`).
- `IMP-019`: `tests/improvement-cycle.test.mjs`에 `backfillTrigram`, `continuous-goal`(보존·circuit breaker·복구), `continuousGoal` 설정 검증 테스트 3종 추가.
- **검증 상태**: 2026-12-27 사용자 요청으로 1회 실행 완료 — `npm run build` 통과, `npm test` **103/103 통과** (`fail 0`, `duration_ms 7957.6295`).
