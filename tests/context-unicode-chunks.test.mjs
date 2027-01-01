import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ContextStore } from "../src/context-store.mjs";
import { DEFAULT_CONFIG, writeConfig } from "../src/config.mjs";

const fixtures = [
  "a".repeat(11999) + "😀" + "b".repeat(20),
  "한".repeat(11999) + "𐐷" + "글".repeat(11999) + "😀tail",
  "x".repeat(24000),
  "한😀".repeat(7000),
];

for (const [n,text] of fixtures.entries()) {
  test(`UTF-16 chunk boundary preserves fixture ${n+1} in storage and both search indexes`, t=>{
    const root=mkdtempSync(join(tmpdir(),"bm-unicode-chunks-"));
    t.after(()=>rmSync(root,{recursive:true,force:true}));
    writeConfig({...DEFAULT_CONFIG,contextOptimization:{...DEFAULT_CONFIG.contextOptimization,storage:{...DEFAULT_CONFIG.contextOptimization.storage,minFreeDiskMiB:1,trigramIndex:true}}},"project",root);
    const store=new ContextStore(root);
    try {
      store.ensureSession({id:"synthetic-session"});
      const indexed=store.index("synthetic-session",text,{maintain:false});
      assert.equal(indexed.stored,true);
      assert.equal(store.restore(indexed.sourceId),text);
      const rows=store.db.prepare("SELECT text,byte_size,checksum,ordinal FROM chunks WHERE source_id=? ORDER BY ordinal").all(indexed.sourceId);
      assert.equal(rows.map(r=>r.text).join(""),text);
      for(const [i,row] of rows.entries()){
        assert.equal(row.ordinal,i);
        assert.ok(row.text.length<=12000);
        assert.equal(row.byte_size,Buffer.byteLength(row.text,"utf8"));
        assert.equal(row.checksum,"sha256:"+createHash("sha256").update(row.text).digest("hex"));
      }
      for(const table of ["chunks_fts","chunks_fts_trigram"]){
        const indexedText=store.db.prepare(`SELECT text FROM ${table} WHERE source_id=? ORDER BY CAST(ordinal AS INTEGER)`).all(indexed.sourceId).map(row=>row.text).join("");
        assert.equal(indexedText,text);
      }
    } finally {store.close();}
  });
}
