/**
 * Renaming a note or PDF on Home points the links to it at the new name (electron/linkRewrite.cjs).
 * Run: node tests/link-rewrite-tests.mjs
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createNodeHarness } from "./node-harness.mjs";

const require = createRequire(import.meta.url);
const { relinkAfterRename } = require("../electron/linkRewrite.cjs");
const { test, finish, assertEq } = createNodeHarness("link-rewrite");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "kula-relink-"));
const w = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};
const r = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const noJournal = { requireRoot: false };

try {
  fs.mkdirSync(path.join(root, ".obsidian"));
  // The rename already happened on disk: "Renal Phys.md" → "Renal Physiology.md".
  w("Topics/Renal Physiology.md", "# Renal\n");
  w("Topics/Index.md", "See [[Renal Phys]], [[Renal Phys#Filtration|GFR]] and ![[Renal Phys]].\nAlso [[renal phys]] and [[Renal Physics]].\n");
  w("Notes/Lec 4.md", "Folder link [[Topics/Renal Phys]] and md [notes](../Topics/Renal%20Phys.md#Top) and [web](https://x.com/Renal%20Phys.md).\n");
  w("Notes/Code.md", "Not a link: `Renal Phys` and Renal Phys text.\n");
  const payload = { rootPaths: [root], oldPath: path.join(root, "Topics", "Renal Phys.md"), newPath: path.join(root, "Topics", "Renal Physiology.md") };

  await test("plan counts links without writing", async () => {
    const plan = await relinkAfterRename(payload, noJournal);
    assertEq(plan.notes, 2);
    assertEq(plan.links, 6);
    assertEq(plan.skipped, 0);
    assertEq(r("Topics/Index.md").includes("[[Renal Phys]]"), true);
  });

  await test("apply rewrites wikilinks and markdown links, keeping heading, alias, path and style", async () => {
    const res = await relinkAfterRename({ ...payload, apply: true }, noJournal);
    assertEq(res.written, 2);
    assertEq(
      r("Topics/Index.md"),
      "See [[Renal Physiology]], [[Renal Physiology#Filtration|GFR]] and ![[Renal Physiology]].\nAlso [[Renal Physiology]] and [[Renal Physics]].\n",
    );
    assertEq(
      r("Notes/Lec 4.md"),
      "Folder link [[Topics/Renal Physiology]] and md [notes](../Topics/Renal%20Physiology.md#Top) and [web](https://x.com/Renal%20Phys.md).\n",
    );
    assertEq(r("Notes/Code.md"), "Not a link: `Renal Phys` and Renal Phys text.\n");
  });

  await test("bare links are skipped when another file still has the old name", async () => {
    w("Other/Cardio.md", "x");
    w("Topics/Cardio Notes.md", "x");
    w("Ref.md", "[[Cardio]] and [[Topics/Cardio]]\n");
    const res = await relinkAfterRename(
      { rootPaths: [root], oldPath: path.join(root, "Topics", "Cardio.md"), newPath: path.join(root, "Topics", "Cardio Notes.md"), apply: true },
      noJournal,
    );
    assertEq(res.skipped, 1);
    assertEq(r("Ref.md"), "[[Cardio]] and [[Topics/Cardio Notes]]\n");
  });

  await test("table links ([[Name\\|alias]]) are renamed and keep their escape", async () => {
    w("Topics/Cardio Basics.md", "x");
    w("Table.md", "| a | b |\n|---|---|\n| [[Cardio Intro\\|intro]] | x |\n");
    await relinkAfterRename(
      { rootPaths: [root], oldPath: path.join(root, "Topics", "Cardio Intro.md"), newPath: path.join(root, "Topics", "Cardio Basics.md"), apply: true },
      noJournal,
    );
    assertEq(r("Table.md"), "| a | b |\n|---|---|\n| [[Cardio Basics\\|intro]] | x |\n");
  });

  await test("PDF links keep their extension", async () => {
    w("Lectures/Lec 5 Kidney.pdf", "%PDF");
    w("Study.md", "[[Lec 5.pdf#page=3]] and [[Lec 5]]\n");
    await relinkAfterRename(
      { rootPaths: [root], oldPath: path.join(root, "Lectures", "Lec 5.pdf"), newPath: path.join(root, "Lectures", "Lec 5 Kidney.pdf"), apply: true },
      noJournal,
    );
    assertEq(r("Study.md"), "[[Lec 5 Kidney.pdf#page=3]] and [[Lec 5]]\n");
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
  finish();
}
