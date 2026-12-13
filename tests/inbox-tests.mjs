/**
 * Inbox (P3a): add-box hints, frontmatter and routing trail, preview parser, the five triage
 * actions against a fake journal (entry exists, Undo restores), stuck marker, network log.
 * Run: node tests/inbox-tests.mjs
 */
import fs from "node:fs";
import { createNodeHarness } from "./node-harness.mjs";
import { addNoteParts, captureNoteText, guessKind, parseCaptureItem, parseHints, sourceGroup } from "../js/capture/captureFormat.js";
import { appendRouted, readFrontmatter, setFields } from "../js/capture/frontmatter.js";
import { fetchPreview, fillPreview, needsPreview, parsePreview } from "../js/capture/linkPreview.js";
import { clearNetLog, netCall, readNetLog } from "../js/capture/net.js";
import { addToNote, createUndoStack, fileInFolder, keepIt, makeTodos, previewAttachmentRels, rewriteInboxAttachmentsToKeep, throwAway, todoLinesFor } from "../js/inbox/actions.js";
import { nextRank, rankAfter } from "../js/inbox/rank.js";
import { routedEntry, waitingLabel } from "../js/inbox/trail.js";
import { destRel, newBook, mergeDestinations, parseDestination, routeToDestination } from "../js/inbox/destinations.js";
import { suggestPlaces } from "../js/inbox/suggest.js";
import { ASK_AT, filingRel, matchingRules, parseFilingRule, recordDecision, removeFilingRule, ruleSuggestions, setFilingStatus, traitsOf } from "../js/inbox/filingRules.js";

const { test, finish, assert, assertEq, assertThrows } = createNodeHarness("inbox");
const NO_LISTS = [];
const STARTER_LISTS = [
  { id: "st", name: "Short term" },
  { id: "lt", name: "Long term" },
  { id: "id", name: "Ideas" },
];

/** An in-memory vault with a journal: every write, move and quarantine leaves an entry. */
function fakeVault(files = {}) {
  const fsMap = new Map(Object.entries(files));
  const journal = [];
  const entry = (op, rel, extra = {}) => journal.push({ op, rel, actor: "human", ...extra });
  const numbered = (rel) => {
    if (!fsMap.has(rel)) return rel;
    const dot = rel.lastIndexOf(".");
    for (let n = 2; n < 100; n += 1) {
      const c = `${rel.slice(0, dot)} (${n})${rel.slice(dot)}`;
      if (!fsMap.has(c)) return c;
    }
    throw new Error("no free name");
  };
  const moveFile = (rel, destDir, reason, op) => {
    if (!fsMap.has(rel)) throw new Error(`${rel} isn't there`);
    const toRel = numbered(`${destDir ? `${destDir}/` : ""}${rel.split("/").pop()}`);
    fsMap.set(toRel, fsMap.get(rel));
    fsMap.delete(rel);
    entry(op, rel, { to: toRel, reason });
    return toRel;
  };
  const ops = {
    async readText(rel) {
      if (!fsMap.has(rel)) throw new Error(`${rel} isn't there`);
      return fsMap.get(rel);
    },
    async writeText(rel, text, { reason } = {}) {
      entry(fsMap.has(rel) ? "edit" : "create", rel, { reason, before: fsMap.get(rel) ?? null, after: text });
      fsMap.set(rel, text);
    },
    async createFile(rel, text, { reason } = {}) {
      if (fsMap.has(rel)) throw new Error("exists");
      entry("create", rel, { reason, before: null, after: text });
      fsMap.set(rel, text);
    },
    async exists(rel) {
      return fsMap.has(rel);
    },
    async companions(rel) {
      const stem = rel.replace(/\.md$/i, "");
      return [...fsMap.keys()].filter((k) => k !== rel && k.startsWith(`${stem}.`));
    },
    async move(rel, destDir, { reason, companions = [] } = {}) {
      const toRel = moveFile(rel, destDir, reason, "move");
      const moved = [];
      for (const c of companions) moved.push({ rel: c, toRel: moveFile(c, destDir, reason, "move") });
      return { toRel, companions: moved };
    },
    async quarantine(rel, { reason, companions = [] } = {}) {
      const dir = `_Quarantine/${rel.split("/").slice(0, -1).join("/")}`;
      const toRel = moveFile(rel, dir, reason, "quarantine");
      const moved = [];
      for (const c of companions) moved.push({ rel: c, toRel: moveFile(c, dir, reason, "quarantine") });
      return { toRel, companions: moved };
    },
    async keepRanks() {
      return [...fsMap.entries()].filter(([k]) => /^Keep\/[^/]+\.md$/.test(k)).map(([, t]) => readFrontmatter(t).fm.rank).filter(Boolean);
    },
  };
  return { ops, fsMap, journal };
}

const NOW = new Date(2026, 11, 4, 10, 30, 0);
const CAP = captureNoteText("Read the gut paper fri #research", { now: new Date(2026, 10, 20, 9, 0, 0), source: "add-panel", kind: "note", why: "for the GI block", labels: ["research"] });
const LINK = captureNoteText("https://example.org/a", { now: new Date(2026, 11, 3, 9, 0, 0), source: "phone-pixel", kind: "link", url: "https://example.org/a" });
const LIST = captureNoteText("- [ ] email Dr. Sackett tomorrow\n- [x] done already\n- [ ] book room dec 12 #boards", { now: new Date(2026, 11, 3, 9, 0, 0), kind: "list", labels: ["school"] });

// ---------- Add box ----------
await test("guessKind: link, checklist, note", () => {
  assertEq(guessKind("https://example.org/x"), "link");
  assertEq(guessKind("- [ ] one\n- [ ] two"), "list");
  assertEq(guessKind("see https://example.org and think"), "note");
  assertEq(guessKind(""), "note");
});

await test("parseHints requires lists (pass [] if none)", () => {
  assertThrows(() => parseHints("call mom fri", NOW), "lists omitted");
  assertThrows(() => parseHints("call mom fri", NOW, null), "lists null");
  assertEq(parseHints("call mom tomorrow", NOW, NO_LISTS).day, "2026-12-05");
});

