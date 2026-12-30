---
name: bm-goal
description: "Brain & Muscle: 지속 개선 목표(Continuous Goal Mode)"
---

본 스킬은 **단발성 작업이 아니라 지속적 자율 개선(Continuous Autonomous Improvement)** 명령이다.

목표가 비어 있으면 `bm goal status`로 `.improvement/STATE.json`의 현재 사이클, `circuitBreaker`, 외부 조사 주기를 확인한다.

실행 규칙 (반드시 준수):
1. 시작 시 `bm goal status`를 확인하고, 초기화되지 않았으면 `bm goal init --goal "<목표>"`를 실행한다(기존 파일 보존). **자동 연속 실행(Stop hook)**을 켜기 위해 `bm config set continuousGoal.enabled true`를 적용하고, 이미 초기화된 상태여도 **항상 `bm goal resume`을 실행**해 현재 세션을 goal 세션으로 지정한다(다른 세션은 막지 않음, `bm goal pause`로 언제든 중단).
2. **되묻기 및 조기 종료 절대 금지**: 한 사이클의 수정·테스트 통과·중간 보고를 전체 완료로 판단하지 말고, **"다음 사이클 후보"만 나열한 뒤 "계속 진행할까요?" / "이어서 진행하시겠습니까?"라고 묻고 턴을 종료하지 않는다.** 백로그(`pending_items`)가 비었더라도 스스로 `--progress false`를 찍어 멈추지 말고, 외부 조사·보안/성능/안정성 점검·엣지케이스/회귀 테스트 확장·리팩터링 후보를 발굴해 계속 이어간다.
3. `shouldContinue === true`이고 `circuitBreakerTripped === false`인 동안, 아래 사이클을 턴을 끊지 않고 **즉시 연속 실행**한다:
   - 전체 재분석 → 실제 문제/개선 후보 발굴 → 우선순위 결정 → 코드 수정 → 검증 → 독립 재검토 → (외부 조사 주기 도래 또는 후보 소진 시) 외부 사례·GitHub 조사 → 신규 항목 발굴 → `bm goal record --progress true|false --note "<요약>"` → **응답을 끝내지 말고 곧바로 다음 사이클 실행**.
4. 빌드·테스트 명령이 사용자 규칙/권한으로 제한된 환경에서도 멈추거나 묻지 말고, 정적 검증·코드 개선·회귀 테스트 작성·문서/상태 갱신을 계속 이어가며 미실행 검증만 `.improvement/STATE.json`에 정직하게 기록한다.
5. **허용되는 중단 조건**(이 외에는 스스로 멈추지 않는다):
   - `bm goal record` 결과 `circuitBreakerTripped: true` 또는 `status: "needs_user"`가 된 경우
   - 사용자가 명시적으로 중단을 요청한 경우
   - 실행 시간·토큰·컨텍스트·사용량 한도에 도달해 더 진행할 수 없는 경우(직전까지 상태를 `.improvement/`에 저장하고 종료)
6. 참고: 이 스킬은 프롬프트/스킬 계층 지침이므로 CLI 자체의 강제 턴 종료·토큰 소진 이후 무인 재실행까지는 보장하지 않는다.
