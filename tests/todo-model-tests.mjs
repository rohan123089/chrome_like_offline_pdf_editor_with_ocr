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
  addDays, buildLists, dayLabel, dueEdit, isValidDate, newTaskLine, parseTaskText, parseWhen, tickEdit, tickedText, untickEdit, untickedText, withDue,
} from "../js/todo/todoModel.js";

const require = createRequire(import.meta.url);
const { createMcpFiles } = require("../electron/mcpFiles.cjs");
const { registerTodo } = require("../electron/todoHost.cjs");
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

finish();
