/**
 * Fractional-index keys for the Keep wall (`rank: "a0"` on each card).
 * The Inbox only ever needs "a key after the last card", so that is all this offers.
 * Keys sort as plain strings; the result is always strictly greater than the key it follows.
 */

const DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz";

export const FIRST_RANK = "a0";

/** The key that sorts right after `rank` (and so after every smaller key). */
export function rankAfter(rank) {
  const r = String(rank || "");
  if (!r) return FIRST_RANK;
  const last = r[r.length - 1];
  const i = DIGITS.indexOf(last);
  if (i < 0 || i === DIGITS.length - 1) return `${r}${DIGITS[1]}`;
  return `${r.slice(0, -1)}${DIGITS[i + 1]}`;
}

/** The largest key in a list (plain string order), or "". */
export function maxRank(ranks) {
  let best = "";
  for (const r of ranks || []) if (typeof r === "string" && r > best) best = r;
  return best;
}

/** A key for a card going at the end of the wall. */
export function nextRank(ranks) {
  return rankAfter(maxRank(ranks));
}
