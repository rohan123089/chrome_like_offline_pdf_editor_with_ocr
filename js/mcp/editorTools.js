/**
 * What an AI connected through AI Access can do in the editor window: read what's open, read and
 * search PDFs, render pages and pictures, and annotate. Answers requests from main
 * (electron/mcpServer.cjs) through rendererInvoke.js.
 *
 * - Reading a PDF that isn't the open tab uses a private pdf.js copy, so the user's view never
 *   jumps. Annotating opens the PDF in the editor (marks live on the open document), as one normal
 *   undo step, and a toast offers a targeted Undo of just that AI change.
 * - Page coordinates are points from the page's top-left as shown (rotation applied) — the same
 *   space the editor stores annotations in.
 */

import { handleMcp, McpUserError } from "./rendererInvoke.js";
import { findQuoteRects, quoteContexts } from "../core/quoteRects.js";
import { clusterDrawings, drawingBoxesFromOperatorList, imageBoxesFromOperatorList, pagePictures, toPageBoxes } from "../core/pageImages.js";
import { buildSearchText, findMatches, foldQuery } from "../find/findText.js";
import { renderPageRegion, canvasToPngBlob } from "../snip.js";
import { effectiveRotation } from "../core/rotation.js";
import { shapeDrawingFromDrag, SHAPE_KINDS } from "../core/inkTools.js";
import { DEFAULT_MARKUP_COLOR, MARKUP_KINDS } from "../core/textMarkup.js";
import { textWithOcr } from "../core/sharedOcrCache.js";
import {
  formatOcrBlocks,
  plainFromOcrMarkup,
  colorizeOcrBlocks,
  blocksFromTextContent,
  normalizeColorHex,
} from "../core/ocrWords.js";
import { renderPageToCanvas } from "../ocr.js";

const SHADOW_MAX = 2;
const SHADOW_TTL_MS = 120000;
const TEXT_MAX_CHARS = 60000;
const PREVIEW_MAX_PX = 1200;
const SEARCH_MAX = 100;
const HEX = /^#[0-9a-f]{6}$/i;
const COLOR_NAMES = {
  yellow: "#fff200",
  green: "#7cfc8a",
  blue: "#7cc7ff",
  pink: "#ff8fd0",
  orange: "#ffb347",
  red: "#ff4d4d",
  purple: "#c58bff",
  black: "#111827",
};

function colorOr(value, fallback) {
  const v = String(value || "").trim().toLowerCase();
  if (HEX.test(v)) return v;
  return COLOR_NAMES[v] || fallback;
}

function round(n) {
  return Math.round(Number(n) * 10) / 10;
}

function intIn(n, lo, hi, name) {
  const v = Math.floor(Number(n));
  if (!Number.isFinite(v) || v < lo || v > hi) throw new McpUserError(`${name} must be between ${lo} and ${hi}.`);
  return v;
}

/** "1-3, 7" → [1,2,3,7] within 1..max. */
export function parsePageList(spec, max) {
  const out = new Set();
  for (const part of String(spec || "").split(",")) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(part);
    if (!m) continue;
    const a = Math.max(1, Number(m[1]));
    const b = Math.min(max, Number(m[2] || m[1]));
    for (let p = a; p <= b; p += 1) out.add(p);
  }
  return [...out].sort((x, y) => x - y);
}

async function canvasToBytes(canvas) {
  return new Uint8Array(await (await canvasToPngBlob(canvas)).arrayBuffer());
}

/** A smaller copy for the AI to look at (the saved file keeps full resolution). */
function previewCanvas(canvas, maxPx = PREVIEW_MAX_PX) {
  const s = Math.min(1, maxPx / Math.max(canvas.width, canvas.height));
  if (s >= 1) return canvas;
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(canvas.width * s));
  out.height = Math.max(1, Math.round(canvas.height * s));
  const ctx = out.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(canvas, 0, 0, out.width, out.height);
  return out;
}

function summarizeAnnotation(a) {
  const out = { id: a.id, type: a.type, page: a.page, x: round(a.x), y: round(a.y), w: round(a.w), h: round(a.h) };
  if (a.color) out.color = a.color;
  if (a.text) out.text = String(a.text).slice(0, 2000);
  if (a.shape) out.shape = a.shape;
  if (a.markup) out.markup = a.markup;
  if (a.label) out.label = a.label;
  if (a.author) out.author = a.author;
  if (a.meaning) out.meaning = a.meaning;
  if (a.contents && a.contents !== a.text) out.contents = String(a.contents).slice(0, 200);
  return out;
}

/**
 * @param {{
 *   state: any, docTabs: any, noteSurfaces: any,
 *   openPdfPathAt: (path: string, page?: number) => Promise<void>,
 *   samePath: (a: string, b: string) => boolean,
 *   addAnnotations: (list: any[]) => string[],
 *   executeCommand: (cmd: any) => void,
 *   noteAnnotationsChanged: () => void,
 *   showUndoToast: (message: string, onUndo?: () => void) => void,
 *   uid: () => string,
 *   getVisiblePage: () => number,
 *   scrollToPage: (page: number, smooth?: boolean) => void,
 *   flushDocumentSave: () => Promise<any>,
 *   overlayForPage: (page: number) => HTMLElement | null,
 *   pdfSelection: () => null | { text: string, pages: number[] },
 *   openPdfFile: (bytes: ArrayBuffer, opts: any) => Promise<{ annotations: any[] }>,
 *   pdfjsWorker: () => any,
 *   toolColor: (role: string) => string,
 *   isBoardMode: () => boolean,
 * }} ctx
 */
