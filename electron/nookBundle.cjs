/**
 * Nook bundles: turn a .md note or DRM-free .epub into a simplified HTML folder
 * the Nook Simple Touch can read offline (no Adobe DRM).
 *
 * Always written to a local Wi-Fi mirror (`userData/nook-library/`), served over
 * plain HTTP on the LAN (Phase 2). Also copied to USB (`My Files\Kula\`) when plugged in,
 * and ADB-pushed to the app’s internal `files/Kula` so Library still works while USB MSC
 * holds My Files on the PC.
 *
 * Layout under a Kula root:
 *   index.json
 *   <id>/meta.json, ch-001.html, …  (state.json written by the Nook app)
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const os = require("node:os");
const JSZip = require("jszip");
const {
  DEFAULT_PORT: LAN_DEFAULT_PORT,
  startLanServer,
  stopLanServer,
  getLanStatus,
  setAckHandler,
  getLastAck,
} = require("./nookLanServer.cjs");

const CHUNK_MAX = 25 * 1024;
const SETTINGS_FILE = "nook-settings.json";
const INDEX_FILE = "index.json";
const KULA_FOLDER_NAME = "Kula";
const { createConnectMonitor } = require("./nookConnectNotice.cjs");

const QUEUE_FILE = "device-send-queue.json";
const AUTO_RESEND_FILE = "nook-autosend.json";
const AUTO_RESEND_SETTLE_MS = 2500;
const LOCAL_LIBRARY_DIR = "nook-library";
/** App-private library on the Nook (readable while USB MSC owns My Files). */
const ADB_REMOTE_KULA = "/data/data/com.rohanw.kulanook/files/Kula";
const ADB_PACKAGE = "com.rohanw.kulanook";

// ---------- markdown → simplified HTML (pure) ----------

function stripFrontmatter(text) {
  const src = String(text || "");
  const m = src.match(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/);
  return m ? src.slice(m[0].length) : src;
}

/** Parse one [[…]] / ![[…]] body into { bang, target, alias, display }. */
function parseWikilinkInner(inner, bang) {
  const raw = String(inner || "").replace(/\\\|/g, "|");
  const bar = raw.indexOf("|");
  const main = (bar >= 0 ? raw.slice(0, bar) : raw).trim();
  const alias = bar >= 0 ? raw.slice(bar + 1).trim() : "";
  const hash = main.indexOf("#");
  let target = (hash >= 0 ? main.slice(0, hash) : main).trim().replace(/\.md$/i, "");
  const base = target.split(/[/\\]/).pop() || target;
  return {
    bang: bang === "!",
    target,
    alias,
    display: alias || base,
  };
}

/** [[target#sub|alias]] / [[target]] → alias or target (basename without .md). Images dropped. */
function wikilinksToText(text) {
  return String(text || "").replace(/(!?)\[\[([^\]\n]+?)\]\]/g, (_all, bang, inner) => {
    const w = parseWikilinkInner(inner, bang);
    if (w.bang) return "";
    return w.display;
  });
}

/**
 * Format a single line: escape, bold/italic/code, and optional wikilink → <a href>.
 * @param {Record<string,string>|null} linkHrefByStem stem(lowercase) → href
 */
function formatLine(raw, linkHrefByStem) {
  const map = linkHrefByStem || null;
  const src = String(raw || "");
  if (!map) {
    return inlineFormat(wikilinksToText(src));
  }
  const parts = [];
  const re = /(!?)\[\[([^\]\n]+?)\]\]/g;
  let last = 0;
  let m;
  while ((m = re.exec(src))) {
    if (m.index > last) parts.push(inlineFormat(src.slice(last, m.index)));
    const w = parseWikilinkInner(m[2], m[1]);
    if (!w.bang) {
      const stem = (w.target.split(/[/\\]/).pop() || w.target).toLowerCase();
      const href = map[stem];
      if (href) parts.push(`<a href="${escapeHtml(href)}">${escapeHtml(w.display)}</a>`);
      else parts.push(escapeHtml(w.display));
    }
    last = m.index + m[0].length;
  }
  if (last < src.length) parts.push(inlineFormat(src.slice(last)));
  return parts.join("");
}

/** Drop markdown and HTML images (mermaid/diagram imgs are injected separately). */
function dropImages(text) {
  return String(text || "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/<img\b[^>]*>/gi, "");
}

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Inline: **bold**, *italic*, `code` (no nested nesting). */
function inlineFormat(raw) {
  let s = escapeHtml(raw);
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  s = s.replace(/_([^_]+)_/g, "<em>$1</em>");
  s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
  return s;
}

const EINK_CSS = [
  "body{margin:14px;font-family:serif;font-size:18px;line-height:1.5;color:#000;background:#fff;}",
  "h1{font-size:1.35em;font-weight:bold;margin:0.9em 0 0.45em;border-bottom:2px solid #000;padding-bottom:0.2em;}",
  "h2{font-size:1.2em;font-weight:bold;margin:0.85em 0 0.4em;}",
  "h3{font-size:1.05em;font-weight:bold;margin:0.75em 0 0.35em;}",
  "h4,h5,h6{font-size:1em;font-weight:bold;margin:0.7em 0 0.3em;}",
  "p{margin:0 0 0.75em;} ul,ol{margin:0 0 0.75em 1.25em;} li{margin:0.25em 0;}",
  "blockquote{margin:0.6em 0;padding:0.2em 0 0.2em 0.8em;border-left:3px solid #000;}",
  "pre{margin:0.6em 0;padding:0.5em;border:1px solid #000;white-space:pre-wrap;font-family:monospace;font-size:0.9em;}",
  "code{font-family:monospace;font-size:0.92em;}",
  "hr{border:0;border-top:1px solid #000;margin:1em 0;}",
  "table{border-collapse:collapse;margin:0.7em 0;width:100%;}",
  "th,td{border:1px solid #000;padding:0.35em 0.5em;text-align:left;vertical-align:top;}",
  "th{font-weight:bold;}",
  "img{max-width:100%;height:auto;display:block;margin:0.6em 0;}",
  "a{color:#000;text-decoration:underline;}",
].join("");

function wrapChapterHtml(inner, title) {
  const safeTitle = escapeHtml(title || "");
  return [
    "<!DOCTYPE html>",
    '<html><head><meta charset="utf-8">',
    `<title>${safeTitle}</title>`,
    `<style>${EINK_CSS}</style></head><body>`,
    inner,
    "</body></html>",
  ].join("");
}

function parsePipeTableRow(line) {
  const t = String(line || "").trim();
  if (!t.includes("|")) return null;
  let s = t;
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s.split("|").map((c) => c.trim());
}

function isTableSep(line) {
  const cells = parsePipeTableRow(line);
  if (!cells || !cells.length) return false;
  return cells.every((c) => /^:?-{3,}:?$/.test(c));
}

/**
 * Markdown → Nook-safe HTML blocks.
 * @param {string} md
 * @param {{ linkHrefByStem?: Record<string,string>, assets?: { file: string, data: Buffer }[] }} [opts]
 *   assets is mutated when mermaid diagrams are rendered (caller supplies array).
 */
function mdToSimplifiedHtml(md, opts = {}) {
  const linkMap = opts.linkHrefByStem || null;
  const assets = Array.isArray(opts.assets) ? opts.assets : null;
  let body = stripFrontmatter(md).replace(/\r\n/g, "\n");
  body = dropImages(body);
  // Extract fenced blocks first (mermaid / code)
  const fences = [];
  body = body.replace(/```([^\n`]*)\n([\s\S]*?)```/g, (_all, langRaw, code) => {
    const lang = String(langRaw || "").trim().toLowerCase();
    const idx = fences.length;
    fences.push({ lang, code: String(code || "").replace(/\n$/, "") });
    return `\n\n%%FENCE${idx}%%\n\n`;
  });

  const lines = body.split("\n");
  const out = [];
  let i = 0;
  const fmt = (t) => formatLine(t, linkMap);
  const flushPara = (buf) => {
    const t = buf.join(" ").trim();
    if (t) out.push(`<p>${fmt(t)}</p>`);
  };

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      i += 1;
      continue;
    }
    const fenceM = /^%%FENCE(\d+)%%$/.exec(trimmed);
    if (fenceM) {
      const f = fences[Number(fenceM[1])];
      if (f && f.lang === "mermaid" && assets) {
        const name = `diag-${String(assets.length + 1).padStart(3, "0")}.png`;
        assets.push({ file: name, mermaid: f.code, data: null });
        out.push(`<p class="diagram"><img src="${name}" alt="diagram"></p>`);
      } else if (f) {
        out.push(`<pre>${escapeHtml(f.code)}</pre>`);
      }
      i += 1;
      continue;
    }
    const heading = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (heading) {
      const level = Math.min(heading[1].length, 3);
      out.push(`<h${level}>${fmt(heading[2].trim())}</h${level}>`);
      i += 1;
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push("<hr>");
      i += 1;
      continue;
    }
    if (trimmed.startsWith(">")) {
      const parts = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        parts.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      out.push(`<blockquote><p>${fmt(parts.join(" "))}</p></blockquote>`);
      continue;
    }
    // GFM table
    if (i + 1 < lines.length && parsePipeTableRow(trimmed) && isTableSep(lines[i + 1])) {
      const header = parsePipeTableRow(trimmed);
      i += 2;
      const rows = [];
      while (i < lines.length) {
        const row = parsePipeTableRow(lines[i]);
        if (!row) break;
        rows.push(row);
        i += 1;
      }
      // border=1 / cellpadding: API-7 WebView is flaky with CSS-only table borders.
      const th = header.map((c) => `<th>${fmt(c)}</th>`).join("");
      const trs = rows
        .map((r) => {
          const cells = [];
          for (let c = 0; c < header.length; c++) {
            cells.push(`<td>${fmt(r[c] != null ? r[c] : "")}</td>`);
          }
          return `<tr>${cells.join("")}</tr>`;
        })
        .join("");
      out.push(
        `<table border="1" cellpadding="4" cellspacing="0" width="100%"><tr>${th}</tr>${trs}</table>`,
      );
      continue;
    }
    if (/^[-*+]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      const ordered = /^\d+\.\s+/.test(trimmed);
      const tag = ordered ? "ol" : "ul";
      const items = [];
      while (i < lines.length) {
        const t = lines[i].trim();
        const m = ordered ? /^(\d+)\.\s+(.+)$/.exec(t) : /^[-*+]\s+(.+)$/.exec(t);
        if (!m) break;
        items.push(`<li>${fmt(ordered ? m[2] : m[1])}</li>`);
        i += 1;
      }
      out.push(`<${tag}>${items.join("")}</${tag}>`);
      continue;
    }
    const para = [];
    while (i < lines.length) {
      const t = lines[i].trim();
      if (!t) break;
      if (
        /^#{1,3}\s+/.test(t) ||
        /^[-*+]\s+/.test(t) ||
        /^\d+\.\s+/.test(t) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(t) ||
        /^%%FENCE\d+%%$/.test(t) ||
        t.startsWith(">") ||
        (parsePipeTableRow(t) && i + 1 < lines.length && isTableSep(lines[i + 1]))
      ) {
        break;
      }
      para.push(t);
      i += 1;
    }
    flushPara(para);
  }
  return out.join("\n");
}

// ---------- markdown → Nook HTML via marked (same parser Kula desktop uses) ----------

let markedMod = null;
async function loadMarked() {
  if (!markedMod) markedMod = await import("marked");
  return markedMod;
}

function titleCase(s) {
  const t = String(s || "").replace(/[-_]+/g, " ").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "Note";
}

// Same groups Kula's reader uses (js/core/obsidianMarkdown.js CALLOUT_GROUPS).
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

// No color on e-ink: each group gets its own border style + a plain-text marker.
const CALLOUT_LOOK = {
  note: { border: "1px solid #000", mark: "i" },
  abstract: { border: "3px double #000", mark: "=" },
  tip: { border: "2px dashed #000", mark: "*" },
  success: { border: "2px solid #000", mark: "[+]" },
  question: { border: "2px dotted #000", mark: "?" },
  warning: { border: "3px solid #000", mark: "!" },
  danger: { border: "4px double #000", mark: "!!" },
  example: { border: "1px dashed #000", mark: ">>" },
  quote: { border: "0", left: "4px solid #000", mark: "“" },
};

function calloutGroup(kind) {
  return CALLOUT_GROUPS[String(kind || "").toLowerCase()] || "note";
}

const GREEK = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η",
  theta: "θ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ",
  sigma: "σ", tau: "τ", upsilon: "υ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  times: "×", cdot: "·", pm: "±", mp: "∓", div: "÷", leq: "≤", le: "≤", geq: "≥", ge: "≥", neq: "≠", ne: "≠",
  approx: "≈", sim: "~", equiv: "≡", propto: "∝", infty: "∞", partial: "∂", nabla: "∇", sum: "Σ", prod: "Π",
  int: "∫", sqrt: "√", rightarrow: "→", to: "→", leftarrow: "←", Rightarrow: "⇒", Leftarrow: "⇐",
  leftrightarrow: "↔", Leftrightarrow: "⇔", uparrow: "↑", downarrow: "↓", degree: "°", circ: "°",
  in: "∈", notin: "∉", subset: "⊂", cup: "∪", cap: "∩", forall: "∀", exists: "∃", ldots: "…", cdots: "…", dots: "…",
};
const SUP = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻", n: "ⁿ", i: "ⁱ" };
const SUB = { "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉", "+": "₊", "-": "₋" };

/** TeX → readable plain text (Greek, operators, fractions, simple super/subscripts). No image, no fonts needed. */
function texToText(tex) {
  let t = String(tex || "");
  for (let i = 0; i < 4; i++) {
    t = t.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "($1)/($2)");
    t = t.replace(/\\sqrt\s*\{([^{}]*)\}/g, "√($1)");
    t = t.replace(/\\(?:text|mathrm|mathbf|mathit|textbf|operatorname)\s*\{([^{}]*)\}/g, "$1");
  }
  t = t.replace(/\\(left|right|big|Big|,|;|:|!|quad|qquad)\b\.?/g, (m, w) => (/quad/.test(w) ? " " : ""));
  t = t.replace(/\\([A-Za-z]+)/g, (m, name) => (GREEK[name] != null ? GREEK[name] : name));
  t = t.replace(/\^\{([^{}]*)\}/g, (m, s) => (/^[0-9+\-ni]+$/.test(s) ? [...s].map((c) => SUP[c] || c).join("") : `^(${s})`));
  t = t.replace(/\^([0-9+\-ni])/g, (m, c) => SUP[c] || `^${c}`);
  t = t.replace(/_\{([^{}]*)\}/g, (m, s) => (/^[0-9+\-]+$/.test(s) ? [...s].map((c) => SUB[c] || c).join("") : `_(${s})`));
  t = t.replace(/_([0-9+\-])/g, (m, c) => SUB[c] || `_${c}`);
  return t.replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
}

/** Section of `text` under the heading named `sub` (to the next heading of same or higher level). */
function extractSectionText(text, sub) {
  const want = String(sub || "").replace(/^\^/, "").trim().toLowerCase();
  if (!want) return text;
  const lines = String(text).split("\n");
  let start = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(lines[i]);
    if (!m) continue;
    if (start < 0) {
      if (m[2].trim().toLowerCase() === want) {
        start = i;
        level = m[1].length;
      }
    } else if (m[1].length <= level) {
      return lines.slice(start, i).join("\n");
    }
  }
  return start >= 0 ? lines.slice(start).join("\n") : "";
}

/**
 * Obsidian-only syntax → plain markdown marked understands. Skips fenced code.
 * opts: linkHrefByStem, noteTextByStem (for ![[Note]] embeds), images (collector), depth.
 */
function preprocessObsidian(md, opts = {}) {
  const map = opts.linkHrefByStem || {};
  const texts = opts.noteTextByStem || {};
  const depth = opts.depth || 0;
  const prep = (seg) => {
    let t = seg;
    t = t.replace(/%%[\s\S]*?%%/g, "");
    t = t.replace(/<!--[\s\S]*?-->/g, "");
    t = t.replace(/[ \t]+\^[A-Za-z0-9-]+[ \t]*$/gm, "");
    // ![[image.png]] / ![[Note#Section]] embeds
    t = t.replace(/!\[\[([^\]\n]+?)\]\]/g, (_all, inner) => {
      const w = parseWikilinkInner(inner, "!");
      const rawTarget = String(inner).split("|")[0].split("#")[0].trim();
      if (/\.(png|jpe?g|gif|webp|bmp)$/i.test(rawTarget)) {
        return opts.images ? `\n\n![${w.alias || ""}](nook-img:${encodeURIComponent(rawTarget)})\n\n` : "";
      }
      const stem = (w.target.split(/[/\\]/).pop() || w.target).toLowerCase();
      const src = texts[stem];
      if (src && depth < 1) {
        const hashAt = String(inner).split("|")[0].indexOf("#");
        const sub = hashAt >= 0 ? String(inner).split("|")[0].slice(hashAt + 1) : "";
        let body = stripFrontmatter(src).replace(/\r\n/g, "\n");
        body = sub ? extractSectionText(body, sub) : body;
        body = preprocessObsidian(body, { ...opts, depth: depth + 1 }).slice(0, 8000).trim();
        if (body) return `\n\n> [!quote] ${w.display}\n${body.split("\n").map((l) => `> ${l}`).join("\n")}\n\n`;
      }
      return "";
    });
    // wikilinks
    t = t.replace(/\[\[([^\]\n]+?)\]\]/g, (_all, inner) => {
      const w = parseWikilinkInner(inner, "");
      const stem = (w.target.split(/[/\\]/).pop() || w.target).toLowerCase();
      const href = map[stem];
      const label = w.display.replace(/[\[\]]/g, "");
      return href ? `[${label}](${href})` : label;
    });
    // [text](Other%20Note.md#sec) → in-pack link when that note was included
    t = t.replace(/\]\(<?([^)\s>]+?\.md)(?:#[^)\s>]*)?>?\)/gi, (all, href) => {
      let dec = href;
      try { dec = decodeURIComponent(href); } catch { /* keep raw */ }
      const stem = (dec.split(/[/\\]/).pop() || dec).replace(/\.md$/i, "").toLowerCase();
      return map[stem] ? `](${map[stem]})` : all;
    });
    // Markdown images → collected as local picture requests
    t = t.replace(/!\[([^\]]*)\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/g, (all, alt, src) => {
      if (/^[a-z]+:/i.test(src) && !/^nook-img:/i.test(src)) return "";
      if (/^nook-img:/i.test(src)) return all;
      return opts.images ? `![${alt}](nook-img:${encodeURIComponent(src)})` : "";
    });
    // math: $$…$$ and $…$ (not "$5 and $10") → readable text
    t = t.replace(/\$\$([\s\S]+?)\$\$/g, (_a, tex) => `\n\n**${escapeMd(texToText(tex))}**\n\n`);
    t = t.replace(/\$(?=[^\s$])([^$\n]*?[^\s$\\])\$(?!\d)/g, (_a, tex) => `*${escapeMd(texToText(tex))}*`);
    // ==highlight==
    t = t.replace(/==([^=\n]+)==/g, "**$1**");
    return t;
  };
  const parts = String(md || "").split(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g);
  return parts.map((p, i) => (i % 2 ? p : prep(p))).join("");
}

function escapeMd(s) {
  return String(s || "").replace(/([*_`\\])/g, "\\$1");
}

