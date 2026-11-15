/**
 * S5 vault index: chunking, labels, SQLite FTS5 exact retrieve, AI section patcher.
 * Run: node tests/vault-index-tests.mjs
 */
import { chunksFromMarkdown, chunksFromPdfPages, chunkId, textHash8 } from "../js/study/librarian/chunkText.js";
import { labelChunks, labelChunk } from "../js/study/librarian/labelChunks.js";
import { openVaultStore, ftsMatchQuery } from "../js/study/librarian/vaultStore.js";
import { ingestPages, retrieve, searchStudyDb } from "../js/study/librarian/retrieve.js";
import { replaceAiSection, sectionFingerprint } from "../js/study/shared/ownedSections.js";

let failed = 0;
function assertEq(a, b, msg) {
  const ok = Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b);
  if (!ok) {
    failed += 1;
    console.error("FAIL", msg || "", "\n got:", a, "\n want:", b);
  }
}
function assert(cond, msg) {
  if (!cond) {
    failed += 1;
    console.error("FAIL", msg);
  }
}

await (async function chunking() {
  assertEq(textHash8("abc"), textHash8("abc"), "hash stable");
  assert(textHash8("abc") !== textHash8("abd"), "hash differs");
  const pdf = chunksFromPdfPages("/lectures/renal.pdf", [
    "",
    "The proximal tubule reabsorbs glucose via SGLT2.\n\nLoop diuretics inhibit NKCC2 in the thick ascending limb.",
  ], { ocr: { 1: "OCR only page about glomerulus filtration rate." } });
  assert(pdf.some((c) => c.source === "ocr" && /glomerulus/.test(c.text)), "sparse page uses OCR");
  assert(pdf.some((c) => c.page === 2 && /NKCC2/.test(c.text)), "page 2 paragraph");
  assertEq(pdf[0].id, chunkId("/lectures/renal.pdf", pdf[0].page, pdf[0].text), "stable id");

  const md = chunksFromMarkdown("/notes/Renal.md", `# Renal\n\n## Learning objectives\n\n- Explain SGLT2\n\n## Mechanism\n\nSGLT2 inhibits glucose reabsorption in the proximal tubule.\n`);
  assert(md.some((c) => c.heading === "Mechanism" && /SGLT2/.test(c.text)), "md keeps heading");
})();

await (async function labels() {
  const labeled = labelChunks([
    { id: "a", path: "/a.pdf", page: 1, heading: "Learning objectives", text: "Explain the mechanism of loop diuretics on the thick ascending limb." },
    { id: "b", path: "/b.pdf", page: 2, heading: null, text: "Loop diuretics inhibit NKCC2. Do not confuse with thiazides." },
    { id: "c", path: "/c.pdf", page: 1, heading: null, text: "Copyright 2020 All rights reserved. Table of contents." },
  ]);
  const b = labeled.find((x) => x.id === "b");
  const c = labeled.find((x) => x.id === "c");
  assert(b.kind === "comparison" || b.kind === "mechanism" || b.kind === "management", "kind from cues");
  assert(c.kind === "admin" || c.high_yield < 0.3, "admin / low yield");
  assert(Array.isArray(b.key_terms) && b.key_terms.length > 0, "key terms");
  const one = labelChunk({ id: "d", text: "First-line treatment is ACE inhibitors.", path: "/d", page: 1 });
  assertEq(one.kind, "management", "management cue");
})();

await (async function ftsQuery() {
  assertEq(ftsMatchQuery("Hello World"), `"hello"* AND "world"*`, "fts tokens");
  assertEq(ftsMatchQuery("  "), "", "empty");
})();

await (async function storeAndRetrieve() {
  const store = await openVaultStore({ memory: true });
  const pages = [
    "Unused",
    "INVOICE Amount due is forty dollars for renal physiology supplies.",
    "Thiazides act on the distal convoluted tubule and spare calcium.",
  ];
  const r1 = ingestPages(store, { path: "/Micro/Exam5/L1.pdf", title: "L1", kind: "pdf", sha: "aaa", privacy: "open" }, { pages });
  assertEq(r1.skipped, false, "first ingest");
  assert(r1.chunks > 0, "chunks written");
  const r2 = ingestPages(store, { path: "/Micro/Exam5/L1.pdf", title: "L1", kind: "pdf", sha: "aaa", privacy: "open" }, { pages });
  assertEq(r2.skipped, true, "same sha skips");

  const exact = retrieve(store, "thiazides calcium", { mode: "exact" });
  assert(exact.hits.length >= 1, "exact hit");
  assert(/thiazides/i.test(exact.hits[0].text), "hit text");
  assert(exact.hits[0].page === 3, "page number");

  ingestPages(
    store,
    { path: "C:/Users/x/Personal Documents/w2.pdf", title: "W2", kind: "pdf", sha: "bbb", privacy: "local-only" },
    { pages: ["", "Secret tax identification number 123-45-6789 appears here clearly."] },
  );
  const openHits = retrieve(store, "tax identification", { mode: "exact", aiFacing: true });
  assert(!openHits.hits.some((h) => h.privacy === "local-only"), "aiFacing hides local-only");
  const allHits = retrieve(store, "tax identification", { mode: "exact", aiFacing: false });
  assert(allHits.hits.some((h) => /123-45-6789/.test(h.text)), "exact still finds local-only when not aiFacing");

  const ev = retrieve(store, "thiazides", { mode: "evidence" });
  assertEq(ev.mode, "evidence", "evidence mode");
  assert(ev.blocks.length >= 1 && ev.blocks[0].role === "answer", "evidence roles");

  const study = searchStudyDb(store, "NKCC2 distal");
  assert(Array.isArray(study), "searchStudyDb array");

  const st = store.stats();
  assert(st.documents >= 2 && st.chunks >= 2, "stats");
  store.close();
})();

await (async function patcher() {
  const first = replaceAiSection("# Note\n\nBody.\n", "quiz-1", "Q1 answer");
  assert(first.created && first.markdown.includes("<!-- AI_SECTION:quiz-1 -->"), "create section");
  const fp = first.fingerprint;
  const second = replaceAiSection(first.markdown, "quiz-1", "Q1 revised", { expectedFingerprint: fp });
  assert(!second.keptEdit && second.markdown.includes("Q1 revised"), "replace when fingerprint matches");
  const edited = first.markdown.replace("Q1 answer", "Q1 answer\n\nI typed this");
  const third = replaceAiSection(edited, "quiz-1", "Q1 new AI", { expectedFingerprint: fp });
  assert(third.keptEdit && third.markdown.includes("I typed this") && third.markdown.includes("Q1 new AI"), "keep edit");
  assertEq(sectionFingerprint(" a \n\n b "), sectionFingerprint("a\n\nb"), "fingerprint normalize");
})();

if (failed) {
  console.error(`vault-index: ${failed} failed`);
  process.exit(1);
}
console.log("vault-index tests done");
