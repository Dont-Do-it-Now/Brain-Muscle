---
name: bm-config
description: Brain & Muscle의 동일 JSON 설정 스키마를 TUI와 CLI에서 관리한다.
---

# Brain & Muscle 설정

사용자에게 설정을 바꾸기 전에 현재 `.bm/config.json`과 `bm config get`의 병합 결과를 확인한다.

- `bm config set <키> <값>`은 TUI와 동일한 JSON 스키마를 사용한다.
- 자동 재개는 기본 OFF이며, 사용자가 명시적으로 켠 작업에서만 활성화한다.
- 원문 프롬프트를 재작성하지 않는다. `input_rewrite`가 명시적으로 켜진 경우에도 원문 보존과 실패 시 원문 통과를 지킨다.
- 공급자 설치, 인증 흔적, 현재 실행 가능 여부를 서로 같은 상태로 표현하지 않는다.

예시:

- `bm config get`
- `bm config set mode 4`
- `bm config set --provider codex mode 2`
- `bm resume on` / `bm resume status`
