import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inspectSetup, setup } from "../src/setup.mjs";

const CLI_PATH = fileURLToPath(new URL("../src/cli.mjs", import.meta.url));

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "bm-ux-test-"));
  try { return fn(dir); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

test("setup: --apply는 신규만 설치하고, --update는 구버전을 .bak 백업 후 갱신하며, --remove는 원본 일치만 제거한다", () => {
  withTempDir((fakeHome) => {
    const providers = [{ id: "claude", installed: true }];
    const initial = inspectSetup({ providers, home: fakeHome });
    assert.ok(initial.missingCount >= 6);

    const applied = setup({ apply: true, providers, home: fakeHome });
    assert.equal(applied.created, initial.missingCount);

    const targetFile = applied.items[0].target;
    writeFileSync(targetFile, "old custom content", "utf8");

    const checkOutdated = inspectSetup({ providers, home: fakeHome });
    assert.equal(checkOutdated.outdatedCount, 1);

    // --apply는 기존 수정 파일을 건드리지 않는다.
    const reApply = setup({ apply: true, providers, home: fakeHome });
    assert.equal(reApply.updated, 0);
    assert.equal(readFileSync(targetFile, "utf8"), "old custom content");

    // --update는 .bak 백업을 만들고 최신 원본으로 갱신한다.
    const updated = setup({ update: true, providers, home: fakeHome });
    assert.equal(updated.updated, 1);
    assert.equal(existsSync(`${targetFile}.bak`), true);
    assert.equal(readFileSync(`${targetFile}.bak`, "utf8"), "old custom content");
    assert.equal(inspectSetup({ providers, home: fakeHome }).outdatedCount, 0);

    const removed = setup({ remove: true, providers, home: fakeHome });
    assert.equal(removed.removed, initial.missingCount);
  });
});

test("CLI UX: bm help 그룹화, bm start 체크리스트, bm doctor 통합 진단, 오타 추천", () => {
  withTempDir((dir) => {
    mkdirSync(join(dir, ".bm"), { recursive: true });
    const run = (args) => execFileSync(process.execPath, [CLI_PATH, ...args], { cwd: dir, encoding: "utf8" });

    const helpOut = run(["help"]);
    assert.match(helpOut, /\[시작·진단\]/);
    assert.match(helpOut, /\[설계·실행\]/);
    assert.match(helpOut, /\[문맥·절감\]/);
    assert.match(helpOut, /\[설정·유지보수\]/);

    const startOut = run(["start"]);
    assert.match(startOut, /Brain & Muscle 시작 체크리스트/);
    assert.match(startOut, /bm doctor/);

    const doctorOut = run(["doctor"]);
    assert.match(doctorOut, /Brain & Muscle 진단/);
    assert.match(doctorOut, /Providers:/);

    let errOut = "";
    try {
      execFileSync(process.execPath, [CLI_PATH, "gril"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      errOut = String(error.stderr || "");
    }
    assert.match(errOut, /혹시 이 명령을 찾으셨나요\? bm grill/);
  });
});
