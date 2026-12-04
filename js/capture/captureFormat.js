/**
 * Pure helpers for Capture inbox files ([[Capture]] C1).
 * One `.md` per dump under `Inbox/` at the vault root.
 */

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

/** Local calendar date YYYY-MM-DD. */
export function localDate(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Local ISO-8601 with offset, e.g. 2026-11-30T19:05:01-06:00. */
export function localCreatedIso(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  const offMin = -d.getTimezoneOffset();
  const sign = offMin >= 0 ? "+" : "-";
  const abs = Math.abs(offMin);
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/** Filename time piece: YYYY-MM-DD-HHmm */
export function captureStamp(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const pad = (n) => String(n).padStart(2, "0");
  return `${localDate(d)}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

/** The URL when the whole input is one http(s) link, else "". */
export function extractUrl(text) {
  const t = String(text || "").trim();
  if (!/^https?:\/\/[^\s]+$/i.test(t)) return "";
  try {
    new URL(t);
    return t;
  } catch {
    return "";
  }
}

/** What the Add box was given: a link, or plain text. */
export function classifyAdd(text) {
  const url = extractUrl(text);
  return url ? { kind: "link", url } : { kind: "note", url: "" };
}

/** Text files small enough to be written into the note itself. */
export const TEXT_FILE_RE = /\.(txt|md|markdown|csv|log)$/i;
export const TEXT_FILE_MAX_BYTES = 256 * 1024;
export const PDF_FILE_RE = /\.pdf$/i;

/** How a dropped or chosen file is stored: "pdf" (kept next to its note), "text" (inlined), or "" (unsupported). */
export function fileAddMode(name, size = 0) {
  const n = String(name || "");
  if (PDF_FILE_RE.test(n)) return "pdf";
  if (TEXT_FILE_RE.test(n) && Number(size) <= TEXT_FILE_MAX_BYTES) return "text";
  return "";
}

/** First words → safe slug for the filename (or "capture"). */
export function captureSlug(text, max = 40) {
  let first = String(text || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .find(Boolean) || "";
  if (extractUrl(first)) first = first.replace(/^https?:\/\/(www\.)?/i, "");
  let slug = first
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/[^\w\s-]+/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, max)
    .replace(/-$/g, "");
  if (!slug) slug = "capture";
  if (WINDOWS_RESERVED.test(slug)) slug = `_${slug}`;
  return slug;
}

export function captureRelPath(text, now = new Date()) {
  return `Inbox/${captureStamp(now)}-${captureSlug(text)}.md`;
}

/**
 * Capture note body per [[Capture]] inbox spec.
 * @param {string} body free text (first line is the title in the body)
 * @param {{ now?: Date, source?: string, kind?: string }} [opts]
 */
export function captureNoteText(body, opts = {}) {
  const now = opts.now || new Date();
  const source = opts.source || "quick-panel";
  const kind = opts.kind || "note";
  const text = String(body || "").replace(/\r\n/g, "\n").replace(/^\uFEFF/, "").trimEnd();
  const created = localCreatedIso(now);
  const date = localDate(now);
  const extra = [];
  if (opts.url) extra.push(`url: ${JSON.stringify(String(opts.url))}`);
  if (opts.file) extra.push(`file: ${JSON.stringify(String(opts.file))}`);
  return [
    "---",
    "type: capture",
    "tags: [type/capture]",
    `date: ${date}`,
    `created: ${created}`,
    `source: ${source}`,
    "status: new",
    `kind: ${kind}`,
    ...extra,
    "privacy: open",
    "---",
    "",
    text,
    "",
  ].join("\n");
}

/**
 * Build the note for one Add: a link, plain text, or a file.
 * File notes for PDFs carry `file:` (the PDF sits beside the note with the same stem);
 * text files are inlined under a heading.
 * @param {{ text?: string, fileName?: string, fileText?: string, hasPdf?: boolean }} input
 * @returns {{ body: string, kind: "link"|"note"|"file", url: string, file: string }}
 */
export function addNoteParts(input, stem = "") {
  const text = String(input?.text || "").trim();
  const fileName = String(input?.fileName || "");
  if (fileName) {
    const lines = [];
    if (text) lines.push(text, "");
    if (input.hasPdf) {
      lines.push(`📎 [[Inbox/${stem}.pdf]]`);
      return { body: lines.join("\n"), kind: "file", url: "", file: `${stem}.pdf` };
    }
    lines.push(`📎 ${fileName}`, "", String(input.fileText || "").replace(/\r\n/g, "\n").trimEnd());
    return { body: lines.join("\n"), kind: "file", url: "", file: "" };
  }
  const { kind, url } = classifyAdd(text);
  return { body: text, kind, url, file: "" };
}

/** Safe file stem for a user's file name (no extension). */
export function fileStem(name) {
  const base = String(name || "").replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");
  return captureSlug(base);
}

function frontmatterOf(text) {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(String(text || "").replace(/\r\n/g, "\n").replace(/^﻿/, ""));
  const fm = {};
  if (!m) return { fm, body: String(text || "") };
  for (const line of m[1].split("\n")) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (!kv) continue;
    let v = kv[2].trim();
    if (/^".*"$/.test(v)) {
      try {
        v = JSON.parse(v);
      } catch {
        v = v.slice(1, -1);
      }
    }
    fm[kv[1]] = v;
  }
  return { fm, body: String(text).replace(/\r\n/g, "\n").slice(m[0].length) };
}

/**
 * What the Inbox list shows for one capture note.
 * @returns {{ title: string, preview: string, kind: string, source: string, url: string, file: string, created: string }}
 */
export function parseCaptureItem(text, rel = "") {
  const { fm, body } = frontmatterOf(text);
  const lines = body.split("\n").map((l) => l.trim()).filter(Boolean);
  const url = fm.url || extractUrl(lines[0] || "");
  const stem = String(rel).split("/").pop().replace(/\.md$/i, "");
  const clean = (l) => String(l || "").replace(/^#+\s*/, "").replace(/^📎\s*/, "");
  let title = clean(lines[0]) || stem;
  if (title.length > 90) title = `${title.slice(0, 89)}…`;
  const preview = lines.slice(1, 3).map(clean).join(" ").slice(0, 160);
  return {
    title,
    preview,
    kind: fm.kind || "note",
    source: fm.source || "",
    url,
    file: fm.file || "",
    created: fm.created || fm.date || "",
  };
}

/** Inbox notes with the non-note files that travel with each (same stem, e.g. the PDF). */
export function inboxItemsFrom(files) {
  const all = (files || []).filter((f) => /^Inbox\/[^/]+$/i.test(String(f.rel || "").replace(/\\/g, "/")));
  const notes = all.filter((f) => /\.md$/i.test(f.rel));
  return notes
    .map((n) => {
      const stem = n.rel.replace(/\.md$/i, "");
      const companions = all.filter((f) => f.rel !== n.rel && f.rel.startsWith(`${stem}.`)).map((f) => f.rel);
      return { rel: n.rel, name: n.name, mtime: Number(n.mtime) || 0, companions };
    })
    .sort((a, b) => b.mtime - a.mtime || b.rel.localeCompare(a.rel));
}

/**
 * Pick which pinned Home root gets Inbox/. Prefer a folder named Organized.
 * @param {{ id: string, name?: string, path?: string, kind?: string }[]} roots
 */
export function pickCaptureRoot(roots) {
  const list = (roots || []).filter((r) => r && r.kind === "electron" && r.path);
  if (!list.length) return null;
  const byName = list.find((r) => /^organized$/i.test(String(r.name || "").trim()));
  if (byName) return byName;
  const byPath = list.find((r) => /[/\\]Organized[/\\]?$/i.test(String(r.path || "").replace(/[/\\]+$/, "")));
  if (byPath) return byPath;
  return list[0];
}
