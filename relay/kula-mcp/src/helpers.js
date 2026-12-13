/** Pure helpers for the tool layer (no Cloudflare APIs, so they are tested in plain Node). */

export const STALE_AFTER_MIN = 30;

/** How old the mirror is, in whole minutes (null if Kula never pushed). */
export const ageMinutes = (lastPush, now = Date.now()) => (lastPush ? Math.max(0, Math.round((now - lastPush) / 60000)) : null);

const human = (min) => (min >= 2880 ? `${Math.round(min / 1440)} days` : min >= 120 ? `${Math.round(min / 60)} hours` : `${min} minutes`);

/** A one-line warning for read results when the mirror has not been refreshed lately, else null. */
export function staleWarning(lastPush, now = Date.now()) {
  const m = ageMinutes(lastPush, now);
  if (m === null) return "Kula has never pushed to this online copy, so it is empty. Open Kula on the laptop and press Back up now in Settings > Online copy.";
  if (m < STALE_AFTER_MIN) return null;
  return `Heads up: this is a copy of the vault from ${human(m)} ago, so notes written since may be missing or out of date. Open Kula on the laptop (it pushes on a timer) or press Back up now in Settings > Online copy.`;
}

/** Extra fields for kula_status: the plain-words state so an agent can say why results look old. */
export function statusExtras(s, now = Date.now()) {
  const m = ageMinutes(s.lastPush, now);
  const stale = m === null || m >= STALE_AFTER_MIN;
  const oldest = s.oldestPending ? Math.max(0, Math.round((now - s.oldestPending) / 60000)) : null;
  return {
    lastPushAgo: m === null ? "never" : `${m} min`,
    lastPushAt: s.lastPush ? new Date(s.lastPush).toISOString() : null,
    source: "mirror (a copy as of lastPushAt, not the live vault)",
    stale,
    summary: stale ? staleWarning(s.lastPush, now)
      : "Fresh: Kula pushed recently.",
    pendingNote: s.pendingChanges
      ? `${s.pendingChanges} proposed change(s) are waiting${oldest !== null ? ` (oldest ${human(oldest)})` : ""}. They are applied only when Rohan accepts them in Kula's suggestions list, so they stay pending while he hasn't looked.`
      : undefined,
  };
}

