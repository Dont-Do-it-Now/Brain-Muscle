# 배포 및 통합 검증
P0 → P1 로컬 제어/상태/정책 → P2 실제 모델 실행 → P3 context → P4 quota resume → P5 local LLM → P6 Dashboard 계약 및 배포. 단계마다 단위/통합 테스트, 실제 CLI smoke test, 지원 매트릭스 갱신. Windows/macOS/Linux에서 설치/업데이트/제거, 기존 설정 보존. 테스트는 fake provider/clock으로 재현하고 실제 호출은 사용자 승인된 계정 및 예산으로만 수행. 실제 호출 테스트 미실행 시 명시. acceptance: 토큰 소진 후 ON/OFF 무호출, 살아 있는 세션만 재개, 모델 실제 ID 확인, Low 금지 모델 차단, 압축 요구사항 보존, 미설치 Dashboard 무관, 동시 재시도 방지, 종료 후 타이머 없음. 성능: 압축 전후 동일 tokenizer, 압축 자체 비용, latency, 실패율 비교; 절감률 보장 금지. 릴리즈에는 설치법, 지원 버전, 설정, 한계, 롤백, 테스트 결과 포함.

위 목록은 acceptance 요구사항이며 구현·호스트 검증 결과가 아니다. 현재 결과는 `PROGRESS.md`에서 구분한다. 순수 함수의 단위 테스트나 과거 CLI 관측만으로 실제 Claude/Codex 호스트 acceptance를 완료로 표시하지 않는다.

## 2026-12-10 현재 검증 증거

- `npm test`: 24/24 통과. fake provider로 Codex Brain→Claude Muscle 및 Claude Brain→Codex Muscle 양방향 교차 실행, 상태 전이, 계획 검증, lease 중복 방지, review 재작업, 취소·timeout, 프로세스 재시작 복구, quota 대기, retry job `SCHEDULED → RUNNING → COMPLETED`, usage 구조화, provider capability 필드, 종료 전 provider stream event, 한글 표시 폭, stream-json envelope를 검증했다.
- `npm run build`: 통과.
- 실제 모델 호출 없이 Codex 0.175.0 `exec --help`와 Claude Code 2.1.341 `--help`를 Windows shim 경유로 실행했다. AGY는 미설치로 SKIPPED/unsupported다.
- `claude plugin validate .`: 통과. 작성자/icon/network host 경고는 남아 있다.
- 실제 모델 적용, quota/reset API, 살아 있는 세션 resume, Claude/Codex host hook 수용, TUI resize/한글 폭 acceptance는 미검증이다. PTY 기반 Tab/Enter/Esc 상호작용은 확인했다. 미검증 항목은 완료로 표시하지 않는다.
