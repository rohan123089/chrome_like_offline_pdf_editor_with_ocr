/** Memo rules, shared with the phone. Run: node tests/memo-rules-tests.mjs (UPDATE=1 rewrites the fixture after you have read the diff) */
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { fileMemo, helpFor, tagOf, when } from "../js/memo/memoRules.js";
import { parseWhen } from "../js/todo/todoModel.js";

const today = "2026-12-27"; // a Sunday
const ctx = { today, cards: [{ title: "Groceries" }, { title: "Books to read" }, { title: "Packing list" }, { title: "New Orleans food" }], notes: [{ title: "Nephrotic syndrome" }, { title: "Scoping review methods" }, { title: "Calm Ports ideas" }] };
const long = "The thing about the clinic portal is that nobody actually wants another login. What they want is to know whether someone is coming on Saturday and what they still need. If the front desk could see that in one glance the rest of the features are noise, and I think we built the noise first because it was easier to show people.";
// [memo, what the tags should say, question if it asks]
const cases = [
  ["remind me to email Dr. Sackett friday", ["To-do|Fri"]],
  ["call the pharmacy tomorrow at 9", ["To-do|Tomorrow 9 am"]],
  ["buy stamps", ["To-do|"]],
  ["renew parking permit jan 4", ["To-do|Jan 4"]],
  ["I need to finish the abstract by next friday", ["To-do|Fri"]],
  ["dinner with Sam friday at 7", ["Calendar|Fri 7 pm"]],
  ["Clinic shift Saturday 8:30am", ["Calendar|Sat 8:30 am"]],
  ["add milk, eggs and coffee to my grocery list", ["Keep|Groceries"]],
  ["add to packing list: chargers and rain jacket", ["Keep|Packing list"]],
  ["put the tower idea on my build ideas card", ["Keep|Build ideas"]],
  ["add search strings to the scoping review methods note", ["Note|Scoping review methods"]],
  ["https://www.example.org/gut-brain good one for GI", ["To read|"]],
  ["have Claude compare the three relay options", ["Claude|"]],
  ["text Maya that I'm running ten minutes late", ["Draft|Maya"]],
  ["email Dr. Sackett about the shadowing form", ["To-do|"]],
  ["Podocytes are what break in nephrotic syndrome, not the basement membrane", ["Note|Nephrotic syndrome"], "Add to Nephrotic syndrome?"],
  ["The barista said the best po boy in New Orleans is the shrimp one, great food", ["Keep|New Orleans food"], "Add to New Orleans food?"],
  ["The door code at the pantry is on the back of the clipboard", ["Keep|"]],
  ["acid base", ["Keep|"], "What is this?"],
  ["I wonder if the hunt idea only works because it's new", ["Memo|"]],
  [long, ["Note|"]],
  ["note: " + "short but I want a note", ["Note|"]],
  ["keep: call it Harbor", ["Keep|"]],
  ["todo: water the fern tomorrow", ["To-do|Tomorrow"]],
  ["Remind me to pay rent friday and add oat milk to my grocery list and have Claude check the sync tests", ["To-do|Fri", "Keep|Groceries", "Claude|"]],
  ["Buy tape\nCall the dentist wednesday\nDinner with Sam friday at 7", ["To-do|", "To-do|Wed", "Calendar|Fri 7 pm"]],
  [`${long} Remind me to ask Priya about it tuesday.`, ["Note|", "To-do|Tue"]],
  ["The talk was at noon in the big hall. Remind me to thank the speaker.", ["Keep|", "To-do|"]],
  ["exam jan 11", ["To-do|Jan 11"]],
  ["   ", []],
];
const rows = cases.map(([memo, tags, ask = ""]) => {
  const parts = fileMemo(memo, ctx);
  assert.deepEqual(parts.map((p) => tagOf(p, today).join("|")), tags, memo);
  assert.equal(parts.map((p) => p.ask).filter(Boolean).join(), ask, memo);
  return { memo, parts, tags, help: parts.map(helpFor) };
});
const by = (m) => rows.find((r) => r.memo.startsWith(m)).parts;
assert.equal(by("remind me to email")[0].title, "Email Dr. Sackett");
assert.equal(by("dinner with")[0].title, "Dinner with Sam");
assert.equal(by("add milk")[0].title, "Milk, eggs and coffee"); assert.equal(by("add milk")[0].isNew, false); assert.equal(by("put the tower")[0].isNew, true);
assert.equal(by("text Maya")[0].title, "I'm running ten minutes late");
assert.equal(by("https")[0].url, "https://www.example.org/gut-brain"); assert.equal(by("https")[0].title, "Good one for GI");
for (const r of rows) for (const p of r.parts) assert.ok(p.text.trim() && p.title.trim(), "every piece has words: " + r.memo);
// what Claude can start on by itself: drafts, lookups and study questions, never sending, buying or booking
const help = (m) => helpFor(by(m)[0]);
assert.equal(help("email Dr. Sackett about"), "draft"); assert.equal(help("remind me to email"), "draft"); assert.equal(help("have Claude compare"), "answer"); assert.equal(help("text Maya"), "");
for (const m of ["buy stamps", "call the pharmacy", "renew parking", "dinner with", "The door code", "add milk"]) assert.equal(help(m), "", m);
assert.equal(helpFor(fileMemo("look up the fellowship deadlines", ctx)[0]), "lookup"); assert.equal(helpFor(fileMemo("review renal acid base tomorrow", ctx)[0]), "questions"); assert.equal(helpFor(fileMemo("plan the mini med station", ctx)[0]), "plan");
// nothing said is lost
for (const r of rows) for (const w of r.memo.match(/[\w']{4,}/g) || []) if (!/^(note|keep|also)$/i.test(w)) assert.ok(r.parts.some((p) => p.text.includes(w)), `lost "${w}" from: ${r.memo}`);
// days agree with the to-do list's own reader
for (const d of ["today", "tomorrow", "mon", "tuesday", "sunday", "jan 4", "dec 26"]) assert.equal(when("x " + d, today).due, parseWhen(d, today), d);
assert.equal(when("x friday", "2026-12-23").due, "2026-12-25"); assert.equal(when("x next friday", "2026-12-23").due, "2027-01-01");
const fx = JSON.stringify({ ctx, rows }, null, 1) + "\n";
for (const f of ["fixtures/contracts/memo-rules.json", "../satchel/format/src/test/resources/contracts/memo-rules.json"]) {
  const p = fileURLToPath(new URL(f, import.meta.url));
  if (process.env.UPDATE) fs.writeFileSync(p, fx);
  assert.equal(fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n"), fx, "fixture is current: " + f);
}
console.log(`memo rules: ${cases.length} sample memos ok`);
