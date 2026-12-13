/**
 * Print layout panel: the open note as paper pages, beside the editor, updating as you write.
 * Layout, paper, margins, font, size, spacing and page numbers can be changed here and saved
 * into the note's properties. Export PDF uses Chromium's own PDF output (desktop); Print opens
 * the system print dialog.
 */

import { LAYOUTS, MARGINS, PAPERS, buildPrintHtml, previewCss, printOptionsFromMeta, printOptionsToMeta } from "./core/printLayout.js";
import { parseFrontmatter, splitFrontmatter } from "./home/homeModel.js";

const REFRESH_MS = 350;

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "text") node.textContent = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
}

function select(label, value, options, onChange) {
  const s = h("select", { "aria-label": label, onchange: () => onChange(s.value) }, ...options.map(([v, text]) => h("option", { value: v, text })));
  s.value = String(value);
  return h("label", { class: "ppField" }, h("span", { text: label }), s);
}

/**
 * Set some properties in a note's properties block (adding the block or keys as needed).
 * @returns {string} the new text
 */
export function setNoteProperties(text, props) {
  const src = String(text || "");
  const nl = src.includes("\r\n") ? "\r\n" : "\n";
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n?(---|\.\.\.)[ \t]*(\r?\n|$)/.exec(src);
  const lines = m ? (m[1] ? m[1].split(/\r?\n/) : []) : [];
  for (const [key, value] of Object.entries(props)) {
    const i = lines.findIndex((l) => new RegExp(`^${key.replace(/[-]/g, "\\-")}[ \\t]*:`, "i").test(l));
    const line = `${key}: ${value}`;
    if (i >= 0) lines[i] = line;
    else lines.push(line);
  }
  const head = `---${nl}${lines.join(nl)}${nl}---${nl}`;
  return head + (m ? src.slice(m[0].length) : src);
}

/**
 * @param {{
 *   viewer: HTMLElement,                         // the flex container the note lives in
 *   getNote: () => ({ text: string, title: string, path: string, editor: any } | null),
 *   renderHtml: (md: string) => Promise<string>,
 *   status: (msg: string) => void,
 *   handleError: (error: unknown, msg: string) => void,
 * }} deps
 */
