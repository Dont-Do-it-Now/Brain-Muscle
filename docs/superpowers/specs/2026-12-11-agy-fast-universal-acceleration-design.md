# Brain-Muscle 공통 작업 가속 계층 설계

## 의도

`agy-fast`의 작업 배치·부분 읽기·안전한 다중 파일 편집·병렬 검사 아이디어를 Brain-Muscle에 적용한다. 목표는 특정 provider의 모델을 바꾸는 것이 아니라, 동일한 작업을 더 적은 도구 왕복과 더 작은 결과 문맥으로 처리하는 것이다.

최종 대상은 Google Antigravity(AGY), Claude Code, Codex CLI다. 세 provider에 공통 도구 계약을 제공하되, host가 실제로 보장하는 범위는 `native`, `adapter`, `unsupported`로 분리해 보고한다.

## 목표

- 최대 20개 검색 질의를 한 번의 로컬 실행으로 처리한다.
- 대형 파일을 전체 출력하지 않고 심볼 또는 지정 범위로 읽는다.
- 여러 파일·여러 hunk 편집을 workspace 경계 안에서 검증 후 원자적으로 적용한다.
- 독립적인 검사 명령을 제한된 동시성으로 실행하고 결과를 축약한다.
- 세션 시작 시 작은 workspace snapshot을 주입하되 원문 문맥을 대체하지 않는다.
- provider별 설치·능력·실행 상태를 기존 Brain-Muscle 상태와 연결한다.
- 실제 provider usage와 도구 왕복을 관측해 효과를 측정하되 절감률을 보장하지 않는다.

## 비목표와 실패로 간주할 것

- 모델 ID, effort, quota, resume를 `agy-fast` 방식으로 추측하거나 대체하지 않는다.
- Codex/Claude/AGY의 native 도구 결과를 강제로 가로채거나 바꾸지 않는다.
- 별도 GUI, HTTP 서버, 상주 daemon, 종료 세션 복원, 자동 로그인·토큰 추출을 추가하지 않는다.
- host가 지원하지 않는 MCP/hook 동작을 `native`로 표시하지 않는다.
- 동일 작업의 원문과 압축 결과를 비교하지 않고 token 절감 효과를 주장하지 않는다.

## 현재 제약

- Brain-Muscle Core는 provider-neutral이어야 한다.
- 기존 CLI adapter의 `execute(task, model, effort)` 계약과 기존 hook·SQLite·guardrail을 보존한다.
- 실행 권한은 호출한 host와 기존 정책에서 상속하며 가속 계층이 권한을 승격하지 않는다.
- Windows/macOS/Linux를 목표로 하며 Node.js 기존 의존성 외 새 라이브러리는 기본적으로 추가하지 않는다.
- 실제 host acceptance가 없는 기능은 지원 매트릭스와 `PROGRESS.md`에 미검증으로 남긴다.

## 확정된 기본 결정

- acceptance 기준은 현재 실행 환경에서 capability probe가 발견하는 실제 AGY·Claude·Codex 버전이다. 특정 버전 문자열을 구현에 하드코딩하지 않는다.
- probe가 provider 실행 파일 또는 plugin host를 찾지 못하면 설치 완료나 native 지원으로 승격하지 않고 `unknown` 또는 `unsupported`로 기록한다.
- 세 provider 모두 공통 계약 구현을 목표로 하지만 host가 기능을 제공하지 않는 경우 해당 기능만 `unsupported`로 남기는 것을 허용한다. 전체 완료를 주장하려면 그 사유와 증거를 매트릭스에 기록한다.
- 도구 선택은 Brain-Muscle routing이 작업 특성에 따라 권장하고, 실제 호출 여부는 host/model tool call에 맡긴다. hook은 선택을 강제하지 않고 상태와 snapshot만 연결한다.
- `apply_edits`는 모든 hunk·경로·충돌을 먼저 검증한 뒤 임시 파일을 준비한다. 여러 파일에 대한 OS 수준의 단일 원자 commit은 주장하지 않으며, commit 중 오류가 나면 이미 교체된 파일을 기록하고 가능한 범위에서 rollback한 뒤 실패 상태를 반환한다.
- 파일 편집과 검사 명령은 host의 기존 승인·권한 절차를 상속한다. 가속 계층은 자동 승인이나 권한 승격을 추가하지 않는다.
- snapshot은 경로·파일 수·최근 변경 요약·실행 스크립트 이름 등 구조 정보만 포함하고 파일 원문, 인증정보, 환경변수 값, secret-like 문자열은 제외한다. 기본 payload 상한은 1.5 KB UTF-8로 둔다.

## 접근 방식

### A. 외부 `agy-fast` MCP 연결

설치가 빠르고 upstream 업데이트를 받을 수 있지만 Brain-Muscle의 정책·guardrail 밖에 별도 실행 경계가 생기며, Codex/Claude에서 도구 사용을 보장하기 어렵다. 최종 구조로 선택하지 않는다.

### B. Brain-Muscle 내부 공통 가속 계층

`agy-fast`의 핵심 알고리즘을 기존 Node Core에 흡수하고 Brain-Muscle이 안전성·상태·정책을 소유한다. 세 provider에 같은 계약을 재사용할 수 있고 별도 상주 서버가 없지만, 각 host 연결부를 직접 구현해야 한다.

### C. B를 기반으로 provider별 1급 adapter까지 제공

B의 공통 계층 위에 AGY native plugin/MCP, Claude plugin/MCP/hook, Codex plugin/MCP/hook 경계를 각각 연결한다. host별 강제 수준은 다를 수 있으므로 capability를 분리해야 하지만, 최종 목표인 세 provider 공통 사용성과 현재 프로젝트의 provider-aware 정책을 함께 만족한다.

