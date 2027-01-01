import assert from "node:assert/strict";
import test from "node:test";
import { compressToolOutput } from "../src/tool-compressor.mjs";

function clipped(input, maxChars) {
  const result = compressToolOutput(input, {maxChars});
  assert.equal(result.changed, true);
  assert.equal(result.recoveryRequired, true);
  assert.ok(result.output.length <= maxChars, `length ${result.output.length} exceeds ${maxChars}`);
  assert.match(result.output, /output clipped/);
  assert.equal(Buffer.from(result.output, "utf8").toString("utf8"), result.output);
  assert.ok(result.outputBytes < result.originalBytes);
  return result.output;
}

test("strict output character budget includes recovery marker at clipping threshold", () => {
  clipped("a".repeat(501), 500);
  clipped("a".repeat(20000), 500);
});
test("clipping rescues a middle warning within the same budget", () => {
  const input = "a".repeat(500) + "\nWARNING: keep this middle diagnosis\n" + "z".repeat(500);
  assert.match(clipped(input, 500), /WARNING: keep this middle diagnosis/);
});
test("UTF-16 budget never cuts a valid emoji surrogate pair", () => {
  for(let max=500; max<=515; max++) {
    clipped("한글😀".repeat(2000) + "\nwarning: 🌕🇰🇷 중간\n" + "끝🌱".repeat(2000), max);
  }
});
test("protected input and disabled minimum budget retain their existing behavior", () => {
  const input = "a".repeat(1000);
  assert.equal(compressToolOutput(input,{protectedInput:true,maxChars:500}).output,input);
  assert.equal(compressToolOutput(input,{maxChars:499}).output,input);
});
test("context relevance still preserves file mentions, protected warnings, and source matches", () => {
  const input = ["ALPHA marker","open src/a.js","warning irrelevant","neutral","BETA marker"].join("\n");
  const out=compressToolOutput(input,{intent:"alpha beta",sessionFiles:["src/a.js"],maxChars:10000});
  // The summary is longer than tiny input, so no compression is beneficial.
  assert.equal(out.changed,false);
  const large=input+"\n"+Array.from({length:500},(_,i)=>`noise ${i}`).join("\n");
  const compact=compressToolOutput(large,{intent:"alpha beta",sessionFiles:["src/a.js"],maxChars:10000});
  for(const line of ["ALPHA marker","open src/a.js","warning irrelevant","BETA marker"])assert.ok(compact.output.includes(line));
  assert.ok(compact.omittedByReason.lowRelevance>=500);
});

test("rescued Unicode diagnostics cannot duplicate bytes and defeat clipping", () => {
  for(let max=500;max<=555;max++) {
    for(const [a,gap] of [[20,400],[50,280],[100,180],[200,100]]) {
      const input="a".repeat(gap)+"\nwarning: "+"😀".repeat(a)+"\n"+"z".repeat(90);
      if(input.length<=max) continue;
      assert.match(clipped(input,max), /warning:/);
    }
  }
});
