/**
 * Command palette jumps: "#heading" to a heading of the open note (or the open PDF's outline),
 * and a page number ("12", "p 12", "page 12", ":12") to that page of the open PDF.
 * DOM-free so the rules can be tested in Node.
 */

import { fuzzyScore } from "../home/homeModel.js";

/** The page asked for, or 0. */
export function pageFromQuery(query) {
  const m = /^\s*(?:(?:p|pg|page)\.?\s*|:)?(\d{1,5})\s*$/i.exec(String(query || ""));
  return m ? Number(m[1]) : 0;
}

/** `{ heading: true, text }` when the query asks for headings ("#…"). */
export function headingQuery(query) {
  const q = String(query || "").trim();
  return q.startsWith("#") ? { heading: true, text: q.replace(/^#+\s*/, "") } : { heading: false, text: q };
}

/** Outline nodes (PDF bookmarks) flattened in reading order with their depth. */
export function flattenOutline(items, depth = 1, out = []) {
  for (const node of items || []) {
    out.push({ text: String(node.title || "Untitled"), level: depth, node });
    if (node.items?.length) flattenOutline(node.items, depth + 1, out);
  }
  return out;
}

/**
 * Headings matching `text`, best first (all of them, in order, when `text` is empty).
 * @template {{ text: string, level: number }} H
 * @param {H[]} headings
 * @param {string} text
 * @param {{ limit?: number, strict?: boolean }} [opts] strict: substring / word-start hits only
 * @returns {H[]}
 */
export function rankHeadings(headings, text, { limit = 30, strict = false } = {}) {
  const q = String(text || "").trim().toLowerCase();
  if (!q) return (headings || []).slice(0, limit);
  const plain = (s) => String(s || "").replace(/[*_`=~[\]]/g, "").toLowerCase();
  const scored = [];
  (headings || []).forEach((h, i) => {
    const t = plain(h.text);
    let s = 0;
    if (t.startsWith(q)) s = 300;
    else if (t.includes(q)) s = 200;
    else if (!strict) s = fuzzyScore(q, h.text);
    if (s > 0) scored.push({ h, s, i });
  });
  scored.sort((a, b) => b.s - a.s || a.i - b.i);
  return scored.slice(0, limit).map((x) => x.h);
}

/** "  ↳" indent for a heading row by level, so the list reads like an outline. */
export function headingLabel(h) {
  const text = String(h.text || "").replace(/[*_`=~]/g, "");
  return `${"  ".repeat(Math.max(0, (h.level || 1) - 1))}${text}`;
}
