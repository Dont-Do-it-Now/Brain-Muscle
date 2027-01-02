// node scripts/bench-recovery-integrity.mjs /path/to/baseline/src/context.mjs
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";
import { storeOriginal as After, recover as recoverAfter } from "../src/context.mjs";

if (!process.argv[2]) throw new Error("Provide the baseline context module in its original source directory");
const { storeOriginal: Before, recover: recoverBefore } = await import(pathToFileURL(process.argv[2]).href);
const root = mkdtempSync(join(tmpdir(), "bm-recovery-bench-"));
try {
  const roots = [join(root, "before"), join(root, "after")];
  roots.forEach(path => mkdirSync(path));
  const fns = [Before, After];
  for (const text of [
    "ordinary synthetic recovery fixture 한글😀\n".repeat(180),
    "ordinary synthetic recovery fixture 한글😀\n".repeat(24000),
  ]) {
    const refs = fns.map((fn, i) => fn(text, roots[i]));
    assert.equal(refs[0].reference, refs[1].reference);
    for (let i = 0; i < 8; i++) {
      Before(text, roots[0]);
      After(text, roots[1]);
    }
    const timings = [[], []];
    for (let i = 0; i < 100; i++) for (const n of [i % 2, 1 - i % 2]) {
      const start = performance.now();
      const result = fns[n](text, roots[n]);
      timings[n].push(performance.now() - start);
      assert.equal(result.reference, refs[n].reference);
    }
    assert.equal(recoverBefore(refs[0].reference, roots[0]), text);
    assert.equal(recoverAfter(refs[1].reference, roots[1]), text);
    const percentiles = samples => {
      samples.sort((a, b) => a - b);
      return [.5, .95, .99].map(p => samples[Math.ceil(samples.length * p) - 1]);
    };
    console.log(JSON.stringify({ bytes: Buffer.byteLength(text), pairs: 100,
      before: percentiles(timings[0]), after: percentiles(timings[1]) }));
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
