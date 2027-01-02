import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
import {compressToolOutput as candidate} from "../src/tool-compressor.mjs";
if (!process.argv[2]) throw Error("Pass original tool-compressor.mjs path");
const {compressToolOutput:old}=await import(pathToFileURL(resolve(process.argv[2])).href);
function percentile(items,p){return [...items].sort((a,b)=>a-b)[Math.ceil(items.length*p)-1];}
const unique=Array.from({length:10000},(_,i)=>`src/long/project/file-${i}.ts:1:needle`);
const pairs=Array.from({length:10000},(_,i)=>[`src/long/project/file-${i}.ts:1:needle`,`src/long/project/file-${i}.ts:2:needle`]).flat();
const dense=Array.from({length:20000},(_,i)=>`src/long/project/file-${i%10}.ts:${i+1}:needle`);
for(const [name,rows,maxChars] of [["unique",unique,10000000],["pairs",pairs,10000000],["dense",dense,10000000],["clipped",pairs,8800]]){
 const input=rows.join("\n"),opts={command:"rg -n needle",maxChars};
 const expected=old(input,opts);assert.deepEqual(candidate(input,opts),expected);
 const sample=fn=>{const wall=performance.now(),cpu=process.cpuUsage();let checksum=0;for(let i=0;i<4;i++)checksum+=fn(input,opts).outputBytes;const t=process.cpuUsage(cpu);return [performance.now()-wall,(t.user+t.system)/1000,checksum]};
 for(let i=0;i<5;i++){sample(old);sample(candidate)}
 const r=[[],[]];for(let i=0;i<30;i++){const z=i%2?[sample(candidate),sample(old)]:[sample(old),sample(candidate)];const a=i%2?z[1]:z[0],b=i%2?z[0]:z[1];assert.equal(a[2],b[2]);r[0].push(a);r[1].push(b);}
 console.log(name, ...r.map(v=>[0,1].map(k=>[.5,.95,.99].map(p=>percentile(v.map(x=>x[k]),p).toFixed(3)).join("/"))));
}
