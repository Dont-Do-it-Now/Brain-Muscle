// node scripts/bench-context-unicode.mjs src/.context-store-baseline.mjs
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { mkdtempSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { ContextStore as After } from "../src/context-store.mjs";
import { DEFAULT_CONFIG,writeConfig } from "../src/config.mjs";

if(!process.argv[2])throw new Error("Provide the original context-store module in its original source directory");
const {ContextStore:Before}=await import(pathToFileURL(process.argv[2]).href);
const text="한😀 context line\n".repeat(62500);
const samples=[[],[]];
const pct=(a,p)=>[...a].sort((x,y)=>x-y)[Math.ceil(a.length*p)-1];
for(let pair=0;pair<12;pair++){
  for(const n of [pair%2,1-pair%2]){
    const root=mkdtempSync(join(tmpdir(),"bm-unicode-bench-"));
    writeConfig({...DEFAULT_CONFIG,contextOptimization:{...DEFAULT_CONFIG.contextOptimization,storage:{...DEFAULT_CONFIG.contextOptimization.storage,minFreeDiskMiB:1,trigramIndex:true}}},"project",root);
    const store=new (n?After:Before)(root);
    try{
      store.ensureSession({id:"synthetic"});
      const t=performance.now();
      const result=store.index("synthetic",text,{maintain:false});
      const elapsed=performance.now()-t;
      assert.equal(result.stored,true);
      // Baseline may corrupt split surrogate pairs; verify candidate exactness.
      if(n)assert.equal(store.restore(result.sourceId),text);
      if(pair>=2)samples[n].push(elapsed);
    }finally {store.close();rmSync(root,{recursive:true,force:true})}
  }
}
console.log(JSON.stringify({units:text.length,pairs:10,before:[.5,.95,.99].map(p=>pct(samples[0],p)),after:[.5,.95,.99].map(p=>pct(samples[1],p))}));
