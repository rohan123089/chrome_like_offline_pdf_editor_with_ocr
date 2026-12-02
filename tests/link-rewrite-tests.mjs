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
const { relinkAfterRename, relinkMoves } = require("../electron/linkRewrite.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("link-rewrite");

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

  await test("a move rewrites path links in their own style and leaves bare links alone", async () => {
    w("Archive/Kidney.md", "# moved here");
    w("Notes/Uses Kidney.md", "[[Kidney]] · [[Topics/Kidney]] · [[Topics/Kidney.md#GFR|gfr]] · [md](../Topics/Kidney.md) · [enc](../Topics/Kidney.md)\n");
    const res = await relinkMoves(
      { rootPaths: [root], moves: [{ oldPath: path.join(root, "Topics", "Kidney.md"), newPath: path.join(root, "Archive", "Kidney.md") }], apply: true },
      noJournal,
    );
    assertEq(res.links, 4);
    assertEq(r("Notes/Uses Kidney.md"), "[[Kidney]] · [[Archive/Kidney]] · [[Archive/Kidney.md#GFR|gfr]] · [md](../Archive/Kidney.md) · [enc](../Archive/Kidney.md)\n");
  });

  await test("moved and renamed at once: bare links get the new name too", async () => {
    w("Archive/Liver Notes.md", "x");
    w("L.md", "[[Liver]] and [[Topics/Liver|liver]]\n");
    await relinkMoves(
      { rootPaths: [root], moves: [{ oldPath: path.join(root, "Topics", "Liver.md"), newPath: path.join(root, "Archive", "Liver Notes.md") }], apply: true },
      noJournal,
    );
    assertEq(r("L.md"), "[[Liver Notes]] and [[Archive/Liver Notes|liver]]\n");
  });

  await test("a moved folder relinks every file inside it in one pass", async () => {
    w("Old Block/Week 1.md", "a");
    w("Old Block/Slides/Lec 1.pdf", "%PDF");
    fs.renameSync(path.join(root, "Old Block"), path.join(root, "Block 2026"));
    w("Index2.md", "[[Old Block/Week 1]] · [[Old Block/Slides/Lec 1.pdf#page=3]] · [[Week 1]]\n");
    const plan = await relinkMoves({ rootPaths: [root], moves: [{ oldPath: path.join(root, "Old Block"), newPath: path.join(root, "Block 2026") }] }, noJournal);
    assertEq(plan.links, 2);
    await relinkMoves({ rootPaths: [root], moves: [{ oldPath: path.join(root, "Old Block"), newPath: path.join(root, "Block 2026") }], apply: true }, noJournal);
    assertEq(r("Index2.md"), "[[Block 2026/Week 1]] · [[Block 2026/Slides/Lec 1.pdf#page=3]] · [[Week 1]]\n");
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

  await test("frontmatter wikilinks rewrite; #page anchors survive; fences are left alone", async () => {
    w("Fall 2026/CSI/README.md", "# hub\n");
    w("Fall 2026/CSI/Lec.pdf", "%PDF-keep");
    w(
      "Hub.md",
      `---\nhub: "[[Course Materials/CSI/README|CSI]]"\nlecture: "[[Course Materials/CSI/Lec.pdf|title]]"\n---\nSee [[Course Materials/CSI/Lec.pdf#page=14|p. 14]]\n\`\`\`\n[[Course Materials/CSI/README]]\n\`\`\`\nInline \`Course Materials/CSI/\` stays.\n`,
    );
    await relinkMoves(
      {
        rootPaths: [root],
        moves: [
          { oldPath: path.join(root, "Course Materials", "CSI", "README.md"), newPath: path.join(root, "Fall 2026", "CSI", "README.md") },
          { oldPath: path.join(root, "Course Materials", "CSI", "Lec.pdf"), newPath: path.join(root, "Fall 2026", "CSI", "Lec.pdf") },
        ],
        apply: true,
      },
      noJournal,
    );
    const body = r("Hub.md");
    assert(body.includes('hub: "[[Fall 2026/CSI/README|CSI]]"'), body);
    assert(body.includes("[[Fall 2026/CSI/Lec.pdf#page=14|p. 14]]"), body);
    assert(body.includes("```\n[[Course Materials/CSI/README]]\n```"), body);
  });

  await test("CSI vs CSI II: moving CSI does not touch CSI II links", async () => {
    w("Fall 2026/CSI/Note.md", "x");
    w("Course Materials/CSI II/Note.md", "x");
    w("Ref.md", "[[Course Materials/CSI/Note]] and [[Course Materials/CSI II/Note]]\n");
    await relinkMoves(
      {
        rootPaths: [root],
        moves: [{ oldPath: path.join(root, "Course Materials", "CSI", "Note.md"), newPath: path.join(root, "Fall 2026", "CSI", "Note.md") }],
        apply: true,
      },
      noJournal,
    );
    assertEq(r("Ref.md"), "[[Fall 2026/CSI/Note]] and [[Course Materials/CSI II/Note]]\n");
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
  finish();
}
