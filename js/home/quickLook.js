/**
 * Quick Look: Space on a highlighted file opens a large read-only preview over
 * Home. PDFs page with ←/→ or the wheel, notes render as Markdown, ↑/↓ step
 * through the files in the current view, Esc or Space closes.
 */

import { el, iconSpan } from "./homeView.js";
import { isMdName, displayName, splitFrontmatter, parseMarkdownMeta, parseWikilink, parentRel } from "./homeModel.js";

const WHEEL_PAGE_DELTA = 90;
const MAX_DPR = 2;

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

let markdownKit = null;

/** marked + DOMPurify, loaded on first note preview. Wikilinks become data-wikilink anchors. */
async function loadMarkdownKit() {
  if (markdownKit) return markdownKit;
  const [{ Marked }, purifyModule] = await Promise.all([import("../../libs/marked.esm.js"), import("../../libs/purify.es.js")]);
  const purify = purifyModule.default;
  purify.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "IMG" && !/^(https?:|data:image\/)/i.test(node.getAttribute("src") || "")) node.removeAttribute("src");
  });
  const marked = new Marked({ gfm: true, breaks: false });
  marked.use({
    extensions: [
      {
        name: "wikilink",
        level: "inline",
        start(src) {
          const i = src.indexOf("[[");
          if (i < 0) return undefined;
          return i > 0 && src[i - 1] === "!" ? i - 1 : i;
        },
        tokenizer(src) {
          const m = /^!?\[\[([^\]\n]+)\]\]/.exec(src);
          if (!m) return undefined;
          return { type: "wikilink", raw: m[0], ...parseWikilink(m[1]) };
        },
        renderer(token) {
          const label = token.alias || (token.target && token.heading ? `${token.target} › ${token.heading}` : token.target || token.heading);
          return `<a href="#" class="qlWikilink" data-wikilink="${escapeHtml(token.target)}">${escapeHtml(label)}</a>`;
        },
      },
    ],
    renderer: {
      image({ href, title, text }) {
        if (/^(https?:|data:image\/)/i.test(href || "")) {
          return `<img src="${escapeHtml(href)}" alt="${escapeHtml(text)}"${title ? ` title="${escapeHtml(title)}"` : ""}>`;
        }
        return `<span class="qlImgMissing">${escapeHtml(text || "image")}</span>`;
      },
    },
  });
  markdownKit = {
    render(md) {
      return purify.sanitize(marked.parse(md), { FORBID_TAGS: ["style", "form"], FORBID_ATTR: ["style"] });
    },
  };
  return markdownKit;
}

function prefersReducedMotion() {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * @param {{
 *   readPdf: (root: object, file: object) => Promise<ArrayBuffer>,
 *   readText: (root: object, file: object) => Promise<{ text: string, truncated: boolean }>,
 *   resolveLink: (root: object, target: string, fromRel: string) => object|null,
 *   openFile: (root: object, file: object) => void,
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
    session?.doc?.destroy?.().catch?.(() => {});
    if (session) session.doc = null;
  }

  function setHeader(file, title) {
    const root = session.root;
    titleEl.textContent = title || displayName(file.name);
    const dir = parentRel(file.rel);
    subEl.textContent = dir ? `${root.name} / ${dir.split("/").join(" / ")}` : root.name;
    const note = isMdName(file.name);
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

  async function showPdf(file) {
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
    session.page = 1;
    await renderPage();
  }

  async function showNote(file) {
    const my = token;
    const [kit, read] = await Promise.all([loadMarkdownKit(), opts.readText(session.root, file)]);
    if (my !== token) return;
    const meta = parseMarkdownMeta(read.text, file.name);
    const { body: md } = splitFrontmatter(read.text);
    const article = el("article", { class: "homeQLNote" });
    if (meta.tags.length) article.append(el("div", { class: "homeNoteTags" }, meta.tags.map((t) => el("span", { class: "homeNoteTag", text: `#${t}` }))));
    const content = el("div", { class: "homeQLNoteBody" });
    content.innerHTML = kit.render(md);
    article.append(content);
    if (read.truncated) article.append(el("p", { class: "homeQLNotice", text: "This note is long — the preview shows the first 2 MB. Open it to read the rest." }));
    setHeader(file, meta.title);
    body.replaceChildren(article);
    body.scrollTop = 0;
  }

  async function show(file) {
    token += 1;
    destroyDoc();
    session.file = file;
    setHeader(file);
    loading();
    try {
      if (isMdName(file.name)) await showNote(file);
      else await showPdf(file);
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
    session = { root, list, index, file: list[index], doc: null, page: 1, pages: 0 };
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
    if (!session || isMdName(session.file.name)) return;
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
      const note = isMdName(session.file.name);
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

  body.addEventListener("click", (event) => {
    const link = event.target.closest?.("a");
    if (!link || !session) return;
    event.preventDefault();
    const { root, file } = session;
    if (link.classList.contains("qlWikilink")) {
      const target = link.dataset.wikilink || "";
      if (!target) return;
      const hit = opts.resolveLink(root, target, file.rel);
      if (hit) show(hit);
      else opts.status(`No note called “${target}” in ${root.name}.`);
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
