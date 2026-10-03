/**
 * Ctrl+F on PDF pages. Text and positions come from pdf.js text content, so this works the same
 * whether pages are painted by pdf.js or Pdfium (whose text layer stays empty).
 * Hits are drawn as boxes in a .findLayer inside each page shell, placed in percentages of the
 * page, so zooming never needs a repaint. Only pages near the screen get boxes.
 * Scanned pages with no text but with OCR text match too; those hits have no box, the page is shown.
 */

import { buildSearchText, findMatches, foldQuery, matchSegments, MAX_MATCHES } from "./findText.js";
import { effectiveRotation } from "../core/rotation.js";

const PAINT_RADIUS = 4;
const PREFETCH = 6;
const REPORT_MS = 120;
/** Box around a run of text, in font sizes from the baseline (glyph ascent / descent). */
const ASCENT = 0.92;
const DESCENT = 0.24;

/**
 * @param {{
 *   pagesEl: HTMLElement,
 *   viewer: HTMLElement,
 *   getPdfDoc: () => any,
 *   getRotation: () => number,
 *   getVisiblePage: () => number,
 *   getOcrText?: (page: number) => string,
 *   scrollToPage: (page: number) => void,
 * }} deps
 */
export function createPdfFind(deps) {
  let indexDoc = null;
  let entries = [];
  let ready = [];
  let searchedDoc = null;
  let matches = [];
  let current = -1;
  let token = 0;
  let gen = 0;
  let lastRun = null;
  let measureCtx = null;
  let paintRaf = 0;

  function entryFor(doc, n) {
    if (indexDoc !== doc) {
      indexDoc = doc;
      entries = [];
      ready = [];
    }
    if (!entries[n]) {
      entries[n] = buildEntry(doc, n)
        .catch(() => ({ page: null, items: [], search: buildSearchText([]), hasText: false }))
        .then((entry) => {
          if (indexDoc === doc) ready[n] = entry;
          return entry;
        });
    }
    return entries[n];
  }

  async function buildEntry(doc, n) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    const items = [];
    for (const it of content.items) {
      if (typeof it.str !== "string") continue;
      items.push({
        str: it.str,
        transform: it.transform,
        width: it.width,
        eol: Boolean(it.hasEOL),
        font: content.styles?.[it.fontName]?.fontFamily || "sans-serif",
      });
    }
    const search = buildSearchText(
      items.map((it) => it.str),
      (i) => items[i].eol,
    );
    return { page, items, search, hasText: /\S/.test(search.text) };
  }

  /** OCR text is added after a page is indexed, so it's read fresh (and cached by its text). */
  function ocrSearch(entry, n) {
    const text = deps.getOcrText?.(n) || "";
    if (!text) return null;
    if (entry.ocrSrc !== text) {
      entry.ocrSrc = text;
      entry.ocr = buildSearchText([text]);
    }
    return entry.ocr;
  }

  function pageMatches(entry, n, query) {
    if (entry.hasText) return findMatches(entry.search, query).map(([s, e]) => ({ page: n, s, e, ocr: false }));
    const ocr = ocrSearch(entry, n);
    return ocr ? findMatches(ocr, query).map(([s, e]) => ({ page: n, s, e, ocr: true })) : [];
  }

  function state(pending) {
    return { current, total: matches.length, pending };
  }

  async function run(query, report) {
    clear();
    const my = token;
    lastRun = { query, report };
    const doc = deps.getPdfDoc();
    const q = foldQuery(query);
    searchedDoc = doc;
    if (!doc || !q) {
      report(state(false));
      return;
    }
    const total = doc.numPages || 0;
    const start = Math.min(total, Math.max(1, Number(deps.getVisiblePage()) || 1));
    let reportedAt = 0;
    for (let n = 1; n <= total; n += 1) {
      for (let k = n + 1; k <= Math.min(total, n + PREFETCH); k += 1) entryFor(doc, k);
      const entry = await entryFor(doc, n);
      if (my !== token) return;
      const found = pageMatches(entry, n, q);
      const before = matches.length;
      for (const m of found) {
        if (matches.length >= MAX_MATCHES) break;
        matches.push(m);
      }
      if (current < 0 && matches.length > before && n >= start) {
        current = before;
        reveal();
      }
      if (performance.now() - reportedAt > REPORT_MS) {
        reportedAt = performance.now();
        schedulePaint();
        report(state(n < total));
      }
      if (matches.length >= MAX_MATCHES) break;
    }
    if (current < 0 && matches.length) {
      current = 0;
      reveal();
    }
    schedulePaint();
    report(state(false));
  }

  function step(dir, report) {
    if (deps.getPdfDoc() !== searchedDoc) {
      if (lastRun) run(lastRun.query, report);
      return;
    }
    if (!matches.length) return;
    current = (current + dir + matches.length) % matches.length;
    reveal();
    report(state(false));
  }

  function clear() {
    token += 1;
    gen += 1;
    matches = [];
    current = -1;
    lastRun = null;
    cancelAnimationFrame(paintRaf);
    paintRaf = 0;
    for (const layer of deps.pagesEl.querySelectorAll(".findLayer")) layer.remove();
  }

  // ---------- geometry ----------

  function viewportOf(entry) {
    const rot = effectiveRotation(entry.page, deps.getRotation());
    if (entry.rot !== rot || !entry.viewport) {
      entry.viewport = entry.page.getViewport({ scale: 1, rotation: rot });
      entry.rot = rot;
    }
    return entry.viewport;
  }

  /** Share of an item's width before character k (canvas widths in the item's font family). */
  function advance(item, k) {
    if (k <= 0) return 0;
    if (k >= item.str.length) return 1;
    measureCtx ||= document.createElement("canvas").getContext("2d");
    measureCtx.font = `100px ${item.font}`;
    item.full ||= measureCtx.measureText(item.str).width || 1;
    return Math.min(1, measureCtx.measureText(item.str.slice(0, k)).width / item.full);
  }

  /** Box of item characters [k0, k1) as fractions of the page: { x, y, w, h }. */
  function itemBox(item, k0, k1, vp) {
    const [a, b, c, d, e, f] = item.transform;
    const along = Math.hypot(a, b) || 1;
    const ux = a / along;
    const uy = b / along;
    const size = Math.hypot(c, d) || along;
    const vx = Math.hypot(c, d) ? c / size : -uy;
    const vy = Math.hypot(c, d) ? d / size : ux;
    const t0 = advance(item, k0) * item.width;
    const t1 = advance(item, k1) * item.width;
    const corners = [
      [t0, -DESCENT],
      [t1, -DESCENT],
      [t1, ASCENT],
      [t0, ASCENT],
    ].map(([t, h]) => vp.convertToViewportPoint(e + ux * t + vx * h * size, f + uy * t + vy * h * size));
    const xs = corners.map((p) => p[0]);
    const ys = corners.map((p) => p[1]);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x: x / vp.width, y: y / vp.height, w: (Math.max(...xs) - x) / vp.width, h: (Math.max(...ys) - y) / vp.height };
  }

  function boxesFor(m) {
    const entry = ready[m.page];
    if (!entry?.page || m.ocr) return [];
    const vp = viewportOf(entry);
    const boxes = [];
    for (const seg of matchSegments(entry.search, m.s, m.e)) {
      const item = entry.items[seg.piece];
      if (item && item.width > 0) boxes.push(itemBox(item, seg.start, seg.end, vp));
    }
    return boxes;
  }

  // ---------- painting ----------

  function shellFor(n) {
    const shell = deps.pagesEl.querySelector(`.pageShell[data-page="${n}"]`);
    return shell && !shell.dataset.stale ? shell : null;
  }

  /** [first, end) indexes of the matches on page n (matches are in page order). */
  function rangeOn(n) {
    let lo = 0;
    let hi = matches.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (matches[mid].page < n) lo = mid + 1;
      else hi = mid;
    }
    let end = lo;
    while (end < matches.length && matches[end].page === n) end += 1;
    return [lo, end];
  }

  function paintPage(n) {
    const shell = shellFor(n);
    if (!shell) return;
    let layer = shell.querySelector(":scope > .findLayer");
    const [i0, i1] = rangeOn(n);
    if (i0 === i1 || !ready[n]) {
      layer?.remove();
      return;
    }
    const cur = current >= i0 && current < i1 ? current : -1;
    const key = `${gen}:${i1 - i0}:${cur}:${ready[n].rot ?? ""}:${deps.getRotation()}`;
    if (layer?.dataset.key === key) return;
    if (!layer) {
      layer = document.createElement("div");
      layer.className = "findLayer";
      layer.setAttribute("aria-hidden", "true");
      shell.insertBefore(layer, shell.querySelector(":scope > .overlay"));
    }
    const frag = document.createDocumentFragment();
    for (let i = i0; i < i1; i += 1) {
      for (const box of boxesFor(matches[i])) {
        const hit = document.createElement("div");
        hit.className = i === current ? "findHit current" : "findHit";
        hit.style.cssText = `left:${box.x * 100}%;top:${box.y * 100}%;width:${box.w * 100}%;height:${box.h * 100}%`;
        frag.append(hit);
      }
    }
    layer.replaceChildren(frag);
    layer.dataset.key = key;
  }

  function paintNearby() {
    paintRaf = 0;
    if (!matches.length) return;
    if (deps.getPdfDoc() !== searchedDoc) {
      if (lastRun) run(lastRun.query, lastRun.report);
      return;
    }
    const center = Number(deps.getVisiblePage()) || 1;
    for (let n = Math.max(1, center - PAINT_RADIUS); n <= center + PAINT_RADIUS; n += 1) paintPage(n);
    if (matches[current]) paintPage(matches[current].page);
  }

  function schedulePaint() {
    if (!paintRaf) paintRaf = requestAnimationFrame(paintNearby);
  }

  function reveal() {
    const m = matches[current];
    if (!m) return;
    const shell = shellFor(m.page);
    const boxes = boxesFor(m);
    if (!shell || !boxes.length) {
      deps.scrollToPage(m.page);
      schedulePaint();
      return;
    }
    const sr = shell.getBoundingClientRect();
    const vr = deps.viewer.getBoundingClientRect();
    const left = sr.left + Math.min(...boxes.map((b) => b.x)) * sr.width;
    const top = sr.top + Math.min(...boxes.map((b) => b.y)) * sr.height;
    const right = sr.left + Math.max(...boxes.map((b) => b.x + b.w)) * sr.width;
    const bottom = sr.top + Math.max(...boxes.map((b) => b.y + b.h)) * sr.height;
    const margin = 48;
    let dy = 0;
    let dx = 0;
    if (top < vr.top + margin || bottom > vr.bottom - margin) dy = top - (vr.top + vr.height * 0.35);
    if (left < vr.left + margin || right > vr.right - margin) dx = (left + right) / 2 - (vr.left + vr.width / 2);
    if (dx || dy) deps.viewer.scrollBy({ left: dx, top: dy, behavior: "auto" });
    paintPage(m.page);
    schedulePaint();
  }

  deps.viewer.addEventListener("scroll", () => {
    if (matches.length) schedulePaint();
  }, { passive: true });
  new MutationObserver(() => {
    if (matches.length) schedulePaint();
  }).observe(deps.pagesEl, { childList: true });

  return {
    run,
    step,
    clear,
    get active() {
      return matches.length > 0;
    },
  };
}
