/**
 * To-do model + the real note editor behind it.
 * Run: node tests/todo-model-tests.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createNodeHarness } from "./node-harness.mjs";
import {
  addDays, addList, buildLists, buildTasks, dayLabel, dueEdit, filterTasks, fixedWhereViews, FIXED_WHERE_FOLDERS, inView, isValidDate, layoutSections, listCounts, listEdit, makeListId, moveList, newTaskLine,
  normalizeStars, parseListsNote, parseQuickAdd, parseTaskText, parseWhen, recolorList, removeList, renameList, serializeListsNote, starterState, stepsLabel, tickEdit,
  tickedText, toggleStar, untickEdit, untickedText, whereGroups, withDue, withList,
} from "../js/todo/todoModel.js";

const require = createRequire(import.meta.url);
const { createMcpFiles } = require("../electron/mcpFiles.cjs");
const { registerTodo, structureOf } = require("../electron/todoHost.cjs");
const { test, finish, assert, assertEq: eq } = createNodeHarness("todo");
/** Compares contents, so lists and objects work too. */
const assertEq = (a, b, msg) => eq(JSON.stringify(a), JSON.stringify(b), msg);

const TODAY = "2026-12-03"; // a Thursday
const now = new Date(2026, 11, 3, 10, 0, 0);

test("reads dates, priority and tags; keeps the title clean", () => {
  const t = parseTaskText("Email Dr. Sackett \u{1F4C5} 2026-12-05 ⏫ #research");
  assertEq(t.title, "Email Dr. Sackett #research");
  assertEq(t.due, "2026-12-05");
  assertEq(t.priority, "high");
  assertEq(t.tags, ["research"]);
  assertEq(parseTaskText("Call mom [due:: 2026-12-04]").due, "2026-12-04");
  assertEq(parseTaskText("Impossible \u{1F4C5} 2026-02-31").due, "", "an invalid date is ignored");
  assert(isValidDate("2028-02-29") && !isValidDate("2026-02-29"));
});

test("ticking adds a completion date and un-ticking removes it", () => {
  assertEq(tickedText("Submit form \u{1F4C5} 2026-12-03", now), "Submit form \u{1F4C5} 2026-12-03 ✅ 2026-12-03");
  assertEq(untickedText("Submit form ✅ 2026-12-03"), "Submit form");
  const e = tickEdit("Submit form", now);
  assertEq(e.find, "[ ] Submit form");
  assertEq(e.replace, "[x] Submit form ✅ 2026-12-03");
  const u = untickEdit("Submit form ✅ 2026-12-03");
  assertEq(u, { find: "[x] Submit form ✅ 2026-12-03", replace: "[ ] Submit form" });
});

test("changing the day replaces the old one and clears it with an empty date", () => {
  assertEq(withDue("Pay rent \u{1F4C5} 2026-12-01", "2026-12-10"), "Pay rent \u{1F4C5} 2026-12-10");
  assertEq(withDue("Pay rent \u{1F4C5} 2026-12-01", ""), "Pay rent");
  assertEq(dueEdit("Pay rent", "2026-12-10").replace, "[ ] Pay rent \u{1F4C5} 2026-12-10");
  let threw = false;
  try { withDue("x", "2026-13-40"); } catch { threw = true; }
  assert(threw, "bad date refused");
});

test("lists: overdue, today, next 7 days, later, no day; sorted by day then importance", () => {
  const raw = [
    { path: "a.md", line: 1, text: "late \u{1F4C5} 2026-12-01" },
    { path: "a.md", line: 2, text: "today low \u{1F4C5} 2026-12-03 \u{1F53D}" },
    { path: "a.md", line: 3, text: "today high \u{1F4C5} 2026-12-03 ⏫" },
    { path: "a.md", line: 4, text: "soon \u{1F4C5} 2026-12-10" },
    { path: "a.md", line: 5, text: "later \u{1F4C5} 2026-12-11" },
    { path: "a.md", line: 6, text: "whenever" },
    { path: "a.md", line: 7, text: "planned ⏳ 2026-12-04" },
  ];
  const l = buildLists(raw, TODAY);
  assertEq(l.overdue.map((t) => t.title), ["late"]);
  assertEq(l.today.map((t) => t.title), ["today high", "today low"]);
  assertEq(l.soon.map((t) => t.title), ["planned", "soon"]);
  assertEq(l.later.map((t) => t.title), ["later"]);
  assertEq(l.undated.map((t) => t.title), ["whenever"]);
});

