# 외부 제품 및 기술 조사 기록 (REFERENCES)

조사일: 2026-12-27 (웹 검색 기반)

## 1. rtk-ai/rtk (Rust Token Killer)
- **출처**: https://github.com/rtk-ai/rtk
- **핵심 기능**:
  - 100개 이상의 명령별 전용 필터(스마트 필터링, 그룹핑, 축약, 중복 제거). 필터 실패 시 원본 그대로 반환 + exit code 보존("never worse").
  - `rtk gain`: `--daily/--weekly/--monthly/--all`, `--by-method/--by-rule/--by-layer/--by-pipeline`, `--format json|csv` 지원.
  - `rtk recall <hash>`: 실패하거나 크게 잘린 출력을 로컬 SQLite에 보존하고 힌트를 출력하여 에이전트가 직접 원문 조회.
- **시사점**: Brain & Muscle의 `tool-compressor.mjs`는 `git/test/package/directory/search` 5종에 한정됨. 향후 `eslint`/`tsc`/`biome`/`docker` 등 고빈도 개발 도구 필터를 점진 확대할 가치가 있음. `bm gain`은 이미 기본 집계와 `largest` 편중 경고를 갖추었으나 `--by-processor` 또는 CSV/방법별 분류 확장 여지 있음.

## 2. mksglu/context-mode
- **출처**: https://github.com/mksglu/context-mode
- **핵심 기능**:
  - `ctx_execute`: JS/TS/Python/Shell/Ruby/Go/Rust 등 샌드박스 스크립트 실행 후 필요한 결과만 반환.
  - `ctx_resume`: 컴팩션/재개 시 SQLite에 저장된 세션 이벤트·파일 편집·실패 내역을 소형 요약으로 재주입.
  - **이중 FTS5 색인**: Porter-stemmed 테이블 + **Trigram 테이블**로 파일 경로·심볼·함수명 부분 일치 검색 고속화.
- **시사점**: Brain & Muscle의 `searchInside()`는 결과가 없을 때 전체 스캔(`instr(lower(c.text), ?)`)을 수행하므로, DB가 커지면 trigram 색인 검토 가치가 있음. `ctx_resume`은 prompt 원문 비저장 정책과의 조정이 필요해 사용자 승인 보류 목록(`BLOCKERS.md`)에 유지.

## 3. Ralph Wiggum / 자율 반복 개선 루프 패턴
- **출처**:
  - https://github.com/ghuntley/how-to-ralph-wiggum
  - https://github.com/iannuttall/ralph
  - https://github.com/frankbria/ralph-claude-code
  - https://github.com/coleam00/ralph-loop-quickstart
- **핵심 아이디어**:
  - 모델의 채팅 컨텍스트 대신 **디스크 파일(상태·PRD·계획)과 Git 히스토리를 진실의 원천(Source of Truth)**으로 사용.
  - 반복마다 신선한 컨텍스트를 열어 상태 파일을 읽고 가장 우선순위가 높은 미완료 항목 1건을 끝까지 구현·검증한 뒤 상태 파일을 갱신.
  - `ralph-claude-code`: 지능형 종료 감지, circuit breaker, rate-limit 처리, 설정 파일(`.ralphrc`) 제공.
- **시사점**: Brain & Muscle의 **Continuous Goal Mode**는 별도 상주 데몬 없이도 `.improvement/` 상태 파일과 기존 `orchestrator` + `quota` + `retry_jobs` 체계를 결합하여 구현 가능!
