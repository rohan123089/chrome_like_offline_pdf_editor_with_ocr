/**
 * Recorder round 2, parts A and B: where a recording is anchored (link line, typed-notes timeline,
 * transcript file names), the shared OCR cache, the study map, the routed and Enhance tidy styles,
 * the vault dictionary and the cross-reference finder.
 * Run: node tests/recorder-router-tests.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createNodeHarness } from "./node-harness.mjs";
import { courseFromPath, insertLineAfterHeading, isTranscriptNote, recordingLinkLine, typedNotesTimeline } from "../js/core/recorderAnchor.js";
import { needsOcr, pagesToAdopt } from "../js/core/sharedOcrCache.js";
import { buildSections, buildStudyMap, noteHeadings, outlineSections, routeByHeadings, routeEntries, sectionHeading, slideTitle, titleSections } from "../js/core/studyMap.js";
import { basicMapped, mergeEnhanced, runTranscriptTidy } from "../js/core/transcriptTidy.js";
import { buildTranscriptDoc, entriesFromAi, renderEntries, replaceNotes, stampId, stampLink, transcriptForAi } from "../js/core/transcriptDoc.js";
import { findLinks, homeIndexProvider, openPdfProvider, parseChoice, rankCandidates, vaultTitlesProvider } from "../js/core/linkFinder.js";

const requireCjs = createRequire(import.meta.url);
const { test, finish } = createNodeHarness("recorder-router");

// ---------- anchors ----------

await test("link line names the transcript without .md", ({ assertEq }) => {
  assertEq(recordingLinkLine("Team sync - Recording 2026-10-09 1400.md"), "Recording: [[Team sync - Recording 2026-10-09 1400]]");
  assertEq(recordingLinkLine(""), "");
});

await test("link goes under the first heading, after frontmatter, never into code", ({ assertEq }) => {
  const md = "---\ntype: daily\n---\n```\n# not a heading\n```\n# Meeting\nAgenda\n";
  assertEq(insertLineAfterHeading(md, "Recording: [[R]]"), "---\ntype: daily\n---\n```\n# not a heading\n```\n# Meeting\n\nRecording: [[R]]\n\nAgenda\n");
  assertEq(insertLineAfterHeading("---\na: 1\n---\nplain", "Recording: [[R]]"), "---\na: 1\n---\n\nRecording: [[R]]\n\nplain");
  const once = insertLineAfterHeading("# T\n", "Recording: [[R]]");
  assertEq(insertLineAfterHeading(once, "Recording: [[R]]"), once, "not added twice");
});

await test("typed-notes timeline: agenda lines are pre, new lines get their time", ({ assertEq }) => {
  const tl = typedNotesTimeline([
    { t: 0, text: "---\ntype: daily\n---\n# Sync\n## Budget\n- agenda item" },
    { t: 15, text: "# Sync\nRecording: [[R]]\n## Budget\n- agenda item\n- spent 10k" },
    { t: 30, text: "# Sync\nRecording: [[R]]\n## Budget\n- agenda item\n- spent 12k\n## Hiring" },
  ]);
  assertEq(tl.map((l) => `${l.text}|${l.t}|${l.pre ? "pre" : ""}|${l.heading ? "h" : ""}`).join("\n"), "# Sync|0|pre|h\n## Budget|0|pre|h\n- agenda item|0|pre|\n- spent 12k|30||\n## Hiring|30||h");
});

await test("course comes from Medical School paths; transcript notes are recognised", ({ assertEq, assert }) => {
  assertEq(courseFromPath("C:\\Vault\\Medical School\\Endocrine\\L4.pdf"), "Endocrine");
  assertEq(courseFromPath("/v/Projects/x.md"), "");
  assert(isTranscriptNote("---\ndate: 2026-10-09\ntype: transcript\n---\n# x"));
  assert(!isTranscriptNote("---\ntype: daily\n---\ntype: transcript"));
});

await test("transcript files: next to the note, the PDF, or in a Home folder", async ({ assert, assertEq }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rec-anchor-"));
  const { allowPath } = requireCjs("../electron/fileSave.cjs");
  const { readTextFile } = requireCjs("../electron/textFiles.cjs");
  const { registerHomeRoot } = requireCjs("../electron/homeFileOps.cjs");
  const { createTranscript } = requireCjs("../electron/transcriptFiles.cjs");
  const note = path.join(dir, "Team sync.md");
  const pdf = path.join(dir, "L4 Adrenal.pdf");
  fs.writeFileSync(note, "# Team sync\n");
  fs.writeFileSync(pdf, "%PDF-1.4\n");
  allowPath(note);
  allowPath(pdf);
  const startedAt = new Date(2026, 9, 9, 14, 5).getTime();

  let refused = await createTranscript({ notePath: note, startedAt }).catch((e) => e);
  assert(refused instanceof Error, "a note not read in full is refused");
  await readTextFile(note);
  const byNote = await createTranscript({ notePath: note, startedAt, text: "x" });
  assertEq(byNote.name, "Team sync - Recording 2026-10-09 1405.md");
  assertEq(path.dirname(byNote.path), dir);
  const byPdf = await createTranscript({ pdfPath: pdf, startedAt });
  assertEq(byPdf.name, "L4 Adrenal - Transcript 2026-10-09 1405.md");
  const again = await createTranscript({ pdfPath: pdf, startedAt });
  assertEq(again.name, "L4 Adrenal - Transcript 2026-10-09 1405 (2).md", "never overwrites");

  const sub = path.join(dir, "Meetings");
  fs.mkdirSync(sub);
  refused = await createTranscript({ folderPath: sub, startedAt }).catch((e) => e);
  assert(refused instanceof Error, "a folder outside Home is refused");
  registerHomeRoot(dir);
  const byFolder = await createTranscript({ folderPath: sub, startedAt });
  assertEq(byFolder.name, "Recording 2026-10-09 1405.md");
  assertEq(path.dirname(byFolder.path), sub);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------- shared OCR cache ----------

await test("cached OCR is adopted only for pages without a text layer", ({ assertEq, assert }) => {
  assert(needsOcr("  12  "));
  assert(!needsOcr("The adrenal cortex has three zones."));
  const cache = [
    { page: 1, text: "Real text layer on this page, long enough." },
    { page: 2, text: "" },
    { page: 3, text: "3", ocrText: "already" },
  ];
  const adopt = pagesToAdopt(cache, { 1: "ocr one", 2: "ocr two", 3: "ocr three" }).filter((p) => needsOcr(cache.find((c) => c.page === p.page)?.text));
  assertEq(JSON.stringify(adopt), JSON.stringify([{ page: 2, text: "ocr two" }]));
});

await test("shared OCR entries are read by sha and validated", async ({ assertEq, assert }) => {
  const { readSharedOcr, entryPath, sha256File } = requireCjs("../electron/sharedOcrCache.cjs");
  const { allowPath } = requireCjs("../electron/fileSave.cjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rec-ocr-"));
  const pdf = path.join(dir, "Scan.pdf");
  fs.writeFileSync(pdf, "%PDF-1.4 scanned");
  allowPath(pdf);
  const sha = await sha256File(pdf);
  const file = entryPath(sha, dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ v: 1, sha256: sha, kind: "pdf", pageCount: 2, pages: { 2: { text: "Cortisol rises" } } }));
  const hit = await readSharedOcr({ filePath: pdf, root: dir });
  assert(hit.hit, "hit");
  assertEq(hit.pages[2], "Cortisol rises");
  fs.writeFileSync(file, JSON.stringify({ v: 2, sha256: sha, pages: {} }));
  assertEq((await readSharedOcr({ filePath: pdf, root: dir })).hit, false, "other versions ignored");
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------- study map ----------

const PAGES = [
  { page: 1, text: "Adrenal Cortex\nThree zones: glomerulosa, fasciculata, reticularis" },
  { page: 2, text: "Adrenal cortex (cont.)\nAldosterone from the glomerulosa" },
  { page: 3, text: "Cushing Syndrome\nExcess cortisol" },
  { page: 4, text: "Addison Disease\nPrimary adrenal insufficiency, hyperkalemia" },
  { page: 5, text: "12\n" },
];

await test("slide titles skip page numbers and merge continued slides", ({ assertEq }) => {
  assertEq(slideTitle("Slide 3 of 40\nCushing Syndrome\nx"), "Cushing Syndrome");
  assertEq(slideTitle("12\n"), "");
  const secs = titleSections(PAGES);
  assertEq(secs.map((s) => `${s.title} ${s.from}-${s.to}`).join(" | "), "Adrenal Cortex 1-2 | Cushing Syndrome 3-3 | Addison Disease 4-5");
});

await test("bookmarks win, at the first level with two or more entries", ({ assertEq }) => {
  const outline = [
    { title: "Lecture 4", page: 1, depth: 0 },
    { title: "Cortex", page: 1, depth: 1 },
    { title: "Disorders", page: 3, depth: 1 },
  ];
  assertEq(outlineSections(outline, 5).map((s) => `${s.title} ${s.from}-${s.to}`).join(" | "), "Cortex 1-2 | Disorders 3-5");
  assertEq(buildSections({ outline, pages: PAGES, pageCount: 5 }).source, "outline");
  assertEq(buildSections({ pages: PAGES, pageCount: 5 }).source, "titles");
  assertEq(buildSections({ pages: [{ page: 1, text: "" }, { page: 2, text: "" }, { page: 3, text: "" }], pageCount: 3 }).source, "pages");
});

await test("entries follow the page on screen; short visits go to Also discussed; revisits merge", ({ assertEq }) => {
  const sections = titleSections(PAGES);
  const entries = [
    { t0: 0, page: 1, text: "cortex zones" },
    { t0: 40, page: 2, text: "aldosterone" },
    { t0: 70, page: 3, text: "flipped past cushing" },
    { t0: 75, page: 4, text: "addison" },
    { t0: 200, page: 1, text: "back to the cortex" },
  ];
  const timeline = [{ t: 0, page: 1 }, { t: 60, page: 3 }, { t: 72, page: 4 }, { t: 190, page: 1 }];
  const routed = routeEntries(entries, timeline, sections, { pages: PAGES, endSec: 230 });
  assertEq(routed.map((s) => `${s.title}:${s.entries.length}`).join(" | "), "Adrenal Cortex:3 | Addison Disease:1 | Also discussed:1");
  assertEq(routed[0].pages.join("-"), "1-2");
  assertEq(sectionHeading(routed[0], "L4.pdf"), "## Adrenal Cortex ([[L4.pdf#page=1|pp. 1-2]])");
  assertEq(sectionHeading({ title: "Notes", pages: null }), "## Notes (section)", "never a bare ## Notes");
  const short = routeEntries([{ t0: 0, page: 1, text: "cortex" }, { t0: 7, page: 1, text: "zones" }], [{ t: 0, page: 1 }], sections, { pages: PAGES, endSec: 15 });
  assertEq(short.map((s) => s.title).join(" | "), "Adrenal Cortex", "a 15 s recording on one slide isn't a short visit");
});

await test("without a PDF: the note's headings, by time or by shared words", ({ assertEq }) => {
  const timed = noteHeadings([
    { text: "## Budget", t: 10, pre: false, heading: true },
    { text: "- spent 12k", t: 20, pre: false },
    { text: "## Hiring", t: 300, pre: false, heading: true },
  ]);
  const byTime = routeByHeadings([{ t0: 30, text: "money" }, { t0: 320, text: "two engineers" }], timed);
  assertEq(byTime.map((s) => `${s.title}:${s.entries.length}`).join(" | "), "Budget:1 | Hiring:1");
  const agenda = noteHeadings([
    { text: "## Budget review", t: 0, pre: true, heading: true },
    { text: "## Hiring plan", t: 0, pre: true, heading: true },
  ]);
  const byWords = routeByHeadings([{ t0: 5, text: "the budget is over" }, { t0: 50, text: "and so on" }, { t0: 90, text: "hiring two people" }], agenda);
  assertEq(byWords.map((s) => s.entries.map((e) => e.t0).join(",")).join(" | "), "5,50 | 90", "a miss stays with the previous topic");
  const map = buildStudyMap({ entries: [{ t0: 10, text: "a" }, { t0: 700, text: "b" }] });
  assertEq(map.source, "time");
  assertEq(map.sections.map((s) => s.title).join(" | "), "0:00–10:00 | 10:00–20:00");
});

await test("Enhance map keeps every typed line under its own heading", ({ assertEq }) => {
  const typed = typedNotesTimeline([{ t: 0, text: "# Sync\n- intro line\n## Budget\n- spent 12k\n## Hiring\n- nothing yet" }]);
  const map = buildStudyMap({ entries: [{ t0: 5, text: "budget talk" }], typed, preferNote: true });
  assertEq(map.source, "note");
  assertEq(map.sections.map((s) => `${s.title}: ${s.typedLines.map((l) => l.text).join(", ")}`).join(" | "), "Sync: - intro line | Budget: - spent 12k | Hiring: - nothing yet");
});

// ---------- tidy styles ----------

await test("transcript paragraphs carry block ids that Enhance stamps link to", ({ assertEq, assert }) => {
  assertEq(stampId(750), "t1230");
  assertEq(stampLink(750), "*([[#^t1230|12:30]])*");
  const md = renderEntries([{ t0: 750, page: 2, text: "Cortisol." }], { pdfName: "L4.pdf" });
  assert(md.includes("**[12:30]** Cortisol. ^t1230"));
  assertEq(transcriptForAi(md), "[Page 2]\n[12:30] Cortisol.", "ids stripped for the AI");
  const back = entriesFromAi("[Page 2]\n[12:30] Cortisol.\n[13:00] More.\n[Page 3]\n[14:00] Next.");
  assertEq(back.entries.map((e) => `${e.t0}@${e.page}`).join(","), "750@2,780@2,840@3");
  assertEq(back.timeline.map((x) => `${x.t}@${x.page}`).join(","), "750@2,840@3");
});

await test("Enhance merge puts back a dropped line and stamps additions", ({ assertEq }) => {
  const entries = [{ t0: 0, text: "zones" }, { t0: 40, text: "aldosterone from glomerulosa" }];
  const out = "- three zones\n  - glomerulosa makes aldosterone [0:42]\nunstamped point about aldosterone\n## Heading the model invented";
  const res = mergeEnhanced(out, ["- three zones", "- my second line"], entries);
  assertEq(res.lines.join("\n"), "- three zones\n  - glomerulosa makes aldosterone *([[#^t040|0:40]])*\n  - unstamped point about aldosterone *([[#^t040|0:40]])*\n- my second line");
  assertEq(res.restored, 1);
});

function routerEngine() {
  const calls = [];
  return {
    calls,
    engine: {
      id: "ollama",
      label: "Ollama",
      model: "fake",
      contextTokens: 8000,
      async chat({ system, user }) {
        calls.push({ system, user });
        if (/highest-yield/.test(system)) return "- the cortex has three zones";
        if (/improving the user's own notes/.test(system)) return "- spent 12k\n- they also cut travel [0:05]";
        const section = /^Section: (.*)$/m.exec(user)?.[1];
        return `## A heading\n- point about ${section}`;
      },
    },
  };
}

await test("routed notes: one call per section under code-written headings, then high-yield", async ({ assert, assertEq }) => {
  const map = buildStudyMap({
    entries: [{ t0: 0, page: 1, text: "zones" }, { t0: 80, page: 4, text: "addison" }],
    timeline: [{ t: 0, page: 1 }, { t: 60, page: 4 }],
    pages: PAGES,
    pageCount: 5,
    endSec: 200,
  });
  const { engine, calls } = routerEngine();
  const res = await runTranscriptTidy({ transcript: "[0:00] zones", style: "routed", map, pdfName: "L4.pdf", deps: { resolveEngine: async () => ({ engine }) } });
  assertEq(calls.length, 3, "two sections + high-yield");
  assert(calls[0].user.includes("Reference text") && calls[0].user.includes("Three zones"), "slide text sent");
  assert(res.text.startsWith("## Adrenal Cortex ([[L4.pdf#page=1|pp. 1-2]])\n\n- **A heading**\n- point about Adrenal Cortex"), res.text);
  assert(res.text.includes("## Addison Disease ([[L4.pdf#page=4|pp. 4-5]])"));
  assert(res.text.endsWith("## High-yield points\n\n- the cortex has three zones"));
  assert(/slide titles/.test(res.note), res.note);
});

await test("Enhance: your lines verbatim, additions stamped, no Markdown cleanup", async ({ assert, assertEq }) => {
  const typed = typedNotesTimeline([{ t: 0, text: "# Sync\n- spent 12k\n- Next steps: hire" }]);
  const map = buildStudyMap({ entries: [{ t0: 5, text: "travel was cut" }], typed, preferNote: true });
  const { engine } = routerEngine();
  const res = await runTranscriptTidy({ transcript: "[0:05] travel was cut", style: "enhance", map, deps: { resolveEngine: async () => ({ engine }) } });
  // One "#" title is no section structure: one block, no heading added, the title kept as typed.
  assertEq(res.text, "# Sync\n- spent 12k\n  - they also cut travel *([[#^t005|0:05]])*\n- Next steps: hire");
  assert(/2 of your lines were put back/.test(res.note), res.note);
});

await test("no language model: the map's headings with the transcript under them", async ({ assert, assertEq }) => {
  const map = buildStudyMap({ entries: [{ t0: 0, page: 1, text: "zones" }], timeline: [{ t: 0, page: 1 }], pages: PAGES, pageCount: 5, endSec: 60 });
  const res = await runTranscriptTidy({ transcript: "[0:00] zones", style: "routed", map, pdfName: "L4.pdf", deps: { resolveEngine: async () => ({ engine: null }) } });
  assertEq(res.usedModel, false);
  assertEq(res.text, "## Adrenal Cortex ([[L4.pdf#page=1|pp. 1-2]])\n\n**0:00** zones");
  const enh = basicMapped({ source: "time", sections: [{ title: "0:00–10:00", pages: null, entries: [{ t0: 3, text: "said" }], typedLines: [{ text: "- mine" }] }] }, { style: "enhance" });
  assertEq(enh, "- mine\n- said *([[#^t003|0:03]])*");
});

await test("routed style without a map falls back to lecture notes", async ({ assert }) => {
  const { engine, calls } = routerEngine();
  await runTranscriptTidy({ transcript: "[0:00] zones", style: "routed", map: null, deps: { resolveEngine: async () => ({ engine }) } });
  assert(/study notes from this lecture/.test(calls[0].system), "lecture prompt");
});

await test("Re-tidy writes related links into the frontmatter", ({ assert }) => {
  const doc = buildTranscriptDoc({ meta: { title: "T", startedAt: Date.UTC(2026, 9, 9), pdfName: "L4.pdf" }, entries: [{ t0: 0, text: "x" }], notes: "old" });
  const next = replaceNotes(doc, "new", "routed", ["[[Addison disease]]", "[[L4.pdf#page=7]]"]);
  assert(next.includes('related: ["[[Addison disease]]", "[[L4.pdf#page=7]]"]'));
  assert(!replaceNotes(next, "newer", "routed", []).includes("related:"), "empty list removes it");
});

// ---------- vault dictionary ----------

await test("vault dictionary reads titles, aliases, tags, headings, bold and links", ({ assertEq, assert }) => {
  const { extractNoteTerms, aggregate } = requireCjs("../electron/vocabIndex.cjs");
  const t = extractNoteTerms(
    "---\naliases:\n  - Addison\ntags: [type/topic-note, endocrine/adrenal-cortex]\n---\n# Adrenal insufficiency\n## Notes\nThe **ACTH stimulation test**, **the**, [[Cushing syndrome|Cushing]] ![[scan.png]]\n```\n# not a heading\n```",
    "Adrenal insufficiency.md",
  );
  assertEq(t.title, "Adrenal insufficiency");
  assertEq(t.aliases.join(","), "Addison");
  assertEq(t.tags.join(","), "adrenal cortex", "facet tags skipped");
  assertEq(t.headings.join(","), "Adrenal insufficiency", "generic and fenced headings skipped");
  assertEq(t.bold.join(","), "ACTH stimulation test", "common words skipped");
  assertEq(t.links.join(","), "Cushing syndrome", "attachments skipped");
  const agg = aggregate({ "/v/a.md": t }, ["Fludrocortisone"]);
  assertEq(agg.terms[0].term, "Fludrocortisone", "My words first");
  assert(agg.titles.some((x) => x.title === "Adrenal insufficiency" && x.aliases.includes("Addison")));
});

// ---------- cross-references ----------

const NOTES = [
  "## Adrenal Cortex ([[L4.pdf#page=1|pp. 1-2]])",
  "",
  "- Aldosterone comes from the glomerulosa in Addison disease; cortisol too.",
  "- ACTH and hyperkalemia and sodium.",
  "",
  "## Also discussed",
  "",
  "- Hyponatremia again",
].join("\n");

function providers(extraHome = {}) {
  return [
    vaultTitlesProvider([{ title: "Addison disease", aliases: ["Addison"], path: "/v/Addison disease.md" }]),
    openPdfProvider({ pdfName: "L4.pdf", pages: PAGES.concat([{ page: 9, text: "Aldosterone and cortisol tables" }]) }),
    homeIndexProvider({ search: async (term) => ({ results: extraHome[term.toLowerCase()] || [] }), skipName: "L4.pdf" }),
  ];
}

await test("ranking: a vault title beats a body hit; the on-screen page beats another page", ({ assertEq }) => {
  const ranked = rankCandidates(
    [
      { kind: "pdf", target: "Other.pdf", page: 3, match: "body", score: 9 },
      { kind: "vault", target: "Addison disease", match: "title" },
    ],
    {},
  );
  assertEq(ranked[0].kind, "vault");
  const pages = rankCandidates(
    [
      { kind: "pdf", target: "L4.pdf", page: 9, match: "body", openPdf: true, score: 1 },
      { kind: "pdf", target: "L4.pdf", page: 2, match: "body", openPdf: true, score: 1 },
    ],
    { pdfName: "L4.pdf", sectionPages: [1, 2] },
  );
  assertEq(pages[0].page, 2);
  const near = rankCandidates(
    [
      { kind: "note", target: "Far", path: "/x/Far.md", match: "body" },
      { kind: "note", target: "Near", path: "/v/Medical School/Endo/Near.md", match: "body" },
    ],
    { course: "Endo" },
  );
  assertEq(near[0].target, "Near", "same course first");
});

await test("links: first mention per section, at most 3, only to candidates", async ({ assert, assertEq }) => {
  const res = await findLinks({
    notes: NOTES,
    terms: [{ term: "Addison disease", kind: "title" }, "aldosterone", "cortisol", "ACTH", "hyperkalemia", "sodium", "hyponatremia"],
    providers: providers({ hyponatremia: [{ name: "Renal L2.pdf", kind: "pdf", rel: "Renal L2.pdf", score: 2, hits: [{ page: 5, segments: [{ text: "hyponatremia causes" }] }] }] }),
    ctx: { pdfName: "L4.pdf" },
  });
  const first = res.text.split("\n## Also discussed")[0];
  assertEq((first.match(/\[\[(?!L4\.pdf#page=1\|pp)/g) || []).length, 3, "three links in the first section");
  assert(first.includes("[[Addison disease]]"), "vault title linked");
  assert(first.includes("Aldosterone ([[L4.pdf#page=2|p. 2]])"), "on-screen page preferred");
  assert(!/sodium \(/.test(res.text) && !res.text.includes("[[sodium"), "no candidates, no link");
  assert(res.text.includes("Hyponatremia ([[Renal L2.pdf#page=5|Renal L2 p. 5]]) again"), "other sections get their own first mention");
  assert(res.text.includes("\n## Related\n\n- [[Addison disease]]"));
  assert(res.related.includes("[[Addison disease]]"));
});

await test("Enhance: Rohan's own lines are never linked", async ({ assert }) => {
  const notes = "- Addison disease is mine\n  - Addison disease from the recording *([[#^t005|0:05]])*";
  const res = await findLinks({ notes, terms: [{ term: "Addison disease", kind: "title" }], providers: providers(), editable: (l) => l.includes("([[#^t") });
  assert(res.text.startsWith("- Addison disease is mine\n  - [[Addison disease]] from the recording"), res.text);
});

await test("close calls go to the chooser, which can refuse", async ({ assert, assertEq }) => {
  const asked = [];
  const res = await findLinks({
    notes: "- cortisol rises",
    terms: ["cortisol"],
    providers: [openPdfProvider({ pdfName: "L4.pdf", pages: [{ page: 3, text: "cortisol" }, { page: 9, text: "cortisol" }] })],
    ctx: { pdfName: "L4.pdf" },
    choose: async (q) => {
      asked.push(q.term);
      return null;
    },
  });
  assertEq(asked.join(","), "cortisol");
  assertEq(res.links, 0);
  assert(!res.text.includes("## Related"));
  assertEq(parseChoice("B, because"), 1);
  assertEq(parseChoice("none"), null);
  assertEq(parseChoice("A"), 0);
});

finish();