test("day words people type", () => {
  assertEq(parseWhen("today", TODAY), TODAY);
  assertEq(parseWhen("tomorrow", TODAY), "2026-12-04");
  assertEq(parseWhen("fri", TODAY), "2026-12-04");
  assertEq(parseWhen("thu", TODAY), "2026-12-10", "the same weekday means next week");
  assertEq(parseWhen("dec 12", TODAY), "2026-12-12");
  assertEq(parseWhen("jan 5", TODAY), "2027-01-05", "a past month-day rolls to next year");
  assertEq(parseWhen("2026-12-25", TODAY), "2026-12-25");
  assertEq(parseWhen("blah", TODAY), "");
  assertEq(dayLabel("2026-12-04", TODAY), "Tomorrow");
  assertEq(dayLabel("2026-12-02", TODAY), "Yesterday");
  assertEq(dayLabel("2026-12-06", TODAY), "Sun");
  assertEq(dayLabel("2026-12-20", TODAY), "Dec 20");
  assertEq(addDays("2026-12-31", 1), "2027-01-01");
  assertEq(newTaskLine("  Buy   milk ", "2026-12-04"), "- [ ] Buy milk \u{1F4C5} 2026-12-04");
});

test("the note editor really ticks, re-dates and unticks a task, and refuses odd edits", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "todo-"));
  const vault = path.join(tmp, "vault");
  fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
  fs.mkdirSync(path.join(vault, "Inbox"), { recursive: true });
  const note = path.join(vault, "Inbox", "tasks.md");
  fs.writeFileSync(note, "# Tasks\n\n- [ ] Email Dr. Sackett \u{1F4C5} 2026-12-05\n- [ ] Buy milk\n- [x] Old thing ✅ 2026-11-01\n```\n- [ ] in a code block\n```\n- [ ] Twice\n- [ ] Twice\n");
  const files = createMcpFiles({ getRoots: () => [vault], backupDir: path.join(tmp, "bak") });
  const handlers = {};
  registerTodo({ ipcMain: { handle: (n, f) => { handlers[n] = f; } }, getFiles: () => files });

  const scan = await handlers["todo-scan"]();
  assert(scan.ok, scan.error);
  assertEq(scan.todos.map((t) => t.text), ["Email Dr. Sackett \u{1F4C5} 2026-12-05", "Buy milk", "Twice", "Twice"], "open ones only, none from code blocks");

  const tick = tickEdit("Email Dr. Sackett \u{1F4C5} 2026-12-05", now);
  const r1 = await handlers["todo-edit"]({}, { path: note, ...tick });
  assert(r1.ok && r1.changed, JSON.stringify(r1));
  assert(fs.readFileSync(note, "utf8").includes("- [x] Email Dr. Sackett \u{1F4C5} 2026-12-05 ✅ 2026-12-03"));

  const r2 = await handlers["todo-edit"]({}, { path: note, ...dueEdit("Buy milk", "2026-12-04") });
  assert(r2.ok && r2.changed, JSON.stringify(r2));
  assert(fs.readFileSync(note, "utf8").includes("- [ ] Buy milk \u{1F4C5} 2026-12-04"));

  const back = untickEdit("Email Dr. Sackett \u{1F4C5} 2026-12-05 ✅ 2026-12-03");
  const r3 = await handlers["todo-edit"]({}, { path: note, ...back });
  assert(r3.ok, JSON.stringify(r3));
  assert(fs.readFileSync(note, "utf8").includes("- [ ] Email Dr. Sackett \u{1F4C5} 2026-12-05\n"));

  const dup = await handlers["todo-edit"]({}, { path: note, ...tickEdit("Twice", now) });
  assert(!dup.ok && /twice/i.test(dup.error), "the same to-do twice is not guessed: " + JSON.stringify(dup));

  for (const bad of [
    { path: note, find: "Buy milk", replace: "Buy oat milk" },
    { path: note, find: "[ ] a\nb", replace: "[x] a\nb" },
    { path: "relative.md", find: "[ ] x", replace: "[x] x" },
    { path: path.join(tmp, "x.txt"), find: "[ ] x", replace: "[x] x" },
  ]) {
    const r = await handlers["todo-edit"]({}, bad);
    assert(!r.ok, "refused: " + JSON.stringify(bad));
  }
  assert(fs.readFileSync(note, "utf8").includes("Buy oat milk") === false, "nothing slipped through");
});

