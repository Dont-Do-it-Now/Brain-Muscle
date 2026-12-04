# Brain Muscle

Claude Code와 Codex에서 공통 상태 관리와 모델 정책 조회를 제공하는 개발 중인 플러그인 패키지입니다.

## 기능

- 1~5단계 모델 정책과 현재 상태 조회(정책 조회이며 실제 호스트 모델 변경은 아님)
- Anthropic 수명주기 페이지, Codex `models_cache.json` 로컬 캐시, Antigravity 모델 페이지에서 확인 가능한 모델 목록 조회(호스트 지원·실제 적용 목록을 보장하지 않음)
- 작업 상태와 resume 설정 저장
- 명시적 handoff Markdown 생성
- Claude/Codex 세션 기록에서 확인 가능한 토큰 사용량 조회
- 임계치 도달 시 handoff를 만들고 사용자 설정을 그대로 상속한 일회성 Claude/Codex 후속 프로세스 실행 시도(자동 runner는 기본 비활성화·P0 호스트 실행 미검증)
- Claude Code 훅 및 Codex plugin skill을 통한 공통 명령 안내

## 적용 가능한 에이전트와 지원 범위

| 에이전트 | 적용 방법 | 지원 범위 |
|---|---|---|
| Claude Code | Claude plugin 또는 전역 settings hook + skill | 공통 CLI 명령 안내, 상태/handoff 훅 경로 제공(현재 호스트 실행은 P0 미검증) |
| Codex | 로컬 marketplace + plugin manifest/hook/skill | Claude와 동일한 공통 CLI·상태/handoff 경로 제공(설치·신뢰 후 호스트 실행은 P0 미검증) |

두 에이전트가 안내하는 명령은 동일하게 `node dist/cli.js`를 사용합니다. skill은 실행 방법을 안내하는 지침이므로 모델 교체, 입력 자동 압축, resume, 정책 차단을 강제로 보장하지 않습니다. 현재 capability-matrix 기준으로 Codex는 요청한 model/effort와 `turn_context` 기록의 일치만 부분 확인되었고 provider의 실제 적용 모델·effort는 미확인입니다. Claude의 실제 model/effort와 현재 plugin hook 실행도 미확인입니다.

구현된 hook/runner 소스와 fixture 실행 성공은 각 호스트의 plugin discovery·trust·현재 세션 전달을 의미하지 않습니다. Codex Stop의 handoff/완료 dispatch만 격리 P0에서 실제 JSONL로 확인되었고, 사용자 환경의 Claude·Codex hook 적용은 별도 확인이 필요합니다.

## 설치

Node.js와 npm이 필요합니다. Claude 훅은 `node` 명령과 저장소의 절대 `dist/hook.js` 경로를 settings에 기록하므로, Claude Code가 실행되는 환경의 Node.js가 PATH에 있어야 하며 저장소 위치도 유지해야 합니다.

### 빠른 설치 (소스 클론 없이)

Node.js만 있으면 됩니다. 소스를 받지 않고 한 줄로 설치합니다.

**Claude Code hook 등록**

```bash
npm install -g github:Dont-Do-it-Now/Brain-Muscle && brain-muscle
```

빌드 → 전역 설치 → `~/.claude/settings.json`에 hook 자동 등록이 순서대로 실행됩니다.

**제거**

```bash
brain-muscle --uninstall && npm uninstall -g brain-muscle
```

**Codex plugin**

Codex는 로컬 경로가 필요합니다. 전역 설치 후 경로를 등록합니다.

```bash
npm install -g github:Dont-Do-it-Now/Brain-Muscle
codex plugin marketplace add "$(npm root -g)/brain-muscle"
codex plugin add brain-muscle@brain-muscle-local
```

> 전역 설치 위치가 바뀌거나 npm을 재설치하면 `brain-muscle`을 다시 실행해 hook 경로를 갱신하세요.

### 수동 설치 (소스에서)

```bash
git clone https://github.com/Dont-Do-it-Now/Brain-Muscle brain-muscle
cd brain-muscle
npm install
node scripts/install.js        # Claude Code hook 등록
```

`npm install`이 `prepare` 스크립트로 빌드까지 자동 실행합니다. Claude plugin과 Codex marketplace 모두 빌드 후 새 산출물을 각 호스트에 반영해야 하며, marketplace 등록만으로 설치·활성화·hook 신뢰가 완료되지는 않습니다. 실제 호스트 반영은 아래 에이전트별 절차와 capability-matrix의 미검증 범위를 확인하세요.

### Claude Code

빌드 후 plugin 방식 또는 레거시 전역 hook 방식 중 하나만 사용합니다. plugin 방식은 다음처럼 새 Claude 프로세스에서 적용합니다.

```powershell
claude --plugin-dir .\plugins\brain-muscle
```

전역 settings hook이 필요할 때만 다음을 사용합니다.

```powershell
node scripts/install.js
```

두 방식을 동시에 설치하지 마세요. plugin hook의 실제 Claude 호스트 실행은 P0에서 아직 검증되지 않았습니다.

### Codex

저장소 루트에서 로컬 marketplace를 등록합니다.

