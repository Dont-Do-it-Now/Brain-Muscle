# 사용자 승인 필요 및 차단 사항 (BLOCKERS)

| ID | 항목 | 사유 | 필요한 결정 |
|---|---|---|---|
| BLK-001 | 빌드·테스트·벤치마크 명령 실행 | 전역 사용자 규칙: 빌드·배포·테스트 명령 임의 실행 금지 | 사용자가 명시적으로 실행을 요청하면 1회 실행 |
| BLK-002 | 컴팩션 뒤 상태 복원(`ctx_resume` 유사) | 사용자 입력/작업 내용 저장이 필요하여 현재 prompt 원문 비저장 정책 변경 필요 | 저장 범위 및 마스킹 정책 승인 |
| BLK-003 | `ctx_execute` 다중 언어 샌드박스 스크립트 실행 | 현재 읽기 전용 allowlist 보안 정책과 충돌 | 허용 언어·격리 수준·권한 승인 |
| BLK-004 | 미사용 호환 설정 키 정리/제거 | `input_rewrite`, `preserve_original`, `max_json_bytes` 등 기존 사용자 설정 호환성 영향 | deprecation/제거 시점 승인 |
| BLK-005 | macOS 실실행 / 실제 provider quota 소진 응답 / 전력 실측 | 현재 환경(Windows, quota 미소진)에서 재현 불가 | 해당 환경 확보 후 검증 |
| BLK-006 | Codex `/hooks` 재승인 및 AGY GitHub master 배포 | 사용자 CLI 상호작용 및 원격 push 필요 | 사용자 직접 승인/실행 |