await test("parseHints: a URL ending in /fri is not a day", () => {
  assertEq(parseHints("see https://a.com/fri and may", NOW, NO_LISTS).day, "");
  assertEq(parseHints("read https://docs.example/path/fri", NOW, NO_LISTS).day, "");
});

await test("parseHints: jan 3 exam and 12 dec resolve via parseWhen", () => {
  assertEq(parseHints("jan 3 exam", NOW, NO_LISTS).day, "2027-01-03");
  assertEq(parseHints("poster due 12 dec", NOW, NO_LISTS).day, "2026-12-12");
  assertEq(parseHints("poster due dec 12", NOW, NO_LISTS).day, "2026-12-12");
  assertEq(parseHints("on 2026-12-20 do it", NOW, NO_LISTS).day, "2026-12-20");
  assertEq(parseHints("email Dr. Sackett fri #research", NOW, NO_LISTS).day, "2026-12-11");
});

await test("parseHints: #short-term → listId only with live lists; other #tags in labels[]; title keeps them", () => {
  const text = "call mom #research #short-term";
  const without = parseHints(text, NOW, NO_LISTS);
  assertEq(without.listId, "", "no lists → no listId");
  assertEq(JSON.stringify(without.labels), '["research","short-term"]');
  assertEq(without.title, "call mom #research #short-term", "title unchanged when lists are empty");

  const withList = parseHints(text, NOW, STARTER_LISTS);
  assertEq(withList.listId, "st");
  assertEq(JSON.stringify(withList.labels), '["research","short-term"]');
  assertEq(withList.title, "call mom #research", "list tag removed; other #tags stay in title");

  const withDay = parseHints("email Dr. Sackett fri #research", NOW, STARTER_LISTS);
  assertEq(withDay.day, "2026-12-11");
  assertEq(withDay.title, "email Dr. Sackett #research");
  assertEq(JSON.stringify(withDay.labels), '["research"]');
});

await test("captureNoteText writes why, labels and preview fields; link why is the body", () => {
  const t = captureNoteText("hello", { now: NOW, why: "because", labels: ["a", "b c"] });
  const { fm } = readFrontmatter(t);
  assertEq(fm.why, "because");
  assertEq(JSON.stringify(fm.labels), '["a","b c"]');
  const l = captureNoteText("https://x.org", { now: NOW, kind: "link", url: "https://x.org", why: "ignored here", preview: { title: "T: x", description: "D", site: "x.org" } });
  const lf = readFrontmatter(l).fm;
  assertEq(lf.title, "T: x");
  assert(!("why" in lf), "link keeps why in the body");
});

await test("parseCaptureItem returns why, labels, status, trail and source group", () => {
  const item = parseCaptureItem(CAP, "Inbox/x.md");
  assertEq(item.why, "for the GI block");
  assertEq(item.labels[0], "research");
  assertEq(item.status, "new");
  assertEq(item.group, "box");
  assertEq(parseCaptureItem(LINK, "Inbox/y.md").group, "phone");
  assertEq(sourceGroup("recorder"), "voice");
  assertEq(sourceGroup("web-clipper"), "web");
});

await test("a link saved with a why line keeps the url first and the why as the body under it", () => {
  const parts = addNoteParts({ text: "https://example.org/a", why: "for the boards talk" });
  assertEq(parts.kind, "link");
  const t = captureNoteText(parts.body, { now: NOW, kind: parts.kind, url: parts.url, why: "for the boards talk" });
  const item = parseCaptureItem(t, "Inbox/l.md");
  assertEq(item.title, "https://example.org/a");
  assertEq(item.why, "for the boards talk");
  assertEq(item.url, "https://example.org/a");
});

// ---------- Frontmatter + trail ----------
await test("setFields keeps unknown lines and the body byte for byte", () => {
  const src = "---\ntype: capture\nfuture-field: keep me # comment\nstatus: new\n---\n\nBody line\n";
  const out = setFields(src, { status: "triaged", pinned: true });
  assert(out.includes("future-field: keep me # comment"), "unknown line");
  assert(out.endsWith("\n\nBody line\n"), "body");
  assertEq(readFrontmatter(out).fm.status, "triaged");
  assertEq(readFrontmatter(out).fm.pinned, true);
});

await test("appendRouted adds entries in the Capture shape and never drops earlier ones", () => {
  const e1 = routedEntry({ to: "Keep", as: "keep", now: NOW });
  const e2 = routedEntry({ to: "Tasks, 2", as: "task", by: "ai-suggested-accepted", now: NOW });
  let t = appendRouted(CAP, e1);
  t = appendRouted(t, e2);
  const { fm } = readFrontmatter(t);
  assertEq(fm.status, "routed");
  assertEq(fm.routed.length, 2);
  assertEq(fm.routed[0].to, "Keep");
  assertEq(fm.routed[1].to, "Tasks, 2");
  assertEq(fm.routed[1].by, "ai-suggested-accepted");
  assert(/^\s{2}- \{ to: "Keep", as: keep, ts: 2026-12-04T10:30:00[+-]\d\d:\d\d, by: human \}$/m.test(t), "line shape");
});

// ---------- Rank ----------
await test("rankAfter is strictly greater and sorts after every earlier key", () => {
  assertEq(nextRank([]), "a0");
  assertEq(rankAfter("a0"), "a1");
  assertEq(rankAfter("a9"), "aa");
  assertEq(rankAfter("az"), "az1");
  const ranks = ["a0", "a1", "a0V"];
  assert(nextRank(ranks) > "a1", "after max");
});

