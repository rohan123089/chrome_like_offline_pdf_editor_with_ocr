/**
 * Right-click Look up: offline dictionary (WordNet shards in libs/dictionary) and note ranking.
 * Run: node tests/word-lookup-tests.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";
import { candidates, createDictionary, normalizeTerm, shardKey } from "../js/lookup/dictionary.js";
import { rankNoteHits } from "../js/lookup/wordLookup.js";

const { test, finish, assertEq } = createNodeHarness("word-lookup");
const DICT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "libs", "dictionary");
const dict = createDictionary(async (key) => {
  const file = path.join(DICT, `${key}.json`);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
});

try {
  await test("normalizeTerm trims punctuation, possessives, and PDF hyphen breaks", () => {
    assertEq(normalizeTerm("  “Mitochondria,” "), "mitochondria");
    assertEq(normalizeTerm("enzyme's"), "enzyme");
    assertEq(normalizeTerm("phospho-\nrylation"), "phosphorylation");
    assertEq(normalizeTerm("cell\n membrane"), "cell membrane");
  });

  await test("shardKey matches the build script", () => {
    assertEq(shardKey("Cell membrane"), "ce");
    assertEq(shardKey("a"), "a_");
    assertEq(shardKey("3D"), "d_");
  });

  await test("candidates strip inflections and keep phrases", () => {
    assertEq(candidates("running").includes("run"), true);
    assertEq(candidates("Mitochondria")[1], "mitochondrion");
    assertEq(candidates("cell membranes").includes("cell membrane"), true);
  });

  await test("define finds base forms and prefers the inflected part of speech", async () => {
    assertEq((await dict.define("Mitochondria")).word, "mitochondrion");
    const ran = await dict.define("ran");
    assertEq(ran.word, "run");
    assertEq(ran.senses[0].pos, "verb");
    assertEq((await dict.define("hypotheses")).word, "hypothesis");
    assertEq((await dict.define("Krebs cycle")).senses[0].pos, "noun");
  });

  await test("define misses cleanly, including object-prototype names", async () => {
    assertEq(await dict.define("xyzzyq"), null);
    assertEq(await dict.define("toString"), null);
    assertEq((await dict.define("constructor")).word, "constructor");
  });

  await test("rankNoteHits: one row per document, title match first, open doc excluded", () => {
    const hits = [
      { path: "C:/v/Biology.md", title: "Biology", heading: "Cells", score: 9, snippet: "mitochondria make ATP" },
      { path: "C:/v/Biology.md", title: "Biology", heading: "Energy", score: 12, snippet: "the mitochondria" },
      { path: "C:/v/Mitochondria.md", title: "Mitochondria", score: 2, snippet: "…" },
      { path: "C:/v/lecture.pdf", title: "lecture.pdf", page: 4, score: 5, snippet: "…" },
      { path: "C:\\v\\Open.md", title: "Open", score: 50 },
    ];
    const ranked = rankNoteHits(hits, "mitochondria", { exclude: "c:/v/open.md" });
    assertEq(ranked.map((r) => r.title).join(","), "Mitochondria,Biology,lecture.pdf");
    assertEq(ranked[1].heading, "Energy");
    assertEq(ranked[1].mentions, 2);
    assertEq(ranked[2].kind, "pdf");
    assertEq(ranked[2].page, 4);
  });
} finally {
  finish();
}
