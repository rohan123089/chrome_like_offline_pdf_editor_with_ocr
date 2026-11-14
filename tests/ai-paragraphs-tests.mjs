/**
 * Unit checks for local-AI paragraph regrouping (js/core/aiParagraphs.js), with a fake engine.
 * Run: node tests/ai-paragraphs-tests.mjs
 */

import { canRegroup, parseStarts, regroupParagraphs, splitSentences } from "../js/core/aiParagraphs.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg || "assert failed");
}

function assertEq(a, b, msg) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg || "eq"}:\n${JSON.stringify(a)}\n!==\n${JSON.stringify(b)}`);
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

/** Fake engine: answers with `reply(sentences)` and records what it was asked. */
function fakeEngine(reply, contextTokens = 4096) {
  const calls = [];
  return {
    calls,
    contextTokens,
    async chat({ user, signal }) {
      if (signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
      const sentences = user.split("\n").map((l) => l.replace(/^\d+\.\s/, ""));
      calls.push(sentences);
      return reply(sentences);
    },
  };
}

const words = (s) => s.replace(/[#*\s]+/g, " ").trim();

await test("sentence split keeps exact text and skips abbreviations, initials and wikilinks", () => {
  const p = "E. coli and S. aureus differ, e.g. in capsule. T-cell vs. phagocyte defects matter! See [[Note. Two]] here. Done?";
  const s = splitSentences(p);
  assertEq(s, ["E. coli and S. aureus differ, e.g. in capsule.", "T-cell vs. phagocyte defects matter!", "See [[Note. Two]] here.", "Done?"]);
  assertEq(s.join(" "), p, "rejoins to the original");
});

await test("bold labels after a sentence start a new sentence", () => {
  assertEq(splitSentences("Slow tempo. **Geography:** Ohio valley."), ["Slow tempo.", "**Geography:** Ohio valley."]);
});

await test("reply parsing: JSON, bare list, junk", () => {
  assertEq(parseStarts('{"starts":[1,4,4,9,0]}', 8), [1, 4]);
  assertEq(parseStarts("Breaks: [3, 5]", 6), [1, 3, 5]);
  assertEq(parseStarts("I think paragraphs should break after the second sentence.", 6), null);
});

const NOTE = [
  "# Fungi",
  "",
  "Alpha one is first. Alpha two follows.",
  "",
  "Beta one starts a topic.",
  "",
  "Beta two continues it. Beta three ends it.",
  "",
  "- a list item. With two sentences.",
  "",
  "```",
  "code. More code.",
  "```",
].join("\n");

await test("regroups by the model's starts; headings, lists and code stay put; words unchanged", async () => {
  const engine = fakeEngine(() => '{"starts":[1,3]}');
  const result = await regroupParagraphs(NOTE, { engine });
  assert(result.changed, "changed");
  assertEq(engine.calls.length, 1, "one call");
  assertEq(engine.calls[0].length, 5, "five sentences sent");
  const expected = [
    "# Fungi",
    "",
    "Alpha one is first. Alpha two follows.",
    "",
    "Beta one starts a topic. Beta two continues it. Beta three ends it.",
    "",
    "- a list item. With two sentences.",
    "",
    "```",
    "code. More code.",
    "```",
  ].join("\n");
  assertEq(result.text, expected);
  assertEq([result.before, result.after], [3, 2]);
  assertEq(words(result.text), words(NOTE), "same words");
});

await test("unusable answers leave the text as it was", async () => {
  for (const reply of [() => "no idea", (s) => JSON.stringify({ starts: s.map((_, i) => i + 1) })]) {
    const result = await regroupParagraphs(NOTE, { engine: fakeEngine(reply) });
    assert(!result.changed, "unchanged");
    assertEq(result.skipped, 1);
  }
});

await test("short runs keep their paragraph breaks and can still be bolded", async () => {
  const engine = fakeEngine(() => '{"starts":[2],"bold":[{"s":1,"t":"Another"}]}');
  const text = "# T\n\nOne sentence only.\n\n## U\n\nAnother. And one more.";
  assert(canRegroup(text));
  const result = await regroupParagraphs(text, { engine });
  assertEq(result.text, "# T\n\nOne sentence only.\n\n## U\n\n**Another**. And one more.");
  assertEq(result.bolds, 1);
});

