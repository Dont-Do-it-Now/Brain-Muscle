import assert from "node:assert/strict";
import test from "node:test";
import { ACCELERATION_TOOLS, capabilityStatus, normalizeAccelerationRequest, providerAccelerationCapability } from "../src/acceleration-contract.mjs";

test("공통 acceleration tool 계약과 입력 상한을 보존한다", () => {
  assert.deepEqual(ACCELERATION_TOOLS, ["ctx_execute", "ctx_index", "ctx_search", "ctx_stats", "batch_search", "quick_outline", "read_slices", "apply_edits", "run_checks"]);
  assert.equal(normalizeAccelerationRequest("batch_search", { queries: [{ type: "text", pattern: "foo" }] }).queries.length, 1);
  assert.throws(() => normalizeAccelerationRequest("batch_search", { queries: [] }), /1개부터 20개/);
  assert.throws(() => normalizeAccelerationRequest("apply_edits", { edits: new Array(51).fill({}) }), /1개부터 50개/);
});

test("provider capability는 관측되지 않은 상태를 unknown으로 보존한다", () => {
  assert.equal(capabilityStatus("adapter"), "adapter");
  assert.throws(() => capabilityStatus("installed"), /알 수 없는/);
  const result = providerAccelerationCapability("codex", { version: "unknown" });
  assert.equal(result.status, "unknown");
  assert.equal(result.mcp, "unknown");
  assert.equal(result.resultReplacement, "unknown");
});