const D = "\u{1F4C5}";

test("the line parser round-trips every field: day, priority, tag, list, time, calendar id", () => {
  const text = `Email Dr. Sackett ${D} 2026-12-05 ⏫ #research [list:: st] [at:: 09:00] [cal:: kula-4f9a2c]`;
  const t = parseTaskText(text);
  assertEq(t, { title: "Email Dr. Sackett #research", due: "2026-12-05", scheduled: "", priority: "high", tags: ["research"], list: "st", at: "09:00", cal: "kula-4f9a2c" });
  assertEq(parseTaskText("x ⏳ 2026-12-06 [due:: 2026-12-07]").scheduled, "2026-12-06");
  // changing one field keeps the others
  const moved = withList(withDue(text, "2026-12-09"), "lt");
  const m = parseTaskText(moved);
  assertEq([m.due, m.list, m.at, m.cal, m.priority, m.tags], ["2026-12-09", "lt", "09:00", "kula-4f9a2c", "high", ["research"]]);
  assertEq(withList(text, ""), `Email Dr. Sackett ${D} 2026-12-05 ⏫ #research [at:: 09:00] [cal:: kula-4f9a2c]`, "no list removes the field");
  // a done stamp stays last when the list changes
  assertEq(withList("Pay ✅ 2026-12-01", "st"), "Pay [list:: st] ✅ 2026-12-01");
  assertEq(listEdit("Buy milk", "lt"), { find: "[ ] Buy milk", replace: "[ ] Buy milk [list:: lt]" });
  assertEq(newTaskLine("Buy milk", "2026-12-04", "st"), `- [ ] Buy milk [list:: st] ${D} 2026-12-04`);
});

test("the lists note reads and writes the contract format, keeps other properties and the body", () => {
  const s = starterState();
  const text = serializeListsNote(s);
  assert(text.startsWith("---\ntype: todo-lists\ndefault-list: st\nlists:\n  - { id: st, name: Short term, color: sky }"), text);
  assertEq(parseListsNote(text), s);
  const hand = '---\ntype: todo-lists\nowner: me\ndefault-list: lt\nlists:\n  - { id: st, name: "Short, term", color: sky }\n  - { id: lt, name: Long term, color: nope }\n---\nMy notes.\n';
  const p = parseListsNote(hand);
  assertEq(p.lists.map((l) => [l.id, l.name, l.color]), [["st", "Short, term", "sky"], ["lt", "Long term", "plain"]], "quoted names and unknown colours are handled");
  const again = serializeListsNote({ ...p, defaultList: "st" }, hand);
  assert(again.includes("owner: me") && again.endsWith("---\nMy notes.\n") && again.includes('name: "Short, term"') && again.includes("default-list: st"), again);
  assertEq(parseListsNote("no frontmatter at all"), { defaultList: "", lists: [] });
  // block style (what a property editor may write) is read too
  assertEq(parseListsNote("---\nlists:\n  - id: a1\n    name: Alpha\n    color: teal\n---\n").lists, [{ id: "a1", name: "Alpha", color: "teal" }]);
});

