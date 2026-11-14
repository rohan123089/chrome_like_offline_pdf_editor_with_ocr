/**
 * Unit checks for the practice-note parser (js/core/mdQuiz.js): the real "Set 3" practice-question
 * note and a Study Journey stop, plus the other layouts it has to tolerate.
 * Run: node tests/md-quiz-tests.mjs
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describeParse, describeProfile, findRefs, hashKey, learnLabels, parseKeyPairs, parseQuizNote, resolveTitleList, splitExplanation, splitInlineChoices, splitTitleList } from "../js/core/mdQuiz.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => fs.readFileSync(path.join(here, "fixtures", "quiz", name), "utf8");

let passed = 0;
let failed = 0;
const pending = [];
function test(name, fn) {
  pending.push(async () => {
    try {
      await fn();
      passed += 1;
      console.log(`  ok  ${name}`);
    } catch (error) {
      failed += 1;
      console.log(`  FAIL ${name}\n       ${error?.stack || error}`);
    }
  });
}

const KEY = "BADCEDACBE".split("");

// ---------- Set 3 (practice set with key, breakdown, look back) ----------

for (const [label, text] of [
  ["plain-line sections (as pasted)", fixture("set3-practice.md")],
  [
    "markdown heading sections",
    fixture("set3-practice.md")
      .replace(/^Questions$/m, "## Questions")
      .replace(/^Answers and breakdown$/m, "## Answers and breakdown")
      .replace(/^Look back \(/m, "## Look back (")
      .replace(/^Seen in$/m, "## Seen in")
      .replace(/^Related concepts$/m, "## Related concepts"),
  ],
]) {
  test(`Set 3 (${label}): ten questions with five lettered choices`, () => {
    const r = parseQuizNote(text, { path: "Exam 6/Set 3.md" });
    assert.equal(r.kind, "practice");
    assert.equal(r.questions.length, 10);
    assert.equal(r.order, 3);
    assert.match(r.title, /Set 3 Tolerance and Autoimmune Causes/);
    for (const q of r.questions) {
      assert.equal(q.type, "mcq", q.label);
      assert.equal(q.choices.length, 5, q.label);
    }
    assert.match(r.questions[0].prompt, /^Two immature IgM-positive B cells/);
    assert.match(r.questions[9].choices[4], /^It is primarily T cell mediated/);
    assert.deepEqual(r.warnings, []);
  });

  test(`Set 3 (${label}): the answer key line gives every correct letter`, () => {
    const r = parseQuizNote(text, { path: "Exam 6/Set 3.md" });
    assert.deepEqual(r.questions.map((q) => q.correct), KEY);
    assert.match(r.questions[0].answer, /^Clone 1 becomes anergic/);
    assert.match(r.questions[3].answer, /^TGF-β is a potent suppressor/);
  });

  test(`Set 3 (${label}): explanations keep stem, answer, distractor reasons and source flag`, () => {
    const r = parseQuizNote(text, { path: "Exam 6/Set 3.md" });
    const q1 = r.questions[0];
    assert.match(q1.parts.stem, /central B cell checkpoint/);
    assert.match(q1.parts.answer, /soluble antigen causes clonal anergy/);
    assert.deepEqual(Object.keys(q1.parts.distractors), ["A", "C", "D", "E"]);
    assert.equal(q1.parts.distractors.A, "reversed.");
    assert.match(q1.parts.distractors.C, /the thymus is for T cells/);
    assert.match(q1.parts.sourceFlag, /gives no reason/);
    const q3 = r.questions[2];
    assert.equal(q3.parts.background, "none.");
    const q10 = r.questions[9];
    assert.deepEqual(Object.keys(q10.parts.distractors), ["A", "B", "C", "D"]);
    assert.match(q10.parts.distractors.B, /wrong alleles/);
    assert.match(q10.parts.distractors.C, /wrong alleles/);
  });

  test(`Set 3 (${label}): look back prompts and reference titles per question`, () => {
    const r = parseQuizNote(text, { path: "Exam 6/Set 3.md" });
    const q1 = r.questions[0];
    assert.deepEqual(q1.lookBack.map((p) => p.key), ["a", "b", "c"]);
    assert.equal(q1.lookBack[0].text, "Which B cell stage is tested in the marrow?");
    assert.deepEqual(q1.refs.map((x) => x.target), ["B Cell Tolerance — Anergy Versus Deletion"]);
    // Titles that contain commas stay whole; two titles stay two.
    assert.deepEqual(r.questions[3].refs.map((x) => x.target), ["Regulatory Cells — Tregs, Bregs, IL-10 and TGF-β"]);
    assert.deepEqual(r.questions[2].refs.map((x) => x.target), [
      "Why Tolerance Exists — Two Layers and the Role of Signal 2",
      "T Cell Tolerance — Thymic Deletion and Peripheral Anergy",
    ]);
    // Without a vault to ask, a title with a comma but no dash can't be told from two titles;
    // the raw text is kept so the app can resolve it against real note names.
    assert.equal(r.questions[9].titleRaw, "Celiac Disease, Lost Regulation and Sex Bias");
    assert.ok(r.questions[9].refs[0].plain);
  });

  test(`Set 3 (${label}): related concepts are kept as links`, () => {
    const r = parseQuizNote(text, { path: "Exam 6/Set 3.md" });
    assert.deepEqual(r.related.map((x) => x.target), [
      "Exam 6 Study Journey",
      "Exam 6 Index",
      "Tolerance — Central, Peripheral, Regulatory Cells",
      "Autoimmunity — How Self-Tolerance Fails",
    ]);
  });
}

test("Set 3: bold labels, bold numbering and bullet-style key/look-back give the same result", () => {
  const plain = parseQuizNote(fixture("set3-practice.md"), { path: "a.md" });
  const bolded = fixture("set3-practice.md")
    .replace(/^(\d+)\. ([A-E])\. (Stem:)/gm, "**$1. $2.** $3")
    .replace(/\b(Stem|Answer|Distractors|Background|Source flag):/g, "**$1:**")
    .replace(/^Answer key:/m, "**Answer key:**")
    .replace(/^\* (Q\d+:)/gm, "- **$1**")
    .replace(/^(\d+)\. (Two immature|A mature)/gm, "**$1.** $2");
  const b = parseQuizNote(bolded, { path: "a.md" });
  assert.equal(b.questions.length, 10);
  assert.deepEqual(b.questions.map((q) => q.correct), plain.questions.map((q) => q.correct));
  assert.equal(b.questions[0].parts.stem, plain.questions[0].parts.stem);
  assert.deepEqual(Object.keys(b.questions[0].parts.distractors), ["A", "C", "D", "E"]);
  assert.deepEqual(b.questions.map((q) => q.refs.map((r) => r.target)), plain.questions.map((q) => q.refs.map((r) => r.target)));
  assert.equal(b.questions[1].lookBack.length, 3);
});

test("Exam 3 layout: one heading per answer (### 1. Correct: B — …) with Trace, distractor bullets, Look back list and Links", () => {
  const r = parseQuizNote(fixture("exam3-heading-key.md"), { path: "Exam 3 Part K.md" });
  assert.equal(r.kind, "practice");
  assert.equal(r.questions.length, 3);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.questions.map((q) => q.type), ["mcq", "mcq", "mcq"]);
  assert.deepEqual(r.questions.map((q) => q.correct), ["B", "D", "C"]);
  assert.deepEqual(r.questions.map((q) => q.choices.length), [5, 5, 5]);
  const [q1, q2, q3] = r.questions;
  assert.equal(q1.answer, "Sarcoidosis");
  assert.equal(q1.parts.title, "Sarcoidosis (Lofgren syndrome)");
  assert.deepEqual(Object.keys(q1.parts.distractors), ["A", "C", "D", "E"]);
  assert.match(q1.parts.distractors.A, /caseating/);
  assert.equal(q1.parts.extra[0].label, "Trace");
  assert.match(q1.parts.extra[0].text, /^Sarcoidosis note: noncaseating granulomas/);
  assert.ok(![q1, q2, q3].some((q) => /^-{3}$/m.test(q.explanation) || q.parts.extra.some((x) => /(^|\n)-{3}(\n|$)/.test(x.text))), "horizontal rules are not part of the explanation");
  // Look back lists stay with their own question (a numbered list inside an answer is not a new answer).
  assert.deepEqual(q1.lookBack.map((p) => p.key), ["1", "2", "3"]);
  assert.match(q1.lookBack[0].text, /^What mechanism specifically explains/);
  assert.deepEqual(q2.lookBack.map((p) => p.text), ["What does a low complement level say about the mechanism?", "Which immunofluorescence pattern is typical of lupus nephritis?"]);
  assert.equal(q3.lookBack.length, 1);
  assert.match(q3.lookBack[0].text, /^What clinical feature/);
  // [[Links]] become that question's references; titles with commas stay whole.
  assert.deepEqual(q1.refs.map((x) => x.target), ["Sarcoidosis, ILD, and Pneumoconiosis", "CSI Respiratory Infections by Organism (Weeks 8-9)"]);
  assert.deepEqual(q3.refs.map((x) => x.target), ["Inflammatory Myopathies", "Muscle Biopsy Patterns"]);
  assert.ok(r.related.some((x) => x.target === "Exam 3 Index"));
});

test("Exam 3 layout: links anywhere in an answer (Trace, distractors, Look back) are references too", () => {
  const text = fixture("exam3-heading-key.md")
    .replace("**Trace:** Sarcoidosis note:", "**Trace:** See [[Granuloma Types#Noncaseating]]. Sarcoidosis note:")
    .replace("- A. TB granulomas are classically", "- A. [[Tuberculosis]] granulomas are classically")
    .replace("2. What is the other named", "2. What is the other named [[Heerfordt syndrome]]");
  const r = parseQuizNote(text, { path: "x.md" });
  const targets = r.questions[0].refs.map((x) => x.target);
  assert.ok(targets.includes("Granuloma Types"), "link in the Trace");
  assert.ok(targets.includes("Tuberculosis"), "link in a distractor bullet");
  assert.ok(targets.includes("Heerfordt syndrome"), "link in the Look back list");
  assert.ok(targets.includes("Sarcoidosis, ILD, and Pneumoconiosis"), "link on the Links line");
  assert.equal(new Set(targets).size, targets.length, "no duplicates");
  assert.equal(r.questions[0].refs.find((x) => x.target === "Granuloma Types").subpath, "Noncaseating");
});

test("Exam 3 layout: a real answer block (PMR) with commas and dashes in titles and a Links line of three notes", () => {
  const text = `## Questions

4. A 68-year-old woman has bilateral shoulder and hip-girdle pain and morning stiffness, with an ESR of 95 and a normal CK. Which diagnosis is most likely?

- A. Dermatomyositis
- B. Fibromyalgia
- C. Polymyalgia rheumatica
- D. Giant cell arteritis
- E. Polymyositis

## Answer Key

### 4. Correct: C — Polymyalgia rheumatica, given the absence of true weakness and normal CK

**Trace:** *"PMR… no true weakness of the proximal arm/leg muscles; what looks like limited range of motion is driven by pain, not by myopathy. This is the key discriminator from an inflammatory myositis."* Normal CK and the absence of headache/visual symptoms also argue against GCA and against an inflammatory myopathy.

**Why the distractors fail:**

- A. Dermatomyositis would show elevated CK and typically a rash (Gottron's/heliotrope) — neither is present, and CK is explicitly normal here.
- B. Fibromyalgia is a reasonable mimic but is characterized by tender points and chronic widespread pain rather than this specific shoulder/hip-girdle pattern with a markedly elevated ESR (95) — PMR's ESR elevation is a defining lab feature fibromyalgia doesn't share.
- D. GCA requires its own findings (headache, jaw claudication, vision changes) to diagnose — none are present in this stem, even though GCA/PMR overlap.
- E. Polymyositis would show elevated CK and endomysial CD8+ infiltrate on biopsy — the normal CK and absent true weakness argue against it.

**Look back:**

1. What percentage of PMR patients go on to develop GCA?
2. What muscle enzyme pattern would instead point toward an inflammatory myopathy in this same patient?
3. What distinguishes fibromyalgia's presentation from PMR's, even though both can cause widespread aching?

**Links:** [[Large and Medium Vessel Vasculitis — GCA, PMR, Takayasu, PAN, and Buerger Disease]] · [[Fibromyalgia]] · [[Inflammatory Myositis — Dermatomyositis, Polymyositis, and Inclusion Body Myositis]]
`;
  const r = parseQuizNote(text, { path: "x.md" });
  assert.equal(r.questions.length, 1);
  assert.deepEqual(r.warnings, []);
  const q = r.questions[0];
  assert.equal(q.type, "mcq");
  assert.equal(q.correct, "C");
  assert.equal(q.answer, "Polymyalgia rheumatica");
  assert.equal(q.parts.title, "Polymyalgia rheumatica, given the absence of true weakness and normal CK");
  assert.deepEqual(Object.keys(q.parts.distractors), ["A", "B", "D", "E"]);
  assert.match(q.parts.distractors.B, /PMR's ESR elevation is a defining lab feature/);
  assert.equal(q.lookBack.length, 3);
  assert.deepEqual(q.refs.map((r) => r.target), [
    "Large and Medium Vessel Vasculitis — GCA, PMR, Takayasu, PAN, and Buerger Disease",
    "Fibromyalgia",
    "Inflammatory Myositis — Dermatomyositis, Polymyositis, and Inclusion Body Myositis",
  ]);
});

test("Stop 4 answer key: Answer N — Letter) keeps every question's letter, trace, distractors and look backs", () => {
  const r = parseQuizNote(fixture("stop4-answer-key.md"), { path: "Stop 4 — Antimuscarinic Drugs Practice Questions.md" });
  assert.equal(r.kind, "practice");
  assert.equal(r.questions.length, 10);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.questions.map((q) => q.correct), ["C", "C", "B", "B", "D", "B", "A", "B", "B", "B"]);
  assert.ok(r.questions.every((q) => q.type === "mcq" && q.choices.length === 5 && q.lookBack.length === 3));
  const q1 = r.questions[0];
  assert.match(q1.explanation, /Beers Criteria/);
  assert.match(q1.parts.distractors.A, /Raising an anticholinergic dose/);
  assert.match(q1.lookBack[0].text, /^What does "Beers Criteria"/);
  assert.ok(q1.refs.some((x) => x.target.startsWith("Antimuscarinic Drugs")));
  assert.ok(r.questions.every((q) => q.lookBack.every((p) => !/contraindications shared|quaternary agent spare/i.test(p.text))));
});

test("Stop 4 inline answers: Correct answer, breakdown and look back stay on each question", () => {
  const r = parseQuizNote(fixture("stop4-inline-answers.md"), { path: "Stop 4 backup.md" });
  assert.equal(r.questions.length, 10);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.questions.map((q) => q.correct), ["C", "C", "B", "B", "D", "B", "A", "B", "B", "B"]);
  assert.ok(r.questions.every((q) => q.type === "mcq" && q.choices.length === 5 && q.lookBack.length === 3));
  assert.ok(r.questions.every((q) => !/^\((case|recall)\)/.test(q.prompt)));
  const q1 = r.questions[0];
  assert.match(q1.explanation, /beta-3 agonist/);
  assert.match(q1.parts.distractors.A, /increasing the dose of an anticholinergic/);
  assert.match(q1.lookBack[0].text, /^What does "Beers Criteria"/);
  assert.match(r.questions[9].lookBack[2].text, /quaternary structure/);
  assert.equal(r.questions.filter((q) => q.lookBack.length === 3).length, 10);
});

test("Exam 3 layout: also works with bold-only answer headings and a numbered key section name", () => {
  const text = fixture("exam3-heading-key.md").replace(/^### (\d+)\. Correct: (\w) — (.*)$/gm, "#### **$1.** Correct: **$2** — $3").replace("## Answer Key", "## Answers");
  const r = parseQuizNote(text, { path: "x.md" });
  assert.deepEqual(r.questions.map((q) => q.correct), ["B", "D", "C"]);
  assert.equal(r.questions[1].lookBack.length, 2);
});

test("choices that run together in one paragraph are split into options", () => {
  const r = parseQuizNote(`## Questions

**6.** A woman has a rash. Which finding would make dermatomyositis more likely than her current presentation?

A. Gottron's papules over the MCP/PIP joints and a heliotrope rash B. Oral ulcers and photosensitivity
C. A rash sparing the nasolabial folds
D. A nonerosive, symmetric polyarthritis
E. Positive ANA

---

**7.** A 55-year-old healthcare worker has 6 weeks of cough and an apical cavitary lesion on chest imaging. Which is the most appropriate next diagnostic step?

A. Reassurance, since cough under 8 weeks does not meet the red-flag threshold B. Sputum AFB smear and culture, given the pattern points to active tuberculosis C. Empiric azithromycin for presumed atypical pneumonia D. Methacholine challenge test for asthma
E. Observation with repeat imaging in 3 months

---

**8.** A patient with COPD has a baseline ABG of pH 7.36, pCO2 58, HCO3 31. Now pH 7.28, pCO2 68, HCO3 32. Which best characterizes the change?

A. A new, isolated metabolic acidosis superimposed on his baseline B. Simple chronic respiratory acidosis, fully compensated C. Respiratory alkalosis with inadequate compensation D. Acute-on-chronic respiratory acidosis, with the acute component likely driven by the new pneumonia E. A laboratory error, since COPD patients cannot develop superimposed acute illness

## Answer Key
Answer key: 6 A · 7 B · 8 D
`);
  assert.equal(r.questions.length, 3);
  assert.deepEqual(r.questions.map((q) => q.choices.length), [5, 5, 5]);
  assert.deepEqual(r.questions.map((q) => q.type), ["mcq", "mcq", "mcq"]);
  assert.deepEqual(r.questions.map((q) => q.correct), ["A", "B", "D"]);
  assert.equal(r.questions[0].choices[0], "Gottron's papules over the MCP/PIP joints and a heliotrope rash");
  assert.equal(r.questions[0].choices[1], "Oral ulcers and photosensitivity");
  assert.equal(r.questions[1].choices[1], "Sputum AFB smear and culture, given the pattern points to active tuberculosis");
  assert.equal(r.questions[2].choices[4], "A laboratory error, since COPD patients cannot develop superimposed acute illness".replace(/^A /, "A "));
  assert.match(r.questions[0].prompt, /dermatomyositis more likely than her current presentation\?$/);
  assert.doesNotMatch(r.questions[2].prompt, /A new, isolated/);
  assert.ok(r.questions.every((q) => !/---/.test(q.prompt + q.choices.join(" "))), "horizontal rules between questions are not part of them");
});

test("one document can mix layouts: bullets, an all-inline paragraph, half inline, Q:/A:, true/false", () => {
  const text = `## Questions

**1.** Which drug blocks CD28 engagement?

- A. Cyclosporine
- B. Belatacept

---

**2.** A woman has lupus and edema. Which best explains her renal findings?

A. ANCA vasculitis B. Prerenal injury C. Cryoglobulinemia D. Immune-complex deposition in the glomerulus E. IgA complexes

---

**3.** A boy has fever, conjunctival injection and peeling fingertips. Which is the diagnosis?

A. Kawasaki disease; coronary artery aneurysm B. Septic arthritis; joint destruction
C. Acute rheumatic fever; valvular disease
D. IgA vasculitis; intussusception

---

4. Name the vessel that supplies the SA node most often.
Answer: The right coronary artery.

5) True or false: MLR takes about 5 days.
- True
- False

## Answer Key

Answer key: 2 D · 3 A · 5 True

### 1. Correct: B — Belatacept

**Look back:**

1. What does belatacept bind?
`;
  const r = parseQuizNote(text, { path: "mixed.md" });
  assert.equal(r.questions.length, 5);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.questions.map((q) => q.type), ["mcq", "mcq", "mcq", "short", "truefalse"]);
  assert.deepEqual(r.questions.map((q) => q.choices.length), [2, 5, 4, 0, 2]);
  assert.deepEqual(r.questions.map((q) => q.correct), ["B", "D", "A", null, "A"]);
  assert.equal(r.questions[3].answer, "The right coronary artery.");
  assert.equal(r.questions[0].lookBack.length, 1);
});

test("profile: says what was found, and names the questions that came out without an answer", () => {
  const good = parseQuizNote(fixture("set3-practice.md"), { path: "a.md" }).profile;
  assert.deepEqual([good.total, good.withChoices, good.answered, good.explained, good.lookBack], [10, 10, 10, 10, 10]);
  assert.deepEqual(good.problems, []);
  assert.equal(describeProfile(good), "10 questions · choices, answers, explanations, look back, 10 links".replace("10 links", `${good.links} links`));
  const noKey = parseQuizNote("1. First?\nA. Yes\nB. No\n\n2. Second?\nA. Left\nB. Right\nAnswer: B\n\n3. Third?\nA. Up\nB. Down\n", { path: "b.md" }).profile;
  assert.deepEqual(noKey.missingAnswers, ["Q1", "Q3"]);
  assert.equal(noKey.problems[0], "no answer for Q1, Q3");
  assert.equal(describeProfile(noKey), "3 questions · choices, answers (1/3)");
  const none = parseQuizNote("# Just prose").profile;
  assert.deepEqual(none.problems, ["no questions found"]);
  assert.equal(describeProfile(none), "");
});

test("learned labels: a label this note repeats in its explanations becomes its own section", () => {
  const text = `## Questions

1. First question?
A. Yes
B. No

2. Second question?
A. Left
B. Right

3. Third question?
A. Up
B. Down

## Answers and breakdown

1. A. Answer: Yes is right. Mnemonic: Y for yes. Pitfall: confusing it with no.
2. B. Answer: Right is right. Mnemonic: R for right. Pitfall: mixing up sides.
3. A. Answer: Up is right. Pitfall: reading it upside down.
`;
  const r = parseQuizNote(text, { path: "l.md" });
  assert.deepEqual(r.questions.map((q) => q.correct), ["A", "B", "A"]);
  assert.deepEqual(r.questions[0].parts.extra.map((x) => x.label), ["Mnemonic", "Pitfall"]);
  assert.equal(r.questions[0].parts.extra[1].text, "confusing it with no.");
  assert.deepEqual(r.questions[2].parts.extra.map((x) => x.label), ["Pitfall"]);
  assert.deepEqual(learnLabels(["Answer: a. Mnemonic: x.", "Answer: b. Mnemonic: y."]), ["Mnemonic"]);
  assert.deepEqual(learnLabels(["Answer: a. Hint: x.", "Answer: b."]), [], "a label in fewer than half of the entries is just prose");
});

test("choices laid out as a table", () => {
  const r = parseQuizNote(`1. Which cells make IL-10?

| Option | Cell |
|--------|------|
| A | Tregs and Bregs |
| B. | Neutrophils |
| C. Mast cells | |

Answer: A
`, { path: "t.md" });
  assert.equal(r.questions.length, 1);
  assert.equal(r.questions[0].type, "mcq");
  assert.deepEqual(r.questions[0].choices, ["Tregs and Bregs", "Neutrophils", "Mast cells"]);
  assert.equal(r.questions[0].correct, "A");
  assert.doesNotMatch(r.questions[0].prompt, /Option|---/);
});

test("splitInlineChoices ignores a stem's own 'A.' and needs letters in order", () => {
  const r = splitInlineChoices("Which vitamin A. deficiency sign is typical? A. Night blindness B. Scurvy C. Rickets");
  assert.equal(r.stem, "Which vitamin A. deficiency sign is typical?");
  assert.deepEqual(r.choices.map((c) => c.text), ["Night blindness", "Scurvy", "Rickets"]);
  assert.equal(splitInlineChoices("Plain stem with no options."), null);
  assert.equal(splitInlineChoices("Only one: A. thing"), null);
  assert.equal(splitInlineChoices("B. first C. second"), null);
});

test("Set 3: a resolver that knows the vault titles beats the heuristic", () => {
  const known = new Set(["Celiac Disease, Lost Regulation and Sex Bias", "Tolerance — Central, Peripheral, Regulatory Cells"]);
  const r = parseQuizNote(fixture("set3-practice.md"), { path: "x.md", isKnownTitle: (t) => known.has(t) });
  assert.deepEqual(r.questions[9].refs.map((x) => x.target), ["Celiac Disease, Lost Regulation and Sex Bias"]);
});

test("Set 3: ids are stable across edits elsewhere in the note and differ per source", () => {
  const a = parseQuizNote(fixture("set3-practice.md"), { path: "a.md" });
  const b = parseQuizNote(fixture("set3-practice.md").replace("Self-authored,", "Hand written,"), { path: "a.md" });
  const c = parseQuizNote(fixture("set3-practice.md"), { path: "c.md" });
  assert.deepEqual(a.questions.map((q) => q.key), b.questions.map((q) => q.key));
  assert.notEqual(a.questions[0].key, c.questions[0].key);
  assert.equal(new Set(a.questions.map((q) => q.key)).size, 10);
});

// ---------- Study Journey ----------

test("Journey: only the recall prompts come out, with their matching answers", () => {
  const r = parseQuizNote(fixture("journey-stop1.md"), { path: "Journey/STOP 1.md" });
  assert.equal(r.kind, "journey");
  assert.equal(r.questions.length, 2);
  const [s9, s10] = r.questions;
  assert.equal(s9.label, "Step 9");
  assert.match(s9.prompt, /^SBT target exons, what lysis means/);
  assert.match(s9.answer, /^Exon 2 for class II and exons 2 and 3 for class I/);
  assert.equal(s9.type, "short");
  assert.match(s9.group.part, /^Part D/);
  assert.match(s9.group.stop, /^STOP 1/);
  assert.equal(s9.stepTitle, "Step 9. Tests before the graft, in order");
  assert.equal(s10.label, "Step 10");
  assert.match(s10.answer, /^Cyclosporine blocks transcription of IL-2/);
  assert.deepEqual(r.warnings, []);
  assert.ok(r.questions.every((q) => !/Rejection is a normal immune response/.test(q.prompt + q.answer)));
});

test("Journey: wikilinks on a Step line become that question's references; Lookup titles are related", () => {
  const text = fixture("journey-stop1.md").replace(
    "Step 9. Tests before the graft, in order",
    "Step 9. Tests before the graft, in order → [[Transplant Immunology#Tests before the graft|Pre-graft tests]]",
  );
  const r = parseQuizNote(text);
  assert.equal(r.questions[0].refs.length, 1);
  assert.equal(r.questions[0].refs[0].target, "Transplant Immunology");
  assert.equal(r.questions[0].refs[0].subpath, "Tests before the graft");
  assert.ok(r.related.some((x) => /Confusion Killers/.test(x.target)));
});

test("Journey: a prompt with no matching answer is still kept, with a warning", () => {
  const text = fixture("journey-stop1.md").replace(/^Step 10: Cyclosporine[^\n]*\n?/m, "");
  const r = parseQuizNote(text);
  assert.equal(r.questions.length, 2);
  assert.equal(r.questions[1].answer, "");
  assert.equal(r.warnings.length, 1);
});

test("Journey: several stops in one note keep their STOP and Part", () => {
  const two = `# Study Journey

STOP 1 — L57 — Transplantation
Part A. First
Step 1. One
Part A recall: say these with the page closed
Step 1: What is one?
Answers
Step 1: The first thing.

STOP 2 — L58 — Tumors
Part A. First
Step 1. Uno
Part A recall: say these with the page closed
Step 1: What is uno?
Answers
Step 1: The Spanish first thing.
`;
  const r = parseQuizNote(two);
  assert.equal(r.questions.length, 2);
  assert.match(r.questions[0].group.stop, /STOP 1/);
  assert.match(r.questions[1].group.stop, /STOP 2/);
  assert.equal(r.questions[0].answer, "The first thing.");
  assert.equal(r.questions[1].answer, "The Spanish first thing.");
});

// ---------- other layouts ----------

test("Q:/A: pairs with an explanation", () => {
  const r = parseQuizNote(`# Cardio

**Q:** What does the SA node set?
**A:** The heart rate.
Explanation: It is the pacemaker, see [[Conduction System#SA node]].

**Q:** Name the vessel that supplies the SA node most often.
**A:** The right coronary artery.
`);
  assert.equal(r.kind, "practice");
  assert.equal(r.questions.length, 2);
  assert.equal(r.questions[0].type, "short");
  assert.equal(r.questions[0].answer, "The heart rate.");
  assert.match(r.questions[0].explanation, /pacemaker/);
  assert.equal(r.questions[0].refs[0].target, "Conduction System");
  assert.equal(r.questions[0].refs[0].subpath, "SA node");
});

test("lettered choices with an inline answer, a)/b) style", () => {
  const r = parseQuizNote(`1. Which drug blocks CD28 engagement?
a) Cyclosporine
b) Belatacept
c) Azathioprine
Answer: b
Explanation: Belatacept blocks CD80/86.

2) True or false: MLR takes about 5 days.
- True
- False
Answer: True
`);
  assert.equal(r.questions.length, 2);
  assert.equal(r.questions[0].type, "mcq");
  assert.equal(r.questions[0].correct, "B");
  assert.equal(r.questions[0].answer, "Belatacept");
  assert.match(r.questions[0].explanation, /CD80\/86/);
  assert.equal(r.questions[1].type, "truefalse");
  assert.equal(r.questions[1].correct, "A");
});

test("answer key at the end as a list or table", () => {
  const list = parseQuizNote(`1. First question?
A. Yes
B. No

2. Second question?
A. Left
B. Right

## Answer Key
1. B
2) a – because it is left
`);
  assert.deepEqual(list.questions.map((q) => q.correct), ["B", "A"]);
  const table = parseQuizNote(`1. First question?
A. Yes
B. No

Answer key
| # | Ans |
|---|-----|
| 1 | A |
`);
  assert.equal(table.questions[0].correct, "A");
});

test("callouts: question with a folded answer callout", () => {
  const r = parseQuizNote(`> [!question] Which cells make IL-10?
> A. Tregs
> B. Neutrophils
>
> [!success]- Answer
> A. Tregs and Bregs make it.
`);
  assert.equal(r.questions.length, 1);
  assert.equal(r.questions[0].type, "mcq");
  assert.equal(r.questions[0].correct, "A");
  assert.equal(r.questions[0].prompt, "Which cells make IL-10?");
});

test("flashcards: Front::Back and ? blocks", () => {
  const r = parseQuizNote(`#flashcards

Target of cyclosporine::Blocks transcription of IL-2
Daclizumab target::The IL-2 receptor subunit CD25

What marks Tregs?
?
CD4, CD25 and FoxP3
`);
  assert.equal(r.kind, "cards");
  assert.equal(r.questions.length, 3);
  assert.equal(r.questions[0].type, "flashcard");
  assert.equal(r.questions[0].prompt, "Target of cyclosporine");
  assert.equal(r.questions[2].answer, "CD4, CD25 and FoxP3");
});

test("a note with no questions reports none instead of throwing", () => {
  const r = parseQuizNote("# Just prose\n\nNothing to quiz here.\n\nSome more text.");
  assert.equal(r.kind, "none");
  assert.equal(r.questions.length, 0);
  assert.equal(describeParse(r), "No questions found");
  assert.doesNotThrow(() => parseQuizNote(""));
  assert.doesNotThrow(() => parseQuizNote(null));
});

test("multiple choice with no key stays visible as a short answer with a warning", () => {
  const r = parseQuizNote(`1. Pick one?
A. This
B. That
`);
  assert.equal(r.questions.length, 1);
  assert.equal(r.questions[0].type, "short");
  assert.match(r.questions[0].prompt, /- A\. This/);
  assert.equal(r.warnings.length, 1);
});

test("frontmatter and code fences are ignored", () => {
  const r = parseQuizNote(`---
type: practice-questions
title: Mixed set
---
\`\`\`
1. Not a question
\`\`\`
1. Real one?
A. Yes
B. No
Answer: A
`);
  assert.equal(r.title, "Mixed set");
  assert.equal(r.questions.length, 1);
  assert.equal(r.questions[0].prompt, "Real one?");
});

// ---------- helpers ----------

test("parseKeyPairs reads common key spellings", () => {
  assert.deepEqual([...parseKeyPairs("1 B · 2 A · 10 E")], [[1, "B"], [2, "A"], [10, "E"]]);
  assert.deepEqual([...parseKeyPairs("1-B, 2-a; 3. c")], [[1, "B"], [2, "A"], [3, "C"]]);
  assert.equal(parseKeyPairs("Answers are great").size, 0);
});

test("splitExplanation and splitTitleList", () => {
  const p = splitExplanation("Stem: s. Answer: a. Distractors: A: x. B and C: y. Source flag: f.");
  assert.equal(p.stem, "s.");
  assert.equal(p.distractors.B, "y.");
  assert.equal(p.distractors.C, "y.");
  assert.equal(p.sourceFlag, "f.");
  assert.deepEqual(splitTitleList("Alpha, Beta"), ["Alpha", "Beta"]);
  assert.deepEqual(splitTitleList("A — B, C, D — E"), ["A — B, C", "D — E"]);
  assert.deepEqual(splitTitleList("X, Y", (t) => t === "X, Y"), ["X, Y"]);
});

test("resolveTitleList finds comma-containing note names with an async lookup", async () => {
  const names = new Set(["Regulatory Cells — Tregs, Bregs, IL-10 and TGF-β", "Exam 6 Index"]);
  const out = await resolveTitleList("Exam 6 Index, Regulatory Cells — Tregs, Bregs, IL-10 and TGF-β, Missing Note", async (t) => names.has(t));
  assert.deepEqual(out, [
    { title: "Exam 6 Index", found: true },
    { title: "Regulatory Cells — Tregs, Bregs, IL-10 and TGF-β", found: true },
    { title: "Missing Note", found: false },
  ]);
});

test("findRefs: wikilinks, embeds, markdown links, pdf pages, urls", () => {
  const refs = findRefs("See [[A#h|alias]], ![[img.png]], [x](Notes/B.md#sec), [[Lecture.pdf#page=7]] and https://example.com/a.");
  assert.deepEqual(refs.map((r) => r.kind), ["wiki", "wiki", "md", "wiki", "url"]);
  assert.equal(refs[0].label, "alias");
  assert.equal(refs[1].embed, true);
  assert.equal(refs[2].target, "Notes/B.md");
  assert.equal(refs[3].page, 7);
  assert.equal(refs[4].target, "https://example.com/a");
  assert.equal(hashKey("a"), hashKey("a"));
  assert.notEqual(hashKey("a"), hashKey("b"));
});

for (const run of pending) await run();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