```powershell
codex plugin marketplace add .
codex plugin marketplace list
codex plugin add brain-muscle@brain-muscle-local
```

그 다음 Codex Plugins Directory에서 Brain Muscle을 설치·활성화하고, 새 세션의 `/hooks`에서 현재 hook 정의를 검토·신뢰해야 합니다. `marketplace add`와 `hooks/list`는 trust를 저장하지 않으며, `--dangerously-bypass-hook-trust`는 설치 방법으로 사용하지 않습니다. 이 저장소의 Codex plugin discovery·trust·실제 lifecycle 실행은 격리 환경 일부만 확인되었고 사용자 환경에서는 미검증입니다.

## 상태 및 설정

명령은 저장소 폴더에서 실행합니다. 설치 스크립트는 `bm`을 전역 PATH에 등록하지 않습니다. Codex JSONL에서 quota/reset 필드를 정적으로 관찰할 수는 있지만 현재 플러그인이 소비하지 않으므로 최신 quota, 정확한 reset 시각, 자동 재시도 시각은 제공하지 않습니다.

```powershell
node dist/cli.js status
node dist/cli.js usage
node dist/cli.js guard
node dist/cli.js mode 3
node dist/cli.js models
node dist/cli.js resume status
node dist/cli.js resume on
node dist/cli.js resume off
node dist/cli.js help
```

`resume`은 상태값만 설정하며 종료 세션 복원이나 자동 재개를 수행하지 않습니다. `mode`와 `BM_*_MODEL`/`BM_*_EFFORT` 설정은 전달 요청값일 뿐 현재 세션의 실제 모델·effort를 바꾸거나 적용을 증명하지 않습니다. 실제 자동 handoff runner는 기본 비활성화이며 `BM_AUTO_RUNNER=1`을 명시해야 시도하지만, 전체 자동 이어가기는 아직 실행 검증되지 않았습니다.

### Codex 세션 상태 연결

추가로 transcript는 총 768KiB(앞 256KiB + 뒤 512KiB) 이내의 청크에서 완결된 JSONL 레코드만 읽으며 UTF-8/개행 경계, 관측 청크 안의 oversized line, 파일 변경 감지는 unknown/fail-closed로 처리합니다. 청크 사이 gap에서 최신 완결 `token_count`를 확인할 수 없으면 이전 기록으로 fallback하지 않고 current/total/window를 unknown으로 둡니다. 사용률은 마지막 완결 기록 기준의 근사치입니다. 청크 밖의 레코드 크기는 판단하지 않습니다. 명시된 `transcript_path`는 후보 탐색 예산과 분리하지만 동일한 단일 파일 bounded 규칙을 적용하며, incomplete EOF는 unknown입니다. 경로 미지정 재귀 탐색은 후보 수·예상 청크 읽기량·항목 수·시간 상한을 넘으면 임의 파일을 선택하지 않습니다.

Codex 상태 export는 STATUS_PROTOCOL의 OS 배타 잠금·ACL·지속 heartbeat가 실측되기 전까지 hard-disabled입니다. 프로토타입 소스는 보존하지만 Codex 훅이 새 interop 상태를 만들거나 갱신하지 않습니다. 기존 상태 파일은 삭제하지 않으며 TTL이 남아 있는 동안 CLI에 보일 수 있습니다. Codex sessions root는 절대경로인 `CODEX_HOME\sessions`를 사용하며, `CODEX_HOME`이 비어 있으면 기본 경로로 대체하지 않고 읽지 않습니다. 미설정일 때만 `%USERPROFILE%\.codex\sessions`를 사용합니다. transcript는 해당 root 내부 realpath 파일이며 실제 `session_id`와 양쪽 canonical `cwd`가 일치할 때만 bounded 범위로 읽습니다.

여러 상태가 있으면 `BM_INSTANCE_ID=<instance_id> node dist/cli.js mode <1-5>`처럼 명시적 instance를 지정해야 해당 상태의 정책을 선택할 수 있습니다. 기본 모드 상태는 `mode_explicit: false`이므로 실제 모델/effort 라우팅을 활성화하지 않습니다. Codex hook discovery, session event 계약, 실제 상태 갱신은 이 저장소에서 아직 P0 실측하지 않았습니다.

모드 설정만으로 호스트의 실제 모델이나 effort를 강제로 바꾸지는 않습니다. 입력 자동 압축과 종료 세션 복원은 지원하지 않습니다. 임계치 handoff는 현재 세션을 종료하지 않고 권한을 확대하지 않은 새 일회성 CLI 프로세스로 후속 작업을 시도합니다. 로컬 LLM 어댑터 코드는 있지만 CLI나 설치 스크립트에 연결되어 있지 않습니다.

### 임계치 자동 handoff 실행

자동 handoff 생성과 자동 새 세션 실행은 별개입니다. 자동 새 세션 runner는 안전한 후손 종료 확인 경로가 없어 기본 비활성화되어 있으며, 실제 자동 이어가기가 필요한 경우에만 호스트를 시작한 환경에 `BM_AUTO_RUNNER=1`을 설정하세요. 이 기능은 아직 실행 검증되지 않았고 전체 자동 이어가기 목표를 완전히 충족하지 않습니다.

