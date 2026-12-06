/**
 * Pure helpers for Capture inbox files ([[Capture]] C1).
 * One `.md` per dump under `Inbox/` at the vault root.
 */

import { parseQuickAdd, parseWhen, today as todoToday } from "../todo/todoModel.js";
import { readFrontmatter, yamlValue } from "./frontmatter.js";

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

const CHECKLIST_LINE = /^\s*[-*]\s\[[ xX]\]\s/m;

/**
 * Guess what the Add box was given, as you type: a lone link, a checklist (`- [ ]` lines),
 * or a plain note. A hint only; the person can change it.
 * @returns {"link"|"list"|"note"}
 */
export function guessKind(text) {
  if (extractUrl(text)) return "link";
  if (CHECKLIST_LINE.test(String(text || ""))) return "list";
  return "note";
}

const DAY_TOKEN =
  "(today|tomorrow|tmrw|(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?\\s+\\d{1,2}|\\d{4}-\\d{2}-\\d{2})";

/**
 * Inbox-only: a day that is not only at the end (shared parseQuickAdd requires a trailing day).
 * Uses the same parseWhen the to-do Add box uses.
 */
function inboxDayElsewhere(src, todayStr) {
  let m = /(?:^|[^\w-])(\d{4}-\d{2}-\d{2})(?![\w-])/.exec(src);
  if (m) return { day: m[1], dayText: m[1] };
  m = new RegExp(`(?:^|[^\\w])(?:(?:on|by|due|for)\\s+)?${DAY_TOKEN}(?![\\w])`, "i").exec(src);
  if (m) {
    const raw = m[1].replace(/^sept\b/i, "sep").replace(/^tues\b/i, "tue").replace(/^thurs?\b/i, "thu");
    const day = parseWhen(raw, todayStr);
    if (day) return { day, dayText: m[1].trim() };
  }
  m = /(?:^|[^\w])(\d{1,2})\s+([A-Za-z]{3,9})(?![\w])/i.exec(src);
  if (m) {
    const flipped = `${m[2].replace(/^sept\b/i, "sep")} ${m[1]}`;
    const day = parseWhen(flipped, todayStr);
    if (day) return { day, dayText: `${m[1]} ${m[2]}` };
  }
  return { day: "", dayText: "" };
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Day words and `#labels` as you type. Thin Inbox wrapper over the shared to-do Add parser
 * (`parseQuickAdd` / `parseWhen` in `js/todo/todoModel.js`). Do not fork day logic here — call the shared one.
 *
 * Inbox-only extras: strip URLs; keep every `#label` in `labels[]` (and in `title` when it is not a
 * list id); accept a day that is not only at the end / `12 dec` when the shared trailing parser finds none.
 * @param {string} text
 * @param {Date} [now]
 * @param {{ id: string, name: string }[]} lists required — same shape as parseQuickAdd; pass `[]` if none
 * @returns {{ day: string, dayText: string, labels: string[], title: string, listId: string }}
 */
export function parseHints(text, now = new Date(), lists) {
  if (!Array.isArray(lists)) {
    throw new TypeError("parseHints(text, now, lists): lists must be an array (pass [] if none)");
  }
  const noUrl = String(text || "").replace(/https?:\/\/\S+/gi, " ").replace(/\s+/g, " ").trim();
  const labels = [];
  for (const m of noUrl.matchAll(/(?:^|\s)#([A-Za-z][\w-]*)/g)) if (!labels.includes(m[1])) labels.push(m[1]);
  const todayStr = todoToday(now instanceof Date ? now : new Date(now));
  const isListTag = (name) =>
    lists.some(
      (x) =>
        x.id === name ||
        x.name.toLowerCase().replace(/\s+/g, "-") === name.toLowerCase() ||
        x.name.toLowerCase().replace(/\s+/g, "") === name.toLowerCase(),
    );
  // Drop ordinary #labels so a trailing day still reaches parseQuickAdd; keep #list tags for listId.
  const forQuick = noUrl
    .replace(/(?:^|\s)#([A-Za-z][\w-]*)/g, (all, name) => (isListTag(name) ? all : " "))
    .replace(/\s+/g, " ")
    .trim();
  const q = parseQuickAdd(forQuick, todayStr, lists);
  let day = q.due || "";
  let dayText = "";
  if (day) {
    const fromOrig = new RegExp(`(?:^|\\s)(?:(?:on|by|due|for)\\s+)?${DAY_TOKEN}(?=\\s*(?:#\\S+)?\\s*$)`, "i").exec(forQuick);
    dayText = (fromOrig && fromOrig[1].trim()) || day;
  } else {
    const fb = inboxDayElsewhere(noUrl.replace(/(?:^|\s)#[A-Za-z][\w-]*/g, " ").replace(/\s+/g, " ").trim(), todayStr);
    day = fb.day;
    dayText = fb.dayText;
  }
  // Title keeps non-list #tags; only list tags and the resolved day phrase are removed.
  let title = noUrl.replace(/(?:^|\s)#([A-Za-z][\w-]*)/g, (all, name) => (isListTag(name) ? " " : all));
  if (dayText) {
    title = title.replace(
      new RegExp(`(?:^|\\s)(?:(?:on|by|due|for)\\s+)?${escapeRe(dayText)}(?![\\w-])`, "i"),
      " ",
    );
  }
  title = title.replace(/\s+/g, " ").trim();
  return { day, dayText, labels, title, listId: q.listId || "" };
}

/** Which Inbox filter a capture's `source` belongs to: phone, add box, web or voice. */
export function sourceGroup(source) {
  const s = String(source || "").toLowerCase();
  if (/^(phone|share|satchel|sticky)/.test(s)) return "phone";
  if (/^(voice|recorder|google-home)/.test(s)) return "voice";
  if (/^(web|clipper|email|browser)/.test(s)) return "web";
  return "box";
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
  const pv = opts.preview || {};
  for (const k of ["title", "description", "site", "image"]) if (pv[k]) extra.push(`${k}: ${yamlValue(String(pv[k]))}`);
  if (opts.why && kind !== "link") extra.push(`why: ${yamlValue(String(opts.why).replace(/\s+/g, " ").trim())}`);
  const labels = (opts.labels || []).map((l) => String(l).trim()).filter(Boolean);
  if (labels.length) extra.push(`labels: ${yamlValue(labels)}`);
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
  // A link's "why keep this" line is the body under the link ([[Capture]] kinds table).
  const why = String(input?.why || "").replace(/\s+/g, " ").trim();
  return { body: kind === "link" && why ? `${text}

${why}` : text, kind, url, file: "" };
}

/** Safe file stem for a user's file name (no extension). */
export function fileStem(name) {
  const base = String(name || "").replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");
  return captureSlug(base);
}

/**
 * What the Inbox list and triage screen show for one capture note.
 * @returns {{ title: string, preview: string, kind: string, source: string, group: string, url: string, file: string,
 *   created: string, status: string, why: string, labels: string[], routed: object[], description: string, site: string,
 *   image: string, body: string }}
 */
export function parseCaptureItem(text, rel = "") {
  const { fm, body } = readFrontmatter(text);
  const lines = body.split("\n").map((l) => l.trim()).filter(Boolean);
  const kind = fm.kind || "note";
  const url = fm.url || extractUrl(lines[0] || "");
  const stem = String(rel).split("/").pop().replace(/\.md$/i, "");
  const clean = (l) => String(l || "").replace(/^#+\s*/, "").replace(/^📎\s*/, "").replace(/^[-*]\s\[[ xX]\]\s+/, "");
  let title = fm.title || clean(lines[0]) || stem;
  if (title.length > 90) title = `${title.slice(0, 89)}…`;
  const preview = (fm.title ? lines : lines.slice(1)).slice(0, 2).map(clean).join(" ").slice(0, 160);
  const why = fm.why || (kind === "link" ? lines.filter((l) => l !== url && !extractUrl(l)).join(" ") : "");
  const labels = Array.isArray(fm.labels) ? fm.labels : fm.labels ? [String(fm.labels)] : [];
  return {
    title,
    preview,
    kind,
    source: fm.source || "",
    group: sourceGroup(fm.source),
    url,
    file: fm.file || "",
    created: fm.created || fm.date || "",
    status: fm.status || "new",
    why: String(why || ""),
    labels,
    routed: Array.isArray(fm.routed) ? fm.routed.filter((r) => r && typeof r === "object") : [],
    description: fm.description || "",
    site: fm.site || "",
    image: fm.image || "",
    body: body.trim(),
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
