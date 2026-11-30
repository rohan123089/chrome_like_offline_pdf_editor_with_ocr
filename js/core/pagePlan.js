/**
 * Page plans: one description for every page-structure edit (move, delete, rotate, insert blank,
 * duplicate). A plan lists the new document's pages in order; each entry is
 *   { from: oldPageNumber, rotate?: deg }   an existing page (a second entry with the same
 *                                            `from` is a copy of that page)
 *   { blank: [width, height], rotate?: deg } a new empty page
 * The editor applies a plan to the screen at once and to the PDF bytes in a worker.
 */
import { removeUnreachableObjects } from "./annotPdf.js";

const norm = (deg) => ((Math.round(Number(deg) / 90) * 90) % 360 + 360) % 360;

export function identityPlan(numPages) {
  return Array.from({ length: numPages }, (_, i) => ({ from: i + 1 }));
}

/** `order[i]` = zero-based old index shown at position i (the sidebar's reorder output). */
export function planFromOrder(order) {
  return order.map((o) => ({ from: o + 1 }));
}

/** Move one page so it lands at `toPage` (1-based), shifting the rest. */
export function planMovePage(numPages, fromPage, toPage) {
  const plan = identityPlan(numPages);
  if (fromPage < 1 || fromPage > numPages) return plan;
  const to = Math.max(1, Math.min(numPages, toPage));
  const [moved] = plan.splice(fromPage - 1, 1);
  plan.splice(to - 1, 0, moved);
  return plan;
}

export function planDelete(numPages, pages) {
  const del = new Set(pages.map(Number));
  return identityPlan(numPages).filter((e) => !del.has(e.from));
}

export function planRotate(numPages, pages, delta) {
  const set = new Set(pages.map(Number));
  return identityPlan(numPages).map((e) => (set.has(e.from) ? { ...e, rotate: norm(delta) } : e));
}

/** Blank page after each listed page; `sizeOf(page)` → [w, h] in PDF points. */
export function planInsertBlankAfter(numPages, pages, sizeOf) {
  const set = new Set(pages.map(Number));
  const plan = [];
  for (let p = 1; p <= numPages; p += 1) {
    plan.push({ from: p });
    if (set.has(p)) plan.push({ blank: sizeOf(p) });
  }
  return plan;
}

/** Copy of each listed page, right after it (`atEnd`: all copies after the last page). */
export function planDuplicate(numPages, pages, { atEnd = false } = {}) {
  const list = [...new Set(pages.map(Number))].filter((p) => p >= 1 && p <= numPages).sort((a, b) => a - b);
  if (atEnd) return [...identityPlan(numPages), ...list.map((p) => ({ from: p }))];
  const set = new Set(list);
  const plan = [];
  for (let p = 1; p <= numPages; p += 1) {
    plan.push({ from: p });
    if (set.has(p)) plan.push({ from: p });
  }
  return plan;
}

/** `second` was made against the result of `first`; the combined plan applies to `first`'s input. */
export function composePlans(first, second) {
  return second.map((e) => {
    if (!e.from) return { ...e };
    const base = first[e.from - 1];
    if (!base) throw new Error(`page plan refers to missing page ${e.from}`);
    const rotate = norm((base.rotate || 0) + (e.rotate || 0));
    const out = base.blank ? { blank: base.blank } : { from: base.from };
    if (rotate) out.rotate = rotate;
    return out;
  });
}

export function isIdentityPlan(plan, numPages) {
  return plan.length === numPages && plan.every((e, i) => e.from === i + 1 && !norm(e.rotate || 0));
}

/** Old page → new page number of its first (non-copy) placement, or 0 when it was removed. */
export function oldToNewMap(plan) {
  const map = new Map();
  plan.forEach((e, i) => {
    if (e.from && !map.has(e.from)) map.set(e.from, i + 1);
  });
  return (page) => map.get(Number(page)) || 0;
}

/**
 * Apply a page plan to stable Sync Kit pageIds (first use of `from` keeps the id;
 * copies and blanks get new ids so annotations stay on the original page).
 * @param {string[]} pageIds
 * @param {{ from?: number, blank?: unknown }[]} plan
 * @param {() => string} [newId]
 */
