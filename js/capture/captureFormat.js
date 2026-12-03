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

/** First words → safe slug for the filename (or "capture"). */
export function captureSlug(text, max = 40) {
  const first = String(text || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .find(Boolean) || "";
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
  return [
    "---",
    "type: capture",
    "tags: [type/capture]",
    `date: ${date}`,
    `created: ${created}`,
    `source: ${source}`,
    "status: new",
    `kind: ${kind}`,
    "privacy: open",
    "---",
    "",
    text,
    "",
  ].join("\n");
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
