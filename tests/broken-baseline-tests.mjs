/**
 * vault_broken_links baselines / summary / movedFrom (via brokenLinks + journal files).
 * Run: node tests/broken-baseline-tests.mjs
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createNodeHarness } from "./node-harness.mjs";

const require = createRequire(import.meta.url);
const { findBrokenLinks } = require("../electron/brokenLinks.cjs");
const { resetIgnoreCache } = require("../electron/kulaIgnore.cjs");

const { test, finish, assert, assertEq } = createNodeHarness("broken-baseline");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "kula-bl-"));
fs.mkdirSync(path.join(root, ".obsidian"));
const w = (rel, text) => {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
};

try {
  resetIgnoreCache();
  w("Topics/Index.md", "See [[Gone Note]] and [[Archive/Moved.md]].\n");
  w("Elsewhere/Moved.md", "# still here\n");

  await test("movedFrom hints when basename exists elsewhere", async () => {
    const report = await findBrokenLinks({ rootPaths: [root] }, { requireRoot: false });
    const moved = report.broken.find((b) => b.target.includes("Archive/Moved"));
    assert(moved, report.broken.map((b) => b.target).join(","));
    assert(moved.movedFrom?.length, JSON.stringify(moved));
    assert(moved.movedFrom.some((m) => /Moved\.md$/i.test(m.path)));
  });

  await test("baseline file round-trip filters newly broken", async () => {
    const report1 = await findBrokenLinks({ rootPaths: [root] }, { requireRoot: false });
    const id = `bl-test`;
    const dir = path.join(root, ".journal", "broken-baselines");
    fs.mkdirSync(dir, { recursive: true });
    const keys = report1.broken.map((b) => `${b.note}\u0000${b.line}\u0000${b.raw}`);
    fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ id, keys }));

    w("Topics/Index.md", "See [[Gone Note]] and [[Archive/Moved.md]] and [[Brand New Break]].\n");
    const report2 = await findBrokenLinks({ rootPaths: [root] }, { requireRoot: false });
    const prior = new Set(keys);
    const newly = report2.broken.filter((b) => !prior.has(`${b.note}\u0000${b.line}\u0000${b.raw}`));
    assert(
      newly.some((b) => b.target === "Brand New Break"),
      newly.map((b) => b.target).join(","),
    );
    assertEq(
      newly.filter((b) => b.target === "Gone Note").length,
      0,
      "same broken link key should not count as new",
    );
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

finish();
