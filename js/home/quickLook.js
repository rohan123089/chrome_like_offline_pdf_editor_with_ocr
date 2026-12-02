/**
 * Quick Look: Space on a highlighted file opens a large read-only preview over
 * Home. PDFs page with ←/→ or the wheel, notes render as Markdown, ↑/↓ step
 * through the files in the current view, Esc or Space closes.
 */

import { el, iconSpan } from "./homeView.js";
import { isMdName, isNoteName, isPdfName, isTextName, displayName, splitFrontmatter, parseMarkdownMeta, parentRel } from "./homeModel.js";
import { enhanceObsidian, followFootnote, renderObsidianHtml, scrollToSubpath } from "../core/obsidianMarkdown.js";
import { tidyMarkdown } from "../core/mdTidy.js";

const WHEEL_PAGE_DELTA = 90;
const MAX_DPR = 2;
const EMBED_THUMB_WIDTH = 520;

function prefersReducedMotion() {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * @param {{
 *   readPdf: (root: object, file: object) => Promise<ArrayBuffer>,
 *   readText: (root: object, file: object) => Promise<{ text: string, truncated: boolean }>,
 *   resolveLink: (root: object, target: string, fromRel: string) => object|null,
 *   resolveOutside?: (root: object, target: string, fromRel: string) => Promise<object|boolean>,  // file to show, true if handled
 *   readImage?: (root: object, noteRel: string, src: string) => Promise<Blob|null>,
 *   openFile: (root: object, file: object) => void,
 *   openPdfAt?: (root: object, file: object, page: number) => void,
 *   addToBoard: (root: object, file: object) => void,
 *   openLabel: (root: object, file: object) => string,
 *   openExternal: (url: string) => void,
 *   onStep: (root: object, file: object) => void,
 *   onClose: (root: object, file: object) => void,
 *   status: (message: string) => void,
 * }} opts
 */
export function createQuickLook(opts) {
  let session = null;
  let token = 0;
  let renderTask = null;
  let wheelAcc = 0;
  let wheelAt = 0;
  let swallowSpaceUp = false;
  let resizeTimer = 0;

  const titleEl = el("div", { class: "homeQLTitle" });
  const subEl = el("div", { class: "homeQLSub" });
  const pageEl = el("span", { class: "homeQLPage", "aria-live": "polite" });
  const boardBtn = el("button", { type: "button", class: "btn-secondary homeQLBoard", title: "Add to board (Ctrl+Enter)" }, iconSpan("boardAdd"), el("span", { text: "Add to board" }));
  const openBtn = el("button", { type: "button", class: "primary homeQLOpen", text: "Open" });
  const closeBtn = el("button", { type: "button", class: "icon-btn homeQLClose", title: "Close (Esc)", "aria-label": "Close preview" }, iconSpan("close"));
  const body = el("div", { class: "homeQLBody" });
  const panel = el(
    "div",
    { class: "homeQLPanel", role: "dialog", "aria-modal": "true", "aria-label": "Quick Look", tabindex: "-1" },
    el("header", { class: "homeQLHead" }, el("div", { class: "homeQLTitles" }, titleEl, subEl), pageEl, boardBtn, openBtn, closeBtn),
    body,
    el("footer", { class: "homeQLHint", text: "←/→ page · ↑/↓ next file · Enter open · Space or Esc close" }),
  );
  const overlay = el("div", { class: "homeQL hidden" }, panel);
  document.body.append(overlay);

  function isOpen() {
    return Boolean(session);
  }

  function destroyDoc() {
    try {
      renderTask?.cancel?.();
    } catch {
      /* ignore */
    }
    renderTask = null;
    try {
      session?.docxPreviewDestroy?.();
    } catch {
      /* ignore */
    }
    if (session) session.docxPreviewDestroy = null;
    session?.doc?.destroy?.().catch?.(() => {});
    if (session) session.doc = null;
    for (const url of session?.urls || []) URL.revokeObjectURL(url);
    if (session) session.urls = [];
  }

  async function pdfThumb(root, file, pageNo) {
    const pdfjs = globalThis.pdfjsLib;
    if (!pdfjs) return null;
    const doc = await pdfjs.getDocument({ data: await opts.readPdf(root, file), isEvalSupported: false }).promise;
    try {
      const page = await doc.getPage(Math.max(1, Math.min(doc.numPages, pageNo)));
      const base = page.getViewport({ scale: 1 });
      const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
      const viewport = page.getViewport({ scale: (EMBED_THUMB_WIDTH / base.width) * dpr });
      const canvas = el("canvas", { class: "obsPdfThumb" });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      return canvas;
    } finally {
      doc.destroy().catch?.(() => {});
    }
  }

  function setHeader(file, title) {
    const root = session.root;
    titleEl.textContent = title || displayName(file.name);
    const dir = parentRel(file.rel);
    subEl.textContent = dir ? `${root.name} / ${dir.split("/").join(" / ")}` : root.name;
    const note = isNoteName(file.name);
    boardBtn.classList.toggle("hidden", note);
    openBtn.textContent = opts.openLabel(root, file);
    pageEl.textContent = note ? "Note" : "";
  }

  function loading() {
    body.replaceChildren(el("div", { class: "homeQLLoading", text: "Loading…" }));
  }

  function failed(error) {
    body.replaceChildren(el("div", { class: "homeQLLoading", text: `Couldn't preview this file. ${error?.message || ""}`.trim() }));
  }

  async function renderPage() {
    if (!session?.doc) return;
    const my = token;
    const pageNo = session.page;
    const page = await session.doc.getPage(pageNo);
    if (my !== token || pageNo !== session?.page) return;
    const box = body.getBoundingClientRect();
    const base = page.getViewport({ scale: 1 });
    const fit = Math.max(0.1, Math.min((box.width - 32) / base.width, (box.height - 32) / base.height));
    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    const viewport = page.getViewport({ scale: fit * dpr });
    const canvas = el("canvas", { class: "homeQLCanvas" });
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
    canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    try {
      renderTask?.cancel?.();
    } catch {
      /* ignore */
    }
    const task = page.render({ canvasContext: ctx, viewport });
    renderTask = task;
    try {
      await task.promise;
    } catch (error) {
      if (error?.name === "RenderingCancelledException") return;
      throw error;
    }
    if (my !== token || pageNo !== session?.page) return;
    body.replaceChildren(el("div", { class: "homeQLStage" }, canvas));
    pageEl.textContent = `Page ${pageNo} of ${session.pages}`;
  }

  async function showPdf(file, startPage = 1) {
    const my = token;
    const bytes = await opts.readPdf(session.root, file);
    if (my !== token) return;
    const pdfjs = globalThis.pdfjsLib;
    if (!pdfjs) throw new Error("pdf.js not loaded");
    const doc = await pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise;
    if (my !== token || !session) {
      doc.destroy().catch?.(() => {});
      return;
    }
    session.doc = doc;
    session.pages = doc.numPages;
    session.page = Math.max(1, Math.min(doc.numPages, startPage));
    await renderPage();
  }

  async function showNote(file, subpath) {
    const my = token;
    const root = session.root;
    const read = await opts.readText(root, file);
    if (my !== token) return;
    if (isTextName(file.name)) {
      const article = el("article", { class: "homeQLNote" }, el("pre", { class: "notePlain", text: read.text }));
      if (read.truncated) article.append(el("p", { class: "homeQLNotice", text: "This file is long — the preview shows the first 2 MB. Open it to read the rest." }));
      setHeader(file);
      body.replaceChildren(article);
      body.scrollTop = 0;
      return;
    }
    const meta = parseMarkdownMeta(read.text, file.name);
    const { body: md } = splitFrontmatter(read.text);
    const { html } = await renderObsidianHtml(tidyMarkdown(md).text, { breaks: true });
    if (my !== token) return;
    const article = el("article", { class: "homeQLNote" });
    if (meta.tags.length) article.append(el("div", { class: "homeNoteTags" }, meta.tags.map((t) => el("span", { class: "homeNoteTag", text: `#${t}` }))));
    const content = el("div", { class: "homeQLNoteBody obsMd" });
    content.dataset.noteKey = file.rel || file.name || "";
    content.innerHTML = html;
    article.append(content);
    if (read.truncated) article.append(el("p", { class: "homeQLNotice", text: "This note is long — the preview shows the first 2 MB. Open it to read the rest." }));
    setHeader(file, meta.title);
    body.replaceChildren(article);
    body.scrollTop = 0;
    const urls = session.urls;
    await enhanceObsidian(content, {
      loadImage: async (src) => {
        const blob = await opts.readImage?.(root, file.rel, src);
        if (!blob || my !== token) return null;
        const url = URL.createObjectURL(blob);
        urls.push(url);
        return url;
      },
      loadNote: async (target) => {
        const hit = target ? opts.resolveLink(root, target, file.rel) : file;
        return hit && isMdName(hit.name) ? opts.readText(root, hit) : null;
      },
      renderPdfPage: async (target, page) => {
        const hit = opts.resolveLink(root, target, file.rel);
        return hit && isPdfName(hit.name) ? pdfThumb(root, hit, page) : null;
      },
    });
    if (my === token && subpath) scrollToSubpath(content, subpath);
  }

  /** A Word file: high-fidelity docx-preview when available, plus Save as note via mammoth. */
  async function showDocx(file) {
    const my = token;
    const root = session.root;
    const bytes = await opts.readPdf(root, file);
    if (my !== token) return;
    const { docxToMarkdown } = await import("../core/docxImport.js");
    const { markdown } = await docxToMarkdown(bytes);
    if (my !== token) return;
    const save = opts.saveDocxAsNote
      ? el("button", {
          type: "button",
          class: "homeQLSaveNote",
          text: "Save as note (.md)",
          title: "Save this document's text as a Markdown note next to it",
          onclick: () => void opts.saveDocxAsNote(root, file, markdown),
        })
      : null;
    const bar = save ? el("div", { class: "homeQLDocxBar" }, save) : null;
    try {
      const previewHost = el("div", { class: "homeQLDocxPreview" });
      const article = el("article", { class: "homeQLNote homeQLDocx" }, bar, previewHost);
      setHeader(file);
      pageEl.textContent = "Word document";
      body.replaceChildren(article);
      body.scrollTop = 0;
      const { mountDocxPreview } = await import("../viewers/docxPreview.js");
      if (my !== token) return;
      const mounted = await mountDocxPreview(previewHost, { name: file.name, bytes });
      session.docxPreviewDestroy = () => mounted.destroy?.();
      return;
    } catch {
      /* fall through to mammoth HTML */
    }
    const { html } = await renderObsidianHtml(markdown || "_(This document has no text.)_", { breaks: false });
    if (my !== token) return;
    const content = el("div", { class: "homeQLNoteBody obsMd" });
    content.innerHTML = html;
    const article = el("article", { class: "homeQLNote" }, bar, content);
    setHeader(file);
    pageEl.textContent = "Word document";
    body.replaceChildren(article);
    body.scrollTop = 0;
  }

  async function show(file, subpath = "") {
    token += 1;
    destroyDoc();
    session.file = file;
    setHeader(file);
    loading();
    try {
      if (/\.docx$/i.test(file.name)) await showDocx(file);
      else if (isNoteName(file.name)) await showNote(file, subpath);
      else await showPdf(file, Number(/page=(\d+)/.exec(subpath)?.[1]) || 1);
    } catch (error) {
      if (session?.file === file) failed(error);
    }
  }

  function goPage(delta) {
    if (!session?.doc) return;
    const next = Math.max(1, Math.min(session.pages, session.page + delta));
    if (next === session.page) return;
    session.page = next;
    pageEl.textContent = `Page ${next} of ${session.pages}`;
    renderPage().catch(() => {});
  }

  function step(delta) {
    const next = session.index + delta;
    if (next < 0 || next >= session.list.length) return;
    session.index = next;
    const file = session.list[next];
    opts.onStep(session.root, file);
    show(file);
  }

  function zoomIn(originRect) {
    if (prefersReducedMotion() || !panel.animate) return;
    overlay.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
    const end = panel.getBoundingClientRect();
    if (!originRect || !originRect.width || !end.width) {
      panel.animate([{ opacity: 0, transform: "scale(0.97)" }, { opacity: 1, transform: "none" }], { duration: 160, easing: "ease-out" });
      return;
    }
    const dx = originRect.left + originRect.width / 2 - (end.left + end.width / 2);
    const dy = originRect.top + originRect.height / 2 - (end.top + end.height / 2);
    const sx = originRect.width / end.width;
    const sy = originRect.height / end.height;
    panel.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0.35 },
        { transform: "none", opacity: 1 },
      ],
      { duration: 210, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
    );
  }

  /**
   * @param {{ root: object, list: object[], index: number, originRect?: DOMRect }} args
   */
  function open({ root, list, index, originRect }) {
    if (session) destroyDoc();
    session = { root, list, index, file: list[index], doc: null, page: 1, pages: 0, urls: [] };
    overlay.getAnimations?.().forEach((a) => a.cancel());
    overlay.classList.remove("hidden");
    document.body.classList.add("homeQLOpen");
    panel.focus({ preventScroll: true });
    zoomIn(originRect);
    show(list[index]);
  }

  function close() {
    if (!session) return;
    const { root, file } = session;
    token += 1;
    destroyDoc();
    session = null;
    document.body.classList.remove("homeQLOpen");
    const animate = !prefersReducedMotion() && Boolean(overlay.animate);
    if (animate) overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: "ease-in", fill: "forwards" });
    setTimeout(() => {
      if (session) return;
      overlay.classList.add("hidden");
      overlay.getAnimations?.().forEach((a) => a.cancel());
    }, animate ? 120 : 0);
    body.replaceChildren();
    opts.onClose(root, file);
  }

  function openCurrent() {
    if (!session) return;
    const { root, file } = session;
    close();
    opts.openFile(root, file);
  }

  function boardCurrent() {
    if (!session || isNoteName(session.file.name)) return;
    const { root, file } = session;
    close();
    opts.addToBoard(root, file);
  }

  function scrollNote(dir) {
    body.scrollBy({ top: dir * body.clientHeight * 0.85, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }

  document.addEventListener(
    "keydown",
    (event) => {
      if (!session) return;
      const k = event.key;
      const note = isNoteName(session.file.name);
      let handled = true;
      if (k === "Escape") close();
      else if (k === " " || event.code === "Space") {
        swallowSpaceUp = true;
        close();
      } else if (k === "ArrowDown") step(1);
      else if (k === "ArrowUp") step(-1);
      else if (k === "ArrowRight" || k === "PageDown") note ? scrollNote(1) : goPage(1);
      else if (k === "ArrowLeft" || k === "PageUp") note ? scrollNote(-1) : goPage(-1);
      else if (k === "Home" && !note) goPage(-Infinity);
      else if (k === "End" && !note) goPage(Infinity);
      else if (k === "Enter") (event.ctrlKey || event.metaKey ? boardCurrent : openCurrent)();
      else if (k === "Tab") panel.focus({ preventScroll: true });
      else handled = false;
      if (handled) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    true,
  );

  document.addEventListener(
    "keyup",
    (event) => {
      if ((event.key === " " || event.code === "Space") && (swallowSpaceUp || session)) {
        swallowSpaceUp = false;
        event.preventDefault();
        event.stopPropagation();
      }
    },
    true,
  );

  body.addEventListener(
    "wheel",
    (event) => {
      if (!session?.doc) return;
      event.preventDefault();
      const now = performance.now();
      if (now - wheelAt > 250) wheelAcc = 0;
      wheelAt = now;
      wheelAcc += event.deltaMode === 1 ? event.deltaY * 30 : event.deltaY;
      if (Math.abs(wheelAcc) >= WHEEL_PAGE_DELTA) {
        goPage(wheelAcc > 0 ? 1 : -1);
        wheelAcc = 0;
      }
    },
    { passive: false },
  );

  function followLink(target, subpath) {
    const { root, file } = session;
    const note = body.querySelector(".homeQLNoteBody");
    if (!target) {
      if (note && !scrollToSubpath(note, subpath)) opts.status(`No “${subpath.replace(/^\^/, "")}” in this note.`);
      return;
    }
    const hit = opts.resolveLink(root, target, file.rel);
    if (hit) {
      const page = Number(/page=(\d+)/.exec(subpath)?.[1]) || 0;
      if (isPdfName(hit.name) && page && opts.openPdfAt) {
        close();
        opts.openPdfAt(root, hit, page);
        return;
      }
      if (hit.rel === file.rel && note && subpath) scrollToSubpath(note, subpath);
      else show(hit, subpath);
      return;
    }
    Promise.resolve(opts.resolveOutside?.(root, target, file.rel))
      .then((done) => {
        if (done && typeof done === "object" && session?.file === file) show(done, subpath);
        else if (!done) opts.status(`No note called “${target}” in ${root.name}.`);
      })
      .catch(() => opts.status(`No note called “${target}” in ${root.name}.`));
  }

  body.addEventListener("click", (event) => {
    const link = event.target.closest?.("a");
    if (!link || !session) return;
    event.preventDefault();
    const { root, file } = session;
    if (link.dataset.footnote) {
      followFootnote(body, link);
      return;
    }
    if (link.classList.contains("qlWikilink")) {
      const target = link.dataset.wikilink || "";
      const subpath = link.dataset.subpath || "";
      if (target || subpath) followLink(target, subpath);
      return;
    }
    const href = link.getAttribute("href") || "";
    if (/^(https?:|mailto:)/i.test(href)) {
      opts.openExternal(href);
      return;
    }
    if (!href || href.startsWith("#")) return;
    let target = href;
    try {
      target = decodeURIComponent(href);
    } catch {
      /* keep raw */
    }
    const hit = opts.resolveLink(root, target.replace(/^\.\//, ""), file.rel);
    if (hit) show(hit);
    else opts.status(`Couldn't find “${target}” in ${root.name}.`);
  });

  overlay.addEventListener("pointerdown", (event) => {
    if (event.target === overlay) close();
  });
  closeBtn.addEventListener("click", () => close());
  openBtn.addEventListener("click", () => openCurrent());
  boardBtn.addEventListener("click", () => boardCurrent());
  window.addEventListener("resize", () => {
    if (!session?.doc) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => renderPage().catch(() => {}), 120);
  });

  return { open, close, isOpen };
}