test("add, rename, recolor, reorder, delete lists", () => {
  let s = starterState();
  s = addList(s, "Boards", "rose");
  assertEq(s.lists.map((l) => l.id), ["st", "lt", "id", "boa"]);
  assertEq(makeListId("Short term", ["st"]), "st2");
  s = renameList(s, "st", "This week");
  assertEq(s.lists[0], { id: "st", name: "This week", color: "sky" }, "a rename keeps the code");
  s = recolorList(s, "lt", "teal");
  assertEq(s.lists[1].color, "teal");
  s = moveList(s, "boa", 0);
  assertEq(s.lists.map((l) => l.id), ["boa", "st", "lt", "id"]);
  for (const bad of [() => addList(s, "  "), () => addList(s, "ideas"), () => renameList(s, "st", "Long term"), () => recolorList(s, "st", "#ff0000")]) {
    let threw = false;
    try { bad(); } catch { threw = true; }
    assert(threw, "refused");
  }
  const r = removeList({ ...s, defaultList: "st" }, "st", "lt");
  assertEq(r.retag, { from: "st", to: "lt" });
  assertEq(r.state.defaultList, "lt", "the default follows its to-dos");
  assertEq(r.state.lists.map((l) => l.id), ["boa", "lt", "id"]);
  let threw = false;
  try { removeList(starterState(), "st", "st"); } catch { threw = true; }
  assert(threw, "cannot move to itself");
});

test("steps: indented checkboxes under a to-do show as 1 of 3, and only one level counts", () => {
  const note = ["# Plan", "- [ ] Write paper", "  - [x] Outline", "  - [ ] Draft", "    - [ ] Deep step", "  - [ ] Cite", "- [ ] Other", "```", "  - [ ] fenced", "```", "- [x] Done parent", "  - [ ] Orphan step", ""].join("\n");
  const rows = structureOf(note);
  const byText = (t) => rows.find((r) => r.text === t);
  assertEq(byText("Draft").parentLine, 2);
  assertEq(byText("Deep step").parentLine, 4);
  assertEq(byText("Other").parentLine, null);
  assert(!rows.some((r) => r.text === "fenced"), "code blocks are skipped");
  const open = rows.filter((r) => !r.done).map((r) => ({ path: "/v/Plan.md", line: r.line, text: r.text, parentLine: r.parentLine, steps: rows.filter((x) => x.parentLine === r.line).map((x) => ({ line: x.line, done: x.done, text: x.text })) }));
  const tasks = buildTasks(open);
  assertEq(tasks.map((t) => t.title), ["Write paper", "Other", "Orphan step"], "steps fold into their parent; a step under a ticked parent stays visible");
  const wp = tasks[0];
  assertEq([wp.stepsDone, wp.stepsTotal, stepsLabel(wp)], [1, 3, "1 of 3"]);
  assertEq(stepsLabel(tasks[1]), "");
});

test("get_open_todos / todo-scan nest steps and fold them out of the top list", async () => {
  const { vault, handlers, read } = await makeVault();
  fs.writeFileSync(path.join(vault, "Projects", "Nest.md"), "- [ ] Parent [list:: st]\n  - [x] Done step\n  - [ ] Open step\n- [ ] Sibling\n  - [ ] Child of sibling\n");
  const scan = await handlers["todo-scan"]();
  assert(scan.ok, scan.error);
  assertEq(scan.todos.map((t) => t.text), ["Parent [list:: st]", "Sibling"], "open steps are not top-level");
  assertEq(scan.todos[0].steps, [{ line: 2, done: true, text: "Done step" }, { line: 3, done: false, text: "Open step" }]);
  assertEq(scan.todos[0].list, "st");
  assertEq(scan.todos[1].steps.map((s) => s.text), ["Child of sibling"]);
  void read;
});

