/**
 * Background motion: settings, highlight grouping, and reading the words under a highlight.
 * Run: node tests/ambient-tests.mjs
 */
import { createAmbientStats, describeTotals, STATS_KEY } from "../js/ambient/ambientStats.js";
import { PACKS, THEMES, THEME_LABELS, makeGlyph } from "../js/ambient/ambientGlyphs.js";
import { AMBIENT_KEY, loadAmbientSettings, saveAmbientSettings } from "../js/ambient/ambientControl.js";
import { buildPassages, groupHighlights, textUnderBoxes } from "../js/ambient/ambientSource.js";
import { conceptFromPath, customQuestionChip, extractNoteHighlights, firstDefinition, loadVaultPools, missedTopics, parsePracticeQuestions } from "../js/ambient/ambientVault.js";

let failed = 0;
const assertEq = (a, b, msg) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    failed += 1;
    console.error("FAIL", msg, "\n got:", a, "\n want:", b);
  }
};

const mem = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

// settings: off by default, junk falls back, values are clamped, round trip
assertEq(loadAmbientSettings(mem()).on, false, "off by default");
const bad = mem();
bad.setItem(AMBIENT_KEY, "{not json");
assertEq(loadAmbientSettings(bad).on, false, "bad JSON is off");
const odd = mem();
odd.setItem(AMBIENT_KEY, JSON.stringify({ on: "yes", theme: "nope", intensity: 900, stall: -4, terms: 0 }));
assertEq(loadAmbientSettings(odd), { on: false, theme: "mix", intensity: 100, stall: 8, terms: true, streak: "rare", questions: 2, emojis: [], offered: false }, "clamped and checked");
const rt = mem();
saveAmbientSettings({ on: true, theme: "anatomy", intensity: 60, stall: 90, terms: false, streak: "often", questions: 4, emojis: ["🐝"], offered: false }, rt);
assertEq(loadAmbientSettings(rt), { on: true, theme: "anatomy", intensity: 60, stall: 90, terms: false, streak: "often", questions: 4, emojis: ["🐝"], offered: false }, "round trip");
assertEq(loadAmbientSettings(null).on, false, "no storage is off");

// grouping: lines of one selection join; another page or a far gap starts a new passage
const hl = (id, page, y) => ({ id, type: "highlight", page, x: 72, y, w: 200, h: 14 });
const groups = groupHighlights([
  hl("a", 1, 100), hl("b", 1, 116), { id: "n", type: "note", page: 1, x: 0, y: 0, w: 5, h: 5 },
  hl("c", 1, 400), hl("d", 2, 100),
]);
assertEq(groups.map((g) => [g.id, g.page, g.boxes.length]), [["a", 1, 2], ["c", 1, 1], ["d", 2, 1]], "grouping");
assertEq(groupHighlights(null), [], "no annotations");

// text under a highlight that covers part of one long line
const toView = (x, y) => [x, 792 - y];
const line = { str: "Spasticity is a velocity dependent rise", transform: [14, 0, 0, 14, 72, 700], width: 400, height: 14 };
const box = { x: 72, y: 80, w: 150, h: 16 };
assertEq(textUnderBoxes([line], [box], toView), "Spasticity is a", "partial line, whole words");
assertEq(textUnderBoxes([line], [{ x: 72, y: 300, w: 150, h: 16 }], toView), "", "box elsewhere");
assertEq(textUnderBoxes([{ str: "   ", transform: [14, 0, 0, 14, 72, 700], width: 10, height: 14 }], [box], toView), "", "blank item");

// buildPassages: skips empty pages, survives a page that throws, stops when stale
const anns = [hl("a", 1, 78), hl("z", 2, 78)];
const getPageText = async (page) => {
  if (page === 2) throw new Error("page gone");
  return { items: [line], toView };
};
const got = await buildPassages(anns, getPageText);
assertEq(got.map((p) => [p.id, p.page, p.text]), [["a", 1, "Spasticity is a velocity"]], "passages, bad page skipped");
assertEq(await buildPassages(anns, getPageText, { isStale: () => true }), [], "stale build returns nothing");
assertEq(await buildPassages([], getPageText), [], "no highlights");

