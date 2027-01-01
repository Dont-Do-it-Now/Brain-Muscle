// Compare exact output and latency on the same inputs without invoking an AI provider.
// Usage: node benchmarks/normalize-compare.mjs <before-package> [after-package] [samples]
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [before, after = ".", sampleCount = "60"] = process.argv.slice(2);
const n = Number(sampleCount);
if (!before || !Number.isInteger(n) || n < 10) throw new Error("Expected baseline path and >=10 samples.");
const load = async (root) => (await import(pathToFileURL(resolve(root, "src/tool-compressor.mjs")).href)).compressToolOutput;
const fns = await Promise.all([load(before), load(after)]);
const fixtures = [
  ["plain", Array.from({ length: 90000 }, (_, i) => `2026-12-25 line ${i} ${"y".repeat(30)}${i % 500 ? "" : " error"}`).join("\n")],
  ["ANSI", Array.from({ length: 90000 }, (_, i) => `2026-12-25 \x1b[32mline ${i}\x1b[0m ${"y".repeat(30)}${i % 500 ? "" : " error"} \t`).join("\r\n")],
  ["multilingual", Array.from({ length: 90000 }, (_, i) => `로그 ${i} 테스트 한글 데이터\t \u2028 ${i % 500 ? "" : " error"}`).join("\n")],
];
const options = { command: "node x", maxChars: 4000 };
const summary = (values) => {
  values.sort((a, b) => a - b);
  return [0.5, 0.95].map((p) => values[Math.ceil(values.length * p) - 1].toFixed(2)).join("/");
};
for (const [name, text] of fixtures) {
  assert.deepEqual(fns[1](text, options), fns[0](text, options));
  for (let i = 0; i < 8; i++) for (const fn of fns) fn(text, options);
  const samples = [[], []];
  for (let i = 0; i < n; i++) for (let k = 0; k < 2; k++) {
    const x = (i + k) % 2;
    const started = performance.now();
    fns[x](text, options);
    samples[x].push(performance.now() - started);
  }
  console.log(name, Buffer.byteLength(text), "base P50/P95", summary(samples[0]), "candidate P50/P95", summary(samples[1]));
}

let seed = 0x5bd1e995;
const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
const parts = ["text", "error: keep", "\r", "\n", "\t", " ", "\u001b[31m", "\u001b[0m", "\u001b[", "\u001b]other", "\u2028", "\u2029", "한글", "😀", "\uFEFF", "\x00", "PASS x", "path.ts:12:line", "\x1b[?25l"];
const commands = ["node x", "git diff", "pytest", "npm install", "eslint .", "tsc", "ls", "rg x"];
for (let i = 0; i < 500; i++) {
  const text = Array.from({ length: 80 }, () => parts[next() % parts.length]).join("");
  const opts = { command: commands[i % commands.length], maxChars: 500, protectedInput: i % 13 === 0, intent: i % 7 === 0 ? "keep text" : "", sessionFiles: ["path.ts"] };
  assert.deepEqual(fns[1](text, opts), fns[0](text, opts));
}
console.log("500 seeded cross-processor differential fixtures: identical");
