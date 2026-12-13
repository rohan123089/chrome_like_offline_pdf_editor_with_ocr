/**
 * Shared progress record: folding rules (same Leitner rule as Study), legacy Practice Map import.
 * Run: node tests/progress-store-tests.mjs
 */
import { createRequire } from "node:module";
import { createNodeHarness } from "./node-harness.mjs";
import { grade, isDue } from "../js/core/studyDeck.js";

const require = createRequire(import.meta.url);
const ps = require("../electron/progressStore.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("progress-store");

const DAY = 86400000;
const T0 = new Date(2026, 11, 1, 12).getTime();

await test("folding matches Study's own grading for any answer sequence", () => {
  const seqs = [[1], [0], [1, 1, 1, 1, 1, 1], [1, 0, 1, 1], [0, 0, 1], [1, 1, 0, 1, 1, 1, 1]];
  for (const seq of seqs) {
    const deck = { questions: [{ id: "a", box: 0, right: 0, wrong: 0, last: "", due: "" }], session: null, sessions: [] };
    seq.forEach((ok, i) => grade(deck, "a", !!ok, new Date(T0 + i * DAY)));
    const events = seq.map((ok, i) => ({ q: "a", ok, t: T0 + i * DAY }));
    const s = ps.fold(events).a;
    const q = deck.questions[0];
    assertEq(JSON.stringify([s.box, s.right, s.wrong, s.last, s.due]), JSON.stringify([q.box, q.right, q.wrong, q.last, q.due]), JSON.stringify(seq));
  }
});

await test("BOX_DAYS stays in step with studyDeck", async () => {
  const mod = await import("../js/core/studyDeck.js");
  assertEq(JSON.stringify(ps.BOX_DAYS), JSON.stringify(mod.BOX_DAYS));
});

await test("order does not matter and the same answer from two devices counts once", () => {
  const ev = [{ q: "a", ok: 1, t: T0 + 5 }, { q: "a", ok: 0, t: T0 }, { q: "a", ok: 1, t: T0 + 5 }];
  const s = ps.fold(ev).a;
  assertEq(JSON.stringify([s.right, s.wrong, s.box]), "[1,1,2]");
});

await test("a seed fills in older counts and later answers fold on top; a smaller seed never shrinks", () => {
  const ev = [{ q: "a", seed: { right: 4, wrong: 2, box: 3, last: "2026-11-01", due: "2026-11-08" }, t: T0 - 1 }, { q: "a", ok: 1, t: T0 }];
  const s = ps.fold(ev).a;
  assertEq(JSON.stringify([s.right, s.wrong, s.box]), "[5,2,4]");
  const small = ps.fold([{ q: "a", ok: 1, t: T0 }, { q: "a", ok: 1, t: T0 + 1 }, { q: "a", seed: { right: 1, wrong: 0, box: 2 }, t: T0 + 2 }]).a;
  assertEq(small.right, 2);
});

await test("clear forgets earlier answers only", () => {
  const s = ps.fold([{ q: "a", ok: 1, t: 1 }, { q: "a", clear: true, t: 2 }, { q: "a", ok: 0, t: 3 }]).a;
  assertEq(JSON.stringify([s.right, s.wrong]), "[0,1]");
});

await test("Practice Map's ledger and attempts.jsonl import without losing counts", () => {
  const ledger = JSON.stringify({ version: 1, q: { "S/x.md#1": { r: [[T0, 0], [T0 + DAY, 1]], n: 7, w: 3, u: T0 + DAY } } });
  const attempts = JSON.stringify({ id: "S/x.md#1", ok: 1, t: T0 + 2 * DAY }) + "\n" + JSON.stringify({ id: "S/x.md#1", ok: 1, t: T0 + DAY }) + "\n";
  const s = ps.fold(ps.legacyMapEvents(ledger, attempts))["S/x.md#1"];
  assertEq(s.right + s.wrong, 8); // 7 from the ledger + 1 new attempt (the other attempt was already in the ledger)
  assertEq(s.wrong, 3);
  assertEq(s.ok, 1);
});

await test("First Aid Tracker import keeps per-topic counts and each UWorld answer", () => {
  const ledger = JSON.stringify({ version: 1, blocks: { "pharm.x": { s: "tested", t: "2026-12-01", d: "2026-12-04", q: [5, 2], u: T0 }, "pharm.y": { s: "seen", u: T0 } } });
  const caps = JSON.stringify({ version: 1, records: [{ bank: "uworld", qid: "25859", correct: true, ts: T0, blocks: ["pharm.x"] }, { qid: "1", correct: false, ts: T0 + 1 }, { qid: "2" }] });
  const st = ps.fold(ps.legacyFirstAidEvents(ledger, caps));
  assertEq(JSON.stringify([st["fa:pharm.x"].right, st["fa:pharm.x"].wrong]), "[5,2]");
  assertEq(st["fa:pharm.y"], undefined);
  assertEq(st["uworld:25859"].right, 1);
  assertEq(st["uworld:1"].wrong, 1);
  assertEq(st["uworld:2"], undefined);
});

await test("the standalone SDK folds exactly like Kula does", async () => {
  const store = {};
  globalThis.window = { addEventListener() {} };
  globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
  const fs = await import("node:fs");
  new Function("window", "localStorage", fs.readFileSync(new URL("../docs/vault-apps/kula-sdk.js", import.meta.url), "utf8"))(globalThis.window, globalThis.localStorage);
  const k = globalThis.window.kula;
  assert(k.standalone);
  const seq = [1, 0, 1, 1, 0, 1];
  for (let i = 0; i < seq.length; i++) await k.progress.record("a#1", seq[i], T0 + i * DAY);
  await k.progress.clear("b#1");
  const mine = (await k.progress.all()).states["a#1"];
  const theirs = ps.fold(seq.map((ok, i) => ({ q: "a#1", ok, t: T0 + i * DAY })))["a#1"];
  assertEq(JSON.stringify(mine), JSON.stringify(theirs));
  let msg = "";
  try { await k.read("x"); } catch (e) { msg = e.message; }
  assert(/needs Kula/.test(msg), msg);
});

finish();