// ---------- Triage actions ----------
await test("Keep it: moves to Keep/, sets the card fields, keeps labels, journals, Undo restores", async () => {
  const v = fakeVault({ "Inbox/cap.md": CAP, "Keep/old.md": "---\ntype: keep-card\nrank: a3\n---\nx" });
  const res = await keepIt(v.ops, "Inbox/cap.md", { now: NOW });
  assertEq(res.to, "Keep/cap.md");
  assert(!v.fsMap.has("Inbox/cap.md"), "left Inbox");
  const { fm } = readFrontmatter(v.fsMap.get("Keep/cap.md"));
  assertEq(fm.type, "keep-card");
  assertEq(fm.keep, true);
  assertEq(fm.color, "plain");
  assertEq(fm.pinned, false);
  assertEq(fm.archived, false);
  assertEq(fm.kind, "note");
  assertEq(fm.rank, "a4");
  assert(/^rank: "a4"\s*$/m.test(v.fsMap.get("Keep/cap.md")), "rank quoted per Keep contract");
  assert(!/^tags:/m.test(v.fsMap.get("Keep/cap.md")), "capture tags dropped");
  assert(!/^privacy:/m.test(v.fsMap.get("Keep/cap.md")), "capture privacy dropped");
  assert(!/^date:/m.test(v.fsMap.get("Keep/cap.md")), "capture date dropped");
  assertEq(fm.labels[0], "research");
  assertEq(fm.status, "routed");
  assertEq(fm.routed[0].to, "Keep");
  assert(v.journal.some((e) => e.op === "move" && e.rel === "Inbox/cap.md" && e.to === "Keep/cap.md" && e.reason === "inbox triage: keep it"), "move journaled");
  assert(v.journal.some((e) => e.op === "edit" && e.rel === "Inbox/cap.md" && e.reason === "inbox triage: keep it"), "edit journaled with reason");
  const undo = await res.undo();
  assertEq(undo.ok, true);
  assertEq(v.fsMap.get("Inbox/cap.md"), CAP);
  assert(!v.fsMap.has("Keep/cap.md"), "gone from Keep");
});

await test("Keep it: a PDF beside the capture travels with it", async () => {
  const v = fakeVault({ "Inbox/doc.md": CAP, "Inbox/doc.pdf": "PDFBYTES" });
  await keepIt(v.ops, "Inbox/doc.md", { now: NOW });
  assert(v.fsMap.has("Keep/doc.pdf"), "pdf moved");
});

await test("Keep it: preview picture moves to Keep/_attachments and image path is rewritten", async () => {
  const img = "Inbox/_attachments/cap1/preview.jpg";
  const link = captureNoteText("https://example.org/a", {
    now: NOW,
    source: "add-panel",
    kind: "link",
    url: "https://example.org/a",
    preview: { title: "A", description: "D", site: "example.org", image: img },
  });
  assertEq(JSON.stringify(previewAttachmentRels(link)), JSON.stringify([img]));
  assert(rewriteInboxAttachmentsToKeep(link).includes("image: Keep/_attachments/cap1/preview.jpg"), "rewrite");
  const v = fakeVault({ "Inbox/cap1.md": link, [img]: "JPEGBYTES" });
  const res = await keepIt(v.ops, "Inbox/cap1.md", { now: NOW });
  assertEq(res.to, "Keep/cap1.md");
  assert(!v.fsMap.has(img), "left Inbox attachments");
  assert(v.fsMap.has("Keep/_attachments/cap1/preview.jpg"), "under Keep attachments");
  const card = v.fsMap.get("Keep/cap1.md");
  assert(card.includes("image: Keep/_attachments/cap1/preview.jpg"), "frontmatter path");
  assert(!card.includes("Inbox/_attachments/"), "no Inbox attachment path left");
  const undo = await res.undo();
  assertEq(undo.ok, true);
  assert(v.fsMap.has(img) && !v.fsMap.has("Keep/_attachments/cap1/preview.jpg"), "picture back");
  assertEq(v.fsMap.get("Inbox/cap1.md"), link);
});

await test("Keep it: a failed move puts the capture text back", async () => {
  const v = fakeVault({ "Inbox/cap.md": CAP });
  v.ops.move = async () => {
    throw new Error("disk full");
  };
  let threw = false;
  try {
    await keepIt(v.ops, "Inbox/cap.md", { now: NOW });
  } catch {
    threw = true;
  }
  assert(threw, "error surfaces");
  assertEq(v.fsMap.get("Inbox/cap.md"), CAP);
});

await test("File in a folder: moves, records the trail, Undo restores", async () => {
  const v = fakeVault({ "Inbox/cap.md": CAP });
  const res = await fileInFolder(v.ops, "Inbox/cap.md", "School/GI", { now: NOW });
  assertEq(res.to, "School/GI/cap.md");
  const { fm } = readFrontmatter(v.fsMap.get("School/GI/cap.md"));
  assertEq(fm.status, "routed");
  assertEq(fm.routed[0].to, "School/GI");
  assertEq(fm.routed[0].as, "file");
  await res.undo();
  assertEq(v.fsMap.get("Inbox/cap.md"), CAP);
});

await test("Throw away goes to quarantine, never deletes, and Undo brings it back", async () => {
  const v = fakeVault({ "Inbox/cap.md": CAP });
  const res = await throwAway(v.ops, "Inbox/cap.md", { now: NOW });
  assertEq(res.to, "_Quarantine/Inbox/cap.md");
  assert(v.journal.some((e) => e.op === "quarantine" && e.rel === "Inbox/cap.md"), "quarantine journaled");
  assertEq(readFrontmatter(v.fsMap.get("_Quarantine/Inbox/cap.md")).fm.status, "archived");
  assert(![...v.fsMap.keys()].includes("Inbox/cap.md"), "not in Inbox");
  assert(v.journal.every((e) => e.op !== "delete"), "no delete anywhere");
  await res.undo();
  assertEq(v.fsMap.get("Inbox/cap.md"), CAP);
});

