import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createAccelerationCore } from "../src/acceleration-core.mjs";

test("workspace core는 검색과 지정 범위 읽기를 수행한다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-accel-"));
  try {
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "main.mjs"), "export function main() { return 1; }\n두번째 줄\n", "utf8");
    const core = createAccelerationCore({ cwd: root });
    assert.equal(core.batchSearch({ queries: [{ type: "text", pattern: "main", path: "src" }] }).results[0].matches.length, 1);
    assert.match(core.readSlices({ slices: [{ path: "src/main.mjs", startLine: 1, endLine: 1 }] }).results[0].content, /main/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("편집은 target을 사전 검증하고 workspace 밖을 거부한다", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-accel-"));
  try {
    writeFileSync(join(root, "a.txt"), "old", "utf8");
    const core = createAccelerationCore({ cwd: root });
    assert.equal(core.applyEdits({ edits: [{ path: "a.txt", hunks: [{ target: "old", replacement: "new" }] }] }).status, "applied");
    assert.equal(readFileSync(join(root, "a.txt"), "utf8"), "new");
    assert.throws(() => core.applyEdits({ edits: [{ path: "../outside.txt", hunks: [{ target: "x", replacement: "y" }] }] }), /workspace/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
