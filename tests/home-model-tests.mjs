/**
 * Unit checks for the Home folder browser model (js/home/homeModel.js).
 * Run: node tests/home-model-tests.mjs
 */

import {
  prepareTree,
  indexTree,
  compactChain,
  resolveLocation,
  pathSegments,
  collapseSegments,
  siblingsOf,
  collectDeep,
  filterFiles,
  groupFiles,
  timeBucket,
  letterOf,
  folderHue,
  isHomeDocName,
  isHtmlName,
  isNoteName,
  isSyncthingTemp,
  shouldSkipDir,
  LETTER_GROUP_MIN,
  countLabel,
  isOtherName,
  isJunkFileName,
  extLabel,
  filterByKind,
  kindCounts,
  fuzzyScore,
  rankFuzzy,
  jumpIndex,
  splitFrontmatter,
  parseFrontmatter,
  frontmatterType,
  parseMarkdownMeta,
  stripInlineMarkdown,
  parseWikilink,
  resolveWikilink,
  frecencyScore,
  jumpBackIn,
  readingProgress,
  normalizeRel,
  mergeDriveCopies,
  collapseCopies,
  planDriveEviction,
  matchRootLinks,
  mergeRootLists,
  searchTokens,
  termsOf,
  docMatchesTerms,
  findPageHits,
  sparsePages,
  looksScanned,
  rollupNode,
  mapChildren,
  mapBrightness,
  prepareMapItems,
  prepareMapFiles,
  mapBoardHeight,
  layoutTreemap,
} from "../js/home/homeModel.js";
import { sourceTagProperties, readSourceTag, propertiesMatch, chunkByBytes } from "../js/core/driveSourceTag.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg || "assert failed");
}

