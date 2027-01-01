import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clipUtf8 } from "../src/acceleration-files.mjs";
import { createAccelerationCore } from "../src/acceleration-core.mjs";

test("tiny UTF-8 byte limits never emit an oversized clipping marker", () => {
  for (let limit = 0; limit < 24; limit++) {
    const result = clipUtf8("한글😀".repeat(50), limit);
    assert.equal(result.clipped, true);
    assert.equal(result.bytes, Buffer.byteLength(result.text,"utf8"));
    assert.ok(result.bytes <= limit, `limit=${limit}, bytes=${result.bytes}`);
    assert.doesNotMatch(result.text, /\uFFFD/);
  }
});
test("40 local outline items honor the requested byte budget", () => {
  const root=mkdtempSync(join(tmpdir(),"bm-budget-"));
  try {
    const paths=Array.from({length:40},(_,i)=>`fixture${i}.js`);
    for(const path of paths) writeFileSync(join(root,path),"export const synthetic = '한글😀';\n".repeat(5));
    const result=createAccelerationCore({cwd:root}).quickOutline({paths,maxChars:500});
    assert.equal(result.clipped,true);
    assert.ok(Buffer.byteLength(result.text,"utf8")<=500);
    assert.doesNotMatch(result.text,/\uFFFD/);
    assert.ok(result.text.includes('path'), "retain useful result prefix");
  } finally {rmSync(root,{recursive:true,force:true});}
});