export function createPrintPanel({ viewer, getNote, renderHtml, status, handleError }) {
  let panel = null;
  let frame = null;
  let opts = null;
  let notePath = "";
  let timer = 0;
  let lastHtml = "";
  let dirtyOpts = false;
  let poll = 0;
  let onEsc = null;
  let seenText = null;
  const api = globalThis.electronAPI;

  function metaOf(text) {
    try {
      return parseFrontmatter(splitFrontmatter(text).fm);
    } catch {
      return {};
    }
  }

  async function html({ preview = false } = {}) {
    const note = getNote();
    if (!note) return "";
    const page = await buildPrintHtml(note.text, opts, { renderHtml, title: note.title });
    return preview ? page.replace("</style>", `${previewCss(opts)}</style>`) : page;
  }

  async function refresh() {
    clearTimeout(timer);
    if (!panel) return;
    const note = getNote();
    if (!note) return close();
    if (note.path !== notePath) {
      notePath = note.path;
      opts = printOptionsFromMeta(metaOf(note.text));
      dirtyOpts = false;
      renderControls();
    }
    try {
      const page = await html({ preview: true });
      if (page === lastHtml) return;
      lastHtml = page;
      const y = frame.contentWindow?.scrollY || 0;
      frame.srcdoc = page;
      frame.onload = () => frame.contentWindow?.scrollTo(0, y);
    } catch (error) {
      handleError(error, "Couldn't lay out the page.");
    }
  }

  function scheduleRefresh() {
    clearTimeout(timer);
    if (panel) timer = setTimeout(refresh, REFRESH_MS);
  }

  function setOpt(key, value) {
    opts = { ...opts, [key]: value };
    // Picking a layout brings its own defaults for what you haven't changed.
    if (key === "layout") opts = { ...printOptionsFromMeta({ layout: value }), ...pickChanged() };
    dirtyOpts = true;
    renderControls();
    lastHtml = "";
    refresh();
  }

  /** Options the user changed in this panel since it opened (kept when the layout changes). */
  let changed = {};
  function pickChanged() {
    return changed;
  }

  function renderControls() {
    const bar = panel.querySelector(".ppControls");
    const set = (key) => (value) => {
      if (key !== "layout") changed[key] = value;
      setOpt(key, value);
    };
    const group = (title, ...kids) => h("section", { class: "ppGroup" }, h("div", { class: "ppGroupTitle", text: title }), ...kids);
    const layoutCards = h(
      "div",
      { class: "ppLayouts", role: "radiogroup", "aria-label": "Layout" },
      ...LAYOUTS.map((l) =>
        h("button", {
          type: "button",
          class: "ppLayout",
          role: "radio",
          "aria-checked": String(opts.layout === l.id),
          title: l.hint || "",
          onclick: () => set("layout")(l.id),
          text: l.label,
        }),
      ),
    );
    bar.replaceChildren(
      group("Layout", layoutCards),
      group(
        "Page",
        select("Paper", opts.paper, Object.entries(PAPERS).map(([k, p]) => [k, p.label]), set("paper")),
        select("Margins", opts.margins, Object.keys(MARGINS).map((k) => [k, k[0].toUpperCase() + k.slice(1)]), set("margins")),
        h(
          "label",
          { class: "ppField ppCheck" },
          h("input", { type: "checkbox", checked: opts.pageNumbers, onchange: (e) => set("pageNumbers")(e.target.checked) }),
          h("span", { text: "Page numbers" }),
        ),
      ),
      group(
        "Text",
        select("Font", opts.font, [["serif", "Serif"], ["sans", "Sans"]], set("font")),
        select("Size", opts.fontSize, [9, 10, 10.5, 11, 12, 13, 14].map((n) => [String(n), `${n} pt`]), (v) => set("fontSize")(Number(v))),
        select("Spacing", opts.spacing, [["single", "Single"], ["double", "Double"]], set("spacing")),
      ),
    );
    const hint = LAYOUTS.find((l) => l.id === opts.layout)?.hint || "";
    panel.querySelector(".ppHint").textContent =
      opts.layout === "resume"
        ? `${hint}. Write “**Role**, Place | 2023 – 2025” to put the dates on the right.`
        : `${hint}. A line with just \\pagebreak starts a new page.`;
    panel.querySelector(".ppSave").disabled = !dirtyOpts;
  }

  async function saveToNote() {
    const note = getNote();
    const editor = note?.editor;
    if (!editor?.view) {
      status("Switch the note to editing (Ctrl+E) to save the layout in it.");
      return;
    }
    const doc = editor.view.state.doc.toString();
    const next = setNoteProperties(doc, printOptionsToMeta(opts));
    editor.view.dispatch({ changes: { from: 0, to: doc.length, insert: next }, userEvent: "input.print-layout" });
    dirtyOpts = false;
    changed = {};
    renderControls();
    status("Saved the print layout in the note's properties.");
  }

  async function exportPdf() {
    const note = getNote();
    if (!note) return;
    if (!api?.notePrintPdf) {
      status("PDF export needs the desktop app. Use Print… and choose “Save as PDF”.");
      return;
    }
    try {
      status("Making the PDF…");
      const res = await api.notePrintPdf({ html: await html(), pageNumbers: opts.pageNumbers });
      if (!res?.ok) throw new Error(res?.error || "Couldn't make the PDF.");
      const base = (note.path ? note.path.replace(/\.md$/i, "") : note.title || "document").replace(/[\\/:*?"<>|]+$/g, "");
      const saved = await api.savePdfFile({ defaultPath: `${base}.pdf`, buffer: res.bytes });
      status(saved ? `Saved ${saved}` : "PDF not saved.");
    } catch (error) {
      handleError(error, "Couldn't export the PDF.");
    }
  }

  /** The note as a Word document (headings, lists, links, tables keep their structure). */
  async function exportWord() {
    const note = getNote();
    if (!note) return;
    if (!api?.saveExportFile) {
      status("Word export needs the desktop app.");
      return;
    }
    try {
      const { noteToDocx } = await import("./core/docxExport.js");
      const bytes = noteToDocx(note.text, { title: note.title });
      const base = note.path ? note.path.replace(/\.md$/i, "") : note.title || "document";
      const res = await api.saveExportFile({ defaultPath: `${base}.docx`, bytes, ext: "docx" });
      if (res?.ok === false) throw new Error(res.error);
      status(res?.path ? `Saved ${res.path}` : "Word file not saved.");
    } catch (error) {
      handleError(error, "Couldn't export the Word file.");
    }
  }

  async function print() {
    try {
      if (api?.notePrint) {
        const res = await api.notePrint({ html: await html() });
        if (res && res.ok === false && res.reason && res.reason !== "cancelled") status(`Didn't print: ${res.reason}`);
        return;
      }
      frame.contentWindow?.print();
    } catch (error) {
      handleError(error, "Couldn't print.");
    }
  }

  function open() {
    if (panel) return refresh();
    if (!getNote()) {
      status("Open a note first.");
      return;
    }
    frame = h("iframe", { class: "ppFrame", title: "Print preview", sandbox: "allow-same-origin allow-modals" });
    panel = h(
      "aside",
      { id: "notePrintPanel", class: "ppPanel", role: "dialog", "aria-label": "Print" },
      h(
        "div",
        { class: "ppHead" },
        h("b", { text: "Print" }),
        h("button", { type: "button", class: "ppBtn ppClose", "aria-label": "Close print", title: "Close (Esc)", onclick: close, text: "×" }),
      ),
      h(
        "div",
        { class: "ppBody" },
        h("div", { class: "ppSide" }, h("div", { class: "ppControls" }), h("p", { class: "ppHint" }), h("button", { type: "button", class: "ppBtn ppSave", title: "Remember this layout in the note's properties", onclick: saveToNote, text: "Remember these settings in the note" })),
        h("div", { class: "ppPreview" }, frame, h("p", { class: "ppNote", text: "Red dashed lines show roughly where pages end. The saved PDF is exact." })),
      ),
      h(
        "div",
        { class: "ppFoot" },
        h("button", { type: "button", class: "ppBtn", title: "Save as a Word document (.docx)", onclick: exportWord, text: "Save as Word…" }),
        h("button", { type: "button", class: "ppBtn", onclick: exportPdf, text: "Save as PDF…" }),
        h("button", { type: "button", class: "ppBtn primary", onclick: print, text: "Print" }),
      ),
    );
    onEsc = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener("keydown", onEsc, true);
    viewer.append(panel);
    document.body.classList.add("printPanelOpen");
    // Follow the note as it's written (and when another note opens).
    seenText = null;
    poll = setInterval(() => {
      const n = getNote();
      if (!n) return close();
      const key = `${n.path}|${n.text.length}|${n.text}`;
      if (key !== seenText) {
        seenText = key;
        scheduleRefresh();
      }
    }, 500);
    notePath = "";
    changed = {};
    lastHtml = "";
    refresh();
  }

  function close() {
    clearTimeout(timer);
    clearInterval(poll);
    if (onEsc) document.removeEventListener("keydown", onEsc, true);
    onEsc = null;
    panel?.remove();
    panel = null;
    frame = null;
    notePath = "";
    document.body.classList.remove("printPanelOpen");
  }

  return {
    open,
    close,
    toggle: () => (panel ? close() : open()),
    isOpen: () => Boolean(panel),
    /** The note's text changed or another note opened. */
    noteChanged: scheduleRefresh,
  };
}
