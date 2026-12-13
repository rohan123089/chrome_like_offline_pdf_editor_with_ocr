/** Per-task model registry: resolution, fallback to a server model, staleness, swap rule.
 * Run: node tests/model-registry-tests.mjs */
import { createNodeHarness } from "./node-harness.mjs";
import { MODEL_REGISTRY, MODEL_TASKS, resolveModel, isStale, shouldSwap } from "../js/core/modelRegistry.js";

const { test, finish, assertEq, assert } = createNodeHarness("model-registry");

test("every task has an entry", () => {
  for (const t of MODEL_TASKS) assert(MODEL_REGISTRY[t], t);
});
test("picks the first installed local model that fits", () => {
  assertEq(resolveModel("questions", { installed: ["qwen3:4b", "gemma3:4b"], vramGB: 4 }).model, "gemma3:4b");
  assertEq(resolveModel("questions", { installed: ["qwen3:4b"], vramGB: 4 }).model, "qwen3:4b");
});
test("escalates to the server model when nothing local is installed", () => {
  const r = resolveModel("answer", { installed: [], vramGB: 4, serverAllowed: true });
  assertEq(r.where, "server");
});
test("never uses a server model unless allowed", () => {
  assertEq(resolveModel("answer", { installed: [], vramGB: 4 }).where, "none");
});
test("skips models too big for the card", () => {
  assertEq(resolveModel("answer", { installed: ["qwen3:4b"], vramGB: 2 }).where, "none");
});
test("user override wins", () => {
  assertEq(resolveModel("json", { installed: [], overrides: { json: "phi4-mini" } }).model, "phi4-mini");
});
test("staleness", () => {
  assert(!isStale("answer", new Date("2026-12-20")));
  assert(isStale("answer", new Date("2027-06-01")));
});
test("swap rule needs a real gain, speed and fit", () => {
  const cur = { score: 0.7, tokensPerSec: 30, vramGB: 3 };
  assert(shouldSwap(cur, { score: 0.78, tokensPerSec: 25, vramGB: 3.5 }));
  assert(!shouldSwap(cur, { score: 0.71, tokensPerSec: 25, vramGB: 3.5 }));
  assert(!shouldSwap(cur, { score: 0.9, tokensPerSec: 4, vramGB: 3.5 }));
  assert(!shouldSwap(cur, { score: 0.9, tokensPerSec: 30, vramGB: 8 }));
});
finish();
