---
name: brain-muscle
description: Brain Muscle 상태, 모드, 모델 목록, 재개 설정을 공통 CLI로 조회하고 변경한다.
---

이 저장소의 Brain Muscle CLI를 사용한다. 저장소 체크아웃에서는 루트에서 실행한다. 독립 플러그인에서는 빌드 산출물이 포함된 설치된 플러그인 루트로 이동한 뒤 실행한다. Git 원격 marketplace checkout이 `dist`를 자동 생성하지는 않는다. `PLUGIN_ROOT`는 Codex hook command에 제공되는 변수이며 일반 대화형 셸에서 제공된다고 가정하지 않는다. `npm run build`가 루트 `dist`를 플러그인 `dist`로 함께 패키징한다.

```powershell
# 저장소 체크아웃
node dist/cli.js status
node dist/cli.js mode <1-5>
node dist/cli.js models
node dist/cli.js resume status
node dist/cli.js resume on|off|cancel
node dist/cli.js handoff <파일.md> --goal <목표> --next <다음 작업> [--done <완료 내용>] [--constraints <제약>]
node dist/cli.js guard
```

독립 플러그인 설치 후 플러그인 루트에서 다음처럼 실행한다.

```powershell
node dist/cli.js status
```

모드 설정은 정책 상태를 저장한다. 현재 CLI는 호스트가 이미 실행 중인 모델을 강제로 교체하거나 세션을 자동 재개하지 않는다. 지원되지 않는 기능이라고 설명하고 임의로 우회하지 않는다.

컨텍스트 handoff가 필요하면 대화에서 확인한 목표·완료·다음 작업·제약을 명시적으로 정리한 뒤 `handoff` 명령으로 저장한다. 실제 컨텍스트 사용률을 추정해 자동 전환하거나 새 세션을 만드는 동작은 수행하지 않는다. 동일한 출력 파일이 이미 있으면 기존 파일을 보존하고 저장하지 않는다.

`guard`는 모델 API를 호출하지 않고 로컬 세션 기록을 읽어 `BM_CONTEXT_THRESHOLD`(기본 80%) 도달 여부를 판단한다. Codex의 마지막 입력/window 값과 Claude transcript usage는 직전 기록 기반 근사치다. 임계치에 도달하면 `.brain-muscle/handoff-<session>.md` 초안을 만든다. Claude의 `context_window`는 statusLine stdin 전용이며 일반 `UserPromptSubmit` 훅에 포함된다고 보장되지 않는다. OpenAI 공식 Codex 플러그인 규칙상 `hooks/hooks.json`은 기본 발견되고 경로 변수는 `${PLUGIN_ROOT}`이며, lifecycle hook은 수동 설치한 Codex 데스크톱 플러그인에서 지원되고 설치 후 훅 신뢰 검토가 필요하다. Codex 훅 stdin의 `transcript_path`는 편의용 경로지만 transcript 형식 자체는 안정적인 공개 인터페이스가 아니다. 이 저장소에서는 marketplace/데스크톱 설치 후 discovery·trust·stdin 전달을 실행 검증하지 않았다. SessionStart에서 handoff를 주입하려면 `BM_HANDOFF_FILE` 또는 hook 입력의 `handoff_file`로 정확한 관리 파일을 지정해야 하며, 최신 파일을 임의로 고르지 않는다. 목표·완료·다음 작업은 자동 복원하지 않으며, 추출 문장은 제한·부분 마스킹만 적용되어 완전한 인계를 보장하지 않는다. 공통 새 세션 생성·전환도 지원하지 않는다.
Claude transcript의 임계치 판정은 `BM_CLAUDE_MODEL`과 `BM_CLAUDE_CONTEXT_WINDOW`를 명시한 경우에만 허용한다. transcript 마지막 model ID가 설정값과 정확히 다르면 비율을 계산하지 않는다. 

Claude와 Codex `SessionStart` hook은 `handoff ... --launch`가 만든 nonce metadata의 provider·realpath·세션 바인딩을 모두 통과한 handoff만 새 세션 컨텍스트에 한 번 주입한다. metadata가 없는 임의 환경변수나 hook 입력 파일은 주입하지 않는다. Claude는 예상 `--session-id`를 검증하고 Codex는 사전 세션 ID를 알 수 없어 nonce 단일 claim을 사용한다. 기본값은 새 프로세스를 실행하지 않는다.
metadata claim 후 호스트가 출력 전달에 실패하면 같은 nonce를 자동 재시도하지 않으며, claimed metadata는 중복 주입 방지를 위해 남는다. 자동 handoff 갱신은 원자적 파일 교체를 보장하지만 동시 훅의 본문 병합은 보장하지 않는다.
