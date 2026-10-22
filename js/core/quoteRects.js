/**
 * Where a quoted passage sits on a page, as boxes in the editor's page space (points at zoom 1,
 * the view's rotation applied, y down) — the space annotations are stored in. Lets an AI say
 * "highlight 'the mitochondria is…'" instead of guessing coordinates.
 *
 * `items` are pdf.js text items ({ str, transform, width, height, hasEOL }); `toView(x, y)` maps a
 * PDF user-space point into page space (viewport.convertToViewportPoint at scale 1).
 */

import { buildSearchText, findMatches, foldQuery, matchSegments } from "../find/findText.js";

const ASCENT = 0.8;
const DESCENT = 0.22;

/** Corners of chars [start, end) of a text item, mapped into page space, as a box. */
export function itemSliceBox(item, start, end, toView) {
  const [a, b, c, d, e, f] = item.transform || [1, 0, 0, 1, 0, 0];
  const len = Math.max(1, String(item.str || "").length);
  const ux = Math.hypot(a, b) || 1;
  const vx = Math.hypot(c, d) || 1;
  const dir = { x: a / ux, y: b / ux };
  const up = { x: c / vx, y: d / vx };
  const width = Number(item.width) || 0;
  const height = Math.abs(Number(item.height) || 0) || vx;
  const s0 = (width * start) / len;
  const s1 = (width * end) / len;
  const pts = [];
  for (const s of [s0, s1]) {
    for (const t of [height * ASCENT, -height * DESCENT]) {
      pts.push(toView(e + dir.x * s + up.x * t, f + dir.y * s + up.y * t));
    }
  }
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** Boxes on the same line that touch become one, so a highlight isn't a row of slivers. */
export function mergeLineBoxes(boxes) {
  const out = [];
  for (const box of boxes) {
    const last = out[out.length - 1];
    if (last) {
      const overlapY = Math.min(last.y + last.h, box.y + box.h) - Math.max(last.y, box.y);
      const sameLine = overlapY > 0.6 * Math.min(last.h, box.h);
      const gap = box.x - (last.x + last.w);
      if (sameLine && gap < Math.max(last.h, box.h) * 1.2 && gap > -Math.max(last.w, box.w)) {
        const x = Math.min(last.x, box.x);
        const y = Math.min(last.y, box.y);
        last.w = Math.max(last.x + last.w, box.x + box.w) - x;
        last.h = Math.max(last.y + last.h, box.y + box.h) - y;
        last.x = x;
        last.y = y;
        continue;
      }
    }
    out.push({ ...box });
  }
  return out;
}

/** The page's text as one searchable string (line ends kept as spaces). */
export function pageSearchText(items) {
  const pieces = items.map((it) => String(it.str || ""));
  return buildSearchText(pieces, (i) => Boolean(items[i]?.hasEOL));
}

/**
 * Every occurrence of `quote` on the page: [{ boxes: [{x,y,w,h}], text }]. Case, accents and
 * spacing don't matter; a word split across lines with a hyphen still matches.
 */
export function findQuoteRects(items, quote, toView, { limit = 50 } = {}) {
  const q = foldQuery(quote);
  if (!q) return [];
  const search = pageSearchText(items);
  return findMatches(search, q, limit).map(([start, end]) => {
    const segs = matchSegments(search, start, end);
    const boxes = segs
      .map((s) => itemSliceBox(items[s.piece], s.start, s.end, toView))
      .filter((b) => b.w > 0.5 && b.h > 0.5);
    const text = segs.map((s) => String(items[s.piece].str || "").slice(s.start, s.end)).join(" ");
    return { boxes: mergeLineBoxes(boxes), text };
  });
}

/** A little context around each match, for "which one did you mean?" answers. */
export function quoteContexts(items, quote, { limit = 10, around = 40 } = {}) {
  const q = foldQuery(quote);
  if (!q) return [];
  const search = pageSearchText(items);
  return findMatches(search, q, limit).map(([start, end]) => search.text.slice(Math.max(0, start - around), Math.min(search.text.length, end + around)).trim());
}