`UserPromptSubmit` 이벤트의 원문은 자동 handoff 관리 블록에 기록되어 후속 프로세스가 읽을 수 있습니다.

runner가 시간 초과하거나 직접 CLI가 종료되어도 후손 종료 여부를 확인할 수 없으면 `run-<nonce>.json`에 불확실 상태를 남기고 immutable `runner.lock`을 자동 삭제하지 않습니다. 프로세스 목록을 확인해 실제 후손이 종료된 경우에만 사용자가 해당 잠금 파일을 삭제해야 합니다. 이 보수적 동작은 PID 재사용이나 남은 후손의 파일 수정을 새 세션이 오인하지 않게 합니다.

수동 해제는 실행 중인 `claude`, `codex`, 해당 runner와 후손이 없는 것을 먼저 확인한 뒤 작업 폴더에서 `Remove-Item -LiteralPath .brain-muscle\runner.lock`을 수행합니다. 잠금 파일을 임의로 삭제하지 마세요.

후속 프로세스의 기본 최대 실행 시간은 30분이며 `BM_RUNNER_TIMEOUT_MS`로 1분~2시간 범위에서 조정할 수 있습니다. 각 stdout/stderr 로그는 1MiB에서 잘립니다. CLI 출력에는 경로·도구 메시지 등 민감할 수 있는 값이 포함될 수 있으므로 공유 전에 직접 확인하세요.

Claude `Stop`/`UserPromptSubmit` 및 Codex `Stop`/`UserPromptSubmit` 동기 훅이 로컬 세션 기록에서 임계치(기본 80%)를 확인하면 `.brain-muscle/handoff-<session>.md`를 갱신합니다. 일회성 후속 프로세스는 `UserPromptSubmit`에서 비어 있지 않고 잘림·민감 패턴 마스킹이 없는 원문을 확보한 경우에만 시작합니다. `Stop`은 제출 원문을 제공하지 않을 수 있으므로 handoff 관찰만 수행하며 runner를 시작하지 않습니다. 원문이 불완전하거나 안전성 판정이 불확실하면 원래 입력을 통과시키고 자동 block/runner를 수행하지 않습니다. 후속 프로세스는 `claude -p` 또는 `codex exec -`만 호출하며 sandbox, approval, permission 옵션을 추가하지 않아 사용자의 설정과 권한을 그대로 상속합니다. 권한 거부·실행 파일 누락·실행 실패는 `.brain-muscle/run-<nonce>.json`과 stdout/stderr 로그에 남습니다.

훅 stdin은 1MiB로 제한하며, malformed JSON·`null`·배열·초과 입력·읽기 오류는 fail-open으로 처리합니다. 이 경우 입력의 `cwd`와 `session_id`를 검증할 수 없어 해당 호출에서는 active `runner.lock` 충돌 보호도 수행되지 않습니다. 무한 스트림을 기다리지 않기 위해 초과 입력은 즉시 종료하며, 호스트가 재호출할 때 정상 입력을 다시 전달해야 합니다.

`.brain-muscle/runner.lock`은 같은 작업 폴더의 Brain Muscle 연동 세션끼리만 배타성을 제공하는 immutable 소유권 표식입니다. 각 runner는 nonce별 handoff snapshot과 SHA-256을 lock에 바인딩하며 child는 그 snapshot만 읽습니다. Windows 파일 mode 인자만으로 ACL 보안을 보장한다고 간주하지 않습니다. 잠금이 살아 있는 동안 `UserPromptSubmit`은 원래 사용자 입력을 바꾸지 않고 공식 `decision: block`으로 새 입력을 보류합니다. 후속 프로세스가 종료되어도 후손 종료를 증명할 수 없으므로 run 상태에 불확실성을 기록하고 잠금은 자동 정리하지 않습니다. 사용자가 실제 프로세스 종료를 확인한 뒤 수동으로 삭제해야 합니다. 제3자 도구나 Brain Muscle 훅이 설치되지 않은 세션은 이 잠금 범위 밖입니다. 이 기능은 상주 데몬·서버·GUI를 만들지 않으며 기존 대화형 세션을 강제 종료하지 않습니다.

## 설치 세부사항

Node.js와 npm이 필요합니다. Claude 훅은 `node` 명령과 저장소의 절대 `dist/hook.js` 경로를 settings에 기록하므로, Claude Code가 실행되는 환경의 Node.js가 PATH에 있어야 하며 저장소 위치도 유지해야 합니다. 저장소를 이동하거나 삭제하면 등록된 경로가 유효하지 않습니다.

```powershell
npm install
npm run build
```

`npm run build`는 루트 `dist`를 만들고 같은 산출물을 `plugins/brain-muscle/dist`에도 복사합니다. 플러그인 폴더에는 ESM 실행을 위한 별도 `package.json`이 포함됩니다. 패키징 manifest가 없는 기존 `plugins/brain-muscle/dist`는 사용자 파일일 수 있으므로 빌드가 중단되며, manifest가 있는 경우 빌드가 관리한 파일만 갱신하고 나머지 파일은 삭제·덮어쓰지 않습니다. 생성된 `dist`와 manifest는 Git에서 제외되므로 생성물을 임의로 커밋하지 않습니다.