/** Keep only kula-note:/kula-ch: links; every other link becomes its text. Strip anything e-ink can't show. */
function sanitizeNookHtml(html) {
  let h = String(html || "");
  h = h.replace(/<(script|style|iframe|svg|object|embed|form|button|video|audio)\b[\s\S]*?<\/\1>/gi, "");
  h = h.replace(/<img\b[^>]*>/gi, (tag) => (/\bsrc="(?:diag|img)-\d+\.png"/i.test(tag) ? tag : ""));
  h = h.replace(/<input\b[^>]*type="checkbox"[^>]*>\s*/gi, (tag) => (/\bchecked\b/i.test(tag) ? "[x] " : "[ ] "));
  h = h.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_all, attrs, inner) => {
    const m = /href="(kula-(?:note|ch):[^"]*)"/i.exec(attrs);
    return m ? `<a href="${m[1]}">${inner}</a>` : inner;
  });
  h = h.replace(/<table>/gi, '<table border="1" cellpadding="4" cellspacing="0" width="100%">');
  h = h.replace(/\s(?:class|id|style|on\w+)="[^"]*"/gi, "");
  return h;
}

/**
 * Markdown → array of top-level Nook-safe HTML blocks (one per heading, paragraph, list, table, …).
 * opts.assets: collector for mermaid diagrams (diag-NNN.png) and pictures (img-NNN.png, via opts.imageRefs).
 * opts.imageRefs: array; when given, local images are pushed as { file, ref } for the caller to resolve.
 */
async function mdToNookBlocks(md, opts = {}) {
  const { marked } = await loadMarked();
  const assets = Array.isArray(opts.assets) ? opts.assets : null;
  const imageRefs = Array.isArray(opts.imageRefs) ? opts.imageRefs : null;
  const footIds = [];
  const footDefs = new Map();
  let src = stripFrontmatter(md).replace(/\r\n/g, "\n");
  // footnote definitions: [^id]: text (continuation lines indented)
  src = src.replace(/^\[\^([^\]\s]+)\]:[ \t]*([^\n]*(?:\n(?: {2,}|\t)[^\n]*)*)(?:\n|$)/gm, (_a, id, text) => {
    footDefs.set(id, text.replace(/\n(?: {2,}|\t)/g, " ").trim());
    return "";
  });
  src = src.replace(/\[\^([^\]\s]+)\]/g, (all, id) => {
    if (!footDefs.has(id)) return all;
    if (!footIds.includes(id)) footIds.push(id);
    return `<sup>${footIds.indexOf(id) + 1}</sup>`;
  });
  src = preprocessObsidian(src, { ...opts, images: Boolean(imageRefs) });
  const tokens = marked.lexer(src, { gfm: true, breaks: false });

  const renderInline = (text) => sanitizeNookHtml(marked.parseInline(String(text || ""), { gfm: true }));

  const renderTok = (tok, links) => {
    if (tok.type === "space") return "";
    if (tok.type === "code" && String(tok.lang || "").trim().toLowerCase() === "mermaid" && assets) {
      const name = `diag-${String(assets.length + 1).padStart(3, "0")}.png`;
      assets.push({ file: name, mermaid: tok.text, data: null });
      return `<p class="diagram"><img src="${name}" alt="diagram"></p>`;
    }
    if (tok.type === "paragraph" && imageRefs) {
      // a paragraph that is just a picture → <img>, resolved by the caller
      const m = /^!\[([^\]]*)\]\(nook-img:([^)]+)\)$/.exec(String(tok.text || "").trim());
      if (m) {
        const name = `img-${String(imageRefs.length + 1).padStart(3, "0")}.png`;
        imageRefs.push({ file: name, ref: decodeURIComponent(m[2]), alt: m[1] });
        return `<p class="diagram"><img src="${name}" alt="${escapeHtml(m[1] || "picture")}"></p>`;
      }
    }
    if (tok.type === "blockquote") {
      // Obsidian callout: > [!kind]± Title \n > body  (bodies may hold lists, tables, nested callouts…)
      const m = /^\[!([\w-]+)\][+-]?[ \t]*([^\n]*)\n?([\s\S]*)$/.exec(String(tok.text || "").trim());
      if (m) {
        const kind = m[1].toLowerCase();
        const look = CALLOUT_LOOK[calloutGroup(kind)];
        const title = m[2].trim() ? renderInline(m[2].trim()) : escapeHtml(titleCase(kind));
        const inner = m[3].trim();
        let bodyHtml = "";
        if (inner) {
          const innerTokens = marked.lexer(inner, { gfm: true });
          bodyHtml = innerTokens
            .map((t) => {
              const l = [t];
              l.links = innerTokens.links;
              return renderTok(t, l);
            })
            .filter(Boolean)
            .join("\n");
        }
        const style = look.left
          ? `border-left:${look.left};padding:2px 0 2px 10px;margin:0.7em 0;font-style:italic`
          : `border:${look.border};padding:4px 10px;margin:0.7em 0`;
        return (
          `<div style="${style}">` +
          `<p style="margin:0.2em 0;font-style:normal"><strong>${escapeHtml(look.mark)}&nbsp; ${title}</strong></p>` +
          `${bodyHtml}</div>`
        );
      }
    }
    if (tok.type === "html") {
      const text = String(tok.text || "").replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, "").trim();
      return text ? `<p>${escapeHtml(text)}</p>` : "";
    }
    const list = [tok];
    list.links = links || tokens.links;
    return sanitizeNookHtml(marked.parser(list, { gfm: true })).trim();
  };

  const blocks = [];
  for (const tok of tokens) {
    const out = renderTok(tok, tokens.links);
    if (out) blocks.push(out);
  }
  if (footIds.length) {
    const items = footIds
      .map((id, i) => `<li value="${i + 1}">${renderInline(footDefs.get(id) || "")}</li>`)
      .join("");
    blocks.push("<hr>");
    blocks.push(`<ol>${items}</ol>`);
  }
  if (!blocks.length) blocks.push("<p></p>");
  return blocks;
}

/**
 * Split HTML body fragments into chapters on h1/h2/h3, else ~CHUNK_MAX byte chunks.
 */
function splitChapters(html, fallbackTitle) {
  const blocks = String(html || "")
    .split(/\n(?=<)/)
    .map((s) => s.trim())
    .filter(Boolean);
  return splitChapterBlocks(blocks, fallbackTitle);
}

/** Same as splitChapters but takes already-separated top-level HTML blocks (never cuts inside a list/table). */
function splitChapterBlocks(blocks, fallbackTitle) {
  if (!blocks.length) {
    return [{ title: fallbackTitle || "Note", file: "ch-001.html", html: wrapChapterHtml("<p></p>", fallbackTitle) }];
  }

  const sections = [];
  let current = { title: fallbackTitle || "Note", parts: [] };

  const push = () => {
    if (!current.parts.length && sections.length) return;
    sections.push({ title: current.title, parts: current.parts.slice() });
  };

  for (const block of blocks) {
    const hm = /^<h([123])(?:\s[^>]*)?>([\s\S]*?)<\/h\1>$/i.exec(block);
    if (hm && current.parts.length) {
      push();
      current = { title: hm[2].replace(/<[^>]+>/g, "").trim() || fallbackTitle || "Note", parts: [block] };
    } else if (hm && !current.parts.length) {
      current.title = hm[2].replace(/<[^>]+>/g, "").trim() || current.title;
      current.parts.push(block);
    } else {
      current.parts.push(block);
    }
  }
  push();

  const chapters = [];
  for (const sec of sections) {
    let buf = [];
    let bufBytes = 0;
    const flushChunk = (title) => {
      if (!buf.length) return;
      const n = chapters.length + 1;
      const file = `ch-${String(n).padStart(3, "0")}.html`;
      const inner = buf.join("\n");
      chapters.push({ title, file, html: wrapChapterHtml(inner, title) });
      buf = [];
      bufBytes = 0;
    };
    for (const part of sec.parts) {
      const size = Buffer.byteLength(part, "utf8");
      if (bufBytes + size > CHUNK_MAX && buf.length) flushChunk(sec.title);
      buf.push(part);
      bufBytes += size;
    }
    flushChunk(sec.title);
  }
  if (!chapters.length) {
    chapters.push({
      title: fallbackTitle || "Note",
      file: "ch-001.html",
      html: wrapChapterHtml(blocks.join("\n"), fallbackTitle),
    });
  }
  return chapters;
}

function titleFromNote(notePath, md) {
  const body = stripFrontmatter(md);
  const m = /^#\s+(.+)$/m.exec(body);
  if (m) return m[1].trim();
  return path.basename(notePath, path.extname(notePath));
}

function noteIdFromPath(notePath) {
  const norm = path.resolve(String(notePath || "")).toLowerCase().replace(/\\/g, "/");
  return crypto.createHash("sha256").update(norm).digest("hex").slice(0, 12);
}

function contentHash(parts) {
  const h = crypto.createHash("sha256");
  for (const p of parts) h.update(String(p));
  return h.digest("hex");
}