// ---- Phase 2: notes, questions, missed topics, concepts ----
assertEq(
  extractNoteHighlights(["---", "x: ==no==", "---", "see ==Key term== and ==ab== ok", "```", "==code==", "```", "==Second **one**=="].join("\n")).map((h) => [h.text, h.line]),
  [["Key term", 4], ["Second one", 8]],
  "note highlights skip front matter, code and tiny marks",
);
assertEq(extractNoteHighlights(""), [], "empty note");

const qmd = [
  "---", "type: practice-questions", "---", "# Set", "", "## Questions", "",
  "1. A patient has a seizure. What now?", "", "- A. Wait", "- B. Image the head", "", "2. Unanswered question?", "- A. x", "",
  "## Answer key", "", "### 1. Correct: B — imaging first", "**Trace:** Discriminator — baseline.", "Chain — first seizure → imaging → no drug yet.", "",
  "**Why the distractors fail:**", "- A. no", "", "## Seen in",
].join("\n");
const qs = parsePracticeQuestions(qmd, "C:/v/Medical School/Practice Questions/CSI/Exam 4 Practice Questions — Stop 9.md");
assertEq(qs.length, 1, "only questions that have a key entry");
assertEq([qs[0].title, qs[0].body, qs[0].answer], ["A patient has a seizure. What now?", "A. Wait\nB. Image the head", "B. imaging first — first seizure → imaging → no drug yet."], "question, options, answer");
assertEq(qs[0].src, "Practice question · Stop 9", "source label");
assertEq(parsePracticeQuestions("no sections here"), [], "not a question note");

const miss = missedTopics(
  { records: [{ correct: false, keywords: ["Glaucoma"], blocks: ["b1"], ts: 2 }, { correct: true, keywords: ["Fine"], ts: 3 }, { correct: false, keywords: ["glaucoma"], ts: 1 }, { correct: false, labels: ["Renal"], blocks: ["zz"], ts: 0 }] },
  { blocks: { b1: { n: "Medical School/Topics/Eye/Glaucoma.md" } } },
  "C:/v",
);
assertEq(miss.map((m) => [m.text, m.path]), [["Glaucoma", "C:/v/Medical School/Topics/Eye/Glaucoma.md"], ["Renal", ""]], "missed topics: wrong only, de-duplicated, linked note");
assertEq(missedTopics(null, null), [], "no tracker");

assertEq(conceptFromPath("a/Topics/Prazosin — The Prototype.md").text, "Prazosin", "concept short name");
assertEq(conceptFromPath("a/Topics/_Template.md"), null, "underscore notes skipped");
assertEq(firstDefinition(["---", "a: 1", "---", "# Title", "- list", "A drug that blocks alpha-1 receptors to lower blood pressure."].join("\n")), "A drug that blocks alpha-1 receptors to lower blood pressure.", "first definition line");
assertEq(customQuestionChip({ q: "  ", a: "x" }), null, "blank question refused");
assertEq(customQuestionChip({ q: "Q?", a: "A" }).kind, "mine", "own question chip");

// loadVaultPools: reads what exists, shrugs off what does not
const files = {
  "C:/v/Medical School/Practice Questions/CSI/Set.md": qmd,
  "C:/v/Medical School/First Aid Tracker/captures.json": JSON.stringify({ records: [{ correct: false, keywords: ["Glaucoma"], blocks: [] }] }),
  "C:/v/Medical School/First Aid Tracker/ledger.json": "{not json",
};
const api = {
  roots: [{ path: "C:/v/" }, { path: "" }],
  scan: async (dir) => {
    if (dir.endsWith("Practice Questions")) return { tree: { files: [], dirs: [{ files: [{ rel: "CSI/Set.md" }, { rel: "CSI/_skip.md" }], dirs: [] }] } };
    if (dir.endsWith("Topics")) return { tree: { files: [{ rel: "Eye/Glaucoma — Angle.md" }], dirs: [] } };
    throw new Error("missing");
  },
  read: async (file) => {
    if (files[file] == null) throw new Error("missing");
    return { text: files[file] };
  },
};
const pools = await loadVaultPools(api);
assertEq([pools.questions.length, pools.missed.length, pools.concepts.length], [1, 1, 1], "vault pools (bad ledger ignored)");
assertEq(await loadVaultPools({ roots: [{ path: "C:/nowhere" }], scan: async () => { throw new Error("x"); }, read: async () => { throw new Error("x"); } }), { questions: [], missed: [], concepts: [], topicFiles: [], practiceFiles: [] }, "empty vault");