Windows native transcript reader를 패키지하려면 Visual Studio Build Tools의 `Desktop development with C++`(MSVC) 또는 LLVM `clang-cl`을 설치하고 Developer PowerShell/Prompt에서 `npm run build:windows`를 실행하세요. 이 명령은 `native/windows-transcript-reader.c`를 임시 위치에서 컴파일한 뒤 성공한 경우에만 `native/windows-transcript-reader.exe`로 교체하고, 일반 빌드와 plugin 패키징을 수행합니다. 최종 파일은 `plugins/brain-muscle/dist/native/windows-transcript-reader.exe`에 놓입니다. 컴파일러가 없거나 native 컴파일이 실패하면 이 Windows 전용 명령만 실패하고 `npm run build`의 일반 경로는 영향을 받지 않습니다. 기존 exe가 있더라도 성공 빌드의 source/exe SHA-256 metadata가 없거나 일치하지 않으면 일반 패키징에 포함하지 않습니다. `npm run build:native`만 실행해 컴파일만 할 수도 있습니다.

이 reader의 SHA-256 metadata는 성공한 로컬 빌드와 패키징 대상을 연결하는 무결성 확인일 뿐, 서명·공급망 신뢰·보안 검증을 의미하지 않습니다. 보안·배포 identity·실제 Claude host 동작이 검증되기 전까지 자동 활성화하지 않습니다. 사용량 보조 판독이 필요한 경우에만 검토된 reader 경로와 `BM_CLAUDE_NATIVE_TRANSCRIPT=1`을 명시적으로 설정하세요. 검증 metadata가 없는 일반 패키지는 native 기능을 포함하지 않고 fail-closed로 동작합니다.

Codex marketplace는 저장소 경로를 직접 참조하므로 저장소에서 빌드한 뒤 해당 marketplace/plugin을 갱신하거나 재설치해야 캐시에 새 산출물이 포함됩니다. Git 원격 marketplace가 gitignored `dist`를 자동으로 빌드하거나 생성해 주지는 않으므로, 빌드하지 않은 원격 checkout만으로 CLI가 자동 설치된다고 가정하지 마세요. 패키징이 stale 파일 때문에 중단되면 해당 파일이 생성물인지 사용자가 직접 확인·백업한 뒤 수동 정리하고 다시 빌드해야 하며, 빌드 스크립트는 파일을 자동 삭제하지 않습니다. 이 경로와 실제 캐시 반영은 아직 실행 검증하지 않았습니다.

### Claude Code

Claude는 다음 두 설치 방식 중 하나만 사용하세요. plugin-dir/Claude plugin 방식과 `node scripts/install.js` 전역 settings hook을 동시에 사용하면 같은 이벤트가 두 번 실행되어 상태 갱신·handoff runner가 중복될 수 있습니다. 새 설치는 Claude plugin 방식을 권장하며, 기존 전역 hook을 사용 중이면 plugin을 추가하기 전에 `node scripts/install.js --uninstall`로 이 프로젝트가 소유한 command만 제거하세요. 다른 hook은 삭제하지 않습니다.

빌드 후 현재 세션과 분리된 새 Claude 프로세스에서 plugin을 임시 적용하려면 다음처럼 실행합니다.

```powershell
claude --plugin-dir "E:\path\to\brain-muscle\plugins\brain-muscle"
```

기존 Claude 세션에는 plugin hook이 자동으로 소급되지 않으므로 새 세션을 시작하거나 Claude Code를 재시작하세요. `plugins/brain-muscle/dist/hook.js`가 없으면 Claude wrapper는 모델 호출을 막지 않고 fail-open 진단만 출력하므로, 먼저 루트에서 `npm run build`를 실행해 산출물을 만든 뒤 다시 적용해야 합니다. plugin hook timeout은 5초이고, 레거시 전역 `scripts/install.js` hook timeout은 3초입니다.

```powershell
node scripts/install.js
```

`%USERPROFILE%\.claude\settings.json`의 `SessionStart`, `PreToolUse`, `UserPromptSubmit`, `Stop`에 전역 command hook을 등록하는 레거시 방식입니다. plugin-dir 방식을 이미 사용 중이면 실행하지 마세요. `matcher: ""`은 전체 이벤트를 대상으로 하며, `timeout: 3`은 handler에 적용됩니다. 설치/제거는 실제 command 경로가 일치하는 Brain Muscle 항목만 대상으로 하며, 같은 그룹의 다른 hook과 그룹 metadata는 보존합니다. 훅 제거는 다음 명령입니다.

```powershell
node scripts/install.js --uninstall
```

저장소를 이동한 뒤에는 과거 절대 경로 command가 현재 설치 스크립트의 경로와 달라져 자동 제거 대상이 아닐 수 있으므로 `%USERPROFILE%\.claude\settings.json`에서 해당 항목을 직접 확인하세요. 다른 hook은 삭제하지 마세요.