function xmlLocalName(tag) {
  const m = /^<\/?([A-Za-z0-9_:-]+)/.exec(String(tag || ""));
  if (!m) return "";
  const full = m[1];
  const i = full.indexOf(":");
  return (i >= 0 ? full.slice(i + 1) : full).toLowerCase();
}

function xmlAttr(tag, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*([\"'])([\\s\\S]*?)\\1`, "i");
  const m = re.exec(String(tag || ""));
  return m ? m[2] : "";
}

function decodeXmlEntities(s) {
  return String(s || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, "&");
}

function zipPathJoin(baseDir, rel) {
  const base = String(baseDir || "").replace(/\\/g, "/").replace(/\/+$/, "");
  let p = String(rel || "").replace(/\\/g, "/");
  if (!p) return base;
  if (p.startsWith("/")) p = p.slice(1);
  const stack = base ? base.split("/").filter(Boolean) : [];
  for (const part of p.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") stack.pop();
    else stack.push(part);
  }
  return stack.join("/");
}

function zipDirOf(filePath) {
  const p = String(filePath || "").replace(/\\/g, "/");
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

/** Keep p/h1–h3/strong/em/ul/ol/li; drop images/scripts/styles/links/nav. */
function xhtmlToSimplifiedBlocks(xhtml) {
  let s = String(xhtml || "");
  s = s.replace(/<\?xml[\s\S]*?\?>/gi, "");
  s = s.replace(/<!DOCTYPE[\s\S]*?>/gi, "");
  s = s.replace(/<script\b[\s\S]*?<\/script>/gi, "");
  s = s.replace(/<style\b[\s\S]*?<\/style>/gi, "");
  s = s.replace(/<head\b[\s\S]*?<\/head>/gi, "");
  s = s.replace(/<!--[\s\S]*?-->/g, "");
  s = s.replace(/<img\b[^>]*>/gi, "");
  s = s.replace(/<\/?(?:svg|math|object|iframe|video|audio|source|nav|header|footer|aside)\b[^>]*>/gi, "");
  const body = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(s);
  if (body) s = body[1];

  const out = [];
  const tagRe = /<\/?([A-Za-z0-9_:-]+)(\s[^>]*)?>/g;
  let listTag = "";
  let listItems = [];
  let inlineBuf = "";
  let blockTag = "";

  const flushInline = () => {
    const t = inlineBuf.replace(/\s+/g, " ").trim();
    inlineBuf = "";
    return t;
  };
  const flushList = () => {
    if (!listTag || !listItems.length) {
      listTag = "";
      listItems = [];
      return;
    }
    out.push(`<${listTag}>${listItems.map((li) => `<li>${li}</li>`).join("")}</${listTag}>`);
    listTag = "";
    listItems = [];
  };
  const pushPara = (text) => {
    const t = String(text || "").trim();
    if (t) out.push(`<p>${t}</p>`);
  };

  let last = 0;
  let m;
  while ((m = tagRe.exec(s))) {
    inlineBuf += s.slice(last, m.index);
    last = m.index + m[0].length;
    const name = xmlLocalName(m[0]);
    const closing = m[0].startsWith("</");
    const selfClosing = /\/>$/.test(m[0]) || /^(br|hr|wbr|meta|link)$/i.test(name);

    if (name === "br") {
      inlineBuf += " ";
      continue;
    }
    if (name === "hr") continue;

    if (name === "a") {
      if (!closing && !selfClosing) {
        /* keep text */
      }
      continue;
    }
    if (name === "strong" || name === "b") {
      if (!closing) inlineBuf += "<strong>";
      else inlineBuf += "</strong>";
      continue;
    }
    if (name === "em" || name === "i") {
      if (!closing) inlineBuf += "<em>";
      else inlineBuf += "</em>";
      continue;
    }
    if (/^h[1-3]$/.test(name)) {
      if (!closing) {
        flushList();
        const pending = flushInline();
        if (pending && blockTag === "p") pushPara(pending);
        else if (pending) pushPara(pending);
        blockTag = name;
        inlineBuf = "";
      } else if (blockTag === name) {
        const t = flushInline();
        if (t) out.push(`<${name}>${t}</${name}>`);
        blockTag = "";
      }
      continue;
    }
    if (name === "p" || name === "div" || name === "section" || name === "article" || name === "blockquote") {
      if (!closing) {
        flushList();
        const pending = flushInline();
        if (pending) pushPara(pending);
        blockTag = "p";
      } else {
        const t = flushInline();
        if (t) pushPara(t);
        blockTag = "";
      }
      continue;
    }
    if (name === "ul" || name === "ol") {
      if (!closing) {
        const pending = flushInline();
        if (pending) pushPara(pending);
        flushList();
        listTag = name;
        listItems = [];
      } else {
        const t = flushInline();
        if (t && listTag) listItems.push(t);
        flushList();
      }
      continue;
    }
    if (name === "li") {
      if (!closing) {
        const t = flushInline();
        if (t && listTag) listItems.push(t);
        inlineBuf = "";
      } else {
        const t = flushInline();
        if (t) listItems.push(t);
      }
      continue;
    }
  }
  inlineBuf += s.slice(last);
  const rest = flushInline();
  if (rest) {
    if (listTag) listItems.push(rest);
    else pushPara(rest);
  }
  flushList();

  // Decode entities outside tags we inserted.
  return out
    .map((block) =>
      block.replace(/>([^<]+)</g, (_a, text) => `>${decodeXmlEntities(text)}<`).replace(/^([^<]+)$/g, (_, t) => decodeXmlEntities(t)),
    )
    .join("\n");
}

function parseOpfMeta(opfXml) {
  const titleM = /<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i.exec(opfXml) || /<title[^>]*>([\s\S]*?)<\/title>/i.exec(opfXml);
  const authorM =
    /<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i.exec(opfXml) || /<creator[^>]*>([\s\S]*?)<\/creator>/i.exec(opfXml);
  return {
    title: decodeXmlEntities((titleM && titleM[1]) || "").replace(/<[^>]+>/g, "").trim(),
    author: decodeXmlEntities((authorM && authorM[1]) || "").replace(/<[^>]+>/g, "").trim(),
  };
}

function parseOpfManifestAndSpine(opfXml) {
  const manifest = new Map();
  const manBlock = /<manifest\b[^>]*>([\s\S]*?)<\/manifest>/i.exec(opfXml);
  if (manBlock) {
    const itemRe = /<item\b[^>]*>/gi;
    let im;
    while ((im = itemRe.exec(manBlock[1]))) {
      const tag = im[0];
      const id = xmlAttr(tag, "id");
      const href = xmlAttr(tag, "href");
      const media = xmlAttr(tag, "media-type");
      if (id && href) manifest.set(id, { href: decodeXmlEntities(href), media });
    }
  }
  const spineIds = [];
  const spineBlock = /<spine\b[^>]*>([\s\S]*?)<\/spine>/i.exec(opfXml);
  if (spineBlock) {
    const ir = /<itemref\b[^>]*>/gi;
    let sm;
    while ((sm = ir.exec(spineBlock[1]))) {
      const idref = xmlAttr(sm[0], "idref");
      if (idref) spineIds.push(idref);
    }
  }
  return { manifest, spineIds };
}

function chapterTitleFromHtml(html, fallback) {
  const m = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(html) || /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!m) return fallback;
  return decodeXmlEntities(m[1].replace(/<[^>]+>/g, "")).trim() || fallback;
}

/**
 * Inspect a DRM-free EPUB: title, author, chapter titles (no write).
 * @returns {Promise<{ title: string, author: string, chapters: { title: string }[], encrypted: boolean }>}
 */
async function inspectEpub(epubPath) {
  const abs = path.resolve(String(epubPath || ""));
  if (!/\.epub$/i.test(abs)) throw new Error("Not an EPUB file.");
  if (!fs.existsSync(abs)) throw new Error("EPUB not found.");
  const buf = fs.readFileSync(abs);
  const zip = await JSZip.loadAsync(buf);
  if (zip.file("META-INF/encryption.xml")) {
    return { title: path.basename(abs, path.extname(abs)), author: "", chapters: [], encrypted: true };
  }
  const container = await zip.file("META-INF/container.xml")?.async("string");
  if (!container) throw new Error("Not a valid EPUB (missing container.xml).");
  const rootHref = xmlAttr(/<rootfile\b[^>]*>/i.exec(container)?.[0] || "", "full-path");
  if (!rootHref) throw new Error("Not a valid EPUB (no rootfile).");
  const opfPath = rootHref.replace(/\\/g, "/");
  const opfXml = await zip.file(opfPath)?.async("string");
  if (!opfXml) throw new Error("Not a valid EPUB (OPF missing).");
  const meta = parseOpfMeta(opfXml);
  const { manifest, spineIds } = parseOpfManifestAndSpine(opfXml);
  const opfDir = zipDirOf(opfPath);
  const chapters = [];
  for (const id of spineIds) {
    const item = manifest.get(id);
    if (!item) continue;
    const media = String(item.media || "").toLowerCase();
    if (media && !/html|xml|xhtml/.test(media) && !/\.x?html?$/i.test(item.href)) continue;
    const entryPath = zipPathJoin(opfDir, item.href.split("#")[0]);
    const raw = await zip.file(entryPath)?.async("string");
    if (!raw) continue;
    const title = chapterTitleFromHtml(raw, meta.title || path.basename(abs, ".epub"));
    chapters.push({ title });
  }
  return {
    title: meta.title || path.basename(abs, path.extname(abs)),
    author: meta.author || "",
    chapters,
    encrypted: false,
  };
}

/**
 * Build an in-memory Nook bundle from a DRM-free .epub.
 */
async function buildEpubBundle(epubPath) {
  const abs = path.resolve(String(epubPath || ""));
  if (!/\.epub$/i.test(abs)) throw new Error("Only EPUB books can use buildEpubBundle.");
  if (!fs.existsSync(abs)) throw new Error("EPUB not found.");
  const buf = fs.readFileSync(abs);
  const zip = await JSZip.loadAsync(buf);
  if (zip.file("META-INF/encryption.xml")) {
    throw new Error("This EPUB is DRM-protected. Only DRM-free books can go to the Nook from Kula.");
  }
  const container = await zip.file("META-INF/container.xml")?.async("string");
  if (!container) throw new Error("Not a valid EPUB (missing container.xml).");
  const rootHref = xmlAttr(/<rootfile\b[^>]*>/i.exec(container)?.[0] || "", "full-path");
  if (!rootHref) throw new Error("Not a valid EPUB (no rootfile).");
  const opfPath = rootHref.replace(/\\/g, "/");
  const opfXml = await zip.file(opfPath)?.async("string");
  if (!opfXml) throw new Error("Not a valid EPUB (OPF missing).");
  const metaInfo = parseOpfMeta(opfXml);
  const title = metaInfo.title || path.basename(abs, path.extname(abs));
  const author = metaInfo.author || "";
  const { manifest, spineIds } = parseOpfManifestAndSpine(opfXml);
  const opfDir = zipDirOf(opfPath);

  const blockChunks = [];
  for (const id of spineIds) {
    const item = manifest.get(id);
    if (!item) continue;
    const media = String(item.media || "").toLowerCase();
    if (media && !/html|xml|xhtml/.test(media) && !/\.x?html?$/i.test(item.href)) continue;
    const entryPath = zipPathJoin(opfDir, item.href.split("#")[0]);
    const raw = await zip.file(entryPath)?.async("string");
    if (!raw) continue;
    const simplified = xhtmlToSimplifiedBlocks(raw);
    if (simplified.trim()) blockChunks.push(simplified);
  }
  if (!blockChunks.length) throw new Error("This EPUB has no readable chapters.");

  const chapters = [];
  for (const chunk of blockChunks) {
    const partTitle = chapterTitleFromHtml(chunk, title);
    const split = splitChapters(chunk, partTitle);
    for (const ch of split) chapters.push(ch);
  }
  // Re-number files sequentially after merging spine items.
  const renumbered = chapters.map((ch, i) => ({
    title: ch.title,
    file: `ch-${String(i + 1).padStart(3, "0")}.html`,
    html: ch.html,
  }));

  const id = noteIdFromPath(abs);
  const hash = contentHash([title, author, ...renumbered.map((c) => c.html)]);
  const updated = new Date().toISOString();
  const meta = {
    id,
    title,
    author,
    type: "book",
    sourcePath: abs,
    contentHash: hash,
    updated,
    chapters: renumbered.map((c) => ({ file: c.file, title: c.title })),
  };
  return { id, meta, chapters: renumbered, hash, title };
}

/**
 * Best-effort mermaid → PNG via a hidden BrowserWindow (Electron only).
 * Returns Buffer or null (caller falls back to <pre>).
 */
async function renderMermaidPng(source) {
  const code = String(source || "").trim();
  if (!code) return null;
  let BrowserWindow;
  let app;
  try {
    ({ BrowserWindow, app } = require("electron"));
    if (!app || !BrowserWindow) return null;
    if (!app.isReady()) await app.whenReady();
  } catch {
    return null;
  }
  const mermaidPath = path.join(__dirname, "..", "libs", "mermaid", "mermaid.esm.min.mjs");
  if (!fs.existsSync(mermaidPath)) return null;
  const win = new BrowserWindow({
    show: false,
    width: 640,
    height: 480,
    webPreferences: { offscreen: true, nodeIntegration: false, contextIsolation: true },
  });
  try {
    const html = `<!DOCTYPE html><html><body style="margin:0;background:#fff">
<div id="d" style="padding:8px;color:#000"></div>
<script type="module">
import mermaid from ${JSON.stringify(pathToFileURL(mermaidPath).href)};
mermaid.initialize({ startOnLoad: false, theme: "neutral", securityLevel: "strict" });
const src = ${JSON.stringify(code)};
const { svg } = await mermaid.render("m1", src);
document.getElementById("d").innerHTML = svg;
window.__done = true;
</script></body></html>`;
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    for (let i = 0; i < 40; i++) {
      const done = await win.webContents.executeJavaScript("window.__done === true").catch(() => false);
      if (done) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    await new Promise((r) => setTimeout(r, 150));
    const img = await win.webContents.capturePage();
    const png = img?.toPNG?.();
    return png && png.length ? png : null;
  } catch {
    return null;
  } finally {
    try {
      win.destroy();
    } catch {
      /* ignore */
    }
  }
}

function pathToFileURL(p) {
  const { pathToFileURL: toUrl } = require("node:url");
  return toUrl(p);
}

async function finalizeMermaidAssets(assets) {
  if (!assets?.length) return;
  for (const a of assets) {
    if (!a.mermaid) continue;
    const png = await renderMermaidPng(a.mermaid);
    if (png) {
      a.data = png;
    } else {
      a.failed = true;
    }
  }
}

/** Patch HTML: replace failed diagram imgs with <pre> of mermaid source. */
function applyMermaidFallbacks(html, assets) {
  let out = String(html || "");
  for (const a of assets || []) {
    if (!a.failed || !a.mermaid) continue;
    const imgTag = `<p class="diagram"><img src="${a.file}" alt="diagram"></p>`;
    const pre = `<pre>${escapeHtml(a.mermaid)}</pre>`;
    out = out.split(imgTag).join(pre);
  }
  return out;
}

/** Build an in-memory Nook bundle from a .md file path (single note). */
async function buildNoteBundle(notePath, { followLinks = true } = {}) {
  let notePaths = [notePath];
  if (followLinks) {
    // Include notes this one links to (2 hops) so wikilinks work on the Nook, not just the root file.
    try {
      const { collectBundle } = require("./exportBundle.cjs");
      const plan = await collectBundle(notePath, { includeFiles: false });
      const found = plan.files.filter((f) => f.kind === "note" && f.abs).map((f) => f.abs);
      if (found.length) notePaths = found;
    } catch {
      /* fall back to the single note */
    }
  }
  return buildNoteBundleFromPaths({
    rootPath: notePath,
    notePaths,
  });
}

const IMG_MAX_W = 560;
const IMG_SKIP_DIRS = new Set(["node_modules", ".git", ".obsidian", ".trash", "_Quarantine"]);

/** basename(lowercase) → absolute path for pictures under the vault (capped walk, built once per bundle). */
function indexVaultImages(root, cap = 40000) {
  const out = new Map();
  let seen = 0;
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (seen++ > cap) return;
      if (e.isDirectory()) {
        if (!IMG_SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name));
      } else if (/\.(png|jpe?g|gif|webp|bmp)$/i.test(e.name)) {
        const k = e.name.toLowerCase();
        if (!out.has(k)) out.set(k, path.join(dir, e.name));
      }
    }
  };
  walk(root);
  return out;
}