test("where it lives: by folder, note and tag; the view filters the list", () => {
  const raw = [
    { path: "/v/Projects/Kula/Plan.md", line: 1, text: "a #boards" },
    { path: "/v/Projects/Kula/Plan.md", line: 2, text: "b" },
    { path: "/v/Projects/Clinic/Log.md", line: 1, text: "c #boards #life [list:: lt]" },
    { path: "/v/Life.md", line: 1, text: "d [list:: gone]" },
  ];
  const tasks = buildTasks(raw);
  const s = starterState();
  assertEq(whereGroups(tasks, "folder").map((g) => [g.label, g.count]), [["v", 1]], "fixed places are not duplicated in Folder groups");
  assertEq(FIXED_WHERE_FOLDERS, ["Boards", "Kula", "Clinic", "SDOY", "Life"]);
  assertEq(fixedWhereViews(tasks).map((g) => [g.label, g.count]), [["Boards", 0], ["Kula", 2], ["Clinic", 1], ["SDOY", 0], ["Life", 0]]);
  assertEq(whereGroups(tasks, "note").map((g) => g.label).sort(), ["Life", "Log", "Plan"]);
  assertEq(whereGroups(tasks, "tag").map((g) => [g.label, g.count]), [["#boards", 2], ["No tag", 2], ["#life", 1]]);
  assertEq(tasks.filter((t) => inView(t, { kind: "where", mode: "tag", key: "boards" }, s.lists)).length, 2);
  assertEq(tasks.filter((t) => inView(t, { kind: "where", mode: "folder", key: "Kula" }, s.lists)).length, 2);
  assertEq(tasks.filter((t) => inView(t, { kind: "where", mode: "folder", key: "kula" }, s.lists)).length, 2, "folder match is case-insensitive");
  assertEq(tasks.filter((t) => inView(t, { kind: "list", id: "lt" }, s.lists)).length, 1);
  assertEq(tasks.filter((t) => inView(t, { kind: "list", id: "" }, s.lists)).length, 3, "no list, or a list that no longer exists");
  assertEq(listCounts(tasks, s.lists).get("lt"), 1);
  assertEq(filterTasks(tasks, "kula plan", s.lists).length, 2);
  assertEq(filterTasks(tasks, "long term", s.lists).map((t) => t.title), ["c #boards #life"], "a list name finds its to-dos");
});

test("long lists: 7 rows by default, the rest folded with counts, stars first, paged when open (1000 lines)", () => {
  const raw = [];
  for (let i = 0; i < 1000; i += 1) {
    const day = i < 20 ? "2026-12-01" : i < 60 ? TODAY : i < 200 ? "2026-12-08" : i < 500 ? "2026-12-30" : "";
    raw.push({ path: `/v/n${i % 40}.md`, line: i + 1, text: `item ${String(i).padStart(4, "0")}${day ? ` ${D} ${day}` : ""}` });
  }
  const t0 = Date.now();
  const lists = buildLists(buildTasks(raw), TODAY);
  const def = layoutSections(lists, {});
  assertEq(def.sections.filter((s) => !s.folded).reduce((n, s) => n + s.items.length, 0), 7);
  assertEq(def.more, 53, "60 due now minus 7 shown");
  assertEq(def.sections.filter((s) => s.folded).map((s) => [s.key, s.total]), [["soon", 140], ["later", 300], ["undated", 500]]);
  assert(def.sections.filter((s) => s.folded).every((s) => s.items.length === 0), "folded rows carry no items");
  const star = lists.today[3];
  const starred = layoutSections(lists, { stars: { keys: [star.starKey] } });
  assertEq(starred.sections[0].key, "starred");
  assertEq(starred.sections[0].items[0].key, star.key);
  const all = layoutSections(lists, { showAll: true, pageSize: 50 });
  assertEq(all.sections.map((s) => [s.key, s.items.length, s.rest]), [["overdue", 20, 0], ["today", 40, 0], ["soon", 50, 90], ["later", 50, 250], ["undated", 50, 450]]);
  const page2 = layoutSections(lists, { showAll: true, pageSize: 50, pages: { undated: 3 } });
  assertEq(page2.sections.find((s) => s.key === "undated").items.length, 150);
  assert(Date.now() - t0 < 500, `1000 lines lay out quickly (${Date.now() - t0} ms)`);
  // stars: three at most, dated so they clear themselves
  let st = normalizeStars(null, TODAY);
  for (const k of ["a", "b", "c"]) st = toggleStar(st, k, TODAY).stars;
  const full = toggleStar(st, "d", TODAY);
  assert(full.full && full.stars.keys.length === 3, "a fourth star is refused");
  assertEq(toggleStar(st, "a", TODAY).stars.keys, ["b", "c"]);
  assertEq(normalizeStars(st, "2026-12-04").keys, [], "yesterday's stars are gone");
});