소스 변경 후 Claude 훅은 `npm run build`로 `dist/hook.js`를 갱신한 뒤 다시 설치해야 합니다. Codex hook 스크립트와 CLI는 plugin 디렉터리에 패키징되므로 marketplace를 갱신·재설치해야 캐시에 반영됩니다.

이 저장소의 `.claude/skills/brain-muscle/SKILL.md`는 프로젝트 범위로 제공됩니다. 모든 프로젝트에서 사용하려면 같은 파일을 사용자 범위 `%USERPROFILE%\.claude\skills\brain-muscle\SKILL.md`에 별도로 설치하세요.

### Codex

저장소 루트에서 로컬 marketplace를 등록합니다.

```powershell
codex plugin marketplace add .
codex plugin marketplace list
```

`.agents/plugins/marketplace.json`, `plugins/brain-muscle/.codex-plugin/plugin.json`, `plugins/brain-muscle/hooks/codex-hooks.json`, `.codex/config.toml`이 포함되어 있습니다. Codex manifest가 `hooks/codex-hooks.json`을 명시적으로 가리키며, 스크립트 경로에는 `${PLUGIN_ROOT}`를 사용합니다. Claude용 `hooks/claude-hooks.json`과 혼용하지 않습니다. 라이프사이클 훅은 수동 설치된 Codex 데스크톱 플러그인에서 지원되며, 설치 후 현재 훅 정의를 검토하고 신뢰해야 실행됩니다. Codex 훅은 stdin으로 `session_id`, `transcript_path`, `cwd`, `hook_event_name`을 받으며 `transcript_path`가 있으면 해당 파일을 우선 읽습니다. 이 저장소에서는 marketplace 설치·데스크톱 수동 설치 후 hook discovery, 신뢰 승인, stdin 전달을 실행 검증하지 않았으므로 자동 실행을 보장하지 않습니다.

OpenAI 공식 문서 기준으로 로컬 marketplace 플러그인의 설치·테스트는 Codex 데스크톱 Plugins Directory에서 진행하며, CLI의 `marketplace add/list/upgrade/remove` 명령은 marketplace 등록과 관리에 사용됩니다. 저장소를 이동하면 marketplace 경로를 다시 등록해야 합니다.

`marketplace add`는 marketplace를 등록할 뿐 Brain Muscle을 설치·활성화하거나 훅을 신뢰하지 않습니다. Plugins Directory에서 Brain Muscle을 실제로 설치·활성화한 뒤 새 Codex 세션을 시작하고, 그 세션에서 `/hooks`를 열어 Brain Muscle의 현재 훅 정의를 각각 검토·신뢰해야 합니다. `/hooks`에 Brain Muscle 훅이 표시되지 않으면 플러그인이 아직 설치·활성화되지 않은 것이므로 다른 훅을 임의로 신뢰하지 마세요. manifest나 훅 파일을 변경하면 현재 hash가 바뀌어 다시 검토·신뢰해야 합니다. `codex exec`나 `hooks/list`는 trust를 저장하지 않으며, `--dangerously-bypass-hook-trust`는 설치 방법으로 사용하지 않습니다.

## 설정 세부사항

명령은 저장소 폴더에서 실행합니다. 설치 스크립트는 `bm`을 전역 PATH에 등록하지 않습니다.

```powershell
node dist/cli.js status
node dist/cli.js usage
node dist/cli.js guard
node dist/cli.js mode 3
node dist/cli.js models
node dist/cli.js resume status
node dist/cli.js resume on
node dist/cli.js resume off
node dist/cli.js help
```

`models`는 웹 페이지와 로컬 Codex 모델 캐시를 조회하므로 네트워크나 페이지 구조, 캐시 유효기간에 따라 실패할 수 있습니다. 표시된 Codex 모델은 로컬 cache 관측이며 provider의 실제 지원·적용 증거가 아닙니다. `resume`은 상태값만 설정하며 실제 자동 재개를 수행하지 않습니다.

### 모델/effort 라우팅 설정

자동 handoff runner의 모델·effort 전달은 기본적으로 꺼져 있습니다. 실제 CLI 적용을 명시적으로 시도하려면 `BM_ROUTING_APPLY=1`과 provider별 환경변수를 함께 설정해야 합니다. 설정만으로 현재 세션의 모델을 바꾸거나 실제 적용을 증명하지는 않습니다.

Claude는 명시적으로 `node dist/cli.js mode <1-5>`를 실행한 세션 상태와 runner의 세션 ID가 일치할 때만 mode 정책을 사용합니다. runner가 요청값으로 허용하는 모델은 소스의 `local-request-allowlist`인 `claude-haiku-5-5`, `claude-sonnet-4-6`, `claude-opus-5-5`이며, 이는 공식 지원 목록이나 실제 적용 증거가 아닙니다. effort는 `low`, `medium`, `high`입니다. `BM_CLAUDE_MODEL`은 transcript 사용량 측정의 모델 일치 확인과 runner 라우팅 요청에 함께 사용됩니다.

```powershell
$env:BM_ROUTING_APPLY = "1"
$env:BM_CLAUDE_MODEL = "claude-sonnet-4-6"
$env:BM_CLAUDE_EFFORT = "medium"
```