/**
 * Picture → e-ink-sized grayscale PNG (max 560px wide). Uses Electron's nativeImage when
 * available, otherwise `sharp` (so plain-node/CLI builds still get pictures). Null on failure.
 */
async function picturePng(file) {
  try {
    const { nativeImage } = require("electron");
    if (nativeImage?.createFromPath) {
      let img = nativeImage.createFromPath(file);
      if (img && !img.isEmpty()) {
        const { width } = img.getSize();
        if (width > IMG_MAX_W) img = img.resize({ width: IMG_MAX_W, quality: "good" });
        const png = img.toPNG();
        if (png && png.length) return png;
      }
    }
  } catch {
    /* not in Electron — try sharp */
  }
  try {
    const sharp = require("sharp");
    const png = await sharp(file)
      .flatten({ background: "#ffffff" })
      .resize({ width: IMG_MAX_W, withoutEnlargement: true })
      .grayscale()
      .png()
      .toBuffer();
    return png && png.length ? png : null;
  } catch {
    return null;
  }
}

/**
 * Build one Library item from a root note + included linked notes.
 * Wikilinks to included notes become kula-note:<id> hrefs; others stay plain text.
 */
async function findImageRoot(rootAbs) {
  try {
    const { findVaultRoot } = require("./studyFiles.cjs");
    return (await findVaultRoot(rootAbs)) || path.dirname(rootAbs);
  } catch {
    return path.dirname(rootAbs);
  }
}

async function buildNoteBundleFromPaths({ rootPath, notePaths } = {}) {
  const rootAbs = path.resolve(String(rootPath || ""));
  if (!/\.md$/i.test(rootAbs)) throw new Error("Only Markdown notes can use buildNoteBundle.");
  if (!fs.existsSync(rootAbs)) throw new Error("Note not found.");

  const seen = new Set();
  const ordered = [];
  const addPath = (p) => {
    const abs = path.resolve(String(p || ""));
    if (!abs || !/\.md$/i.test(abs) || !fs.existsSync(abs)) return;
    const key = abs.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    ordered.push(abs);
  };
  addPath(rootAbs);
  for (const p of notePaths || []) addPath(p);
  if (!ordered.length) throw new Error("No notes to send.");

  const idByStem = {};
  const idByPath = {};
  for (const abs of ordered) {
    const id = noteIdFromPath(abs);
    const stem = path.basename(abs, path.extname(abs)).toLowerCase();
    idByStem[stem] = id;
    idByPath[abs.toLowerCase()] = id;
  }
  const linkHrefByStem = {};
  for (const [stem, id] of Object.entries(idByStem)) {
    linkHrefByStem[stem] = `kula-note:${id}`;
  }

  const assets = [];
  const allChapters = [];
  const noteStarts = {};
  const noteList = [];
  const imageRefs = [];
  const imageAssets = [];
  let vaultImages = null;
  const noteTextByStem = {};
  for (const abs of ordered) {
    try {
      noteTextByStem[path.basename(abs, path.extname(abs)).toLowerCase()] = fs.readFileSync(abs, "utf8");
    } catch {
      /* unreadable note: skip its embed */
    }
  }
  const rootMd = fs.readFileSync(rootAbs, "utf8");
  const title = titleFromNote(rootAbs, rootMd);

  for (const abs of ordered) {
    const md = abs === rootAbs ? rootMd : fs.readFileSync(abs, "utf8");
    const noteTitle = titleFromNote(abs, md);
    const noteId = idByPath[abs.toLowerCase()];
    noteStarts[noteId] = allChapters.length;
    let parts;
    try {
      const firstRef = imageRefs.length;
      const blocks = await mdToNookBlocks(md, { linkHrefByStem, assets, imageRefs, noteTextByStem });
      for (const r of imageRefs.slice(firstRef)) {
        let ref = r.ref;
        try { ref = decodeURIComponent(ref); } catch { /* raw */ }
        let hit = path.resolve(path.dirname(abs), ref);
        if (!fs.existsSync(hit)) {
          if (!vaultImages) vaultImages = indexVaultImages(await findImageRoot(rootAbs));
          hit = vaultImages.get((ref.split(/[/\\]/).pop() || ref).toLowerCase()) || "";
        }
        const png = hit ? await picturePng(hit) : null;
        if (png) imageAssets.push({ file: r.file, data: png });
        else r.failed = true;
      }
      parts = splitChapterBlocks(blocks, noteTitle);
    } catch {
      const simplified = mdToSimplifiedHtml(md, { linkHrefByStem, assets });
      parts = splitChapters(simplified, noteTitle);
    }
    noteList.push({ id: noteId, title: noteTitle, start: allChapters.length });
    if (abs !== rootAbs && parts.length) {
      // Mark the first chapter of a linked note with the note title if needed
      if (!parts[0].title || parts[0].title === noteTitle) {
        /* keep */
      }
    }
    for (const ch of parts) allChapters.push(ch);
  }

  await finalizeMermaidAssets(assets);
  const goodAssets = assets.filter((a) => a.data && !a.failed).concat(imageAssets);
  for (const ch of allChapters) {
    ch.html = applyMermaidFallbacks(ch.html, assets);
    for (const r of imageRefs) {
      if (!r.failed) continue;
      const tag = `<p class="diagram"><img src="${r.file}" alt="${escapeHtml(r.alt || "picture")}"></p>`;
      ch.html = ch.html.split(tag).join(`<p><em>[picture: ${escapeHtml(r.alt || r.ref)}]</em></p>`);
    }
  }

  // Renumber chapter files sequentially across the whole pack
  const renumbered = allChapters.map((ch, i) => ({
    title: ch.title,
    file: `ch-${String(i + 1).padStart(3, "0")}.html`,
    html: ch.html,
  }));

  const id = noteIdFromPath(rootAbs);
  const linked = Math.max(0, ordered.length - 1);
  const displayTitle = linked > 0 ? `${title} (+${linked})` : title;
  const hash = contentHash([
    displayTitle,
    ...renumbered.map((c) => c.html),
    ...goodAssets.map((a) => a.file + (a.data ? a.data.length : 0)),
  ]);
  const updated = new Date().toISOString();
  const meta = {
    id,
    title: displayTitle,
    author: "",
    type: "note",
    sourcePath: rootAbs,
    contentHash: hash,
    updated,
    noteIds: noteStarts,
    notes: noteList,
    includedNotes: ordered,
    chapters: renumbered.map((c) => ({ file: c.file, title: c.title })),
  };
  return { id, meta, chapters: renumbered, hash, title: displayTitle, assets: goodAssets };
}

/** Build a Nook bundle from .md or .epub. */
async function buildBundleFromPath(filePath) {
  const abs = path.resolve(String(filePath || ""));
  if (/\.epub$/i.test(abs)) return buildEpubBundle(abs);
  if (/\.md$/i.test(abs)) return buildNoteBundle(abs);
  throw new Error("Only Markdown notes and DRM-free EPUBs can go to the Nook.");
}

function readJsonSafe(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

/** 5×7 uppercase glyphs for e-ink cover titles (row strings of 0/1). */
const COVER_FONT = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01110"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  J: ["00111", "00010", "00010", "00010", "00010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10001", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10001", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["01110", "10000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00001", "01110"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  "'": ["00100", "00100", "01000", "00000", "00000", "00000", "00000"],
  ":": ["00000", "01100", "01100", "00000", "01100", "01100", "00000"],
  "/": ["00001", "00010", "00100", "01000", "10000", "10000", "10000"],
  "&": ["01100", "10010", "10100", "01000", "10101", "10010", "01101"],
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunkFixed(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

/**
 * Write a small high-contrast cover.png (120×160) with a title + type label.
 * Pure Node (zlib) — no sharp/jimp. Good enough for e-ink Library thumbs.
 */
function writeTitleCoverPng(filePath, title, typeLabel = "Note") {
  const W = 120;
  const H = 160;
  const pixels = Buffer.alloc(W * H, 255); // grayscale white
  const set = (x, y, v) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    pixels[y * W + x] = v;
  };
  // Border
  for (let x = 0; x < W; x++) {
    set(x, 0, 0);
    set(x, 1, 0);
    set(x, H - 1, 0);
    set(x, H - 2, 0);
  }
  for (let y = 0; y < H; y++) {
    set(0, y, 0);
    set(1, y, 0);
    set(W - 1, y, 0);
    set(W - 2, y, 0);
  }
  // Type strip at top
  const type = String(typeLabel || "Note").toUpperCase().slice(0, 8);
  drawCoverText(pixels, W, H, type, 8, 10, 1);
  for (let x = 4; x < W - 4; x++) set(x, 22, 0);

  const words = String(title || "Untitled")
    .toUpperCase()
    .replace(/[^A-Z0-9 \-.'/&:]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  let lines = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length > 14) {
      if (cur) lines.push(cur);
      cur = w.length > 14 ? w.slice(0, 14) : w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  lines = lines.slice(0, 6);
  let y = 36;
  for (const line of lines) {
    drawCoverText(pixels, W, H, line, 8, y, 1);
    y += 16;
  }

  // Greyscale PNG: filter none + raw bytes
  const raw = Buffer.alloc((W + 1) * H);
  for (let row = 0; row < H; row++) {
    raw[row * (W + 1)] = 0;
    pixels.copy(raw, row * (W + 1) + 1, row * W, row * W + W);
  }
  const compressed = zlib.deflateSync(raw);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunkFixed("IHDR", ihdr),
    pngChunkFixed("IDAT", compressed),
    pngChunkFixed("IEND", Buffer.alloc(0)),
  ]);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, png);
  return filePath;
}

function drawCoverText(pixels, W, H, text, x0, y0, scale) {
  const set = (x, y, v) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    pixels[y * W + x] = v;
  };
  let x = x0;
  for (const ch of String(text || "")) {
    const glyph = COVER_FONT[ch] || COVER_FONT["-"] || ["11111", "10001", "10001", "10001", "10001", "10001", "11111"];
    for (let row = 0; row < 7; row++) {
      const bits = glyph[row] || "00000";
      for (let col = 0; col < 5; col++) {
        if (bits[col] === "1") {
          for (let sy = 0; sy < scale; sy++) {
            for (let sx = 0; sx < scale; sx++) set(x + col * scale + sx, y0 + row * scale + sy, 0);
          }
        }
      }
    }
    x += 6 * scale;
    if (x > W - 10) break;
  }
}

function ensureCoverPng(itemDir, title, type) {
  const cover = path.join(itemDir, "cover.png");
  const label = type === "book" ? "Book" : "Note";
  writeTitleCoverPng(cover, title || "Untitled", label);
  return cover;
}

/**
 * Write/replace one item under kulaRoot and merge index.json.
 * Returns { path, folder, id, title, hash, unchanged }.
 */
function writeBundleToKulaRoot(kulaRoot, bundle) {
  const root = path.resolve(String(kulaRoot || ""));
  if (!root) throw new Error("No Nook Library folder.");
  fs.mkdirSync(root, { recursive: true });
  const folder = bundle.id;
  const itemDir = path.join(root, folder);
  const indexPath = path.join(root, INDEX_FILE);
  const index = readJsonSafe(indexPath, { version: 1, items: [] });
  if (!Array.isArray(index.items)) index.items = [];

  const type = bundle.meta?.type === "book" ? "book" : "note";
  const existing = index.items.find((it) => it && it.id === bundle.id);
  if (existing && existing.hash === bundle.hash && fs.existsSync(path.join(itemDir, "meta.json"))) {
    if (!fs.existsSync(path.join(itemDir, "cover.png"))) {
      ensureCoverPng(itemDir, bundle.title, type);
    }
    return { path: itemDir, folder, id: bundle.id, title: bundle.title, hash: bundle.hash, unchanged: true };
  }

  fs.mkdirSync(itemDir, { recursive: true });
  for (const name of fs.readdirSync(itemDir)) {
    if (
      /^ch-\d+\.html$/i.test(name) ||
      /^(diag|img)-\d+\.png$/i.test(name) ||
      name === "meta.json" ||
      name === "cover.png"
    ) {
      try {
        fs.unlinkSync(path.join(itemDir, name));
      } catch {
        /* keep going */
      }
    }
  }
  writeJson(path.join(itemDir, "meta.json"), bundle.meta);
  for (const ch of bundle.chapters) {
    fs.writeFileSync(path.join(itemDir, ch.file), ch.html, "utf8");
  }
  for (const asset of bundle.assets || []) {
    if (asset?.file && asset.data) {
      fs.writeFileSync(path.join(itemDir, asset.file), asset.data);
    }
  }
  ensureCoverPng(itemDir, bundle.title, type);

  const entry = {
    id: bundle.id,
    title: bundle.title,
    type,
    hash: bundle.hash,
    updated: bundle.meta.updated,
    folder,
  };
  index.items = index.items.filter((it) => it && it.id !== bundle.id);
  index.items.push(entry);
  index.items.sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""), undefined, { sensitivity: "base" }));
  index.version = 1;
  index.updated = bundle.meta.updated;
  writeJson(indexPath, index);

  return { path: itemDir, folder, id: bundle.id, title: bundle.title, hash: bundle.hash, unchanged: false };
}

