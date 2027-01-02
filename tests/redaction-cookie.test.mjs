import assert from "node:assert/strict";
import test from "node:test";
import { redact } from "../src/redact.mjs";

test("explicit JSON cookie headers redact all values without damaging the surrounding object", () => {
  const input = JSON.stringify({
    Cookie: 'session=fixture first; preferences="synthetic quote"; other=fixture',
    "Set-Cookie": "id=fixture; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly",
    "X-Cookie": "public metadata",
    ordinary: "cookie recipe"
  });
  const expected = JSON.stringify({
    Cookie: "[REDACTED]", "Set-Cookie": "[REDACTED]",
    "X-Cookie": "public metadata", ordinary: "cookie recipe"
  });
  assert.equal(redact(input), expected);
  assert.equal(redact(expected), expected);
});

test("raw header blocks and curl header arguments redact complete cookies", () => {
  const input = "> Cookie: fixture-session=abc; foo=def\n< Set-Cookie: sid=abc; Secure\r\nContent-Type: text/plain\n-H 'Cookie: sid=xyz; other=abc'\n--header=\"Set-Cookie: id=xyz; HttpOnly\"";
  const expected = "> Cookie: [REDACTED]\n< Set-Cookie: [REDACTED]\r\nContent-Type: text/plain\n-H 'Cookie: [REDACTED]'\n--header=\"Set-Cookie: [REDACTED]\"";
  assert.equal(redact(input), expected);
  assert.equal(redact(expected), expected);
});

test("non-header mentions and lookalike field names stay unchanged", () => {
  const input = 'Cookie recipe: flour\nX-Cookie: ordinary\n{"cookieCount":4,"note":"a cookie recipe","Cookie":""}\n--header "X-Cookie: ordinary"';
  assert.equal(redact(input), input);
});

test("JSON arrays of repeated cookie header values preserve array structure", () => {
  const input = JSON.stringify({"set-cookie": ["first=fixture; Secure", 'second="fixture"; HttpOnly', ""], "X-Cookie": ["keep"]});
  const expected = JSON.stringify({"set-cookie": ["[REDACTED]", "[REDACTED]", ""], "X-Cookie": ["keep"]});
  assert.equal(redact(input), expected);
  assert.equal(redact(expected), expected);
});

test("truncated explicit JSON or shell cookie headers fail closed", () => {
  const fixtures = [
    ['retained {"Cookie":"fixture session=synthetic-private tail', 'retained {"Cookie":"[REDACTED]"'],
    [String.raw`{"set-cookie":"fixture \" value trailing` + "\\", '{"set-cookie":"[REDACTED]"'],
    ["-H 'Cookie: fixture session=synthetic-private tail", "-H 'Cookie: [REDACTED]'"],
    ['--header="Set-Cookie: fixture session=synthetic-private tail', '--header="Set-Cookie: [REDACTED]"'],
    ['{"set-cookie":["fixture-one; Secure", "fixture-two tail', '{"set-cookie":["[REDACTED]"]'],
    ['{"set-cookie":["fixture-one",', '{"set-cookie":["[REDACTED]"]'],
  ];
  for(const [raw,expected] of fixtures){assert.equal(redact(raw),expected);assert.equal(redact(expected),expected);}
  assert.equal(redact('{"X-Cookie":"ordinary unterminated'), '{"X-Cookie":"ordinary unterminated');
});

test("truncated cookie payload stays out of recovery objects and both indexes", async t => {
 const { mkdtempSync,readFileSync,rmSync }=await import('node:fs');
 const { tmpdir }=await import('node:os');const { join }=await import('node:path');
 const {ContextStore}=await import('../src/context-store.mjs');
 const {storeOriginal,recover}=await import('../src/context.mjs');
 const {DEFAULT_CONFIG,writeConfig}=await import('../src/config.mjs');
 const root=mkdtempSync(join(tmpdir(),'bm-cookie-fixture-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 writeConfig({...DEFAULT_CONFIG,contextOptimization:{...DEFAULT_CONFIG.contextOptimization,storage:{...DEFAULT_CONFIG.contextOptimization.storage,minFreeDiskMiB:1,trigramIndex:true}}},'project',root);
 const raw='retaineddiagnostic {"Set-Cookie":["sid=fixtureprivateone", "sid=fixtureprivatetwo tail';
 const expected='retaineddiagnostic {"Set-Cookie":["[REDACTED]"]';
 const saved=storeOriginal(raw,root);assert.equal(readFileSync(saved.path,'utf8'),expected);assert.equal(recover(saved.reference,root),expected);
 const store=new ContextStore(root);try{
  store.ensureSession({id:'synthetic-session'});const indexed=store.index('synthetic-session',raw,{label:'{"Cookie":"fixtureprivatelabel',maintain:false});
  assert.equal(indexed.stored,true);assert.equal(store.restore(indexed.sourceId),expected);
  assert.equal(store.db.prepare('SELECT label FROM sources WHERE id = ?').get(indexed.sourceId).label,'{"Cookie":"[REDACTED]"');
  for(const table of ['chunks_fts','chunks_fts_trigram'])assert.equal(store.db.prepare(`SELECT text FROM ${table} WHERE source_id = ?`).get(indexed.sourceId).text,expected);
  assert.equal(store.search('fixtureprivateone','synthetic-session').length,0);assert.equal(store.search('fixtureprivatetwo','synthetic-session').length,0);assert.equal(store.search('retaineddiagnostic','synthetic-session').length,1);
 }finally{store.close();}
});
