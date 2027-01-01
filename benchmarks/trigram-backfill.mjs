// Usage: node benchmarks/trigram-backfill.mjs <before-package> [after-package] [samples] [alternating|before|after]
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";
const roots=[];
const count=2500,present=1250;
function seed(Type){
 const root=mkdtempSync(join(tmpdir(),"bm-backfill-bench-"));roots.push(root);mkdirSync(join(root,".git"));
 const store=new Type(root);store.ensureSession({id:"s"});
 const id=store.index("s","seed rareToken",{maintain:false}).sourceId;store.ensureTrigramIndex();
 const ins=store.db.prepare("INSERT INTO chunks(source_id,ordinal,text,byte_size,checksum) VALUES(?,?,?,?,?)");
 const add=store.db.prepare("INSERT INTO chunks_fts_trigram(text,source_id,ordinal) VALUES(?,?,?)");
 store.db.transaction(()=>{for(let i=1;i<count;i++){const text=`synthetic chunk rareToken 데이터베이스 ${i}`;ins.run(id,i,text,Buffer.byteLength(text),"synthetic")}for(const row of store.db.prepare("SELECT text,source_id,ordinal FROM chunks ORDER BY ordinal LIMIT ?").all(present))add.run(row.text,row.source_id,row.ordinal)})();
 return store;
}
const stats=a=>{const s=a.slice().sort((a,b)=>a-b);return [0.5,0.95,0.99].map(p=>+s[Math.ceil(p*s.length)-1].toFixed(3));};
const [base, candidate = ".", samples = "20", mode = "alternating"] = process.argv.slice(2);
const n=Number(samples);
if(!base || !Number.isSafeInteger(n) || n<10 || !["alternating","before","after"].includes(mode)) throw new Error("Expected baseline checkout, >=10 samples, and valid mode");
const load=async root=>(await import(pathToFileURL(resolve(root,"src/context-store.mjs")).href)).ContextStore;
const stores=mode==="before"?[seed(await load(base))]:mode==="after"?[seed(await load(candidate))]:[seed(await load(base)),seed(await load(candidate))];
try{
 const times=stores.map(()=>[]);
 for(let i=0;i<n+3;i++){
   const order=stores.length===1?[0]:i%2?[1,0]:[0,1];
   for(const j of order){
     const st=stores[j];const start=performance.now();const added=st.backfillTrigram();const end=performance.now();
     if(added!==count-present)throw Error("wrong indexed count "+added);
     if(st.db.prepare("SELECT COUNT(*) AS n FROM chunks_fts_trigram").get().n!==count)throw Error("count");
     if(i===n+2){const expected=st.db.prepare("SELECT text,source_id,ordinal FROM chunks ORDER BY ordinal").all();const actual=st.db.prepare("SELECT text,source_id,ordinal FROM chunks_fts_trigram ORDER BY ordinal").all();if(JSON.stringify(expected)!==JSON.stringify(actual))throw Error("parity");}
     if(i>=3) times[j].push(end-start);
     st.db.prepare("DELETE FROM chunks_fts_trigram WHERE ordinal >= ?").run(present);
   }
 }
 console.log(JSON.stringify({mode,samples:n,count,present,times:times.map(stats),maxRSSKiB:process.resourceUsage().maxRSS}));
} finally { for(const st of stores)st.close();for(const r of roots)rmSync(r,{recursive:true,force:true});}