function settingsPath(userDataDir) {
  if (userDataDir) return path.join(userDataDir, SETTINGS_FILE);
  try {
    const { app } = require("electron");
    if (app?.getPath) return path.join(app.getPath("userData"), SETTINGS_FILE);
  } catch {
    /* node tests without Electron */
  }
  return path.join(require("node:os").tmpdir(), SETTINGS_FILE);
}

function resolveUserDataDir(userDataDir) {
  if (userDataDir) return userDataDir;
  try {
    const { app } = require("electron");
    if (app?.getPath) return app.getPath("userData");
  } catch {
    /* node tests without Electron */
  }
  return os.tmpdir();
}

/** Always-on PC-side library mirror that the LAN server exposes to the Nook. */
function localLibraryRoot(userDataDir) {
  const root = path.join(resolveUserDataDir(userDataDir), LOCAL_LIBRARY_DIR);
  fs.mkdirSync(root, { recursive: true });
  const indexPath = path.join(root, INDEX_FILE);
  if (!fs.existsSync(indexPath)) {
    writeJson(indexPath, { version: 1, items: [], updated: new Date().toISOString() });
  }
  return root;
}

function findAdbExe() {
  const exe = process.platform === "win32" ? "adb.exe" : "adb";
  const candidates = [
    process.env.ANDROID_ADB,
    process.env.ANDROID_HOME && path.join(process.env.ANDROID_HOME, "platform-tools", exe),
    process.env.ANDROID_SDK_ROOT && path.join(process.env.ANDROID_SDK_ROOT, "platform-tools", exe),
    path.join(os.homedir(), "Downloads", "Nook-Root", "platform-tools", exe),
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {
      /* skip */
    }
  }
  return exe;
}

/** Async (never blocks Electron's main thread): resolves { status, stdout, stderr } like spawnSync. */
function adbRun(args, { timeout = 120000 } = {}) {
  const { execFile } = require("node:child_process");
  return new Promise((resolve) => {
    try {
      execFile(
        findAdbExe(),
        args,
        { encoding: "utf8", windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 },
        (err, stdout, stderr) => {
          const status = err ? (typeof err.code === "number" ? err.code : 1) : 0;
          resolve({ status, stdout: stdout || "", stderr: stderr || (err ? String(err.message || err) : "") });
        },
      );
    } catch (err) {
      resolve({ status: 1, stdout: "", stderr: String(err?.message || err) });
    }
  });
}

async function adbDeviceSerial() {
  const r = await adbRun(["devices"], { timeout: 15000 });
  if (r.status !== 0) return "";
  for (const line of String(r.stdout || "").split(/\r?\n/).slice(1)) {
    const m = line.match(/^(\S+)\s+device\s*$/);
    if (m) return m[1];
  }
  return "";
}

/** Best-effort app uid from packages.xml (rooted Nook). */
async function adbAppUid() {
  const r = await adbRun([
    "shell",
    `grep -o 'name="${ADB_PACKAGE}"[^>]*userId="[0-9]*"' /data/system/packages.xml 2>/dev/null | head -1`,
  ]);
  const m = String(r.stdout || "").match(/userId="(\d+)"/);
  return m ? m[1] : "10004";
}

/**
 * Push a local Kula library folder into the app’s private files dir so the Nook
 * can read it while USB mass-storage has My Files mounted on the PC.
 */
async function adbPushLibrary(localRoot) {
  const src = path.resolve(String(localRoot || ""));
  if (!src || !fs.existsSync(src)) return { ok: false, error: "No local library to push." };
  if (!(await adbDeviceSerial())) return { ok: false, error: "Nook not on ADB." };
  await adbRun(["shell", "mkdir", "/data/data/com.rohanw.kulanook/files"]);
  await adbRun(["shell", "mkdir", ADB_REMOTE_KULA]);
  // WebView needs these before Reader opens; ADB pushes often leave them missing.
  await adbRun(["shell", "mkdir", "/data/data/com.rohanw.kulanook/databases"]);
  await adbRun(["shell", "mkdir", "/data/data/com.rohanw.kulanook/cache"]);
  // Trailing "/." pushes contents into the remote folder (not a nested Kula/Kula).
  const push = await adbRun(["push", `${src}${path.sep}.`, ADB_REMOTE_KULA], { timeout: 300000 });
  if (push.status !== 0) {
    const err = String(push.stderr || push.stdout || "adb push failed").trim();
    return { ok: false, error: err || "adb push failed" };
  }
  const uid = await adbAppUid();
  // NST toolbox chown has no -R; busybox does. Own the whole app data dir so
  // WebView can create webview.db (chowning only files/ left databases broken).
  await adbRun(["shell", `busybox chown -R ${uid}.${uid} /data/data/com.rohanw.kulanook`]);
  return { ok: true, remote: ADB_REMOTE_KULA, uid };
}

/** Random per-install pairing token. Reaches the Nook via lan-token.txt in the library (USB/ADB push). */
const LAN_TOKEN_FILE = "lan-token.txt";

function newLanToken() {
  return crypto.randomBytes(16).toString("hex");
}

function ensurePairingToken(userDataDir) {
  const settings = getSettings(userDataDir);
  let token = String(settings.lanToken || "");
  // Older builds used a fixed, guessable "kula" token; replace it.
  if (token.length < 16) {
    token = newLanToken();
    setSettings({ lanToken: token, lanPort: settings.lanPort || LAN_DEFAULT_PORT }, userDataDir);
  } else if (!settings.lanPort) {
    setSettings({ lanPort: LAN_DEFAULT_PORT }, userDataDir);
  }
  return token;
}

/** Keep the library mirror's token file in step so the next USB/ADB push carries it to the Nook. */
function writeLanTokenFile(root, token) {
  try {
    const file = path.join(root, LAN_TOKEN_FILE);
    if (!fs.existsSync(file) || fs.readFileSync(file, "utf8").trim() !== token) {
      fs.writeFileSync(file, token, "utf8");
    }
  } catch {
    /* best effort */
  }
}

async function ensureLanServing(userDataDir) {
  const settings = getSettings(userDataDir);
  if (settings.lanEnabled === false) {
    stopLanServer();
    return { ...getLanStatus(), enabled: false };
  }
  const root = localLibraryRoot(userDataDir);
  const token = ensurePairingToken(userDataDir);
  writeLanTokenFile(root, token);
  const port = Number(settings.lanPort) > 0 ? Number(settings.lanPort) : LAN_DEFAULT_PORT;
  try {
    const status = await startLanServer({ root, port, token });
    return { ...status, enabled: true };
  } catch (error) {
    return {
      ...getLanStatus(),
      enabled: true,
      error: error?.message || String(error),
    };
  }
}

/** Items whose content on the USB root differs from (or is missing from) the Wi-Fi mirror. */
function planMirrorSync(mirror, dest) {
  const mirrorIndex = readJsonSafe(path.join(mirror, INDEX_FILE), { version: 1, items: [] });
  const items = Array.isArray(mirrorIndex.items) ? mirrorIndex.items : [];
  const todo = [];
  for (const it of items) {
    const folder = it?.folder || it?.id;
    if (!folder) continue;
    const srcDir = path.join(mirror, folder);
    const dstDir = path.join(dest, folder);
    if (!fs.existsSync(srcDir)) continue;
    const dstMeta = path.join(dstDir, "meta.json");
    const srcHash = it.hash || "";
    if (srcHash && fs.existsSync(dstMeta)) {
      try {
        const meta = JSON.parse(fs.readFileSync(dstMeta, "utf8"));
        if (meta.contentHash === srcHash || meta.hash === srcHash) continue;
      } catch {
        /* rewrite */
      }
    }
    todo.push({ title: it?.title || folder, srcDir, dstDir, existed: fs.existsSync(dstMeta) });
  }
  return { mirrorIndex, todo };
}

function friendlyCopyError(error) {
  return error?.code === "EROFS" || error?.code === "EACCES" || error?.code === "EPERM"
    ? "the Nook drive isn’t writable"
    : error?.message || "copy failed";
}

function copyExtrasSync(mirror, dest) {
  for (const extra of ["sleep.png", "sleep-info.json", LAN_TOKEN_FILE]) {
    const from = path.join(mirror, extra);
    if (fs.existsSync(from)) {
      try {
        fs.copyFileSync(from, path.join(dest, extra));
      } catch {
        /* optional */
      }
    }
  }
}

/**
 * Copy changed items from the Wi-Fi mirror onto a plugged-in USB Kula root.
 * Preserves Nook-written state.json files. Blocks the thread: the background watcher uses the async
 * version below; this one is for the “Copy to Nook now” button and tests.
 */
function syncMirrorToUsb(usbRoot, userDataDir) {
  const mirror = localLibraryRoot(userDataDir);
  const dest = path.resolve(String(usbRoot || ""));
  if (!dest || !fs.existsSync(dest)) return { copied: 0 };
  const { mirrorIndex, todo } = planMirrorSync(mirror, dest);
  let copied = 0;
  const newItems = [];
  const updatedItems = [];
  const errors = [];
  for (const t of todo) {
    try {
      fs.mkdirSync(t.dstDir, { recursive: true });
      for (const name of fs.readdirSync(t.srcDir)) {
        if (name === "state.json") continue;
        const from = path.join(t.srcDir, name);
        if (!fs.statSync(from).isFile()) continue;
        fs.copyFileSync(from, path.join(t.dstDir, name));
      }
    } catch (error) {
      errors.push({ title: t.title, message: friendlyCopyError(error) });
      continue;
    }
    copied += 1;
    (t.existed ? updatedItems : newItems).push(t.title);
  }
  try {
    writeJson(path.join(dest, INDEX_FILE), mirrorIndex);
  } catch (error) {
    errors.push({ title: "", message: error?.message || "could not write the Nook index" });
  }
  copyExtrasSync(mirror, dest);
  return { copied, kulaRoot: dest, newItems, updatedItems, errors };
}

const yieldToUi = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Same result as syncMirrorToUsb, but copies with async fs calls and yields between files so the
 * window stays responsive even when the Nook's drive is slow. onProgress({ done, total, title }).
 */
async function syncMirrorToUsbAsync(usbRoot, userDataDir, { onProgress } = {}) {
  const mirror = localLibraryRoot(userDataDir);
  const dest = path.resolve(String(usbRoot || ""));
  if (!dest || !fs.existsSync(dest)) return { copied: 0 };
  const { mirrorIndex, todo } = planMirrorSync(mirror, dest);
  let copied = 0;
  const newItems = [];
  const updatedItems = [];
  const errors = [];
  const fsp = fs.promises;
  for (let i = 0; i < todo.length; i++) {
    const t = todo[i];
    onProgress?.({ done: i, total: todo.length, title: t.title });
    try {
      await fsp.mkdir(t.dstDir, { recursive: true });
      for (const name of await fsp.readdir(t.srcDir)) {
        if (name === "state.json") continue;
        const from = path.join(t.srcDir, name);
        if (!(await fsp.stat(from)).isFile()) continue;
        await fsp.copyFile(from, path.join(t.dstDir, name));
      }
    } catch (error) {
      errors.push({ title: t.title, message: friendlyCopyError(error) });
      continue;
    }
    copied += 1;
    (t.existed ? updatedItems : newItems).push(t.title);
    await yieldToUi();
  }
  try {
    writeJson(path.join(dest, INDEX_FILE), mirrorIndex);
  } catch (error) {
    errors.push({ title: "", message: error?.message || "could not write the Nook index" });
  }
  copyExtrasSync(mirror, dest);
  return { copied, kulaRoot: dest, newItems, updatedItems, errors };
}

function getSettings(userDataDir) {
  return readJsonSafe(settingsPath(userDataDir), {
    kulaRoot: "",
    lastCopyAt: "",
    sleepMode: "picture", // picture | info
    lanPort: LAN_DEFAULT_PORT,
    lanToken: "",
    lanEnabled: true,
  });
}

function setSettings(patch, userDataDir) {
  const next = { ...getSettings(userDataDir), ...(patch || {}) };
  writeJson(settingsPath(userDataDir), next);
  return next;
}

/** Read index.json from the remembered (or given) Kula Library root. */
function listLibraryItems(kulaRoot) {
  const root = path.resolve(String(kulaRoot || getSettings().kulaRoot || ""));
  if (!root || !fs.existsSync(root)) {
    return { kulaRoot: root || "", items: [], exists: false };
  }
  const index = readJsonSafe(path.join(root, INDEX_FILE), { version: 1, items: [] });
  const items = Array.isArray(index.items) ? index.items : [];
  return {
    kulaRoot: root,
    exists: true,
    updated: index.updated || "",
    items: items.map((it) => ({
      id: it?.id || "",
      title: it?.title || it?.id || "",
      type: it?.type || "note",
      folder: it?.folder || it?.id || "",
      hash: it?.hash || "",
      updated: it?.updated || "",
    })),
    sleepImage: fs.existsSync(path.join(root, "sleep.png")),
    sleepInfo: fs.existsSync(path.join(root, "sleep-info.json")),
  };
}

/**
 * Copy/resize an image to Kula/sleep.png (grayscale-ish via Electron nativeImage).
 * Clears sleep-info.json so the Nook prefers the picture.
 */
