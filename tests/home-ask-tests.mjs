/**
 * Home Ask helpers. Run: node tests/home-ask-tests.mjs
 */
const map = new Map();
globalThis.localStorage = {
  getItem: (k) => (map.has(k) ? map.get(k) : null),
  setItem: (k, v) => map.set(k, String(v)),
  removeItem: (k) => map.delete(k),
};
globalThis.window = globalThis;

const { citationActions, isHomeAskMode, setHomeAskMode } = await import("../js/home/homeAsk.js");

let failed = 0;
function assert(cond, msg) {
  if (!cond) {
    failed += 1;
    console.error("FAIL", msg);
  }
}

setHomeAskMode(true);
assert(isHomeAskMode() === true, "ask mode on");
setHomeAskMode(false);
assert(isHomeAskMode() === false, "ask mode off");

const cites = citationActions([
  { id: "a", path: "C:/vault/Micro/L1.pdf", page: 3, quote: "NKCC2" },
  { id: "b", page: 1, quote: "x" },
]);
assert(cites[0].label.includes("L1.pdf") && cites[0].label.includes("p. 3"), "cite label");
assert(cites.length === 2, "two cites");

if (failed) {
  console.error(`home-ask: ${failed} failed`);
  process.exit(1);
}
console.log("home-ask tests done");
