# 기각한 개선안 및 사유 (REJECTED)

이미 검토해 채택하지 않기로 결정한 항목을 기록해 중복 분석을 방지한다.

| ID | 항목 | 기각 사유 | 검토일 |
|---|---|---|---|
| REJ-001 | 별도 상주 데몬 / 웹 GUI 상태바 추가 | `AGENTS.md` 절대 제약(별도 GUI/상태바/서버/상주 데몬 금지) 위반 | 2026-12-27 |
| REJ-002 | Node compile cache 적용 | `benchmarks/RESULTS.md` 실측 결과 hook P50 차이 1ms 미만으로 복잡성 대비 이점 없음 | 2026-12-25 |
| REJ-003 | `Intl.DateTimeFormat` 기반 언어 감지 | SessionStart를 약 17ms 지연시킴 (`Intl.PluralRules`로 대체 완료) | 2026-12-25 |
| REJ-004 | Codex `PostToolUse`에서 `{ decision: "block" }`로 출력 교체 시도 | Codex가 정상 도구 출력을 `Script failed`로 차단하므로 제거 완료 | 2026-12-26 |
| REJ-005 | `applyEdits`의 전체 파일 인메모리 재작성 | `readWorkspaceText`가 `ignoreBOM: true`로 BOM을 이미 보존하고 있으며, 현재 구조로 충분 | 2026-12-27 |