async function setSleepPicture(imagePath, { getWindow, kulaRoot } = {}) {
  const { nativeImage, dialog } = require("electron");
  let root = kulaRoot || getSettings().kulaRoot || "";
  if (!root || !fs.existsSync(root)) {
    root = await pickKulaRoot(getWindow);
  }
  if (!root) return null;

  let src = imagePath ? path.resolve(String(imagePath)) : "";
  if (!src || !fs.existsSync(src)) {
    const win = getWindow?.();
    const opts = {
      title: "Choose a sleep picture",
      properties: ["openFile"],
      filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif"] }],
    };
    const pick = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (pick.canceled || !pick.filePaths?.[0]) return null;
    src = pick.filePaths[0];
  }

  let img = nativeImage.createFromPath(src);
  if (img.isEmpty()) throw new Error("Could not read that image.");
  const size = img.getSize();
  const maxW = 800;
  const maxH = 1000;
  if (size.width > maxW || size.height > maxH) {
    const scale = Math.min(maxW / size.width, maxH / size.height);
    img = img.resize({
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)),
      quality: "best",
    });
  }
  const out = path.join(root, "sleep.png");
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(out, img.toPNG());
  try {
    fs.unlinkSync(path.join(root, "sleep-info.json"));
  } catch {
    /* optional */
  }
  setSettings({ kulaRoot: root, sleepMode: "picture", lastSleepAt: new Date().toISOString() });
  return { kulaRoot: root, path: out, mode: "picture" };
}

/**
 * Write sleep-info.json for the Nook info-board sleep face.
 * @param {{ title?: string, continueTitle?: string, progress?: string, quote?: string, date?: string }} fields
 */
async function setSleepInfoBoard(fields = {}, { getWindow, kulaRoot } = {}) {
  let root = kulaRoot || getSettings().kulaRoot || "";
  if (!root || !fs.existsSync(root)) {
    root = await pickKulaRoot(getWindow);
  }
  if (!root) return null;

  const lib = listLibraryItems(root);
  let continueTitle = fields.continueTitle || "";
  let progress = fields.progress || "";
  if (!continueTitle && lib.items.length) {
    continueTitle = lib.items[0].title;
  }
  const payload = {
    title: fields.title || "Kula",
    continueTitle,
    progress,
    quote: fields.quote || "",
    date: fields.date || new Date().toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }),
    updated: new Date().toISOString(),
  };
  fs.mkdirSync(root, { recursive: true });
  writeJson(path.join(root, "sleep-info.json"), payload);
  // Prefer info board over a stale picture when Rohan chooses this mode.
  try {
    fs.unlinkSync(path.join(root, "sleep.png"));
  } catch {
    /* optional */
  }
  setSettings({ kulaRoot: root, sleepMode: "info", lastSleepAt: new Date().toISOString() });
  return { kulaRoot: root, mode: "info", info: payload };
}

/**
 * Ensure kulaRoot points at a folder named Kula (create under the picked parent if needed).
 * If the user picks `E:\My Files`, we use `E:\My Files\Kula`.
 * If they already pick `…\Kula`, keep it.
 */
function resolveKulaRoot(picked) {
  const abs = path.resolve(String(picked || ""));
  if (!abs) return "";
  if (path.basename(abs).toLowerCase() === KULA_FOLDER_NAME.toLowerCase()) return abs;
  return path.join(abs, KULA_FOLDER_NAME);
}

/**
 * Auto-find a plugged-in Nook Library folder (Windows): `<drive>:\My Files\Kula`.
 * Prefers a drive that already has `My Files` (stock Nook mount).
 */
function findMountedNookKulaRoot() {
  if (process.platform !== "win32") {
    const remembered = getSettings().kulaRoot;
    return remembered && fs.existsSync(remembered) ? remembered : "";
  }
  const hits = [];
  for (let i = 0; i < 26; i++) {
    const letter = String.fromCharCode(65 + i);
    const myFiles = `${letter}:\\My Files`;
    const kula = path.join(myFiles, KULA_FOLDER_NAME);
    try {
      if (fs.existsSync(kula) && fs.statSync(kula).isDirectory()) {
        hits.push({ root: kula, score: 2 });
        continue;
      }
      if (fs.existsSync(myFiles) && fs.statSync(myFiles).isDirectory()) {
        hits.push({ root: kula, score: 1 });
      }
    } catch {
      /* skip bad drives */
    }
  }
  hits.sort((a, b) => b.score - a.score);
  const best = hits[0]?.root || "";
  if (best) {
    try {
      fs.mkdirSync(best, { recursive: true });
    } catch {
      return "";
    }
  }
  return best;
}

async function pickKulaRoot(getWindow) {
  const { dialog } = require("electron");
  const win = getWindow?.();
  const remembered = getSettings().kulaRoot;
  if (remembered && fs.existsSync(remembered)) return remembered;

  const auto = findMountedNookKulaRoot();
  if (auto) {
    setSettings({ kulaRoot: auto });
    return auto;
  }

  const opts = {
    title: "Choose the Nook Library folder",
    message: "Pick the Nook drive’s “My Files” folder (or the Kula folder inside it).",
    properties: ["openDirectory", "createDirectory"],
    defaultPath: remembered && path.dirname(remembered) !== remembered ? path.dirname(remembered) : undefined,
  };
  const pick = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  if (pick.canceled || !pick.filePaths?.[0]) return null;
  const root = resolveKulaRoot(pick.filePaths[0]);
  setSettings({ kulaRoot: root });
  return root;
}

/** Open-file dialog → send each .md / .epub to the Nook (no vault browsing). */
async function pickAndSendToNook(getWindow, { allowQueue = true } = {}) {
  const { dialog } = require("electron");
  const win = getWindow?.();
  const opts = {
    title: "Send to Nook",
    message: "Pick Markdown notes or DRM-free EPUBs.",
    properties: ["openFile", "multiSelections"],
    filters: [
      { name: "Nook files", extensions: ["md", "epub"] },
      { name: "Markdown", extensions: ["md"] },
      { name: "EPUB", extensions: ["epub"] },
    ],
  };
  const pick = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  if (pick.canceled || !pick.filePaths?.length) return null;
  const results = [];
  for (const filePath of pick.filePaths) {
    const result = await sendToNook(filePath, { getWindow, allowQueue });
    if (result) results.push(result);
  }
  return results;
}

/** True when the remembered Nook Library folder is reachable (USB mounted). */
function isNookConnected(userDataDir) {
  const root = getSettings(userDataDir).kulaRoot || "";
  return Boolean(root && fs.existsSync(root));
}

/** True when the tablet drop folder is reachable. */
function isTabletConnected(userDataDir) {
  const root = getSettings(userDataDir).tabletRoot || "";
  return Boolean(root && fs.existsSync(root));
}

async function pickTabletRoot(getWindow) {
  const { dialog } = require("electron");
  const win = getWindow?.();
  const remembered = getSettings().tabletRoot;
  if (remembered && fs.existsSync(remembered)) return remembered;
  const opts = {
    title: "Choose the tablet drop folder",
    message: "Pick a folder Syncthing shares with your tablet (files land here, then sync).",
    properties: ["openDirectory", "createDirectory"],
    defaultPath: remembered || undefined,
  };
  const pick = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  if (pick.canceled || !pick.filePaths?.[0]) return null;
  const root = path.resolve(pick.filePaths[0]);
  setSettings({ tabletRoot: root });
  return root;
}

function resolveUsbRoot({ getWindow, forcePick } = {}) {
  const remembered = getSettings().kulaRoot || "";
  if (forcePick) return Promise.resolve(pickKulaRoot(getWindow)).then((r) => r || "");
  if (remembered && fs.existsSync(remembered)) return Promise.resolve(remembered);
  const auto = findMountedNookKulaRoot();
  if (auto) {
    setSettings({ kulaRoot: auto });
    return Promise.resolve(auto);
  }
  return Promise.resolve("");
}

async function publishBundle(bundle, { getWindow, forcePick, mirrorOnly = false, userDataDir } = {}) {
  const mirror = localLibraryRoot(userDataDir);
  const written = writeBundleToKulaRoot(mirror, bundle);
  if (mirrorOnly) {
    // Background re-send: only the local mirror. The watcher copies to the USB drive in small async
    // steps and pushes over ADB once, so nothing here blocks the window.
    return {
      title: written.title,
      folder: written.folder,
      path: written.path,
      kulaRoot: mirror,
      mirrorRoot: mirror,
      hash: written.hash,
      unchanged: written.unchanged,
      queued: false,
      via: "mirror",
      dest: "nook",
      type: bundle.meta?.type || "note",
    };
  }

  let usbRoot = await resolveUsbRoot({ getWindow, forcePick });
  let via = "wifi";
  if (usbRoot && fs.existsSync(usbRoot)) {
    writeBundleToKulaRoot(usbRoot, bundle);
    via = "usb";
  }

  const adbSource = usbRoot && fs.existsSync(usbRoot) ? usbRoot : mirror;
  const adb = await adbPushLibrary(adbSource);
  if (adb.ok && via === "wifi") via = "adb";
  else if (adb.ok && via === "usb") via = "usb+adb";

  const lib = listLibraryItems(mirror);
  const settingsPatch = {
    lastCopyAt: new Date().toISOString(),
    lastCopyTitle: written.title,
    lastLibraryCache: {
      kulaRoot: usbRoot || mirror,
      updated: lib.updated || new Date().toISOString(),
      items: lib.items || [],
    },
  };
  if (usbRoot) settingsPatch.kulaRoot = usbRoot;
  setSettings(settingsPatch);
  void ensureLanServing();

  return {
    title: written.title,
    folder: written.folder,
    path: written.path,
    kulaRoot: usbRoot || mirror,
    mirrorRoot: mirror,
    hash: written.hash,
    unchanged: written.unchanged,
    queued: false,
    via,
    adb,
    dest: "nook",
    type: bundle.meta?.type || "note",
  };
}

/**
 * Build to the local Wi-Fi mirror (always). Also copy to USB when the Nook is plugged in.
 * allowQueue is kept for callers but Nook sends no longer queue — Wi-Fi mirror is enough.
 * forcePick prompts for the USB Library folder and dual-writes there.
 */
async function sendToNook(filePath, { getWindow, forcePick, allowQueue = false, userDataDir, mirrorOnly = false } = {}) {
  const abs = path.resolve(String(filePath || ""));
  if (!abs) throw new Error("No file path.");
  const bundle = await buildBundleFromPath(abs);
  const result = await publishBundle(bundle, { getWindow, forcePick, mirrorOnly, userDataDir });
  trackAutoResend(abs, 0, userDataDir, bundle.meta?.includedNotes || []);
  return result;
}

/** Send a multi-note pack (from the linked-files dialog) as one Library item. */
async function sendToNookFromPaths({ rootPath, notePaths, getWindow, forcePick, userDataDir, mirrorOnly = false } = {}) {
  const bundle = await buildNoteBundleFromPaths({ rootPath, notePaths });
  const result = await publishBundle(bundle, { getWindow, forcePick, mirrorOnly, userDataDir });
  trackAutoResend(path.resolve(String(rootPath || "")), 0, userDataDir, bundle.meta?.includedNotes || []);
  return result;
}

function rmTree(dir) {
  if (!dir || !fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    try {
      if (fs.statSync(p).isDirectory()) rmTree(p);
      else fs.unlinkSync(p);
    } catch {
      /* ignore */
    }
  }
  try {
    fs.rmdirSync(dir);
  } catch {
    /* ignore */
  }
}

/** Remove one Library item from mirror, USB root, and ADB internal copy. Never touches vault notes. */
async function removeFromNook(itemId, { kulaRoot } = {}) {
  const id = String(itemId || "").trim();
  if (!id) throw new Error("No item id.");
  const roots = new Set();
  const mirror = localLibraryRoot();
  roots.add(mirror);
  const usb = kulaRoot || getSettings().kulaRoot || findMountedNookKulaRoot() || "";
  if (usb && fs.existsSync(usb)) roots.add(path.resolve(usb));

  let removed = false;
  for (const root of roots) {
    const indexPath = path.join(root, INDEX_FILE);
    const index = readJsonSafe(indexPath, { version: 1, items: [] });
    if (!Array.isArray(index.items)) index.items = [];
    const before = index.items.length;
    index.items = index.items.filter((it) => it && it.id !== id && it.folder !== id);
    if (index.items.length !== before) {
      index.updated = new Date().toISOString();
      writeJson(indexPath, index);
      removed = true;
    }
    const folder = path.join(root, id);
    if (fs.existsSync(folder)) {
      rmTree(folder);
      removed = true;
    }
  }

  // ADB: delete remote folder when device is up
  let adb = { ok: false };
  if (await adbDeviceSerial()) {
    const remote = `${ADB_REMOTE_KULA}/${id}`;
    const r = await adbRun(["shell", `rm -r ${remote}`]);
    adb = { ok: r.status === 0, remote };
    await adbPushLibrary(mirror);
  }

  const lib = listLibraryItems(mirror);
  setSettings({
    lastLibraryCache: {
      kulaRoot: usb || mirror,
      updated: lib.updated || new Date().toISOString(),
      items: lib.items || [],
    },
  });
  return { ok: removed, id, adb, items: lib.items || [] };
}

/** @deprecated use sendToNook */
async function sendNoteToNook(notePath, opts) {
  return sendToNook(notePath, opts);
}

/**
 * Copy the original file into the tablet drop folder. Queues if missing and allowQueue.
 */
async function sendToTablet(filePath, { getWindow, forcePick, allowQueue = false } = {}) {
  const abs = path.resolve(String(filePath || ""));
  if (!abs || !fs.existsSync(abs)) throw new Error("File not found.");
  const remembered = getSettings().tabletRoot || "";
  let root = forcePick ? "" : remembered;
  if (root && !fs.existsSync(root)) root = "";
  if (!root && (!allowQueue || !remembered || forcePick)) {
    root = await pickTabletRoot(getWindow);
  }
  if (!root) {
    if (allowQueue && remembered) {
      return { queued: true, title: path.basename(abs), dest: "tablet", sourcePath: abs };
    }
    return null;
  }
  fs.mkdirSync(root, { recursive: true });
  const base = path.basename(abs);
  let destPath = path.join(root, base);
  if (fs.existsSync(destPath) && path.resolve(destPath) !== abs) {
    const stem = path.basename(base, path.extname(base));
    const ext = path.extname(base);
    let n = 2;
    while (fs.existsSync(destPath)) {
      destPath = path.join(root, `${stem} ${n}${ext}`);
      n += 1;
    }
  }
  if (path.resolve(destPath) !== abs) {
    fs.copyFileSync(abs, destPath);
  }
  setSettings({
    tabletRoot: root,
    lastTabletCopyAt: new Date().toISOString(),
    lastTabletCopyTitle: path.basename(destPath),
  });
  return {
    title: path.basename(destPath),
    path: destPath,
    tabletRoot: root,
    queued: false,
    dest: "tablet",
  };
}