// ---- Phase 3: packs, "did it help?", first-run flag ----
assertEq(THEMES, ["mix", ...PACKS], "mix plus every pack");
assertEq(THEMES.every((t) => THEME_LABELS[t]), true, "every theme has a plain label");
assertEq(PACKS.every((p) => typeof makeGlyph(p, 40).html === "string" && makeGlyph(p, 40).html.length > 10), true, "every pack draws");
const offered = mem();
offered.setItem(AMBIENT_KEY, JSON.stringify({ on: false, offered: true }));
assertEq(loadAmbientSettings(offered).offered, true, "offered is remembered");
assertEq(loadAmbientSettings(mem()).offered, false, "not offered yet by default");

let clock = Date.UTC(2026, 11, 2, 9, 0, 0);
let motion = false;
const store = mem();
const st = createAmbientStats({ storage: store, now: () => clock, isOn: () => motion });
st.notePage("docA", 1);
st.notePage("docA", 1); // same page twice counts once
st.notePage("", 5); // no document: ignored
st.notePage("docA", 0); // bad page: ignored
assertEq(st.totals().off.pages, 1, "a page counts once per run");
clock = Date.UTC(2026, 11, 2, 10, 0, 0);
st.reset();
// 30 min reading with it on at 60 pages, 30 min off at 30 pages (steps stay under the 3-minute break)
const run = (mode, pages, minutes) => {
  motion = mode;
  const step = (minutes * 60000) / pages;
  for (let i = 0; i < pages; i++) {
    st.notePage(`doc-${mode}`, i + 1);
    clock += step;
  }
  clock += 10 * 60000; // a break between sessions
};
run(true, 60, 30);
run(false, 30, 30);
const tot = st.totals();
assertEq([tot.on.pages, tot.off.pages], [60, 30], "pages split by on and off");
assertEq(Math.round(tot.on.ms / 60000) >= 28 && Math.round(tot.off.ms / 60000) >= 28, true, "reading minutes split by on and off");
assertEq(/about 120 pages an hour/.test(st.summary()) || /about 12\d pages an hour/.test(st.summary()), true, "summary names the on rate");
assertEq(/more with it on/.test(st.summary()), true, "summary says more");
assertEq(/cannot tell whether the motion is the reason/.test(st.summary()), true, "summary is honest about cause");
st.noteAnswer("got");
st.noteAnswer("again");
assertEq([st.totals().got, st.totals().again], [1, 1], "answers counted");
st.flush();
assertEq(Boolean(store.getItem(STATS_KEY)), true, "written to storage on flush");
const again = createAmbientStats({ storage: store, now: () => clock, isOn: () => false });
assertEq(again.totals().on.pages, 60, "history survives a restart");
again.reset();
assertEq(again.totals().on.pages + again.totals().off.pages, 0, "clear history empties it");
assertEq(store.getItem(STATS_KEY), null, "clear history removes the stored copy");
assertEq(/Not enough yet/.test(describeTotals({ on: { pages: 3, ms: 1000 }, off: { pages: 0, ms: 0 }, got: 0, again: 0 })), true, "too little data says so");
assertEq(/only the sessions with it on/.test(describeTotals({ on: { pages: 300, ms: 3600000 }, off: { pages: 1, ms: 1000 }, got: 0, again: 0 })), true, "one-sided data says so");
assertEq(createAmbientStats({ storage: { getItem: () => "{broken", setItem() {} }, isOn: () => false }).totals().days, 0, "corrupt history starts fresh");

if (failed) {
  console.error(`ambient tests: ${failed} failed`);
  process.exit(1);
}
console.log("ambient tests done");

// missed-topic enrichment
{
  const { enrichMissed } = await import("../js/ambient/ambientVault.js");
  const files = { "R/Topics/Niacin (B3) — Pellagra.md": "---\nx: 1\n---\n# Niacin\nNiacin deficiency causes pellagra: dermatitis, diarrhea, dementia.\n" };
  const api = { read: async (f) => (files[f] ? { text: files[f] } : null) };
  const p = { kind: "missed", text: "Niacin deficiency", title: "Niacin deficiency", body: "x" };
  const ok = await enrichMissed(p, api, { topicFiles: Object.keys(files), practiceFiles: [] });
  if (!ok || !/pellagra/.test(p.body) || !p.path) throw new Error("enrichMissed failed: " + JSON.stringify(p));
  console.log("ok enrichMissed");
}