test("typing a to-do: day words and #list are read as you type", () => {
  const lists = starterState().lists;
  assertEq(parseQuickAdd("Call mom tomorrow", TODAY, lists), { title: "Call mom", due: "2026-12-04", listId: "" });
  assertEq(parseQuickAdd("Submit form by fri #long-term", TODAY, lists), { title: "Submit form", due: "2026-12-04", listId: "lt" });
  assertEq(parseQuickAdd("Read #cardiology notes dec 12", TODAY, lists), { title: "Read #cardiology notes", due: "2026-12-12", listId: "" }, "an unknown #name stays as a tag");
  assertEq(parseQuickAdd("Monitor the logs", TODAY, lists).due, "", "a day word inside a word is not a day");
  assertEq(parseQuickAdd("friday", TODAY, lists), { title: "friday", due: "", listId: "" }, "a day word alone is the task, not a day");
  assertEq(parseQuickAdd("Plan 2026-12-25 #ideas", TODAY, lists), { title: "Plan", due: "2026-12-25", listId: "id" });
});

async function makeVault() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "todo-lists-"));
  const vault = path.join(tmp, "Organized");
  fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
  fs.mkdirSync(path.join(vault, "Projects"), { recursive: true });
  const files = createMcpFiles({ getRoots: () => [vault], backupDir: path.join(tmp, "bak") });
  const handlers = {};
  registerTodo({ ipcMain: { handle: (n, f) => { handlers[n] = f; } }, getFiles: () => files });
  const read = (rel) => fs.readFileSync(path.join(vault, rel), "utf8");
  const journal = () => {
    const dir = path.join(vault, ".journal");
    const out = [];
    const walk = (d) => { for (const n of fs.existsSync(d) ? fs.readdirSync(d) : []) { const f = path.join(d, n); if (fs.statSync(f).isDirectory()) walk(f); else if (f.endsWith(".jsonl")) out.push(...fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))); } };
    walk(dir);
    return out;
  };
  return { vault, files, handlers, read, journal };
}

test("lists on disk: first save creates Todo/_lists.md; rename, restart, nothing is lost", async () => {
  const { vault, handlers, read, files } = await makeVault();
  fs.writeFileSync(path.join(vault, "Projects", "Plan.md"), `- [ ] Write paper [list:: st]\n  - [x] Outline\n  - [ ] Draft\n- [ ] Buy milk [list:: lt]\n- [ ] Loose one\n`);
  const first = await handlers["todo-lists-load"]();
  assert(first.ok && !first.exists, "no lists note yet");
  assert(!fs.existsSync(path.join(vault, "Todo")), "opening writes nothing");

  const s1 = renameList(starterState(), "st", "This week");
  const saved = await handlers["todo-lists-save"]({}, { text: serializeListsNote(s1, first.text), expectMtime: first.mtimeMs });
  assert(saved.ok && saved.batchIds.length === 1, JSON.stringify(saved));
  assert(read("Todo/_lists.md").includes("name: This week"));

  // "restart": a brand new host and files object over the same folder
  const again = await makeHostOver(vault);
  const reread = await again.handlers["todo-lists-load"]();
  assertEq(parseListsNote(reread.text).lists[0], { id: "st", name: "This week", color: "sky" });
  const scan = await again.handlers["todo-scan"]();
  const tasks = buildTasks(scan.todos);
  assertEq(tasks.map((t) => [t.title, t.list]), [["Write paper", "st"], ["Buy milk", "lt"], ["Loose one", ""]], "every to-do is still in its list");
  assertEq(tasks[0].stepsLabel ?? stepsLabel(tasks[0]), "1 of 2");
  assertEq(read("Projects/Plan.md").includes("[list:: st]"), true, "the to-do lines were not touched by a rename");

  // a stale save is refused, not merged
  const stale = await handlers["todo-lists-save"]({}, { text: serializeListsNote(s1, reread.text), expectMtime: 1 });
  assert(!stale.ok && /changed somewhere else/i.test(stale.error), JSON.stringify(stale));
  void files;
});