export function applyPlanToPageIds(pageIds, plan, newId = () => `p${crypto.randomUUID()}`) {
  const ids = (pageIds || []).map(String);
  const usedFrom = new Set();
  return (plan || []).map((e, i) => {
    if (e?.blank) return newId();
    const from = Number(e?.from);
    if (!Number.isFinite(from) || from < 1) return newId();
    const src = ids[from - 1] || `p${from}`;
    if (usedFrom.has(from)) return newId();
    usedFrom.add(from);
    return src;
  });
}

/** New position → the old page it shows (copies included), or 0 for a blank page. */
export function sourceOf(plan, newPage) {
  return plan[newPage - 1]?.from || 0;
}

/** Entries that are copies (a later entry with an already used `from`). */
export function copyFlags(plan) {
  const seen = new Set();
  return plan.map((e) => {
    if (!e.from) return false;
    if (seen.has(e.from)) return true;
    seen.add(e.from);
    return false;
  });
}

const INHERITABLE = ["Resources", "MediaBox", "CropBox", "Rotate"];

/** Pin inherited page attributes on the page itself so moving it to another branch of the page tree keeps them. */
function pinInheritedAttributes(PDFLib, page) {
  const leaf = page.node;
  for (const key of INHERITABLE) {
    const name = PDFLib.PDFName.of(key);
    if (leaf.get(name) !== undefined) continue;
    const inherited = leaf.getInheritableAttribute?.(name);
    if (inherited !== undefined) leaf.set(name, inherited);
  }
}

/**
 * Apply a plan to a loaded pdf-lib document in place: the same page objects are re-linked, so the
 * outline, named destinations, links and form fields keep pointing at their pages.
 * @returns {{ removed: number }}
 */
export async function applyPagePlan(PDFLib, doc, plan) {
  const original = doc.getPages();
  if (!plan.length) throw new Error("Cannot delete every page. Keep at least one page in the document.");
  const copies = copyFlags(plan);
  const used = new Set();
  plan.forEach((e, i) => {
    if (e.from && !copies[i]) {
      if (e.from < 1 || e.from > original.length) throw new Error(`page plan refers to missing page ${e.from}`);
      used.add(e.from - 1);
    }
  });
  if (plan.length !== original.length || plan.some((e, i) => e.from !== i + 1)) {
    for (const page of original) pinInheritedAttributes(PDFLib, page);
  }

  const copyIdx = plan.filter((_, i) => copies[i]).map((e) => e.from - 1);
  const copied = copyIdx.length ? await doc.copyPages(doc, copyIdx) : [];

  let removed = 0;
  for (let i = original.length - 1; i >= 0; i -= 1) {
    if (!used.has(i)) {
      doc.removePage(i);
      removed += 1;
    }
  }

  // `current` mirrors the document's page order so each step is a cheap array lookup.
  const current = original.filter((_, i) => used.has(i));
  let copyK = 0;
  for (let i = 0; i < plan.length; i += 1) {
    const e = plan[i];
    let page;
    if (e.blank) {
      page = doc.insertPage(i, e.blank);
      current.splice(i, 0, page);
    } else if (copies[i]) {
      page = copied[copyK];
      copyK += 1;
      doc.insertPage(i, page);
      current.splice(i, 0, page);
    } else {
      page = original[e.from - 1];
      const j = current.indexOf(page, i);
      if (j !== i) {
        doc.removePage(j);
        current.splice(j, 1);
        doc.insertPage(i, page);
        current.splice(i, 0, page);
      }
    }
    if (norm(e.rotate || 0)) {
      const angle = page.getRotation().angle || 0;
      page.setRotation(PDFLib.degrees(norm(angle + e.rotate)));
    }
  }
  return { removed };
}

/** Bytes in → bytes out with the plan applied (`fast`: inside a worker, no yielding). */
export async function rewritePdfPages(PDFLib, bytes, plan, { fast = false } = {}) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const doc = await PDFLib.PDFDocument.load(u8, { ignoreEncryption: true, updateMetadata: false, ...(fast ? { parseSpeed: Infinity } : {}) });
  const { removed } = await applyPagePlan(PDFLib, doc, plan);
  if (removed) removeUnreachableObjects(PDFLib, doc);
  return doc.save({ useObjectStreams: false, addDefaultPage: false, ...(fast ? { objectsPerTick: Infinity } : {}) });
}
