// Usage: node benchmarks/group-search-compare.mjs <before-package> [after-package] [samples]
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [before, after = ".", count = "100"] = process.argv.slice(2);
const n = Number(count);
if (!before || !Number.isInteger(n) || n < 10) throw new Error("Expected baseline path and >=10 samples.");
const load = async (root) => (await import(pathToFileURL(resolve(root, "src/tool-compressor.mjs")).href)).compressToolOutput;
const fns = await Promise.all([load(before), load(after)]);
const manyMatches = Array.from({ length: 90000 }, (_, i) => `/work/project/long-folder/src/module${i % 150}.ts:${i + 1}:match ${"x".repeat(42)}`).join("\n");
const manyFiles = Array.from({ length: 90000 }, (_, i) => i % 20 === 0
  ? `note: no file ${i}`
  : `C:\\work\\한글\\src\\file${Math.floor(i / 3)}.ts:${i + 1}:😀 ${"x".repeat(24)}`).join("\r\n");
const fits = Array.from({ length: 300 }, (_, i) => `/work/project/src/very-long-folder/module${i % 12}.ts:${i + 1}:match ${"x".repeat(12)}`).join("\n");
const cases = [
  ["clipped many matches", manyMatches, 8800],
  ["clipped many files", manyFiles, 8800],
  ["fits budget", fits, 40000],
];
const summary = (values) => {
  values.sort((a, b) => a - b);
  return [0.5, 0.95, 0.99].map((p) => values[Math.ceil(values.length * p) - 1].toFixed(3)).join("/");
};
for (const [name, input, maxChars] of cases) {
  const options = { command: "rg match", maxChars };
  assert.deepEqual(fns[1](input, options), fns[0](input, options));
  for (let i = 0; i < 8; i++) for (const fn of fns) fn(input, options);
  const samples = [[], []];
  const cpu = [[], []];
  for (let i = 0; i < n; i++) for (let k = 0; k < 2; k++) {
    const x = (i + k) % 2;
    const started = performance.now();
    const usage = process.cpuUsage();
    fns[x](input, options);
    const delta = process.cpuUsage(usage);
    samples[x].push(performance.now() - started);
    cpu[x].push((delta.user + delta.system) / 1000);
  }
  console.log(name, Buffer.byteLength(input), "wall ms base→candidate P50/P95/P99", summary(samples[0]), "→", summary(samples[1]), "CPU ms base→candidate", summary(cpu[0]), "→", summary(cpu[1]));
}

let seed = 0x5bd1e995;
const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
const paths = ["/long/source/한글.ts", "C:\\long\\path\\file.ts", "x.js", "123", "a:bad", "😀.ts"];
for (let i = 0; i < 500; i++) {
  const lines = [];
  for (let j = 0; j < 120; j++) {
    const path = paths[next() % paths.length];
    const message = ["😀", "x".repeat(next() % 100), "한글", "another:colon", " "][next() % 5];
    lines.push(next() % 9 === 0 ? "misc output" : `${path}:${next() % 300}:${message}`);
  }
  const input = lines.join(i % 2 === 0 ? "\n" : "\r\n");
  const opts = { command: "rg match", maxChars: [0, 499, 500, 8800, 1e6, Infinity, 500.5][i % 7], protectedInput: i % 13 === 0 };
  assert.deepEqual(fns[1](input, opts), fns[0](input, opts));
}
console.log("500 deterministic grouped/fallback differential cases: identical");
