import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAccelerationCore } from "../src/acceleration-core.mjs";

test("dense search preview does not split the entire large corpus to return ten lines", () => {
  const root=mkdtempSync(join(tmpdir(),"bm-preview-"));
  try {
    const line="needle 한글 😀";
    const body=(line+"\r\n").repeat(50000);
    writeFileSync(join(root,"fixture.txt"),body);
    const original=String.prototype.split;
    let fullSplits=0;
    String.prototype.split=function(...args){
      if(String(this)===body && args[0] instanceof RegExp)fullSplits++;
      return original.apply(this,args);
    };
    let result;
    try {
      result=createAccelerationCore({cwd:root}).batchSearch({queries:[{type:"text",pattern:"needle"}]});
    } finally {String.prototype.split=original;}
    assert.equal(fullSplits,0);
    assert.equal(result.results[0].matches[0].content,Array.from({length:10},(_,i)=>`${i+1}: ${line}`).join("\n"));
  } finally {rmSync(root,{recursive:true,force:true});}
});

test("preview line numbering preserves mixed newlines, trailing empty and multiline fallback",()=>{
  const root=mkdtempSync(join(tmpdir(),"bm-preview-"));
  try{
    writeFileSync(join(root,"fixture.txt"),"first\r\nneedle\rstandalone\n\r\nlast\n");
    const core=createAccelerationCore({cwd:root});
    const find=(query)=>core.batchSearch({queries:[query]}).results[0].matches[0].content;
    assert.equal(find({type:"text",pattern:"needle"}),"2: needle\rstandalone");
    assert.equal(find({type:"regex",pattern:"^$"}),"3: \n5: ");
    assert.match(find({type:"text",pattern:"first\r\nneedle"}),/여러 줄에 걸친 일치/);
  } finally {rmSync(root,{recursive:true,force:true});}
});
