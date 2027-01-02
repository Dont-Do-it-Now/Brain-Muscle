import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {compressToolOutput as next} from "../src/tool-compressor.mjs";
// Supply the exact baseline tool-compressor.mjs from a disposable checkout.
if (!process.argv[2]) throw new Error("Usage: node scripts/bench-search-grouping.mjs path/to/baseline/tool-compressor.mjs");
const {compressToolOutput: old} = await import(pathToFileURL(resolve(process.argv[2])).href);
import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";
let seed=3101;const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed};
const entries=(n,files,variant)=>Array.from({length:n},(_,i)=>variant==="mixed"&&i%11===0?"diagnostic "+i:variant==="windows"?`C:\\fixture\\src\\file-${i%files}.ts:${i+1}:한글 result ${i} 😀`:`src/file-${i%files}.ts:${i+1}:synthetic result ${i}`);
for(const [n,files,variant,budget] of [[100,5,"ordinary",8800],[90000,100,"ordinary",8800],[90000,100,"windows",8800],[90000,100,"mixed",8800],[90000,90000,"ordinary",8800]]){
 const input=entries(n,files,variant).join("\n"),opt={command:"rg -n fixture",maxChars:budget};
 const expected=old(input,opt);assert.deepEqual(next(input,opt),expected);
 const fs=[old,next],times=[[],[]];for(let i=0;i<4;i++)for(const f of fs)f(input,opt);
 for(let i=0;i<40;i++)for(const j of i%2?[1,0]:[0,1]){const t=performance.now();const result=fs[j](input,opt);times[j].push(performance.now()-t);assert.deepEqual(result,expected)}
 console.log(n,files,variant,input.length,times.map(t=>{t.sort((a,b)=>a-b);return [19,37,39].map(i=>t[i].toFixed(3))}));
}
const paths=["file","C:\\dir\\file","9","123","C:","C::","A","C:123","a:wrong","C:x","한글/파일","a\rb","a\u2028b","a\u2029b","",":","a b","C:/foo"];
const texts=["","abc","hello:world","\r","a\rb","a\u2028b","x\u2029","😀","한글","123",":","\t","a\u0000b"];
const ns=["0","000","1","12","-1","+1","1.2","", "１２","1a","123456789012345678901234567890"];
for(let i=0;i<2000;i++){
 const lines=Array.from({length:1+rand()%50},()=>paths[rand()%paths.length]+":"+ns[rand()%ns.length]+":"+texts[rand()%texts.length]);
 // Ensure a mostly valid search output to exercise grouping even with odd lines.
 lines.push(...entries(200,10,"ordinary"));
 const input=(i%5===0?"\uFEFF":"")+lines.join(i%3?"\n":"\r\n"),opt={command:"rg -n search",maxChars:500+rand()%10000};
 assert.deepEqual(next(input,opt),old(input,opt));
}
console.log("2000 seeded mixed fixtures parity");
