/**
 * Obsidian-flavored Markdown: link/tag parsing that follows Obsidian's rules (no DOM needed),
 * plus the shared HTML renderer used by Quick Look and the Study panel.
 */

import { splitFrontmatter, parseFrontmatter } from "../home/homeModel.js";
import { openImageZoom } from "./imageZoom.js";
import { markWideTable, setupReadingTable } from "./mdTableColumns.js";

// ---------- parsing (pure) ----------

/** Blanks out fenced code, inline code, %% comments %% and HTML comments, where links and tags don't count. */
export function stripHidden(text) {
  return String(text || "")
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?(?:^\1[ \t]*$|$(?![\s\S]))/gm, " ")
    .replace(/%%[\s\S]*?(?:%%|$(?![\s\S]))/g, " ")
    .replace(/<!--[\s\S]*?(?:-->|$(?![\s\S]))/g, " ")
    .replace(/(`+)[^`\n][\s\S]*?\1/g, " ");
}

/** Splits the inside of [[...]] into target, subpath ("Heading" or "^block") and alias. */
export function splitLinkInner(inner) {
  const raw = String(inner || "").replace(/\\\|/g, "|");
  const bar = raw.indexOf("|");
  const main = bar >= 0 ? raw.slice(0, bar) : raw;
  const alias = bar >= 0 ? raw.slice(bar + 1).trim() : "";
  const hash = main.indexOf("#");
  const target = (hash >= 0 ? main.slice(0, hash) : main).trim();
  const subpath = hash >= 0 ? main.slice(hash + 1).trim() : "";
  return { target, subpath, alias };
}

/** Wikilinks and embeds in a note, ignoring code and comments; frontmatter property links included. */
export function extractLinks(text) {
  const { fm, body } = splitFrontmatter(text);
  const out = [];
  const scan = (src, fromFrontmatter) => {
    const re = /(!?)\[\[([^\]\n]+?)\]\]/g;
    let m;
    while ((m = re.exec(src))) {
      const parts = splitLinkInner(m[2]);
      if (!parts.target && !parts.subpath) continue;
      out.push({ ...parts, embed: m[1] === "!", frontmatter: fromFrontmatter });
    }
  };
  scan(fm, true);
  scan(stripHidden(body), false);
  return out;
}

function normalizeTag(t) {
  return String(t || "").trim().replace(/^#/, "");
}

/** Tags from the `tags:` property and inline #tags (not inside code, comments or headings' "# "). */
export function extractTags(text) {
  const { fm, body } = splitFrontmatter(text);
  const meta = parseFrontmatter(fm);
  const raw = meta.tags ?? meta.tag;
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,\s]+/) : [];
  const seen = new Map();
  for (const t of list.map(normalizeTag).filter(Boolean)) seen.set(t.toLowerCase(), t);
  const re = /(?:^|[\s(,;])#([\p{L}_][\p{L}\p{N}_/-]*)/gu;
  let m;
  const src = stripHidden(body).replace(/\]\([^)]*\)/g, " ").replace(/\[\[[^\]]*\]\]/g, " ");
  while ((m = re.exec(src))) {
    if (!seen.has(m[1].toLowerCase())) seen.set(m[1].toLowerCase(), m[1]);
  }
  return [...seen.values()];
}

/** `aliases:` / `alias:` property as a list. */
export function noteAliases(meta) {
  const raw = meta?.aliases ?? meta?.alias;
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/,/) : [];
  return list.map((a) => String(a).trim()).filter(Boolean);
}

/**
 * Key used to match `[[Note#Heading]]` to a heading. Obsidian compares heading text loosely
 * (formatting and link brackets ignored, case-insensitive), so ids use the same key.
 */
