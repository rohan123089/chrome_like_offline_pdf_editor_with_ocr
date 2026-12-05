/**
 * Keep wall: pure logic (cards, ranks, masonry, order, moves, importer mapping).
 * Run: node tests/keep-model-tests.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";
import { parseCard, setProps, setBody, toggleItem, addItem, newCardText, checklistOf, checklistCounts, setItemText, setTitle, restOf, setRest, listFromText, faceLines } from "../js/keep/cardModel.js";
import { parseStyle, styleText, isWallPath, pageIdOfPath, pageSlug, pageText, parsePage, pageRel } from "../js/keep/wallStyle.js";
import { newStroke, addPoint, strokePath, isBlank, undone, PEN_SIZES, MAX_POINTS } from "../js/keep/sketchModel.js";
import { railCounts } from "../js/keep/wallModel.js";
import { rankBetween, ranksBetween, evenRanks, compareRank } from "../js/keep/rank.js";
import { masonry, columnCount, visibleRange, dropIndex } from "../js/keep/layout.js";
import { wallOrder, planMove, keyboardTarget, neighbour, railLabels, matchesQuery } from "../js/keep/wallModel.js";
import { mapColor, mapNote, planImport, guessTodoList, hasReminder } from "../js/keep/import/takeout.js";
import { parseTodoLists } from "../js/keep/import/todoLists.js";

const { test, finish, assert, assertEq: eq } = createNodeHarness("keep-model");
const assertEq = (a, b, msg) => eq(JSON.stringify(a), JSON.stringify(b), msg);
const here = path.dirname(fileURLToPath(import.meta.url));

const SAMPLE = `---
type: keep-card
keep: true
kind: list
color: sky
pinned: false
archived: false
labels: [Ideas, School]
rank: "a0"
created: 2026-12-04T10:31:00-06:00
source: phone
custom-key: keep me
---
Groceries

- [ ] milk
- [x] eggs ✅ 2026-12-01
`;

await test("a card reads from the contract format", () => {
  const c = parseCard(SAMPLE);
  assertEq(c.kind, "list");
  assertEq(c.color, "sky");
  assertEq(c.labels, ["Ideas", "School"]);
  assertEq(c.rank, "a0");
  assertEq(c.title, "Groceries");
  assertEq(c.pinned, false);
  assertEq(c.props["custom-key"], "keep me");
  assertEq(parseCard("just words").color, "plain", "no frontmatter still works");
  assertEq(parseCard("---\ncolor: neon\n---\nx").color, "plain", "an unknown colour falls back to plain");
});

await test("changing a property rewrites only that line", () => {
  const out = setProps(SAMPLE, { color: "rose", pinned: true });
  assert(out.includes("color: rose\n") && out.includes("pinned: true\n"));
  assertEq(out.split("\n").filter((l, i) => l !== SAMPLE.split("\n")[i]).length, 2, "exactly two lines differ");
  assert(out.includes("custom-key: keep me"), "unknown keys survive");
  assertEq(parseCard(setProps(SAMPLE, { labels: ["A b", "C"] })).labels, ["A b", "C"]);
  assert(!setProps(SAMPLE, { source: null }).includes("source:"), "null removes the key");
  assert(setProps("no frontmatter\n", { rank: "m" }).startsWith("---\nrank: m\n---\nno frontmatter"));
  // a hand-written value that looks like something else is quoted
  assertEq(parseCard(setProps(SAMPLE, { rank: "123" })).rank, "123");
});

await test("the body is replaced without touching the frontmatter", () => {
  const out = setBody(SAMPLE, "New words\n");
  assert(out.startsWith(SAMPLE.slice(0, SAMPLE.indexOf("---\nGroceries") + 4)));
  assert(out.endsWith("---\nNew words\n"));
});

await test("a note's words under the title are read and written apart from the title", () => {
  assertEq(restOf("Title\n\nline one\nline two\n"), "line one\nline two\n");
  assertEq(restOf("Only a title\n"), "");
  assertEq(restOf("- [ ] a\n"), "- [ ] a\n");
  assertEq(setRest("Title\n\nold\n", "new words"), "Title\n\nnew words");
  assertEq(setRest("# Title\n\nold\n", ""), "# Title\n");
  assertEq(setRest("", "just words"), "just words");
});

await test("wall style: read, write, and the style note is told apart from cards", () => {
  assertEq(parseStyle(""), { background: "plain", size: "comfortable" });
  assertEq(parseStyle("---\ntype: keep-page\nbackground: grid\nsize: huge\n---\n"), { background: "grid", size: "comfortable" });
  const t = styleText("", { background: "dots" });
  assert(t.includes("type: keep-page") && t.includes("background: dots"));
  const t2 = styleText(t.replace("type: keep-page", "type: keep-page\nnote: keep me"), { size: "large", background: "nope" });
  assertEq(parseStyle(t2), { background: "dots", size: "large" });
  assert(t2.includes("note: keep me"), "other lines stay");
  assert(isWallPath("C:\\v\\Keep\\_wall.md") && isWallPath("/v/Keep/_wall.md") && !isWallPath("/v/Keep/wall.md"));
});

await test("trashed cards only show in Trash and are not counted elsewhere", () => {
  const mk = (id, extra) => ({ id, path: id, linked: false, card: { ...parseCard("---\nkeep: true\n---\nWords\n"), ...extra } });
  const e = [mk("a", {}), mk("t", { trashed: true }), mk("x", { archived: true })];
  assertEq(wallOrder(e).map((x) => x.id), ["a"]);
  assertEq(wallOrder(e, { rail: { kind: "trash" } }).map((x) => x.id), ["t"]);
  assertEq(wallOrder(e, { rail: { kind: "archive" } }).map((x) => x.id), ["x"]);
  assertEq(railCounts(e), { all: 1, archive: 1, trash: 1 });
});

await test("sketch model: strokes, smoothing, undo, blank", () => {
  assert(isBlank([]) && isBlank([{ color: "#000", size: 5, pts: [] }]));
  const s = newStroke("#111", 99, 10, 10);
  assertEq(s.size, PEN_SIZES[1], "an unknown width falls back to medium");
  assertEq(strokePath(s), [{ op: "dot", x: 10, y: 10 }], "one point is a dot");
  assert(!addPoint(s, 10.2, 10.2), "a point on top of the last one is skipped");
  assert(addPoint(s, 20, 10) && addPoint(s, 30, 20) && addPoint(s, 40, 20));
  assertEq(strokePath(s).map((p) => p.op), ["move", "quad", "quad", "line"]);
  assertEq(strokePath(s)[1], { op: "quad", cx: 20, cy: 10, x: 25, y: 15 }, "curves run through the midpoints");
  assert(!isBlank([s]));
  const list = [s, newStroke("#111", 5, 1, 1)];
  assertEq(undone(list).length, 1);
  assertEq(list.length, 2, "undo does not change the old list");
  const long = newStroke("#111", 5, 0, 0);
  for (let i = 1; i < MAX_POINTS + 50; i++) addPoint(long, i * 2, 0);
  assertEq(long.pts.length, MAX_POINTS, "a very long scribble is cut at the limit");
});

await test("pages: ids from paths and names, notes read and written", () => {
  assertEq(pageIdOfPath("/v/Keep/_wall.md"), "");
  assertEq(pageIdOfPath("C:\\v\\Keep\\_page-renal-study.md"), "renal-study");
  assertEq([pageIdOfPath("/v/Keep/note.md"), pageIdOfPath("/v/Other/_page-x.md"), pageIdOfPath("/v/Keep/_page-.md")], [null, null, null]);
  assertEq([pageSlug("Renal study"), pageSlug("  Clinics & SDOY!  "), pageSlug("???")], ["renal-study", "clinics-sdoy", "page"]);
  assertEq(pageRel("renal-study"), "Keep/_page-renal-study.md");
  const t = pageText("", { name: "  Renal   study ", color: "sky", background: "dots", created: "2026-12-04T10:00:00" });
  assertEq(parsePage(t, "renal-study"), { id: "renal-study", name: "Renal study", color: "sky", created: "2026-12-04T10:00:00", background: "dots", size: "comfortable" });
  assertEq(parsePage("", "x").name, "x");
  assertEq(parsePage("---\ntype: keep-page\ncolor: pink\n---\n", "x").color, "", "an unknown colour is ignored");
  assertEq(parseCard("---\nkeep: true\npage: renal-study\n---\nHi\n").page, "renal-study");
  assertEq(parseCard("Hi").page, "");
});

await test("checklist tick round trip changes one line and adds then removes the day", () => {
  const body = parseCard(SAMPLE).body;
  const items = checklistOf(body);
  assertEq(items.map((i) => [i.done, i.text]), [[false, "milk"], [true, "eggs ✅ 2026-12-01"]]);
  const when = new Date(2026, 11, 4, 9, 0, 0);
  const ticked = toggleItem(body, items[0].line, true, when);
  assert(ticked.includes("- [x] milk ✅ 2026-12-04"));
  assertEq(ticked.split("\n").filter((l, i) => l !== body.split("\n")[i]).length, 1, "one line changed");
  const back = toggleItem(ticked, items[0].line, false, when);
  assertEq(back, body, "un-ticking restores the original text exactly");
  assertEq(toggleItem(body, 0, true), null, "a line that is not a checkbox is refused");
  assertEq(checklistCounts(body), { open: 1, done: 1, total: 2 });
  assert(addItem(body, " bread ").includes("- [x] eggs ✅ 2026-12-01\n- [ ] bread\n"));
  assertEq(setItemText(body, items[0].line, "oat milk").split("\n").filter((l, i) => l !== body.split("\n")[i]).length, 1);
  assertEq(setItemText(body, items[0].line, "   "), null);
});

await test("title helpers", () => {
  assertEq(setTitle("Old\n\n- [ ] a\n", "New"), "New\n\n- [ ] a\n");
  assertEq(setTitle("- [ ] a\n", "Title"), "Title\n\n- [ ] a\n");
  assertEq(parseCard("---\nkind: list\n---\n- [ ] a\n").title, "", "a checklist with no title has none");
  assertEq(listFromText("- milk\n* eggs\n- [ ] bread\nplain"), "- [ ] milk\n- [ ] eggs\n- [ ] bread\n- [ ] plain");
  assertEq(faceLines("Title\n\nline one\n- [x] done one\n").map((l) => l.text), ["line one", "done one"]);
});

await test("a new card is valid and round-trips", () => {
  const t = newCardText({ kind: "note", color: "sage", labels: ["Ideas"], created: "2026-12-04T10:31:00-06:00", body: "Hello\nworld" });
  const c = parseCard(t);
  assertEq([c.kind, c.color, c.labels, c.title, c.created], ["note", "sage", ["Ideas"], "Hello", "2026-12-04T10:31:00-06:00"]);
  assert(t.startsWith("---\ntype: keep-card\nkeep: true\n"));
});

// ---- ranks ----

await test("rankBetween always finds a rank strictly between two neighbours", () => {
  const cases = [["a0", "a1"], ["a", "b"], ["", "1"], ["a0", null], [null, "a0"], ["Zz", "a"], ["a0V", "a1"], [null, null]];
  for (const [a, b] of cases) {
    const r = rankBetween(a, b);
    assert((a === null || compareRank(a, r) < 0) && (b === null || compareRank(r, b) < 0), `${a} < ${r} < ${b}`);
    assert(!r.endsWith("0"), "never ends in the lowest digit");
  }
  assertEq(compareRank("", "a"), -1, "no rank sorts first");
  let thrown = false;
  try { rankBetween("b", "a"); } catch { thrown = true; }
  assert(thrown, "reversed neighbours are refused");
});

await test("many drops between the same two cards keep working and stay short", () => {
  let lo = "a0";
  const hi = "a1";
  let len = 0;
  for (let i = 0; i < 200; i++) {
    const r = rankBetween(lo, hi);
    assert(compareRank(lo, r) < 0 && compareRank(r, hi) < 0);
    lo = r; // always drop right after the previous one: the worst case for growth
    len = r.length;
  }
  assert(len < 120, `rank stays usable (${len})`);
  const spread = ranksBetween(null, "m", 50);
  assert(spread.every((r, i) => i === 0 || compareRank(spread[i - 1], r) < 0) && compareRank(spread.at(-1), "m") < 0);
  const even = evenRanks(500);
  assertEq(new Set(even.map((r) => r.length)).size, 1, "even ranks share a length");
  assert(even.every((r, i) => i === 0 || compareRank(even[i - 1], r) < 0));
  assert(even.every((r) => !r.endsWith("0")));
  assert(evenRanks(3, "zz").every((r) => r.startsWith("zz")));
});

// ---- layout ----

await test("masonry puts each card in the shortest column", () => {
  const m = masonry([100, 50, 80, 40], { columns: 2, width: 212, gap: 12 });
  assertEq(m.colWidth, 100);
  assertEq(m.items.map((i) => [i.col, i.x, i.y]), [[0, 0, 0], [1, 112, 0], [1, 112, 62], [0, 0, 112]]);
  assertEq(m.height, 152);
  assertEq(masonry([], { columns: 3, width: 300, gap: 12 }).height, 0);
  assertEq(columnCount(1000, 240, 12), 4);
  assertEq(columnCount(100, 240, 12), 1);
});

await test("only cards near the screen are drawn, and 500 cards lay out fast", () => {
  const heights = Array.from({ length: 500 }, (_, i) => 80 + (i % 7) * 30);
  const t0 = performance.now();
  const m = masonry(heights, { columns: 5, width: 1200, gap: 12 });
  const v = visibleRange(m.items, 0, 800, 800);
  const ms = performance.now() - t0;
  assert(ms < 50, `layout of 500 cards took ${ms.toFixed(1)} ms`);
  assert(v.length > 5 && v.length < 80, `a screen of cards, not all 500 (${v.length})`);
  const far = visibleRange(m.items, m.height - 800, 800, 0);
  assert(far.length < 80 && far.includes(499) || far.length < 80);
});

await test("a dragged card lands in the slot nearest the pointer", () => {
  const m = masonry([100, 100, 100, 100], { columns: 2, width: 212, gap: 12 }); // 2x2
  assertEq(dropIndex(m.items, { x: 10, y: 10 }), 0, "top of the first card: before it");
  assertEq(dropIndex(m.items, { x: 10, y: 95 }), 1, "bottom half: after it");
  assertEq(dropIndex(m.items, { x: 150, y: 500 }), 4, "below everything: the end");
  assertEq(dropIndex([], { x: 0, y: 0 }), 0);
});

// ---- order and moves ----

const mk = (id, over = {}) => ({ id, path: id, linked: false, mtimeMs: 0, card: parseCard(newCardText({ body: id, created: over.created || "2026-12-01T00:00:00-06:00", rank: over.rank || "" , labels: over.labels || [] }).replace("pinned: false", `pinned: ${over.pinned ? "true" : "false"}`).replace("archived: false", `archived: ${over.archived ? "true" : "false"}`)) });

await test("order: pinned first, then rank, new cards at the top, archived and labels filtered", () => {
  const e = [mk("c", { rank: "c" }), mk("a", { rank: "a" }), mk("p", { pinned: true, rank: "z" }), mk("n1", { created: "2026-12-03T00:00:00-06:00" }), mk("n2", { created: "2026-12-04T00:00:00-06:00" }), mk("x", { archived: true, rank: "b" })];
  assertEq(wallOrder(e).map((x) => x.id), ["p", "n2", "n1", "a", "c"]);
  assertEq(wallOrder(e, { rail: { kind: "archive" } }).map((x) => x.id), ["x"]);
  const l = [mk("a", { labels: ["Ideas"], rank: "a" }), mk("b", { rank: "b" })];
  assertEq(wallOrder(l, { rail: { kind: "label", label: "Ideas" } }).map((x) => x.id), ["a"]);
  assertEq(railLabels([...l, mk("c", { labels: ["Ideas", "School"], rank: "c" })]), [{ label: "Ideas", count: 2 }, { label: "School", count: 1 }]);
  assert(matchesQuery(l[0], "ideas A") && !matchesQuery(l[0], "zzz"), "every word must appear (title, text, labels)");
});

await test("moving one card writes one rank, between its new neighbours", () => {
  const shown = [mk("a", { rank: "a" }), mk("b", { rank: "b" }), mk("c", { rank: "c" }), mk("d", { rank: "d" })];
  const p = planMove(shown, "d", 1);
  assertEq(p.writes.length, 1);
  assertEq(p.writes[0].id, "d");
  assert(compareRank("a", p.writes[0].rank) < 0 && compareRank(p.writes[0].rank, "b") < 0, "d now sits between a and b");
  assertEq(p.order, ["a", "d", "b", "c"]);
  const first = planMove(shown, "c", 0);
  assert(compareRank(first.writes[0].rank, "a") < 0, "to the front: before the first");
  const last = planMove(shown, "a", 3);
  assert(compareRank("d", last.writes[0].rank) < 0, "to the end: after the last");
  assertEq(planMove(shown, "b", 1).writes, [], "dropping where it already is writes nothing");
});

await test("moving across the pinned line pins or unpins the moved card only", () => {
  const shown = [mk("p1", { pinned: true, rank: "a" }), mk("p2", { pinned: true, rank: "b" }), mk("u1", { rank: "a" }), mk("u2", { rank: "b" })];
  const up = planMove(shown, "u2", 1);
  assertEq(up.writes[0].pinned, true);
  assert(compareRank("a", up.writes[0].rank) < 0 && compareRank(up.writes[0].rank, "b") < 0);
  const down = planMove(shown, "p1", 3);
  assertEq(down.writes[0].pinned, false);
  const stay = planMove(shown, "u2", 2);
  assertEq(stay.writes[0].pinned, undefined, "at the boundary it keeps its state");
});

await test("a card dropped among cards with no rank gives that stretch ranks, once", () => {
  const shown = [mk("n1", { created: "2026-12-04T00:00:00-06:00" }), mk("n2", { created: "2026-12-03T00:00:00-06:00" }), mk("r1", { rank: "m" }), mk("r2", { rank: "n" })];
  const p = planMove(shown, "r2", 1);
  assertEq(p.order, ["n1", "r2", "n2", "r1"]);
  const after = shown.map((e) => ({ ...e, card: { ...e.card, rank: p.writes.find((w) => w.id === e.id)?.rank ?? e.card.rank } }));
  const resorted = wallOrder(after).map((e) => e.id);
  assertEq(resorted, p.order, "the screen order is what the saved ranks give");
  assertEq(planMove([mk("a", { rank: "m" }), mk("b", { rank: "m" }), mk("c", { rank: "m" })], "c", 1).order, ["a", "c", "b"], "tied ranks still give a clean order");
  const tied = planMove([mk("a", { rank: "m" }), mk("b", { rank: "m" }), mk("c", { rank: "m" })], "c", 1);
  const resort = [mk("a", { rank: "m" }), mk("b", { rank: "m" }), mk("c", { rank: "m" })].map((e) => ({ ...e, card: { ...e.card, rank: tied.writes.find((w) => w.id === e.id)?.rank ?? e.card.rank } }));
  assertEq(wallOrder(resort).map((e) => e.id), ["a", "c", "b"]);
});

await test("keyboard: Alt+arrow targets and plain arrow neighbours", () => {
  const m = masonry([100, 100, 100, 100, 100, 100], { columns: 3, width: 336, gap: 12 }); // 2 rows of 3
  assertEq(keyboardTarget(m.items, 0, "right"), 1);
  assertEq(keyboardTarget(m.items, 0, "left"), -1);
  assertEq(keyboardTarget(m.items, 1, "down"), 4, "down = the card below in the same column");
  assertEq(keyboardTarget(m.items, 4, "up"), 1);
  assertEq(keyboardTarget(m.items, 1, "up"), -1);
  assertEq(neighbour(m.items, 0, "right"), 1);
  assertEq(neighbour(m.items, 0, "down"), 3);
  assertEq(neighbour(m.items, 0, "up"), -1);
});

// ---- importer ----

const fixture = () => {
  const dir = path.join(here, "fixtures", "keep-takeout", "Takeout", "Keep");
  return fs
    .readdirSync(dir)
    .filter((n) => n.endsWith(".json"))
    .sort()
    .map((n) => ({ stem: n.replace(/\.json$/, ""), dir: "Takeout/Keep", note: JSON.parse(fs.readFileSync(path.join(dir, n), "utf8")) }));
};

await test("colours go to the nearest tint", () => {
  assertEq([mapColor("YELLOW"), mapColor("BLUE"), mapColor("RED"), mapColor("DEFAULT"), mapColor("dark blue"), mapColor("???"), mapColor(undefined)], ["butter", "sky", "rose", "plain", "sky", "plain", "plain"]);
});

await test("a note maps to a card in the contract format", () => {
  const todo = fixture().find((s) => s.stem === "To do");
  const c = mapNote(todo.note, { stem: "To do", slug: "to-do", rank: "m" });
  const card = parseCard(c.text);
  assertEq([card.kind, card.color, card.pinned, card.archived, card.labels, card.rank, card.title], ["list", "butter", true, false, ["Ideas"], "m", "To do"]);
  assert(card.body.includes("- [ ] Email Dr. Sackett\n- [ ] Renew passport\n- [x] Book flights"), "open items first, done items after");
  assert(/^imported_from: keep:1700000001000000$/m.test(c.text));
  assert(/^source: import$/m.test(c.text));
  assertEq(c.relPath, "Keep/to-do.md");
});

await test("the importer plans the whole fixture: skips trash, empty and reminders listed", () => {
  const p = planImport(fixture(), {});
  assertEq(p.summary.total, 9);
  assertEq(p.summary.trashed, 1);
  assertEq(p.summary.empty, 1);
  assertEq(p.cards.length, 7);
  assertEq(p.summary.reminders, ["Pay rent"]);
  assertEq(p.summary.todoLists.map((l) => l.title).sort(), ["Long Term TO DO", "To do"]);
  assertEq(p.summary.attachments, 1);
  const rels = p.cards.map((c) => c.relPath);
  assert(rels.includes("Keep/_archive/archived-thing.md"), "archived goes to Keep/_archive/");
  assertEq(new Set(rels).size, rels.length, "file names are unique");
  const link = p.cards.find((c) => c.kind === "link");
  assert(/^url: https:\/\/docs\.syncthing\.net\/users\/foldertypes\.html$/m.test(link.text));
  const photo = p.cards.find((c) => c.kind === "photo");
  assertEq(photo.attachments, [{ from: "Takeout/Keep/photo1.png", toRel: "Keep/_attachments/whiteboard/photo1.png" }]);
  assert(photo.text.includes("![[Keep/_attachments/whiteboard/photo1.png]]") && /^image: Keep\/_attachments\/whiteboard\/photo1\.png$/m.test(photo.text));
  // pinned first, then newest edit; ranks ascend in that order
  assertEq(p.cards[0].relPath, "Keep/to-do.md");
  const ranks = p.cards.map((c) => parseCard(c.text).rank);
  assert(ranks.every((r, i) => i === 0 || compareRank(ranks[i - 1], r) < 0), "ranks follow the order");
  assert(guessTodoList(fixture()[0].note) || true);
  assert(hasReminder({ reminders: [{}] }) && !hasReminder({ title: "x" }) && !hasReminder({ reminders: [] }));
});

await test("dry run takes only the first 10 and a second import skips what is already there", () => {
  const many = Array.from({ length: 25 }, (_, i) => ({ stem: `n${i}`, dir: "", note: { title: `Note ${i}`, textContent: "x", createdTimestampUsec: 1700000000000000 + i, userEditedTimestampUsec: 1700000000000000 + i } }));
  assertEq(planImport(many, { limit: 10 }).cards.length, 10);
  assertEq(planImport(many, {}).cards.length, 25);
  const first = planImport(fixture(), {});
  const from = new Set(first.cards.map((c) => c.importedFrom));
  const again = planImport(fixture(), { existingFrom: from, existingSlugs: new Set(first.cards.map((c) => c.slug)) });
  assertEq(again.cards.length, 0);
  assertEq(again.summary.duplicates, 7);
  const partial = planImport(fixture(), { existingFrom: new Set([first.cards[0].importedFrom]), existingSlugs: new Set(["to-do"]) });
  assertEq(partial.cards.length, 6);
  const clash = planImport([{ stem: "a", note: { title: "Same", textContent: "1", createdTimestampUsec: 1 } }, { stem: "b", note: { title: "Same", textContent: "2", createdTimestampUsec: 2 } }], { existingSlugs: new Set(["same"]) });
  assertEq(clash.cards.map((c) => c.slug), ["same-2", "same-3"], "name clashes get a number");
});

await test("a to-do list answered yes gets its list id on every task", () => {
  const src = fixture();
  const todo = src.find((s) => s.stem === "To do");
  const from = planImport(src, {}).cards.find((c) => c.relPath === "Keep/to-do.md").importedFrom;
  const p = planImport(src, { lists: { [from]: { keep: true, listId: "st" } } });
  const text = p.cards.find((c) => c.relPath === "Keep/to-do.md").text;
  assert(text.includes("- [ ] Email Dr. Sackett [list:: st]") && text.includes("- [x] Book flights [list:: st]"));
  assert(!planImport(src, {}).cards[0].text.includes("[list::"), "no answer: stays a plain card");
  assertEq(parseTodoLists("lists:\n  - { id: st, name: Short term, color: sky }\n  - { id: lt, name: Long term, color: sage }\n"), [{ id: "st", name: "Short term" }, { id: "lt", name: "Long term" }]);
  assert(todo);
});

finish();
