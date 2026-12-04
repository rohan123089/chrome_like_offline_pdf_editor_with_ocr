/**
 * Masonry for the Keep wall. Pure: numbers in, numbers out.
 * Each card goes into the shortest column, in wall order. Positions are used as transforms.
 */

/** How many columns fit, given the width, a minimum column width and the gap. Always at least 1. */
export function columnCount(width, minCol, gap) {
  if (!(width > 0) || !(minCol > 0)) return 1;
  return Math.max(1, Math.floor((width + gap) / (minCol + gap)));
}

/**
 * @param {number[]} heights   card heights in wall order
 * @param {{ columns: number, width: number, gap: number }} opts
 * @returns {{ items: {x:number,y:number,w:number,h:number,col:number}[], height: number, colWidth: number }}
 */
export function masonry(heights, { columns, width, gap }) {
  const cols = Math.max(1, columns | 0);
  const colWidth = Math.max(0, (width - gap * (cols - 1)) / cols);
  const tops = new Array(cols).fill(0);
  const items = new Array(heights.length);
  for (let i = 0; i < heights.length; i++) {
    let c = 0;
    for (let k = 1; k < cols; k++) if (tops[k] < tops[c] - 0.5) c = k; // ties go left
    const h = heights[i];
    items[i] = { x: c * (colWidth + gap), y: tops[c], w: colWidth, h, col: c };
    tops[c] += h + gap;
  }
  const height = Math.max(0, Math.max(...tops) - (heights.length ? gap : 0));
  return { items, height, colWidth };
}

/** Indices of the items that touch [scrollTop - overscan, scrollTop + viewH + overscan]. */
export function visibleRange(items, scrollTop, viewH, overscan = 0) {
  const lo = scrollTop - overscan;
  const hi = scrollTop + viewH + overscan;
  const out = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.y + it.h >= lo && it.y <= hi) out.push(i);
  }
  return out;
}

/**
 * Where a dragged card would land: the index (in the list without the dragged card) whose slot is nearest to
 * the dragged card's centre. `slots` are the positions of the list WITHOUT the dragged card, `n+1` candidate
 * positions are derived from them: before each card, and after the last.
 */
export function dropIndex(items, point) {
  if (!items.length) return 0;
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i <= items.length; i++) {
    // candidate slot "before item i": the top-left of item i; after the last, below the shortest column
    let cx;
    let cy;
    if (i < items.length) {
      cx = items[i].x + items[i].w / 2;
      cy = items[i].y + items[i].h / 2;
      // prefer inserting before a card when the pointer is in its first half
      const insideX = point.x >= items[i].x && point.x <= items[i].x + items[i].w;
      const insideY = point.y >= items[i].y && point.y <= items[i].y + items[i].h;
      if (insideX && insideY) {
        const beforeHalf = point.y < cy || (Math.abs(point.y - cy) < items[i].h * 0.08 && point.x < cx);
        return beforeHalf ? i : i + 1;
      }
    } else {
      const last = items[items.length - 1];
      cx = last.x + last.w / 2;
      cy = last.y + last.h + 1;
    }
    const d = (cx - point.x) ** 2 + (cy - point.y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}
