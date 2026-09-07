/**
 * Outline / TOC helpers — Chrome model: embedded PDF bookmarks only (no synthetic TOC).
 * Destination resolution + collapsible DOM build.
 */

/** Depths at/above this are collapsed by default (0 and 1 stay expanded). */
export const DEFAULT_OUTLINE_COLLAPSE_BELOW = 2;

/**
 * Whether a node's children should start expanded.
 * @param {number} depth 0-based depth of the parent node
 * @param {number} [collapseBelow=2]
 */
export function shouldExpandOutlineDepth(depth, collapseBelow = DEFAULT_OUTLINE_COLLAPSE_BELOW) {
  const d = Number(depth);
  const below = Number(collapseBelow);
  if (!Number.isFinite(d) || d < 0) return false;
  const limit = Number.isFinite(below) && below >= 0 ? below : DEFAULT_OUTLINE_COLLAPSE_BELOW;
  return d < limit;
}

/**
 * Resolve a PDF.js outline dest (named string, explicit array, or page index) to a 1-based page.
 * Swallows resolution errors — callers get null instead of throws.
 * @param {import('pdfjs-dist').PDFDocumentProxy} pdfDoc
 * @param {string|any[]|null|undefined} dest
 * @returns {Promise<number|null>}
 */
export async function resolveOutlineDestPage(pdfDoc, dest) {
  if (!pdfDoc || dest == null || dest === "") return null;
  try {
    let destination = dest;
    if (typeof dest === "string") {
      destination = await pdfDoc.getDestination(dest);
    } else if (Array.isArray(dest) && dest.length === 1 && typeof dest[0] === "string") {
      // Rare: single-element named wrapper
      destination = await pdfDoc.getDestination(dest[0]);
    }
    if (!Array.isArray(destination) || destination.length === 0) return null;

    const pageRef = destination[0];
    if (pageRef == null) return null;

    // Explicit 0-based page index (some writers emit this).
    if (typeof pageRef === "number") {
      const page = Math.floor(pageRef) + 1;
      const max = Number(pdfDoc.numPages) || 0;
      if (page < 1 || (max > 0 && page > max)) return null;
      return page;
    }

    const index = await pdfDoc.getPageIndex(pageRef);
    if (!Number.isFinite(index) || index < 0) return null;
    const page = index + 1;
    const max = Number(pdfDoc.numPages) || 0;
    if (max > 0 && page > max) return null;
    return page;
  } catch {
    return null;
  }
}

/**
 * Flatten nested outline items for non-DOM consumers (Wave A nav / agents).
 * @param {any[]} items
 * @param {number} [depth=0]
 * @returns {{ title: string, dest: any, depth: number, hasChildren: boolean }[]}
 */
export function flattenOutlineItems(items, depth = 0) {
  const out = [];
  for (const item of items || []) {
    const kids = item?.items;
    const hasChildren = Array.isArray(kids) && kids.length > 0;
    out.push({
      title: item?.title || "Untitled",
      dest: item?.dest,
      depth,
      hasChildren,
    });
    if (hasChildren) {
      out.push(...flattenOutlineItems(kids, depth + 1));
    }
  }
  return out;
}

/**
 * @param {HTMLElement} parentEl
 * @param {any} item
 * @param {number} depth
 * @param {{
 *   pdfDoc: import('pdfjs-dist').PDFDocumentProxy,
 *   onNavigate?: (page: number) => void,
 *   onNavigateError?: (message: string) => void,
 *   collapseBelow: number,
 *   countRef: { n: number },
 * }} ctx
 */
