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

test("grouped search keeps drive-prefix backtracking and unusual separators exact", () => {
  const input = [
    "C:\\dir\\file.ts:1:one", "C:\\dir\\file.ts:2:two",
    "C:12:short", "C:13:shorter", "123:7:numeric path",
    "C:x:42:drive-path", "C:x:43:another", "file:1:normal",
    "file:2:second", "file:3:third", "file:4:line\u2028", "file:5:final"
  ].join("\n");
  const result = compressToolOutput(input, {command:"rg -n needle"});
  assert.equal(result.changed, true);
  assert.equal(result.output, [
    "123:7:numeric path", "file:4:line\u2028",
    "C:\\dir\\file.ts", "1:one", "2:two", "C", "12:short", "13:shorter",
    "C:x", "42:drive-path", "43:another", "file", "1:normal", "2:second",
    "3:third", "5:final"
  ].join("\n"));
});

test("grouped search clips complete entries with Windows and ordinary paths", () => {
  const rows=Array.from({length:1000},(_,i)=>`${i%2===0?"C:\\src\\a.ts":"src/b.ts"}:${i+1}:fixture ${i} 😀`);
  const result=compressToolOutput(rows.join("\r\n"),{command:"rg -n fixture", maxChars:500});
  assert.ok(result.changed);
  assert.ok(result.output.length<=500);
  assert.match(result.output,/\[BM\] search:/);
  assert.equal(Buffer.from(result.output,"utf8").toString("utf8"),result.output);
  assert.match(result.output,/C:\\src\\a\.ts\n1:fixture 0 😀/);
});

test("single-match groups preserve file order and exact omitted counts", () => {
  const rows=Array.from({length:100},(_,i)=>`file-${i}.ts:${i+1}:fixture message ${i}`);
  const result=compressToolOutput(rows.join("\n"),{command:"rg -n fixture",maxChars:500});
  assert.equal(result.output, [
    ...Array.from({length:12},(_,i)=>`file-${i}.ts\n${i+1}:fixture message ${i}`),
    "[BM] search: 88개 파일의 일치 88건 생략."
  ].join("\n"));
});

test("mixed command sequences do not apply one command's lossy filter to another", () => {
  const input = ["ok 1 - fixture","ok 2 - source literal","ok 3 - another source literal", "PASS unrelated file line"].join("\n");
  const mixed = compressToolOutput(input, {command:"npm test && cat fixture.txt"});
  assert.equal(mixed.processor,"generic");
  assert.equal(mixed.output,input);
  const report = compressToolOutput("index abcdef..123456 100644\nsource file\n" .repeat(80), {command:"git diff; cat manifest.txt"});
  assert.equal(report.processor,"generic");
  assert.ok(report.output.includes("index abcdef..123456 100644"));
  assert.equal(compressToolOutput(input,{command:"npm test; pnpm test"}).processor,"test");
  assert.equal(compressToolOutput(input,{command:"node -e for(let i=0;i<100;i++)console.log(i) pytest",directArgv:true}).processor,"test");
  assert.equal(compressToolOutput(input,{command:"cd src && npm test | grep fail"}).processor,"test");
  assert.equal(compressToolOutput(input,{command:"cd src && ls -la | sort; find . -name '*.mjs'"}).processor,"directory");
});

test("quoted and unquoted command arguments never select an unrelated lossy output filter", () => {
  const payload = ["ok 1 - literal document", "PASS source text", "ok 2 - ordinary content"].join("\n");
  for (const command of ['echo "npm test"', "printf 'git diff'", 'cat "npm test.txt"', 'echo npm test', 'echo "npm test; git diff"']) {
    const result = compressToolOutput(payload, {command});
    assert.equal(result.processor, "generic", command);
    assert.equal(result.output, payload, command);
  }
  assert.equal(compressToolOutput(payload, {command:'rg -n "npm test" src'}).processor, "search");
  assert.equal(compressToolOutput(payload, {command:'grep -n npm test'}).processor, "search");
  assert.equal(compressToolOutput(payload, {command:'npm test | grep "git diff"'}).processor, "test");
  assert.equal(compressToolOutput(payload, {command:'cd src && git diff | grep "npm test"'}).processor, "git");
  assert.equal(compressToolOutput(payload, {command:'ls -la | sort; find . -name "*.mjs"'}).processor, "directory");
  assert.equal(compressToolOutput(payload, {command:'CI=1 npm test'}).processor, "test");
  assert.equal(compressToolOutput(payload, {command:'env CI=1 npm test'}).processor, "test");
  assert.equal(compressToolOutput(payload, {command:'LABEL="npm test" echo fixture'}).processor, "generic");
  assert.equal(compressToolOutput(payload, {command:'echo "npm test'}).processor, "generic");
});

test("fitting grouped search builds a single ordered output array without per-group flattening", () => {
  const files=Array.from({length:1000},(_,i)=>`src/project-long-prefix/file-${i}.ts`);
  const input=["fixture header",...files.map(file=>`${file}:1:one`),...files.map(file=>`${file}:2:two`)].join("\n");
  const expected=["fixture header",...files.flatMap(file=>[file,"1:one","2:two"])].join("\n");
  let calls=0;const original=Array.prototype.flatMap;
  try {
    Array.prototype.flatMap=function(...args){calls++;return original.apply(this,args)};
    const result=compressToolOutput(input,{command:"rg -n fixture",maxChars:1000000});
    assert.equal(result.output,expected);
    assert.equal(result.changed,true);
  } finally {Array.prototype.flatMap=original;}
  assert.equal(calls,0,"whole grouped output should not allocate a second flattened array");
});
