/**
 * Printable documents from notes: page layout, per-kind styles (document, resume, bibliography),
 * and the full HTML that both the live preview and the PDF export use. Pure apart from the
 * injected Markdown renderer, so it can be tested in Node.
 *
 * Layout comes from the note's properties (all optional):
 *   layout: document | resume | bibliography | note   (default: from `type:`, else document)
 *   paper: letter | a4        margins: narrow | normal | wide
 *   font: serif | sans        font-size: 9–14 (pt)
 *   spacing: single | double  page-numbers: true | false
 */

export const LAYOUTS = Object.freeze([
  { id: "document", label: "Document", hint: "Letters, handouts, reports" },
  { id: "resume", label: "Resume", hint: "Name header, ruled sections, dates on the right" },
  { id: "bibliography", label: "Bibliography", hint: "Hanging indents, references style" },
  { id: "note", label: "Plain note", hint: "The note as it is, on paper" },
]);

export const PAPERS = Object.freeze({
  letter: { label: "Letter", css: "letter", widthIn: 8.5, heightIn: 11 },
  a4: { label: "A4", css: "A4", widthIn: 8.27, heightIn: 11.69 },
});

export const MARGINS = Object.freeze({ narrow: 0.5, normal: 0.85, wide: 1.1 });

const FONTS = Object.freeze({
  serif: `"Charter", "Iowan Old Style", "Georgia", "Cambria", "Times New Roman", serif`,
  sans: `"Inter", "Segoe UI", "Helvetica Neue", "Arial", sans-serif`,
});

/** Per-layout defaults; properties on the note override them. */
const DEFAULTS = Object.freeze({
  document: { paper: "letter", margins: "normal", font: "serif", fontSize: 11, spacing: "single", pageNumbers: true },
  resume: { paper: "letter", margins: "narrow", font: "sans", fontSize: 10.5, spacing: "single", pageNumbers: false },
  bibliography: { paper: "letter", margins: "normal", font: "serif", fontSize: 12, spacing: "double", pageNumbers: true },
  note: { paper: "letter", margins: "normal", font: "sans", fontSize: 11, spacing: "single", pageNumbers: true },
});

const TYPE_TO_LAYOUT = { resume: "resume", cv: "resume", bibliography: "bibliography", references: "bibliography", document: "document" };

function pick(value, allowed, fallback) {
  const v = String(value ?? "").trim().toLowerCase();
  return allowed.includes(v) ? v : fallback;
}

/**
 * Print options from a note's parsed properties (`meta`).
 * @returns {{ layout: string, paper: string, margins: string, font: string, fontSize: number, spacing: string, pageNumbers: boolean }}
 */
export function printOptionsFromMeta(meta = {}) {
  const type = String(meta.type || "").trim().toLowerCase();
  const layout = pick(meta.layout, LAYOUTS.map((l) => l.id), TYPE_TO_LAYOUT[type] || "document");
  const d = DEFAULTS[layout];
  const size = Number.parseFloat(meta["font-size"] ?? meta.fontSize);
  const pn = String(meta["page-numbers"] ?? "").trim().toLowerCase();
  return {
    layout,
    paper: pick(meta.paper, Object.keys(PAPERS), d.paper),
    margins: pick(meta.margins, Object.keys(MARGINS), d.margins),
    font: pick(meta.font, Object.keys(FONTS), d.font),
    fontSize: Number.isFinite(size) ? Math.min(14, Math.max(8, size)) : d.fontSize,
    spacing: pick(meta.spacing, ["single", "double"], d.spacing),
    pageNumbers: pn === "true" || pn === "yes" ? true : pn === "false" || pn === "no" ? false : d.pageNumbers,
  };
}

/** The properties to write back so a note remembers its layout (only what differs from the defaults). */
export function printOptionsToMeta(opts) {
  const d = DEFAULTS[opts.layout] || DEFAULTS.document;
  const out = { layout: opts.layout };
  if (opts.paper !== d.paper) out.paper = opts.paper;
  if (opts.margins !== d.margins) out.margins = opts.margins;
  if (opts.font !== d.font) out.font = opts.font;
  if (opts.fontSize !== d.fontSize) out["font-size"] = String(opts.fontSize);
  if (opts.spacing !== d.spacing) out.spacing = opts.spacing;
  if (opts.pageNumbers !== d.pageNumbers) out["page-numbers"] = String(opts.pageNumbers);
  return out;
}

/** Remove the properties block; it never prints. */
export function stripFrontmatter(markdown) {
  const s = String(markdown || "").replace(/^﻿/, "");
  const m = /^---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(s);
  return m ? s.slice(m[0].length) : s;
}

/**
 * Resume rows: a line like "**Research Assistant**, Lab | 2023 – 2025" prints with the part
 * after the last " | " on the right. Applies to paragraphs and h3/h4 (not tables).
 */
export function splitResumeRows(html) {
  return String(html).replace(/<(p|h3|h4)>((?:(?!<\/\1>)[\s\S])*?) \| ((?:(?!<\/\1>)(?! \| )[\s\S])+?)<\/\1>/g, (whole, tag, left, right) => {
    if (/<(table|td|th)\b/i.test(left)) return whole;
    return `<${tag} class="row"><span class="l">${left}</span><span class="r">${right}</span></${tag}>`;
  });
}

