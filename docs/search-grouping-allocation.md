# Offline search output grouping

For ordinary search output lines, parse path/line delimiters by index
instead of materializing regex capture arrays and concatenated entries.
Preserve Windows drive-prefix backtracking, numeric-path handling and
regex behavior for unusual line separators. Groups with one match store
that string directly and allocate a list only on the second match.
Ordering, omitted counts, recovery budget, text, and metadata remain
exactly unchanged.

Actual Node 24.24, 40 alternating pairs after four warmups, exact
complete output/result object equality on every call; an additional
2,000 seeded mixtures of Windows paths, unusual separators, numeric
paths and Unicode content match the previous source exactly. Re-run
with the exact parent a3f81244f92a42c410ea0318e61bd05603cd1b3f
tool-compressor.mjs as the argument to
`node scripts/bench-search-grouping.mjs <baseline-file>`.

Second prototype timings in milliseconds (P50/P95/P99):

| Synthetic search | Old | New |
|---|---:|---:|
| 100 matches / 5 files | .149/.702/2.554 | .137/.405/.964 |
| 90k matches / 100 files | 65.435/109.032/595.811 | 50.719/75.314/84.041 |
| 90k Windows matches / 100 files | 85.163/113.054/290.770 | 66.533/88.028/94.571 |
| 90k mixed / 100 files | 59.732/114.388/345.408 | 46.698/69.961/117.197 |
| 90k matches / 90k files | 114.177/232.348/289.237 | 72.042/121.995/137.481 |

Earlier delimiter-only prototype improved medians but had noisy tails
when every file had one match; adding singleton storage reduced that
allocation overhead. Shared-host timing variance remains; no model
usage/disk/account/whole-app performance claim.

Separate 7 alternating fresh Node processes per version used identical
90,000 distinct paths, each process generated the same 4,196,673-byte
input, called GC once, then compressed it five times at 8,800 chars.
All outputs 8,706 bytes. Median process peak RSS (Linux maxRSS KiB)
267,976→198,560 (~25.9% lower, including input generation and runtime;
not a per-call allocation measurement). Tests run against synthetic
inputs only; no live sessions or provider activities.

Pinned Node 18.20.8 with actual better-sqlite3 and an isolated synthetic
fixture root: full suite 186 passed, 3 platform skips, 0 failed (three new
grouping regressions). Node 24 focused suite 9/9 and the build check pass.
A second local invocation initially lacked its ephemeral /dev/shm fixture
root and could not create test directories; recreating that isolated root
restored the same passing suite without changing tests or implementation.
