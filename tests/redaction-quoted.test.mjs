import assert from "node:assert/strict";
import test from "node:test";
import { redact } from "../src/redact.mjs";

test("JSON secret strings with whitespace, punctuation and escaped quotes redact in full", () => {
  const input = {
    password: 'synthetic password ; } with "quoted" and \\slash',
    token: "synthetic, token\nnext line",
    api_key: "합성 비밀 값",
    ordinary: "keep this text",
    max_tokens: 500
  };
  const expected = { ...input, password: "[REDACTED]", token: "[REDACTED]", api_key: "[REDACTED]" };
  const output = redact(JSON.stringify(input));
  assert.deepEqual(JSON.parse(output), expected);
  assert.equal(redact(output), output);
});

test("quoted configuration assignments preserve surrounding text and delimiters", () => {
  const input = String.raw`API_KEY="synthetic first,second;third\" end" timeout=30
password='synthetic first\' second } third' next=ok
token="synthetic multiline
second line"`;
  const expected = `API_KEY="[REDACTED]" timeout=30
password='[REDACTED]' next=ok
token="[REDACTED]"`;
  assert.equal(redact(input), expected);
  assert.equal(redact(expected), expected);
});

test("ordinary text and established single-token matching remain unchanged", () => {
  assert.equal(redact("max_tokens: 500\npassword rejected"), "max_tokens: 500\npassword rejected");
  assert.equal(redact('{"token":"simple", "b":1}'), '{"token":"[REDACTED]", "b":1}');
  assert.equal(redact("API_KEY=abc123\nnext=value"), "API_KEY=[REDACTED]\nnext=value");
  assert.equal(redact('{"token":"", "b":1}'), '{"token":"", "b":1}');
});

