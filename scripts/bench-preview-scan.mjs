// Compare an actual previous checkout to this version using generated text only.
// node scripts/bench-preview-scan.mjs /path/to/baseline-checkout
import assert from "node:assert/strict";
import { mkdtempSync,writeFileSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join,resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createAccelerationCore as after } from "../src/acceleration-core.mjs";
if(!process.argv[2])throw new Error("Supply the baseline checkout path.");
const {createAccelerationCore:before}=await import(pathToFileURL(resolve(process.argv[2],"src/acceleration-core.mjs")));
const root=mkdtempSync(join(tmpdir(),"bm-preview-bench-"));
try{
 const fixture="needle "+("한글".repeat(10))+"\r\n";
 writeFileSync(join(root,"file.txt"),fixture.repeat(100000));
 const req={queries:[{pattern:"needle",type:"text"}],maxChars:8800};
 const old=before({cwd:root}),fixed=after({cwd:root});
 const expected=old.batchSearch(req);
 assert.deepEqual(expected,fixed.batchSearch(req));
 const samples=[[],[]];
 for(let pair=0;pair<60;pair++)for(const n of [pair%2,1-pair%2]){
  const start=performance.now();
  const result=(n?fixed:old).batchSearch(req);
  const elapsed=performance.now()-start;
  if(pair>=10)samples[n].push(elapsed);
  assert.deepEqual(result,expected);
 }
 const pct=(a,p)=>a.slice().sort((x,y)=>x-y)[Math.floor(a.length*p)].toFixed(3);
 console.log("100k lines, 50 paired measurements P50/P95/P99 ms:",samples.map(a=>[.5,.95,.99].map(p=>pct(a,p))));
}finally{rmSync(root,{recursive:true,force:true});}