Codex runner 관련 환경변수(`BM_CODEX_MODEL`, `BM_CODEX_EFFORT`(`low`, `medium`, `high`, `xhigh`), `BM_CODEX_MODEL_TIER`, `BM_ROUTING_MODE`, `BM_CODEX_MODEL_CONFIRMED`)를 설정해도 현재는 사용되지 않습니다. Codex hook에는 정책 상태와 session ID를 안전하게 연결하는 provenance가 없어 자동 handoff의 mode/tier 라우팅을 항상 fail-closed로 거부합니다. `BM_CODEX_MODEL_CONFIRMED=1`은 사용자의 선언일 뿐 실제 모델 메타데이터 확인 증거가 아닙니다.

```powershell
# 참고용 환경변수일 뿐 현재 구현에서 Codex 자동 라우팅을 활성화하지 않습니다.
$env:BM_ROUTING_APPLY = "1"
$env:BM_CODEX_MODEL = "gpt-5.3-codex"
$env:BM_CODEX_EFFORT = "high"
$env:BM_CODEX_MODEL_TIER = "sonnet"
$env:BM_ROUTING_MODE = "3"
$env:BM_CODEX_MODEL_CONFIRMED = "1"
```

상태 파일의 `requested_model`/`requested_effort`는 전달 요청값이며, 공식 CLI 실행 결과 메타데이터를 확인하기 전 `actual_model`/`actual_effort`는 `null`입니다. actual 모델·effort를 자동 수집하는 경로는 아직 구현되지 않았고 Claude/Codex의 현재 호스트 적용도 P0 실측하지 않았습니다. 상태 연결은 이벤트 관측 후 20초 TTL을 사용하므로 지속 heartbeat가 아닙니다. 승인, sandbox, permission 설정은 변경하지 않고 사용자의 기존 설정을 상속합니다.

Claude hook은 공식 `session_id`와 현재 작업 폴더의 canonical `cwd_hash`가 함께 일치하는 상태만 사용합니다. 기존 상태나 CLI가 만든 `cwd_hash` 없는 상태는 자동 보정·임의 세션 귀속하지 않으며, hook에서 정책·컨텍스트 대상에서 제외될 수 있습니다. 세션 ID가 없는 입력은 상태 처리를 하지 않지만, 검증된 작업 폴더에서 이미 실행 중인 handoff runner가 있으면 병행 입력 충돌을 먼저 차단합니다.

`guard`는 모델 API를 호출하지 않고 로컬 세션 기록을 읽어 컨텍스트 임계치(기본 80%) 도달 여부만 판단합니다. `BM_CONTEXT_THRESHOLD=85`처럼 임계치를 바꿀 수 있습니다. 임계치에 도달하면 `.brain-muscle/handoff-<session>.md` 초안을 자동 생성합니다. Codex Stop 훅은 관리용 handoff 생성·갱신에 성공한 경우에만 공식 systemMessage 알림을 내보냅니다. 근사 사용량만으로 현재 continuation을 강제 중지하지 않으며, 사용자 파일과 충돌하면 알림도 내보내지 않습니다. 새 세션 프로세스 자체를 현재 세션으로 교체하지는 않으므로 사용자가 handoff 파일을 전달해 새 세션을 시작해야 합니다. Claude의 `context_window`는 Agent Dashboard와 같은 `statusLine` stdin에 제공되는 값이며 일반 `UserPromptSubmit` 훅에 포함된다고 보장되지 않습니다. Claude 훅은 `context_window`가 없을 때 `transcript_path`를 자동 판독하지 않습니다. Codex 공식 훅은 `transcript_path`와 `session_id`를 함께 대조하지만 transcript 형식 자체는 안정적인 공개 인터페이스가 아니므로, 기록 기반 사용률은 근사치로 취급합니다. 이 저장소의 marketplace 활성화는 아직 실행 검증하지 않았습니다. 판독과 초안 생성은 모델 API를 호출하지 않습니다.

### 컨텍스트 사용량과 handoff

Codex Stop은 격리 P0 재현에서 실제 JSONL에 반영된 handoff 생성과 completed dispatch를 확인했지만, 이는 해당 fixture/격리 환경의 증거이며 사용자 환경의 plugin 설치·신뢰·실행을 보장하지 않습니다.

Windows native transcript 보조 판독은 기본 비활성입니다. `BM_CLAUDE_NATIVE_TRANSCRIPT=1`과 검증된 reader가 함께 설정된 경우에만 시도하며, 실패하면 사용량을 unknown으로 둡니다. `UserPromptSubmit` 원문은 handoff 관리 블록에 저장될 수 있으므로 작업 폴더 접근 권한과 보존 파일을 직접 관리해야 합니다.

