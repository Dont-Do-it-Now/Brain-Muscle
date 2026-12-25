---
name: bm-config
description: "Brain & Muscle: 이 CLI의 orchestrate 설정"
---

`<host>`는 지금 실행 중인 CLI다: Codex면 `codex`, Antigravity(agy)면 `agy`.

인자가 없으면 TUI를 새 터미널 창으로 연다. 세션 안에는 TTY가 없으므로 직접 실행하지 않는다.
Windows: `Start-Process cmd -ArgumentList '/k','bm config --host <host>' -WorkingDirectory '<프로젝트 루트>'`.
창을 열 수 없으면 터미널에서 `bm config --host <host>`를 실행하라고 알린다.

인자가 있으면 `bm config get`의 병합 결과를 확인한 뒤 `bm config <인자>`를 실행한다.
이 CLI의 모델 키는 `orchestrator.hosts.<host>.<brain|muscle>.model`이다.
