/**
 * Context-aware Ask (quote verify + rounds). Run: node tests/ask-search-tests.mjs
 */
import { askWithSearch, quoteInBlock, verifyCitations, normalizeQuote } from "../js/core/askSearch.js";

let failed = 0;
function assert(cond, msg) {
  if (!cond) {
    failed += 1;
    console.error("FAIL", msg);
  }
}
function assertEq(a, b, msg) {
  if (JSON.stringify(a) !== JSON.stringify(b) && !Object.is(a, b)) {
    failed += 1;
    console.error("FAIL", msg, "\n got:", a, "\n want:", b);
  }
}

assert(quoteInBlock("thick ascending limb", "Loop diuretics act on the thick ascending limb of the loop."), "quote in block");
assert(!quoteInBlock("made up claim xyz", "Loop diuretics act on the thick ascending limb."), "fake quote");
assertEq(normalizeQuote("  A  B\nC "), "a b c", "normalize");

const blocks = [
  { id: "c1", path: "/L1.pdf", page: 2, text: "Loop diuretics inhibit NKCC2 in the thick ascending limb." },
  { id: "c2", path: "/L2.pdf", page: 5, text: "Thiazides act on the distal convoluted tubule." },
];
const byId = new Map(blocks.map((b) => [b.id, b]));
const v1 = verifyCitations([{ id: "c1", page: 2, quote: "inhibit NKCC2 in the thick ascending limb" }], byId);
assertEq(v1.ok.length, 1, "good citation");
assertEq(v1.bad.length, 0, "no bad");
const v2 = verifyCitations([{ id: "c1", page: 2, quote: "completely fabricated quote about unicorns" }], byId);
assertEq(v2.ok.length, 0, "reject fake");
assertEq(v2.bad.length, 1, "bad listed");

function fakeEngine(script) {
  let i = 0;
  return {
    contextTokens: 4096,
    async chat({ system, user }) {
      const step = script[i++] || script[script.length - 1];
      if (typeof step === "function") return step({ system, user });
      if (step?.error) throw new Error(step.error);
      return step;
    },
  };
}

await (async function round1Success() {
  const engine = fakeEngine([
    JSON.stringify({ queries: ["NKCC2", "loop diuretics"] }),
    JSON.stringify({
      found: true,
      answer: "They inhibit NKCC2.",
      citations: [{ id: "c1", page: 2, quote: "inhibit NKCC2 in the thick ascending limb" }],
    }),
  ]);
  const res = await askWithSearch({
    question: "How do loop diuretics work?",
    engine,
    search: async () => blocks,
  });
  assert(res.found && res.citations.length === 1 && res.rounds === 1, "round 1 success");
})();

await (async function retryAfterBadQuote() {
  const engine = fakeEngine([
    JSON.stringify({ queries: ["NKCC2"] }),
    JSON.stringify({
      found: true,
      answer: "Wrong quote first.",
      citations: [{ id: "c1", page: 2, quote: "this quote is not in the block at all" }],
    }),
    JSON.stringify({
      found: true,
      answer: "They inhibit NKCC2.",
      citations: [{ id: "c1", page: 2, quote: "inhibit NKCC2 in the thick ascending limb" }],
    }),
  ]);
  const res = await askWithSearch({
    question: "How do loop diuretics work?",
    engine,
    search: async () => blocks,
  });
  assert(res.found && res.rounds === 2, "retry succeeds");
})();

await (async function notFound() {
  const engine = fakeEngine([
    JSON.stringify({ queries: ["xyz"] }),
    JSON.stringify({ found: false, answer: "", citations: [] }),
  ]);
  const res = await askWithSearch({
    question: "What is xyz?",
    engine,
    search: async () => blocks,
  });
  assert(!res.found && res.rounds === 1, "not found");
})();

await (async function wholeText() {
  const engine = fakeEngine(["Short answer from whole text."]);
  const pages = [{ page: 1, text: "A tiny note about NKCC2." }];
  const res = await askWithSearch({
    question: "What about NKCC2?",
    engine,
    pages,
    search: async () => [],
  });
  assert(res.note === "whole-text" && /Short answer/.test(res.answer), "whole-text path");
})();

await (async function unparseableThenOk() {
  const engine = fakeEngine([
    JSON.stringify({ queries: ["NKCC2"] }),
    "not json at all",
    JSON.stringify({
      found: true,
      answer: "OK",
      citations: [{ id: "c1", page: 2, quote: "inhibit NKCC2 in the thick ascending limb" }],
    }),
  ]);
  const res = await askWithSearch({
    question: "q",
    engine,
    search: async () => blocks,
  });
  assert(res.found && res.rounds === 2, "unparseable then ok");
})();

await (async function engineFallback() {
  const engine = fakeEngine([
    JSON.stringify({ queries: ["NKCC2"] }),
    { error: "boom" },
  ]);
  const res = await askWithSearch({
    question: "q",
    engine,
    search: async () => blocks,
  });
  assert(res.note === "engine-fallback" && res.found, "engine fallback");
})();

if (failed) {
  console.error(`ask-search: ${failed} failed`);
  process.exit(1);
}
console.log("ask-search tests done");
