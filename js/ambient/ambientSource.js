/**
 * Passages for the background motion chips, taken from the open PDF's highlights.
 *
 * A highlight record is only boxes ({ page, x, y, w, h }, page points at zoom 1, y down): it has no
 * text, and one selection makes one record per line. So records that follow each other on a page are
 * joined into one passage, and its words are read from the page's text items that sit under the boxes.
 * Read-only: nothing here touches the saved file or the page drawing.
 */

import { itemSliceBox } from "../core/quoteRects.js";

const MAX_PASSAGES = 30;
const MAX_PAGES = 12;
const MIN_CHARS = 3;
const MAX_CHARS = 140;

/** Group consecutive highlight records on one page into passages: [{ page, id, boxes }]. */
export function groupHighlights(annotations) {
  const groups = [];
  let last = null;
  for (const a of annotations || []) {
    if (!a || a.type !== "highlight" || !a.page) continue;
    const box = { x: a.x, y: a.y, w: a.w, h: a.h };
    if (last && last.page === a.page) {
      const prev = last.boxes[last.boxes.length - 1];
      if (box.y - prev.y < Math.max(prev.h, box.h) * 3 && box.y >= prev.y - prev.h) {
        last.boxes.push(box);
        continue;
      }
    }
    last = { page: a.page, id: a.id, boxes: [box] };
    groups.push(last);
  }
  return groups;
}

/** Move a character index outward to the nearest word edge, so a highlight that starts mid-word still reads whole. */
function snap(str, index, dir) {
  let i = Math.max(0, Math.min(str.length, index));
  if (dir < 0) while (i > 0 && !/\s/.test(str[i - 1])) i--;
  else while (i < str.length && !/\s/.test(str[i])) i++;
  return i;
}

/**
 * The words of `items` that sit under one of `boxes`. A text item is often a whole line, so a
 * highlight that covers half of it takes that share of the characters (widened to whole words).
 */
export function textUnderBoxes(items, boxes, toView) {
  const out = [];
  for (const item of items) {
    const str = String(item?.str || "");
    if (!str.trim()) continue;
    const box = itemSliceBox(item, 0, str.length, toView);
    if (!(box.w > 0 && box.h > 0)) continue;
    const upright = box.w >= box.h;
    let from = Infinity;
    let to = -Infinity;
    for (const b of boxes) {
      const oy = Math.min(box.y + box.h, b.y + b.h) - Math.max(box.y, b.y);
      const ox0 = Math.max(box.x, b.x);
      const ox1 = Math.min(box.x + box.w, b.x + b.w);
      if (oy < Math.min(box.h, b.h) * 0.4 || ox1 <= ox0) continue;
      if (upright) {
        from = Math.min(from, Math.floor(((ox0 - box.x) / box.w) * str.length));
        to = Math.max(to, Math.ceil(((ox1 - box.x) / box.w) * str.length));
      } else {
        from = 0;
        to = str.length;
      }
    }
    if (from === Infinity) continue;
    const piece = str.slice(snap(str, from, -1), snap(str, to, 1)).trim();
    if (piece) out.push(piece);
  }
  return out.join(" ").replace(/\s+/g, " ").trim();
}

/**
 * @param {object[]} annotations state.annotations
 * @param {(page:number) => Promise<{items:object[], toView:Function}|null>} getPageText
 * @returns {Promise<{ id:string, page:number, text:string }[]>}
 */
export async function buildPassages(annotations, getPageText, { isStale = () => false } = {}) {
  const groups = groupHighlights(annotations);
  if (!groups.length) return [];
  const pages = [...new Set(groups.map((g) => g.page))].sort(() => Math.random() - 0.5).slice(0, MAX_PAGES);
  const out = [];
  for (const page of pages) {
    if (isStale()) return [];
    let data = null;
    try {
      data = await getPageText(page);
    } catch {
      data = null;
    }
    if (!data?.items?.length) continue;
    for (const g of groups) {
      if (g.page !== page) continue;
      const text = textUnderBoxes(data.items, g.boxes, data.toView);
      if (text.length < MIN_CHARS) continue;
      out.push({ id: g.id, page, text: text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS - 1)}…` : text });
      if (out.length >= MAX_PASSAGES) return out;
    }
    // Let the page breathe between pages.
    await new Promise((r) => setTimeout(r, 30));
  }
  return out;
}