await test("Add to a note: appends a section with a link back; the capture leaves the Inbox for Sorted/ with its trail; Undo", async () => {
  const noteText = "# GI notes\n\nExisting line\n";
  const v = fakeVault({ "Inbox/cap.md": CAP, "School/GI.md": noteText });
  const res = await addToNote(v.ops, "Inbox/cap.md", "School/GI.md", { now: NOW });
  const note = v.fsMap.get("School/GI.md");
  assert(note.startsWith(noteText.trimEnd()), "existing text kept");
  assert(note.includes("## Read the gut paper fri #research"), "section heading");
  assert(note.includes("[[Sorted/cap]]"), "link back to where the capture lives now");
  assert(note.includes("for the GI block"), "why line");
  assert(!v.fsMap.has("Inbox/cap.md"), "gone from Inbox");
  const { fm } = readFrontmatter(v.fsMap.get("Sorted/cap.md"));
  assertEq(fm.status, "routed");
  assertEq(fm.routed[0].as, "note");
  assert(v.journal.filter((e) => e.rel === "School/GI.md").length === 1, "note edit journaled");
  const undo = await res.undo();
  assertEq(undo.ok, true);
  assertEq(v.fsMap.get("School/GI.md"), noteText);
  assertEq(v.fsMap.get("Inbox/cap.md"), CAP);
});

await test("Add to a note: Undo refuses when the note changed since", async () => {
  const v = fakeVault({ "Inbox/cap.md": CAP, "School/GI.md": "a\n" });
  const res = await addToNote(v.ops, "Inbox/cap.md", "School/GI.md", { now: NOW });
  v.fsMap.set("School/GI.md", `${v.fsMap.get("School/GI.md")}someone typed this\n`);
  const undo = await res.undo();
  assertEq(undo.ok, false);
  assert(v.fsMap.get("School/GI.md").includes("someone typed this"), "later text kept");
});

await test("todoLinesFor: unticked checklist lines, day words, labels, link back, list id", () => {
  const lines = todoLinesFor(LIST, "Inbox/l.md", { listId: "st", now: NOW });
  assertEq(lines.length, 2);
  assertEq(lines[0], "- [ ] email Dr. Sackett ([[Inbox/l]]) 📅 2026-12-05 #school [list:: st]");
  assert(lines[1].includes("📅 2026-12-12"), "dec 12");
  assert(lines[1].includes("book room") && !lines[1].includes("dec 12 #boards ([["), "day stripped from title");
  assert(lines[1].includes("#boards") && lines[1].includes("#school"), "tags");
  const single = todoLinesFor(CAP, "Inbox/cap.md", { now: NOW });
  assertEq(single.length, 1);
  assert(single[0].startsWith("- [ ] Read the gut paper"), single[0]);
  assert(single[0].includes("([[Inbox/cap]]) 📅 2026-12-11"), single[0]);
  assert(single[0].includes("#research"), single[0]);
  assert(!single[0].includes(" fri "), "day word stripped from title");
});

await test("todoLinesFor links to wherever the capture now lives (a Keep card keeps a working link)", () => {
  const lines = todoLinesFor(CAP, "Keep/cap.md", { now: NOW });
  assert(lines[0].includes("([[Keep/cap]])"), lines[0]);
});

await test("Make to-dos: appends to an existing to-do note; creates it when missing; Undo both", async () => {
  const v = fakeVault({ "Inbox/l.md": LIST, "Todo/Short term.md": "- [ ] old thing [list:: st]\n" });
  const r1 = await makeTodos(v.ops, "Inbox/l.md", { noteRel: "Todo/Short term.md", listId: "st" }, { now: NOW });
  assertEq(r1.lines.length, 2);
  assert(v.fsMap.get("Todo/Short term.md").startsWith("- [ ] old thing [list:: st]\n\n- [ ] email"), "appended");
  assert(!v.fsMap.has("Inbox/l.md"), "gone from Inbox");
  assertEq(readFrontmatter(v.fsMap.get("Sorted/l.md")).fm.routed[0].as, "task");
  assert(v.fsMap.get("Todo/Short term.md").includes("[[Sorted/l]]"), "links to Sorted/");
  await r1.undo();
  assertEq(v.fsMap.get("Todo/Short term.md"), "- [ ] old thing [list:: st]\n");
  assertEq(v.fsMap.get("Inbox/l.md"), LIST);

  const r2 = await makeTodos(v.ops, "Inbox/l.md", { noteRel: "Todo/Ideas.md", listId: "id" }, { now: NOW });
  assert(v.fsMap.has("Todo/Ideas.md"), "created");
  assert(v.journal.some((e) => e.op === "create" && e.rel === "Todo/Ideas.md"), "create journaled");
  await r2.undo();
  assert(!v.fsMap.has("Todo/Ideas.md"), "quarantined, not in Todo");
  assert(v.fsMap.has("_Quarantine/Todo/Ideas.md"), "kept in quarantine");
});

await test("the Z undo stack runs last action first and keeps an action it could not undo", async () => {
  const v = fakeVault({ "Inbox/a.md": CAP, "Inbox/b.md": CAP });
  const stack = createUndoStack();
  const a = await throwAway(v.ops, "Inbox/a.md", { now: NOW });
  stack.push(a.label, a.undo);
  const b = await keepIt(v.ops, "Inbox/b.md", { now: NOW });
  stack.push(b.label, b.undo);
  assertEq(stack.size, 2);
  assertEq((await stack.undo()).label, "Kept it");
  assert(v.fsMap.has("Inbox/b.md"), "b back");
  assert(!v.fsMap.has("Inbox/a.md"), "a still away");
  assertEq((await stack.undo()).ok, true);
  assert(v.fsMap.has("Inbox/a.md"), "a back");
  assertEq((await stack.undo()).ok, false);
});

