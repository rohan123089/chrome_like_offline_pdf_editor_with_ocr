/**
 * Small, line-based frontmatter reader and editor for capture files.
 *
 * Edits touch only the lines they name, so unknown fields, comments and the body survive
 * byte for byte (a producer such as the phone may add fields we do not know).
 * Pure: no file access.
 */

const FM_RE = /^(---\r?\n)([\s\S]*?)(\r?\n---)(\r?\n|$)/;

/** @returns {{ has: boolean, head: string, lines: string[], tail: string, body: string, eol: string }} */
export function splitDoc(text) {
  const src = String(text || "").replace(/^﻿/, "");
  const m = FM_RE.exec(src);
  const eol = src.includes("\r\n") ? "\r\n" : "\n";
  if (!m) return { has: false, head: `---${eol}`, lines: [], tail: `${eol}---${eol}`, body: src, eol };
  return {
    has: true,
    head: m[1],
    lines: m[2].split(/\r?\n/),
    tail: m[3] + (m[4] || ""),
    body: src.slice(m[0].length),
    eol,
  };
}

function joinDoc(doc) {
  const tail = doc.tail.endsWith("\n") ? doc.tail : `${doc.tail}${doc.eol}`;
  return `${doc.head}${doc.lines.join(doc.eol)}${tail}${doc.body}`;
}

function unquote(v) {
  const s = String(v).trim();
  if (/^".*"$/.test(s)) {
    try {
      return JSON.parse(s);
    } catch {
      return s.slice(1, -1);
    }
  }
  if (/^'.*'$/.test(s)) return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

/** Splits `a, "b, c", d` on top-level commas. */
function splitList(inner) {
  const out = [];
  let cur = "";
  let quote = "";
  for (const ch of inner) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

function parseInlineObject(s) {
  const inner = s.trim().replace(/^\{/, "").replace(/\}$/, "");
  const obj = {};
  for (const part of splitList(inner)) {
    const i = part.indexOf(":");
    if (i < 0) continue;
    obj[part.slice(0, i).trim()] = unquote(part.slice(i + 1));
  }
  return obj;
}

function parseValue(raw) {
  const v = String(raw).trim();
  if (/^\[.*\]$/.test(v)) return splitList(v.slice(1, -1)).map(unquote);
  if (v === "true") return true;
  if (v === "false") return false;
  return unquote(v);
}

/**
 * Reads the frontmatter. Scalars, inline lists `[a, b]`, and block lists of inline objects
 * (the `routed:` trail) are understood; anything else is kept as its raw text.
 * @returns {{ fm: Record<string, any>, body: string }}
 */
export function readFrontmatter(text) {
  const doc = splitDoc(text);
  const fm = {};
  for (let i = 0; i < doc.lines.length; i += 1) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(doc.lines[i]);
    if (!kv) continue;
    const [, key, rest] = kv;
    if (rest.trim() === "") {
      const items = [];
      while (i + 1 < doc.lines.length && /^\s+-\s/.test(doc.lines[i + 1])) {
        i += 1;
        const item = doc.lines[i].replace(/^\s+-\s+/, "");
        items.push(/^\{.*\}$/.test(item.trim()) ? parseInlineObject(item) : unquote(item));
      }
      fm[key] = items;
    } else fm[key] = parseValue(rest);
  }
  return { fm, body: doc.body };
}

/** A value as it is written in frontmatter. */
export function yamlValue(v) {
  if (Array.isArray(v)) return `[${v.map((x) => yamlValue(x)).join(", ")}]`;
  if (v === true || v === false) return String(v);
  if (typeof v === "number") return String(v);
  const s = String(v ?? "");
  if (/^\d{4}-\d{2}-\d{2}(T[\d:.+-]+Z?)?$/.test(s)) return s;
  if (/^[\w./@+-]+$/.test(s) && !/^(true|false|null|yes|no)$/i.test(s) && !/^\d/.test(s)) return s;
  return JSON.stringify(s);
}

/**
 * Sets (or adds) top-level fields. A field whose value is `undefined` is left alone; `null` removes it.
 * Replacing a field also drops its block-list continuation lines.
 */
export function setFields(text, patch) {
  const doc = splitDoc(text);
  for (const [key, value] of Object.entries(patch || {})) {
    if (value === undefined) continue;
    const idx = doc.lines.findIndex((l) => new RegExp(`^${key}:`).test(l));
    let end = idx;
    if (idx >= 0) while (end + 1 < doc.lines.length && /^\s+-\s/.test(doc.lines[end + 1])) end += 1;
    if (value === null) {
      if (idx >= 0) doc.lines.splice(idx, end - idx + 1);
      continue;
    }
    const line = `${key}: ${yamlValue(value)}`;
    if (idx >= 0) doc.lines.splice(idx, end - idx + 1, line);
    else doc.lines.push(line);
  }
  return joinDoc(doc);
}

/** One routing record in the shape [[Capture]] defines: `{ to, as, ts, by }`. */
export function routedLine(entry) {
  const q = (v) => JSON.stringify(String(v ?? ""));
  return `  - { to: ${q(entry.to)}, as: ${entry.as}, ts: ${entry.ts}, by: ${entry.by} }`;
}

/** Sets `status` and appends one entry to `routed:` (creating it when missing). Earlier entries stay. */
export function appendRouted(text, entry, status = "routed") {
  const withStatus = setFields(text, { status });
  const doc = splitDoc(withStatus);
  const idx = doc.lines.findIndex((l) => /^routed:/.test(l));
  const line = routedLine(entry);
  if (idx < 0) {
    doc.lines.push("routed:", line);
  } else {
    let end = idx;
    while (end + 1 < doc.lines.length && /^\s+-\s/.test(doc.lines[end + 1])) end += 1;
    if (doc.lines[idx].trim() !== "routed:") doc.lines[idx] = "routed:"; // `routed: []` becomes a block list
    doc.lines.splice(end + 1, 0, line);
  }
  return joinDoc(doc);
}
