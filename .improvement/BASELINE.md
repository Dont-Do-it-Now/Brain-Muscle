# 기준선 (Baseline — 2026-12-27 수집)

기존 측정 문서([benchmarks/RESULTS.md](../benchmarks/RESULTS.md), [PROGRESS.md](../PROGRESS.md))를 기준으로 고정한다. 이번 세션에서는 사용자 규칙상 빌드·테스트·벤치마크 명령을 임의 실행하지 않았다.

## 저장소 상태
- 패키지 버전: `@brain-muscle/cli@0.2.4`
- 최근 커밋: `68fdb2b` (Codex 5초 hook 타임아웃 수정 및 캐시 동기화 결과 기록)
- 미추적 사용자 파일: `docs/claude-hook-pending.patch` (보존)
- 직전 검증 기록(2026-12-26): `npm run build` 통과, `npm test` 91/91 통과(실패 0).

## 성능 기준선 (2026-12-25~26, Windows 11 / i7-12700 / RAM 32GB / Node v22.20.0)
| 항목 | P50 | P95 | P99 | 최대 |
|---|---:|---:|---:|---:|
| Claude 세션 replay 총 대기(도구 12회) | 996ms | 1128ms | 1164ms | 1164ms |
| batch_search 1,900개 파일, 1건 | 116ms | 142ms | 160ms | 160ms |
| batch_search 1,900개 파일, 6건 | 183ms | 257ms | 263ms | 263ms |
| `clipUtf8` 한글 1MB | 0.38ms | 1.12ms | 1.13ms | 1.13ms |
| `bm status` | 365ms | 412ms | 412ms | 412ms |
| 4.8MB 압축 함수(2026-12-26 수정 후) | 39.49ms | 55.99ms | 68.13ms | 72.82ms |
| hook 큰 출력 축약(2026-12-26) | 59.23ms | 74.58ms | 85.22ms | 89.31ms |
| MCP 300초 유휴 CPU(5,000회 호출 후) | 109.4ms (1코어 0.0365%) | - | - | private 24.8MB |

## 알려진 잔여 격차
- macOS 실실행, 실제 provider quota 소진 응답 자동 재개, 전력 실측 미완료.
- 미사용 호환 설정 키 잔존: `input_rewrite`, `preserve_original`, `max_json_bytes`, `contextOptimization.userPrompt/toolOutput/memory`, `activeSessionProtection`, `pinExempt`.
- `recovery/` 고아 `.tmp` 파일 회수 미구현.