export function headingKey(text) {
  return String(text || "")
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~=]/g, "")
    .replace(/[#^|:%[\]\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function headingId(text) {
  return `h-${headingKey(text).replace(/ /g, "-")}`;
}

/**
 * The part of a note a `#subpath` points at: a heading's section (up to the next heading of the
 * same or higher level) or the block ending in `^id`. Whole text when the subpath isn't found.
 */
export function extractSection(markdown, subpath) {
  const text = String(markdown || "");
  const sub = String(subpath || "").trim();
  if (!sub) return text;
  const lines = text.split("\n");
  if (sub.startsWith("^")) {
    const id = sub.slice(1);
    const re = new RegExp(`\\s\\^${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`);
    const at = lines.findIndex((l) => re.test(l));
    if (at < 0) return text;
    let start = at;
    while (start > 0 && lines[start - 1].trim()) start--;
    return lines.slice(start, at + 1).join("\n").replace(re, "");
  }
  const want = headingKey(sub.split("#").pop());
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^(```|~~~)/.test(lines[i])) fence = !fence;
    const h = !fence && /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(lines[i]);
    if (!h || headingKey(h[2]) !== want) continue;
    let end = i + 1;
    let inner = false;
    for (; end < lines.length; end++) {
      if (/^(```|~~~)/.test(lines[end])) inner = !inner;
      const h2 = !inner && /^(#{1,6})\s/.exec(lines[end]);
      if (h2 && h2[1].length <= h[1].length) break;
    }
    return lines.slice(i, end).join("\n");
  }
  return text;
}

// ---------- rendering ----------

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const AUDIO_EXT = /\.(webm|ogg|m4a|mp3|wav)$/i;

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

const COLOR_FN = /^(?:rgba?|hsla?)\(\s*[\d.%\s,/+-]+\)$/i;
const NAMED_COLOR = /^(?!expression|url|var|calc|env|attr|image|element|color$)[a-z]{3,20}$/i;

