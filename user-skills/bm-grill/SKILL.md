---
name: bm-grill
description: "Brain & Muscle: 근거 기반·모호도 게이트 그릴링/인터뷰"
---

본 스킬은 계획·설계·요구사항의 모호도를 낮추고 사각지대와 버그를 사전에 찾아내는 **근거 기반·상한 제어 그릴링(Grounded Ambiguity-Gated Grilling)** 스킬이다.

## 핵심 규칙 (반드시 준수)

1. **Look Before You Ask (먼저 탐색하고 묻기)**
   - 질문을 만들기 전에 반드시 `batch_search`, `quick_outline`, `read_slices` 등으로 관련 코드·설정·문서를 먼저 확인한다.
   - 이미 코드나 문서에 답이 있는 사실(Known Fact)은 **절대 묻지 않는다**.
2. **세션 초기화 / 재개**
   - 시작 시 `bm grill init --goal "<목표>" --profile quick|standard|deep`으로 세션을 생성한다(기본: `standard`).
   - 이미 진행 중인 세션이 있으면 `bm grill status`로 이어간다.
3. **헛소리 필터 통과 (`bm grill filter`)**
   - 사용자에게 질문을 던지기 전에 후보 질문 JSON을 `bm grill filter --input -`에 통과시킨다.
   - 모든 질문은 반드시 아래 필드를 포함해야 한다:
     - `dimension`: `goal` | `constraints` | `success_criteria` | `edge_cases` | `non_goals`
     - `question`: 구체적 질문 (10자 이상)
     - `evidence`: 코드/문서/요구사항 기반 근거 (추상적 문구 금지)
     - `groundedBy`: `file` | `requirement` | `config` | `user_answer`
     - `recommended`: KISS/최소 변경 원칙의 추천 기본값
     - `impact`: `high` | `medium` | `low`
     - `door`: `one_way` | `two_way`
   - `rejected`된 질문(근거 부족, YAGNI 과잉 설계, 중복)은 절대 묻지 말고, `autoDefaults`는 추천 기본값으로 조용히 채택한다.
   - **라운드당 `accepted` 질문만**(최대 3~4개) 추천 답안과 함께 제시한다.
4. **라운드 기록 & 모호도 게이트 (`bm grill record`)**
   - 사용자 답변을 받으면 결정(`decisions`), 비목표(`nonGoals`), 남은 리스크(`openRisks`), 보류 아이디어(`parkedIdeas`), 갱신된 차원별 점수(`scores`: 0~1)를 `bm grill record --input -`로 기록한다.
   - `status`가 `ready_to_handoff`, `max_rounds_reached`, `stalled` 중 하나가 되면 질문 루프를 즉시 종료한다.
5. **컨텍스트 압축 & 스펙 핸드오프**
   - 2라운드 이상 진행될 때는 이전 대화 전체를 다시 훑지 말고 `bm grill context`로 압축 패킷(핵심 결정·비목표·리스크·차원 점수·최근 1라운드)과 절감 토큰 지표를 확인한다.
   - 종료 시 `bm grill export`로 `docs/specs/grill-<id>.md`를 생성하고(초경량 전달이 필요하면 `--compact`), `bm-orchestrate` / `bm-swarm` / `bm-goal`의 입력으로 넘긴다.
   - 질문은 한국어로 간결하게 작성하며, 사용자가 "추천대로"라고 답하면 `recommended` 기본값을 그대로 확정한다.