await test("20 captures triaged in a row each leave one trail entry", async () => {
  const files = {};
  for (let i = 0; i < 20; i += 1) files[`Inbox/c${i}.md`] = CAP;
  const v = fakeVault(files);
  for (let i = 0; i < 20; i += 1) {
    if (i % 4 === 0) await keepIt(v.ops, `Inbox/c${i}.md`, { now: NOW });
    else if (i % 4 === 1) await fileInFolder(v.ops, `Inbox/c${i}.md`, "School", { now: NOW });
    else if (i % 4 === 2) await throwAway(v.ops, `Inbox/c${i}.md`, { now: NOW });
    else await addToNote(v.ops, `Inbox/c${i}.md`, "School/n.md", { now: NOW }).catch(() => {});
  }
  const all = [...v.fsMap.entries()].filter(([k]) => /c\d+\.md$/.test(k));
  assertEq(all.length, 20);
  const noNote = all.filter(([, t]) => readFrontmatter(t).fm.routed?.length === 1).length;
  assert(noNote >= 15, `trail entries: ${noNote}`);
});

// ---------- Stuck marker ----------
await test("waitingLabel: only for captures still new after 7 days", () => {
  const item = (created, status = "new") => ({ created, status });
  const now = Date.parse("2026-12-10T12:00:00-06:00");
  assertEq(waitingLabel(item("2026-12-04T09:00:00-06:00"), now), "");
  assertEq(waitingLabel(item("2026-12-03T09:00:00-06:00"), now), "waiting 7 days");
  assertEq(waitingLabel(item("2026-11-20T09:00:00-06:00"), now), "waiting 20 days");
  assertEq(waitingLabel(item("2026-11-20T09:00:00-06:00", "routed"), now), "");
  assertEq(waitingLabel({ status: "new" }, now), "");
});

// ---------- Link preview ----------
const sample = (n) => fs.readFileSync(new URL(`./fixtures/previews/${n}`, import.meta.url), "utf8");

await test("parsePreview on saved samples", () => {
  const a = parsePreview(sample("og-article.html"), "https://news.example.com/a/1");
  assertEq(a.title, "Gut microbiome & the “second brain”");
  assertEq(a.description, "How gut bacteria talk to the nervous system.");
  assertEq(a.site, "Example News");
  assertEq(a.imageUrl, "https://news.example.com/images/gut.jpg");
  const b = parsePreview(sample("plain-title-only.html"), "https://www.site.org/x");
  assertEq(b.title, "Just a page title");
  assertEq(b.description, "Plain description");
  assertEq(b.site, "site.org");
  assertEq(b.imageUrl, "");
  const c = parsePreview(sample("twitter-cards.html"), "https://x.com/u/status/1");
  assertEq(c.title, "A post");
  assertEq(c.imageUrl, "https://cdn.example.net/p.png");
  const d = parsePreview(sample("empty-shell.html"), "https://spa.example.org/");
  assertEq(d.title, "");
});

await test("fetchPreview: empty page, bad status and timeouts all end as a plain link, never an error", async () => {
  const empty = await fetchPreview("https://spa.example.org/", { net: async () => ({ ok: true, status: 200, contentType: "text/html", finalUrl: "https://spa.example.org/", text: sample("empty-shell.html") }) });
  assertEq(empty.ok, false);
  const down = await fetchPreview("https://x.org/", { net: async () => ({ ok: false, status: 0, error: "The site took too long." }) });
  assertEq(down.ok, false);
  assertEq(down.error, "The site took too long.");
  const pdf = await fetchPreview("https://x.org/a.pdf", { net: async () => ({ ok: true, status: 200, contentType: "application/pdf", text: "%PDF" }) });
  assertEq(pdf.ok, false);
});

await test("fillPreview fills once, writes through the journaled edit, never re-fetches", async () => {
  const v = fakeVault({ "Inbox/l.md": LINK });
  let calls = 0;
  const net = async (url, o) => {
    calls += 1;
    if (o.as === "bytes") return { ok: true, status: 200, contentType: "image/png", bytes: new Uint8Array([1, 2, 3]) };
    return { ok: true, status: 200, contentType: "text/html", finalUrl: url, text: sample("og-article.html") };
  };
  const saved = [];
  const ops = { ...v.ops, saveBinary: async (rel, bytes) => (saved.push([rel, bytes.length]), true) };
  assert(needsPreview(v.fsMap.get("Inbox/l.md")), "needs one");
  const r = await fillPreview(ops, "Inbox/l.md", { net });
  assertEq(r.status, "filled");
  const { fm } = readFrontmatter(v.fsMap.get("Inbox/l.md"));
  assertEq(fm.title, "Gut microbiome & the “second brain”");
  assertEq(fm.site, "Example News");
  assertEq(fm.image, "Inbox/_attachments/l/preview.png");
  assertEq(saved[0][0], "Inbox/_attachments/l/preview.png");
  assert(v.journal.some((e) => e.op === "edit" && e.reason === "link preview"), "journaled");
  const before = calls;
  assertEq((await fillPreview(ops, "Inbox/l.md", { net })).status, "skipped");
  assertEq(calls, before);
});

await test("fillPreview with no way to store pictures still fills the text and leaves no image field", async () => {
  const v = fakeVault({ "Inbox/l.md": LINK });
  const net = async (url) => ({ ok: true, status: 200, contentType: "text/html", finalUrl: url, text: sample("og-article.html") });
  await fillPreview(v.ops, "Inbox/l.md", { net });
  const { fm } = readFrontmatter(v.fsMap.get("Inbox/l.md"));
  assert(fm.title, "title");
  assert(!("image" in fm), "no image path without a saved copy");
});

await test("a failed preview leaves the capture exactly as it was", async () => {
  const v = fakeVault({ "Inbox/l.md": LINK });
  const r = await fillPreview(v.ops, "Inbox/l.md", { net: async () => ({ ok: false, status: 0, error: "No network available." }) });
  assertEq(r.status, "failed");
  assertEq(v.fsMap.get("Inbox/l.md"), LINK);
  assertEq(v.journal.length, 0);
});

