---
name: bm-goal
description: "Brain & Muscle: 지속 개선 목표(Continuous Goal Mode)"
---

목표가 없으면 `bm goal status`로 `.improvement/STATE.json`의 현재 사이클, circuit breaker, 외부 조사 주기를 요약한다.

목표가 있으면:
1. `bm goal init --goal "<목표>"`로 상태 파일을 준비한다(기존 파일이 있으면 보존).
2. 분석 → 개선 → 검증 → 독립 재검토 → 외부 사례 조사 → 신규 목표 발굴 사이클을 반복하되, 매 사이클마다 `bm goal record --progress true|false --note "<요약>"`으로 상태를 기록한다.
3. `circuitBreakerTripped` 또는 `status: "needs_user"`가 되면 무의미한 반복을 멈추고 사용자에게 보고한다.
4. 빌드·테스트 명령은 사용자 승인/정책에 따라 실행하고, 미검증 변경을 완료로 표시하지 않는다.