/** Headings of a note with line numbers and character offsets, so a long note's shape can be seen without its text. */
export function outline(text) {
  const out = [];
  let offset = 0, inFence = false;
  const lines = String(text).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*(```|~~~)/.test(l)) inFence = !inFence;
    const m = !inFence && /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
    if (m) out.push({ level: m[1].length, heading: m[2], line: i + 1, offset });
    offset += l.length + 1;
  }
  return out;
}

/** Frontmatter keys of a note (flat `key: value` lines only), or {}. */
export function frontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text));
  if (!m) return {};
  const out = {};
  for (const l of m[1].split(/\r?\n/)) { const k = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(l); if (k) out[k[1]] = k[2]; }
  return out;
}

/** A path as people and agents write it: backslashes, a leading slash, a leading "./". */
export const cleanPath = (p) => String(p ?? "").replace(/\\/g, "/").replace(/^\.?\/+/, "").trim();

// ---- front matter with lists (tags, aliases) -------------------------------------------------
/** { tags, aliases, props } from the YAML front matter: handles `key: [a, b]`, `key: a`, and `- item` lists. */
export function frontmatterFull(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text));
  const props = {}, tags = [], aliases = [];
  if (!m) return { props, tags, aliases };
  let listKey = null;
  const push = (k, v) => { v = String(v).trim().replace(/^["']|["']$/g, "").replace(/^#/, ""); if (!v) return; if (k === "tags" || k === "tag") tags.push(v); if (k === "aliases" || k === "alias") aliases.push(v); (props[k] ||= []).push(v); };
  for (const l of m[1].split(/\r?\n/)) {
    const item = /^\s+-\s+(.*)$/.exec(l);
    if (item && listKey) { push(listKey, item[1]); continue; }
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(l);
    if (!kv) continue;
    listKey = kv[1].toLowerCase();
    const v = kv[2].trim();
    if (!v) continue;
    if (v.startsWith("[") && v.endsWith("]")) for (const x of v.slice(1, -1).split(",")) push(listKey, x);
    else push(listKey, v);
  }
  return { props, tags, aliases };
}

/** Does a note carry this tag (frontmatter or inline #tag)? "exam/6" also matches "exam/6/x". */
export function hasTag(text, tag) {
  const want = String(tag).replace(/^#/, "").toLowerCase();
  const ok = (t) => { t = t.toLowerCase(); return t === want || t.startsWith(want + "/"); };
  if (frontmatterFull(text).tags.some(ok)) return true;
  const body = String(text).replace(/^---\r?\n[\s\S]*?\r?\n---/, "");
  for (const m of body.matchAll(/(?:^|\s)#([A-Za-z][\w/-]*)/g)) if (ok(m[1])) return true;
  return false;
}

/** Property match: key present, and (if value given) one of its values equals it, case-insensitively. */
export function hasProperty(text, key, value) {
  const vals = frontmatterFull(text).props[String(key).toLowerCase()];
  if (!vals) return false;
  return value === undefined || value === null || value === "" ? true : vals.some((v) => v.toLowerCase() === String(value).toLowerCase());
}

// ---- PDFs: pages are separated by a form feed -------------------------------------------------
export const pageOf = (text, index) => { let n = 1; for (let i = text.indexOf("\f"); i >= 0 && i < index; i = text.indexOf("\f", i + 1)) n++; return n; };

/** "3-5, 9" -> the text of those 1-based pages, with a header per page; null if the range is unusable. */
export function pagesSlice(text, spec) {
  const pages = String(text).split("\f");
  const want = new Set();
  for (const part of String(spec).split(",")) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(part);
    if (!m) return null;
    const a = +m[1], b = m[2] ? +m[2] : a;
    for (let p = a; p <= Math.min(b, a + 200); p++) want.add(p);
  }
  const out = [];
  for (const p of [...want].sort((x, y) => x - y)) if (p >= 1 && p <= pages.length) out.push({ page: p, text: pages[p - 1] });
  return { totalPages: pages.length, pages: out };
}

// ---- links ----------------------------------------------------------------------------------
const baseName = (s) => String(s).replace(/\\/g, "/").split("/").pop().replace(/\.md$/i, "").trim().toLowerCase();
/** Lower-cased note names a text links to ([[Name]], [[Name|x]], [[Name#h]], and [text](path/Name.md)). */
export function linkTargets(text) {
  const out = new Set();
  const t = String(text);
  for (const m of t.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)) out.add(baseName(m[1]));
  for (const m of t.matchAll(/\]\(([^)\s]+?\.md)(?:#[^)]*)?\)/gi)) { try { out.add(baseName(decodeURIComponent(m[1]))); } catch { out.add(baseName(m[1])); } }
  return out;
}

export const normTitle = (path) => baseName(path).normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// ---- sections and diffs ---------------------------------------------------------------------
/** Body under a heading, up to the next heading of the same or higher level (same rule Kula uses to replace it). */
export function sectionOf(text, heading) {
  const lines = String(text).split("\n");
  const want = String(heading).trim().toLowerCase();
  const i = lines.findIndex((l) => /^#{1,6}\s/.test(l) && l.replace(/^#{1,6}\s+/, "").trim().toLowerCase() === want);
  if (i < 0) return null;
  const level = lines[i].match(/^#+/)[0].length;
  let j = i + 1;
  while (j < lines.length && !(/^#{1,6}\s/.test(lines[j]) && lines[j].match(/^#+/)[0].length <= level)) j++;
  return lines.slice(i + 1, j).join("\n");
}

/** Immediate sub-folders and files under `prefix`, with counts, from a list of paths. */
export function folderCounts(paths, prefix = "") {
  const pre = String(prefix).replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const folders = new Map(); const files = [];
  for (const p of paths) {
    const norm = p.path.replace(/\\/g, "/");
    if (pre && !(norm.toLowerCase().startsWith(pre.toLowerCase() + "/"))) continue;
    const rest = pre ? norm.slice(pre.length + 1) : norm;
    const slash = rest.indexOf("/");
    if (slash < 0) { files.push({ name: rest, kind: p.kind, mtime: p.mtime }); continue; }
    const name = rest.slice(0, slash);
    const f = folders.get(name) || { name, notes: 0, pdfs: 0, newest: 0 };
    p.kind === "pdf" ? f.pdfs++ : f.notes++; f.newest = Math.max(f.newest, p.mtime || 0);
    folders.set(name, f);
  }
  return { folder: pre, folders: [...folders.values()].sort((a, b) => a.name.localeCompare(b.name)), files: files.sort((a, b) => a.name.localeCompare(b.name)) };
}

/** "3 days ago" / "just now" / "in 2 hours". */
export function agoText(ms, now = Date.now()) {
  const diff = Math.round((now - Number(ms)) / 1000);
  if (!Number.isFinite(diff) || !ms) return "";
  const abs = Math.abs(diff);
  if (abs < 60) return "just now";
  const [unit, size] = abs < 3600 ? ["minute", 60] : abs < 86400 ? ["hour", 3600] : abs < 86400 * 60 ? ["day", 86400] : abs < 86400 * 730 ? ["month", 86400 * 30.44] : ["year", 86400 * 365.25];
  const n = Math.max(1, Math.round(abs / size));
  const label = `${n} ${unit}${n === 1 ? "" : "s"}`;
  return diff >= 0 ? `${label} ago` : `in ${label}`;
}

/** The current time. The worker has no idea where the user is, so it is UTC unless the caller names an IANA zone. */
export function nowInfo(timeZone, date = new Date()) {
  let tz = timeZone || "UTC";
  let local;
  try { local = new Intl.DateTimeFormat("en-US", { timeZone: tz, dateStyle: "full", timeStyle: "short" }).format(date); }
  catch { tz = "UTC"; local = new Intl.DateTimeFormat("en-US", { timeZone: tz, dateStyle: "full", timeStyle: "short" }).format(date); }
  return { iso: date.toISOString(), local, timezone: tz, note: tz === "UTC" ? "UTC, because this online copy does not know your time zone. Pass timezone (for example America/Chicago) to see local time." : undefined };
}