// ---------- The one logged network function ----------
await test("netCall logs host and path (never the query) and never throws", async () => {
  clearNetLog();
  const ok = await netCall("https://example.org/p?token=secret", {
    purpose: "link preview",
    fetchImpl: async () => ({ ok: true, status: 200, url: "https://example.org/p", headers: { get: () => "text/html" }, arrayBuffer: async () => new TextEncoder().encode("<title>x</title>").buffer }),
  });
  assertEq(ok.ok, true);
  assertEq(ok.text, "<title>x</title>");
  const bad = await netCall("https://example.org/q", { purpose: "link preview", fetchImpl: async () => { throw new Error("offline"); } });
  assertEq(bad.ok, false);
  const notWeb = await netCall("file:///etc/passwd", { purpose: "x" });
  assertEq(notWeb.ok, false);
  const log = readNetLog();
  assertEq(log.length, 3);
  assertEq(log[0].what, "example.org/p");
  assert(!JSON.stringify(log).includes("secret"), "query not logged");
  assertEq(log[0].purpose, "link preview");
});

await test("netCall: a slow site times out", async () => {
  const slow = await netCall("https://slow.example.org/", {
    timeoutMs: 20,
    fetchImpl: (url, { signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })))),
  });
  assertEq(slow.ok, false);
  assertEq(slow.error, "The site took too long.");
});

await test("palette Review Inbox says Throw away, not delete", () => {
  const src = fs.readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
  assert(src.includes('label: "Review Inbox (open, file away, Throw away)"'), "palette label");
  assert(!src.includes('label: "Review Inbox (open, file away, delete)"'), "old delete wording");
  assert(src.includes("throw away"), "keywords include throw away");
});

await test("triage detail shows the stored preview image when present", () => {
  const src = fs.readFileSync(new URL("../js/inbox/inboxScreen.js", import.meta.url), "utf8");
  assert(src.includes("readNoteImage"), "loads vault picture");
  assert(src.includes("info.image"), "uses capture image field");
  assert(src.includes("ixPreview"), "preview frame class");
  assert(src.includes("createObjectURL"), "blob URL for img");
});

// ---------- Destinations and suggestions ----------
const DESTS = mergeDestinations([]);
const dest = (n) => DESTS.find((d) => d.name === n);

await test("send to a destination: made on first use, capture leaves Inbox, trail written, undo restores", async () => {
  const { ops, fsMap, journal } = fakeVault({ "Inbox/a.md": LINK });
  const res = await routeToDestination(ops, "Inbox/a.md", dest("Reading list"), { now: NOW });
  assert(!fsMap.has("Inbox/a.md"), "left Inbox");
  assert(fsMap.has("Sorted/a.md"), "in Sorted");
  const note = fsMap.get("Reading list".replace(/^/, "Destinations/") + ".md");
  assert(note.includes("type: destination") && note.includes("https://example.org/a") && note.includes("[[Sorted/a]]"), "destination note has the entry");
  const fm = readFrontmatter(fsMap.get("Sorted/a.md")).fm;
  assertEq(fm.status, "routed");
  assertEq(fm.routed.at(-1).to, "Reading list");
  assert(journal.some((j) => j.op === "create" && j.rel === destRel("Reading list")), "journaled create");
  const u = await res.undo();
  assert(u.ok, "undo ok");
  assertEq(fsMap.get("Inbox/a.md"), LINK);
  assert(![...fsMap.keys()].some((k) => k === destRel("Reading list")), "new destination note taken out again");
});

await test("send to an existing destination appends and undo removes only that line", async () => {
  const existing = "---\ntype: destination\naccepts: [link]\nentry: append-line\n---\n\n# Reading list\n\n- old\n";
  const { ops, fsMap } = fakeVault({ "Inbox/a.md": LINK, [destRel("Reading list")]: existing });
  const d = parseDestination(destRel("Reading list"), existing);
  assert(d && d.accepts[0] === "link", "parsed");
  const res = await routeToDestination(ops, "Inbox/a.md", d, { now: NOW });
  assert(fsMap.get(destRel("Reading list")).includes("- old") && fsMap.get(destRel("Reading list")).includes("example.org/a"), "appended");
  await res.undo();
  assertEq(fsMap.get(destRel("Reading list")), existing);
});

await test("a failed destination write puts the capture back", async () => {
  const { ops, fsMap } = fakeVault({ "Inbox/a.md": LINK });
  ops.createFile = async () => { throw new Error("disk full"); };
  let threw = false;
  try {
    await routeToDestination(ops, "Inbox/a.md", dest("Liked"), { now: NOW });
  } catch {
    threw = true;
  }
  assert(threw, "throws");
  assertEq(fsMap.get("Inbox/a.md"), LINK);
});

await test("suggestPlaces: checklist and dated notes go to to-dos, first", () => {
  const s = suggestPlaces(parseCaptureItem(LIST), { destinations: DESTS, now: NOW });
  assertEq(s[0].action, "todo");
  const dated = suggestPlaces(parseCaptureItem(captureNoteText("call the bank tomorrow", { now: NOW })), { destinations: DESTS, now: NOW });
  assertEq(dated[0].action, "todo");
});

await test("suggestPlaces: plain link to Reading list; social recipe link to Liked; always at most 3 with reasons", () => {
  const plain = suggestPlaces(parseCaptureItem(LINK), { destinations: DESTS, now: NOW });
  assertEq(plain[0].label, "Reading list");
  const recipe = captureNoteText("https://instagram.com/reel/x", { now: NOW, kind: "link", url: "https://instagram.com/reel/x", labels: ["instagram", "recipe"] });
  const r = suggestPlaces(parseCaptureItem(recipe), { destinations: DESTS, now: NOW });
  assertEq(r[0].label, "Recipes");
  assert(r.some((x) => x.label === "Liked"), "Liked still offered");
  for (const x of [...plain, ...r]) assert(x.reason && x.score > 0, "has a reason");
  assert(r.length <= 3, "at most 3");
});

