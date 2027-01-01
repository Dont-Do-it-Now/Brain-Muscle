// node --expose-gc scripts/bench-tool-relevance.mjs /tmp/tool-compressor-baseline.mjs
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { compressToolOutput as after } from "../src/tool-compressor.mjs";

if (!process.argv[2]) throw new Error("Provide an original tool-compressor.mjs");
const { compressToolOutput: before } = await import(pathToFileURL(process.argv[2]).href);
const terms = Array.from({length:24},(_,i)=>`topic${String(i).padStart(2,"0")}`).join(" ");
const input = Array.from({length:50_000},(_,i)=>`${i%100===0 ? "topic05" : "ordinary"} line ${i} ${"informational text ".repeat(15)}`).join("\n");
const pct=(values,p)=>[...values].sort((a,b)=>a-b)[Math.ceil(values.length*p)-1];
for (const sessionFiles of [[],["src/fixture.mjs"]]) {
  const options={intent:terms,sessionFiles,maxChars:0};
  // Disable clipping so any filter change is observable in all returned fields.
  const expected=before(input,options);
  assert.deepEqual(after(input,options),expected);
  const samples=[[],[]];
  for(let r=0;r<22;r++) for(const n of [r%2,1-r%2]){
    global.gc?.();
    const start=performance.now();
    const result=(n?after:before)(input,options);
    const elapsed=performance.now()-start;
    assert.deepEqual(result,expected);
    if(r>=2) samples[n].push(elapsed);
  }
  console.log(JSON.stringify({hasSessionFiles:sessionFiles.length>0,size:Buffer.byteLength(input),pairs:20,
    before:[.5,.95,.99].map(p=>pct(samples[0],p)),after:[.5,.95,.99].map(p=>pct(samples[1],p))}));
}
