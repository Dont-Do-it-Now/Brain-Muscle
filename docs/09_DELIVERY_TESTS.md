# 배포 및 통합 검증
P0 → P1 로컬 제어/상태/정책 → P2 실제 모델 실행 → P3 context → P4 quota resume → P5 local LLM → P6 Dashboard 계약 및 배포. 단계마다 단위/통합 테스트, 실제 CLI smoke test, 지원 매트릭스 갱신. Windows/macOS/Linux에서 설치/업데이트/제거, 기존 설정 보존. 테스트는 fake provider/clock으로 재현하고 실제 호출은 사용자 승인된 계정 및 예산으로만 수행. 실제 호출 테스트 미실행 시 명시. acceptance: 토큰 소진 후 ON/OFF 무호출, 살아 있는 세션만 재개, 모델 실제 ID 확인, Low 금지 모델 차단, 압축 요구사항 보존, 미설치 Dashboard 무관, 동시 재시도 방지, 종료 후 타이머 없음. 성능: 압축 전후 동일 tokenizer, 압축 자체 비용, latency, 실패율 비교; 절감률 보장 금지. 릴리즈에는 설치법, 지원 버전, 설정, 한계, 롤백, 테스트 결과 포함.

위 목록은 acceptance 요구사항이며 구현·호스트 검증 결과가 아니다. 현재 결과는 `PROGRESS.md`에서 구분한다. 순수 함수의 단위 테스트나 과거 CLI 관측만으로 실제 Claude/Codex 호스트 acceptance를 완료로 표시하지 않는다.

## 2026-12-10 현재 검증 증거

- `npm test`: 24/24 통과. fake provider로 Codex Brain→Claude Muscle 및 Claude Brain→Codex Muscle 양방향 교차 실행, 상태 전이, 계획 검증, lease 중복 방지, review 재작업, 취소·timeout, 프로세스 재시작 복구, quota 대기, retry job `SCHEDULED → RUNNING → COMPLETED`, usage 구조화, provider capability 필드, 종료 전 provider stream event, 한글 표시 폭, stream-json envelope를 검증했다.
- `npm run build`: 통과.
- 실제 모델 호출 없이 Codex 0.175.0 `exec --help`와 Claude Code 2.1.341 `--help`를 Windows shim 경유로 실행했다. AGY는 미설치로 SKIPPED/unsupported다.
- `claude plugin validate .`: 통과. 작성자/icon/network host 경고는 남아 있다.
- 실제 모델 적용, quota/reset API, 살아 있는 세션 resume, Claude/Codex host hook 수용, TUI resize/한글 폭 acceptance는 미검증이다. PTY 기반 Tab/Enter/Esc 상호작용은 확인했다. 미검증 항목은 완료로 표시하지 않는다.

## 2026-12-10 런타임 acceptance 추가 증거

- Codex와 Claude 인증 상태를 확인하고 최소 실제 prompt를 실행했다. Codex는 usage와 thread id를 반환했고, Claude는 `claude-sonnet-5-5`와 `effort=low`가 적용된 stream/result를 반환했다.
- Claude는 저장된 session id로 resume에 성공했다. Codex는 ephemeral 실행은 resume할 수 없음을 확인한 뒤 persistence를 켠 새 thread를 생성하고 동일 thread resume에 성공했다.
- Codex plugin을 현재 checkout의 local marketplace로 갱신한 뒤 `.bm/state`에 실제 `PreToolUse`와 모델 metadata가 기록됐다. Claude SessionStart/SessionEnd dispatch와 Windows 경로 공백 오류 수정도 확인했다.
- Claude `rate_limit_event`의 allowed 상태와 reset 시각을 parser 및 quota snapshot 경계로 보존한다. 실제 exhausted 상태는 발생하지 않았으므로 자동 quota resume 완료로 표시하지 않는다.
- `resume.enabled=true`와 reset 과거 시각을 사용하는 회귀 테스트에서 살아 있는 orchestrator의 동일 run 자동 재개를 확인했다. 실제 provider exhausted 응답 기반 재개는 아직 관측하지 않았다.
- 최종 `npm test`는 29/29 통과했고 `npm run build`도 통과했다.
- `better-sqlite3` Windows 로드, SQLite WAL, FTS5 및 `bm context doctor/stats`를 실제 실행했다. `bm context measure`는 실제 provider tokenizer가 아닌 추정 토큰 절감으로 명시한다.
- TUI는 PTY에서 한글 폭 렌더링, 저장, 종료를 확인했지만 열 크기 변경을 이 실행 환경에서 직접 주입하지 못해 resize acceptance는 미완료다.
- Claude 실제 Bash 도구의 반복 출력이 `[BM] repeated line omitted`와 복구 SHA로 교체되어 다음 모델 입력에 전달되는 PostToolUse host acceptance를 확인했다.

## 2027-01-01 원자적 저장 안전성 회귀

- 동일 PID/순번의 임시 파일이 남아 있어도 덮어쓰거나 지우지 않으며, 기존 임시 심볼릭 링크를 따라 다른 파일을 변경하지 않는다. 배타적으로 생성한 임시 파일만 실패 시 정리한다. 기존 고아 임시 파일 정리 규칙은 유지한다.
- 실제 임시 디렉터리에서 파일 충돌, 심볼릭 링크 충돌, 디렉터리로의 교체 실패 3개 회귀 테스트는 수정 전 0/3, 수정 후 3/3 통과했다. Windows에서는 권한에 따라 심볼릭 링크 검사가 생략된다.
- 동일 Linux/Node 24.24.0 환경, 동일 내용·디렉터리, 20회 예열 후 전후 교대로 200회 파일 교체 시간(ms)을 측정했다(디스크 동기화/fsync는 포함하지 않음).

| 입력 | P50 전→후 | P95 전→후 | P99 전→후 |
| --- | ---: | ---: | ---: |
| 128 B | 0.0205→0.0189 | 0.0745→0.0738 | 0.2028→0.1441 |
| 1 MiB | 0.2492→0.2477 | 0.3373→0.3246 | 0.9056→0.4922 |

최종 파일 내용은 동일했다. 안전성 수정이며 단일 합성 측정으로 속도 향상을 보장하지 않는다. 공격자가 디렉터리를 동시에 변경하는 상황 및 실제 Windows 파일시스템, 호스트 CLI는 별도 검증 대상이다.

이 실행 환경에서는 공용 임시 폴더의 상위 Git 표시 때문에 프로젝트 루트가 공용 임시 경로로 해석되었고, 기존 hook 테스트 6개(명령 필터·읽기 한도·세션 응답 압축·중복 읽기·코드 개요·Grep 복구)가 수정 전후 동일하게 실패했다. 전체 131개 기준 수정 전 120 통과/9 실패/2 건너뜀, 수정 후 123 통과/6 실패/2 건너뜀이다. 새 회귀 3개와 빌드 검사는 모두 통과했으나 전체 플랫폼 CI 확인이 필요하다.
