# Brain & Muscle

Brain & Muscle은 로컬 CLI 경계와 복구 가능한 컨텍스트 축약 원칙을 기반으로 하는 독립 CLI입니다.

```sh
bm doctor
bm setup
bm setup --apply
bm setup --remove
bm status
bm route
bm config get
bm config set mode 4
bm config set --global mode 3
bm config set --provider codex mode 2
bm resume on
bm resume status
bm handoff check --to claude
bm handoff create --to claude --goal "검토 작업" --file src/index.ts --acceptance "검토 결과 저장"
bm run codex
```

프로젝트 데이터는 `.bm/`에 저장됩니다. 설정은 TUI와 에이전트 Skill 명령이 같은 JSON 스키마를 사용합니다. 사용자 원문은 기본적으로 재작성하지 않으며, 축약 시 SHA-256 복구 원문을 `.bm/recovery/`에 보존합니다.

현재 구현은 Codex/Claude 설치 감지, 인증 흔적과 실행 가능 상태 구분, 로컬 설정·자동 재개 제어, stdin 축약/복구, Claude `PostToolUse` 출력 교체 응답 생성, 기본 실행 위임, 구조화된 handoff 계약 생성을 제공합니다. 실제 hook 설치·신뢰·host 수용, 양방향 handoff 실행, quota 이벤트 기반 자동 재개, TUI 한글 폭·리사이즈 전 범위는 아직 호스트별 검증 전이므로 지원 완료로 표시하지 않습니다.

Codex와 Claude hook은 세션 상태만 `.bm/state/`에 기록하며 사용자 prompt 원문을 저장하거나 입력을 교체하지 않습니다. hook 설치·신뢰·실제 host 실행은 각 CLI의 프로젝트 승인 정책에 따라 별도 확인이 필요합니다.

설정 우선순위는 기본값 → 전역 → 프로젝트 → 공급자(`--provider`) → 세션(`--session`) → 작업(`--task`)입니다. 명령으로 지정한 범위와 hook/실행 환경의 `BM_PROVIDER`, `BM_SESSION_ID`, `BM_TASK_ID`가 같은 JSON 구조를 사용합니다.

`bm run`은 작업별 시도 횟수, 동시 작업 수, 최대 실행 시간을 `.bm/state/`에서 관리하며 한도를 넘으면 실행하지 않습니다.
`bm run claude`는 사용자가 `--plugin-dir`를 지정하지 않은 경우 B&M plugin root를 명시적으로 연결합니다. Codex는 host의 project/plugin trust 정책을 따릅니다.
