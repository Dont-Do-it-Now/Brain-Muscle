---
description: "Brain & Muscle: 근거 기반·모호도 게이트 그릴링/인터뷰"
---

`$ARGUMENTS`의 계획·설계·요구사항에 대해 **근거 기반·상한 제어 그릴링(Grounded Ambiguity-Gated Grilling)**을 수행한다.

## 실행 규칙

1. **먼저 코드/문서를 탐색한다**: 질문 전에 `batch_search`, `quick_outline`, `read_slices` 등으로 관련 파일과 규칙을 확인한다. 이미 확인 가능한 사실은 묻지 않는다.
2. **세션 시작**: `bm grill init --goal "<목표>" --profile quick|standard|deep` (기본 `standard`). 진행 중인 세션이 있으면 `bm grill status`로 이어간다.
3. **헛소리 필터 검증**: 후보 질문 배열(`dimension`, `question`, `evidence`, `groundedBy`, `recommended`, `impact`, `door`)을 `bm grill filter --input -`로 검증한다.
   - `rejected`(근거 없음, YAGNI 과잉 설계, 중복) 질문은 묻지 않는다.
   - `autoDefaults`(저영향 two-way door)는 추천 기본값으로 자동 확정한다.
   - 통과한 `accepted` 질문만 추천 기본값과 함께 간결하게 제시한다.
4. **라운드 기록 & 압축**: 답변마다 `bm grill record --input -`로 `scores`, `decisions`, `nonGoals`, `openRisks`, `parkedIdeas`를 기록한다(긴 텍스트는 자동으로 `.bm/recovery/`에 보존). 라운드가 길어지면 `bm grill context`로 압축 패킷만 재주입한다.
5. **종료 및 내보내기**: `ready_to_handoff` / `max_rounds_reached` / `stalled` 상태에 도달하면 질문 루프를 멈추고 `bm grill export` (또는 `--compact`)로 `docs/specs/grill-<id>.md`를 생성한다.
