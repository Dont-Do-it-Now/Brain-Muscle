# Tool output budget and relevance scan

`maxChars >= 500` now includes all recovery/diagnostic markers in the UTF-16
budget. Clipped spans don't bisect surrogate pairs or duplicate a rescued
diagnostic with the head/tail. If summary overhead prevents ordinary
compression from shrinking an over-budget input, fall back to clipping the
original. Protected inputs and the existing sub-500 disabling behavior are
unchanged. The recovery handle remains required for clipped output.

The relevance filter lowercases a candidate line once, not once per intent
term, and does not scan intent terms when no session files were supplied.
Existing processor and protected-line logic is unchanged.

Reproduce in an isolated checkout:

```sh
git show bb4182b994ff4ac5df40ac1f39590662d472fb63:src/tool-compressor.mjs >/tmp/tool-compressor-baseline.mjs
node --expose-gc scripts/bench-tool-relevance.mjs /tmp/tool-compressor-baseline.mjs
```

Node 24, 50,000 generated log lines / 15,288,389 UTF-8 bytes, 24 intent terms,
22 alternating pairs with explicit GC before each run, discard first 2.
Clipping disabled to isolate relevance; every result object is exactly equal
to baseline, including all output and counters.

| Case | P50 before/after ms | P95 before/after ms | P99 before/after ms |
|---|---:|---:|---:|
| No session files | 798.062 / 59.716 | 931.519 / 98.864 | 949.592 / 98.866 |
| One synthetic session file | 790.006 / 424.641 | 883.458 / 473.436 | 885.845 / 484.094 |

Shared environment with 20 measured pairs; P99 is the highest sample, not a
general tail guarantee. No real AI session, API, usage/quota, RSS or idle CPU
measurement. Budget, Unicode, warning rescue and protected inputs have
separate regression tests.

Local verification in an exact detached baseline checkout with Node 18.20.8
and the corresponding native SQLite module: focused existing + new compressor
tests 13/13; full baseline 161 pass / 6 fail / 2 skip (169 tests), candidate
167 pass / 6 fail / 2 skip (175 tests). All six pre-existing failures have the
same names in both runs (host hook command/large-file/session behavior,
repeat-read, code outline and recovery-reference). The earlier attempt with
less than 512 MiB free on the temp filesystem also failed storage tests; both
comparison runs used an isolated workspace temp root with adequate disk space.
No test was skipped or relaxed to make the comparison pass.
