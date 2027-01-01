import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, lstatSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { replaceFile } from "../src/atomic.mjs";

// The first candidate is deliberately preoccupied; preserve it and select a new name.
test("replaceFile never overwrites or removes a pre-existing temporary file", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-atomic-"));
  try {
    const target = join(root, "state");
    const collision = `${target}.${process.pid}.1.tmp`;
    writeFileSync(target, "old");
    writeFileSync(collision, "unrelated");
    replaceFile(target, "new");
    assert.equal(readFileSync(target, "utf8"), "new");
    assert.equal(readFileSync(collision, "utf8"), "unrelated");
    assert.deepEqual(readdirSync(root).sort(), ["state", collision.split(/[\\/]/).pop()].sort());
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("replaceFile does not follow pre-existing temporary symlinks", { skip: process.platform === "win32" }, () => {
  const root = mkdtempSync(join(tmpdir(), "bm-atomic-"));
  try {
    const target = join(root, "state"), unrelated = join(root, "private");
    writeFileSync(unrelated, "keep");
    const collisions = Array.from({ length: 8 }, (_, i) => `${target}.${process.pid}.${i + 1}.tmp`);
    for (const path of collisions) symlinkSync(unrelated, path);
    replaceFile(target, "new");
    assert.equal(readFileSync(target, "utf8"), "new");
    assert.equal(readFileSync(unrelated, "utf8"), "keep");
    for (const path of collisions) assert.ok(lstatSync(path).isSymbolicLink());
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("failed replacement leaves unrelated temporary files untouched and removes its own", () => {
  const root = mkdtempSync(join(tmpdir(), "bm-atomic-"));
  try {
    const target = join(root, "directory");
    mkdirSync(target);
    const collisions = Array.from({ length: 20 }, (_, i) => `${target}.${process.pid}.${i + 1}.tmp`);
    for (const path of collisions) writeFileSync(path, "keep");
    assert.throws(() => replaceFile(target, "new"));
    for (const path of collisions) assert.equal(readFileSync(path, "utf8"), "keep");
    assert.equal(readdirSync(root).length, 21);
    assert.ok(lstatSync(target).isDirectory());
  } finally { rmSync(root, { recursive: true, force: true }); }
});
