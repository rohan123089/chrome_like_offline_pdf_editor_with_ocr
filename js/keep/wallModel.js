/**
 * What the wall shows and in what order. Pure.
 * Order: pinned first, then by rank, then newest. A card with no rank yet (just kept, or a linked note)
 * sits before the ranked ones, newest first, the way a new note lands at the top in Google Keep.
 */
import { compareRank, ranksBetween } from "./rank.js";

/** @typedef {{ id: string, path: string, linked: boolean, card: import("./cardModel.js").Card, mtimeMs?: number }} Entry */

const time = (e) => {
  const t = Date.parse(e.card.created || "");
  return Number.isFinite(t) ? t : e.mtimeMs || 0;
};

/** Sort comparator for the wall. */
export function compareEntries(a, b) {
  if (a.card.pinned !== b.card.pinned) return a.card.pinned ? -1 : 1;
  const r = compareRank(a.card.rank, b.card.rank);
  if (r) return r;
  const t = time(b) - time(a);
  return t || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** `rail`: { kind: "all" } | { kind: "label", label } | { kind: "archive" } | { kind: "trash" }. */
export function matchesRail(entry, rail = { kind: "all" }) {
  if (entry.card.trashed) return rail.kind === "trash";
  if (rail.kind === "trash") return false;
  if (rail.kind === "archive") return entry.card.archived;
  if (entry.card.archived) return false;
  if (rail.kind === "label") return entry.card.labels.includes(rail.label);
  return true;
}

/** Exact, case-insensitive match on title, text, labels and file name. Every word must be present. */
export function matchesQuery(entry, query) {
  const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${entry.card.title}\n${entry.card.body}\n${entry.card.labels.join(" ")}\n${entry.path}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** The ordered list the wall draws. */
export function wallOrder(entries, { rail = { kind: "all" }, query = "" } = {}) {
  return entries.filter((e) => matchesRail(e, rail) && matchesQuery(e, query)).sort(compareEntries);
}

/** Labels in the rail with counts (archived cards are not counted), sorted by name. */
export function railLabels(entries) {
  const counts = new Map();
  for (const e of entries) {
    if (e.card.archived || e.card.trashed) continue;
    for (const l of e.card.labels) counts.set(l, (counts.get(l) || 0) + 1);
  }
  return [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
}

export function railCounts(entries) {
  let all = 0;
  let archive = 0;
  let trash = 0;
  for (const e of entries) {
    if (e.card.trashed) trash++;
    else if (e.card.archived) archive++;
    else all++;
  }
  return { all, archive, trash };
}

/**
 * Moving one card. `order` is the list as shown (ids), `fromId` the dragged card, `toIndex` where it should end up
 * in the list that results (0 = first). Returns what to write:
 *   { writes: [{ id, rank, pinned? }] }   usually exactly one write, the moved card.
 * The moved card is pinned when it lands among the pinned cards and unpinned when it lands after them
 * (at the exact boundary it keeps its state). Cards with no rank in the way get one, so the order is
 * the one on screen; that only happens until every card has a rank.
 *
 * @param {Entry[]} shown
 */
export function planMove(shown, fromId, toIndex) {
  const from = shown.findIndex((e) => e.id === fromId);
  if (from < 0) return { writes: [] };
  const moved = shown[from];
  const rest = shown.filter((e) => e.id !== fromId);
  const to = Math.max(0, Math.min(rest.length, toIndex));
  const pinnedCount = rest.filter((e) => e.card.pinned).length;
  let pinned = moved.card.pinned;
  if (to < pinnedCount) pinned = true;
  else if (to > pinnedCount) pinned = false;
  const next = [...rest.slice(0, to), moved, ...rest.slice(to)];
  if (next.every((e, i) => e === shown[i])) return { writes: [] };

  // neighbours inside the destination group (pinned or not)
  const group = next.filter((e) => e === moved || e.card.pinned === pinned);
  const gi = group.indexOf(moved);
  // `end` = where the ranked cards start. Cards before it have no rank yet (or are the moved one).
  let end = group.findIndex((e) => e !== moved && e.card.rank);
  if (end < 0) end = group.length;
  const writes = [];
  const prev = gi > 0 ? group[gi - 1].card.rank || null : null;
  const after = group.slice(gi + 1).find((e) => e.card.rank)?.card.rank ?? null;
  const tied = prev !== null && after !== null && prev >= after; // two cards share a rank (a sync clash)
  if (gi > end && !tied) {
    // the usual case: one write, between its two ranked neighbours
    const [rank] = ranksBetween(prev, after, 1);
    writes.push({ id: moved.id, rank, ...(pinned !== moved.card.pinned ? { pinned } : {}) });
  } else {
    // it landed among cards that have no rank: give that whole stretch ranks, in the order on screen,
    // so the card keeps its place (this only happens until every card has a rank)
    const ids = tied ? group : group.slice(0, end);
    const stop = tied ? null : end < group.length ? group[end].card.rank : null;
    const ranks = ranksBetween(null, stop, ids.length);
    ids.forEach((e, i) => {
      const w = { id: e.id, rank: ranks[i] };
      if (e === moved && pinned !== moved.card.pinned) w.pinned = pinned;
      writes.push(w);
    });
  }
  return { writes, order: next.map((e) => e.id), index: to };
}

/**
 * Keyboard move: Alt+arrow. `layout` gives each shown card's { col } from the masonry, `dir` is
 * "left" | "right" | "up" | "down". Returns the index the card should take, or -1 when there is nowhere to go.
 */
export function keyboardTarget(layoutItems, index, dir) {
  const n = layoutItems.length;
  if (dir === "left") return index > 0 ? index - 1 : -1;
  if (dir === "right") return index < n - 1 ? index + 1 : -1;
  const col = layoutItems[index].col;
  if (dir === "up") {
    for (let i = index - 1; i >= 0; i--) if (layoutItems[i].col === col) return i;
    return -1;
  }
  for (let i = index + 1; i < n; i++) if (layoutItems[i].col === col) return i;
  return -1;
}

/** Selection by arrow without Alt: the neighbouring card in that direction by position. */
export function neighbour(layoutItems, index, dir) {
  const cur = layoutItems[index];
  if (!cur) return -1;
  if (dir === "left" || dir === "right") {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < layoutItems.length; i++) {
      const it = layoutItems[i];
      if (i === index) continue;
      const side = dir === "left" ? it.x < cur.x - 1 : it.x > cur.x + 1;
      if (!side) continue;
      const d = Math.abs(it.x - cur.x) * 4 + Math.abs(it.y - cur.y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < layoutItems.length; i++) {
    const it = layoutItems[i];
    if (i === index || it.col !== cur.col) continue;
    const above = it.y < cur.y - 1;
    const below = it.y > cur.y + 1;
    if ((dir === "up" && !above) || (dir === "down" && !below)) continue;
    const d = Math.abs(it.y - cur.y);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}
