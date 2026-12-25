import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createAccelerationCore } from "../src/acceleration-core.mjs";
import { routeToolRequest } from "../src/tool-router.mjs";

function workspace(fn) {
  const root = mkdtempSync(join(tmpdir(), "bm-payload-"));
  try { return fn(root, createAccelerationCore({ cwd: root })); } finally { rmSync(root, { recursive: true, force: true }); }
}

test("검색은 매칭 줄만 line 번호와 함께 반환한다", () => workspace((root, core) => {
  writeFileSync(join(root, "a.txt"), `${"filler\n".repeat(1000)}needle here\n`, "utf8");
  const found = core.batchSearch({ queries: [{ type: "text", pattern: "needle" }, { type: "regex", pattern: "NEEDLE", flags: "gi" }] });
  for (const result of found.results) assert.deepEqual(result.matches, [{ path: "a.txt", content: "1001: needle here" }]);
}));

test("도구 응답은 같은 내용을 두 번 싣지 않고 maxChars를 지킨다", () => workspace((root, core) => {
  writeFileSync(join(root, "a.txt"), `needle ${"x".repeat(180)}\n`.repeat(200), "utf8");
  for (const response of [
    core.batchSearch({ queries: [{ type: "text", pattern: "needle" }], maxChars: 1000 }),
    core.readSlices({ slices: [{ path: "a.txt" }], maxChars: 1000 }),
  ]) {
    assert.equal(response.clipped, true);
    assert.equal(response.results, undefined);
    assert.ok(Buffer.byteLength(response.text, "utf8") <= 1000);
  }
  const small = core.readSlices({ slices: [{ path: "a.txt", endLine: 1 }] });
  assert.equal(small.text, undefined);
}));

test("ctx_execute는 signal 없이 실행되고 출력을 한 번만 반환한다", async () => {
  const routed = await routeToolRequest({ command: "node", args: ["-e", "console.log('once-marker')"] }, { cwd: process.cwd() });
  assert.equal(routed.result.status, "passed");
  assert.equal(JSON.stringify(routed).split("once-marker\\n").length - 1, 1);
});
