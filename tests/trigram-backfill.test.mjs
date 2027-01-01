import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { ContextStore } from "../src/context-store.mjs";

const cli = resolve("src/cli.mjs");
function fixture(t, count, present = 0) {
  const root = mkdtempSync(join(tmpdir(), "bm-trigram-backfill-"));
  t.after(() => rmSync(root, {recursive:true, force:true, maxRetries:5}));
  mkdirSync(join(root, ".git"));
  const store = new ContextStore(root);
  store.ensureSession({id:"s"});
  const id = store.index("s", "seed rareToken 데이터베이스", {maintain:false}).sourceId;
  store.ensureTrigramIndex();
  const insert = store.db.prepare("INSERT INTO chunks (source_id, ordinal, text, byte_size, checksum) VALUES (?, ?, ?, ?, ?)");
  const add = store.db.prepare("INSERT INTO chunks_fts_trigram (text, source_id, ordinal) VALUES (?, ?, ?)");
  store.db.transaction(() => {
    for(let i=1;i<count;i++) {
      const text = `synthetic rareToken 데이터베이스 row ${i}`;
      insert.run(id, i, text, Buffer.byteLength(text), "synthetic");
    }
    const rows = store.db.prepare("SELECT text, source_id, ordinal FROM chunks ORDER BY ordinal LIMIT ?").all(present);
    for (const row of rows) add.run(row.text,row.source_id,row.ordinal);
  })();
  return {root, store};
}
function assertParity(store,count) {
  const expected = store.db.prepare("SELECT text,source_id,ordinal FROM chunks ORDER BY source_id,ordinal").all();
  const actual = store.db.prepare("SELECT text,source_id,ordinal FROM chunks_fts_trigram ORDER BY source_id,ordinal").all();
  assert.equal(actual.length,count);
  assert.deepEqual(actual,expected);
  assert.equal(store.searchTrigram("베이스","s",5).length,5);
}

test("CLI backfill fills only missing trigram rows and stays idempotent", t => {
  const {root,store} = fixture(t, 1000, 650);
  try {
    const run = () => {
      const r=spawnSync(process.execPath,[cli,"context","trigram","rebuild"],{cwd:root,encoding:"utf8",timeout:10000});
      assert.equal(r.status,0,r.stderr);
      return JSON.parse(r.stdout);
    };
    assert.equal(run().indexed,350);
    assert.equal(run().indexed,0);
    assertParity(store,1000);
  } finally { store.close(); }
});

test("simultaneous CLI rebuilds do not index the same chunks twice", async t => {
  const count=400;
  const {root,store}=fixture(t,count);
  try {
    // Allow concurrent readers while excluding writes. The old code chose
    // missing rows outside the write transaction, so both callers could
    // select the same work before the writer became available.
    store.db.exec("BEGIN IMMEDIATE");
    const jobs=Array.from({length:4},()=>new Promise((done,reject)=>{
      const child=spawn(process.execPath,[cli,"context","trigram","rebuild"],{cwd:root,stdio:["ignore","pipe","pipe"]});
      let stdout="",stderr="";
      child.stdout.on("data", b=>stdout+=b);
      child.stderr.on("data", b=>stderr+=b);
      child.on("error",reject);
      child.on("close", status=>done({status,stdout,stderr}));
    }));
    await new Promise(done=>setTimeout(done,700));
    store.db.exec("COMMIT");
    const results=await Promise.all(jobs);
    for(const r of results) assert.equal(r.status,0,r.stderr);
    assert.equal(results.reduce((n,r)=>n+JSON.parse(r.stdout).indexed,0),count);
    assertParity(store,count);
  } finally {
    if(store.db.inTransaction)store.db.exec("ROLLBACK");
    store.close();
  }
});

test("backfill preserves a previously indexed numeric-text ordinal", t => {
  const {store}=fixture(t, 5, 0);
  try {
    const row=store.db.prepare("SELECT text,source_id,ordinal FROM chunks ORDER BY ordinal LIMIT 1").get();
    store.db.prepare("INSERT INTO chunks_fts_trigram(text,source_id,ordinal) VALUES (?,?,?)").run(row.text,row.source_id,String(row.ordinal));
    assert.equal(store.backfillTrigram(),4);
    assert.equal(store.backfillTrigram(),0);
    assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM chunks_fts_trigram").get().n,5);
  } finally { store.close(); }
});
