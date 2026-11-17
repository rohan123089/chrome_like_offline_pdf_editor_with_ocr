/**
 * Backlinks to a note or PDF (electron/backlinks.cjs).
 * Run: node tests/backlinks-tests.mjs
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createNodeHarness } from "./node-harness.mjs";

const require = createRequire(import.meta.url);
const { findBacklinks } = require("../electron/backlinks.cjs");
const { test, finish, assertEq } = createNodeHarness("backlinks");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "kula-backlinks-"));
const w = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};
const opts = { requireRoot: false };

try {
  fs.mkdirSync(path.join(root, ".obsidian"));
  w("Topics/Renal.md", "# Renal\n");
  w("Lectures/Lec 5.pdf", "%PDF");
  w("A.md", "Intro\nSee [[Renal]] and [[Renal#GFR|gfr]].\n| t |\n|---|\n| [[Renal\\|r]] |\n");
  w("B.md", "Slides: [[Lec 5.pdf#page=12]]\nmd [x](Topics/Renal.md)\n`[[Renal]]` in code\n");
  w("C.md", "Nothing here about [[Renal Failure]].\n");

  await test("notes linking to a note: lines, context, tables, markdown links; not code or other names", async () => {
    const res = await findBacklinks({ rootPaths: [root], targetPath: path.join(root, "Topics", "Renal.md") }, opts);
    assertEq(res.total, 4);
    assertEq(res.notes.map((n) => `${path.basename(n.note)}:${n.links.map((l) => l.line).join("+")}`).join(", "), "A.md:2+2+5, B.md:2");
    assertEq(res.notes[0].links[0].context, "See [[Renal]] and [[Renal#GFR|gfr]].");
  });

  await test("PDF backlinks report the page", async () => {
    const res = await findBacklinks({ rootPaths: [root], targetPath: path.join(root, "Lectures", "Lec 5.pdf") }, opts);
    assertEq(res.total, 1);
    assertEq(res.notes[0].links[0].page, 12);
  });

  await test("a second lookup re-reads only changed notes and sees edits", async () => {
    w("C.md", "Now it links [[Renal]].\n");
    const res = await findBacklinks({ rootPaths: [root], targetPath: path.join(root, "Topics", "Renal.md") }, opts);
    assertEq(res.total, 5);
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
  finish();
}