async function makeHostOver(vault) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "todo-host2-"));
  const files = createMcpFiles({ getRoots: () => [vault], backupDir: path.join(tmp, "bak") });
  const handlers = {};
  registerTodo({ ipcMain: { handle: (n, f) => { handlers[n] = f; } }, getFiles: () => files });
  return { files, handlers };
}

test("deleting a list moves its open to-dos in one journaled step, and Undo puts everything back", async () => {
  const { vault, handlers, read, files, journal } = await makeVault();
  fs.writeFileSync(path.join(vault, "Projects", "A.md"), "- [ ] One [list:: id]\n- [ ] Two [list:: id]\n- [ ] Two [list:: id]\n- [x] Done [list:: id] ✅ 2026-11-01\n- [ ] Stay [list:: st]\n");
  fs.writeFileSync(path.join(vault, "Projects", "B.md"), `- [ ] Three ${D} 2026-12-05 [list:: id]\n`);
  const base = await handlers["todo-lists-load"]();
  const s0 = starterState();
  const w = await handlers["todo-lists-save"]({}, { text: serializeListsNote(s0, base.text), expectMtime: null });
  assert(w.ok, JSON.stringify(w));
  const cur = await handlers["todo-lists-load"]();
  const beforeA = read("Projects/A.md");
  const beforeB = read("Projects/B.md");
  const r = removeList(parseListsNote(cur.text), "id", "lt");
  const res = await handlers["todo-lists-save"]({}, { text: serializeListsNote(r.state, cur.text), expectMtime: cur.mtimeMs, retag: r.retag });
  assert(res.ok && res.moved === 3 && res.batchIds.length === 1, JSON.stringify(res));
  assertEq(read("Projects/A.md"), "- [ ] One [list:: lt]\n- [ ] Two [list:: lt]\n- [ ] Two [list:: lt]\n- [x] Done [list:: id] ✅ 2026-11-01\n- [ ] Stay [list:: st]\n", "open ones moved, the done one and other lists untouched");
  assertEq(read("Projects/B.md"), `- [ ] Three ${D} 2026-12-05 [list:: lt]\n`);
  assert(!read("Todo/_lists.md").includes("id: id,"), "the list is gone from the note");
  const lines = journal().filter((l) => l.batch_id === res.batchIds[0]);
  assertEq(lines.length, 3, "one journal line per note, one batch");
  assert(lines.every((l) => l.actor === "human" && l.tool === "todo_lists"), JSON.stringify(lines));
  const u = await files.undo(res.batchIds[0]);
  assert(u.restored, JSON.stringify(u));
  assertEq(read("Projects/A.md"), beforeA);
  assertEq(read("Projects/B.md"), beforeB);
  assert(read("Todo/_lists.md").includes("id: id,"), "the list is back after one Undo");

  // deleting with "no list": the field is removed
  const none = removeList(parseListsNote(read("Todo/_lists.md")), "id", "");
  const cur2 = await handlers["todo-lists-load"]();
  const r2 = await handlers["todo-lists-save"]({}, { text: serializeListsNote(none.state, cur2.text), expectMtime: cur2.mtimeMs, retag: none.retag });
  assert(r2.ok && r2.moved === 3, JSON.stringify(r2));
  assert(!read("Projects/B.md").includes("[list::"), read("Projects/B.md"));
});

