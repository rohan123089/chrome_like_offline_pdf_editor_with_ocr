/**
 * Unit checks for the AI-Markdown cleanup (js/core/mdTidy.js).
 * Run: node tests/md-tidy-tests.mjs
 */

import { tidyMarkdown, describeTidy } from "../js/core/mdTidy.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg || "assert failed");
}

function assertEq(a, b, msg) {
  if (a !== b) throw new Error(`${msg || "eq"}:\n${JSON.stringify(a)}\n!==\n${JSON.stringify(b)}`);
}

async function test(name, fn) {
  try {
    await fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    console.error(`FAIL - ${name}\n${error.stack || error}`);
    process.exitCode = 1;
  }
}

const STOP8 = `STOP 8 — L55-56: Chronic/immunocompromised-host fungal pneumonia
The governing idea: this stop is really two separate stories stacked on top of each other, and
keeping them apart is the whole task. Story one: three systemic dimorphic fungi (mold in soil at
25°C → yeast or spherule once inhaled into a 37°C host) that behave clinically like chronic bacterial
disease, needing antigen testing and serology instead of culture, because growth is too slow and the
organism too dangerous to handle routinely. Story two: two fungi that are only dangerous because one
specific host defense is missing — phagocytes for both Aspergillus and Mucor — with Mucor needing
an additional trigger layered on top of neutropenia. The organizing axis for the whole exam's fungal
content is T-cell defect vs. phagocyte defect: the systemic mycoses and PCP (Stop 5) are the
T-cell side; Aspergillus and Mucor are the phagocyte side. Everything else at this stop is detail
hanging off that one branch point.

The three systemic dimorphic mycoses share one mechanism and split on geography, intracellular
lifestyle, and tissue morphology. All three convert from mold/spore in soil to a different form at
body temperature, and all three present as chronic pneumonia with fever/fatigue/weight loss/anemia/
cough — without the shaking chills and rigors of a typical bacterial pneumonia, because the tempo is
slow, not acute. Histoplasma capsulatum lives inside macrophages — it's a facultative
intracellular pathogen able to replicate in and be disseminated by activated macrophages, "like
MTB" by the lecture's own comparison — which is exactly why its hallmark finding is massive
mediastinal lymphadenopathy (the organism physically parked inside lymph-node macrophages) and why
disseminated disease can destroy the adrenal glands (Addison's disease) via that same intracellular
route reaching a new organ. Geography: Ohio-Mississippi River valley, classic spelunking/bat-or-bird-
guano exposure. Most common in patients >65. Untreated disseminated disease has a defined, brutal
course.`;

await test("the STOP 8 sample: heading, one line per paragraph, clean joins, labels", () => {
  const { text, changes } = tidyMarkdown(STOP8);
  const lines = text.split("\n");
  assertEq(lines[0], "## STOP 8 — L55-56: Chronic/immunocompromised-host fungal pneumonia", "title");
  assert(lines[1].startsWith("**The governing idea:** this stop"), `lead-in bolded: ${lines[1].slice(0, 60)}`);
  assert(text.includes("weight loss/anemia/cough"), "slash join has no space");
  assert(text.includes("spelunking/bat-or-bird-guano exposure"), "hyphen join has no space");
  assert(text.includes("**Geography:** Ohio"), "mid-paragraph label bolded");
  assert(!/\n(keeping|25°C|cough|guano) /.test(text), "wrapped lines rejoined");
  assertEq(changes.headings, 1, "headings");
  assert(changes.joins >= 20, `joins ${changes.joins}`);
  assert(changes.splits >= 1, "long paragraph split");
  assert(/\n\n\*\*(Story two|Geography):\*\*/.test(text), "split lands before a label");
  assert(describeTidy(changes).includes("1 heading"), describeTidy(changes));
});

await test("tidying is stable: a second pass changes nothing", () => {
  const once = tidyMarkdown(STOP8).text;
  const twice = tidyMarkdown(once);
  assertEq(twice.changes.total, 0, `second pass: ${describeTidy(twice.changes)}`);
  assertEq(twice.text, once);
});

await test("Obsidian-style deliberate line breaks are kept", () => {
  const src = "Dose: 5 mg\nRoute: oral\nFrequency: daily\n\nSome closing words.";
  const { text, changes } = tidyMarkdown(src);
  assertEq(changes.joins, 0, "no joins");
  assertEq(changes.headings, 0, "no headings");
  assertEq(text, "**Dose:** 5 mg\n**Route:** oral\n**Frequency:** daily\n\nSome closing words.");
});

await test("code, math, tables and headings are untouched", () => {
  const src = [
    "# Title",
    "",
    "```js",
    "const note = 'Label: value';",
    "const a = 1;",
    "```",
    "",
    "$$",
    "a = b",
    "$$",
    "",
    "| Col: A | B |",
    "| --- | --- |",
    "| x | y |",
  ].join("\n");
  const { text, changes } = tidyMarkdown(src);
  assertEq(changes.total, 0, describeTidy(changes));
  assertEq(text, src);
});

await test("hard-wrapped list items and quotes rejoin; nested markers stay", () => {
  const wrapped = "word ".repeat(19).trim();
  const src = [
    `- ${wrapped}`,
    "  continues the first item.",
    `- ${wrapped}`,
    "  continues the second item.",
    `> ${wrapped}`,
    "> continues the quote.",
    "",
    `${wrapped} x`,
    "and the paragraph ends.",
  ].join("\n");
  const { text } = tidyMarkdown(src);
  assert(text.includes(`- ${wrapped} continues the first item.`), text);
  assert(text.includes(`- ${wrapped} continues the second item.`), text);
  assert(text.includes(`> ${wrapped} continues the quote.`), text);
});

await test("a standalone short line above a long paragraph becomes a heading", () => {
  const para = "This paragraph is long enough to be real prose, with several clauses that keep going for a while.";
  const { text, changes } = tidyMarkdown(`# Doc\n\nKlebsiella pneumonia\n\n${para}`);
  assertEq(changes.headings, 1);
  assert(text.includes("\n## Klebsiella pneumonia\n"), text);
});

await test("sentences, links in code and times are not labels", () => {
  const src = "Use `Note: x` here. Class starts at 10:30 sharp.";
  const { changes } = tidyMarkdown(src);
  assertEq(changes.labels, 0);
});

await test("mid-paragraph numbers don't start a list", () => {
  const filler = "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor";
  const src = [`${filler} ${filler} in`, `2020. That year ${filler} again and again`, `${filler} and the end.`].join("\n");
  const { text } = tidyMarkdown(`${src}\n\n${src}\n\n${src}`);
  assert(!text.split("\n").some((l) => l.startsWith("2020.")), text);
});

console.log("md-tidy tests done");
