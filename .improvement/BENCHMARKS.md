# 사이클별 벤치마크 기록

| 사이클 | 날짜 | 항목 | 변경 전 | 변경 후 | 비고 |
|---|---|---|---:|---:|---|
| Baseline | 2026-12-26 | 4.8MB 압축 함수 P50 | 51.03ms | 39.49ms | `benchmarks/RESULTS.md` 기존 실측 |
| 1~3 | 2026-12-27 | 빌드 및 전체 회귀 테스트 | 91/91 (2026-12-26) | 99/99 통과 (8.46초) | `npm run build` 통과, `improvement-cycle.test.mjs` 7종 및 Codex manifest 회귀 1종 포함 |
| 4~5 | 2026-12-27 | 빌드 및 전체 회귀 테스트 | 99/99 | 103/103 통과 (7.96초) | `npm run build` 통과, trigram 색인·소급 색인·Continuous Goal Mode 회귀 테스트 포함 |
