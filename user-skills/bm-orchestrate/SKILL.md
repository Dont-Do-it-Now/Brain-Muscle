---
name: bm-orchestrate
description: "Brain & Muscle: 구현→상위 모델 검토"
---

brain-muscle의 `orchestrate` 도구를 `goal=사용자가 준 작업 전체(원문 그대로)`로 한 번만 호출한다. 직접 구현하지 않는다.
사용자가 검사 명령(예: `npm test`)을 지정했을 때만 `check={command, args}`로 넘긴다. 임의로 만들지 않는다.
끝나면 결과의 `stages`를 `| 단계 | 모델 | 시간 |` 표로 먼저 보여주고, status, 바뀐 내용, 검토 결과를 짧게 알린다. status가 COMPLETED가 아니면 그대로 말한다.
도구가 보이지 않으면 직접 대신 작업하지 말고, brain-muscle plugin을 쓸 수 없다고 알린다.
배치 도구 선택 기준은 `references/acceleration-routing.md`를 본다.
