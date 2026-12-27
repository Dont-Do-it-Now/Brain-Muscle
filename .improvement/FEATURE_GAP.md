# 경쟁 제품 대비 기능 격차 분석 (FEATURE_GAP)

기준일: 2026-12-27

| 영역 | Brain & Muscle 현재 | 경쟁 제품(RTK / context-mode / Ralph) | 평가 / 채택 여부 |
|---|---|---|---|
| 명령 필터 범위 | git, test, package, directory, search (5종) | RTK: 100종 이상 | 점진 확대 가치 높음 (실제 표본 기반 `tsc`/`eslint`/`docker` 등) |
| 원문 복구 | SHA-256 파일 복구(`bm recover`) + FTS5 색인 | RTK: `rtk recall`, context-mode: SQLite | 강점 유지. 단 `drainSpool` 유실 버그와 `.tmp` 누수 수정 필수 (`IMP-001`, `IMP-004`) |
| 절감량 집계 | `bm gain` (기간/provider/tool/daily/largest) | RTK: `--by-method/--by-rule/--format csv` | 2사이클에서 `processor`별 집계 확장 후보 (`IMP-012`) |
| 부분 일치 검색 | `searchInside()` 전체 스캔 fallback | context-mode: FTS5 trigram 가상 테이블 | DB 비대화 시 성능 격차 존재. `IMP-013` 백로그 등록 |
| 재읽기 차단 | 있음 (`read-cache.mjs`) | 경쟁 제품 README에 없음 | **차별화 강점**. 원자적 쓰기로 안정화 (`IMP-010`) |
| 역할 기반 오케스트레이션 + 쿼터 재개 | 있음 (`orchestrator.mjs`, `quota.mjs`) | 경쟁 제품 README에 없음 | **차별화 강점**. Continuous Goal Mode 설계와 연계 (`IMP-009`) |
| 지속 개선 루프(상태 파일 기반) | 없음 | Ralph 계열: PRD/상태 파일 + circuit breaker | **신규 차별화 후보**. `.improvement/` 규격 + `docs/13_CONTINUOUS_GOAL_MODE.md` 설계 |
| 컴팩션 뒤 상태 복원 | 없음 | context-mode: `ctx_resume` | 정책 충돌(prompt 비저장) → `BLOCKERS.md` 보류 |
| 샌드박스 임의 스크립트 실행 | 읽기 전용 allowlist만 허용 | context-mode: `ctx_execute` 다중 언어 | 보안 정책 결정 필요 → `BLOCKERS.md` 보류 |
