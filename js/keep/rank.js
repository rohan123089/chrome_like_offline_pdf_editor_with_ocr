/**
 * Fractional-index ranks for the Keep wall. A rank is a string over DIGITS; strings compare in plain
 * (code unit) order, and there is always a string between two different ranks, so moving a card
 * rewrites only that card's file. Generated ranks never end in the lowest digit, so there is always a gap below them.
 */
export const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const LOW = DIGITS[0];
const BASE = DIGITS.length;

const at = (s, i) => (i < s.length ? DIGITS.indexOf(s[i]) : 0);

export function isRank(s) {
  return typeof s === "string" && s.length > 0 && [...s].every((c) => DIGITS.includes(c));
}

/** Orders ranks; a missing rank sorts before every real one. */
export function compareRank(a, b) {
  const x = a || "";
  const y = b || "";
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * A rank strictly between `a` and `b`. `a` null means "before everything", `b` null means "after everything".
 * Throws if a >= b.
 */
export function rankBetween(a, b) {
  const lo = a || "";
  const hi = b ?? null;
  if (hi !== null && hi !== "" && lo >= hi) throw new Error(`rankBetween: ${lo} must be before ${hi}`);
  const out = [];
  let i = 0;
  let bounded = hi !== null && hi !== "";
  for (;;) {
    const x = at(lo, i);
    const y = bounded ? at(hi, i) : BASE;
    if (y - x > 1) {
      out.push(DIGITS[Math.floor((x + y) / 2)]);
      return out.join("");
    }
    // no room at this position: copy the lower digit and keep going
    out.push(DIGITS[x]);
    if (y > x) bounded = false; // we are now strictly below hi
    i++;
    if (i > lo.length + 64) throw new Error("rankBetween: ran out of room");
  }
}

/** `count` ranks in order between a and b. */
export function ranksBetween(a, b, count) {
  const out = [];
  let prev = a || null;
  for (let i = 0; i < count; i++) {
    const r = rankBetween(prev, b ?? null);
    out.push(r);
    prev = r;
  }
  return out;
}

/** `n` evenly spread ranks of one length (for a first numbering). `prefix` is put in front of each, so they sort after it. */
export function evenRanks(n, prefix = "") {
  if (n <= 0) return [];
  let width = 1;
  while (BASE ** width <= (n + 1) * BASE) width++;
  const out = [];
  for (let i = 0; i < n; i++) {
    let v = (i + 1) * BASE + Math.floor(BASE / 2); // last digit is never the lowest one
    let s = "";
    for (let k = 0; k < width; k++) {
      s = DIGITS[v % BASE] + s;
      v = Math.floor(v / BASE);
    }
    out.push(prefix + s);
  }
  return out;
}
