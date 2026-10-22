/**
 * Static pages for a note bundle: html/<note>.html per note plus a top-level index.html, so the
 * bundle can be browsed offline in any browser. No scripts; links between pages, to PDFs (with
 * #page=N) and to images are plain relative links.
 *
 * Works on the HTML string from renderObsidianHtml (no DOM), so it runs the same in Node tests.
 */

import { renderObsidianHtml, headingId } from "./obsidianMarkdown.js";
import { splitFrontmatter } from "../home/homeModel.js";

const FILE_DIRS = /^(pdfs|images|files)\//;

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function unescapeHtml(s) {
  return String(s ?? "").replace(/&(amp|lt|gt|quot|#39|#x27);/g, (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", "#x27": "'" })[e]);
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function encodePath(p) {
  return p
    .split("/")
    .map((seg) => encodeURIComponent(seg).replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join("/");
}

/** Heading ids that match Obsidian's loose heading matching; repeats get -2, -3… */
export function headingSlugger() {
  const used = new Map();
  return (text) => {
    const base = headingId(text);
    const n = (used.get(base) || 0) + 1;
    used.set(base, n);
    return n === 1 ? base : `${base}-${n}`;
  };
}

/** Where a link in a rendered note page should point, or null when it leads nowhere in the bundle. */
function pageHref(href) {
  if (!href || href === "#" || /^[a-z][\w+.-]*:/i.test(href)) return href;
  if (href.startsWith("#")) {
    const sub = safeDecode(href.slice(1));
    return sub.startsWith("^") ? "#" : `#${headingId(sub)}`;
  }
  const hash = href.indexOf("#");
  const file = hash >= 0 ? href.slice(0, hash) : href;
  const sub = hash >= 0 ? safeDecode(href.slice(hash + 1)) : "";
  if (FILE_DIRS.test(file)) return `../${href}`;
  if (!file.includes("/") && /\.md$/i.test(file)) {
    const page = `${file.replace(/\.md$/i, "")}.html`;
    return sub && !sub.startsWith("^") ? `${page}#${headingId(sub)}` : page;
  }
  return null;
}

/**
 * Finishes one rendered note for html/: heading ids, links to notes become .html pages, links to
 * files climb out of html/, local images get a src, and links that lead nowhere become plain text.
 */
export function finishBundleHtml(html) {
  const slug = headingSlugger();
  return String(html || "")
    .replace(/<h([1-6])([^>]*)>([\s\S]*?)<\/h\1>/g, (whole, level, attrs, inner) => {
      if (/\sid="/.test(attrs)) return whole;
      const key = /data-heading="([^"]*)"/.exec(attrs);
      const text = key ? unescapeHtml(key[1]) : unescapeHtml(inner.replace(/<[^>]+>/g, ""));
      return `<h${level}${attrs} id="${escapeHtml(slug(text))}">${inner}</h${level}>`;
    })
    .replace(/<a\b[^>]*\bclass="qlWikilink"[^>]*>([\s\S]*?)<\/a>/g, '<span class="bundleMissing">$1</span>')
    .replace(/<a\b([^>]*?)\shref="([^"]*)"([^>]*)>([\s\S]*?)<\/a>/g, (whole, pre, href, post, inner) => {
      const next = pageHref(unescapeHtml(href));
      if (next == null) return `<span class="bundleMissing">${inner}</span>`;
      return `<a${pre} href="${escapeHtml(next)}"${post}>${inner}</a>`;
    })
    .replace(/<img\b([^>]*)>/g, (whole, attrs) => {
      let out = attrs;
      const alt = /\salt="([^"]*)"/.exec(out);
      const size = alt && /^(.*)\|(\d+)(?:x(\d+))?$/.exec(unescapeHtml(alt[1]));
      if (size) out = out.replace(alt[0], ` alt="${escapeHtml(size[1])}" width="${size[2]}"${size[3] ? ` height="${size[3]}"` : ""}`);
      const local = /\sdata-local-src="([^"]*)"/.exec(out);
      if (local && !/\ssrc="/.test(out)) {
        const p = unescapeHtml(local[1]);
        if (FILE_DIRS.test(p)) out += ` src="${escapeHtml(`../${encodePath(p)}`)}"`;
      }
      return `<img${out}>`;
    });
}

