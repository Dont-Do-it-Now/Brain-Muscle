# Full grouped search output without flattening copies

For results within the output budget, grouped searches previously
materialized map entries, one array per file, a flattened list and a
second spread copy. The full-output helper now appends each group to the
already-owned non-match list and joins once. Clipped output continues to
use its existing bounded path, preserving complete file headers and
exact omission messages.

Node18 targeted regression: 11/12 -> 12/12, including an instrumented
full-group result with 1,000 two-hit files which previously called
Array.flatMap once and now zero times. Exact output bytes/order, processor,
omissions, and recovery metadata compared with the original.

Reproduce: node scripts/bench-grouped-output.mjs
/path/to/original/src/tool-compressor.mjs. 30 alternating paired batches,
four calls per batch after warmup, synthetic 10k unique results, 10k
two-hit files, 20k results in 10 files, and a clipped 8,800-character
control. Exact original/new result verified. Final helper on CPU 5:

| Case | Original process CPU P50/P95/P99 ms | Candidate |
|---|---:|---:|
| unique | 66.398/88.380/108.875 | 37.244/60.427/350.099 |
| pairs | 126.591/555.134/564.000 | 82.575/117.426/128.852 |
| dense | 94.006/599.760/653.537 | 72.597/194.282/206.436 |
| clipped | 77.249/125.974/388.093 | 79.676/298.890/414.472 |

A prior inline prototype also showed faster full-output medians but noisy
clipped tails. The separate helper keeps the existing clipping algorithm
unchanged. The clipped median is near parity, and tails vary materially
on this shared runner. Array removal is verified; no process-wide
allocation or native agent latency claim.