function atlasOmitPrivacy(path) {
  const parts = String(path || "")
    .split(/[/\\]/)
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  if (parts.includes("photos") || parts.includes("receipts")) return true;
  if (parts.includes("personal documents") || parts.includes("records")) return true;
  return false;
}

export function installEditorTools(ctx) {
  async function loadAtlasRaw(aroundPath) {
    const api = window.electronAPI || {};
    const probe =
      String(aroundPath || "").trim() ||
      ctx?.state?.pdfSourcePath ||
      ctx?.state?.notePath ||
      "";
    if (!api.atlasVaultNotes || !probe) return null;
    return api.atlasVaultNotes(probe);
  }

  handleMcp("vault.findEvidence", async ({ query, folder = "", limit = 8, mode = "evidence" }) => {
    const { vaultRetrieve, vaultIndexStats } = await import("../study/librarian/indexBridge.js");
    const stats = await vaultIndexStats();
    const result = await vaultRetrieve(String(query || ""), {
      mode: mode === "exact" ? "exact" : "evidence",
      limit: Math.min(20, Math.max(1, Number(limit) || 8)),
      folder: folder ? String(folder) : null,
      aiFacing: true,
    });
    if (result.mode === "evidence") {
      return { mode: "evidence", blocks: result.blocks || [], stats };
    }
    return {
      mode: "exact",
      hits: (result.hits || []).map((h) => ({
        id: h.id,
        path: h.path,
        page: h.page,
        heading: h.heading,
        text: h.text,
        score: h.score,
        snippet: h.snippet,
      })),
      stats,
    };
  });

  handleMcp("vault.atlasWhere", async ({ query, folder = "", limit = 12, around = "" }) => {
    const { buildAtlasNotes, atlasWhere, atlasExplain } = await import("../atlas/atlasGraph.js");
    const raw = await loadAtlasRaw(around);
    if (!raw?.notes?.length) {
      return { paths: [], explain: atlasExplain(), note: "No vault notes loaded. Open a Home folder or a vault note first." };
    }
    const notes = buildAtlasNotes(raw);
    const paths = atlasWhere(notes, String(query || ""), {
      limit: Math.min(30, Math.max(1, Number(limit) || 12)),
      folder: folder || null,
      omitPath: atlasOmitPrivacy,
    });
    return { paths, vaultRoot: raw.vaultRoot || "", truncated: Boolean(raw.truncated), explain: atlasExplain() };
  });

  handleMcp("vault.atlasRelated", async ({ path: notePath = "", limit = 20 }) => {
    const { buildAtlasNotes, atlasRelated, atlasExplain } = await import("../atlas/atlasGraph.js");
    const raw = await loadAtlasRaw(notePath);
    if (!raw?.notes?.length) {
      return { path: notePath, connected: [], alsoHere: [], sharedTags: [], explain: atlasExplain(), note: "No vault notes loaded." };
    }
    const notes = buildAtlasNotes(raw).filter((n) => !atlasOmitPrivacy(n.path));
    const rel = String(notePath || "");
    const vaultRel =
      raw.vaultRoot && rel.toLowerCase().startsWith(String(raw.vaultRoot).replace(/\\/g, "/").toLowerCase())
        ? rel.slice(String(raw.vaultRoot).length).replace(/^[/\\]/, "").replace(/\\/g, "/")
        : rel.replace(/\\/g, "/");
    return { ...atlasRelated(notes, vaultRel, { limit: Math.min(40, Math.max(1, Number(limit) || 20)) }), explain: atlasExplain() };
  });

  const api = window.electronAPI || {};
  const { state } = ctx;
  /** path key → { doc, bytes, name, path, at } */
  const shadows = new Map();

  function activePath() {
    return state.pdfDoc && !ctx.isBoardMode() ? state.pdfSourcePath || "" : "";
  }

  function isActive(path) {
    return Boolean(state.pdfDoc && !ctx.isBoardMode() && (!path || ctx.samePath(path, state.pdfSourcePath)));
  }

  async function dropShadow(key) {
    const s = shadows.get(key);
    shadows.delete(key);
    await s?.doc?.destroy?.().catch?.(() => {});
  }

  async function shadowDoc(path) {
    const key = String(path).replace(/\//g, "\\").toLowerCase();
    const hit = shadows.get(key);
    if (hit && Date.now() - hit.at < SHADOW_TTL_MS) {
      hit.at = Date.now();
      return hit;
    }
    if (hit) await dropShadow(key);
    if (!api.readPdfFile) throw new McpUserError("Reading PDFs needs the desktop app.");
    const read = await api.readPdfFile(path).catch((error) => {
      throw new McpUserError(`Couldn't read "${path}" (${error?.message || error}).`);
    });
    const bytes = new Uint8Array(read.buffer);
    let doc;
    try {
      doc = await globalThis.pdfjsLib.getDocument({ data: bytes.slice(), worker: ctx.pdfjsWorker?.(), isEvalSupported: false }).promise;
    } catch (error) {
      if (/password/i.test(error?.message || error?.name || "")) throw new McpUserError("That PDF is password protected. Open it in the editor first.");
      throw new McpUserError(`That file isn't a readable PDF (${error?.message || error}).`);
    }
    const entry = { doc, bytes, name: read.fileName || path.split(/[\\/]/).pop(), path: read.path || path, at: Date.now() };
    shadows.set(key, entry);
    while (shadows.size > SHADOW_MAX) await dropShadow(shadows.keys().next().value);
    return entry;
  }

  /** The document to read: the open tab, or a private copy of `path`. */
  async function readable(path) {
    if (isActive(path)) {
      return { doc: state.pdfDoc, active: true, path: activePath(), name: state.pdfName, rotation: state.rotation || 0 };
    }
    if (!path) throw new McpUserError("No PDF is open in the editor. Pass the PDF's path, or open one with pdf_open.");
    const s = await shadowDoc(path);
    return { doc: s.doc, active: false, path: s.path, name: s.name, rotation: 0, bytes: s.bytes };
  }

  /** Annotating happens on the open document: open `path` in the editor first if needed. */
  async function editable(path) {
    if (!isActive(path)) {
      if (!path) throw new McpUserError("No PDF is open in the editor. Pass the PDF's path.");
      await ctx.openPdfPathAt(path);
      if (!isActive(path)) throw new McpUserError(`Couldn't open "${path}" in the editor.`);
    }
    if (state.saveBlocked) throw new McpUserError(state.saveBlocked);
    return { doc: state.pdfDoc, path: activePath(), name: state.pdfName, rotation: state.rotation || 0 };
  }

  async function pageGeometry(doc, pageNumber, rotation) {
    const page = await doc.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1, rotation: effectiveRotation(page, rotation) });
    return { page, viewport, toView: (x, y) => viewport.convertToViewportPoint(x, y), width: viewport.width, height: viewport.height };
  }

  function checkPage(doc, page) {
    return intIn(page, 1, doc.numPages, "page");
  }

  async function layerText(target, n) {
    if (target.active) {
      const entry = state.pageTextCache?.find((t) => t.page === n);
      if (entry && !entry.textPending) return String(entry.text || "").trim();
    }
    const page = await target.doc.getPage(n);
    const content = await page.getTextContent();
    let text = "";
    for (const item of content.items) {
      if (typeof item.str !== "string") continue;
      text += item.str + (item.hasEOL ? "\n" : " ");
    }
    return text.replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim();
  }

  /** Shared-cache OCR for this file, plus any OCR the open tab has that isn't in the cache yet. */
  async function loadOcrPages(target) {
    if (target.ocrPages) return target.ocrPages;
    const pages = {};
    const blocks = {};
    const words = {};
    if (api.ocrCacheRead && target.path) {
      const res = await api.ocrCacheRead(target.path).catch(() => null);
      if (res?.hit && res.pages) Object.assign(pages, res.pages);
      if (res?.hit && res.blocks) Object.assign(blocks, res.blocks);
      if (res?.hit && res.words) Object.assign(words, res.words);
    }
    if (target.active) {
      for (const entry of state.pageTextCache || []) {
        const t = String(entry.ocrText || "").trim();
        if (t && !String(pages[entry.page] || "").trim()) pages[entry.page] = t;
        if (Array.isArray(entry.ocrBlocks) && entry.ocrBlocks.length) blocks[entry.page] = entry.ocrBlocks;
      }
      if (state.ocrWords && typeof state.ocrWords === "object") {
        for (const [key, list] of Object.entries(state.ocrWords)) {
          const n = Number(key);
          if (Number.isInteger(n) && Array.isArray(list) && list.length && !words[n]) words[n] = list;
        }
      }
    }
    target.ocrPages = pages;
    target.ocrBlocks = blocks;
    target.ocrWords = words;
    return pages;
  }

  async function layerBlocks(target, n) {
    const page = await target.doc.getPage(n);
    const content = await page.getTextContent();
    return blocksFromTextContent(content.items || [], content.styles || null);
  }

  /** Sample coloured ink onto OCR blocks once per page when the caller wants structure. */
  async function withBlockColors(target, n, blocks) {
    if (!Array.isArray(blocks) || !blocks.length) return blocks || [];
    if (blocks.every((b) => normalizeColorHex(b?.color))) return blocks;
    const words = target.ocrWords?.[n];
    if (!Array.isArray(words) || !words.length) return blocks;
    try {
      const pdfPage = await target.doc.getPage(n);
      const rotate = ((Number(pdfPage.rotate) || 0) % 360 + 360) % 360;
      const canvas = await renderPageToCanvas(target.doc, n, 1.5);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      return colorizeOcrBlocks(blocks, words, imageData, rotate);
    } catch {
      return blocks;
    }
  }

  function slimBlock(b) {
    if (!b) return null;
    const text = String(b.text || "").trim();
    if (!text) return null;
    const out = { type: b.type === "heading" ? "heading" : "para", text };
    if (b.bold === true) out.bold = true;
    if (b.underline === true) out.underline = true;
    const color = normalizeColorHex(b.color);
    if (color) out.color = color;
    return out;
  }

  async function enqueueOcr(target) {
    if (target.ocrEnqueued || !target.path || !api.ocrHubEnqueue) return false;
    target.ocrEnqueued = true;
    const res = await api.ocrHubEnqueue({ paths: [target.path], priority: 0 }).catch(() => null);
    target.ocrQueued = Boolean(res);
    return target.ocrQueued;
  }

  /**
   * Page text for MCP. `ocr` is `auto` (cache when the text layer is thin), `force`, or `off`.
   * `format` is `markdown` (default), `plain`, or `blocks` (structured bold/underline/color).
   * A thin page with no cache entry is sent to the hub once.
   */
  async function pageText(target, n, ocr = "auto", format = "markdown") {
    const want = format === "plain" || format === "blocks" ? format : "markdown";
    const layer = await layerText(target, n);
    if (ocr === "off") {
      if (want === "blocks") {
        const blocks = (await layerBlocks(target, n)).map(slimBlock).filter(Boolean);
        return { text: formatOcrBlocks(blocks) || layer, blocks, source: "text" };
      }
      return { text: layer, source: "text" };
    }
    const pages = await loadOcrPages(target);
    const got = textWithOcr(layer, pages[n], ocr);
    let blocks = null;
    if (got.source === "ocr") {
      blocks = Array.isArray(target.ocrBlocks?.[n]) ? target.ocrBlocks[n].map(slimBlock).filter(Boolean) : [];
      // Sample ink colours when structure is requested (keeps default markdown reads cheap).
      if (want === "blocks") blocks = (await withBlockColors(target, n, blocks)).map(slimBlock).filter(Boolean);
      const formatted = formatOcrBlocks(blocks);
      if (formatted) got.text = formatted;
    } else if (want === "blocks") {
      blocks = (await layerBlocks(target, n)).map(slimBlock).filter(Boolean);
      got.text = formatOcrBlocks(blocks) || got.text;
    }
    if (want === "plain") got.text = plainFromOcrMarkup(got.text);
    if (want === "blocks") got.blocks = blocks || [];
    if (got.source === "missing") await enqueueOcr(target);
    return got;
  }

  function undoAdds(ids, label) {
    const docKey = state.docId;
    return () => {
      if (state.docId !== docKey) {
        ctx.showUndoToast?.(`That ${label} is in another document now; open it and use Ctrl+Z.`);
        return;
      }
      const set = new Set(ids);
      const keep = state.annotations.filter((a) => !set.has(a.id));
      if (keep.length === state.annotations.length) return;
      ctx.executeCommand({ type: "replaceAll", annotations: keep });
      ctx.noteAnnotationsChanged();
    };
  }

  function announce(actor, message, onUndo) {
    ctx.showUndoToast(`${actor || "AI"} ${message}`, onUndo);
  }

  // ---------- reading ----------

  handleMcp("status", async () => {
    const tabs = (ctx.docTabs.list?.() || []).map((t) => ({ name: t.name, path: t.sourcePath || "", active: Boolean(t.active) }));
    const active = state.pdfDoc && !ctx.isBoardMode()
      ? {
          path: activePath(),
          name: state.pdfName,
          pageCount: state.pdfDoc.numPages,
          page: Number(ctx.getVisiblePage()) || 1,
          unsavedChanges: Boolean(state.dirty),
          canSave: !state.saveBlocked,
          annotationCount: state.annotations.length,
          pageSize: state.basePageSizes?.[0] ? { width: round(state.basePageSizes[0].width), height: round(state.basePageSizes[0].height) } : null,
        }
      : null;
    const sel = ctx.pdfSelection();
    return {
      activePdf: active,
      tabs,
      openNotes: [ctx.noteSurfaces.docPath, ctx.noteSurfaces.sidePath].filter(Boolean),
      selection: sel?.text ? { text: sel.text.slice(0, 4000), pages: sel.pages } : null,
    };
  });

  handleMcp("pdf.open", async ({ path, page = 0 }) => {
    if (!path) throw new McpUserError("Missing PDF path.");
    await ctx.openPdfPathAt(path, Number(page) || 0);
    if (!isActive(path)) throw new McpUserError(`Couldn't open "${path}".`);
    if (page) ctx.scrollToPage(checkPage(state.pdfDoc, page));
    return { path: activePath(), name: state.pdfName, pageCount: state.pdfDoc.numPages };
  });

  handleMcp("pdf.text", async ({ path = "", pages = "", maxChars = TEXT_MAX_CHARS, ocr = "auto", format = "markdown" }) => {
    const target = await readable(path);
    const n = target.doc.numPages;
    const list = pages ? parsePageList(pages, n) : Array.from({ length: n }, (_, i) => i + 1);
    if (!list.length) throw new McpUserError(`No such pages. This PDF has ${n} page${n === 1 ? "" : "s"}.`);
    const want = format === "plain" || format === "blocks" ? format : "markdown";
    const cap = Math.max(1000, Math.min(200000, Number(maxChars) || TEXT_MAX_CHARS));
    const out = [];
    let used = 0;
    let nextPage = 0;
    let fromCache = 0;
    let missing = 0;
    for (const p of list) {
      const got = await pageText(target, p, ocr, want);
      if (got.source === "ocr") fromCache += 1;
      if (got.source === "missing") missing += 1;
      const payloadText = got.text || "";
      const blockChars = want === "blocks" && Array.isArray(got.blocks)
        ? got.blocks.reduce((sum, b) => sum + String(b.text || "").length, 0)
        : 0;
      if (used + Math.max(payloadText.length, blockChars) > cap && out.length) {
        nextPage = p;
        break;
      }
      const g = await pageGeometry(target.doc, p, target.rotation);
      const empty = got.source === "missing"
        ? "(no text on this page — it looks scanned; OCR was sent to the background hub if Kula can see the file)"
        : "(no text on this page — it may be a scan; OCR it in the editor or look at it with pdf_render_page)";
      const row = {
        page: p,
        width: round(g.width),
        height: round(g.height),
        text: payloadText || empty,
        ocr: got.source === "ocr",
      };
      if (want === "blocks") row.blocks = Array.isArray(got.blocks) ? got.blocks : [];
      out.push(row);
      used += Math.max(payloadText.length, blockChars);
    }
    return {
      path: target.path,
      name: target.name,
      pageCount: n,
      format: want,
      pages: out,
      nextPage,
      ocr: { mode: ocr === "off" || ocr === "force" ? ocr : "auto", fromCache, missing, queued: Boolean(target.ocrQueued) },
    };
  });

  handleMcp("pdf.search", async ({ path = "", query, limit = 30, ocr = "auto" }) => {
    const q = foldQuery(query);
    if (!q) throw new McpUserError("Say what to search for.");
    const target = await readable(path);
    const max = Math.max(1, Math.min(SEARCH_MAX, Number(limit) || 30));
    const hits = [];
    for (let p = 1; p <= target.doc.numPages && hits.length < max; p += 1) {
      const got = await pageText(target, p, ocr);
      const search = buildSearchText([got.text]);
      for (const [s, e] of findMatches(search, q, max - hits.length)) {
        hits.push({
          page: p,
          snippet: search.text.slice(Math.max(0, s - 60), Math.min(search.text.length, e + 60)).trim(),
          ...(got.source === "ocr" ? { ocr: true } : {}),
        });
      }
    }
    return { path: target.path, name: target.name, query, matches: hits, more: hits.length >= max };
  });

  handleMcp("pdf.selection", async () => {
    const sel = ctx.pdfSelection();
    if (!sel?.text) return { text: "", pages: [], path: activePath(), note: "Nothing is selected in the PDF." };
    return { text: sel.text, pages: sel.pages, path: activePath(), name: state.pdfName };
  });

  handleMcp("pdf.render", async ({ path = "", page = 1, rect = null, scale = 1.5 }) => {
    const target = await readable(path);
    const n = checkPage(target.doc, page);
    const s = Math.max(0.5, Math.min(3, Number(scale) || 1.5));
    const canvas = await renderPageRegion({
      pdfDoc: target.doc,
      pageNumber: n,
      rotation: target.rotation,
      rect: rect && rect.w > 0 && rect.h > 0 ? rect : null,
      scale: s,
      overlay: target.active ? ctx.overlayForPage(n) : null,
      zoom: target.active ? state.zoom : 1,
    });
    const shown = previewCanvas(canvas, 1600);
    const g = await pageGeometry(target.doc, n, target.rotation);
    return {
      png: await canvasToBytes(shown),
      width: shown.width,
      height: shown.height,
      page: n,
      pageWidth: round(g.width),
      pageHeight: round(g.height),
      pixelsPerPoint: round((shown.width / (rect?.w > 0 ? rect.w : g.width)) * 100) / 100,
      path: target.path,
    };
  });

  handleMcp("pdf.annotations", async ({ path = "", page = 0 }) => {
    let list;
    if (isActive(path)) list = state.annotations;
    else {
      const target = await readable(path);
      try {
        const opened = await ctx.openPdfFile(target.bytes.slice().buffer, { viewRotation: 0 });
        list = opened.annotations || [];
      } catch (error) {
        throw new McpUserError(`Couldn't read this PDF's annotations (${error?.message || error}).`);
      }
    }
    const want = Number(page) || 0;
    const rows = list.filter((a) => !want || a.page === want).map(summarizeAnnotation);
    return { path: path || activePath(), count: rows.length, annotations: rows.slice(0, 500), truncated: rows.length > 500 };
  });

  /** Pictures and drawn diagrams on page `n`, numbered together top-to-bottom. */
  async function imagesOn(target, n) {
    const g = await pageGeometry(target.doc, n, target.rotation);
    const ops = await g.page.getOperatorList();
    const OPS = globalThis.pdfjsLib.OPS;
    const geo = { pageWidth: g.width, pageHeight: g.height };
    const images = toPageBoxes(imageBoxesFromOperatorList(ops, OPS), g.toView, geo);
    const scanned = images.some((b) => b.fullPage);
    const drawings = scanned ? [] : clusterDrawings(drawingBoxesFromOperatorList(ops, OPS), g.toView, { ...geo, images });
    return { boxes: pagePictures(images, drawings), width: g.width, height: g.height };
  }

  function pictureRow(b) {
    return {
      index: b.index,
      kind: b.kind,
      x: round(b.x),
      y: round(b.y),
      w: round(b.w),
      h: round(b.h),
      pixelWidth: b.pixelWidth || undefined,
      pixelHeight: b.pixelHeight || undefined,
      wholePage: b.fullPage || undefined,
      paths: b.parts || undefined,
    };
  }

  handleMcp("pdf.images", async ({ path = "", page = 0, pages = "" }) => {
    const target = await readable(path);
    if (page && !pages) {
      const n = checkPage(target.doc, page);
      const found = await imagesOn(target, n);
      return { path: target.path, page: n, pageWidth: round(found.width), pageHeight: round(found.height), images: found.boxes.map(pictureRow) };
    }
    const list = pages ? parsePageList(pages, target.doc.numPages) : Array.from({ length: target.doc.numPages }, (_, i) => i + 1);
    if (!list.length) throw new McpUserError(`No pages in "${pages}". This PDF has ${target.doc.numPages} pages.`);
    const out = [];
    let empty = 0;
    for (const n of list) {
      const found = await imagesOn(target, n);
      if (!found.boxes.length) {
        empty += 1;
        continue;
      }
      out.push({ page: n, pageWidth: round(found.width), pageHeight: round(found.height), images: found.boxes.map(pictureRow) });
    }
    return { path: target.path, pagesChecked: list.length, pagesWithoutPictures: empty, pictures: out.reduce((s, p) => s + p.images.length, 0), pages: out };
  });

  /** A picture (by number from pdf.images) or an area of a page, as a full-size PNG plus a preview. */
  handleMcp("pdf.crop", async ({ path = "", page = 1, image = 0, rect = null, padding = 2, maxScale = 3 }) => {
    const target = await readable(path);
    const n = checkPage(target.doc, page);
    let box = rect && rect.w > 0 && rect.h > 0 ? { x: Number(rect.x) || 0, y: Number(rect.y) || 0, w: Number(rect.w), h: Number(rect.h) } : null;
    let native = 0;
    if (!box && image) {
      const found = await imagesOn(target, n);
      const hit = found.boxes.find((b) => b.index === Number(image));
      if (!hit) {
        throw new McpUserError(
          found.boxes.length
            ? `Page ${n} has ${found.boxes.length} picture${found.boxes.length === 1 ? "" : "s"} (1–${found.boxes.length}); there's no picture ${image}.`
            : `Page ${n} has no separate pictures or drawn diagrams. Give a rect instead (see pdf_render_page).`,
        );
      }
      const pad = Math.max(0, Number(padding) || 0) + (hit.kind === "drawing" ? 6 : 0);
      box = { x: Math.max(0, hit.x - pad), y: Math.max(0, hit.y - pad), w: Math.min(found.width, hit.w + pad * 2), h: Math.min(found.height, hit.h + pad * 2) };
      native = hit.pixelWidth ? hit.pixelWidth / hit.w : 0;
    }
    if (!box) {
      const g = await pageGeometry(target.doc, n, target.rotation);
      box = { x: 0, y: 0, w: g.width, h: g.height };
    }
    // Close to the picture's own resolution, within 1.5×–maxScale.
    const s = Math.max(1.5, Math.min(Math.max(1.5, Number(maxScale) || 3), native || 3));
    const canvas = await renderPageRegion({
      pdfDoc: target.doc,
      pageNumber: n,
      rotation: target.rotation,
      rect: box,
      scale: s,
      overlay: target.active ? ctx.overlayForPage(n) : null,
      zoom: target.active ? state.zoom : 1,
    });
    const shown = previewCanvas(canvas, 1024);
    return {
      png: await canvasToBytes(canvas),
      preview: shown === canvas ? null : await canvasToBytes(shown),
      width: canvas.width,
      height: canvas.height,
      page: n,
      rect: { x: round(box.x), y: round(box.y), w: round(box.w), h: round(box.h) },
      path: target.path,
      name: target.name,
    };
  });

  // ---------- annotating ----------

  async function locateQuote(target, quote, page) {
    const pages = page ? [checkPage(target.doc, page)] : Array.from({ length: target.doc.numPages }, (_, i) => i + 1);
    const found = [];
    for (const p of pages) {
      const g = await pageGeometry(target.doc, p, target.rotation);
      const content = await g.page.getTextContent();
      const items = content.items.filter((it) => typeof it.str === "string");
      const matches = findQuoteRects(items, quote, g.toView);
      if (matches.length) found.push({ page: p, matches, contexts: quoteContexts(items, quote), width: g.width, height: g.height });
      if (!page && found.length > 1) break;
    }
    return found;
  }

  function ambiguity(found, quote) {
    const where = found
      .flatMap((f) => f.contexts.map((c, i) => `p. ${f.page} #${i + 1}: “…${c}…”`))
      .slice(0, 8)
      .join("\n");
    return new McpUserError(`“${quote}” appears more than once. Say which: pass page (and occurrence), or all: true.\n${where}`);
  }

  handleMcp("pdf.highlight", async ({ path = "", quote, page = 0, occurrence = 0, all = false, color = "", comment = "", meaning = "", style = "highlight", actor = "" }) => {
    if (!String(quote || "").trim()) throw new McpUserError("Give the exact text to highlight (quote).");
    const target = await editable(path);
    const found = await locateQuote(target, quote, page);
    if (!found.length) {
      throw new McpUserError(
        `Couldn't find “${String(quote).slice(0, 120)}”${page ? ` on page ${page}` : ""}. Copy the words exactly from pdf_read_text (a scanned page needs OCR first).`,
      );
    }
    let picks;
    if (all) picks = found.flatMap((f) => f.matches.map((m) => ({ page: f.page, m, f })));
    else if (occurrence) {
      const f = found[0];
      const m = f.matches[Number(occurrence) - 1];
      if (!m || found.length > 1) throw found.length > 1 ? ambiguity(found, quote) : new McpUserError(`Page ${f.page} has ${f.matches.length} match${f.matches.length === 1 ? "" : "es"}.`);
      picks = [{ page: f.page, m, f }];
    } else {
      if (found.length > 1 || found[0].matches.length > 1) throw ambiguity(found, quote);
      picks = [{ page: found[0].page, m: found[0].matches[0], f: found[0] }];
    }
    const kind = MARKUP_KINDS.includes(style) ? style : "highlight";
    const look =
      kind === "highlight"
        ? { color: colorOr(color, ctx.toolColor("highlight") || "#fff200"), opacity: 0.35 }
        : { markup: kind, color: colorOr(color, DEFAULT_MARKUP_COLOR), opacity: 1 };
    const tag = String(meaning || "").trim();
    const additions = [];
    for (const { page: p, m } of picks) {
      for (const b of m.boxes) {
        additions.push({
          id: ctx.uid(),
          type: "highlight",
          page: p,
          x: b.x,
          y: b.y,
          w: b.w,
          h: b.h,
          ...look,
          author: actor || undefined,
          ...(tag ? { meaning: tag, contents: tag } : {}),
        });
      }
    }
    if (comment && picks.length) {
      const { page: p, m, f } = picks[0];
      const top = m.boxes[0];
      const right = Math.max(...m.boxes.map((b) => b.x + b.w));
      const w = 180;
      const x = right + 8 + w <= f.width ? right + 8 : Math.max(0, Math.min(f.width - w, top.x));
      const y = right + 8 + w <= f.width ? top.y : top.y + top.h + 4;
      additions.push(noteRecord({ page: p, x, y, text: comment, actor, w }));
    }
    const ids = ctx.addAnnotations(additions);
    const pagesTouched = [...new Set(picks.map((pk) => pk.page))];
    announce(actor, `highlighted “${String(quote).slice(0, 40)}${String(quote).length > 40 ? "…" : ""}” on p. ${pagesTouched.join(", ")}`, undoAdds(ids, "highlight"));
    return { path: target.path, pages: pagesTouched, ids, highlighted: picks.map((pk) => pk.m.text) };
  });

  function noteRecord({ page, x, y, text, actor, w = 190, fontSize = 12 }) {
    const lines = String(text).split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 30)), 0);
    return {
      id: ctx.uid(),
      type: "note",
      page,
      x: Math.max(0, x),
      y: Math.max(0, y),
      w,
      h: Math.min(600, Math.max(48, lines * fontSize * 1.35 + 20)),
      text: String(text),
      color: "#111827",
      fontSize,
      author: actor || undefined,
    };
  }

  async function placeNear(target, { page, x, y, nearQuote }) {
    if (nearQuote) {
      const found = await locateQuote(target, nearQuote, page);
      if (!found.length) throw new McpUserError(`Couldn't find “${String(nearQuote).slice(0, 80)}” to put the note next to.`);
      const f = found[0];
      const b = f.matches[0].boxes[0];
      const w = 190;
      const right = Math.max(...f.matches[0].boxes.map((bx) => bx.x + bx.w));
      const fits = right + 8 + w <= f.width;
      return { page: f.page, x: fits ? right + 8 : Math.max(0, f.width - w - 4), y: fits ? b.y : b.y + b.h + 4 };
    }
    const n = checkPage(target.doc, page);
    const g = await pageGeometry(target.doc, n, target.rotation);
    const px = Number(x);
    const py = Number(y);
    if (!Number.isFinite(px) || !Number.isFinite(py)) throw new McpUserError("Give x and y (points from the page's top-left), or nearQuote.");
    if (px < 0 || py < 0 || px > g.width || py > g.height) {
      throw new McpUserError(`That spot is off the page. Page ${n} is ${round(g.width)} × ${round(g.height)} points.`);
    }
    return { page: n, x: px, y: py };
  }

  handleMcp("pdf.note", async ({ path = "", page = 0, x, y, nearQuote = "", text, actor = "" }) => {
    if (!String(text || "").trim()) throw new McpUserError("The note needs text.");
    const target = await editable(path);
    const at = await placeNear(target, { page, x, y, nearQuote });
    const ids = ctx.addAnnotations([noteRecord({ ...at, text, actor })]);
    announce(actor, `added a note on p. ${at.page}`, undoAdds(ids, "note"));
    return { path: target.path, id: ids[0], page: at.page, x: round(at.x), y: round(at.y) };
  });

  handleMcp("pdf.textBox", async ({ path = "", page = 1, x, y, text, fontSize = 14, color = "", width = 0, actor = "" }) => {
    if (!String(text || "").trim()) throw new McpUserError("The text box needs text.");
    const target = await editable(path);
    const at = await placeNear(target, { page, x, y });
    const size = Math.max(6, Math.min(72, Number(fontSize) || 14));
    const longest = Math.max(...String(text).split("\n").map((l) => l.length));
    const w = Number(width) > 10 ? Number(width) : Math.min(400, Math.max(60, longest * size * 0.55 + 12));
    const lines = String(text).split("\n").reduce((n, line) => n + Math.max(1, Math.ceil((line.length * size * 0.55) / Math.max(10, w - 12))), 0);
    const rec = {
      id: ctx.uid(),
      type: "text",
      page: at.page,
      x: at.x,
      y: at.y,
      w,
      h: lines * size * 1.3 + 12,
      text: String(text),
      color: colorOr(color, "#111827"),
      fontSize: size,
      author: actor || undefined,
    };
    const ids = ctx.addAnnotations([rec]);
    announce(actor, `added text on p. ${at.page}`, undoAdds(ids, "text box"));
    return { path: target.path, id: ids[0], page: at.page };
  });

  handleMcp("pdf.shape", async ({ path = "", page = 1, shape = "rect", x1, y1, x2, y2, color = "", stroke = 2, actor = "" }) => {
    if (!SHAPE_KINDS.includes(shape)) throw new McpUserError(`shape must be one of: ${SHAPE_KINDS.join(", ")}.`);
    const target = await editable(path);
    const a = await placeNear(target, { page, x: x1, y: y1 });
    const b = await placeNear(target, { page, x: x2, y: y2 });
    const rec = shapeDrawingFromDrag(
      shape,
      { id: ctx.uid(), page: a.page, color: colorOr(color, "#e11d48"), stroke: Math.max(0.5, Math.min(12, Number(stroke) || 2)), author: actor || undefined },
      { x: a.x, y: a.y },
      { x: b.x, y: b.y },
    );
    const ids = ctx.addAnnotations([rec]);
    announce(actor, `drew a ${shape} on p. ${a.page}`, undoAdds(ids, "shape"));
    return { path: target.path, id: ids[0], page: a.page };
  });

  function findAnn(id) {
    const ann = state.annotations.find((a) => a.id === id);
    if (!ann) throw new McpUserError(`No annotation "${id}" in the open PDF. List them with pdf_list_annotations.`);
    return ann;
  }

  handleMcp("pdf.update", async ({ path = "", id, text, color, x, y, w, h, actor = "" }) => {
    await editable(path);
    const before = structuredClone(findAnn(id));
    const patch = {};
    if (typeof text === "string") {
      if (!("text" in before) && before.type !== "text" && before.type !== "note") throw new McpUserError("That annotation has no text.");
      patch.text = text;
    }
    if (color) patch.color = colorOr(color, before.color);
    for (const [k, v] of Object.entries({ x, y, w, h })) if (Number.isFinite(Number(v)) && v !== undefined && v !== null) patch[k] = Number(v);
    if (before.type === "drawing" && ("x" in patch || "y" in patch || "w" in patch || "h" in patch)) {
      throw new McpUserError("Drawings and shapes can't be moved this way; remove it and draw a new one.");
    }
    if (!Object.keys(patch).length) throw new McpUserError("Nothing to change. Give text, color, or x/y/w/h.");
    ctx.executeCommand({ type: "updateById", id, patch });
    ctx.noteAnnotationsChanged();
    const docKey = state.docId;
    announce(actor, `edited a ${before.type} on p. ${before.page}`, () => {
      if (state.docId !== docKey || !state.annotations.some((a) => a.id === id)) return;
      ctx.executeCommand({ type: "updateById", id, patch: before });
      ctx.noteAnnotationsChanged();
    });
    return { id, updated: Object.keys(patch) };
  });

  handleMcp("pdf.remove", async ({ path = "", id, actor = "" }) => {
    await editable(path);
    const before = structuredClone(findAnn(id));
    ctx.executeCommand({ type: "removeById", id });
    ctx.noteAnnotationsChanged();
    const docKey = state.docId;
    announce(actor, `removed a ${before.type} on p. ${before.page}`, () => {
      if (state.docId !== docKey || state.annotations.some((a) => a.id === id)) return;
      ctx.addAnnotations([before]);
    });
    return { id, removed: true, note: "The user can undo this with Ctrl+Z or the Undo button." };
  });

  handleMcp("pdf.save", async ({ path = "" }) => {
    if (!isActive(path)) return { saved: true, note: "That PDF isn't open, so there's nothing unsaved in it." };
    if (state.saveBlocked) throw new McpUserError(state.saveBlocked);
    const res = await ctx.flushDocumentSave();
    if (res && res.ok === false && res.status !== "idle") throw new McpUserError(`Saving failed: ${res.message || res.status}.`);
    return { saved: true, path: activePath() };
  });

  return {
    /** Forget private copies (a file changed on disk, or tests). */
    forget: () => Promise.all([...shadows.keys()].map(dropShadow)),
  };
}