function appendOutlineNode(parentEl, item, depth, ctx) {
  const kids = Array.isArray(item?.items) ? item.items : [];
  const hasKids = kids.length > 0;
  const expanded = hasKids && shouldExpandOutlineDepth(depth, ctx.collapseBelow);

  const row = document.createElement("div");
  row.className = "outlineRow";
  row.dataset.depth = String(depth);
  row.style.paddingLeft = `${depth * 12}px`;

  const twist = document.createElement("button");
  twist.type = "button";
  twist.className = "outlineTwist";
  twist.tabIndex = -1;
  if (hasKids) {
    twist.setAttribute("aria-expanded", expanded ? "true" : "false");
    twist.textContent = expanded ? "▾" : "▸";
  } else {
    twist.classList.add("is-leaf");
    twist.disabled = true;
    twist.setAttribute("aria-hidden", "true");
    twist.textContent = "";
  }

  const label = document.createElement("button");
  label.type = "button";
  label.className = "outlineItem";
  label.textContent = item?.title || "Untitled";

  label.onclick = async () => {
    // Remote / URI actions have no page dest — ignore quietly.
    if (item?.url && item.dest == null) {
      ctx.onNavigateError?.("Outline item has no page destination.");
      return;
    }
    try {
      const page = await resolveOutlineDestPage(ctx.pdfDoc, item?.dest);
      if (page != null) ctx.onNavigate?.(page);
      else ctx.onNavigateError?.("Could not navigate to outline item.");
    } catch {
      ctx.onNavigateError?.("Could not navigate to outline item.");
    }
  };

  row.append(twist, label);
  parentEl.append(row);
  ctx.countRef.n += 1;

  if (!hasKids) return;

  const kidsEl = document.createElement("div");
  kidsEl.className = "outlineChildren";
  parentEl.append(kidsEl);

  let kidsMounted = false;
  const mountKids = () => {
    if (kidsMounted) return;
    kidsMounted = true;
    for (const child of kids) {
      appendOutlineNode(kidsEl, child, depth + 1, ctx);
    }
  };

  if (expanded) {
    kidsEl.hidden = false;
    mountKids();
  } else {
    kidsEl.hidden = true;
    // Lazy: do not mount thousands of collapsed leaves until the user expands.
  }

  twist.onclick = (event) => {
    event.preventDefault();
    event.stopPropagation();
    const open = kidsEl.hidden;
    if (open) mountKids();
    kidsEl.hidden = !open;
    twist.setAttribute("aria-expanded", open ? "true" : "false");
    twist.textContent = open ? "▾" : "▸";
  };
}

/**
 * Fetch outline and build sidebar DOM. Embedded bookmarks only — never synthesizes a TOC.
 * @param {{
 *   pdfDoc: import('pdfjs-dist').PDFDocumentProxy,
 *   containerEl: HTMLElement,
 *   onNavigate?: (page: number) => void,
 *   onNavigateError?: (message: string) => void,
 *   emptyHtml?: string,
 *   collapseBelow?: number,
 * }} opts
 */
export async function buildOutline(opts) {
  const {
    pdfDoc,
    containerEl,
    onNavigate,
    onNavigateError,
    emptyHtml = '<div class="mini">No document outline/table of contents found.</div>',
    collapseBelow = DEFAULT_OUTLINE_COLLAPSE_BELOW,
  } = opts || {};

  if (!containerEl) return { empty: true, count: 0 };
  containerEl.innerHTML = "";

  if (!pdfDoc) {
    containerEl.innerHTML = emptyHtml;
    return { empty: true, count: 0 };
  }

  let outline = null;
  try {
    outline = await pdfDoc.getOutline();
  } catch {
    containerEl.innerHTML = emptyHtml;
    return { empty: true, count: 0 };
  }

  if (!outline?.length) {
    containerEl.innerHTML = emptyHtml;
    return { empty: true, count: 0 };
  }

  const countRef = { n: 0 };
  const ctx = {
    pdfDoc,
    onNavigate,
    onNavigateError,
    collapseBelow,
    countRef,
  };
  for (const item of outline) {
    appendOutlineNode(containerEl, item, 0, ctx);
  }
  return { empty: false, count: countRef.n };
}