훅 경로에서는 임계치 도달 시 안전한 `UserPromptSubmit` 입력에 한해 자동 runner가 먼저 시도됩니다. runner가 실행되지 않거나 권한이 부족하면 `.brain-muscle/run-<nonce>.json`과 stdout/stderr 로그를 확인하고 handoff 파일을 직접 전달하세요. 기존 대화형 세션은 자동 종료·교체하지 않습니다. runner는 handoff의 시스템 소유 구조화 JSON 원문 필드를 정확히 하나 검증한 뒤 해당 관리 블록만 제거하고 child stdin에 원문을 한 번 복원합니다. 필드가 없거나 중복·유효하지 않으면 runner를 실패 처리하고 원래 세션 입력을 보존합니다. spawn 이후 실패는 자동 재입력을 보장하지 않으므로 snapshot과 run 상태를 확인해 사용자가 수동으로 이어가야 합니다.

runner가 입력을 차단한 뒤 자식 실행이 실패하면, 상태 파일의 nonce로 원문을 검증해 별도 복구 파일을 만들 수 있습니다.

```powershell
node dist/cli.js recover <nonce>
```

이 명령은 현재 작업 폴더의 `run-<nonce>.json`과 해시가 일치하는 snapshot만 읽어 `.brain-muscle/recovery-<nonce>.md`를 새로 만듭니다. 기존 파일은 덮어쓰지 않으며 `runner.lock`도 삭제하지 않습니다. 프로세스와 후손 종료를 확인한 뒤 복구 파일을 새 Claude/Codex 세션에 직접 전달하세요.

`usage`는 현재 작업 폴더와 일치하는 최신 세션 기록을 읽습니다. Codex는 sessions root의 `token_count` 레코드에서 최근 사용량, 누적 사용량, `model_context_window`를 bounded 범위로 읽습니다. 후보 수·읽기량·순회 시간 상한을 넘거나 세션 ID가 문자열이 아니면 `unknown`으로 처리합니다. 이 값은 마지막 기록 시점의 근사치입니다. Claude 훅은 `context_window`만 사용하며 `transcript_path`를 자동 판독하지 않습니다. CLI `usage`는 `BM_CLAUDE_TRANSCRIPT`와 `BM_CLAUDE_SESSION_ID`를 사용합니다. Claude transcript의 최근 assistant usage도 직전 API 호출 입력의 근사치이며, statusline의 `context_window.used_percentage`와 동일한 공식 현재 비율로 간주하지 않습니다. Claude/Codex JSONL 판독의 768KiB는 한 파일에서 읽는 앞·뒤 바이트 상한이지 전체 프로세스 메모리 상한이 아닙니다. excerpt는 길이 제한과 일부 비밀 패턴 마스킹만 적용하므로 개인정보·비밀 제거를 보장하지 않습니다. 이 경로와 자동 handoff는 P0 호스트 실측으로 검증되지 않았습니다. `BM_CLAUDE_TRANSCRIPT`가 남아 있어도 `BM_PROVIDER=codex`를 지정하면 Codex만 읽습니다. `BM_CODEX_SESSION`을 지정하면 sessions root 내부의 해당 JSONL 파일만 선택할 뿐, 그것이 현재 실행 중인 세션이라는 증명은 아닙니다.

Claude transcript만으로 임계치를 판정하려면 사용자가 실제 세션의 모델과 창 크기를 직접 지정해야 합니다. `BM_CLAUDE_MODEL`이 transcript의 마지막 model ID와 정확히 일치하고 `BM_CLAUDE_CONTEXT_WINDOW`가 양의 토큰 수일 때만 근사 비율을 계산합니다. 모델 ID가 없거나 바뀌었거나 창 크기가 없으면 사용량은 표시해도 자동 handoff 판정은 하지 않습니다.

```powershell
node dist/cli.js usage
$env:BM_PROVIDER = "claude"
$env:BM_CLAUDE_TRANSCRIPT = "C:\\path\\to\\transcript.jsonl"
$env:BM_CLAUDE_SESSION_ID = "<현재 Claude session_id>"
$env:BM_CLAUDE_MODEL = "claude-sonnet-4-6"
$env:BM_CLAUDE_CONTEXT_WINDOW = "200000"
# Claude source는 안전 라벨만 출력하며, Codex source만 bounded JSONL 파일을 가리킵니다.
node dist/cli.js usage
$env:BM_PROVIDER = "codex"
$env:BM_CODEX_SESSION = "C:\\Users\\<사용자>\\.codex\\sessions\\...\\rollout-....jsonl"
node dist/cli.js usage
```

Claude usage의 source는 안전 라벨이며 개인 transcript 절대 경로를 출력하지 않습니다. Codex usage의 source는 선택된 bounded JSONL 파일 경로입니다.

