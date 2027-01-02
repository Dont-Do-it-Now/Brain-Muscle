import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { linkSync, lstatSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { storeOriginal, recover } from "../src/context.mjs";
import { redact } from "../src/redact.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "bm-recovery-integrity-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("re-observing the original repairs same-length corrupted recovery content with the same redacted reference", t => {
  const root = fixture(t);
  const original = "ordinary fixture 한글😀\nCookie: sid=synthetic-private\n" + "tail".repeat(20_000);
  const expected = redact(original);
  const first = storeOriginal(original, root);
  assert.equal(first.reference, "sha256:" + createHash("sha256").update(expected).digest("hex"));
  const wrong = Buffer.from(expected);
  wrong[wrong.length - 1] ^= 1;
  writeFileSync(first.path, wrong);
  assert.throws(() => recover(first.reference, root), /무결성/);
  const second = storeOriginal(original, root);
  assert.deepEqual(second, first);
  assert.equal(recover(second.reference, root), expected);
  assert.ok(!readFileSync(second.path, "utf8").includes("synthetic-private"));
});

test("verified correct recovery content is reused and its retention timestamp refreshed", t => {
  const root = fixture(t);
  for (const text of ["", "small fixture", "한글😀".repeat(20_000)]) {
    const first = storeOriginal(text, root);
    const then = new Date(1_700_000_000_000);
    utimesSync(first.path, then, then);
    const before = statSync(first.path, { bigint: true });
    const second = storeOriginal(text, root);
    const after = statSync(second.path, { bigint: true });
    assert.deepEqual(second, first);
    assert.equal(after.ino, before.ino);
    assert.ok(after.mtimeNs > before.mtimeNs);
    assert.equal(recover(first.reference, root), text);
  }
});

test("re-observation of a linked recovery object leaves the synthetic link target untouched", {skip: process.platform === "win32"}, t => {
  const root = fixture(t);
  for (const makeLink of [symlinkSync, linkSync]) {
    const text = "known synthetic recovery";
    const first = storeOriginal(text, root);
    const foreign = join(root, makeLink.name + ".txt");
    const sameSize = Buffer.alloc(Buffer.byteLength(text), 120);
    writeFileSync(foreign, sameSize);
    const then = new Date(1_700_000_000_000);
    utimesSync(foreign, then, then);
    unlinkSync(first.path);
    makeLink(foreign, first.path);
    const targetBefore = statSync(foreign, { bigint: true });
    const second = storeOriginal(text, root);
    assert.deepEqual(second, first);
    assert.equal(recover(first.reference, root), text);
    const targetAfter = statSync(foreign, { bigint: true });
    assert.equal(targetAfter.mtimeNs, targetBefore.mtimeNs);
    assert.deepEqual(readFileSync(foreign), sameSize);
    assert.ok(lstatSync(second.path).isFile());
    assert.equal(lstatSync(second.path).nlink, 1);
  }
});