function assertEq(a, b, msg) {
  if (a !== b) throw new Error(`${msg || "eq"}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
}

async function test(name, fn) {
  try {
    await fn();
    console.log(`ok - ${name}`);
  } catch (e) {
    console.error(`FAIL - ${name}:`, e.message || e);
    process.exitCode = 1;
  }
}

function file(rel, extra = {}) {
  const name = rel.split("/").pop();
  return { name, rel, size: 1000, mtime: 0, ...extra };
}

function dir(rel, { dirs = [], files = [] } = {}) {
  return { name: rel.split("/").pop() || "Root", rel, dirs, files };
}

const sample = dir("", {
  dirs: [
    dir("Year 2", {
      dirs: [
        dir("Year 2/Block 3", {
          dirs: [
            dir("Year 2/Block 3/Cardio", {
              files: [file("Year 2/Block 3/Cardio/ECG basics.pdf"), file("Year 2/Block 3/Cardio/notes.md")],
            }),
            dir("Year 2/Block 3/Renal", { files: [file("Year 2/Block 3/Renal/Renal L4.pdf")] }),
          ],
        }),
      ],
    }),
    dir("Empty", { dirs: [dir("Empty/Nothing", { files: [file("Empty/Nothing/readme.docx")] })] }),
    dir("Notes only", { files: [file("Notes only/a.md")] }),
  ],
  files: [file("Syllabus 10.pdf"), file("Syllabus 2.pdf")],
});

await test("prepareTree keeps empty folders and counts deep", () => {
  const tree = prepareTree(sample);
  assertEq(tree.pdfCount, 4, "root pdf count");
  assertEq(tree.dirs.length, 3, "empty folders are kept so they stay visible");
  assertEq(tree.dirs.find((d) => d.name === "Year 2")?.name, "Year 2");
  assertEq(tree.files[0].name, "Syllabus 2.pdf", "natural sort puts 2 before 10");
  const withMd = prepareTree(sample, { kinds: ["pdf", "md"] });
  assertEq(withMd.dirs.length, 3, "all folders kept");
  assertEq(withMd.mdCount, 2);
});

await test("compactChain skips single-subfolder levels", () => {
  const tree = prepareTree(sample);
  const chain = compactChain(tree.dirs.find((d) => d.name === "Year 2"));
  assertEq(chain.label, "Year 2 / Block 3");
  assertEq(chain.node.rel, "Year 2/Block 3");
  assertEq(chain.depth, 2);
  const leaf = compactChain(chain.node.dirs[0]);
  assertEq(leaf.label, "Cardio", "folder with files is not compacted");
});

await test("resolveLocation falls back to the nearest existing parent", () => {
  const index = indexTree(prepareTree(sample));
  assertEq(resolveLocation(index, "Year 2/Block 3/Cardio"), "Year 2/Block 3/Cardio");
  assertEq(resolveLocation(index, "Year 2/Block 3/Gone/Deeper"), "Year 2/Block 3");
  assertEq(resolveLocation(index, "Missing"), "");
});

await test("pathSegments + collapseSegments keep root and tail", () => {
  const segs = pathSegments("Med School", "Year 2/Block 3/Cardio/Week 2/Lectures");
  assertEq(segs.length, 6);
  assertEq(segs[3].rel, "Year 2/Block 3/Cardio");
  const full = collapseSegments(segs, 10);
  assertEq(full.length, 6);
  assert(full.every((s) => s.type === "seg"));
  const three = collapseSegments(segs, 3);
  assertEq(three.map((s) => s.type).join(","), "seg,ellipsis,seg,seg");
  assertEq(three[0].name, "Med School");
  assertEq(three[1].hidden.length, 3);
  assertEq(three[3].name, "Lectures");
  const one = collapseSegments(segs, 1);
  assertEq(one.length, 2);
  assertEq(one[1].name, "Lectures");
  assertEq(one[0].hidden.length, 5);
});

await test("siblingsOf lists the parent's subfolders", () => {
  const index = indexTree(prepareTree(sample));
  const sibs = siblingsOf(index, "Year 2/Block 3/Cardio").map((d) => d.name);
  assertEq(sibs.join(","), "Cardio,Renal");
  assertEq(siblingsOf(index, "").length, 0);
});

await test("10-level tree: index, deep collect, and location resolve", () => {
  let node = dir("L1/L2/L3/L4/L5/L6/L7/L8/L9/L10", { files: [file("L1/L2/L3/L4/L5/L6/L7/L8/L9/L10/deep.pdf")] });
  const parts = ["L1", "L2", "L3", "L4", "L5", "L6", "L7", "L8", "L9"];
  for (let i = parts.length; i >= 1; i -= 1) {
    node = dir(parts.slice(0, i).join("/"), { dirs: [node] });
  }
  const tree = prepareTree(dir("", { dirs: [node] }));
  const index = indexTree(tree);
  assertEq(index.size, 11);
  assertEq(compactChain(tree.dirs[0]).depth, 10, "whole empty chain collapses to the file-holding folder");
  const deep = collectDeep(tree);
  assertEq(deep.length, 1);
  assertEq(deep[0].dirRel, "L1/L2/L3/L4/L5/L6/L7/L8/L9/L10");
  const fromL5 = collectDeep(index.get("L1/L2/L3/L4/L5"));
  assertEq(fromL5[0].dirRel, "L6/L7/L8/L9/L10", "dirRel is relative to the starting folder");
});

await test("filterFiles matches every token against folder and name", () => {
  const files = collectDeep(prepareTree(sample));
  assertEq(filterFiles(files, "cardio ecg").length, 1);
  assertEq(filterFiles(files, "  ").length, files.length);
  assertEq(filterFiles(files, "renal missing").length, 0);
});

await test("groupFiles: small A-Z is a single group, large gets letters", () => {
  const small = [file("b.pdf"), file("a.pdf")];
  const g = groupFiles(small);
  assertEq(g.length, 1);
  assertEq(g[0].label, null);
  assertEq(g[0].files[0].name, "a.pdf");

  const many = [];
  for (let i = 0; i < 1000; i += 1) {
    const letter = String.fromCharCode(65 + (i % 26));
    many.push(file(`${letter}${i}.pdf`));
  }
  many.push(file("2024 notes.pdf"));
  const lg = groupFiles(many);
  assert(many.length >= LETTER_GROUP_MIN);
  assertEq(lg.length, 27, "26 letters + #");
  assertEq(lg[0].letter, "#", "# group first");
  assertEq(lg[1].letter, "A");
  const total = lg.reduce((n, grp) => n + grp.files.length, 0);
  assertEq(total, 1001);
});

await test("groupFiles: time buckets in order, newest first", () => {
  const now = new Date(2026, 8, 27, 12, 0, 0).getTime();
  const day = 86_400_000;
  const files = [
    file("old.pdf", { mtime: now - 90 * day }),
    file("today.pdf", { mtime: now - 1000 }),
    file("week.pdf", { mtime: now - 3 * day }),
    file("month.pdf", { mtime: now - 20 * day }),
    file("today2.pdf", { mtime: now - 500 }),
  ];
  const g = groupFiles(files, { sort: "time", now });
  assertEq(g.map((x) => x.label).join(","), "Today,This week,This month,Earlier");
  assertEq(g[0].files[0].name, "today2.pdf");
  assertEq(timeBucket(now - 90 * day, now), "Earlier");
});

await test("groupFiles: deep groups by subfolder with this folder first", () => {
  const index = indexTree(prepareTree(sample));
  const files = collectDeep(index.get(""));
  const g = groupFiles(files, { deep: true });
  assertEq(g[0].label, "In this folder");
  assertEq(g[1].label, "Year 2 / Block 3 / Cardio");
  assertEq(g[2].label, "Year 2 / Block 3 / Renal");
});

await test("name rules: docs, Syncthing temp files, skipped folders", () => {
  assert(isHomeDocName("Lecture.PDF"));
  assert(isHomeDocName("notes.md"));
  assert(isHomeDocName("scratch.TXT"));
  assert(isHomeDocName("config.JSON"));
  assert(isHomeDocName("page.html"));
  assert(isHomeDocName("docker-compose.yml"));
  assert(isHomeDocName("Cargo.toml"));
  assert(isHtmlName("index.HTML"));
  assert(isNoteName("slide.htm"));
  assert(isNoteName("config.yaml"));
  assert(isNoteName("pyproject.toml"));
  assert(!isHomeDocName("image.png"));
  assert(isSyncthingTemp("~syncthing~Lecture.pdf.tmp"));
  assert(isSyncthingTemp(".syncthing.Lecture.pdf.tmp"));
  assert(!isHomeDocName("~syncthing~Lecture.pdf.tmp"));
  assert(shouldSkipDir(".stversions"));
  assert(shouldSkipDir(".obsidian"));
  assert(shouldSkipDir("node_modules"));
  assert(shouldSkipDir("$RECYCLE.BIN"));
  assert(!shouldSkipDir("Block 3"));
});

await test("text files count and filter as notes", () => {
  const raw = { name: "", rel: "", dirs: [], files: [
    { name: "a.pdf", rel: "a.pdf" },
    { name: "b.md", rel: "b.md" },
    { name: "c.txt", rel: "c.txt" },
  ] };
  const tree = prepareTree(raw, { kinds: ["pdf", "md"] });
  assertEq(tree.pdfCount, 1);
  assertEq(tree.mdCount, 2);
  assertEq(filterByKind(tree.files, "md").map((f) => f.name).join(","), "b.md,c.txt");
  assertEq(prepareTree(raw, { kinds: ["pdf"] }).files.length, 1);
});

await test("letterOf and folderHue are stable", () => {
  assertEq(letterOf("ecg.pdf"), "E");
  assertEq(letterOf("3 notes.pdf"), "#");
  assertEq(folderHue("Cardio"), folderHue("cardio"));
  const h = folderHue("Renal");
  assert(h >= 0 && h < 360);
});

await test("drive source tag: fits Drive's 124-byte entries and round-trips", () => {
  const rel = `${"Ünïcödé Folder/".repeat(20)}Lecture 12 — Cardiac cycle.pdf`;
  const props = sourceTagProperties({ rootId: "r_abc123", rootName: "Medical School", rel });
  const bytes = (s) => new TextEncoder().encode(s).length;
  for (const [k, v] of Object.entries(props)) assert(bytes(k) + bytes(v) <= 124, `${k} too long`);
  assert(Object.keys(props).length + 2 <= 30, "too many properties");
  assertEq(readSourceTag(props)?.rel, rel, "round trip");
  assertEq(readSourceTag(props)?.rootName, "Medical School");
});

await test("drive source tag: shorter path clears stale chunks on update", () => {
  const long = sourceTagProperties({ rootId: "r1", rel: "a/".repeat(120) + "x.pdf" });
  const short = sourceTagProperties({ rootId: "r1", rel: "x.pdf" }, { clearUnused: true });
  assertEq(short.p0, "x.pdf");
  assertEq(short.p1, null, "stale chunk deleted");
  const merged = { ...long, ...short };
  for (const k of Object.keys(merged)) if (merged[k] === null) delete merged[k];
  assertEq(readSourceTag(merged)?.rel, "x.pdf");
  assert(propertiesMatch(merged, short), "match after apply");
  assert(!propertiesMatch(long, short), "differs before apply");
});

await test("drive source tag: untagged or oversize paths", () => {
  assertEq(Object.keys(sourceTagProperties(null)).length, 0);
  assertEq(readSourceTag({ fingerprint: "x" }), null);
  const huge = sourceTagProperties({ rootId: "r1", rel: "z".repeat(5000) });
  assertEq(huge.pn, "0");
  assertEq(readSourceTag(huge), null);
  assertEq(chunkByBytes("😀😀😀", 5).join("|"), "😀|😀|😀");
});

await test("kind filter and count labels", () => {
  const tree = prepareTree(sample, { kinds: ["pdf", "md"] });
  const files = collectDeep(tree);
  assertEq(filterByKind(files, "pdf").length, 4);
  assertEq(filterByKind(files, "md").length, 2);
  assertEq(filterByKind(files, "all").length, 6);
  assertEq(kindCounts(tree, "md").pdfCount, 0);
  assertEq(countLabel(4, 2), "4 PDFs · 2 notes");
  assertEq(countLabel(0, 1), "1 note");
  assertEq(countLabel(1), "1 PDF");
  assertEq(countLabel(0, 0), "0 PDFs");
});

await test("fuzzy: path pieces match across folders, best match first", () => {
  const items = [
    { name: "ECG basics.pdf", path: "Med/Year 2/Block 3/Cardio" },
    { name: "ECG basics.pdf", path: "Med/Year 1/Block 1/Physio" },
    { name: "Renal L4.pdf", path: "Med/Year 2/Block 3/Renal" },
    { name: "Cardio overview.pdf", path: "Med/Year 2/Block 3/Cardio" },
  ];
  const hits = rankFuzzy(items, "cardio b3 ecg");
  assertEq(hits.length, 1, "only the Block 3 cardio ECG matches all pieces");
  assertEq(hits[0].path, "Med/Year 2/Block 3/Cardio");
  assert(fuzzyScore("ecg", "ECG basics.pdf", "x") > fuzzyScore("ecg", "Notes.pdf", "ECG folder"), "name hit beats path hit");
  assertEq(fuzzyScore("zzz", "ECG basics.pdf", "Med"), 0);
  assertEq(rankFuzzy(items, "cardio")[0].name, "Cardio overview.pdf", "name match ranks above folder match");
});

await test("jumpIndex: prefix jump, repeat-letter cycling, wraparound", () => {
  const labels = ["Anatomy", "Biochem", "Cardio", "Cell bio", "Chem", "Derm"];
  assertEq(jumpIndex(labels, "c", 0), 2);
  assertEq(jumpIndex(labels, "ce", 2), 3);
  assertEq(jumpIndex(labels, "cc", 2), 3, "second c moves to next c item");
  assertEq(jumpIndex(labels, "c", 4), 2, "wraps around");
  assertEq(jumpIndex(labels, "x", 0), -1);
  assertEq(jumpIndex(labels, "cardio", 0), 2);
});

await test("markdown meta: frontmatter title, tags list forms, excerpt", () => {
  const text = [
    "---",
    'title: "Cardiac cycle"',
    "tags:",
    "  - cardio",
    "  - '#block3'",
    "aliases: [cycle]",
    "---",
    "# Ignored heading",
    "",
    "The **cardiac cycle** has [[Systole|two phases]] and a [link](http://x).",
    "- Diastole fills the ventricles",
    "Third line is not shown",
  ].join("\n");
  const meta = parseMarkdownMeta(text, "cycle.md");
  assertEq(meta.title, "Cardiac cycle");
  assertEq(meta.tags.join(","), "cardio,block3");
  assertEq(meta.excerpt.length, 2);
  assert(!meta.excerpt.some((l) => l.includes("Ignored heading")), "headings are not excerpt lines");
  assertEq(meta.excerpt[0], "The cardiac cycle has two phases and a link.");
  assertEq(meta.excerpt[1], "Diastole fills the ventricles");
  assertEq(parseFrontmatter("tags: [a, 'b c']").tags.join("|"), "a|b c");
});

await test("markdown meta: heading, then file name; code fences skipped", () => {
  const h = parseMarkdownMeta("\uFEFF# Renal *clearance*\n\n```js\nconst x = 1;\n```\nGFR estimates filtration.", "renal.md");
  assertEq(h.title, "Renal clearance");
  assertEq(h.excerpt.join("|"), "GFR estimates filtration.");
  const plain = parseMarkdownMeta("just text\r\nmore", "My Note.md");
  assertEq(plain.title, "My Note");
  assertEq(plain.excerpt.join("|"), "just text|more");
  assertEq(parseMarkdownMeta("---\ntags: a, b\n---\nx", "t.md").tags.join(","), "a,b");
  assertEq(splitFrontmatter("no fm").fm, "");
  assertEq(stripInlineMarkdown("> - [x] Done `code` ==mark=="), "Done code mark");
});

await test("frontmatterType: only the frontmatter block counts", () => {
  assertEq(frontmatterType("---\ntitle: x\ntype: Topic-Note\n---\nbody"), "topic-note");
  assertEq(frontmatterType("\uFEFF---\r\ntype: \"class-note\"\r\n---\r\n"), "class-note");
  assertEq(frontmatterType("---\ntitle: x\n---\n\ntype: daily\n"), "", "a type: line in the body is not the note's type");
  assertEq(frontmatterType("# Heading\n---\ntype: daily\n---\n"), "", "a later --- block is not frontmatter");
  assertEq(frontmatterType("---\n---\nbody"), "");
  assertEq(frontmatterType("---\ntype:\n  - a\n---\n"), "", "a list-valued type is ignored");
  assertEq(frontmatterType(""), "");
});

await test("wikilinks: parse, resolve by name nearest the note, path suffix", () => {
  const w = parseWikilink("Cardiac cycle#Systole|the cycle");
  assertEq(w.target, "Cardiac cycle");
  assertEq(w.heading, "Systole");
  assertEq(w.alias, "the cycle");
  const files = [
    { name: "Cycle.md", rel: "Year 1/Cycle.md" },
    { name: "Cycle.md", rel: "Year 2/Cardio/Cycle.md" },
    { name: "ECG.pdf", rel: "Year 2/Cardio/ECG.pdf" },
    { name: "Index.md", rel: "Index.md" },
  ];
  assertEq(resolveWikilink("cycle", files, "Year 2/Cardio/Notes.md"), "Year 2/Cardio/Cycle.md", "same folder wins");
  assertEq(resolveWikilink("Cycle", files, "Year 1/Other.md"), "Year 1/Cycle.md");
  assertEq(resolveWikilink("Year 1/Cycle", files, "Index.md"), "Year 1/Cycle.md", "path form");
  assertEq(resolveWikilink("ECG.pdf", files, "Index.md"), "Year 2/Cardio/ECG.pdf", "explicit extension");
  assertEq(resolveWikilink("Missing", files, "Index.md"), null);
});

const DAY_MS = 86_400_000;

await test("frecency: recent opens outweigh old ones; jump back in ranks files and subfolders", () => {
  const now = Date.UTC(2026, 8, 27, 12);
  assertEq(frecencyScore([], now), 0);
  assertEq(frecencyScore([now - 1000], now), 100);
  assertEq(frecencyScore([now - 3 * DAY_MS], now), 70);
  assertEq(frecencyScore([now - 400 * DAY_MS], now), 8);
  assert(frecencyScore([now - 2 * DAY_MS], now) > frecencyScore([now - 60 * DAY_MS, now - 70 * DAY_MS, now - 80 * DAY_MS], now), "one recent open beats three old ones");

  const tree = prepareTree({
    name: "Med",
    rel: "",
    files: [{ name: "Syllabus.pdf", rel: "Syllabus.pdf", size: 1, mtime: 1 }],
    dirs: [
      { name: "Cardio", rel: "Cardio", files: [{ name: "ECG.pdf", rel: "Cardio/ECG.pdf" }, { name: "HF.pdf", rel: "Cardio/HF.pdf" }], dirs: [] },
      { name: "Renal", rel: "Renal", files: [{ name: "GFR.pdf", rel: "Renal/GFR.pdf" }], dirs: [] },
    ],
  });
  const opens = {
    "Cardio/ECG.pdf": [now - DAY_MS * 2, now - 1000],
    "Cardio/HF.pdf": [now - DAY_MS * 3],
    "Renal/GFR.pdf": [now - DAY_MS * 50],
  };
  const statsOf = (f) => (opens[f.rel] ? { opens: opens[f.rel] } : null);
  const jb = jumpBackIn(tree, statsOf, { now });
  assertEq(jb.files.map((x) => x.file.rel).join(","), "Cardio/ECG.pdf,Cardio/HF.pdf,Renal/GFR.pdf");
  assertEq(jb.files[0].file.dirRel, "Cardio");
  assertEq(jb.folders[0].dir.rel, "Cardio");
  assertEq(jb.folders[0].week, 2, "two Cardio files opened this week");
  assertEq(jb.folders[1].week, 0);
  const inCardio = jumpBackIn(tree.dirs[0], statsOf, { now });
  assertEq(inCardio.folders.length, 0, "no subfolders inside Cardio");
  assertEq(inCardio.files.length, 2);

  assertEq(readingProgress({ pageCount: 40, lastPage: 10 }), 0.25);
  assertEq(readingProgress({ pageCount: 0, lastPage: 3 }), null);
  assertEq(readingProgress({ pageCount: 4, lastPage: 9 }), 1);
});

await test("drive merge: same path marks local file, others become cloud-only in their folder", () => {
  assertEq(normalizeRel("a\\b//c/"), "a/b/c");
  assertEq(normalizeRel("../x.pdf"), null);
  assertEq(normalizeRel(""), null);
  const tree = prepareTree(
    {
      name: "Med",
      rel: "",
      files: [],
      dirs: [{ name: "Cardio", rel: "Cardio", files: [{ name: "ECG.pdf", rel: "Cardio/ECG.pdf" }], dirs: [] }],
    },
    { kinds: ["pdf", "md"] },
  );
  const copies = [
    { rel: "Cardio/ECG.pdf", doc: { id: "d1" } },
    { rel: "Cardio/New lecture.pdf", size: 10, doc: { id: "d2" } },
    { rel: "Renal/Week 1/GFR.pdf", doc: { id: "d3" } },
    { rel: "Moved.pdf", fingerprint: "fp-local", doc: { id: "d4" } },
    { rel: "../escape.pdf", doc: { id: "d5" } },
    { rel: "Cardio/New lecture.pdf", doc: { id: "dup" } },
  ];
  const merged = mergeDriveCopies(tree, copies, { localFps: new Set(["fp-local"]) });
  assertEq(merged.onDriveCount, 1);
  assertEq(merged.cloudCount, 2);
  const idx = indexTree(merged.tree);
  const cardio = idx.get("Cardio");
  assertEq(cardio.files.map((f) => f.name).join(","), "ECG.pdf,New lecture.pdf", "sorted with the local file");
  assertEq(cardio.files[0].drive.id, "d1");
  assert(!cardio.files[0].cloud, "local file is not cloud-only");
  assertEq(cardio.files[1].cloud.id, "d2");
  assertEq(idx.get("Renal/Week 1").files[0].cloud.id, "d3", "folders created for cloud-only files");
  assertEq(merged.tree.pdfCount, 3, "counts include cloud-only files");
  assertEq(tree.dirs[0].files.length, 1, "input tree untouched");
  assertEq(mergeDriveCopies(tree, []).tree, tree, "no copies → same tree");
});

await test("duplicates collapse to one row, preferring the local copy", () => {
  const rows = collapseCopies([
    { id: "a", fingerprint: "x", cloud: { id: "d" } },
    { id: "b", fingerprint: "x" },
    { id: "c" },
    { id: "d", fingerprint: "x" },
  ]);
  assertEq(rows.length, 2);
  assertEq(rows[0].id, "b", "local replaces cloud-only");
  assertEq(rows[0].copies, 3);
  assertEq(rows[1].id, "c");
  const used = collapseCopies([
    { id: "copy", fingerprint: "y", boost: 0 },
    { id: "opened", fingerprint: "y", boost: 12 },
    { id: "cloud", fingerprint: "y", boost: 30, cloud: { id: "e" } },
  ]);
  assertEq(used.length, 1);
  assertEq(used[0].id, "opened", "the copy actually used wins; a cloud copy never beats a local one");
  assertEq(used[0].copies, 3);
});

await test("drive eviction: only local-backed PDFs, oldest first; manual also drops unused ones", () => {
  const now = Date.UTC(2026, 8, 27);
  const GB = 1024 ** 3;
  const docs = [
    { id: "old-local", size: 2 * GB, lastUsed: now - 90 * DAY_MS, hasLocal: true },
    { id: "old-cloud-only", size: 2 * GB, lastUsed: now - 200 * DAY_MS, hasLocal: false },
    { id: "mid-local", size: 2 * GB, lastUsed: now - 20 * DAY_MS, hasLocal: true },
    { id: "new-local", size: 1 * GB, lastUsed: now - DAY_MS, hasLocal: true },
  ];
  const auto = planDriveEviction(docs, { capBytes: 5 * GB, now, mode: "auto" });
  assertEq(auto.totalBytes, 7 * GB);
  assertEq(auto.evict.map((d) => d.id).join(","), "old-local", "just enough to fit");
  assertEq(auto.afterBytes, 5 * GB);
  const under = planDriveEviction(docs, { capBytes: 10 * GB, now, mode: "auto" });
  assertEq(under.evict.length, 0, "under the cap nothing goes");
  const manual = planDriveEviction(docs, { capBytes: 10 * GB, now, mode: "manual" });
  assertEq(manual.evict.map((d) => d.id).join(","), "old-local", "unused 60+ days, cloud-only kept");
  const tight = planDriveEviction(docs, { capBytes: 1 * GB, now, mode: "auto" });
  assert(!tight.evict.some((d) => d.id === "old-cloud-only"), "never evicts a file with no local copy");
  assertEq(tight.evict.length, 3);
});

await test("pinned folders link across devices by name; roots.json merge", () => {
  const links = matchRootLinks(
    [
      { id: "L1", name: "Med School" },
      { id: "L2", name: "Research", linkId: "R2" },
      { id: "L3", name: "Other" },
    ],
    [
      { id: "R1", name: "med school" },
      { id: "R2", name: "Research" },
      { id: "L3", name: "Other" },
    ],
  );
  assertEq(links.length, 1);
  assertEq(links[0].localId, "L1");
  assertEq(links[0].remoteId, "R1");
  const merged = mergeRootLists([{ id: "R1", name: "Med School", devices: ["pc"] }], [{ id: "L1", name: "Med School", linkId: "R1" }, { id: "L9", name: "New" }], {
    device: "laptop",
    now: "t",
  });
  assert(merged.changed);
  assertEq(merged.roots.length, 2);
  assertEq(merged.roots.find((r) => r.id === "R1").devices.join(","), "pc,laptop");
  const again = mergeRootLists(merged.roots, [{ id: "L1", name: "Med School", linkId: "R1" }, { id: "L9", name: "New" }], { device: "laptop" });
  assert(!again.changed, "no change the second time");
});

await test("text search: tokens, word-prefix terms", () => {
  assertEq(searchTokens("IL-6  receptor il").join(","), "il,6,receptor");
  const terms = termsOf(["Aldosterone acts on the distal tubule.", "Renin–angiotensin system; ALDOSTERONE escape"]);
  assert(docMatchesTerms(terms, ["aldo"]), "prefix of a word matches");
  assert(docMatchesTerms(terms, ["renin", "angio"]), "both words present");
  assert(!docMatchesTerms(terms, ["sterone"]), "middle of a word doesn't match");
  assert(!docMatchesTerms(terms, ["aldosterone", "cortisol"]), "every word required");
  assert(!docMatchesTerms(terms, []), "empty query matches nothing");
});

await test("text search: page hits rank full + phrase matches first, with snippets", () => {
  const pages = [
    "Introduction to the adrenal gland.",
    "Cortisol rises in stress. Unrelated aldosterone mention far away from the other word renin.",
    "",
    "The renin angiotensin aldosterone system (RAAS) regulates blood pressure and potassium.",
  ];
  const res = findPageHits(pages, "renin aldosterone", { limit: 3 });
  assertEq(res.hits.length, 2, "only pages with a hit");
  assertEq(res.pageCount, 2);
  assertEq(res.hits[0].page, 4, "RAAS page wins on repeats/position");
  assert(res.hits.every((h) => h.all), "both pages have both words");
  const hitText = res.hits[0].segments.filter((s) => s.hit).map((s) => s.text.toLowerCase());
  assert(hitText.includes("renin") && hitText.includes("aldosterone"), "both words highlighted");
  const phrase = findPageHits(pages, "angiotensin aldosterone");
  assertEq(phrase.hits[0].page, 4);
  assert(phrase.hits[0].phrase && phrase.phrase, "exact phrase detected across punctuation/space");
  assertEq(phrase.hits[0].segments.find((s) => s.hit).text, "angiotensin aldosterone");
  const partial = findPageHits(pages, "adrenal cortisol");
  assertEq(partial.hits.length, 2, "no page has both → best partial pages");
  assert(!partial.hits[0].all);
  const long = findPageHits([`${"filler ".repeat(40)}needle here ${"tail ".repeat(40)}`], "needle");
  const segs = long.hits[0].segments;
  assertEq(segs[0].text, "…");
  assertEq(segs[segs.length - 1].text, "…");
  assert(segs.map((s) => s.text).join("").length < 260, "snippet is trimmed");
});

await test("scanned detection", () => {
  assertEq(sparsePages(["", "  x ", "A real paragraph of selectable text here."]).join(","), "1,2");
  assert(looksScanned(["", "", "Some real text on the only good page here."]));
  assert(!looksScanned(["Plenty of text on this page for sure.", "More text on this one as well, lots.", ""]));
  assert(!looksScanned([]));
});

await test("map rollup + children weights", () => {
  const now = 1_700_000_000_000;
  const raw = {
    name: "root",
    rel: "",
    files: [{ name: "big.pdf", rel: "big.pdf", size: 9_000_000, mtime: now - 10 * 86400000 }],
    dirs: [
      {
        name: "lectures",
        rel: "lectures",
        files: [
          { name: "a.pdf", rel: "lectures/a.pdf", size: 1_000_000, mtime: now - 1 * 86400000 },
          { name: "b.md", rel: "lectures/b.md", size: 2_000, mtime: now - 2 * 86400000 },
        ],
        dirs: [],
      },
      { name: "empty", rel: "empty", files: [], dirs: [] },
    ],
  };
  const tree = prepareTree(raw, { kinds: ["pdf", "md", "other"] });
  const statsOf = (f) => (f.rel === "lectures/a.pdf" ? { opens: [now - 3600000], lastOpenedAt: now - 3600000 } : null);
  const roll = rollupNode(tree.dirs.find((d) => d.name === "lectures"), statsOf, now);
  assertEq(roll.bytes, 1_002_000);
  assert(roll.lastTouch === now - 3600000, "open beats older mtime");
  assert(roll.score > 0);
  const kids = mapChildren(tree, statsOf, { now, metric: "size" });
  assertEq(kids.length, 3);
  const lectures = kids.find((k) => k.name === "lectures");
  const empty = kids.find((k) => k.name === "empty");
  const big = kids.find((k) => k.name === "big.pdf");
  assert(lectures.weight === 1_002_000 && big.weight === 9_000_000);
  assert(empty.weight === 1, "empty folder still visible");
  const byRecent = mapChildren(tree, statsOf, { now, metric: "recency" });
  assert(byRecent.find((k) => k.name === "lectures").weight > byRecent.find((k) => k.name === "empty").weight);
  assert(mapBrightness(now, now - 10 * 86400000, now) > mapBrightness(now - 10 * 86400000, now - 10 * 86400000, now));
});

await test("treemap layout fills the box and preserves area shares", () => {
  const items = [
    { name: "a", weight: 6 },
    { name: "b", weight: 3 },
    { name: "c", weight: 1 },
  ];
  const laid = layoutTreemap(items, 100, 50);
  assertEq(laid.length, 3);
  const area = (c) => c.w * c.h;
  const totalArea = laid.reduce((s, c) => s + area(c), 0);
  assert(Math.abs(totalArea - 5000) < 1, `area ${totalArea}`);
  const a = laid.find((c) => c.name === "a");
  assert(Math.abs(area(a) / totalArea - 0.6) < 0.02, "largest ~60%");
  for (const c of laid) {
    assert(c.w > 0 && c.h > 0);
    assert(c.x >= -0.01 && c.y >= -0.01);
    assert(c.x + c.w <= 100.01 && c.y + c.h <= 50.01);
  }
  assertEq(layoutTreemap([], 100, 50).length, 0);
  assertEq(layoutTreemap(items, 0, 50).length, 0);
  // Wide canvas: biggest on the left, others stacked to its right (mock layout).
  const mosaic = layoutTreemap(
    [
      { name: "big", weight: 50 },
      { name: "mid", weight: 20 },
      { name: "s1", weight: 8 },
      { name: "s2", weight: 7 },
      { name: "s3", weight: 5 },
    ],
    1000,
    620,
  );
  const big = mosaic.find((c) => c.name === "big");
  assert(big && big.x < 1, "biggest starts on the left");
  assert(big.h > 620 * 0.55, "biggest is tall");
  const right = mosaic.filter((c) => c.name !== "big");
  assert(right.every((c) => c.x >= big.w - 2), "others sit to the right of biggest");
  assert(new Set(right.map((c) => Math.round(c.y))).size > 1, "others stack vertically");
});

await test("map prepare: folders mosaic + file squares, no Other", () => {
  const many = Array.from({ length: 40 }, (_, i) => ({
    kind: i % 2 === 0 ? "dir" : "file",
    name: `n${i}`,
    rel: `n${i}`,
    bytes: (40 - i) * 1000,
    weight: (40 - i) * 1000,
    lastTouch: 0,
    score: 0,
  }));
  const folders = prepareMapItems(many);
  const files = prepareMapFiles(many);
  assertEq(folders.length, 20);
  assertEq(files.length, 20);
  assert(folders.every((p) => p.kind === "dir" && p.layoutWeight > 0 && p.rel));
  assert(files.every((p) => p.kind === "file" && Number.isFinite(p.colorIndex)));
  assert(!folders.some((p) => p.kind === "other") && !files.some((p) => p.kind === "other"));
  const tiny = folders[folders.length - 1];
  const big = folders[0];
  assert(tiny.layoutWeight / big.layoutWeight >= 0.04, "tiny folders stay visible");
  assert(mapBoardHeight(20) > mapBoardHeight(4));
});

await test("other files: counted, filtered, labelled; junk stays hidden", () => {
  const raw = {
    name: "root",
    rel: "",
    files: [
      { name: "a.pdf", rel: "a.pdf" },
      { name: "b.md", rel: "b.md" },
      { name: "scan.docx", rel: "scan.docx" },
      { name: "pic.PNG", rel: "pic.PNG" },
    ],
    dirs: [{ name: "only-other", rel: "only-other", files: [{ name: "x.zip", rel: "only-other/x.zip" }], dirs: [] }],
  };
  const tree = prepareTree(raw, { kinds: ["pdf", "md", "other"] });
  assert(tree.pdfCount === 1 && tree.mdCount === 1 && tree.otherCount === 3, "deep counts");
  assert(tree.dirs.length === 1, "a folder holding only other files is kept");
  assert(prepareTree(raw, { kinds: ["pdf", "md"] }).dirs.length === 1, "empty-looking folders stay visible");
  assert(filterByKind(tree.files, "other").length === 2 && filterByKind(tree.files, "all").length === 4);
  const c = kindCounts(tree, "other");
  assert(c.pdfCount === 0 && c.mdCount === 0 && c.otherCount === 3);
  assert(countLabel(1, 1, 3) === "1 PDF · 1 note · 3 other" && countLabel(0, 0, 2) === "2 other");
  assert(isOtherName("scan.docx") && !isOtherName("a.pdf") && !isOtherName("b.md"));
  for (const junk of [".DS_Store", "Thumbs.db", "desktop.ini", "~$report.docx", "dl.crdownload", ".git"]) assert(isJunkFileName(junk) && !isOtherName(junk), junk);
  assert(extLabel("scan.docx") === "DOCX" && extLabel("noext") === "FILE");
});

console.log("home-model tests done");
