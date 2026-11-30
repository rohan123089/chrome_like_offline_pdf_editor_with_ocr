/**
 * .kulaignore defaults and gitignore-style matching.
 * Run: node tests/kula-ignore-tests.mjs
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createNodeHarness } from "./node-harness.mjs";

const require = createRequire(import.meta.url);
const {
  isIgnored,
  shouldSkipDirName,
  loadIgnore,
  resetIgnoreCache,
  parseRules,
  isDefaultBackupName,
} = require("../electron/kulaIgnore.cjs");
const { findBrokenLinks } = require("../electron/brokenLinks.cjs");

const { test, finish, assert, assertEq } = createNodeHarness("kula-ignore");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "kula-ignore-"));
fs.mkdirSync(path.join(root, ".obsidian"));
const w = (rel, text = "x") => {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
};

try {
  resetIgnoreCache();

  await test("default patterns ignore _Backups and _backups*", () => {
    assert(isDefaultBackupName("_Backups"));
    assert(isDefaultBackupName("_backups_old"));
    assert(shouldSkipDirName("_Backups", root));
    assert(shouldSkipDirName("_backups_foo", root));
    assert(!shouldSkipDirName("Topics", root));
    assert(isIgnored(path.join(root, "_Backups", "Note.md"), root, { isDir: false }));
    assert(isIgnored(path.join(root, "Topics", "_Backups"), root, { isDir: true }));
  });

  await test(".kulaignore file overrides defaults and supports negation", () => {
    fs.writeFileSync(path.join(root, ".kulaignore"), "secret/\n!secret/keep.md\n");
    resetIgnoreCache();
    const loaded = loadIgnore(root);
    assertEq(loaded.fromFile, true);
    assert(isIgnored(path.join(root, "secret", "x.md"), root, { isDir: false }));
    // Negation of a file under an ignored dir — last matching rule wins when it matches.
    assertEq(isIgnored(path.join(root, "secret", "keep.md"), root, { isDir: false }), false);
    // Without a file, _Backups would be ignored; with a custom file that doesn't list it, not ignored by defaults.
    assertEq(isIgnored(path.join(root, "_Backups", "a.md"), root, { isDir: false }), false);
    fs.unlinkSync(path.join(root, ".kulaignore"));
    resetIgnoreCache();
  });

  await test("parseRules compiles ** and dir-only patterns", () => {
    const rules = parseRules("**/_Backups/\nfoo/*.tmp\n");
    assertEq(rules.length, 2);
    assertEq(rules[0].dirOnly, true);
  });

  await test("broken-link walk skips notes under _Backups", async () => {
    resetIgnoreCache();
    w("Topics/A.md", "See [[Missing Note]].\n");
    w("_Backups/B.md", "See [[Also Missing]].\n");
    w("Topics/Also Missing.md", "# hi\n");
    const report = await findBrokenLinks({ rootPaths: [root] }, { requireRoot: false });
    assert(report.notesScanned >= 1, `scanned ${report.notesScanned}`);
    const targets = report.broken.map((b) => b.target);
    assert(targets.includes("Missing Note"), targets.join(","));
    assert(!targets.includes("Also Missing"), "backup note should not be scanned");
    const notes = report.broken.map((b) => b.note);
    assert(!notes.some((n) => /_Backups/i.test(n)), notes.join(","));
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

finish();
