# Recovery object integrity when storing repeated originals

A recovery filename is the SHA-256 of its redacted UTF-8 content. Previously
an existing file with the expected byte length was treated as valid without
checking its bytes. If that file was corrupted without changing its length,
re-observing the same original never repaired it.

The store now compares an existing ordinary, unshared file with the known
redacted bytes using a bounded scratch buffer (at most 64 KiB). Matching
objects retain their identity and refresh their retention timestamp.
Mismatched objects are replaced using the existing atomic writer. A linked
cache entry is not reused or refreshed; the known data is written to the
cache path without reading or modifying the link target.

File type, link count, identity, size and timestamps are checked before
and after the read. This is not a cross-process lock: concurrent replacement
is still possible, and Windows uses the existing pathname timestamp operation
after the checks because a read-only handle may lack write-attribute access.
No general defense against all filesystem races or redirected parent
directories is claimed. Recovery reads retain their existing hash validation.

## Verification

Synthetic isolated recovery directories only. The regression covers
same-length corruption (including the final bytes past one scratch block),
correct-file identity and timestamp refresh, empty and Unicode originals,
and linked cache entries on Unix. No existing user recovery directory or
session has been read, modified or migrated.

Baseline `33c24545abe744cee4ed88bd0d9db654dcb76ec5`: new focused tests
1/3; candidate 3/3 on Linux Node 18.20.8 and 24.24.0. The full
Node 18 build check passed; the full suite with actual better-sqlite3 and
isolated synthetic home/temp roots was baseline 181 pass, 2 fail, 3 skip
(only the two new integrity regressions failed), candidate 183 pass,
0 fail, 3 platform skips. Existing stored corrupt
objects can only be repaired when the correct original is observed again.

## Healthy duplicate cost

Same synthetic filesystem and exact resulting references, 8 warmups and 100
alternating pairs per input. Each measurement includes the actual complete
`storeOriginal` call (redaction, hashing, validation and timestamp refresh).
P50/P95/P99 time in ms:

| Runtime / input | Baseline | Candidate |
|---|---:|---:|
| Node 24.24.0 / 8,460 B | 0.0962/0.2755/0.9388 | 0.1237/0.5975/1.6272 |
| Node 24.24.0 / 1,128,000 B | 17.4766/22.0537/23.2668 | 17.9666/28.9468/33.3052 |
| Node 18.20.8 / 8,460 B | 0.2148/0.5393/2.0817 | 0.2674/0.5523/1.8729 |
| Node 18.20.8 / 1,128,000 B | 18.9633/35.6074/41.4284 | 19.9521/41.5420/56.3286 |
| Node 18.20.8 repeat / 8,460 B | 0.1895/0.4532/0.6763 | 0.2414/0.5149/0.7849 |
| Node 18.20.8 repeat / 1,128,000 B | 17.2233/24.3553/67.0207 | 17.8729/28.7035/109.1823 |
| Node 18.20.8 committed runner / 8,460 B | 0.2077/0.3393/0.6474 | 0.2638/0.4527/0.5751 |
| Node 18.20.8 committed runner / 1,128,000 B | 19.3269/25.6325/32.5845 | 20.0658/31.1095/90.3241 |

The extra read is a deliberate integrity cost, not a speed improvement.
Tail latency varied in the shared synthetic environment. No full process
RSS or storage-device performance claim is made.

Reproduce with the baseline module in its own source checkout:
```sh
node scripts/bench-recovery-integrity.mjs /path/to/baseline/src/context.mjs
```
