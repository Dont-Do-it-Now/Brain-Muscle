# Preserve Unicode at context chunk boundaries

The context store uses a maximum 12,000 UTF-16 code units per chunk. SQLite
encodes individual strings separately; splitting a valid surrogate pair across
two chunks would store two replacement characters. This changes both restored
text and the character data in the regular and trigram FTS indexes, even though
the source was valid. Move the boundary back one code unit if it bisects a
surrogate pair. The source checksum/redaction and maximum chunk limit remain
unchanged. This prevents new corruption; it cannot reconstruct text already
lost in previously stored chunks.

Actual disposable SQLite test under Node 18.20.8: original 2/4 fixture cases
passed, fixed 4/4, including two deliberately split non-BMP pairs, Korean,
ASCII controls, per-chunk byte count/checksum and both FTS copies. No existing
user database was accessed. Full suite compared to the exact previous run:
171 passed / 6 failed / 2 skipped, previous 167 passed / same 6 failures /
2 skipped. No new failures, no tests relaxed.

For a local synthetic performance sanity check only:

```sh
git show 8ea26212a402d7546340a20afbe263b6060b0b3b:src/context-store.mjs > src/.context-store-baseline.mjs
node scripts/bench-context-unicode.mjs src/.context-store-baseline.mjs
rm src/.context-store-baseline.mjs
```

In a temporary SQLite store with trigram enabled, 1,062,500 generated UTF-16
units, 10 measured pairs (2 warmup discarded), index P50/P95/P99 milliseconds:
106.990/219.331/219.331 → 87.759/186.845/186.845. This is a noisy shared
environment check, not a product speed or idle memory claim. Every candidate
restores exactly; the old implementation is not expected to preserve all
split-pair fixtures.