test("a list with more than 79 open to-dos is moved in more than one batch, none lost", async () => {
  const { vault, handlers, read } = await makeVault();
  fs.writeFileSync(path.join(vault, "Projects", "Big.md"), Array.from({ length: 120 }, (_, i) => `- [ ] Item ${i} [list:: id]`).join("\n") + "\n");
  const base = await handlers["todo-lists-load"]();
  await handlers["todo-lists-save"]({}, { text: serializeListsNote(starterState(), base.text) });
  const cur = await handlers["todo-lists-load"]();
  const r = removeList(parseListsNote(cur.text), "id", "st");
  const res = await handlers["todo-lists-save"]({}, { text: serializeListsNote(r.state, cur.text), expectMtime: cur.mtimeMs, retag: r.retag });
  assert(res.ok && res.moved === 120 && res.batchIds.length === 2, JSON.stringify(res));
  assertEq((read("Projects/Big.md").match(/\[list:: st\]/g) || []).length, 120);
});

test("ticking a step and a to-do writes through the journal as the person, and Undo restores the line", async () => {
  const { vault, handlers, read, files, journal } = await makeVault();
  const note = path.join(vault, "Projects", "Plan.md");
  fs.writeFileSync(note, "- [ ] Write paper\n  - [ ] Draft\n  - [x] Outline\n");
  const scan = await handlers["todo-scan"]();
  const wp = scan.todos.find((t) => t.text === "Write paper");
  assertEq(wp.steps, [{ line: 2, done: false, text: "Draft" }, { line: 3, done: true, text: "Outline" }]);
  const before = read("Projects/Plan.md");
  const r = await handlers["todo-edit"]({}, { path: note, ...tickEdit("Draft", now) });
  assert(r.ok && r.changed && r.batchId, JSON.stringify(r));
  assert(read("Projects/Plan.md").includes("  - [x] Draft ✅ 2026-12-03"));
  const line = journal().find((l) => l.batch_id === r.batchId);
  assert(line && line.actor === "human" && /Plan\.md$/.test(line.path), JSON.stringify(line));
  assertEq(line.reason, "todo: tick or re-date", "journal carries a reason");
  await files.undo(r.batchId);
  assertEq(read("Projects/Plan.md"), before);
});

test("adding goes straight into Todo/To-do.md with the list, and the scan sees it", async () => {
  const { handlers, read, journal } = await makeVault();
  const line = newTaskLine("Buy milk", "2026-12-04", "st");
  const a = await handlers["todo-add"]({}, { line });
  const b = await handlers["todo-add"]({}, { line: newTaskLine("Second", "", "lt") });
  assert(a.ok && b.ok, JSON.stringify([a, b]));
  assertEq(read("Todo/To-do.md"), `---\ntype: todo\n---\n\n# To-do\n\n${line}\n- [ ] Second [list:: lt]\n`);
  const scan = await handlers["todo-scan"]();
  assertEq(buildTasks(scan.todos).map((t) => [t.title, t.list]), [["Buy milk", "st"], ["Second", "lt"]]);
  assert(journal().some((l) => l.tool === "todo_add" && l.actor === "human"), "the add is in the journal");
  for (const bad of ["not a task", "- [ ] two\n- [ ] lines", "- [x] done"]) assert(!(await handlers["todo-add"]({}, { line: bad })).ok, "refused: " + bad);
});

test("app.js wires Ctrl+J via installTodoShortcut", async () => {
  const { fileURLToPath } = await import("node:url");
  const root = fileURLToPath(new URL("../", import.meta.url));
  const app = fs.readFileSync(path.join(root, "js", "app.js"), "utf8");
  assert(/import\s*\{[^}]*\binstallTodoShortcut\b[^}]*\}\s*from\s*["']\.\/todo\/todoPanel\.js["']/.test(app), "imports installTodoShortcut");
  assert(/\binstallTodoShortcut\s*\(\s*todoOptions\s*\)/.test(app), "calls installTodoShortcut(todoOptions) in the to-do wiring block");
});

finish();