function queuePath(userDataDir) {
  if (userDataDir) return path.join(userDataDir, QUEUE_FILE);
  try {
    const { app } = require("electron");
    if (app?.getPath) return path.join(app.getPath("userData"), QUEUE_FILE);
  } catch {
    /* tests */
  }
  return path.join(require("node:os").tmpdir(), QUEUE_FILE);
}

function readQueue(userDataDir) {
  const data = readJsonSafe(queuePath(userDataDir), { items: [] });
  return Array.isArray(data.items) ? data.items : [];
}

function writeQueue(items, userDataDir) {
  writeJson(queuePath(userDataDir), { version: 1, items: items || [], updated: new Date().toISOString() });
}

const SYNC_LOG_FILE = "nook-sync-log.json";
const SYNC_LOG_MAX = 30;

function syncLogPath(userDataDir) {
  return path.join(path.dirname(queuePath(userDataDir)), SYNC_LOG_FILE);
}

function readSyncLog(userDataDir) {
  const data = readJsonSafe(syncLogPath(userDataDir), { items: [] });
  return Array.isArray(data.items) ? data.items : [];
}

function appendSyncLog(entries, userDataDir) {
  if (!entries?.length) return;
  const items = [...entries.map((e) => ({ at: e.at, kind: e.kind, text: e.text, detail: e.detail || null })), ...readSyncLog(userDataDir)].slice(0, SYNC_LOG_MAX);
  try {
    writeJson(syncLogPath(userDataDir), { version: 1, items });
  } catch {
    /* log is best-effort */
  }
}

function listQueue(userDataDir) {
  return readQueue(userDataDir).map((it) => ({
    id: it.id,
    sourcePath: it.sourcePath,
    dest: it.dest,
    title: it.title || path.basename(it.sourcePath || ""),
    queuedAt: it.queuedAt || "",
    status: it.status || "waiting",
  }));
}

function enqueueSend(filePath, dest, { title } = {}, userDataDir) {
  const abs = path.resolve(String(filePath || ""));
  const d = dest === "tablet" ? "tablet" : "nook";
  const items = readQueue(userDataDir).filter(
    (it) => !(it.sourcePath === abs && it.dest === d && (it.status === "waiting" || it.status === "sending")),
  );
  const entry = {
    id: crypto.createHash("sha256").update(`${d}|${abs}|${Date.now()}`).digest("hex").slice(0, 12),
    sourcePath: abs,
    dest: d,
    title: title || path.basename(abs),
    queuedAt: new Date().toISOString(),
    status: "waiting",
  };
  items.push(entry);
  writeQueue(items, userDataDir);
  return entry;
}

function removeQueueItem(id, userDataDir) {
  writeQueue(
    readQueue(userDataDir).filter((it) => it.id !== id),
    userDataDir,
  );
}

/**
 * Auto re-send: anything sent to the Nook (any .md note pack or EPUB) is tracked by its source file(s).
 * When a source changes after the send (mtime newer than what we last sent), it is rebuilt and re-sent
 * (same path, so same Library item; the hash check skips unchanged content). Items sent before tracking
 * existed are seeded from the mirror's meta.json (compared with its build time). Off via the
 * `autoResendJourneys: false` Nook setting (name kept for older settings files).
 */
function isAutoResendPath(abs) {
  return /\.(md|epub)$/i.test(abs);
}

function statMtime(abs) {
  try {
    return fs.statSync(abs).mtimeMs;
  } catch {
    return 0;
  }
}

function autoResendPath(userDataDir) {
  return path.join(path.dirname(queuePath(userDataDir)), AUTO_RESEND_FILE);
}

function readAutoResend(userDataDir) {
  const data = readJsonSafe(autoResendPath(userDataDir), { items: {} });
  return data && data.items && typeof data.items === "object" ? data.items : {};
}

/** Newest mtime among the root file and any linked notes that went into the item (0 if the root is gone). */
function sourcesMtime(root, paths) {
  if (!statMtime(root)) return 0;
  let max = 0;
  for (const p of [root, ...(paths || [])]) max = Math.max(max, statMtime(p));
  return max;
}

/**
 * @param {string} abs root source path
 * @param {number} [mtimeMs] mtime at send (defaults to the newest source mtime now)
 * @param {string|undefined} userDataDir
 * @param {string[]} [paths] extra linked-note paths bundled into the same item
 */
function trackAutoResend(abs, mtimeMs, userDataDir, paths) {
  if (!isAutoResendPath(abs)) return;
  const items = readAutoResend(userDataDir);
  const extra = Array.isArray(paths) ? paths.filter((p) => p && path.resolve(p) !== path.resolve(abs)) : items[abs]?.paths || [];
  items[abs] = { mtimeMs: mtimeMs || sourcesMtime(abs, extra), paths: extra, sentAt: new Date().toISOString() };
  writeJson(autoResendPath(userDataDir), { version: 1, items });
}

function untrackAutoResend(abs, userDataDir) {
  const items = readAutoResend(userDataDir);
  if (!(abs in items)) return;
  delete items[abs];
  writeJson(autoResendPath(userDataDir), { version: 1, items });
}

function listAutoResend(userDataDir) {
  return Object.keys(readAutoResend(userDataDir));
}

/** Track items that are already in the mirror but were sent before tracking existed. */
function seedAutoResendFromMirror(userDataDir) {
  const mirror = localLibraryRoot(userDataDir);
  const index = readJsonSafe(path.join(mirror, INDEX_FILE), { items: [] });
  const tracked = readAutoResend(userDataDir);
  let changed = false;
  for (const it of Array.isArray(index.items) ? index.items : []) {
    const folder = it?.folder || it?.id;
    if (!folder) continue;
    const meta = readJsonSafe(path.join(mirror, folder, "meta.json"), null);
    const src = meta?.sourcePath && path.resolve(String(meta.sourcePath));
    if (!src || !isAutoResendPath(src) || tracked[src] || !fs.existsSync(src)) continue;
    const builtAt = Date.parse(meta.updated || "") || 0;
    const paths = Array.isArray(meta.includedNotes) ? meta.includedNotes : [];
    tracked[src] = { mtimeMs: builtAt, paths: paths.filter((p) => path.resolve(p) !== src), sentAt: meta.updated || "", seeded: true };
    changed = true;
  }
  if (changed) writeJson(autoResendPath(userDataDir), { version: 1, items: tracked });
}

async function resendTracked(abs, { getWindow, userDataDir, entry } = {}) {
  if (/\.md$/i.test(abs) && entry?.paths?.length) {
    return sendToNookFromPaths({ rootPath: abs, notePaths: entry.paths, getWindow, userDataDir, mirrorOnly: true });
  }
  return sendToNook(abs, { getWindow, userDataDir, mirrorOnly: true });
}

/**
 * Re-send tracked items whose source changed since the last send. A file still being written (mtime
 * within the settle window, e.g. mid Syncthing copy) waits for the next tick. Deleted files are untracked.
 * @returns {Promise<{ resent: string[], titles: string[], failed: string[] }>}
 */
async function checkAutoResends({ getWindow, userDataDir, now = Date.now(), send = resendTracked, onProgress } = {}) {
  const resent = [];
  const titles = [];
  const failed = [];
  if (getSettings(userDataDir).autoResendJourneys === false) return { resent, titles, failed };
  try {
    seedAutoResendFromMirror(userDataDir);
  } catch {
    /* seeding is best-effort */
  }
  const items = readAutoResend(userDataDir);
  // Cheap pass first (stat only): which items actually changed. Rebuilding is the expensive part.
  const due = [];
  for (const abs of Object.keys(items)) {
    const entry = items[abs];
    const mtime = sourcesMtime(abs, entry.paths);
    if (!mtime) {
      untrackAutoResend(abs, userDataDir);
      continue;
    }
    // Seeded from an old send: only a source newer than the build counts. Tracked sends: any change
    // (an older mtime, e.g. a synced copy, also means different content).
    if (entry.seeded ? mtime <= entry.mtimeMs : mtime === entry.mtimeMs) continue;
    if (now - mtime < AUTO_RESEND_SETTLE_MS) continue;
    if (entry.retryAt && now < entry.retryAt) continue;
    due.push({ abs, entry, mtime });
  }
  for (let i = 0; i < due.length; i++) {
    const { abs, entry, mtime } = due[i];
    onProgress?.({ done: i, total: due.length, title: path.basename(abs) });
    await new Promise((resolve) => setImmediate(resolve));
    try {
      const result = await send(abs, { getWindow, userDataDir, entry });
      // Re-track at the mtime we just sent, even if the build skipped writing (identical content).
      trackAutoResend(abs, mtime, userDataDir, entry.paths);
      if (result?.unchanged) continue;
      resent.push(abs);
      titles.push(result?.title || path.basename(abs));
    } catch (error) {
      failed.push(abs);
      // Back off for a minute instead of rebuilding a failing note every few seconds.
      const cur = readAutoResend(userDataDir);
      if (cur[abs]) {
        cur[abs] = { ...cur[abs], retryAt: now + 60000, lastError: error?.message || String(error) };
        try {
          writeJson(autoResendPath(userDataDir), { version: 1, items: cur });
        } catch {
          /* best-effort */
        }
      }
    }
  }
  return { resent, titles, failed };
}

/**
 * Try pending queue items when destinations are connected.
 * @returns {{ sent: object[], stillWaiting: number }}
 */
async function flushSendQueue({ getWindow, userDataDir } = {}) {
  const items = readQueue(userDataDir);
  if (!items.length) return { sent: [], stillWaiting: 0 };
  const sent = [];
  const keep = [];
  for (const it of items) {
    if (it.status === "done") continue;
    const dest = it.dest === "tablet" ? "tablet" : "nook";
    const connected = dest === "tablet" ? isTabletConnected(userDataDir) : isNookConnected(userDataDir);
    if (!connected) {
      keep.push(it);
      continue;
    }
    try {
      const result =
        dest === "tablet"
          ? await sendToTablet(it.sourcePath, { getWindow, allowQueue: false })
          : await sendToNook(it.sourcePath, { getWindow, allowQueue: false });
      if (result && !result.queued) {
        sent.push({ ...result, queueId: it.id, title: result.title || it.title });
      } else {
        keep.push(it);
      }
    } catch (error) {
      keep.push({ ...it, status: "waiting", lastError: error?.message || String(error) });
    }
  }
  writeQueue(keep, userDataDir);
  return { sent, stillWaiting: keep.length };
}

function readIndexItems(indexText) {
  try {
    const items = JSON.parse(indexText).items;
    return (Array.isArray(items) ? items : [])
      .map((it) => ({ folder: String(it.folder || it.id || ""), title: it.title || it.folder || it.id || "" }))
      .filter((it) => it.folder);
  } catch {
    return [];
  }
}

/**
 * Delivery check: what the PC will hand out (mirror), what is on the Nook's USB drive, what the Nook
 * app itself holds (over ADB), and what the Nook last confirmed over Wi-Fi.
 */
async function nookDeliveryStatus(userDataDir) {
  const settings = getSettings(userDataDir);
  const mirror = readIndexItems(readTextSafe(path.join(localLibraryRoot(userDataDir), "index.json")));

  const usbRoot = findMountedNookKulaRoot() || (isNookConnected(userDataDir) ? settings.kulaRoot : "") || "";
  const usbItems = usbRoot ? readIndexItems(readTextSafe(path.join(usbRoot, "index.json"))) : null;

  let appItems = null;
  if (await adbDeviceSerial()) {
    const r = await adbRun(["shell", "cat", `${ADB_REMOTE_KULA}/index.json`], { timeout: 15000 });
    appItems = r.status === 0 ? readIndexItems(String(r.stdout || "")) : [];
  }

  const ack = getLastAck() || settings.lastNookAck || null;
  const acked = new Set(ack?.have || []);
  const usbSet = usbItems && new Set(usbItems.map((i) => i.folder));
  const appSet = appItems && new Set(appItems.map((i) => i.folder));

  return {
    items: mirror.map((it) => ({
      ...it,
      onUsb: usbSet ? usbSet.has(it.folder) : null,
      inApp: appSet ? appSet.has(it.folder) : null,
      confirmedWifi: acked.has(it.folder),
    })),
    usb: { connected: Boolean(usbItems), count: usbItems ? usbItems.length : 0 },
    app: { adb: Boolean(appItems), count: appItems ? appItems.length : 0 },
    ack: ack ? { at: ack.at, count: (ack.have || []).length } : null,
  };
}