await test("suggestPlaces: similar note name, remember words, custom destination by name; Keep only as fallback", () => {
  const cap = parseCaptureItem(captureNoteText("Remember to ask about the gut paper", { now: NOW }));
  const s = suggestPlaces(cap, { destinations: DESTS, noteRels: ["School/Gut paper notes.md"], now: NOW });
  assert(s.some((x) => x.action === "note" && x.value === "School/Gut paper notes.md"), "similar note");
  assert(s.some((x) => x.label === "Things to remember"), "remember");
  const custom = [...DESTS, { name: "Travel", rel: destRel("Travel"), accepts: ["link"], entry: "append-section", as: "travel" }];
  const c = suggestPlaces(parseCaptureItem(captureNoteText("travel plans for spring", { now: NOW })), { destinations: custom, now: NOW });
  assertEq(c[0].label, "Travel");
  const none = suggestPlaces(parseCaptureItem(captureNoteText("hmm", { now: NOW })), { destinations: [], now: NOW });
  assertEq(none.length, 1);
  assertEq(none[0].action, "keep");
});

await test("inbox screen wires Send to and suggestions", () => {
  const src = fs.readFileSync(new URL("../js/inbox/inboxScreen.js", import.meta.url), "utf8");
  assert(src.includes("routeToDestination") && src.includes("suggestPlaces") && src.includes('"S"'), "wired");
  assert(!src.includes("Suggestions will wait in Approvals"), "placeholder gone");
});

// ---------- Learned filing rules ----------
const YT = (n) => captureNoteText(`https://www.youtube.com/watch?v=${n}`, { now: NOW, kind: "link", url: `https://www.youtube.com/watch?v=${n}`, labels: ["youtube"] });

await test("traitsOf: host first, then labels; plain notes have none", () => {
  assertEq(JSON.stringify(traitsOf(parseCaptureItem(YT(1)))), '["host:youtube.com","label:youtube"]');
  assertEq(traitsOf(parseCaptureItem(CAP)).length > 0, true, "the CAP note has a research label");
  assertEq(traitsOf(parseCaptureItem(captureNoteText("hmm", { now: NOW }))).length, 0);
});

await test("a choice makes a proposed rule; the second asks; a yes approves; only approved rules suggest", async () => {
  const { ops, fsMap } = fakeVault();
  const rules = [];
  const info = parseCaptureItem(YT(1));
  const one = await recordDecision(ops, rules, info, { action: "dest", target: "Reading list" });
  assert(!one.ask, "no question after one");
  const rel = filingRel("host:youtube.com", "dest", "Reading list");
  assertEq(parseFilingRule(rel, fsMap.get(rel)).status, "proposed");
  assertEq(ruleSuggestions(info, rules, () => "x").length, 0, "proposed rules suggest nothing");
  const two = await recordDecision(ops, rules, parseCaptureItem(YT(2)), { action: "dest", target: "Reading list" });
  assert(two.ask && two.rule.examples === ASK_AT, "asks at two");
  await setFilingStatus(ops, two.rule, "approved");
  const reread = parseFilingRule(rel, fsMap.get(rel));
  assertEq(reread.status, "approved");
  assertEq(reread.examples, 2);
  const s = ruleSuggestions(parseCaptureItem(YT(3)), [reread], (a, t) => ({ name: t }));
  assertEq(s[0].label, "Reading list");
  assert(s[0].score > 0.9 && s[0].reason.includes("youtube.com"), "top score with a reason");
});

await test("a rejected rule is counted, stops suggesting once rejects pass examples, and a missing target suggests nothing", async () => {
  const { ops, fsMap } = fakeVault();
  const rule = { rel: filingRel("host:youtube.com", "dest", "Reading list"), trait: "host:youtube.com", action: "dest", target: "Reading list", status: "approved", examples: 2, rejects: 0 };
  const rules = [rule];
  await ops.createFile(rule.rel, "---\ntype: filing-rule\nstatus: approved\ntrait: \"host:youtube.com\"\naction: dest\ntarget: \"Reading list\"\nexamples: 2\nrejects: 0\n---\n");
  for (let i = 0; i < 3; i += 1) await recordDecision(ops, rules, parseCaptureItem(YT(i)), { action: "keep" });
  assertEq(rule.rejects, 3);
  assertEq(matchingRules(parseCaptureItem(YT(9)), rules).length, 0, "rejected more than accepted: off the table");
  assertEq(parseFilingRule(rule.rel, fsMap.get(rule.rel)).rejects, 3, "saved");
  const gone = { ...rule, rejects: 0 };
  assertEq(ruleSuggestions(parseCaptureItem(YT(9)), [gone], () => null).length, 0, "target deleted");
});

await test("learning never breaks filing; turning off and removing keep a trail", async () => {
  const { ops, fsMap, journal } = fakeVault();
  ops.createFile = async () => { throw new Error("read-only"); };
  const got = await recordDecision(ops, [], parseCaptureItem(YT(1)), { action: "keep" });
  assertEq(got.rule, null);
  const ok = fakeVault();
  const rules = [];
  await recordDecision(ok.ops, rules, parseCaptureItem(YT(1)), { action: "keep" });
  await setFilingStatus(ok.ops, rules[0], "off");
  assertEq(parseFilingRule(rules[0].rel, ok.fsMap.get(rules[0].rel)).status, "off");
  await removeFilingRule(ok.ops, rules[0]);
  assert(ok.journal.some((j) => j.op === "quarantine"), "removal is a quarantine move");
  assert(!ok.fsMap.has(rules[0].rel), "gone from Rules/Filing");
});

await test("inbox screen wires learning", () => {
  const src = fs.readFileSync(new URL("../js/inbox/inboxScreen.js", import.meta.url), "utf8");
  assert(src.includes("recordDecision") && src.includes("Remember this?") && src.includes("Learned rules"), "wired");
});

// ---------- Recipes book ----------
const KEYINFO_LINK = captureNoteText("https://www.instagram.com/reel/abc\n\n## Summary\nQuick dal.\n\n## Recipe\n### Ingredients\n- 1 cup lentils\n- 2 cups water\n\n### Steps\n1. Boil lentils.\n2. Season.", { now: NOW, kind: "link", url: "https://www.instagram.com/reel/abc", labels: ["instagram", "recipe"] });