function layoutCss(opts) {
  const paper = PAPERS[opts.paper];
  const m = MARGINS[opts.margins];
  const lh = opts.spacing === "double" ? 2 : opts.layout === "resume" ? 1.32 : 1.45;
  const ink = "rgb(20, 20, 22)";
  const muted = "rgb(90, 90, 96)";
  const rule = "rgb(170, 170, 176)";
  const base = `
@page { size: ${paper.css}; margin: ${m}in; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: white; }
body { font-family: ${FONTS[opts.font]}; font-size: ${opts.fontSize}pt; line-height: ${lh}; color: ${ink};
  -webkit-print-color-adjust: exact; print-color-adjust: exact; font-kerning: normal; hyphens: auto; }
h1, h2, h3, h4 { line-height: 1.2; break-after: avoid; page-break-after: avoid; }
h1 { font-size: 1.9em; margin: 0 0 0.35em; }
h2 { font-size: 1.3em; margin: 1.2em 0 0.4em; }
h3 { font-size: 1.08em; margin: 0.9em 0 0.25em; }
h4 { font-size: 1em; margin: 0.8em 0 0.2em; }
p { margin: 0 0 0.6em; orphans: 3; widows: 3; }
ul, ol { margin: 0 0 0.6em; padding-left: 1.35em; }
li { margin: 0.12em 0; break-inside: avoid; }
a { color: inherit; text-decoration: underline; text-decoration-color: ${rule}; }
img, svg { max-width: 100%; height: auto; }
table { border-collapse: collapse; width: 100%; margin: 0.4em 0 0.8em; font-size: 0.95em; }
th, td { border: 1px solid ${rule}; padding: 0.3em 0.5em; text-align: left; vertical-align: top; }
tr { break-inside: avoid; }
code { font-family: "Cascadia Mono", Consolas, monospace; font-size: 0.9em; }
pre { white-space: pre-wrap; font-size: 0.85em; border-left: 2px solid ${rule}; padding-left: 0.8em; break-inside: avoid; }
blockquote { margin: 0.6em 0; padding-left: 0.9em; border-left: 2px solid ${rule}; color: ${muted}; }
hr { border: 0; border-top: 1px solid ${rule}; margin: 1em 0; }
.pagebreak, hr.pagebreak { break-after: page; page-break-after: always; border: 0; margin: 0; }
mark { background: rgb(255, 240, 160); }
`;
  if (opts.layout === "resume") {
    return `${base}
h1 { text-align: center; font-size: 2.1em; letter-spacing: 0.02em; margin-bottom: 0.15em; }
h1 + p { text-align: center; color: ${muted}; font-size: 0.95em; margin-bottom: 0.9em; }
h2 { font-size: 0.95em; text-transform: uppercase; letter-spacing: 0.12em; border-bottom: 1px solid ${ink};
  padding-bottom: 0.15em; margin: 1em 0 0.45em; }
h3 { font-size: 1em; margin: 0.55em 0 0.1em; }
p { margin: 0 0 0.3em; }
ul { margin: 0.1em 0 0.45em; padding-left: 1.1em; }
li { margin: 0.05em 0; }
.row { display: flex; justify-content: space-between; align-items: baseline; gap: 1em; }
.row .r { white-space: nowrap; color: ${muted}; font-weight: normal; font-style: italic; }
`;
  }
  if (opts.layout === "bibliography") {
    return `${base}
h1 { text-align: center; font-size: 1.15em; font-weight: bold; margin: 0 0 0.8em; }
h2 { font-size: 1.05em; margin: 1em 0 0.4em; }
p, li { padding-left: 0.5in; text-indent: -0.5in; margin: 0 0 ${opts.spacing === "double" ? "0" : "0.5em"}; }
ul, ol { list-style: none; padding-left: 0; }
`;
  }
  return base;
}

/**
 * The full printable HTML for a note.
 * @param {string} markdown the note's text (properties block included or not)
 * @param {ReturnType<typeof printOptionsFromMeta>} opts
 * @param {{ renderHtml: (md: string) => Promise<string> | string, title?: string }} deps
 */
export async function buildPrintHtml(markdown, opts, { renderHtml, title = "" } = {}) {
  const body = stripFrontmatter(markdown)
    // An HTML comment or a line of just "\pagebreak" forces a new page.
    .replace(/^[ \t]*(?:\\pagebreak|<!--\s*pagebreak\s*-->)[ \t]*$/gim, '<div class="pagebreak"></div>');
  const rendered = await renderHtml(body);
  // Accept the renderer's { html } object as well as a plain string.
  let html = String(typeof rendered === "object" && rendered ? rendered.html ?? "" : rendered ?? "");
  if (opts.layout === "resume") html = splitResumeRows(html);
  const safeTitle = String(title || "").replace(/[<>&"]/g, "");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${safeTitle}</title><style>${layoutCss(opts)}</style></head><body>${html}</body></html>`;
}

/**
 * Extra CSS for the on-screen preview: the page as a sheet on a grey desk, with a dashed line
 * where each page would end. (Page breaks on screen are close, not exact; the PDF is exact.)
 */
export function previewCss(opts) {
  const paper = PAPERS[opts.paper];
  const m = MARGINS[opts.margins];
  const content = paper.heightIn - m * 2;
  return `
@media screen {
  html { background: rgb(226, 226, 230); padding: 24px 0; }
  body { width: ${paper.widthIn}in; min-height: ${paper.heightIn}in; margin: 0 auto; padding: ${m}in;
    background-color: white; box-shadow: 0 2px 14px rgba(0,0,0,.18);
    background-image: repeating-linear-gradient(to bottom, transparent 0, transparent calc(${content}in - 1px),
      rgba(200, 60, 60, .55) calc(${content}in - 1px), rgba(200, 60, 60, .55) ${content}in);
    background-origin: content-box; background-clip: content-box; }
  .pagebreak { border-top: 1px dashed rgba(200, 60, 60, .55); margin: 0.5em 0; }
}`;
}
