/**
 * Note view for Markdown and plain-text files: the pop-out note window, a note opened in the main
 * window, and the side pane all render through this. Obsidian rendering, images and embeds from
 * the vault, a heading outline, link following, and a re-render when the file changes on disk.
 *
 * With `editable`, the view is also the editor: .txt opens straight into a text box, .md switches
 * between the rendered note and its source. Edits autosave (atomic write with an mtime check, so a
 * change made elsewhere is a conflict to resolve, never silently overwritten). Line endings are
 * kept as the file had them.
 */

import { enhanceObsidian, followFootnote, renderObsidianHtml, scrollToSubpath } from "./core/obsidianMarkdown.js";
import { describeTidy, tidyMarkdown } from "./core/mdTidy.js";
import { writeToFileHandle } from "./core/fileAccess.js";
import { parseMarkdownMeta, splitFrontmatter } from "./home/homeModel.js";
import { createDomFind, createTextareaFind } from "./find/noteFind.js";

const WATCH_MS = 2000;
const HISTORY_MAX = 50;
const AUTOSAVE_MS = 1000;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "text") node.textContent = v;
    else if (v != null) node.setAttribute(k, v);
  }
  node.append(...children.filter(Boolean));
  return node;
}

export function baseName(p) {
  return String(p || "").replace(/^.*[\\/]/, "");
}

export function isPlainTextName(name) {
  return /\.txt$/i.test(String(name || ""));
}

/**
 * The save-state pill and Edit/Preview + Tidy buttons in a note's header, from an `onState` state.
 * @param {{ pill: HTMLElement, editBtn?: HTMLElement | null, tidyBtn?: HTMLElement | null, aiBtn?: HTMLElement | null }} els
 */
export function showSaveState({ pill, editBtn = null, tidyBtn = null, aiBtn = null }, s) {
  let text = "";
  let state = "";
  if (s.lock) [text, state] = ["Read-only", "lock"];
  else if (s.conflict) [text, state] = ["Changed on disk", "error"];
  else if (s.error) [text, state] = ["Couldn't save", "error"];
  else if (s.saving) [text, state] = ["Saving…", "saving"];
  else if (s.dirty) [text, state] = [s.inPlace ? "Unsaved" : "Not saved · Ctrl+S downloads", "dirty"];
  else if (s.savedAt) [text, state] = ["Saved", "saved"];
  pill.textContent = text;
  pill.dataset.state = state;
  pill.title = s.error || s.lock || "";
  const mdWritable = s.editable && s.kind === "md" && s.canWrite;
  if (tidyBtn) tidyBtn.hidden = !mdWritable;
  if (aiBtn) {
    aiBtn.hidden = !mdWritable;
    aiBtn.textContent = s.ai ? `Stop AI${s.ai.total > 1 ? ` (${s.ai.step}/${s.ai.total})` : ""}` : "AI paragraphs";
    aiBtn.title = s.ai ? s.ai.message || "Stop regrouping" : "Let a local AI model decide where paragraphs start and end. Every word stays as written.";
  }
  if (!editBtn) return;
  editBtn.hidden = !mdWritable;
  editBtn.textContent = s.mode === "edit" ? "Preview" : "Edit";
}

/** Headings worth listing (h1–h4) from a rendered note. */
export function outlineEntries(container) {
  return [...container.querySelectorAll("h1, h2, h3, h4")]
    .map((h) => ({ level: Number(h.tagName[1]), text: h.textContent.trim(), node: h }))
    .filter((h) => h.text);
}

function scrollRatio(node) {
  const room = node.scrollHeight - node.clientHeight;
  return room > 0 ? node.scrollTop / room : 0;
}

function applyScrollRatio(node, ratio) {
  node.scrollTop = Math.round(ratio * Math.max(0, node.scrollHeight - node.clientHeight));
}