function isSafeColor(value) {
  const v = String(value || "").trim();
  if (!v || /[\\"'()]/.test(v) && !COLOR_FN.test(v)) return false;
  if (/^#[0-9a-f]{3,8}$/i.test(v)) return true;
  if (COLOR_FN.test(v)) return true;
  return NAMED_COLOR.test(v);
}

/**
 * Keeps only text color and background color. Anything else in a style attribute
 * (position, urls, bindings) is dropped so notes can use `<span style="color:#2e7d32">`.
 */
export function safeColorStyle(raw) {
  const out = [];
  for (const decl of String(raw || "").split(";")) {
    const m = /^\s*(color|background-color|background)\s*:\s*(.+?)\s*$/i.exec(decl);
    if (!m) continue;
    const value = m[2].replace(/\s*!important\s*$/i, "").trim();
    if (!isSafeColor(value)) continue;
    const prop = m[1].toLowerCase() === "background" ? "background-color" : m[1].toLowerCase();
    out.push(`${prop}: ${value}`);
  }
  return out.join("; ");
}

function sanitizeColorStylesInHtml(html) {
  return String(html).replace(/\sstyle\s*=\s*(["'])([\s\S]*?)\1/gi, (_all, q, style) => {
    const decoded = style.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
    const safe = safeColorStyle(decoded);
    return safe ? ` style=${q}${escapeHtml(safe)}${q}` : "";
  });
}

const CALLOUT_GROUPS = {
  note: "note", info: "note", todo: "note",
  abstract: "abstract", summary: "abstract", tldr: "abstract",
  tip: "tip", hint: "tip", important: "tip",
  success: "success", check: "success", done: "success",
  question: "question", help: "question", faq: "question",
  warning: "warning", caution: "warning", attention: "warning",
  failure: "danger", fail: "danger", missing: "danger", danger: "danger", error: "danger", bug: "danger",
  example: "example",
  quote: "quote", cite: "quote",
};

export function calloutGroup(kind) {
  return CALLOUT_GROUPS[String(kind || "").toLowerCase()] || "note";
}

/** Per-render state (footnotes, math) shared by the marked extensions below. */
let ctx = null;

function obsidianExtensions() {
  return [
    {
      name: "obsComment",
      level: "block",
      start: (src) => src.match(/^%%/m)?.index,
      tokenizer(src) {
        const m = /^%%[\s\S]*?(?:%%[ \t]*(?:\n|$)|$(?![\s\S]))/.exec(src);
        return m ? { type: "obsComment", raw: m[0] } : undefined;
      },
      renderer: () => "",
    },
    {
      name: "obsHtmlComment",
      level: "block",
      start: (src) => src.match(/^ {0,3}<!--/m)?.index,
      tokenizer(src) {
        const m = /^ {0,3}<!--[\s\S]*?(?:-->|$(?![\s\S]))[ \t]*(?:\n|$)/.exec(src);
        return m ? { type: "obsHtmlComment", raw: m[0] } : undefined;
      },
      renderer: () => "",
    },
    {
      name: "obsCommentInline",
      level: "inline",
      start: (src) => {
        const i = src.indexOf("%%");
        return i < 0 ? undefined : i;
      },
      tokenizer(src) {
        const m = /^%%[\s\S]*?(?:%%|$(?![\s\S]))/.exec(src);
        return m ? { type: "obsCommentInline", raw: m[0] } : undefined;
      },
      renderer: () => "",
    },
    {
      name: "obsMathBlock",
      level: "block",
      start: (src) => src.match(/^ {0,3}\$\$/m)?.index,
      tokenizer(src) {
        const m = /^ {0,3}\$\$([\s\S]+?)\$\$[ \t]*(?:\n|$)/.exec(src);
        return m ? { type: "obsMathBlock", raw: m[0], tex: m[1].trim() } : undefined;
      },
      renderer(token) {
        if (ctx) ctx.math = true;
        return `<div class="obsMath obsMathBlock" data-tex="${escapeHtml(token.tex)}">${escapeHtml(token.tex)}</div>\n`;
      },
    },
    {
      name: "obsMath",
      level: "inline",
      start: (src) => {
        const i = src.indexOf("$");
        return i < 0 ? undefined : i;
      },
      tokenizer(src) {
        // Pandoc's rule: no space just inside the dollars and no digit right after the closing one,
        // so "$5 and $10" stays text.
        const m = /^\$\$([^$]+?)\$\$/.exec(src) || /^\$(?=[^\s$])([^$\n]*?[^\s$\\])\$(?!\d)/.exec(src);
        return m ? { type: "obsMath", raw: m[0], tex: m[1].trim(), display: m[0].startsWith("$$") } : undefined;
      },
      renderer(token) {
        if (ctx) ctx.math = true;
        return `<span class="obsMath${token.display ? " obsMathBlock" : ""}" data-tex="${escapeHtml(token.tex)}">${escapeHtml(token.tex)}</span>`;
      },
    },
    {
      name: "obsCallout",
      level: "block",
      start: (src) => src.match(/^ {0,3}>[ \t]*\[!/m)?.index,
      tokenizer(src) {
        const head = /^ {0,3}>[ \t]*\[!([\w-]+)\]([+-]?)[ \t]*([^\n]*)/.exec(src);
        if (!head) return undefined;
        const block = /^(?: {0,3}>[^\n]*(?:\n|$))+/.exec(src)[0];
        const inner = block.replace(/\n$/, "").split("\n").map((l) => l.replace(/^ {0,3}> ?/, ""));
        const token = { type: "obsCallout", raw: block, kind: head[1].toLowerCase(), fold: head[2], title: head[3].trim(), tokens: [], titleTokens: [] };
        this.lexer.blockTokens(inner.slice(1).join("\n"), token.tokens);
        this.lexer.inline(token.title, token.titleTokens);
        return token;
      },
      renderer(token) {
        const group = calloutGroup(token.kind);
        const title = token.title ? this.parser.parseInline(token.titleTokens) : escapeHtml(token.kind.charAt(0).toUpperCase() + token.kind.slice(1));
        const body = this.parser.parse(token.tokens);
        const attrs = `class="obsCallout" data-callout="${escapeHtml(token.kind)}" data-callout-group="${group}"`;
        if (token.fold) {
          return `<details ${attrs}${token.fold === "+" ? " open" : ""}><summary class="obsCalloutTitle">${title}</summary><div class="obsCalloutBody">${body}</div></details>\n`;
        }
        return `<div ${attrs}><div class="obsCalloutTitle">${title}</div>${body ? `<div class="obsCalloutBody">${body}</div>` : ""}</div>\n`;
      },
      childTokens: ["tokens", "titleTokens"],
    },
    {
      name: "obsFootnoteDef",
      level: "block",
      start: (src) => src.match(/^\[\^[^\]\s]+\]:/m)?.index,
      tokenizer(src) {
        const m = /^\[\^([^\]\s]+)\]:[ \t]*([^\n]*(?:\n(?: {2,}|\t)[^\n]*)*)(?:\n|$)/.exec(src);
        if (!m) return undefined;
        const token = { type: "obsFootnoteDef", raw: m[0], id: m[1], tokens: [] };
        this.lexer.inline(m[2].replace(/\n(?: {2,}|\t)/g, " "), token.tokens);
        return token;
      },
      renderer(token) {
        if (ctx) ctx.footnoteDefs.set(token.id, this.parser.parseInline(token.tokens));
        return "";
      },
    },
    {
      name: "obsFootnoteRef",
      level: "inline",
      start: (src) => {
        const i = src.indexOf("[^");
        return i < 0 ? undefined : i;
      },
      tokenizer(src) {
        const m = /^\[\^([^\]\s]+)\](?!:)/.exec(src);
        return m ? { type: "obsFootnoteRef", raw: m[0], id: m[1] } : undefined;
      },
      renderer(token) {
        if (!ctx) return escapeHtml(token.raw);
        if (!ctx.footnoteOrder.includes(token.id)) ctx.footnoteOrder.push(token.id);
        const n = ctx.footnoteOrder.indexOf(token.id) + 1;
        return `<sup class="obsFnRef"><a href="#" data-footnote="${escapeHtml(token.id)}">${n}</a></sup>`;
      },
    },
    {
      name: "wikilink",
      level: "inline",
      start(src) {
        const i = src.indexOf("[[");
        if (i < 0) return undefined;
        return i > 0 && src[i - 1] === "!" ? i - 1 : i;
      },
      tokenizer(src) {
        const m = /^(!?)\[\[([^\]\n]+)\]\]/.exec(src);
        if (!m) return undefined;
        return { type: "wikilink", raw: m[0], embed: m[1] === "!", ...splitLinkInner(m[2]) };
      },
      renderer(token) {
        const target = escapeHtml(token.target);
        const sub = escapeHtml(token.subpath);
        if (token.embed && IMAGE_EXT.test(token.target)) {
          const width = /^\d+(x\d+)?$/.test(token.alias) ? ` data-width="${escapeHtml(token.alias.split("x")[0])}"` : "";
          return `<img class="obsEmbedImg" data-local-src="${target}" alt="${escapeHtml(/^\d/.test(token.alias) ? token.target : token.alias || token.target)}"${width}>`;
        }
        if (token.embed && AUDIO_EXT.test(token.target)) {
          return `<span class="obsEmbedAudio" data-audio="${target}">${escapeHtml(token.alias || token.target)}</span>`;
        }
        if (token.embed) {
          const pdf = /\.pdf$/i.test(token.target);
          return `<span class="obsEmbed${pdf ? " obsEmbedPdf" : ""}" data-embed="${target}" data-subpath="${sub}">${escapeHtml(token.alias || token.target || token.subpath)}</span>`;
        }
        const label = token.alias || (token.target && token.subpath ? `${token.target} › ${token.subpath.replace(/^\^/, "")}` : token.target || token.subpath.replace(/^\^/, ""));
        return `<a href="#" class="qlWikilink" data-wikilink="${target}" data-subpath="${sub}">${escapeHtml(label)}</a>`;
      },
    },
    {
      name: "obsHighlight",
      level: "inline",
      start: (src) => {
        const i = src.indexOf("==");
        return i < 0 ? undefined : i;
      },
      tokenizer(src) {
        const m = /^==(?=\S)([^\n]*?\S)==/.exec(src);
        if (!m) return undefined;
        const token = { type: "obsHighlight", raw: m[0], tokens: [] };
        this.lexer.inline(m[1], token.tokens);
        return token;
      },
      renderer(token) {
        return `<mark>${this.parser.parseInline(token.tokens)}</mark>`;
      },
      childTokens: ["tokens"],
    },
    {
      name: "obsTag",
      level: "inline",
      start: (src) => {
        const m = /(^|[\s(])#[\p{L}_]/u.exec(src);
        return m ? m.index + m[1].length : undefined;
      },
      tokenizer(src) {
        const m = /^#([\p{L}_][\p{L}\p{N}_/-]*)/u.exec(src);
        return m ? { type: "obsTag", raw: m[0], tag: m[1] } : undefined;
      },
      renderer: (token) => `<span class="obsTag">#${escapeHtml(token.tag)}</span>`,
    },
    {
      name: "obsBlockId",
      level: "inline",
      start: (src) => {
        const m = / \^[A-Za-z0-9-]+[ \t]*(?:\n|$)/.exec(src);
        return m ? m.index : undefined;
      },
      tokenizer(src) {
        const m = /^ ?\^([A-Za-z0-9-]+)[ \t]*(?=\n|$)/.exec(src);
        return m ? { type: "obsBlockId", raw: m[0], id: m[1] } : undefined;
      },
      renderer: (token) => `<span class="obsBlockId" data-block="${escapeHtml(token.id)}"></span>`,
    },
  ];
}

let kitPromise = null;
let libLoader = () => Promise.all([import("../../libs/marked.esm.js"), import("../../libs/purify.es.js")]);

/** Tests (Node can't load the vendored browser bundles) pass `() => Promise.all([markedModule, purifyModule])`. */
export function setMarkdownLibLoader(loader) {
  libLoader = loader;
  kitPromise = null;
}

/** marked + DOMPurify with the Obsidian extensions, loaded on first use. */
function loadKit() {
  if (kitPromise) return kitPromise;
  kitPromise = (async () => {
    const [{ Marked }, purifyModule] = await libLoader();
    const purify = purifyModule.default || purifyModule;
    if (purify.isSupported) {
      purify.addHook("uponSanitizeAttribute", (node, data) => {
        if (data.attrName !== "style") return;
        const safe = safeColorStyle(data.attrValue);
        if (!safe) {
          data.keepAttr = false;
          return;
        }
        data.attrValue = safe;
      });
      purify.addHook("afterSanitizeAttributes", (node) => {
        if (node.tagName === "IMG" && !/^(https?:|data:image\/)/i.test(node.getAttribute("src") || "")) node.removeAttribute("src");
      });
    }
    const marked = new Marked({ gfm: true, breaks: false });
    marked.use({
      extensions: obsidianExtensions(),
      renderer: {
        heading({ tokens, depth, text }) {
          return `<h${depth} data-heading="${escapeHtml(headingKey(text))}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
        },
        image({ href, title, text }) {
          let t = title ? ` title="${escapeHtml(title)}"` : "";
          const sized = /^(.*?)\|(\d+)(?:x\d+)?$/.exec(text || "");
          if (sized) {
            text = sized[1];
            t += ` data-width="${sized[2]}"`;
          }
          if (/^(https?:|data:image\/)/i.test(href || "")) return `<img src="${escapeHtml(href)}" alt="${escapeHtml(text)}"${t}>`;
          if (!href || /^[a-z][\w+.-]*:/i.test(href)) return `<span class="qlImgMissing">${escapeHtml(text || "image")}</span>`;
          let local = href;
          try {
            local = decodeURIComponent(href);
          } catch {
            /* keep raw */
          }
          return `<img class="obsEmbedImg" data-local-src="${escapeHtml(local)}" alt="${escapeHtml(text)}"${t}>`;
        },
        code({ text, lang }) {
          if (String(lang || "").trim().toLowerCase() !== "mermaid") return false;
          if (ctx) ctx.mermaid = true;
          return `<div class="obsMermaid"><pre class="obsMermaidSrc"><code>${escapeHtml(text)}</code></pre></div>\n`;
        },
      },
    });
    return { marked, purify };
  })();
  return kitPromise;
}

/**
 * Obsidian Markdown (body only, no frontmatter) → sanitized HTML.
 * @param {{ breaks?: boolean }} [opts] breaks: single newlines render as line breaks (Obsidian's default)
 * @returns {Promise<{ html: string, hasMath: boolean }>}
 */
export async function renderObsidianHtml(markdown, { breaks = false } = {}) {
  const { marked, purify } = await loadKit();
  ctx = { math: false, mermaid: false, footnoteDefs: new Map(), footnoteOrder: [] };
  let html;
  let state;
  try {
    html = marked.parse(String(markdown || ""), { breaks });
    state = ctx;
  } finally {
    ctx = null;
  }
  if (state.footnoteOrder.length) {
    const items = state.footnoteOrder
      .map((id) => `<li data-footnote-def="${escapeHtml(id)}">${state.footnoteDefs.get(id) ?? escapeHtml(`[^${id}]`)}</li>`)
      .join("");
    html += `<section class="obsFootnotes"><ol>${items}</ol></section>`;
  }
  const clean = purify.isSupported
    ? purify.sanitize(sanitizeColorStylesInHtml(html), { FORBID_TAGS: ["style", "form"] })
    : sanitizeColorStylesInHtml(html);
  return { html: clean, hasMath: state.math, hasMermaid: state.mermaid };
}

let katexPromise = null;

function loadKatex() {
  if (katexPromise) return katexPromise;
  katexPromise = (async () => {
    if (typeof document !== "undefined" && !document.querySelector("link[data-katex-css]")) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = new URL("../../libs/katex/katex.min.css", import.meta.url).href;
      link.dataset.katexCss = "1";
      document.head.append(link);
    }
    const mod = await import("../../libs/katex/katex.mjs");
    return mod.default || mod;
  })();
  katexPromise.catch(() => {
    katexPromise = null;
  });
  return katexPromise;
}

const zoomBound = new WeakSet();

/** Click a picture in Reading (and Quick Look) to open it large. Editor pictures keep their own drag/resize. */
function bindNoteImages(container) {
  if (!container || zoomBound.has(container)) return;
  zoomBound.add(container);
  if (!container.classList.contains("cm-rendered")) {
    for (const img of container.querySelectorAll("img")) {
      if (!img.closest(".cm-img") && !img.title) img.title = "Click to enlarge";
    }
  }
  container.addEventListener("click", (event) => {
    const img = event.target?.closest?.("img");
    if (!img || !container.contains(img) || img.closest(".cm-img, a, .imgZoom")) return;
    const src = img.currentSrc || img.getAttribute("src") || "";
    if (!src) return;
    event.preventDefault();
    event.stopPropagation();
    openImageZoom(src, img.alt || "");
  });
}

const tablePanes = new WeakMap();

function readingColumnLimit(wrap) {
  const parent = wrap.parentElement;
  if (!parent) return 760;
  const parentW = parent.clientWidth || 0;
  // The reading column is 760px inside a full-width note. Editor widgets and callouts are already that wide.
  const capped = parent.classList.contains("noteBody") || (parent.classList.contains("homeQLNoteBody") && !parent.classList.contains("cm-rendered"));
  return capped ? Math.min(760, parentW) : parentW;
}

/**
 * A table that is wider than the reading column breaks out to the pane
 * (`--pane-w` on the scroller). If it is still wider than that, its own bar scrolls.
 * The measure is done at zero width so a wide table cannot stretch the pane over the outline.
 */
export function layoutWideTables(container) {
  if (!container?.querySelectorAll) return;
  const pane = container.closest?.(".noteScroll, .cm-scroller, .homeQLBody") || null;
  const rows = [];
  try {
    for (const table of container.querySelectorAll("table")) {
      if (table.dataset.colDrag === "1") continue;
      let wrap = table.parentElement;
      if (!wrap?.classList.contains("mdTableWrap")) {
        wrap = document.createElement("div");
        wrap.className = "mdTableWrap";
        table.replaceWith(wrap);
        wrap.append(table);
      }
      wrap.style.setProperty("width", "0px");
      wrap.style.setProperty("max-width", "0px");
      wrap.style.setProperty("overflow", "hidden");
      const prev = table.style.width;
      const prevMax = table.style.maxWidth;
      table.style.width = "max-content";
      table.style.maxWidth = "none";
      rows.push({ wrap, table, prev, prevMax, natural: table.scrollWidth });
    }
    if (pane) pane.style.setProperty("--pane-w", `${pane.clientWidth}px`);
  } finally {
    for (const { wrap, table, prev, prevMax, natural } of rows) {
      table.style.width = prev;
      table.style.maxWidth = prevMax;
      wrap.style.removeProperty("width");
      wrap.style.removeProperty("max-width");
      wrap.style.removeProperty("overflow");
      setupReadingTable(table);
      const wideBasis =
        table.dataset.colsSized === "1" ? parseFloat(table.style.width) || 0 : natural;
      markWideTable(wrap, wideBasis > readingColumnLimit(wrap) + 8);
    }
  }
}

function watchTablePane(pane, container) {
  let entry = tablePanes.get(pane);
  if (!entry) {
    entry = { scopes: new Set(), raf: 0 };
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(entry.raf);
      entry.raf = requestAnimationFrame(() => {
        for (const scope of [...entry.scopes]) {
          if (!scope.isConnected) entry.scopes.delete(scope);
          else layoutWideTables(scope);
        }
      });
    });
    ro.observe(pane);
    entry.ro = ro;
    tablePanes.set(pane, entry);
  }
  entry.scopes.add(container);
}

function scheduleWideTables(container) {
  if (typeof document === "undefined" || !container) return;
  let tries = 0;
  const run = () => {
    if (!container.isConnected) {
      if (tries++ < 5) requestAnimationFrame(run);
      return;
    }
    layoutWideTables(container);
    const pane = container.closest(".noteScroll, .cm-scroller, .homeQLBody");
    if (pane) watchTablePane(pane, container);
  };
  requestAnimationFrame(run);
}

/**
 * Finishes a rendered note in the page: math, local images, embeds (one level deep).
 * @param {HTMLElement} container
 * @param {{
 *   loadImage?: (path: string) => Promise<string|null>,       // → object URL
 *   loadNote?: (target: string) => Promise<{ text: string }|null>,
 *   renderPdfPage?: (target: string, page: number) => Promise<HTMLElement|null>,
 *   mountAudio?: (node: HTMLElement, target: string) => Promise<void>, // `![[x.webm]]` placeholder
 *   depth?: number,
 * }} [opts]
 */
export async function enhanceObsidian(container, opts = {}) {
  const depth = opts.depth || 0;
  const jobs = [];
  const mathEls = container.querySelectorAll(".obsMath[data-tex]");
  if (mathEls.length) {
    jobs.push(
      loadKatex()
        .then((katex) => {
          for (const node of mathEls) {
            try {
              katex.render(node.dataset.tex, node, { displayMode: node.classList.contains("obsMathBlock"), throwOnError: false, trust: false });
            } catch {
              /* leave the TeX source visible */
            }
          }
        })
        .catch(() => {}),
    );
  }
  if (container.querySelector(".obsMermaid")) {
    jobs.push(
      import("./mermaidView.js")
        .then(({ renderMermaidIn }) => renderMermaidIn(container))
        .catch(() => {}),
    );
  }
  for (const img of container.querySelectorAll("img[data-local-src]")) {
    if (img.dataset.width) img.width = Number(img.dataset.width);
    jobs.push(
      Promise.resolve(opts.loadImage?.(img.dataset.localSrc))
        .then((url) => {
          if (url) img.src = url;
          else img.replaceWith(Object.assign(document.createElement("span"), { className: "qlImgMissing", textContent: img.alt || img.dataset.localSrc }));
        })
        .catch(() => {}),
    );
  }
  if (opts.mountAudio) {
    for (const node of container.querySelectorAll(".obsEmbedAudio[data-audio]")) {
      jobs.push(Promise.resolve(opts.mountAudio(node, node.dataset.audio)).catch(() => {}));
    }
  }
  for (const node of container.querySelectorAll(".obsEmbed[data-embed]")) {
    const target = node.dataset.embed;
    const sub = node.dataset.subpath || "";
    const link = () => {
      const a = document.createElement("a");
      a.href = "#";
      a.className = "qlWikilink";
      a.dataset.wikilink = target;
      a.dataset.subpath = sub;
      a.textContent = node.textContent;
      node.replaceChildren(a);
    };
    if (/\.pdf$/i.test(target)) {
      const page = Number(/page=(\d+)/.exec(sub)?.[1]) || 1;
      jobs.push(
        Promise.resolve(opts.renderPdfPage?.(target, page))
          .then((thumb) => (thumb ? node.replaceChildren(thumb) : link()))
          .catch(link),
      );
      continue;
    }
    if (depth >= 1 || !opts.loadNote) {
      link();
      continue;
    }
    jobs.push(
      opts
        .loadNote(target)
        .then(async (note) => {
          if (!note) return link();
          const { body } = splitFrontmatter(note.text);
          const { html } = await renderObsidianHtml(extractSection(body, sub));
          const box = document.createElement("div");
          box.className = "obsEmbedNote";
          box.innerHTML = html;
          node.replaceChildren(box);
          await enhanceObsidian(box, { ...opts, depth: depth + 1 });
        })
        .catch(link),
    );
  }
  await Promise.all(jobs);
  bindNoteImages(container);
  scheduleWideTables(container);
}

/** Scrolls a rendered note to `Heading` or `^block`; false when it isn't there. */
export function scrollToSubpath(container, subpath) {
  const sub = String(subpath || "").trim();
  if (!sub) return false;
  let node = null;
  if (sub.startsWith("^")) {
    const id = sub.slice(1);
    node = [...container.querySelectorAll("[data-block]")].find((n) => n.dataset.block === id)?.closest("p, li, blockquote, div, td") || null;
  } else {
    const key = headingKey(sub.split("#").pop());
    const hits = [...container.querySelectorAll("[data-heading]")].filter((n) => n.dataset.heading === key);
    node = hits.find((n) => !n.closest(".obsEmbedNote")) || hits[0] || null;
  }
  if (!node) return false;
  node.scrollIntoView({ block: "start", behavior: "auto" });
  node.classList.add("obsFlash");
  setTimeout(() => node.classList.remove("obsFlash"), 1600);
  return true;
}

/** Click on a footnote marker inside a rendered note → scroll to its definition. */
export function followFootnote(container, link) {
  const id = link?.dataset?.footnote;
  if (!id) return false;
  const def = [...container.querySelectorAll("[data-footnote-def]")].find((n) => n.dataset.footnoteDef === id);
  if (!def) return false;
  def.scrollIntoView({ block: "center", behavior: "auto" });
  return true;
}