await test("Recipes: a recipe capture becomes one note in Books/Recipes, filled from key-info; undo takes it back out", async () => {
  const d = dest("Recipes");
  assertEq(d.entry, "new-note");
  const { ops, fsMap, journal } = fakeVault({ "Inbox/r.md": KEYINFO_LINK });
  const res = await routeToDestination(ops, "Inbox/r.md", d, { now: NOW });
  const entryRel = [...fsMap.keys()].find((k) => k.startsWith("Books/Recipes/"));
  assert(entryRel, "recipe note made in the book folder");
  const note = fsMap.get(entryRel);
  assert(note.includes("type: recipe") && note.includes("source: \"https://www.instagram.com/reel/abc\"") && note.includes("[[Sorted/r]]"), "shared fields and link back");
  assert(/## Ingredients\n- 1 cup lentils/.test(note) && /## Steps\n1\. Boil lentils/.test(note), "ingredients and steps filled");
  assert(!note.includes("tags: [recipe, instagram]") && note.includes("tags: [recipe]"), "platform label is not a tag");
  assert(fsMap.has(destRel("Recipes")) && fsMap.get(destRel("Recipes")).includes("entry: new-note") && fsMap.get(destRel("Recipes")).includes("folder: Books/Recipes"), "book config note made");
  assert(!fsMap.has("Inbox/r.md") && fsMap.has("Sorted/r.md"), "capture left Inbox");
  assert(journal.some((j) => j.op === "create" && j.rel === entryRel), "journaled");
  await res.undo();
  assertEq(fsMap.get("Inbox/r.md"), KEYINFO_LINK);
  assert(![...fsMap.keys()].some((k) => k.startsWith("Books/Recipes/") || k === destRel("Recipes")), "recipe and new book note quarantined");
});

await test("Recipes: a plain capture keeps its text under Notes; a taken name is numbered; suggestion ranks first for recipe labels", async () => {
  const plain = captureNoteText("Grandma's chana masala: soak chickpeas overnight", { now: NOW });
  const { ops, fsMap } = fakeVault({ "Inbox/p.md": plain, "Inbox/q.md": plain });
  await routeToDestination(ops, "Inbox/p.md", dest("Recipes"), { now: NOW });
  await routeToDestination(ops, "Inbox/q.md", dest("Recipes"), { now: NOW });
  const rels = [...fsMap.keys()].filter((k) => k.startsWith("Books/Recipes/"));
  assertEq(rels.length, 2);
  assert(rels.some((r) => r.includes("(2)")), "second one numbered");
  assert(fsMap.get(rels[0]).includes("soak chickpeas overnight"), "text kept under Notes");
  const s = suggestPlaces(parseCaptureItem(KEYINFO_LINK), { destinations: DESTS, now: NOW });
  assertEq(s[0].label, "Recipes");
});

await test("Recipes: a failed write puts the capture back and leaves nothing behind", async () => {
  const { ops, fsMap } = fakeVault({ "Inbox/r.md": KEYINFO_LINK });
  const real = ops.createFile;
  ops.createFile = async (rel, ...a) => { if (rel.startsWith("Books/")) throw new Error("disk full"); return real(rel, ...a); };
  let threw = false;
  try { await routeToDestination(ops, "Inbox/r.md", dest("Recipes"), { now: NOW }); } catch { threw = true; }
  assert(threw, "throws");
  assertEq(fsMap.get("Inbox/r.md"), KEYINFO_LINK);
  assert(![...fsMap.keys()].some((k) => k === destRel("Recipes")), "no stray book note");
});

await test("Study questions: a starter destination; study words suggest it; entry is a linked queue line", async () => {
  assert(dest("Study questions"), "starter exists");
  const cap = captureNoteText("Review the Krebs cycle mechanism before the exam", { now: NOW });
  const s = suggestPlaces(parseCaptureItem(cap), { destinations: DESTS, now: NOW });
  assert(s.some((x) => x.label === "Study questions" && x.reason.includes("Make questions")), "suggested with reason");
  const { ops, fsMap } = fakeVault({ "Inbox/k.md": cap });
  const res = await routeToDestination(ops, "Inbox/k.md", dest("Study questions"), { now: NOW });
  const note = fsMap.get(destRel("Study questions"));
  assert(note.includes("Krebs cycle") && note.includes("[[Sorted/k]]"), "queue line with link back");
  assertEq(readFrontmatter(fsMap.get("Sorted/k.md")).fm.routed.at(-1).as, "study");
  await res.undo();
  assertEq(fsMap.get("Inbox/k.md"), cap);
});

await test("New book: one note per capture in Books/<Name>, shared fields, config note re-readable, undo", async () => {
  const book = newBook("Gift ideas");
  assertEq(book.folder, "Books/Gift ideas");
  const cap = captureNoteText("https://shop.example/mug\n\nblue one for Dad", { now: NOW, kind: "link", url: "https://shop.example/mug", labels: ["gifts"] });
  const { ops, fsMap } = fakeVault({ "Inbox/g.md": cap });
  const res = await routeToDestination(ops, "Inbox/g.md", book, { now: NOW });
  const entry = [...fsMap.keys()].find((k) => k.startsWith("Books/Gift ideas/"));
  assert(entry, "entry made in the book folder");
  const note = fsMap.get(entry);
  assert(note.includes('book: "Gift ideas"') && note.includes("source:") && note.includes("tags: [gifts]") && note.includes("blue one for Dad") && note.includes("[[Sorted/g]]"), "shared fields and text kept");
  const again = parseDestination(destRel("Gift ideas"), fsMap.get(destRel("Gift ideas")));
  assertEq(again.entry, "new-note");
  assertEq(again.folder, "Books/Gift ideas");
  await res.undo();
  assertEq(fsMap.get("Inbox/g.md"), cap);
  assert(![...fsMap.keys()].some((k) => k.startsWith("Books/")), "entry quarantined");
});

finish();