function readTextSafe(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/** Copy the library onto the Nook over the cable (USB copy preferred, else the PC mirror). */
async function nookDeliveryFix(userDataDir) {
  const usbRoot = findMountedNookKulaRoot() || "";
  const mirror = localLibraryRoot(userDataDir);
  let usbCopied = false;
  if (usbRoot && fs.existsSync(mirror)) {
    try {
      syncMirrorToUsb(usbRoot, userDataDir);
      usbCopied = true;
    } catch {
      /* push below still helps */
    }
  }
  const adb = await adbPushLibrary(usbRoot && fs.existsSync(usbRoot) ? usbRoot : mirror);
  if (adb.ok) return { ...adb, usb: usbCopied };
  if (usbCopied) return { ok: true, usb: true, adb: false };
  return {
    ok: false,
    error: "Couldn't find the Nook over USB. Plug it in with the cable, unlock it, and allow USB file access (and USB debugging if asked), then try again.",
  };
}

/**
 * Library listing: live USB if plugged in, else the Wi-Fi mirror, else last cache.
 */
function listLibraryItemsOrCache(kulaRoot, userDataDir) {
  const settings = getSettings(userDataDir);
  const usbRoot = kulaRoot || settings.kulaRoot || "";
  const usbLive = listLibraryItems(usbRoot);
  if (usbLive.exists) {
    setSettings(
      {
        lastLibraryCache: {
          kulaRoot: usbLive.kulaRoot,
          updated: usbLive.updated || new Date().toISOString(),
          items: usbLive.items || [],
        },
      },
      userDataDir,
    );
    return { ...usbLive, connected: true, fromCache: false, viaWifi: false };
  }

  const mirror = localLibraryRoot(userDataDir);
  const mirrorLive = listLibraryItems(mirror);
  if (mirrorLive.exists && (mirrorLive.items || []).length) {
    setSettings(
      {
        lastLibraryCache: {
          kulaRoot: mirror,
          updated: mirrorLive.updated || new Date().toISOString(),
          items: mirrorLive.items || [],
        },
      },
      userDataDir,
    );
    return {
      ...mirrorLive,
      connected: false,
      fromCache: false,
      viaWifi: true,
      mirrorRoot: mirror,
    };
  }

  const cache = settings.lastLibraryCache;
  if (cache && Array.isArray(cache.items) && cache.items.length) {
    return {
      kulaRoot: cache.kulaRoot || usbRoot || mirror || "",
      exists: false,
      connected: false,
      fromCache: true,
      viaWifi: false,
      updated: cache.updated || "",
      items: cache.items,
      sleepImage: false,
      sleepInfo: false,
    };
  }
  return { ...mirrorLive, connected: false, fromCache: false, viaWifi: true, mirrorRoot: mirror };
}

function registerNookBundle({ getWindow } = {}) {
  const { ipcMain, shell } = require("electron");
  let watchTimer = null;

  const broadcastQueue = () => {
    try {
      const { BrowserWindow } = require("electron");
      const payload = { queue: listQueue(), nookConnected: isNookConnected(), tabletConnected: isTabletConnected() };
      for (const win of BrowserWindow.getAllWindows()) {
        try {
          win.webContents.send("device-send-queue", payload);
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
  };

  let lastUsbSyncAt = 0;
  const connectMonitor = createConnectMonitor();

  const emitConnectEvents = (events) => {
    if (!events.length) return;
    appendSyncLog(events.filter((e) => e.type === "result"));
    try {
      const { BrowserWindow } = require("electron");
      for (const win of BrowserWindow.getAllWindows()) {
        for (const ev of events) {
          try {
            win.webContents.send("nook-connect-event", ev);
          } catch {
            /* ignore */
          }
        }
      }
    } catch {
      /* ignore */
    }
  };

  const emitProgress = (text) => {
    try {
      const { BrowserWindow } = require("electron");
      for (const win of BrowserWindow.getAllWindows()) {
        try {
          win.webContents.send("nook-connect-event", { type: "progress", at: Date.now(), text });
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
  };

  let ticking = false;
  let pendingFailed = [];

  const tickQueue = async () => {
    // Never overlap: a slow pass (big rebuild, slow USB) must not stack up more passes behind it.
    if (ticking) return;
    ticking = true;
    let root = "";
    try {
      // 1) Detect the Nook first, so "Nook connected" shows at once, before any slow work.
      const now = Date.now();
      const due = now - lastUsbSyncAt > 8000;
      if (due) {
        lastUsbSyncAt = now;
        root = isNookConnected() ? getSettings().kulaRoot : findMountedNookKulaRoot();
        emitConnectEvents(connectMonitor.step({ root, sync: null }));
        if (root) emitProgress("Nook connected. Checking what needs copying…");
      }
      // 2) Rebuild items whose source changed (mirror only, one at a time, yielding between items).
      let resentAny = false;
      try {
        const r = await checkAutoResends({
          getWindow,
          onProgress: ({ done, total, title }) => emitProgress(`Updating ${done + 1} of ${total}: ${title}…`),
        });
        resentAny = r.titles.length > 0;
        pendingFailed.push(...r.failed.map((f) => path.basename(f, path.extname(f))));
      } catch {
        /* keep watching */
      }
      // 3) Copy to the Nook in small async steps and always record what happened.
      let sync = null;
      if (due && root) {
        try {
          sync = await syncMirrorToUsbAsync(root, undefined, {
            onProgress: ({ done, total, title }) => emitProgress(`Copying ${done + 1} of ${total} to the Nook: ${title}…`),
          });
        } catch (error) {
          sync = { copied: 0, newItems: [], updatedItems: [], errors: [{ title: "", message: error?.message || "copy failed" }] };
        }
        if (pendingFailed.length) {
          sync.errors = [...(sync.errors || []), ...pendingFailed.map((title) => ({ title, message: "couldn’t rebuild it from the changed note; will retry" }))];
          pendingFailed = [];
        }
      }
      if (resentAny || sync?.copied) {
        // One push over ADB for the whole library (instead of one per item), off the UI thread.
        void adbPushLibrary(root && fs.existsSync(root) ? root : localLibraryRoot()).catch(() => {});
      }
      const before = listQueue().length;
      if (before) {
        const result = await flushSendQueue({ getWindow });
        if (sync && result.sent.length) {
          sync.newItems = [...(sync.newItems || []), ...result.sent.map((r) => r.title).filter(Boolean)];
        }
        if (result.sent.length || result.stillWaiting !== before) broadcastQueue();
      }
      if (due) emitConnectEvents(connectMonitor.step({ root, sync }));
    } catch (error) {
      // Never swallow a failed pass silently: it goes in the history and shows as an error.
      if (root) {
        emitConnectEvents([{ type: "result", at: Date.now(), kind: "error", text: `Nook: Error: ${error?.message || "the check failed"}.`, detail: { newItems: [], updatedItems: [], errors: [{ title: "", message: error?.message || "the check failed" }] } }]);
      }
    } finally {
      ticking = false;
    }
  };

  const ensureWatch = () => {
    if (watchTimer) return;
    watchTimer = setInterval(() => void tickQueue(), 4000);
    if (typeof watchTimer.unref === "function") watchTimer.unref();
  };

  ipcMain.handle("nook-sync-log", () => readSyncLog());
  ipcMain.handle("nook-get-settings", () => {
    ensurePairingToken();
    return getSettings();
  });
  ipcMain.handle("nook-set-settings", async (_event, patch = {}) => {
    const next = setSettings(patch);
    if (patch && ("lanEnabled" in patch || "lanPort" in patch || "lanToken" in patch)) {
      await ensureLanServing();
    }
    return next;
  });
  setAckHandler((ack) => setSettings({ lastNookAck: ack }));
  ipcMain.handle("nook-lan-status", async () => ensureLanServing());
  ipcMain.handle("nook-delivery-status", async () => nookDeliveryStatus());
  ipcMain.handle("nook-delivery-fix", async () => nookDeliveryFix());
  ipcMain.handle("nook-lan-start", async () => {
    setSettings({ lanEnabled: true });
    return ensureLanServing();
  });
  ipcMain.handle("nook-lan-stop", () => {
    setSettings({ lanEnabled: false });
    return stopLanServer();
  });
  ipcMain.handle("nook-lan-new-code", async () => {
    const token = newLanToken();
    setSettings({ lanToken: token });
    return ensureLanServing();
  });
  ipcMain.handle("nook-send-note", async (_event, { notePath, forcePick } = {}) => {
    if (!notePath) throw new Error("No note path.");
    return sendToNook(notePath, { getWindow, forcePick: Boolean(forcePick), allowQueue: false });
  });
  ipcMain.handle("nook-send-file", async (_event, { filePath, forcePick, queueIfOffline } = {}) => {
    if (!filePath) throw new Error("No file path.");
    const allowQueue = queueIfOffline !== false;
    const result = await sendToNook(filePath, { getWindow, forcePick: Boolean(forcePick), allowQueue });
    if (result?.queued) {
      const entry = enqueueSend(filePath, "nook", { title: result.title });
      ensureWatch();
      broadcastQueue();
      return { ...result, queueId: entry.id, waiting: true };
    }
    broadcastQueue();
    return result;
  });
  /** Build one Library item from a linked-files preview plan (notes only). */
  ipcMain.handle("nook-send-from-plan", async (_event, { planId, forcePick } = {}) => {
    const { getPlan, releasePlan } = require("./exportBundle.cjs");
    const plan = getPlan(planId);
    if (!plan) throw new Error("This selection expired. Open Send to Nook again.");
    const notePaths = (plan.files || []).filter((f) => f.kind === "note" && f.abs).map((f) => f.abs);
    try {
      const result = await sendToNookFromPaths({
        rootPath: plan.rootAbs,
        notePaths,
        getWindow,
        forcePick: Boolean(forcePick),
      });
      releasePlan(planId);
      broadcastQueue();
      return result;
    } catch (err) {
      return { error: String(err?.message || err) };
    }
  });
  ipcMain.handle("nook-send-from-paths", async (_event, { rootPath, notePaths, forcePick } = {}) => {
    try {
      const result = await sendToNookFromPaths({
        rootPath,
        notePaths,
        getWindow,
        forcePick: Boolean(forcePick),
      });
      broadcastQueue();
      return result;
    } catch (err) {
      return { error: String(err?.message || err) };
    }
  });
  ipcMain.handle("nook-remove-item", async (_event, { itemId, kulaRoot } = {}) => {
    try {
      return await removeFromNook(itemId, { kulaRoot });
    } catch (err) {
      return { error: String(err?.message || err) };
    }
  });
  ipcMain.handle("nook-pick-and-send", async (_event, { queueIfOffline } = {}) => {
    const allowQueue = queueIfOffline !== false;
    const results = await pickAndSendToNook(getWindow, { allowQueue });
    if (!results) return null;
    const out = [];
    for (const result of results) {
      if (result?.queued) {
        const entry = enqueueSend(result.sourcePath, "nook", { title: result.title });
        out.push({ ...result, queueId: entry.id, waiting: true });
      } else {
        out.push(result);
      }
    }
    ensureWatch();
    broadcastQueue();
    return out;
  });
  ipcMain.handle("nook-inspect-epub", async (_event, { filePath } = {}) => {
    if (!filePath) throw new Error("No file path.");
    return inspectEpub(filePath);
  });
  ipcMain.handle("tablet-send-file", async (_event, { filePath, forcePick, queueIfOffline } = {}) => {
    if (!filePath) throw new Error("No file path.");
    const allowQueue = queueIfOffline !== false;
    const result = await sendToTablet(filePath, { getWindow, forcePick: Boolean(forcePick), allowQueue });
    if (result?.queued) {
      const entry = enqueueSend(filePath, "tablet", { title: result.title });
      ensureWatch();
      broadcastQueue();
      return { ...result, queueId: entry.id, waiting: true };
    }
    broadcastQueue();
    return result;
  });
  ipcMain.handle("tablet-pick-folder", async () => {
    setSettings({ tabletRoot: "" });
    return pickTabletRoot(getWindow);
  });
  ipcMain.handle("device-send-queue-list", () => ({
    queue: listQueue(),
    nookConnected: isNookConnected(),
    tabletConnected: isTabletConnected(),
  }));
  ipcMain.handle("device-send-queue-cancel", (_event, { id } = {}) => {
    if (id) removeQueueItem(id);
    broadcastQueue();
    return listQueue();
  });
  ipcMain.handle("device-send-queue-flush", async () => {
    const result = await flushSendQueue({ getWindow });
    broadcastQueue();
    return result;
  });
  ipcMain.handle("nook-pick-library", async () => {
    setSettings({ kulaRoot: "" });
    const root = await pickKulaRoot(getWindow);
    ensureWatch();
    void tickQueue();
    return root;
  });
  ipcMain.handle("nook-list-library", (_event, { kulaRoot } = {}) => listLibraryItemsOrCache(kulaRoot));
  ipcMain.handle("nook-set-sleep-picture", async (_event, { imagePath, kulaRoot } = {}) =>
    setSleepPicture(imagePath, { getWindow, kulaRoot }),
  );
  ipcMain.handle("nook-set-sleep-info", async (_event, { fields, kulaRoot } = {}) =>
    setSleepInfoBoard(fields || {}, { getWindow, kulaRoot }),
  );
  ipcMain.handle("nook-open-library-folder", async () => {
    const root = getSettings().kulaRoot;
    if (!root || !fs.existsSync(root)) {
      const picked = await pickKulaRoot(getWindow);
      if (!picked) return null;
      await shell.openPath(picked);
      return picked;
    }
    await shell.openPath(root);
    return root;
  });
  ipcMain.handle("nook-connected", () => isNookConnected());
  ipcMain.handle("tablet-connected", () => isTabletConnected());
  ipcMain.handle("nook-open-mirror-folder", async () => {
    const root = localLibraryRoot();
    await shell.openPath(root);
    return root;
  });

  ensureWatch();
  void ensureLanServing();
  if (listQueue().length) void tickQueue();
}

module.exports = {
  CHUNK_MAX,
  texToText,
  mdToNookBlocks,
  splitChapterBlocks,
  stripFrontmatter,
  wikilinksToText,
  dropImages,
  mdToSimplifiedHtml,
  splitChapters,
  wrapChapterHtml,
  titleFromNote,
  noteIdFromPath,
  buildNoteBundle,
  buildNoteBundleFromPaths,
  buildEpubBundle,
  buildBundleFromPath,
  inspectEpub,
  xhtmlToSimplifiedBlocks,
  writeBundleToKulaRoot,
  writeTitleCoverPng,
  ensureCoverPng,
  resolveKulaRoot,
  getSettings,
  setSettings,
  listLibraryItems,
  listLibraryItemsOrCache,
  localLibraryRoot,
  ensureLanServing,
  syncMirrorToUsb,
  syncMirrorToUsbAsync,
  setSleepPicture,
  setSleepInfoBoard,
  registerNookBundle,
  sendNoteToNook,
  sendToNook,
  sendToNookFromPaths,
  removeFromNook,
  pickAndSendToNook,
  findMountedNookKulaRoot,
  findAdbExe,
  adbPushLibrary,
  adbDeviceSerial,
  sendToTablet,
  isNookConnected,
  isTabletConnected,
  enqueueSend,
  checkAutoResends,
  trackAutoResend,
  isAutoResendPath,
  listAutoResend,
  untrackAutoResend,
  listQueue,
  flushSendQueue,
  pickTabletRoot,
  EINK_CSS,
};