/**
 * @param {{
 *   host: HTMLElement,
 *   api?: object,                                   // window.electronAPI
 *   outline?: boolean,
 *   editable?: boolean,
 *   onTitle?: (title: string, path: string) => void,
 *   onState?: (state: object) => void,              // save / mode state for the surrounding chrome
 *   onContentChange?: () => void,                   // what's on screen changed (re-run Find)
 *   onOpenPdf?: (pdfPath: string, page: number) => void,
 *   onOpenInNewWindow?: (notePath: string, subpath: string) => void,
 *   openExternal?: (url: string) => void,
 *   status?: (message: string) => void,
 * }} opts
 */
export function createNoteView(opts) {
  const api = opts.api || (typeof window !== "undefined" ? window.electronAPI : null) || {};
  const status = opts.status || (() => {});
  const editable = Boolean(opts.editable);
  const outlineEl = el("nav", { class: "noteOutline", "aria-label": "Outline" });
  const tagsEl = el("div", { class: "homeNoteTags noteTags" });
  const body = el("div", { class: "homeQLNoteBody obsMd noteBody" });
  const notice = el("p", { class: "noteNotice", hidden: "" });
  const article = el("article", { class: "noteArticle" }, tagsEl, body, notice);
  const scroller = el("div", { class: "noteScroll", tabindex: "-1" }, article);
  const conflictMsg = el("span");
  const keepMineBtn = el("button", { type: "button", class: "primary", text: "Keep my version" });
  const useDiskBtn = el("button", { type: "button", text: "Use the version on disk" });
  const conflictEl = el("div", { class: "noteConflict", role: "alert", hidden: "" }, conflictMsg, keepMineBtn, useDiskBtn);
  const backdrop = el("div", { class: "noteEditorBackdrop", "aria-hidden": "true", hidden: "" });
  const textarea = el("textarea", { class: "noteEditorText", spellcheck: "false", "aria-label": "Note text" });
  const editorEl = el("div", { class: "noteEditor" }, conflictEl, el("div", { class: "noteEditorField" }, backdrop, textarea));
  const root = el("div", { class: "noteView" }, opts.outline === false ? null : outlineEl, scroller, editable ? editorEl : null);
  opts.host.replaceChildren(root);

  const domFind = createDomFind({ getRoot: () => article, getScroller: () => scroller });
  const textFind = createTextareaFind({ textarea, backdrop });

  let current = { path: "", name: "", kind: "md", text: "", eol: "\n", mtime: 0, handle: null, lock: "", canWrite: false };
  let mode = "preview";
  let renderedText = null;
  let history = [];
  let urls = [];
  let token = 0;
  let watchTimer = 0;
  let checking = false;
  let dirty = false;
  let conflict = false;
  let saveError = "";
  let saving = null;
  let saveTimer = 0;
  let savedAt = 0;
  let aiJob = null;
  let aiProgress = null;

  function emitState() {
    opts.onState?.({
      kind: current.kind,
      mode,
      editable,
      canWrite: current.canWrite,
      inPlace: Boolean(current.path || current.handle),
      lock: current.lock,
      dirty,
      saving: Boolean(saving),
      conflict,
      error: saveError,
      savedAt,
      ai: aiJob ? aiProgress || { step: 0, total: 0, message: "" } : null,
    });
  }

  function revokeUrls() {
    for (const u of urls) URL.revokeObjectURL(u);
    urls = [];
  }

  function titleOf() {
    if (current.kind === "txt") return current.name;
    return parseMarkdownMeta(current.text, current.name).title || current.name.replace(/\.(md|markdown)$/i, "");
  }

  function buildOutline() {
    const items = current.kind === "md" ? outlineEntries(body) : [];
    outlineEl.replaceChildren(
      ...(items.length > 1
        ? items.map((h) =>
            el("button", { type: "button", class: `noteOutlineItem lvl${h.level}`, title: h.text, text: h.text }),
          )
        : []),
    );
    outlineEl.hidden = items.length <= 1;
    root.classList.toggle("noOutline", items.length <= 1);
    [...outlineEl.children].forEach((btn, i) => {
      btn.addEventListener("click", () => items[i].node.scrollIntoView({ block: "start", behavior: "smooth" }));
    });
  }

  async function render(text, { subpath = "", keepScroll = false } = {}) {
    const my = ++token;
    const top = scroller.scrollTop;
    renderedText = text;
    if (current.kind === "txt") {
      revokeUrls();
      body.replaceChildren(el("pre", { class: "notePlain", text }));
      tagsEl.hidden = true;
      buildOutline();
      opts.onTitle?.(titleOf(), current.path);
      scroller.scrollTop = keepScroll ? top : 0;
      opts.onContentChange?.();
      return;
    }
    const meta = parseMarkdownMeta(text, current.name);
    const { html } = await renderObsidianHtml(tidyMarkdown(splitFrontmatter(text).body).text, { breaks: true });
    if (my !== token) return;
    revokeUrls();
    body.innerHTML = html;
    tagsEl.replaceChildren(...meta.tags.map((t) => el("span", { class: "homeNoteTag", text: `#${t}` })));
    tagsEl.hidden = !meta.tags.length;
    const notePath = current.path;
    await enhanceObsidian(body, {
      loadImage: notePath && api.readNoteImage
        ? async (src) => {
            const read = await api.readNoteImage(notePath, src).catch(() => null);
            if (!read?.buffer || my !== token) return null;
            const url = URL.createObjectURL(new Blob([read.buffer], { type: read.mime || "image/png" }));
            urls.push(url);
            return url;
          }
        : null,
      loadNote: notePath && api.resolveNoteLink
        ? async (target) => {
            const hit = target ? await api.resolveNoteLink(notePath, target) : { path: notePath, kind: "md" };
            if (hit?.kind !== "md") return null;
            return api.readTextFile(hit.path);
          }
        : null,
    });
    if (my !== token) return;
    buildOutline();
    opts.onTitle?.(meta.title || current.name.replace(/\.(md|markdown)$/i, ""), notePath);
    if (keepScroll) scroller.scrollTop = top;
    else {
      scroller.scrollTop = 0;
      if (subpath) scrollToSubpath(body, subpath);
    }
    opts.onContentChange?.();
  }

  // ---------- loading ----------

  function adopt({ path = "", name = "", raw = "", mtime = 0, truncated = false, handle = null }) {
    const text = String(raw).replace(/\r\n?/g, "\n");
    let lock = "";
    if (truncated) lock = "This file is over 2 MB. Only the start is shown, and editing is off.";
    else if (text.includes("\uFFFD")) lock = "This file isn't UTF-8 text, so editing is off to keep it intact.";
    const kind = isPlainTextName(name) ? "txt" : "md";
    const writer = path ? Boolean(api.writeTextFile) : true;
    current = { path, name, kind, text, eol: /\r\n/.test(raw) ? "\r\n" : "\n", mtime, handle, lock, canWrite: editable && !lock && writer };
    dirty = false;
    conflict = false;
    saveError = "";
    savedAt = 0;
    conflictEl.hidden = true;
    notice.hidden = !lock;
    notice.textContent = lock;
    textarea.value = text;
    textarea.readOnly = !current.canWrite;
    textarea.scrollTop = 0;
    textFind.clear();
  }

  async function show({ subpath = "" } = {}) {
    const wantEdit = current.kind === "txt" && current.canWrite;
    mode = wantEdit ? "edit" : "preview";
    root.classList.toggle("editing", mode === "edit");
    if (mode === "edit") {
      renderedText = null;
      opts.onTitle?.(titleOf(), current.path);
      opts.onContentChange?.();
    } else {
      await render(current.text, { subpath });
    }
    emitState();
  }

  /** Unsaved edits are written (or, if that fails, given up only with a yes) before leaving them. */
  async function settle() {
    if (!dirty) return true;
    const res = await save();
    if (res.ok) return true;
    return window.confirm(`Your changes to “${current.name}” couldn't be saved (${res.message || "unknown error"}).\n\nOK = discard them · Cancel = stay`);
  }

  async function open(filePath, subpath = "", { push = true } = {}) {
    if (!filePath) return false;
    if (!api.readTextFile) throw new Error("Opening notes needs the desktop app.");
    if (!(await settle())) return false;
    const read = await api.readTextFile(filePath);
    const st = read.mtimeMs ? null : await api.noteStat?.(filePath).catch(() => null);
    if (push && current.path && current.path !== filePath) {
      history.push({ path: current.path, scroll: scroller.scrollTop });
      if (history.length > HISTORY_MAX) history.shift();
    }
    adopt({ path: filePath, name: baseName(filePath), raw: read.text, mtime: read.mtimeMs || st?.mtimeMs || 0, truncated: read.truncated });
    await show({ subpath });
    startWatch();
    return true;
  }

  /** A file with no path behind it (opened in the browser): links to other notes can't resolve. */
  async function openText(text, name = "Note.md", { handle = null } = {}) {
    if (!(await settle())) return false;
    adopt({ name, raw: String(text || ""), handle });
    history = [];
    stopWatch();
    await show();
    return true;
  }

  async function back() {
    const prev = history[history.length - 1];
    if (!prev) return false;
    if (!(await open(prev.path, "", { push: false }))) return false;
    history.pop();
    scroller.scrollTop = prev.scroll || 0;
    return true;
  }

  // ---------- editing ----------

  function setMode(next) {
    if (!editable || next === mode) return;
    if (next === "edit" && current.kind === "md" && !current.canWrite) {
      status(current.lock || "This note can't be edited here.");
      return;
    }
    if (next === "preview" && current.kind === "txt" && current.canWrite) return;
    const ratio = scrollRatio(mode === "edit" ? textarea : scroller);
    mode = next;
    root.classList.toggle("editing", mode === "edit");
    if (mode === "edit") {
      if (textarea.value !== current.text) textarea.value = current.text;
      applyScrollRatio(textarea, ratio);
      textarea.focus({ preventScroll: true });
      opts.onContentChange?.();
    } else if (renderedText !== current.text) {
      render(current.text, { keepScroll: true }).then(() => applyScrollRatio(scroller, ratio));
    } else {
      applyScrollRatio(scroller, ratio);
      scroller.focus({ preventScroll: true });
      opts.onContentChange?.();
    }
    emitState();
  }

  function toDisk(text) {
    return current.eol === "\r\n" ? text.replace(/\n/g, "\r\n") : text;
  }

  function download() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([toDisk(current.text)], { type: "text/plain;charset=utf-8" }));
    a.download = current.name || "Note.md";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function showConflict() {
    conflict = true;
    conflictMsg.textContent = `“${current.name}” changed on disk while you were editing it.`;
    conflictEl.hidden = false;
    if (mode !== "edit") setMode("edit");
    emitState();
  }

  /**
   * @param {{ force?: boolean, manual?: boolean }} [o] force: overwrite even if the file changed
   *   on disk. manual: Ctrl+S; with nowhere to write, it downloads a copy.
   * @returns {Promise<{ ok: boolean, message?: string, conflict?: boolean }>}
   */
  async function save({ force = false, manual = false } = {}) {
    clearTimeout(saveTimer);
    saveTimer = 0;
    while (saving) await saving;
    if (!dirty && !force) return { ok: true };
    if (!current.canWrite) return { ok: false, message: current.lock || "this file is read-only" };
    if (!current.path && !current.handle) {
      if (!manual) return { ok: false, message: "there's no file to write to; Ctrl+S downloads a copy" };
      download();
      dirty = false;
      savedAt = Date.now();
      emitState();
      return { ok: true };
    }
    if (conflict && !force) return { ok: false, conflict: true, message: "the file changed on disk" };
    const target = current;
    const text = current.text;
    const job = (async () => {
      try {
        if (target.path) {
          const res = await api.writeTextFile(target.path, toDisk(text), force ? null : target.mtime);
          if (res?.conflict) {
            if (target === current) showConflict();
            return { ok: false, conflict: true, message: "the file changed on disk" };
          }
          target.mtime = res?.mtimeMs || target.mtime;
        } else {
          await writeToFileHandle(target.handle, new Blob([toDisk(text)], { type: "text/plain;charset=utf-8" }));
        }
        if (target !== current) return { ok: true };
        saveError = "";
        conflict = false;
        conflictEl.hidden = true;
        savedAt = Date.now();
        if (current.text === text) dirty = false;
        else saveTimer = setTimeout(() => save(), AUTOSAVE_MS);
        return { ok: true };
      } catch (error) {
        const message = error?.message || String(error);
        if (target === current) saveError = message;
        return { ok: false, message };
      }
    })();
    saving = job;
    emitState();
    const res = await job;
    if (saving === job) saving = null;
    emitState();
    return res;
  }

  function onEdit() {
    current.text = textarea.value;
    dirty = true;
    saveError = "";
    clearTimeout(saveTimer);
    if (!conflict && (current.path || current.handle)) saveTimer = setTimeout(() => save(), AUTOSAVE_MS);
    emitState();
  }

  /** Writes the cleanup the preview shows into the file, through the editor so Ctrl+Z undoes it. */
  function tidy() {
    if (current.kind !== "md" || !current.canWrite) return;
    const { body } = splitFrontmatter(current.text);
    const result = tidyMarkdown(body);
    if (!result.changes.total) {
      status("This note is already tidy.");
      return;
    }
    const summary = describeTidy(result.changes);
    if (!window.confirm(`Tidy “${current.name}”?\n\n${summary}.\n\nThe preview already shows it this way; tidying writes it into the file so Obsidian shows it too. To undo: Edit, then Ctrl+Z.`)) return;
    replaceBody(body, result.text);
    status(`Tidied: ${summary}.`);
  }

  /** Swaps in a new note body through the editor (one Ctrl+Z step), keeping frontmatter and mode. */
  function replaceBody(oldBody, newBody) {
    const next = current.text.slice(0, current.text.length - oldBody.length) + newBody;
    const back = mode;
    setMode("edit");
    textarea.focus({ preventScroll: true });
    textarea.select();
    if (!document.execCommand("insertText", false, next) || textarea.value !== next) {
      textarea.value = next;
      onEdit();
    }
    textarea.setSelectionRange(0, 0);
    textarea.scrollTop = 0;
    setMode(back);
  }

  /** Local AI picks paragraph breaks; a second click stops it. */
  async function aiParagraphs() {
    if (aiJob) {
      aiJob.abort();
      return;
    }
    if (current.kind !== "md" || !current.canWrite) return;
    const { canRegroup, pickLocalEngine, regroupParagraphs } = await import("./core/aiParagraphs.js");
    const { getRuntimeConfig } = await import("./core/runtimeConfig.js");
    const target = current;
    const startText = current.text;
    const { body } = splitFrontmatter(startText);
    if (!canRegroup(body)) {
      status("There are no plain paragraphs here to regroup.");
      return;
    }
    const job = new AbortController();
    aiJob = job;
    aiProgress = { step: 0, total: 0, message: "Looking for a local AI model…" };
    emitState();
    try {
      const picked = await pickLocalEngine(getRuntimeConfig(), (p) => {
        aiProgress = { step: 0, total: 0, message: p.message };
        emitState();
      });
      if (!picked.engine) {
        status(picked.error);
        return;
      }
      if (job.signal.aborted) return;
      const ok = window.confirm(
        `Regroup the paragraphs in “${current.name}” with ${picked.label}?\n\nThe AI only chooses where paragraphs start and end; every word stays as written, and headings, lists and code don't move. It runs on this computer; nothing is sent online.\n\nTo undo afterwards: Edit, then Ctrl+Z.`,
      );
      if (!ok) return;
      const result = await regroupParagraphs(body, {
        engine: picked.engine,
        signal: job.signal,
        onProgress: (p) => {
          aiProgress = p;
          emitState();
        },
      });
      if (target !== current || current.text !== startText) {
        status("The note changed while the AI was working, so nothing was applied.");
        return;
      }
      if (!result.changed) {
        status("The AI kept the paragraphs as they were.");
        return;
      }
      replaceBody(body, result.text);
      const left = result.skipped ? ` ${result.skipped} section${result.skipped === 1 ? "" : "s"} kept as they were (the model's answer wasn't usable).` : "";
      status(`Paragraphs regrouped: ${result.before} → ${result.after}.${left} To undo: Edit, then Ctrl+Z.`);
    } catch (error) {
      if (job.signal.aborted || error?.name === "AbortError") status("Stopped. Nothing was changed.");
      else status(`AI paragraphs failed: ${error?.message || error}`);
    } finally {
      if (aiJob === job) {
        aiJob = null;
        aiProgress = null;
        emitState();
      }
    }
  }

  async function useDiskVersion() {
    if (!current.path) return;
    const read = await api.readTextFile(current.path).catch(() => null);
    if (!read) return;
    const keep = { mode, scroll: textarea.scrollTop };
    adopt({ path: current.path, name: current.name, raw: read.text, mtime: read.mtimeMs || 0, truncated: read.truncated });
    if (keep.mode === "edit" && current.canWrite) {
      mode = "edit";
      root.classList.add("editing");
      textarea.scrollTop = keep.scroll;
      opts.onContentChange?.();
    } else {
      await show();
    }
    emitState();
  }

  // ---------- watching the file ----------

  async function checkDisk() {
    if (checking || saving || conflict || !current.path || !api.noteStat || document.visibilityState === "hidden") return;
    checking = true;
    try {
      const st = await api.noteStat(current.path);
      if (!st || !st.mtimeMs || Math.abs(st.mtimeMs - current.mtime) <= 1 || saving) return;
      if (dirty) {
        showConflict();
        return;
      }
      const read = await api.readTextFile(current.path);
      current.mtime = read.mtimeMs || st.mtimeMs;
      const text = read.text.replace(/\r\n?/g, "\n");
      if (text === current.text) return;
      current.text = text;
      if (mode === "edit") {
        const { selectionStart, selectionEnd, scrollTop } = textarea;
        textarea.value = text;
        textarea.setSelectionRange(Math.min(selectionStart, text.length), Math.min(selectionEnd, text.length));
        textarea.scrollTop = scrollTop;
        renderedText = null;
        opts.onContentChange?.();
      } else {
        await render(text, { keepScroll: true });
      }
    } catch {
      /* the file may be mid-save; next tick tries again */
    } finally {
      checking = false;
    }
  }

  function startWatch() {
    stopWatch();
    if (current.path && api.noteStat) watchTimer = setInterval(checkDisk, WATCH_MS);
  }

  function stopWatch() {
    clearInterval(watchTimer);
    watchTimer = 0;
  }

  // ---------- links ----------

  async function follow(target, subpath, newWindow) {
    if (!target) {
      if (!scrollToSubpath(body, subpath)) status(`No “${subpath.replace(/^\^/, "")}” in this note.`);
      return;
    }
    if (!current.path || !api.resolveNoteLink) {
      status("Links to other notes work when the note is opened from a file.");
      return;
    }
    const hit = await api.resolveNoteLink(current.path, target).catch(() => null);
    if (!hit) {
      status(`No note called “${target}” in this vault.`);
      return;
    }
    if (hit.kind === "pdf") {
      const page = Number(/page=(\d+)/.exec(subpath || "")?.[1]) || 0;
      opts.onOpenPdf?.(hit.path, page);
      return;
    }
    if (hit.kind !== "md") {
      status(`“${baseName(hit.path)}” isn't a note or a PDF.`);
      return;
    }
    if (newWindow) {
      if (opts.onOpenInNewWindow) opts.onOpenInNewWindow(hit.path, subpath || "");
      else api.openNoteWindow?.(hit.path, subpath || "");
      return;
    }
    if (hit.path === current.path) scrollToSubpath(body, subpath);
    else await open(hit.path, subpath).catch((error) => status(error?.message || String(error)));
  }

  function onClick(event) {
    if (event.target.closest?.("[data-action='open-obsidian']")) {
      event.preventDefault();
      if (current.path) api.openInObsidian?.(current.path).catch(() => status("Couldn't open Obsidian."));
      return;
    }
    const link = event.target.closest?.("a");
    if (!link || !body.contains(link)) return;
    event.preventDefault();
    const newWindow = event.ctrlKey || event.metaKey || event.button === 1;
    if (link.dataset.footnote) {
      followFootnote(body, link);
      return;
    }
    if (link.classList.contains("qlWikilink")) {
      follow(link.dataset.wikilink || "", link.dataset.subpath || "", newWindow);
      return;
    }
    const href = link.getAttribute("href") || "";
    if (/^(https?:|mailto:)/i.test(href)) {
      opts.openExternal?.(href);
      return;
    }
    if (!href) return;
    if (href.startsWith("#")) {
      follow("", href.slice(1), false);
      return;
    }
    const [target, sub = ""] = href.split("#");
    follow(target, sub, newWindow);
  }

  body.addEventListener("click", onClick);
  body.addEventListener("auxclick", (event) => {
    if (event.button === 1) onClick(event);
  });
  root.addEventListener("keydown", (event) => {
    if (event.altKey && event.key === "ArrowLeft" && event.target !== textarea) {
      event.preventDefault();
      back();
    }
  });
  textarea.addEventListener("input", onEdit);
  textarea.addEventListener("keydown", (event) => {
    if (event.key === "Tab" && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && !textarea.readOnly) {
      event.preventDefault();
      document.execCommand("insertText", false, "\t");
    }
  });
  keepMineBtn.addEventListener("click", () => save({ force: true }));
  useDiskBtn.addEventListener("click", () => useDiskVersion());
  // Coming back to the window: pick up a save made in another window without waiting for the poll.
  const onWake = () => {
    if (watchTimer) checkDisk();
  };
  document.addEventListener("visibilitychange", onWake);
  window.addEventListener("focus", onWake);

  return {
    open,
    openText,
    back,
    save,
    setMode,
    tidy,
    aiParagraphs,
    toggleMode: () => setMode(mode === "edit" ? "preview" : "edit"),
    reload: () => (current.path ? open(current.path, "", { push: false }) : Promise.resolve(false)),
    focus: () => (mode === "edit" ? textarea : scroller).focus({ preventScroll: true }),
    /** The Find provider for what's on screen: the rendered note or the editor. */
    findProvider: () => (mode === "edit" ? textFind : domFind),
    /** Text selected in the note, to seed Find. */
    selectedText: () =>
      mode === "edit" && document.activeElement === textarea
        ? textarea.value.slice(textarea.selectionStart, textarea.selectionEnd)
        : String(window.getSelection?.() || ""),
    get path() {
      return current.path;
    },
    get kind() {
      return current.kind;
    },
    get mode() {
      return mode;
    },
    get title() {
      return titleOf();
    },
    get canGoBack() {
      return history.length > 0;
    },
    get dirty() {
      return dirty;
    },
    get editorFocused() {
      return document.activeElement === textarea;
    },
    destroy() {
      aiJob?.abort();
      token += 1;
      stopWatch();
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
      revokeUrls();
      clearTimeout(saveTimer);
      domFind.clear();
      textFind.clear();
      opts.host.replaceChildren();
    },
  };
}
