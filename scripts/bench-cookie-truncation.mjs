import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {redact as candidate} from '../src/redact.mjs';
const {redact:baseline}=await import(pathToFileURL(resolve(process.argv[2])).href);
const ordinary='synthetic diagnostic test line without credentials '.repeat(2000);
const cookie=JSON.stringify({Cookie:'synthetic fixture; another=synthetic',note:'ordinary'});
const complete=Array.from({length:1000},()=>cookie).join('\n');
const inputs={ordinary,complete,mentions:'cookie recipe, plain test '.repeat(3000),truncated:'{"Set-Cookie":["fixture one","'+ 'x'.repeat(100000)};
for(const [label,input] of Object.entries(inputs)){
 const expected=baseline(input);if(label==='truncated')assert.equal(candidate(input),'{"Set-Cookie":["[REDACTED]"]');else assert.equal(candidate(input),expected);
 const result=[[],[]];const loops=10;
 for(let k=-5;k<31;k++)for(const i of (k%2===0?[0,1]:[1,0])){const fn=[baseline,candidate][i];const t=performance.now();for(let j=0;j<loops;j++){const v=fn(input);if(i===0||label!=='truncated')assert.equal(v,expected);else assert.equal(v,'{"Set-Cookie":["[REDACTED]"]');}if(k>=0)result[i].push(performance.now()-t);}
 console.log(label,result.map(r=>{r.sort((a,b)=>a-b);return[r[15],r[29],r[30]].map(x=>x.toFixed(3))}));
}