const STYLE = `
:root{color-scheme:light dark;--fg:#1f2328;--muted:#59636e;--bg:#fff;--line:#d1d9e0;--accent:#0969da;--code:#f6f8fa}
@media (prefers-color-scheme:dark){:root{--fg:#e6edf3;--muted:#9198a1;--bg:#0d1117;--line:#3d444d;--accent:#4493f8;--code:#151b23}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:820px;margin:0 auto;padding:24px 20px 64px}
nav.top{font-size:14px;margin-bottom:16px}
a{color:var(--accent)}
h1,h2,h3,h4{line-height:1.25;margin:1.4em 0 .5em}
img{max-width:100%;height:auto}
table{border-collapse:collapse;margin:1em 0}
th,td{border:1px solid var(--line);padding:4px 10px}
pre,code{background:var(--code);border-radius:4px}
pre{padding:10px;overflow:auto}
code{padding:0 3px}
blockquote,.obsCallout{border-left:4px solid var(--line);margin:1em 0;padding:4px 14px;color:var(--muted)}
.obsCalloutTitle{font-weight:600;color:var(--fg)}
mark{background:#fff3a3;color:#1f2328}
.obsTag{color:var(--accent)}
.bundleMissing{color:var(--muted);text-decoration:underline dotted}
.notice{border:1px solid var(--line);border-radius:6px;padding:10px 14px;background:var(--code);font-size:14px}
ul.files{padding-left:20px}
.muted{color:var(--muted);font-size:14px}
`;

function pageDoc(title, body, { back = "" } = {}) {
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${STYLE}</style>`,
    "</head>",
    "<body>",
    "<main>",
    back ? `<nav class="top"><a href="${escapeHtml(back)}">← All files in this bundle</a></nav>` : "",
    body,
    "</main>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

function sizeLabel(bytes) {
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function fileList(files, hrefFor) {
  if (!files.length) return "";
  return `<ul class="files">${files.map((f) => `<li><a href="${escapeHtml(hrefFor(f))}">${escapeHtml(f.bundlePath.replace(FILE_DIRS, ""))}</a> <span class="muted">${sizeLabel(f.size)}</span></li>`).join("")}</ul>`;
}

/** The top-level index.html: how to use the bundle and every file in it. */
export function bundleIndexHtml(preview) {
  const notes = preview.files.filter((f) => f.kind === "note");
  const byKind = (k) => preview.files.filter((f) => f.kind === k);
  const pageFor = (f) => `html/${encodePath(f.bundlePath.replace(/\.md$/i, ""))}.html`;
  const rootPage = pageFor({ bundlePath: preview.root });
  const sections = [
    `<h1>${escapeHtml(preview.name)}</h1>`,
    '<p class="notice"><strong>Extract the zip first.</strong> Links between these files only work after the whole folder is extracted; they don\'t work from inside the zip. To use it in Obsidian, open the extracted folder as a vault.</p>',
    `<p><a href="${escapeHtml(rootPage)}"><strong>Open “${escapeHtml(preview.name)}”</strong></a></p>`,
    notes.length > 1 ? `<h2>Notes</h2>${fileList(notes, pageFor)}` : "",
    byKind("pdf").length ? `<h2>PDFs</h2>${fileList(byKind("pdf"), (f) => encodePath(f.bundlePath))}` : "",
    byKind("image").length ? `<h2>Images</h2>${fileList(byKind("image"), (f) => encodePath(f.bundlePath))}` : "",
    byKind("file").length ? `<h2>Other files</h2>${fileList(byKind("file"), (f) => encodePath(f.bundlePath))}` : "",
    preview.skipped?.length
      ? `<h2>Links not included</h2><p class="muted">These links in the notes point at files that were missing, outside the vault, more than ${preview.depth} links away${preview.includeFiles === false ? ", or left out because this bundle has notes only" : ""}. They show as dotted text.</p><ul class="files">${preview.skipped.map((s) => `<li><code>${escapeHtml(s.raw)}</code> <span class="muted">in ${escapeHtml(s.from)} · ${escapeHtml(s.reason)}</span></li>`).join("")}</ul>`
      : "",
  ];
  return pageDoc(`${preview.name} — note bundle`, sections.filter(Boolean).join("\n"));
}

/**
 * Renders every note of a bundle preview (from bundle-preview) to a page.
 * @returns {Promise<{ pages: Record<string, string>, indexHtml: string }>}
 */
export async function buildBundlePages(preview, { render = renderObsidianHtml } = {}) {
  const pages = {};
  for (const note of preview.notes) {
    const { html } = await render(splitFrontmatter(note.text).body, { breaks: true });
    const title = note.bundlePath.replace(/\.md$/i, "");
    pages[note.htmlPath] = pageDoc(title, `<article>${finishBundleHtml(html)}</article>`, { back: "../index.html" });
  }
  return { pages, indexHtml: bundleIndexHtml(preview) };
}
