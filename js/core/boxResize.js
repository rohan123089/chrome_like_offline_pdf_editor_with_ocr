/**
 * Resize a box by dragging one of its handles. `dir` names the handle: n, s, e, w or a corner
 * (ne, nw, se, sw). The opposite side stays put. Page-space units throughout.
 * The box never grows past the page's top-left corner, or past `maxX`/`maxY` when given.
 * @param {{x:number,y:number,w:number,h:number}} start
 * @param {string} dir
 * @param {number} dx
 * @param {number} dy
 * @param {{ min?: number, keepAspect?: boolean, maxX?: number, maxY?: number }} [opts]
 */
export function resizedBox(start, dir, dx, dy, { min = 1, keepAspect = false, maxX = Infinity, maxY = Infinity } = {}) {
  const d = String(dir || "se");
  const west = d.includes("w");
  const north = d.includes("n");
  let w = start.w;
  let h = start.h;
  if (d.includes("e")) w = start.w + dx;
  if (west) w = start.w - dx;
  if (d.includes("s")) h = start.h + dy;
  if (north) h = start.h - dy;
  w = Math.max(min, w);
  h = Math.max(min, h);
  const corner = keepAspect && d.length === 2 && start.w > 0 && start.h > 0;
  if (corner) {
    const s = Math.max(w / start.w, h / start.h, min / start.w, min / start.h);
    w = start.w * s;
    h = start.h * s;
  }
  // Room between the fixed side and the page edge the dragged side is heading toward.
  const roomW = west ? start.x + start.w : (Number.isFinite(maxX) ? maxX - start.x : Infinity);
  const roomH = north ? start.y + start.h : (Number.isFinite(maxY) ? maxY - start.y : Infinity);
  if (corner && (w > roomW || h > roomH)) {
    const s = Math.min(roomW / start.w, roomH / start.h);
    w = Math.max(min, start.w * s);
    h = Math.max(min, start.h * s);
  } else {
    if (w > roomW) w = Math.max(min, roomW);
    if (h > roomH) h = Math.max(min, roomH);
  }
  const x = west ? start.x + start.w - w : start.x;
  const y = north ? start.y + start.h - h : start.y;
  return { x: Math.max(0, x), y: Math.max(0, y), w, h };
}