### 선택

C를 최종 방향으로 선택한다. 구현 순서는 B의 Core와 계약을 먼저 고정한 뒤 provider adapter를 붙인다. 이 순서가 공통 기능을 먼저 검증하면서도 AGY만 최적화된 별도 제품으로 굳어지는 것을 막는다.

## 설계

### 1. 공통 가속 계약

Core는 다음 작업을 provider와 무관한 함수/도구 계약으로 노출한다.

- `batch_search`: text, regex, glob, fuzzy, read-only git 질의를 최대 20개까지 처리한다.
- `quick_outline`: 여러 파일의 경로·심볼 개요를 반환한다.
- `read_slices`: 지정 line range 또는 심볼 본문만 읽는다.
- `apply_edits`: 최대 50개 파일의 hunk를 사전 검증하고 workspace 내부에만 적용한다. 기본은 all-or-nothing이며 명시적 `bestEffort`만 파일 단위 부분 성공을 허용한다.
- `run_checks`: 최대 12개 명령을 제한된 동시성으로 실행한다. 셸 문자열 조립이 아니라 기존 argv 기반 실행 규칙을 따른다.

모든 결과는 UTF-8 출력 상한, binary/비 UTF-8 처리, 비밀값 redaction, 취소, timeout, workspace 경계, 오류 종류를 공통 규약으로 갖는다.

### 2. 실행 경계

도구 호출은 host 세션에서 필요할 때 생성되는 stdio 실행 경계만 사용한다. TCP listen, 백그라운드 상주, 별도 API 서버는 금지한다. Core는 기존 `src/` 모듈에서 직접 호출할 수 있고, host 연결은 같은 Core를 호출하는 얇은 MCP/plugin adapter로 둔다.

### 3. Provider adapter

- **AGY**: `agy-fast`의 plugin/MCP 형식을 참고하되 Brain-Muscle Core를 실행한다. SessionStart snapshot과 routing rules를 AGY plugin 경계에 제공한다.
- **Claude**: Claude plugin의 MCP 연결과 기존 SessionStart/PostToolUse hook을 사용한다. PostToolUse는 결과 shape를 보존하고, 도구 결과 교체가 검증되지 않으면 record-only로 낮춘다.
- **Codex**: Codex plugin의 MCP 연결과 기존 lifecycle hook을 사용한다. Codex PostToolUse는 결과 교체가 아닌 feedback/record 경계로 유지한다.

각 adapter는 `probe()` 결과에 `installed`, `hostVersion`, `mcp`, `hooks`, `toolInjection`, `resultReplacement`, `status`, `evidence`를 기록한다. `status`는 `native`, `adapter`, `unsupported`, `unknown` 중 하나다.

### 4. Brain-Muscle 정책 연결

가속 도구 선택은 기존 provider/model/effort 라우팅을 변경하지 않는다. `mode`, `guardrails.max_parallel`, runtime timeout, permission policy, session/task ID를 그대로 사용한다. 단순 작업은 native host 도구를 우선하고, 반복 검색·다중 편집·복수 검사처럼 배치 이득이 확인되는 경우에만 가속 도구를 제안한다.

기존 context pipeline은 원문 보존과 SQLite 색인을 계속 담당한다. snapshot은 요약 정보일 뿐 원문 복구·handoff·resume의 근거로 사용하지 않는다.

### 5. Capability와 측정

provider별 기능 매트릭스에 다음을 기록한다.

| 기능 | AGY | Claude | Codex |
|---|---|---|---|
| 공통 가속 도구 노출 | 검증 필요 | 검증 필요 | 검증 필요 |
| SessionStart snapshot | 검증 필요 | 기존 hook과 통합 | 기존 hook과 통합 |
| tool result 교체 | 검증 필요 | 검증 필요 | 현재 record/feedback 경계 |
| 모델·effort 정책 | 기존 adapter 검증 필요 | 기존 adapter | 기존 adapter |
| quota·resume | 기존 adapter 검증 필요 | 기존 adapter | 기존 adapter |

성능 측정은 동일 repository·동일 작업을 native 경로와 가속 경로로 각각 실행하고, provider usage가 있으면 실제 usage를 기록한다. usage가 없으면 tool call 수·반환 bytes·추정 token만 별도로 표시한다.

## 단계별 구현 범위

1. capability spike: 세 host의 MCP/plugin/hook 연결과 도구 결과 수용 여부를 재현하고 매트릭스를 갱신한다.
2. Core: 공통 계약, 경로 안전성, 출력 상한, redaction, 취소·timeout, batch search/outline/slices를 구현한다.
3. 편집·검사: `apply_edits`, `run_checks`를 기존 실행·guardrail 규칙에 연결한다.
4. host adapters: AGY·Claude·Codex manifest/config/skills/rules와 capability probe를 추가한다.
5. routing/context 연결: 세션 snapshot, 도구 선택 안내, context-store usage/metrics를 연결한다.
6. acceptance: fake provider 단위·통합과 승인된 실제 host smoke를 실행하고, 미검증 항목은 완료로 표시하지 않는다.

## 완료 기준

- 세 provider에 공통 도구 계약과 설치 경로가 존재한다.
- 각 provider에서 도구가 노출되는 실제 경계와 자동 선택 가능 여부가 매트릭스에 증거와 함께 기록된다.
- workspace 밖 편집, symlink escape, 비밀값 출력, 부분 실패, timeout, 취소가 fail-closed로 처리된다.
- 기존 provider 라우팅·quota·resume·context 원문 보존이 회귀하지 않는다.
- 동일 작업의 native/가속 비교 결과가 실제 usage와 추정 지표를 구분해 기록된다.
- 별도 GUI·네트워크 서버·상주 daemon 없이 동작한다.