test("quoted secrets stay redacted in real recovery files, context and both search indexes", async t => {
  const { mkdtempSync, readFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { ContextStore } = await import("../src/context-store.mjs");
  const { storeOriginal, recover } = await import("../src/context.mjs");
  const { DEFAULT_CONFIG, writeConfig } = await import("../src/config.mjs");
  const root = mkdtempSync(join(tmpdir(), "bm-quoted-redaction-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeConfig({
    ...DEFAULT_CONFIG,
    contextOptimization: { ...DEFAULT_CONFIG.contextOptimization,
      storage: { ...DEFAULT_CONFIG.contextOptimization.storage, minFreeDiskMiB: 1, trigramIndex: true } }
  }, "project", root);
  const text = JSON.stringify({ password: 'syntheticprivate marker tail "quoted"', Authorization: "Basic SYNTHETICprivateHeader==", Cookie: "sid=SYNTHETICprivateCookie; other=fixture", ordinary: "retaineddiagnostic" });
  const expected = JSON.stringify({ password: "[REDACTED]", Authorization: "Basic [REDACTED]", Cookie: "[REDACTED]", ordinary: "retaineddiagnostic" });
  const saved = storeOriginal(text, root);
  assert.equal(readFileSync(saved.path, "utf8"), expected);
  assert.equal(recover(saved.reference, root), expected);
  const store = new ContextStore(root);
  try {
    store.ensureSession({ id: "synthetic-session" });
    const indexed = store.index("synthetic-session", text, { label: 'token="syntheticprivate label"', maintain: false });
    assert.equal(indexed.stored, true);
    assert.equal(store.restore(indexed.sourceId), expected);
    assert.equal(store.db.prepare("SELECT label FROM sources WHERE id = ?").get(indexed.sourceId).label, 'token="[REDACTED]"');
    for (const table of ["chunks_fts", "chunks_fts_trigram"]) {
      assert.equal(store.db.prepare(`SELECT text FROM ${table} WHERE source_id = ?`).get(indexed.sourceId).text, expected);
    }
    assert.equal(store.search("syntheticprivate", "synthetic-session").length, 0);
    assert.equal(store.search("SYNTHETICprivateHeader", "synthetic-session").length, 0);
    assert.equal(store.search("SYNTHETICprivateCookie", "synthetic-session").length, 0);
    assert.equal(store.search("retaineddiagnostic", "synthetic-session").length, 1);
    const truncated = 'retainedtruncatedtext password="synthetic-truncated first synthetic-truncated tail';
    const truncatedExpected = 'retainedtruncatedtext password="[REDACTED]"';
    const truncatedSaved = storeOriginal(truncated, root);
    assert.equal(readFileSync(truncatedSaved.path, "utf8"), truncatedExpected);
    assert.equal(recover(truncatedSaved.reference, root), truncatedExpected);
    const truncatedIndexed = store.index("synthetic-session", truncated, {label: 'token="synthetic-truncated label', maintain: false});
    assert.equal(store.restore(truncatedIndexed.sourceId), truncatedExpected);
    assert.equal(store.db.prepare("SELECT label FROM sources WHERE id = ?").get(truncatedIndexed.sourceId).label, 'token="[REDACTED]"');
    for (const table of ["chunks_fts", "chunks_fts_trigram"]) {
      assert.equal(store.db.prepare(`SELECT text FROM ${table} WHERE source_id = ?`).get(truncatedIndexed.sourceId).text, truncatedExpected);
    }
    assert.equal(store.search("synthetic-truncated", "synthetic-session").length, 0);
  } finally { store.close(); }
});

test("explicit JSON Basic and short Bearer authorization headers redact in full", () => {
  const input = JSON.stringify({
    Authorization: "Basic SYNTHETICdGVzdA==", "Proxy-Authorization": "Bearer short-fixture",
    ordinary: "Basic information", "X-Authorization": "Basic public information"
  });
  const expected = JSON.stringify({
    Authorization: "Basic [REDACTED]", "Proxy-Authorization": "Bearer [REDACTED]",
    ordinary: "Basic information", "X-Authorization": "Basic public information"
  });
  assert.equal(redact(input), expected);
  assert.equal(redact(expected), expected);
  assert.doesNotThrow(() => JSON.parse(redact(input)));
});

test("raw authorization headers preserve scheme and shell delimiters", () => {
  const input = "> AUTHORIZATION: basic SYNTHETICabc==\n-H 'Proxy-Authorization: Basic SYNTHETICdef='\nAuthorization: Bearer x\nBasic information should remain";
  const expected = "> AUTHORIZATION: basic [REDACTED]\n-H 'Proxy-Authorization: Basic [REDACTED]'\nAuthorization: Bearer [REDACTED]\nBasic information should remain";
  assert.equal(redact(input), expected);
  assert.equal(redact(expected), expected);
});

test("common explicit connection-URI credentials redact while endpoints remain intact", () => {
  for (const uri of [
    "postgresql://fixture:synthetic%40value@localhost:5432/db",
    "mysql://fixture:dummy@localhost/db",
    "redis://fixture:dummy@localhost:6379",
    "mongodb+srv://fixture:dummy@localhost/db",
    "amqps://fixture:dummy@localhost/vhost",
    "https://fixture:dummy@localhost/example"
  ]) {
    const expected = uri.replace(/fixture:[^@]+@/, "[REDACTED]@");
    assert.equal(redact(uri), expected);
    assert.equal(redact(expected), expected);
  }
  assert.equal(redact("https://localhost:443/foo"), "https://localhost:443/foo");
  assert.equal(redact("postgresql://localhost:5432/db"), "postgresql://localhost:5432/db");
});

test("truncated quoted assignment cannot leak remaining credential words", () => {
  for (const input of [
    'response password="synthetic-first synthetic-tail',
    "response password='synthetic-first synthetic-tail",
    'response "token": "synthetic-first synthetic-tail',
    'response access_key="synthetic-first\nsynthetic-tail',
    'response secret="synthetic-first synthetic-tail\\',
  ]) {
    const output = redact(input);
    assert.ok(output.startsWith("response "), output);
    assert.ok(output.includes("[REDACTED]"), output);
    assert.ok(!output.includes("synthetic-"), output);
    assert.equal(redact(output), output);
  }
  assert.equal(redact('response password="complete phrase" next=visible'), 'response password="[REDACTED]" next=visible');
  const long = 'response password="' + String.raw`fixture\"`.repeat(10000) + "synthetic-tail";
  assert.equal(redact(long), 'response password="[REDACTED]"');
});