출력에는 선택된 세션 ID와 파일 경로가 포함됩니다. `BM_CODEX_SESSION`을 지정하지 않으면 현재 작업 폴더와 일치하는 파일 중 최신 파일을 선택하므로, 여러 세션이 동시에 실행 중이면 `BM_CODEX_SESSION`으로 대상 파일을 지정해야 합니다. Codex `last_token_usage.input_tokens`와 사용률은 마지막 `token_count` 기록 시점의 근사치이며, 누적 `total_token_usage.total_tokens`와 다릅니다. 값이 없는 경우 0으로 표시하지 않고 `unknown`으로 표시합니다. 측정값의 의미를 구분하며, 컨텍스트 창 크기와 사용률을 확인할 수 없는 경우 자동 임계치 판단을 하지 않습니다. 임계치 도달 시 로컬 handoff 초안을 만들지만, 대화의 목표·완료 내용·다음 작업을 자동으로 복원할 수는 없습니다. 추출 문장은 길이 제한과 일부 비밀 패턴 마스킹만 적용하므로 완전한 비밀 제거 또는 충분한 작업 인계를 보장하지 않습니다. 목표 후보·최근 진행 후보·다음 작업 확인 지침을 포함하지만 새 세션에서 원래 요구와 대조해야 합니다. SessionStart 주입은 `--launch`가 만든 nonce metadata의 provider·realpath·예상 세션을 모두 검증한 경우에만 허용합니다. metadata가 없거나 nonce/경로/provider가 일치하지 않으면 명시 파일도 모델 컨텍스트에 넣지 않습니다. Claude는 `--session-id`로 예상 ID를 검증할 수 있지만, Codex는 새 세션 ID를 사전에 알 수 없어 nonce 단일 claim만 사용한다는 한계가 있습니다. 동시 세션 때문에 최신 파일을 임의 선택하지 않습니다. 새 세션 생성·현재 세션 종료·새 세션 연결은 임계치에 따라 자동화하지 않으며, 초안을 새 세션에 전달해 이어갑니다.

```powershell
node dist/cli.js handoff .brain-muscle-handoff.md `
  --goal "작업 목표" `
  --done "완료한 내용" `
  --next "새 세션에서 이어갈 작업" `
  --constraints "반드시 지킬 제약"
```

`BM_PROVIDER=claude` 또는 `BM_PROVIDER=codex`를 지정하고 `--launch`를 붙이면 이전 세션을 resume/fork하지 않는 새 interactive 프로세스를 실행하고 `BM_HANDOFF_FILE`로 해당 파일을 바인딩합니다. Claude는 새 `--session-id`를, Codex는 현재 폴더에서 새 interactive 세션을 사용합니다. 경로와 handoff 본문은 셸 인자로 넘기지 않고 환경변수와 binding metadata로 전달합니다. Windows에서는 현재 작업 폴더를 암묵적으로 우선하지 않고 PATH/PATHEXT에서 고정된 provider의 실행 파일을 찾습니다. 허용 확장자는 `.exe`, `.com`, `.cmd`, `.bat`뿐이며, `.exe`/`.com`은 직접 실행하고 `.cmd`/`.bat` 경로에 cmd.exe 메타문자가 있으면 실행을 거부합니다. 세션 UUID 외의 사용자 입력은 명령줄에 넣지 않습니다. SessionStart 훅은 현재 작업 폴더 안의 명시된 파일만 한 번 주입합니다. 이 기능은 현재 터미널에서 새 프로세스를 실행하므로 기본 자동 실행은 하지 않으며, handoff 파일 생성 후 사용자가 명시적으로 선택해야 합니다.
`--launch`의 터미널 상속과 현재 호스트의 interactive UI 동작은 이 저장소에서 검증하지 않았습니다. 실제 실행은 사용자가 직접 확인해야 합니다.
새 프로세스 실행 파일을 찾지 못하거나 실행 준비가 실패하면 Brain Muscle이 해당 실행에서 만든 binding만 정리하고 오류를 표시합니다.

SessionStart는 metadata 검증과 handoff 파일 읽기가 성공한 뒤 binding을 claim합니다. claim 후 호스트가 컨텍스트 출력을 전달하지 못하면 같은 nonce로 자동 재시도하지 않습니다. claimed metadata는 중복 주입 방지를 위해 보존합니다. 자동 handoff 갱신은 임시 파일과 원자적 교체로 부분 파일을 막지만, 동시에 실행된 훅의 의미 있는 본문 병합까지 보장하지 않으므로 최신 writer가 관측 블록을 대체할 수 있습니다.

`--goal`과 `--next`는 필수입니다. 상태와 context 측정값은 보조 정보로만 기록되며, 측정값이 없거나 추정치인 경우 실제 사용률로 간주하지 않습니다. `BM_PROVIDER`와 `--launch`를 함께 지정한 경우에만 명시적으로 새 세션 프로세스를 실행합니다.
같은 출력 파일이 이미 있으면 기존 파일을 보존하기 위해 저장하지 않습니다. 새 파일 경로를 사용하세요.

| 모드 | 정책상 허용 티어 |
|---|---|
| 1 | local, haiku |
| 2 | haiku, sonnet |
| 3 (기본값) | haiku, sonnet, opus |
| 4 | sonnet, opus |
| 5 | sonnet, opus |

Windows 상태 파일은 `%LOCALAPPDATA%\agent-interop\v1`에 저장되고 마지막 갱신 후 20초가 지나면 만료됩니다. `BM_INSTANCE_ID`를 지정하면 해당 상태만 사용하며, ID가 없거나 만료된 경우 다른 상태로 대체하지 않고 오류를 냅니다. 환경변수가 없을 때만 유효 상태가 정확히 하나면 자동 선택하고, 여러 개면 대상 ID를 지정해야 합니다.

## 라이선스

MIT