await test("long runs split into prompt-sized chunks at paragraph breaks", async () => {
  const para = (n) => `Paragraph ${n} has words. Then ${"filler ".repeat(60).trim()} end.`;
  const text = Array.from({ length: 8 }, (_, i) => para(i + 1)).join("\n\n");
  const engine = fakeEngine(() => '{"starts":[1]}', 1200);
  await regroupParagraphs(text, { engine });
  assert(engine.calls.length > 1, `chunks: ${engine.calls.length}`);
  assertEq(engine.calls.flat().length, 16, "every sentence sent exactly once");
});

await test("abort stops the run", async () => {
  const ctrl = new AbortController();
  ctrl.abort();
  let threw = false;
  try {
    await regroupParagraphs(NOTE, { engine: fakeEngine(() => '{"starts":[1]}'), signal: ctrl.signal });
  } catch (error) {
    threw = error.name === "AbortError";
  }
  assert(threw, "AbortError");
});

await test("bolds exact phrases, clears a whole-clause bold, and keeps every word", async () => {
  const text = [
    "**Klebsiella pneumoniae is bolded from the start of the sentence all the way through.** It grows in the lungs.",
    "",
    "Geography: the Ohio valley. The capsule blocks phagocytosis.",
  ].join("\n");
  const engine = fakeEngine(() => JSON.stringify({
    starts: [1, 3],
    bold: [
      { s: 1, t: "Klebsiella pneumoniae" },
      { s: 4, t: "capsule" },
      { s: 3, t: "Geography:" },
      { s: 3, t: "this phrase is not in the note" },
      { s: 4, t: "The capsule blocks phagocytosis." },
    ],
  }));
  const result = await regroupParagraphs(text, { engine });
  assert(result.text.includes("**Klebsiella pneumoniae** is bolded"), result.text);
  assert(!result.text.includes("**Klebsiella pneumoniae is bolded"), result.text);
  assert(result.text.includes("**capsule**"), result.text);
  assert(result.text.includes("**Geography:**"), result.text);
  assert(!result.text.includes("not in the note"), result.text);
  assert(!result.text.includes("**The capsule blocks phagocytosis.**"), result.text);
  assertEq(result.text.replace(/\*\*/g, ""), text.replace(/\*\*/g, ""));
  assert(result.bolds >= 2, `bolds ${result.bolds}`);
  assertEq(result.unwrapped, 1);
});

await test("an existing short bold is not doubled, and a junk reply changes nothing", async () => {
  const kept = "The **capsule** blocks uptake. A second sentence follows it. A third sentence ends the run.";
  const doubled = await regroupParagraphs(kept, {
    engine: fakeEngine(() => '{"starts":[1],"bold":[{"s":1,"t":"capsule"}]}'),
  });
  assertEq(doubled.text, kept);
  const wrapped = "**One two three four five six seven.** Second sentence here. Third sentence here.";
  const junk = await regroupParagraphs(wrapped, { engine: fakeEngine(() => "no idea") });
  assertEq(junk.text, wrapped);
  assert(!junk.changed);
});

await test("a bold phrase has to match a whole word", async () => {
  const text = "A cellular response follows. The T-cell arrives next. A third sentence closes it.";
  const result = await regroupParagraphs(text, {
    engine: fakeEngine(() => '{"starts":[1],"bold":[{"s":1,"t":"cell"},{"s":2,"t":"T-cell"}]}'),
  });
  assert(result.text.includes("**T-cell**"), result.text);
  assert(!result.text.includes("**cell**"), result.text);
  assertEq(result.text.replace(/\*\*/g, ""), text);
});

await test("a bold phrase inside code is left alone", async () => {
  const text = "Run `Klebsiella` carefully now. Second sentence is here. Third sentence is here too.";
  const result = await regroupParagraphs(text, {
    engine: fakeEngine(() => '{"starts":[1],"bold":[{"s":1,"t":"Klebsiella"}]}'),
  });
  assertEq(result.text, text);
  assertEq(result.bolds, 0);
});

await test("hard-wrapped AI text is tidied before regrouping", async () => {
  const wrapped = [
    "The first idea is introduced here and it keeps going for quite a while so",
    "that it wraps onto the next line. A second sentence adds detail to that idea",
    "and also wraps around. A third sentence changes topic entirely and starts",
    "something new. A fourth sentence continues the new topic to its end here.",
  ].join("\n");
  const engine = fakeEngine(() => '{"starts":[1,3]}');
  const result = await regroupParagraphs(wrapped, { engine });
  const paras = result.text.split("\n\n");
  assertEq(paras.length, 2, result.text);
  assert(paras[1].startsWith("A third sentence"), paras[1]);
});

console.log("ai-paragraphs tests done");
