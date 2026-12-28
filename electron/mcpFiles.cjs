/**
 * Files an AI can reach through AI Access: Markdown notes, links to PDF pages, and images saved
 * into a vault's attachment folder.
 * - Only paths inside the allowed folders (Home's pinned folders, the folders added in AI Access,
 *   and the Obsidian vaults around them), narrowed further by the connection's own folder limits,
 *   minus the folders skipped in Settings → AI Access (for every AI, or for one connection).
 * - Writes are .md / .markdown notes and .png attachments only. Before a vault note is changed,
 *   the old/new text is stored in `.journal/blobs/` and the change is logged in `.journal/`
 *   (so Undo / Docs-style Restore can put it back). Notes outside a vault fall back to the app's
 *   backup folder. Nothing is ever deleted; undoing a newly created note moves it aside.
 * - Write tools take dryRun (a diff and a pending batch id, nothing on disk) and applyPending.
 * - A note open in the app with unsaved edits is changed through the app (liveNote hooks), so the
 *   editor and the AI never overwrite each other.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { markSelfWrite } = require("./fileSave.cjs");
const { findVaultRoot } = require("./studyFiles.cjs");
const { resolveNoteLink } = require("./noteFiles.cjs");
const { createJournal, newBatchId, unifiedDiff, sha1, putBlob, getBlobBuffer, noteFailure } = require("./journal.cjs");
const journalUndo = require("./journalUndo.cjs");
const approvalTiers = require("./approvalTiers.cjs");
const approvalInbox = require("./approvalInbox.cjs");
const approvalApply = require("./approvalApply.cjs");

const NOTE_MAX_BYTES = 2 * 1024 * 1024;
const FILE_MAX_BYTES = NOTE_MAX_BYTES;
const JSON_GET_MAX_CHARS = 32 * 1024;
const FILE_TEXT_EXT = /\.(json|jsonl|ndjson|yaml|yml|toml|csv|txt|canvas|xml|svg|ini|cfg|conf)$/i;
const JSON_EXT = /\.json$/i;
const IMAGE_MAX_BYTES = 30 * 1024 * 1024;
const ATTACHMENT_READ_MAX = 8 * 1024 * 1024;
const MCP_IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i;
const MCP_IMAGE_MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };
const TAG_NOTES_MAX = 200;
const TODO_MAX = 500;
const WALK_MAX_FILES = 50000;
const WALK_MAX_DEPTH = 24;
const SEARCH_MAX_HITS = 200;
const SEARCH_PDFS_MAX_MATCHES = 50;
const SEARCH_PDFS_MAX_PDFS = 200;
const VAULT_CHECK_MAX_BROKEN = 200;
const VAULT_CHECK_MAX_NOTES = 5000;
const GREP_MAX_HITS = 500;
const READ_MANY_MAX = 20;
/** Cap for md_batch / md_write_many (bulk study rewrites need more than a chatty 20). */
const BATCH_MAX = 80;
const CACHE_MAX_CHARS = 100 * 1024 * 1024;
const { shouldSkipDirName, isIgnored, findVaultRootSync } = require("./kulaIgnore.cjs");
const privacyZones = require("./privacyZones.cjs");
const NOTE_EXT = /\.(md|markdown)$/i;
const FIND_EXT = { notes: NOTE_EXT, pdfs: /\.pdf$/i, all: /\.(md|markdown|pdf|txt|canvas)$/i };

/** `code` is the reason an AI can branch on: not_found, not_allowed, stale, too_large, … */
class McpFileError extends Error {
  constructor(message, code = "invalid") {
    super(message);
    this.code = code;
  }
}

function keyOf(p) {
  return path.resolve(String(p)).toLowerCase();
}

function isInside(child, parent) {
  const c = keyOf(child);
  const p = keyOf(parent);
  return c === p || c.startsWith(p.endsWith(path.sep) ? p : `${p}${path.sep}`);
}

function toPosix(p) {
  return String(p).split(path.sep).join("/");
}

async function exists(p) {
  return Boolean(await fs.promises.stat(p).catch(() => null));
}

function looksBinary(buf) {
  const n = Math.min(buf.length, 8192);
  for (let i = 0; i < n; i += 1) if (buf[i] === 0) return true;
  return false;
}

function decodeJsonPointer(token) {
  return String(token).replace(/~1/g, "/").replace(/~0/g, "~");
}

/** Dot path (`a.b.0.c`) or JSON Pointer (`/a/b/0/c`). */
function queryParts(query) {
  const q = String(query ?? "").trim();
  if (!q || q === "/") return [];
  if (q.startsWith("/")) return q.slice(1).split("/").map(decodeJsonPointer);
  return q.split(".").filter((p) => p.length > 0);
}

function valueAtPath(doc, query) {
  const parts = queryParts(query);
  if (!parts.length) return { found: true, value: doc };
  let cur = doc;
  for (const key of parts) {
    if (cur == null || typeof cur !== "object") return { found: false, value: undefined };
    if (Array.isArray(cur)) {
      const i = Number(key);
      if (!Number.isInteger(i) || i < 0 || i >= cur.length) return { found: false, value: undefined };
      cur = cur[i];
    } else if (!Object.prototype.hasOwnProperty.call(cur, key)) return { found: false, value: undefined };
    else cur = cur[key];
  }
  return { found: true, value: cur };
}

/**
 * Deep-clone `doc`, set `query` to `value` (dot path or JSON Pointer).
 * Creates missing object/array keys along the path; refuses to replace a scalar intermediate.
 */
function setValueAtPath(doc, query, value) {
  const parts = queryParts(query);
  if (!parts.length) return { found: true, doc: value };
  const root = Array.isArray(doc) ? doc.slice() : { ...(doc && typeof doc === "object" ? doc : {}) };
  let cur = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    const nextKey = parts[i + 1];
    const asIndex = Number.isInteger(Number(nextKey)) && String(Number(nextKey)) === String(nextKey);
    if (Array.isArray(cur)) {
      const idx = Number(key);
      if (!Number.isInteger(idx) || idx < 0) return { found: false, doc };
      if (cur[idx] == null) cur[idx] = asIndex ? [] : {};
      else if (typeof cur[idx] !== "object") return { found: false, doc };
      else cur[idx] = Array.isArray(cur[idx]) ? cur[idx].slice() : { ...cur[idx] };
      cur = cur[idx];
    } else {
      if (cur[key] == null) cur[key] = asIndex ? [] : {};
      else if (typeof cur[key] !== "object") return { found: false, doc };
      else cur[key] = Array.isArray(cur[key]) ? cur[key].slice() : { ...cur[key] };
      cur = cur[key];
    }
  }
  const last = parts[parts.length - 1];
  if (Array.isArray(cur)) {
    const idx = Number(last);
    if (!Number.isInteger(idx) || idx < 0) return { found: false, doc };
    cur[idx] = value;
  } else cur[last] = value;
  return { found: true, doc: root };
}

function yamlScalar(v) {
  if (v === true || v === false) return String(v);
  if (v == null) return "null";
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  const s = String(v);
  if (/^[\w./+-]+$/.test(s) && !/^(true|false|null)$/i.test(s)) return s;
  return JSON.stringify(s);
}

/** Rebuild a simple YAML frontmatter block from a plain object (scalars + string arrays). */
function serializeFrontmatter(obj) {
  const keys = Object.keys(obj || {});
  if (!keys.length) return "";
  const lines = ["---"];
  for (const key of keys) {
    const v = obj[key];
    if (Array.isArray(v)) lines.push(`${key}: [${v.map(yamlScalar).join(", ")}]`);
    else lines.push(`${key}: ${yamlScalar(v)}`);
  }
  lines.push("---", "");
  return lines.join("\n");
}

/** Merge/overwrite frontmatter keys; `null`/`undefined` removes a key. Preserves body. */
function setFrontmatterProps(text, props = {}) {
  const fm = parseFrontmatter(text);
  const body = bodyAfterFrontmatter(text);
  const next = { ...fm };
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null) delete next[k];
    else next[k] = v;
  }
  const head = serializeFrontmatter(next);
  return head ? head + body.replace(/^\uFEFF/, "") : body.replace(/^\uFEFF/, "");
}

/** Where `doc` gets `block`: at the end, the start (after frontmatter), or the end of a heading's section. */
function insertMarkdown(doc, block, position = "end") {
  const text = String(doc || "");
  const add = String(block || "").replace(/^\n+|\n+$/g, "");
  if (!add) return text;
  const pos = typeof position === "string" ? { at: position } : position || { at: "end" };
  const lines = text.split("\n");
  const joinAt = (i) => {
    const before = lines.slice(0, i);
    const after = lines.slice(i);
    while (before.length && before[before.length - 1].trim() === "") before.pop();
    const head = before.length ? `${before.join("\n")}\n\n` : "";
    const tail = after.length && after.some((l) => l.trim()) ? `\n\n${after.join("\n").replace(/^\n+/, "")}` : "\n";
    return `${head}${add}${tail}`;
  };
  if (pos.at === "start") {
    let i = 0;
    if (/^\uFEFF?---\s*$/.test(lines[0] || "")) {
      const end = lines.findIndex((l, k) => k > 0 && /^(---|\.\.\.)\s*$/.test(l));
      if (end > 0) i = end + 1;
    }
    if (i === 0) return text.trim() ? `${add}\n\n${text.replace(/^\n+/, "")}` : `${add}\n`;
    const before = lines.slice(0, i).join("\n");
    const after = lines.slice(i).join("\n").replace(/^\n+/, "");
    return `${before}\n\n${add}\n${after ? `\n${after}` : ""}`;
  }
  if (pos.at === "afterHeading" && pos.heading) {
    const want = String(pos.heading).replace(/^#+\s*/, "").trim().toLowerCase();
    let fence = false;
    let found = -1;
    let level = 0;
    for (let i = 0; i < lines.length; i += 1) {
      if (/^(```|~~~)/.test(lines[i])) fence = !fence;
      const h = !fence && /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(lines[i]);
      if (!h) continue;
      if (found < 0 && h[2].trim().toLowerCase() === want) {
        found = i;
        level = h[1].length;
      } else if (found >= 0 && h[1].length <= level) {
        return joinAt(i);
      }
    }
    if (found < 0) throw new McpFileError(`There's no heading "${pos.heading}" in this note.`, "not_found");
    return joinAt(lines.length);
  }
  if (!text.trim()) return `${add}\n`;
  return `${text.replace(/\s+$/, "")}\n\n${add}\n`;
}

/** Headings outside code fences: { level, text, line (0-based) }. */
function headingsOf(lines) {
  const out = [];
  let fence = false;
  for (let i = 0; i < lines.length; i += 1) {
    if (/^(```|~~~)/.test(lines[i])) fence = !fence;
    const h = !fence && /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(lines[i]);
    if (h) out.push({ level: h[1].length, text: h[2].trim(), line: i });
  }
  return out;
}

/**
 * Replace everything under `heading` (up to the next heading of the same or higher level) with
 * `body`. The heading line stays. `occurrence` picks among headings with the same text.
 */
function replaceSection(doc, heading, body, { occurrence = 0 } = {}) {
  const lines = String(doc || "").split("\n");
  const want = String(heading || "").replace(/^#+\s*/, "").trim().toLowerCase();
  if (!want) throw new McpFileError("Say which heading.", "invalid");
  const all = headingsOf(lines);
  const matches = all.filter((h) => h.text.toLowerCase() === want);
  if (!matches.length) throw new McpFileError(`There's no heading "${heading}" in this note. md_outline lists them.`, "not_found");
  if (matches.length > 1 && !occurrence) {
    throw new McpFileError(`"${heading}" is a heading ${matches.length} times (lines ${matches.map((m) => m.line + 1).join(", ")}). Pass occurrence (1 = first).`, "ambiguous");
  }
  const target = matches[Math.max(0, (occurrence || 1) - 1)];
  if (!target) throw new McpFileError(`There are only ${matches.length} headings "${heading}".`, "not_found");
  const next = all.find((h) => h.line > target.line && h.level <= target.level);
  const end = next ? next.line : lines.length;
  const add = String(body ?? "").replace(/^\n+|\s+$/g, "");
  const before = lines.slice(0, target.line + 1);
  const after = lines.slice(end);
  const mid = add ? ["", ...add.split("\n"), ""] : [""];
  if (!after.length) {
    while (mid.length && mid[mid.length - 1] === "") mid.pop();
    return `${[...before, ...mid].join("\n")}\n`;
  }
  return [...before, ...mid, ...after].join("\n");
}

/** Headings, block ids and frontmatter keys of a note: its shape without the body. */
function outlineOf(text) {
  const lines = String(text || "").split("\n");
  const fm = /^\uFEFF?---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(text);
  const frontmatter = fm ? [...fm[1].matchAll(/^([A-Za-z0-9_-][^:\n]*?)\s*:/gm)].map((m) => m[1].trim()) : [];
  const headings = headingsOf(lines).map((h) => ({ level: h.level, text: h.text, line: h.line + 1 }));
  const blocks = [];
  let fence = false;
  for (let i = 0; i < lines.length; i += 1) {
    if (/^(```|~~~)/.test(lines[i])) fence = !fence;
    const b = !fence && /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/.exec(lines[i]);
    if (b) blocks.push({ id: b[1], line: i + 1 });
  }
  return { lines: lines.length, frontmatter, headings, blocks };
}

/** Body text after YAML frontmatter (if any). */
function bodyAfterFrontmatter(text) {
  const m = /^\uFEFF?---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(String(text || ""));
  return m ? String(text).slice(m[0].length) : String(text || "");
}

/** Simple YAML-ish frontmatter: scalars, inline lists, and `- item` lists. */
function parseFrontmatter(text) {
  const m = /^\uFEFF?---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)/.exec(String(text || ""));
  if (!m) return {};
  const out = {};
  let key = null;
  let buf = [];
  const parseScalar = (s) => {
    const t = String(s || "").trim();
    if (!t) return "";
    if (t === "true") return true;
    if (t === "false") return false;
    if (t === "null" || t === "~") return null;
    if (/^-?\d+$/.test(t)) return Number(t);
    if (/^-?\d*\.\d+$/.test(t)) return Number(t);
    const q = /^(['"])(.*)\1$/.exec(t);
    if (q) return q[2];
    return t;
  };
  const flush = () => {
    if (!key) return;
    const lines = buf.map((l) => l.trimEnd());
    const inline = lines.join("\n").trim();
    if (lines.length && lines.every((l) => /^-\s/.test(l))) out[key] = lines.map((l) => parseScalar(l.replace(/^-\s*/, "")));
    else if (inline.startsWith("[") && inline.endsWith("]")) {
      const inner = inline.slice(1, -1).trim();
      out[key] = inner ? inner.split(",").map((x) => parseScalar(x.trim())) : [];
    } else out[key] = parseScalar(inline);
    key = null;
    buf = [];
  };
  for (const line of m[1].split("\n")) {
    const kv = /^([A-Za-z0-9_-][^:\n]*?)\s*:\s*(.*)$/.exec(line);
    if (kv && !/^\s/.test(line)) {
      flush();
      key = kv[1].trim();
      const rest = kv[2];
      buf = rest === "" ? [] : [rest];
      if (rest && rest.startsWith("[") && rest.includes("]")) flush();
    } else if (key) buf.push(line);
  }
  flush();
  return out;
}

/** `#tags` in the note body, outside code fences. */
function inlineTagsOf(text) {
  const tags = new Set();
  let fence = false;
  for (const line of bodyAfterFrontmatter(text).split("\n")) {
    if (/^(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    const re = /(?:^|[\s(,])#([a-zA-Z][\w/-]*)/g;
    let hit;
    while ((hit = re.exec(line))) tags.add(hit[1].toLowerCase());
  }
  return [...tags];
}

/** Frontmatter `tags:` plus inline `#tags`. */
function tagsFromNote(text) {
  const fm = parseFrontmatter(text);
  const tags = new Set(inlineTagsOf(text));
  const raw = fm.tags;
  if (Array.isArray(raw)) raw.forEach((t) => tags.add(String(t).replace(/^#/, "").toLowerCase()));
  else if (typeof raw === "string") {
    raw.split(/[\s,]+/).forEach((t) => {
      const x = t.replace(/^#/, "").trim();
      if (x) tags.add(x.toLowerCase());
    });
  }
  return [...tags];
}

function tagMatches(noteTags, want) {
  const w = String(want || "").replace(/^#/, "").trim().toLowerCase();
  return Boolean(w && noteTags.some((t) => t === w || t.startsWith(`${w}/`)));
}

/** A heading section or `^block` line slice (1-based line range). */
function sliceNote(text, { heading, block, occurrence = 1 } = {}) {
  const lines = String(text || "").split("\n");
  if (block) {
    const id = String(block).replace(/^\^/, "").trim();
    if (!id) throw new McpFileError("Say which block id.", "invalid");
    let fence = false;
    for (let i = 0; i < lines.length; i += 1) {
      if (/^(```|~~~)/.test(lines[i])) fence = !fence;
      if (fence) continue;
      const b = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/.exec(lines[i]);
      if (b && b[1] === id) return { text: lines[i], lineStart: i + 1, lineEnd: i + 1, kind: "block", id };
    }
    throw new McpFileError(`There's no block id ^${id} in this note. md_outline lists them.`, "not_found");
  }
  if (heading) {
    const want = String(heading).replace(/^#+\s*/, "").trim().toLowerCase();
    const all = headingsOf(lines);
    const matches = all.filter((h) => h.text.toLowerCase() === want);
    if (!matches.length) throw new McpFileError(`There's no heading "${heading}" in this note. md_outline lists them.`, "not_found");
    const target = matches[Math.max(0, (occurrence || 1) - 1)];
    if (!target) throw new McpFileError(`There are only ${matches.length} headings "${heading}".`, "not_found");
    const next = all.find((h) => h.line > target.line && h.level <= target.level);
    const end = next ? next.line : lines.length;
    const slice = lines.slice(target.line, end);
    return { text: slice.join("\n"), lineStart: target.line + 1, lineEnd: end, kind: "heading", heading: target.text };
  }
  return null;
}

function formatObsidianDate(fmt, d) {
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  const day = d.getDate();
  const pad2 = (n) => String(n).padStart(2, "0");
  return String(fmt || "YYYY-MM-DD")
    .replace(/YYYY/g, String(y))
    .replace(/YY/g, String(y).slice(-2))
    .replace(/MM/g, pad2(m))
    .replace(/M(?!M)/g, String(m))
    .replace(/DD/g, pad2(day))
    .replace(/D(?!D)/g, String(day));
}

function isBoundary(s, i) {
  if (i <= 0) return true;
  const prev = s[i - 1];
  if (/[\s/_\-.()[\],]/.test(prev)) return true;
  return /\d/.test(prev) !== /\d/.test(s[i]);
}

/** Same ranking as Home's quick open (js/home/homeModel.js fuzzyScore); 0 = no match. */
function fuzzyScore(query, name, rel = "") {
  const tokens = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return 1;
  const n = String(name || "").toLowerCase();
  const p = `${String(rel || "").toLowerCase()}/${n}`;
  let total = 0;
  for (const t of tokens) {
    let s = 0;
    let i = n.indexOf(t);
    if (i >= 0) s = 100 + (i === 0 ? 40 : isBoundary(n, i) ? 25 : 0);
    else if ((i = p.indexOf(t)) >= 0) s = 55 + (isBoundary(p, i) ? 20 : 0);
    else {
      for (const seg of p.split("/")) {
        let si = 0;
        let first = -1;
        let gaps = 0;
        let hits = 0;
        for (const ch of t) {
          const at = seg.indexOf(ch, si);
          if (at < 0) {
            first = -2;
            break;
          }
          if (first === -1) first = at;
          else gaps += at - si;
          if (isBoundary(seg, at)) hits += 1;
          si = at + 1;
        }
        if (first >= 0) s = Math.max(s, Math.max(4, 30 + hits * 6 - gaps * 2 - (first > 0 && !isBoundary(seg, first) ? 10 : 0)));
      }
    }
    if (!s) return 0;
    total += s;
  }
  return total - Math.min(30, p.length / 8);
}

/**
 * Folder for new attachments, as Obsidian's "Default location for new attachments" says:
 * "/" or unset = vault root, "./" = next to the note, "./sub" = a subfolder next to the note,
 * anything else = that folder inside the vault. No vault: next to the note.
 */
function resolveAttachmentDir(vaultRoot, noteDir, setting) {
  if (!vaultRoot) return noteDir;
  const s = String(setting ?? "/").trim().replace(/\\/g, "/");
  let dir;
  if (!s || s === "/") dir = vaultRoot;
  else if (s === "." || s === "./") dir = noteDir;
  else if (s.startsWith("./")) dir = path.join(noteDir, ...s.slice(2).split("/").filter(Boolean));
  else dir = path.join(vaultRoot, ...s.replace(/^\/+/, "").split("/").filter(Boolean));
  // A setting that climbs out of the vault (or the note's folder) falls back to the vault root.
  if (!isInside(dir, vaultRoot) && !isInside(dir, noteDir)) return vaultRoot;
  return dir;
}

function safeFileStem(name) {
  return String(name || "image")
    .replace(/\.[a-z0-9]{1,5}$/i, "")
    .replace(/[<>:"/\\|?*\u0000-\u001f#^[\]|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "image";
}

/** "name.png", or "name 2.png", "name 3.png"… when taken. */
async function uniqueFile(dir, stem, ext) {
  for (let n = 1; n < 1000; n += 1) {
    const name = n === 1 ? `${stem}${ext}` : `${stem} ${n}${ext}`;
    if (!(await exists(path.join(dir, name)))) return name;
  }
  return `${stem} ${crypto.randomBytes(3).toString("hex")}${ext}`;
}

function wikiTarget(s) {
  return String(s).replace(/[[\]|#^]/g, " ").replace(/\s+/g, " ").trim();
}

/** Every link in a note: [[target#sub|label]], ![[...]], [label](target#sub). */
function noteLinks(text) {
  const out = [];
  const wiki = /!?\[\[([^\]|#]*)(#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;
  let m;
  while ((m = wiki.exec(text))) out.push({ target: m[1].trim(), sub: (m[2] || "").slice(1), index: m.index });
  const md = /!?\[[^\]]*\]\(<?([^)>\s]+)>?(?:\s+"[^"]*")?\)/g;
  while ((m = md.exec(text))) {
    let t = m[1];
    if (/^[a-z]+:/i.test(t) && !/^file:/i.test(t)) continue;
    const hash = t.indexOf("#");
    const sub = hash >= 0 ? t.slice(hash + 1) : "";
    if (hash >= 0) t = t.slice(0, hash);
    try {
      t = decodeURIComponent(t);
    } catch {
      /* keep raw */
    }
    out.push({ target: t.trim(), sub, index: m.index });
  }
  return out;
}

function lineAt(text, index) {
  const start = text.lastIndexOf("\n", index - 1) + 1;
  const end = text.indexOf("\n", index);
  return text.slice(start, end < 0 ? text.length : end).trim().slice(0, 240);
}

function lineOfIndex(text, index) {
  return String(text || "").slice(0, Math.max(0, index)).split("\n").length;
}

function decodeLinkSub(sub) {
  try {
    return decodeURIComponent(String(sub || "").replace(/^#+/, ""));
  } catch {
    return String(sub || "").replace(/^#+/, "");
  }
}

function titleOf(text, file) {
  const fm = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)/.exec(text);
  const t = fm && /^title\s*:\s*["']?(.+?)["']?\s*$/im.exec(fm[1]);
  if (t) return t[1].trim();
  const h1 = /^#\s+(.+?)\s*#*\s*$/m.exec(text);
  return h1 ? h1[1].trim() : path.basename(file).replace(NOTE_EXT, "");
}

/**
 * @param {{
 *   getRoots: () => Array<string|{ path: string, kind?: string }>, // folders the AI may use (absolute)
 *   getExcluded?: () => string[],             // folders skipped for every AI (absolute)
 *   backupDir: string,
 *   liveNote?: { get: (abs: string) => Promise<string|null>, set: (abs: string, text: string) => Promise<any> },
 *   now?: () => number,
 *   device?: string,                         // journal folder name (default: this PC's name)
 *   journal?: ReturnType<typeof createJournal>,
 *   getApprovalPolicy?: () => "risky"|"edits",  // which AI writes wait in the approvals inbox (default "risky")
 * }} deps
 */
function createMcpFiles(deps) {
  const now = deps.now || (() => Date.now());
  const journal = deps.journal || createJournal({ device: deps.device, now });
  /** backup id → { target, version: legacy .versions file|null, backup: string|null, batchId } for in-session Undo. */
  const backups = new Map();
  /** batch id → backup ids of its notes (Undo on a batch id undoes them all). */
  const batches = new Map();
  /** abs key → { mtimeMs, size, text }; Map order = least recently used first. */
  const noteCache = new Map();
  let cacheChars = 0;

  async function vaultRootsOf(roots) {
    const out = [];
    for (const r of roots) {
      const v = await findVaultRoot(path.join(r, "_")).catch(() => null);
      if (v) out.push(v);
    }
    return out;
  }

  /** Every global root with where it came from: pinned (Home), added (AI Access) or vault. */
  async function globalRoots() {
    const given = (deps.getRoots() || [])
      .map((r) => (typeof r === "string" ? { path: r, kind: "pinned" } : r))
      .filter((r) => r && typeof r.path === "string" && path.isAbsolute(r.path));
    const all = [...given, ...(await vaultRootsOf(given.map((r) => r.path))).map((p) => ({ path: p, kind: "vault" }))];
    const uniq = [];
    for (const r of all) {
      const abs = path.resolve(r.path);
      const have = uniq.find((u) => keyOf(u.path) === keyOf(abs));
      if (have) {
        if (r.kind === "vault") have.kind = "vault";
      } else uniq.push({ path: abs, kind: r.kind || "pinned" });
    }
    return uniq;
  }

  /** Global allowed folders (pinned + added + their vaults), narrowed by the connection's limits. */
  async function rootsFor(conn) {
    const uniq = (await globalRoots()).map((r) => r.path);
    const limits = conn?.folders || [];
    if (!limits.length) return uniq;
    return limits.filter((l) => uniq.some((r) => isInside(l, r)));
  }

  /** Folders skipped for this connection: the global list plus its own. */
  function excludedFor(conn) {
    const list = [...(deps.getExcluded?.() || []), ...(conn?.excluded || [])];
    return list.filter((p) => typeof p === "string" && path.isAbsolute(p)).map((p) => path.resolve(p));
  }

  function skippedBy(abs, excluded) {
    return excluded.find((x) => isInside(abs, x)) || "";
  }

  function noRootsError() {
    return new McpFileError("The AI can't see any folders yet. In Kula, pin a folder on Home or add one in Settings → AI Access.", "no_folders");
  }

  /** Absolute path for `p` if it's inside an allowed folder (symlinks resolved), else an error. */
  async function allowed(p, conn, { exts = null, mustExist = false } = {}) {
    if (typeof p !== "string" || !p.trim()) throw new McpFileError("Missing file path.");
    const roots = await rootsFor(conn);
    if (!roots.length) throw noRootsError();
    let abs;
    if (path.isAbsolute(p)) abs = path.resolve(p);
    else if (roots.length === 1) abs = path.resolve(roots[0], p);
    else {
      // Vault-relative ("Medical School/CSI/Adrenal.md"): the one root it exists under.
      const found = [];
      for (const r of roots) if (await exists(path.resolve(r, p))) found.push(path.resolve(r, p));
      const uniqFound = [...new Map(found.map((f) => [keyOf(f), f])).values()];
      if (uniqFound.length === 1) abs = uniqFound[0];
      else throw new McpFileError(`Use a full path. The folders the AI can use are: ${roots.join("; ")}`, "invalid");
    }
    if (exts && !exts.test(abs)) throw new McpFileError(`Only ${exts === NOTE_EXT ? "Markdown (.md) notes" : "those file types"} can be used here.`, "invalid");
    if (!roots.some((r) => isInside(abs, r))) {
      throw new McpFileError(`"${abs}" is outside the folders the AI can use (${roots.join("; ")}). Add its folder in Settings → AI Access.`, "not_allowed");
    }
    const skipped = skippedBy(abs, excludedFor(conn));
    if (skipped) {
      const error = new McpFileError(`"${abs}" is in "${skipped}", which the user set the AI to skip (Settings → AI Access → What AIs can reach).`, "not_allowed");
      error.skipped = true;
      throw error;
    }
    const zone = privacyZones.zoneForPath(abs, privacyZones.normalizeZones(deps.getPrivacyZones?.()));
    if (privacyZones.blocksOnlineAi(zone)) {
      const error = new McpFileError(
        `"${abs}" is in privacy zone "${zone.name}" (${zone.level}). Online AI / MCP cannot read or write it.`,
        "not_allowed",
      );
      error.privacyZone = zone.name;
      error.privacyLevel = zone.level;
      throw error;
    }
    // The nearest existing folder must also be inside after resolving links/junctions.
    let probe = abs;
    for (let i = 0; i < 64; i += 1) {
      const real = await fs.promises.realpath(probe).catch(() => null);
      if (real) {
        const realRoots = await Promise.all(roots.map((r) => fs.promises.realpath(r).catch(() => r)));
        if (!realRoots.some((r) => isInside(real, r))) throw new McpFileError(`"${abs}" leads outside the allowed folders.`, "not_allowed");
        break;
      }
      const up = path.dirname(probe);
      if (up === probe) break;
      probe = up;
    }
    if (mustExist && !(await exists(abs))) throw new McpFileError(`There's no file at "${abs}".`, "not_found");
    return abs;
  }

  async function readNoteFile(abs) {
    const st = await fs.promises.stat(abs).catch(() => null);
    if (!st?.isFile()) return null;
    if (st.size > NOTE_MAX_BYTES) throw new McpFileError("That note is over 2 MB.", "too_large");
    const raw = await fs.promises.readFile(abs, "utf8");
    return { raw, text: raw.replace(/\r\n?/g, "\n"), crlf: /\r\n/.test(raw), mtimeMs: st.mtimeMs, size: st.size };
  }

  /** A note's text for searching, re-read only when its modified time or size changed. */
  async function cachedText(abs, st) {
    const key = keyOf(abs);
    const hit = noteCache.get(key);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
      noteCache.delete(key);
      noteCache.set(key, hit);
      return hit.text;
    }
    const text = (await fs.promises.readFile(abs, "utf8").catch(() => "")).replace(/\r\n?/g, "\n");
    if (hit) cacheChars -= hit.text.length;
    noteCache.delete(key);
    noteCache.set(key, { mtimeMs: st.mtimeMs, size: st.size, text });
    cacheChars += text.length;
    for (const [k, v] of noteCache) {
      if (cacheChars <= CACHE_MAX_CHARS) break;
      noteCache.delete(k);
      cacheChars -= v.text.length;
    }
    return text;
  }

  async function backupCopy(abs) {
    const day = new Date(now()).toISOString().slice(0, 10);
    const dir = path.join(deps.backupDir, day);
    await fs.promises.mkdir(dir, { recursive: true });
    const stamp = new Date(now()).toISOString().slice(11, 19).replace(/:/g, "");
    const dest = path.join(dir, `${stamp}-${crypto.randomBytes(3).toString("hex")}-${path.basename(abs)}`);
    await fs.promises.copyFile(abs, dest);
    return dest;
  }

  async function atomicWrite(abs, data) {
    await fs.promises.mkdir(path.dirname(abs), { recursive: true });
    const tmp = `${abs}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.ope-tmp`;
    markSelfWrite(abs);
    markSelfWrite(tmp);
    await fs.promises.writeFile(tmp, data);
    try {
      await fs.promises.rename(tmp, abs);
    } catch (error) {
      await fs.promises.unlink(tmp).catch(() => {});
      throw error;
    }
    markSelfWrite(abs);
  }

  /** Vault the note lives in (where .journal goes), or "" for a loose note. */
  async function vaultOf(abs) {
    return (await findVaultRoot(abs).catch(() => null)) || "";
  }

  const relIn = (vault, abs) => (vault ? toPosix(path.relative(vault, abs)) : abs);

  /**
   * What changing a note with `transform(currentText) → newText` would do; touches nothing on disk.
   * A note open in the app with unsaved edits is the base (changes go through the app).
   * `chain` (a batch) hands later edits to the same note the text the earlier ones produced.
   */
  async function planNote(abs, transform, { create = false, expectMtime = null, chain = null, op = "" } = {}) {
    const prior = chain?.get(keyOf(abs));
    let disk;
    let live;
    if (prior) {
      ({ disk, live } = prior);
    } else {
      disk = await readNoteFile(abs);
      if (!disk && !create) throw new McpFileError(`There's no note at "${abs}". Use md_write to create it.`, "not_found");
      if (disk && expectMtime != null && Math.abs(disk.mtimeMs - Number(expectMtime)) > 1) {
        throw new McpFileError(`The note changed since you read it (now mtimeMs ${disk.mtimeMs}). Read it again (md_read or md_outline) and retry.`, "stale");
      }
      live = deps.liveNote ? await deps.liveNote.get(abs).catch(() => null) : null;
    }
    const base = prior ? prior.next : live ?? disk?.text ?? "";
    const next = String(transform(base) ?? "").replace(/\r\n?/g, "\n");
    if (Buffer.byteLength(next, "utf8") > NOTE_MAX_BYTES) throw new McpFileError("The note would be over 2 MB.", "too_large");
    if (prior) {
      prior.next = next;
      prior.ops.push(op);
      return prior;
    }
    const plan = { abs, disk, live, base, next, created: !disk, ops: [op] };
    chain?.set(keyOf(abs), plan);
    return plan;
  }

  const planChanged = (plan) => plan.created || plan.next !== plan.base;

  /** Door C: AI writes should carry task_id / rules_version; begin a session if needed. */
  async function agentTaskForWrite(actor) {
    if (approvalTiers.isHumanActor(actor)) return {};
    let agentTask = typeof deps.getAgentTask === "function" ? deps.getAgentTask() || {} : {};
    if (agentTask.task_id && agentTask.rules_version) return agentTask;
    if (typeof deps.ensureAgentSession === "function") {
      try {
        await deps.ensureAgentSession({});
      } catch {
        /* session optional when no vault hint */
      }
      agentTask = typeof deps.getAgentTask === "function" ? deps.getAgentTask() || {} : {};
    }
    return agentTask || {};
  }

  /**
   * Write one plan: snapshot before/after into .journal/blobs (vault) or mcp-backups (non-vault),
   * change the note, journal it. Returns { path, created, changed, backupId, batchId, mtimeMs, text }.
   */
  async function commitPlan(plan, { batchId, actor, tool, reason = "" }) {
    const { abs, disk, live, next } = plan;
    const id = crypto.randomBytes(6).toString("hex");
    const vault = await vaultOf(abs);
    const before = disk ? (live ?? disk.raw) : null;
    // Vault history = blobs + journal. Non-vault: copy into the app backup folder for Undo.
    // Keep the before-bytes in memory so toast/session Undo works without a .versions file.
    const backup = disk && !vault ? await backupCopy(abs) : null;
    const beforeBuf = before == null ? null : Buffer.from(typeof before === "string" ? before : before);
    // What lands on disk (CRLF kept); a live note is saved by the app, so `next` is our best guess.
    const written = live == null && disk?.crlf ? next.replace(/\n/g, "\r\n") : next;
    const baseHash = vault && before != null ? await putBlob(vault, before) : "";
    const newHash = vault ? await putBlob(vault, written) : "";
    backups.set(id, { target: abs, version: null, backup, beforeBuf, baseHash, batchId, actor });
    if (live != null) {
      await deps.liveNote.set(abs, next);
    } else {
      await atomicWrite(abs, written);
    }
    const st = await fs.promises.stat(abs).catch(() => null);
    const agentTask = await agentTaskForWrite(actor);
    const why = String(reason || "").slice(0, 300);
    await journal.append(vault, {
      batch_id: batchId,
      actor,
      task_id: String(agentTask.task_id || ""),
      rules_version: String(agentTask.rules_version || ""),
      kind: "note",
      tool: tool || plan.ops.join("+"),
      op: plan.ops.join("+"),
      path: relIn(vault, abs),
      created: !disk,
      version: "",
      before_sha1: before == null ? "" : sha1(before),
      after_sha1: sha1(next),
      base_hash: baseHash,
      new_hash: newHash,
      ...(why ? { reason: why } : {}),
      approval: { state: "auto" },
    });
    return { path: abs, created: !disk, changed: true, backupId: id, batchId, version: "", mtimeMs: st?.mtimeMs || 0, text: next };
  }

  const unchangedResult = (plan) => ({ path: plan.abs, created: false, changed: false, backupId: "", mtimeMs: plan.disk?.mtimeMs || 0, text: plan.next });

  function dryResult(plan, batchId) {
    return {
      path: plan.abs,
      created: plan.created,
      changed: planChanged(plan),
      dryRun: true,
      batchId,
      mtimeMs: plan.disk?.mtimeMs || 0,
      diff: unifiedDiff(plan.created ? "" : plan.base, plan.next, path.basename(plan.abs)),
    };
  }

  /** Classify one plan for the approval tiers (vault-relative path, create/append/edit). */
  function classifyPlan(plan, rel, actor) {
    const ops = plan.ops.filter(Boolean);
    const op = plan.created ? "create" : ops.length && ops.every((o) => o === "md_append") ? "append" : "edit";
    return approvalTiers.classifyWrite({ actor, op, path: rel, created: plan.created });
  }

  /**
   * Approvals gate (non-dryRun writes). Under the policy (deps.getApprovalPolicy, default "risky":
   * only Tier 3 waits; "edits": Tier 2 and 3) a batch that needs the user writes NOTHING: its
   * proposed texts go to the vault's approvals inbox. Returns plan -> result, or null to apply now.
   */
  async function holdForApproval(todo, { actor, tool, batchId }) {
    const policy = approvalTiers.normalizePolicy(deps.getApprovalPolicy?.());
    const rows = [];
    let worst = null;
    for (const plan of todo) {
      const vault = await vaultOf(plan.abs);
      const rel = vault ? relIn(vault, plan.abs) : toPosix(plan.abs);
      const c = classifyPlan(plan, rel, actor);
      if (!worst || c.tier > worst.tier) worst = c;
      rows.push({ plan, vault, rel, c });
    }
    if (!worst || !approvalTiers.needsApprovalUnder(worst.tier, policy)) return null;
    const vaults = [...new Set(rows.map((r) => (r.vault ? keyOf(r.vault) : "")))];
    if (vaults.includes("")) {
      throw new McpFileError("This change needs the user's approval, but a note in it isn't inside a vault (no approvals inbox there), so nothing was written.", "not_allowed");
    }
    if (vaults.length > 1) {
      throw new McpFileError("This change needs the user's approval and spans more than one vault. Split it into one batch per vault; nothing was written.", "not_allowed");
    }
    const vault = rows[0].vault;
    const payloadPlans = [];
    for (const r of rows) {
      payloadPlans.push(await approvalApply.payloadPlan(vault, { rel: r.rel, base: r.plan.base, next: r.plan.next, created: r.plan.created, op: r.plan.ops.filter(Boolean).join("+") }));
    }
    const paths = rows.map((r) => r.rel);
    const verb = rows.every((r) => r.plan.created) ? "create" : "change";
    const title = paths.length === 1 ? `AI wants to ${verb} ${paths[0]}` : `AI wants to ${verb} ${paths.length} notes`;
    const item = approvalInbox.addItem(vault, {
      kind: "batch",
      tier: worst.tier,
      title,
      paths,
      batchId,
      actor,
      reason: worst.reason,
      payload: { tool, policy, plans: payloadPlans },
      now: now(),
    });
    const message = "Waiting for the user's approval in Kula (History & changes \u2192 Approvals). Nothing was written.";
    const held = new Map();
    for (const r of rows) {
      held.set(r.plan, { path: r.plan.abs, created: r.plan.created, changed: false, pendingApproval: true, inboxId: item.id, batchId, tier: worst.tier, reason: worst.reason, backupId: "", mtimeMs: r.plan.disk?.mtimeMs || 0, message });
    }
    return held;
  }

  /**
   * Apply (or, with dryRun, only preview) planned changes as one batch.
   * Apply: writes each note; if one fails, the ones already written are put back.
   * dryRun: nothing on disk; the plans wait under the batch id for applyPending.
   */
  async function finishPlans(plans, conn, { dryRun = false, actor = "", tool = "", reason = "", batchId = newBatchId() } = {}) {
    const todo = plans.filter(planChanged);
    if (dryRun) {
      if (!todo.length) return plans.map(unchangedResult).map((r) => ({ ...r, dryRun: true, batchId: "", diff: "" }));
      journal.putPending({ batchId, owner: conn?.id || "", actor, tool, reason, plans: todo });
      return plans.map((p) => (planChanged(p) ? dryResult(p, batchId) : { ...unchangedResult(p), dryRun: true, batchId, diff: "" }));
    }
    if (todo.length) {
      const held = await holdForApproval(todo, { actor, tool, batchId });
      if (held) return plans.map((p) => held.get(p) || unchangedResult(p));
    }
    const done = new Map();
    try {
      for (const plan of todo) done.set(plan, await commitPlan(plan, { batchId, actor, tool, reason }));
    } catch (error) {
      for (const r of [...done.values()].reverse()) await undoOne(r.backupId).catch(() => {});
      throw error;
    }
    return plans.map((p) => done.get(p) || unchangedResult(p));
  }

  /**
   * Change a note with `transform(currentText) → newText`. Goes through the app when the note is
   * open there with unsaved edits. Returns { path, created, changed, backupId, mtimeMs, text };
   * with dryRun: { path, created, changed, dryRun, batchId, diff } and nothing is written.
   */
  async function updateNote(abs, transform, { create = false, expectMtime = null, dryRun = false, actor = "", tool = "", reason = "", conn = null } = {}) {
    const plan = await planNote(abs, transform, { create, expectMtime, op: tool });
    const [res] = await finishPlans([plan], conn, { dryRun, actor, tool, reason });
    return res;
  }

  /** Put a dryRun's changes on disk, as long as nothing changed under it since. */
  async function applyPending(batchId, conn, { actor = "" } = {}) {
    const p = journal.getPending(batchId);
    if (!p) throw new McpFileError("There's no pending change with that id (it was applied, expired after 15 minutes, or never existed). Run the edit again with dryRun: true.", "not_found");
    if ((p.owner || "") !== (conn?.id || "")) throw new McpFileError("That pending change belongs to a different connection.", "not_allowed");
    for (const plan of p.plans) {
      await allowed(plan.abs, conn, { exts: NOTE_EXT });
      const disk = await readNoteFile(plan.abs);
      const live = deps.liveNote ? await deps.liveNote.get(plan.abs).catch(() => null) : null;
      const current = live ?? disk?.text ?? null;
      if (plan.created ? disk : current !== plan.base) {
        throw new McpFileError(`${path.basename(plan.abs)} changed since the preview. Run the edit again with dryRun: true.`, "stale");
      }
      Object.assign(plan, { disk, live });
    }
    const results = await finishPlans(p.plans, conn, { actor: actor || p.actor, tool: p.tool, batchId: p.batchId });
    journal.dropPending(batchId);
    const held = results.find((r) => r.pendingApproval);
    if (held) return { batchId: p.batchId, tool: p.tool, changed: false, pendingApproval: true, inboxId: held.inboxId, tier: held.tier, reason: held.reason, message: held.message, notes: results, backupId: "" };
    return { batchId: p.batchId, tool: p.tool, changed: results.some((r) => r.changed), notes: results, backupId: groupBatch(p.batchId, results) };
  }

  /** Undo one note change: restore the text from before it, or set a new note aside. */
  async function undoOne(backupId) {
    const entry = backups.get(backupId);
    if (!entry) throw new McpFileError("That change can't be undone any more.", "not_found");
    backups.delete(backupId);
    const vault = await vaultOf(entry.target);
    const log = (fields) => journal.append(vault, { batch_id: entry.batchId || "", undo_of: entry.batchId || "", actor: entry.actor || "", kind: "note", tool: "undo", op: "undo", path: relIn(vault, entry.target), ...fields });
    let data = null;
    if (entry.beforeBuf) data = Buffer.isBuffer(entry.beforeBuf) ? entry.beforeBuf : Buffer.from(String(entry.beforeBuf));
    if (!data && entry.version) data = await journal.readVersion(entry.version).then((v) => Buffer.from(v.body, "utf8")).catch(() => null);
    if (!data && entry.backup) data = await fs.promises.readFile(entry.backup);
    if (!data && entry.baseHash && vault) data = await getBlobBuffer(vault, entry.baseHash).catch(() => null);
    if (!data && (entry.version || entry.backup || entry.baseHash || entry.beforeBuf)) {
      throw new McpFileError("The saved copy from before that change is missing, so it can't be undone.", "not_found");
    }
    if (data) {
      const live = deps.liveNote ? await deps.liveNote.get(entry.target).catch(() => null) : null;
      if (live != null) await deps.liveNote.set(entry.target, data.toString("utf8").replace(/\r\n?/g, "\n"));
      else await atomicWrite(entry.target, data);
      await log({ restored: true, version: entry.version ? relIn(vault, entry.version) : "" });
      return { path: entry.target, restored: true };
    }
    // Created note (no before-image): set aside, never delete.
    if (await exists(entry.target)) {
      const aside = await backupCopy(entry.target);
      markSelfWrite(entry.target);
      await fs.promises.unlink(entry.target);
      await log({ restored: false, moved_to: aside });
      return { path: entry.target, restored: false, movedTo: aside };
    }
    return { path: entry.target, restored: false };
  }

  /**
   * Undo a change by its backup id, or every note of a batch by its batch id.
   * `resolve: "restore"` forces past changed-since conflicts (journal undo; liveNote honored).
   */
  async function undo(id, { resolve = "", actor = null } = {}) {
    if (resolve === "restore") {
      const durable = await undoFromJournal(id, { resolve, actor });
      if (durable) {
        batches.delete(id);
        return durable;
      }
    }
    const group = batches.get(id);
    if (!group) {
      // Not in memory (e.g. the app restarted): undo the batch from the journal's blobs.
      if (!backups.has(id)) {
        const durable = await undoFromJournal(id);
        if (durable) return durable;
      }
      return undoOne(id);
    }
    batches.delete(id);
    const notes = [];
    for (const backupId of [...group].reverse()) notes.push(await undoOne(backupId));
    return { batchId: id, restored: notes.some((n) => n.restored), notes, path: notes[0]?.path || "" };
  }

  /**
   * Undo a batch by its batch id from `.journal` (any device) — survives a restart.
   * Returns null when no reachable vault journaled that batch.
   */
  async function undoFromJournal(batchId, { resolve = "", actor = null } = {}) {
    if (!/^[0-9a-f]{6,64}$/i.test(String(batchId || ""))) return null;
    const vaults = [];
    for (const r of await globalRoots().catch(() => [])) {
      const v = await vaultOf(path.join(r.path, "_"));
      if (v && !vaults.some((x) => keyOf(x) === keyOf(v))) vaults.push(v);
    }
    for (const vault of vaults) {
      const { entries } = await journalUndo.batchEntries(vault, batchId);
      if (!entries.length) continue;
      const res = await journalUndo.undoBatch(vault, batchId, { journal, liveNote: deps.liveNote || null, resolve: resolve === "restore" ? "restore" : "", ...(actor ? { actor } : {}) });
      if (res.error === "already_undone") throw new McpFileError("That change was already undone.", "not_found");
      for (const [bid, b] of backups) if (b.batchId === batchId) backups.delete(bid);
      const abs = (rel) => path.join(vault, ...rel.split("/"));
      const notes = [
        ...res.restored.map((r) => ({ path: abs(r.path), restored: !r.quarantinedTo, ...(r.quarantinedTo ? { movedTo: abs(r.quarantinedTo) } : {}) })),
        ...res.conflicts.map((c) => ({ path: abs(c.path), restored: false, conflict: true })),
      ];
      return { ...res, batchId, restored: notes.some((n) => n.restored), restoredPaths: res.restored, notes, path: notes[0]?.path || "", fromJournal: true };
    }
    return null;
  }

  /** Group a batch's notes under its batch id so one Undo covers all of them. */
  function groupBatch(batchId, results) {
    const ids = results.filter((r) => r.changed && r.backupId).map((r) => r.backupId);
    if (ids.length > 1) batches.set(batchId, ids);
    return ids.length > 1 ? batchId : ids[0] || "";
  }

  /** Journal an annotation change the editor made for an AI (no file is written; PDFs get no .md). */
  async function journalPdf(pdfPath, { actor = "", tool = "", summary = "", batchId = newBatchId(), detail = null } = {}) {
    if (typeof pdfPath !== "string" || !path.isAbsolute(pdfPath)) return null;
    const vault = await vaultOf(pdfPath);
    const file = await journal.append(vault, { batch_id: batchId, actor, kind: "pdf", tool, op: tool, path: relIn(vault, pdfPath), summary: String(summary).slice(0, 300), ...(detail ? { detail } : {}) });
    return file ? { batchId, file } : null;
  }


  /**
   * Visit files under `roots` (breadth first, skipping hidden, junk and `excluded` folders).
   * `visit` returning false stops the walk. Returns { truncated } when the file cap was hit.
   */
  async function walkNotes(roots, visit, { excluded = [], ext = NOTE_EXT } = {}) {
    let count = 0;
    const seen = new Set();
    for (const root of roots) {
      if (skippedBy(root, excluded)) continue;
      const vaultRoot = findVaultRootSync(root);
      const queue = [{ dir: root, depth: 0 }];
      for (let qi = 0; qi < queue.length; qi += 1) {
        const { dir, depth } = queue[qi];
        if (seen.has(keyOf(dir))) continue;
        seen.add(keyOf(dir));
        const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
        for (const ent of entries) {
          if (ent.name.startsWith(".") || ent.isSymbolicLink()) continue;
          const abs = path.join(dir, ent.name);
          if (ent.isDirectory()) {
            if (
              depth < WALK_MAX_DEPTH &&
              !shouldSkipDirName(ent.name, vaultRoot) &&
              !isIgnored(abs, vaultRoot, { isDir: true }) &&
              !skippedBy(abs, excluded)
            ) {
              queue.push({ dir: abs, depth: depth + 1 });
            }
          } else if (ent.isFile() && ext.test(ent.name) && !isIgnored(abs, vaultRoot, { isDir: false })) {
            if (++count > WALK_MAX_FILES) return { truncated: true };
            if ((await visit(abs, root)) === false) return { truncated: false, stopped: true };
          }
        }
      }
    }
    return { truncated: false };
  }

  async function listRoots(conn) {
    return rootsFor(conn);
  }

  /** What list_folders shows: each root, where it came from, and what's skipped. */
  async function describeRoots(conn) {
    const global = await globalRoots();
    const roots = await rootsFor(conn);
    const excluded = excludedFor(conn);
    return {
      roots: roots.map((r) => ({
        path: r,
        kind: conn?.folders?.length ? "limit" : global.find((g) => keyOf(g.path) === keyOf(r))?.kind || "pinned",
        skipped: excluded.filter((x) => isInside(x, r)),
      })),
      skippedEverywhere: excluded,
      note: "Everything under these folders is reachable (subfolders included), except the skipped folders. Paths can be full paths or relative to one of these folders.",
    };
  }

  /**
   * For Settings: each outermost root with its top-level folders and whether each is skipped
   * globally. Roots inside another root are listed under `inside`.
   */
  async function reachView() {
    const global = await globalRoots();
    const excluded = excludedFor(null);
    const outer = global.filter((r) => !global.some((o) => o !== r && keyOf(o.path) !== keyOf(r.path) && isInside(r.path, o.path)));
    const out = [];
    for (const r of outer) {
      const entries = await fs.promises.readdir(r.path, { withFileTypes: true }).catch(() => []);
      const folders = entries
        .filter((e) => e.isDirectory() && !shouldSkipDirName(e.name, r.path))
        .map((e) => path.join(r.path, e.name))
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))
        .map((p) => ({ path: p, name: path.basename(p), skipped: Boolean(skippedBy(p, excluded)) || isIgnored(p, r.path, { isDir: true }) }));
      out.push({
        path: r.path,
        kind: r.kind,
        folders,
        inside: global.filter((g) => g !== r && keyOf(g.path) !== keyOf(r.path) && isInside(g.path, r.path)).map((g) => ({ path: g.path, kind: g.kind })),
      });
    }
    const listed = new Set(out.flatMap((r) => r.folders.map((f) => keyOf(f.path))));
    return { roots: out, otherSkipped: excluded.filter((x) => !listed.has(keyOf(x))) };
  }

  async function readOne(abs) {
    const disk = await readNoteFile(abs);
    if (!disk) throw new McpFileError(`There's no file at "${abs}".`, "not_found");
    const live = deps.liveNote ? await deps.liveNote.get(abs).catch(() => null) : null;
    return { path: abs, text: live ?? disk.text, mtimeMs: disk.mtimeMs, size: disk.size, unsavedInApp: live != null };
  }

  async function readGenericText(abs) {
    const st = await fs.promises.stat(abs).catch(() => null);
    if (!st?.isFile()) throw new McpFileError(`There's no file at "${abs}".`, "not_found");
    if (st.size > FILE_MAX_BYTES) throw new McpFileError("That file is over 2 MB.", "too_large");
    const buf = await fs.promises.readFile(abs);
    if (looksBinary(buf)) throw new McpFileError("That file looks binary. Use pdf_* for PDFs, or only text files here.", "invalid");
    const text = buf.toString("utf8");
    return { path: abs, text, mtimeMs: st.mtimeMs, size: st.size };
  }

  async function fileRead(p, conn) {
    return readGenericText(await allowed(p, conn, { exts: FILE_TEXT_EXT, mustExist: true }));
  }

  async function jsonGet(p, conn, { path: query = "", maxChars = JSON_GET_MAX_CHARS } = {}) {
    const abs = await allowed(p, conn, { exts: JSON_EXT, mustExist: true });
    const disk = await readGenericText(abs);
    const raw = disk.text.replace(/^\uFEFF/, "");
    let doc;
    try {
      doc = JSON.parse(raw);
    } catch (error) {
      throw new McpFileError(`Invalid JSON in "${abs}": ${error.message}`, "invalid");
    }
    const hit = valueAtPath(doc, query);
    if (!hit.found) throw new McpFileError(`No value at path "${query || "/"}" in "${path.basename(abs)}".`, "not_found");
    let text = JSON.stringify(hit.value, null, 2);
    let truncated = false;
    if (text.length > maxChars) {
      const compact = JSON.stringify(hit.value);
      text = compact.length <= maxChars ? compact : `${compact.slice(0, maxChars)}…`;
      truncated = compact.length > maxChars;
    }
    const type = Array.isArray(hit.value) ? "array" : hit.value === null ? "null" : typeof hit.value;
    const keys =
      type === "object" && hit.value
        ? Object.keys(hit.value).slice(0, 50)
        : type === "array" && Array.isArray(hit.value)
          ? { length: hit.value.length }
          : undefined;
    return { path: abs, query: query || "/", type, keys, value: truncated ? undefined : hit.value, text, truncated, mtimeMs: disk.mtimeMs, size: disk.size };
  }

  async function mdRead(p, conn, { heading, block, occurrence } = {}) {
    const note = await readOne(await allowed(p, conn, { exts: /\.(md|markdown|txt)$/i, mustExist: true }));
    if (heading || block) {
      const slice = sliceNote(note.text, { heading, block, occurrence });
      return {
        ...note,
        text: slice.text,
        lineStart: slice.lineStart,
        lineEnd: slice.lineEnd,
        slice: slice.kind,
        ...(slice.id ? { blockId: slice.id } : {}),
        ...(slice.heading ? { heading: slice.heading } : {}),
      };
    }
    return note;
  }

  async function mdGetFrontmatter(p, conn) {
    const note = await readOne(await allowed(p, conn, { exts: NOTE_EXT, mustExist: true }));
    return { path: note.path, mtimeMs: note.mtimeMs, frontmatter: parseFrontmatter(note.text), tags: tagsFromNote(note.text) };
  }

  async function listTags(conn, { folder = "" } = {}) {
    const roots = await searchRoots(folder, conn);
    const counts = new Map();
    let notes = 0;
    const walk = await walkNotes(
      roots,
      async (abs) => {
        const st = await fs.promises.stat(abs).catch(() => null);
        if (!st || st.size > NOTE_MAX_BYTES) return true;
        notes += 1;
        for (const t of tagsFromNote(await cachedText(abs, st))) counts.set(t, (counts.get(t) || 0) + 1);
        return true;
      },
      { excluded: excludedFor(conn) },
    );
    const tags = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag, count]) => ({ tag, count }));
    return { tags, notes, truncated: walk.truncated };
  }

  async function mdNotesByTag(tag, conn, { folder = "", limit = 50 } = {}) {
    const want = String(tag || "").replace(/^#/, "").trim();
    if (!want) throw new McpFileError("Say which tag.", "invalid");
    const max = Math.max(1, Math.min(TAG_NOTES_MAX, Number(limit) || 50));
    const roots = await searchRoots(folder, conn);
    const hits = [];
    const walk = await walkNotes(
      roots,
      async (abs) => {
        if (hits.length >= max) return false;
        const st = await fs.promises.stat(abs).catch(() => null);
        if (!st || st.size > NOTE_MAX_BYTES) return true;
        const text = await cachedText(abs, st);
        if (!tagMatches(tagsFromNote(text), want)) return true;
        hits.push({ path: abs, title: titleOf(text, abs), mtimeMs: st.mtimeMs });
        return hits.length < max;
      },
      { excluded: excludedFor(conn) },
    );
    hits.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return { tag: want, notes: hits, truncated: walk.truncated || hits.length >= max };
  }

  async function mdReadAttachment(conn, { path: filePath, fromNote, name } = {}) {
    let abs;
    if (filePath) abs = await allowed(filePath, conn, { exts: MCP_IMAGE_EXT, mustExist: true });
    else if (fromNote && name) {
      const noteAbs = await allowed(fromNote, conn, { exts: NOTE_EXT, mustExist: true });
      let src = String(name).trim();
      if (src.startsWith("![[")) src = src.slice(3);
      if (src.endsWith("]]")) src = src.slice(0, -2);
      src = src.split("|")[0].trim();
      src = src.replace(/\\/g, "/").replace(/^\/+/, "").split(/[?#]/)[0];
      if (!MCP_IMAGE_EXT.test(src)) throw new McpFileError("That isn't an image file (png, jpeg, webp, gif).", "invalid");
      const noteDir = path.dirname(noteAbs);
      const { dir } = await attachmentDirFor(noteAbs);
      const vault = await findVaultRoot(noteAbs);
      const tries = [path.join(noteDir, ...src.split("/")), path.join(dir, ...src.split("/"))];
      if (vault) tries.push(path.join(vault, ...src.split("/")));
      let found = null;
      for (const t of tries) {
        if (await exists(t)) {
          found = t;
          break;
        }
      }
      if (!found) {
        const hit = await resolveNoteLink(noteAbs, src).catch(() => null);
        if (hit?.path && MCP_IMAGE_EXT.test(hit.path)) found = hit.path;
      }
      if (!found) throw new McpFileError(`Can't find image "${name}" for that note.`, "not_found");
      abs = await allowed(found, conn, { exts: MCP_IMAGE_EXT, mustExist: true });
    } else throw new McpFileError("Give path or fromNote and name.", "invalid");
    const st = await fs.promises.stat(abs);
    if (st.size > ATTACHMENT_READ_MAX) throw new McpFileError("That image is over 8 MB.", "too_large");
    const ext = path.extname(abs).toLowerCase();
    const mime = MCP_IMAGE_MIME[ext];
    if (!mime) throw new McpFileError("Only png, jpeg, webp, and gif images are returned.", "invalid");
    const data = await fs.promises.readFile(abs);
    return { path: abs, mime, bytes: st.size, data };
  }

  /**
   * Open to-dos as the UI shows them: top-level unchecked lines only, with indented checkbox
   * children nested as `steps` (done or not). Default limit 500 (same as the to-do shade).
   */
  async function getOpenTodos(conn, { folder = "", limit = 500 } = {}) {
    const { structureOf } = require("./todoHost.cjs");
    const max = Math.max(1, Math.min(TODO_MAX, Number(limit) || 500));
    const roots = await searchRoots(folder, conn);
    const todos = [];
    let truncated = false;
    const walk = await walkNotes(
      roots,
      async (abs) => {
        const st = await fs.promises.stat(abs).catch(() => null);
        if (!st || st.size > NOTE_MAX_BYTES) return true;
        const text = await cachedText(abs, st);
        const rows = structureOf(text);
        const byLine = new Map(rows.map((r) => [r.line, r]));
        for (const r of rows) {
          if (r.done) continue;
          if (r.parentLine && byLine.has(r.parentLine)) continue; // a step of another checkbox — folded under it
          const steps = rows
            .filter((x) => x.parentLine === r.line)
            .map((x) => ({ line: x.line, done: x.done, text: x.text }));
          const list = (/\[list::\s*([^\]]*?)\s*\]/.exec(r.text) || [])[1] || "";
          todos.push({ path: abs, line: r.line, text: r.text, steps, list, parentLine: null });
          if (todos.length >= max) {
            truncated = true;
            return false;
          }
        }
        return true;
      },
      { excluded: excludedFor(conn) },
    );
    return { todos, truncated: truncated || walk.truncated, limit: max };
  }

  async function dailyNoteConfig(vaultRoot) {
    if (!vaultRoot) return { folder: "Daily notes", format: "YYYY-MM-DD" };
    try {
      const cfg = JSON.parse(await fs.promises.readFile(path.join(vaultRoot, ".obsidian", "daily-notes.json"), "utf8"));
      return {
        folder: typeof cfg.folder === "string" ? cfg.folder : "Daily notes",
        format: typeof cfg.format === "string" ? cfg.format : "YYYY-MM-DD",
      };
    } catch {
      return { folder: "Daily notes", format: "YYYY-MM-DD" };
    }
  }

  async function appendDailyNote(text, conn, { folder = "" } = {}) {
    const body = String(text || "").trim();
    if (!body) throw new McpFileError("Say what to append.", "invalid");
    const roots = await searchRoots(folder, conn);
    let vault = null;
    for (const r of roots) {
      vault = await findVaultRoot(r);
      if (vault) break;
    }
    const base = vault || roots[0];
    const cfg = await dailyNoteConfig(vault || "");
    const date = new Date(now());
    const name = `${formatObsidianDate(cfg.format, date)}.md`;
    const rel = String(cfg.folder || "Daily notes").replace(/\\/g, "/").replace(/^\/+/, "");
    const notePath = path.join(base, ...rel.split("/").filter(Boolean), name);
    await allowed(notePath, conn, { exts: NOTE_EXT });
    const res = await mdAppend(notePath, body, conn, { actor: conn?.name || "agent" });
    return { ...res, daily: true, date: date.toISOString().slice(0, 10), format: cfg.format, folder: cfg.folder };
  }

  /** Several notes in one call; a failing path gets { path, error, code } instead of failing all. */
  async function mdReadMany(paths, conn) {
    const list = (Array.isArray(paths) ? paths : []).filter((p) => typeof p === "string" && p.trim());
    if (!list.length) throw new McpFileError("Give at least one path.", "invalid");
    if (list.length > READ_MANY_MAX) throw new McpFileError(`At most ${READ_MANY_MAX} notes per call.`, "too_large");
    const notes = [];
    for (const p of list) {
      try {
        notes.push(await mdRead(p, conn));
      } catch (error) {
        notes.push({ path: p, error: error.message, code: error.code || "invalid" });
      }
    }
    return { notes };
  }

  async function mdOutline(p, conn) {
    const note = await mdRead(p, conn);
    return { path: note.path, mtimeMs: note.mtimeMs, size: note.size, unsavedInApp: note.unsavedInApp, ...outlineOf(note.text) };
  }

  /** Plan one md_write / md_edit / md_append / md_replace_section (`a.op` without "md_") without writing. */
  async function planOp(a, conn, chain = null) {
    const op = String(a.op || "");
    const needsNote = op === "edit" || op === "replace_section";
    const abs = await allowed(a.path, conn, { exts: NOTE_EXT, mustExist: needsNote && !chain });
    const extra = {};
    let transform;
    let create = false;
    if (op === "write") {
      if (typeof a.content !== "string") throw new McpFileError("Missing note content.");
      transform = () => a.content;
      create = true;
    } else if (op === "edit") {
      if (!a.find) throw new McpFileError("Say what text to find.");
      transform = (text) => {
        const parts = text.split(a.find);
        const count = parts.length - 1;
        if (!count) throw new McpFileError("That text isn't in the note. Read it again (md_read) and copy the exact text.", "no_match");
        if (count > 1 && !a.all) throw new McpFileError(`That text appears ${count} times. Include more of the surrounding text, or set all: true.`, "ambiguous");
        extra.replaced = count;
        return parts.join(String(a.replace ?? ""));
      };
    } else if (op === "append") {
      const position = a.heading ? { at: "afterHeading", heading: a.heading } : a.atStart ? "start" : "end";
      transform = (doc) => insertMarkdown(doc, a.text, position);
      create = !a.heading;
    } else if (op === "replace_section") {
      transform = (doc) => replaceSection(doc, a.heading, a.text, { occurrence: a.occurrence || 0 });
    } else {
      throw new McpFileError(`Unknown edit "${op}". Use write, edit, append or replace_section.`, "invalid");
    }
    const plan = await planNote(abs, transform, { create, expectMtime: a.expectMtime ?? null, chain, op: `md_${op}` });
    return { plan, extra };
  }

  /** One note edit. `o`: { expectMtime, dryRun, actor, reason } plus the op's own options. */
  async function runOp(a, conn, o = {}) {
    const { plan, extra } = await planOp(a, conn);
    const [res] = await finishPlans([plan], conn, { dryRun: Boolean(o.dryRun), actor: o.actor || "", tool: `md_${a.op}`, reason: o.reason || "" });
    return { ...res, ...extra };
  }

  const mdWrite = (p, content, conn, o = {}) => runOp({ op: "write", path: p, content, expectMtime: o.expectMtime }, conn, o);

  const mdEdit = (p, find, replace, conn, o = {}) => runOp({ op: "edit", path: p, find, replace, all: o.all, expectMtime: o.expectMtime }, conn, o);

  const mdAppend = (p, text, conn, o = {}) => runOp({ op: "append", path: p, text, heading: o.heading, atStart: o.atStart, expectMtime: o.expectMtime }, conn, o);

  const mdReplaceSection = (p, heading, text, conn, o = {}) => runOp({ op: "replace_section", path: p, heading, text, occurrence: o.occurrence, expectMtime: o.expectMtime }, conn, o);

  /**
   * Several note edits under one batch id. Every edit is planned first (nothing is written if one
   * fails); later edits to the same note build on the earlier ones; one Undo covers the batch.
   */
  async function mdBatch(edits, conn, { dryRun = false, actor = "", tool = "md_batch", reason = "" } = {}) {
    const list = Array.isArray(edits) ? edits : [];
    if (!list.length) throw new McpFileError("Give at least one edit.", "invalid");
    if (list.length > BATCH_MAX) throw new McpFileError(`At most ${BATCH_MAX} edits per batch.`, "too_large");
    const chain = new Map();
    const plans = new Set();
    const summary = [];
    for (let i = 0; i < list.length; i += 1) {
      try {
        const { plan, extra } = await planOp(list[i] || {}, conn, chain);
        plans.add(plan);
        summary.push({ op: list[i].op, path: plan.abs, ...extra });
      } catch (error) {
        if (error instanceof McpFileError) error.message = `Edit ${i + 1} of ${list.length} (${list[i]?.op || "?"} ${list[i]?.path || ""}) failed, so nothing was changed: ${error.message}`;
        throw error;
      }
    }
    const batchId = newBatchId();
    const notes = await finishPlans([...plans], conn, { dryRun, actor, tool, reason, batchId });
    const held = notes.find((n) => n.pendingApproval);
    if (held) return { batchId, dryRun: false, changed: false, pendingApproval: true, inboxId: held.inboxId, tier: held.tier, reason: held.reason, message: held.message, notes, edits: summary, backupId: "" };
    return { batchId: dryRun && !notes.some((n) => n.changed) ? "" : batchId, dryRun, changed: notes.some((n) => n.changed), notes, edits: summary, backupId: dryRun ? "" : groupBatch(batchId, notes) };
  }

  /** Full-body rewrites of many notes in one batch (study rewrites). Prefer this over N× md_write. */
  async function mdWriteMany(notes, conn, { dryRun = false, actor = "" } = {}) {
    const list = Array.isArray(notes) ? notes : [];
    if (!list.length) throw new McpFileError("Give at least one note to write.", "invalid");
    if (list.length > BATCH_MAX) throw new McpFileError(`At most ${BATCH_MAX} notes per md_write_many.`, "too_large");
    const edits = list.map((n) => ({
      op: "write",
      path: n.path,
      content: n.content,
      expectMtime: n.expectMtime,
    }));
    return mdBatch(edits, conn, { dryRun, actor, tool: "md_write_many" });
  }

  /** Journal lines for the vault that owns `folder` (or the first reachable vault). */
  async function journalList(conn, { folder = "", since = "", limit = 100, pathContains = "" } = {}) {
    const roots = folder ? [await allowed(folder, conn)] : await rootsFor(conn);
    if (!roots.length) throw noRootsError();
    let vault = null;
    for (const r of roots) {
      vault = await findVaultRoot(r);
      if (vault) break;
    }
    if (!vault) vault = roots[0];
    return journal.list(vault, { since, limit, pathContains });
  }

  async function searchRoots(folder, conn) {
    const roots = folder ? [await allowed(folder, conn)] : await rootsFor(conn);
    if (!roots.length) throw noRootsError();
    return roots;
  }

  async function mdList(conn, { folder = "", query = "", limit = 200 } = {}) {
    const roots = await searchRoots(folder, conn);
    const q = String(query || "").toLowerCase();
    const out = [];
    const walk = await walkNotes(
      roots,
      async (abs, root) => {
        const rel = toPosix(path.relative(root, abs));
        if (q && !rel.toLowerCase().includes(q)) return true;
        const st = await fs.promises.stat(abs).catch(() => null);
        out.push({ path: abs, rel, root, mtimeMs: st?.mtimeMs || 0, size: st?.size || 0 });
        return out.length < Math.max(1, Math.min(1000, limit));
      },
      { excluded: excludedFor(conn) },
    );
    out.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return { roots, notes: out, truncated: walk.truncated || out.length >= limit };
  }

  async function mdSearch(query, conn, { folder = "", limit = 30 } = {}) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) throw new McpFileError("Say what to search for.");
    const words = q.split(/\s+/).filter(Boolean);
    const roots = await searchRoots(folder, conn);
    const hits = [];
    const walk = await walkNotes(
      roots,
      async (abs) => {
        const st = await fs.promises.stat(abs).catch(() => null);
        if (!st || st.size > NOTE_MAX_BYTES) return true;
        const text = await cachedText(abs, st);
        const lower = text.toLowerCase();
        const name = path.basename(abs).toLowerCase();
        if (!words.every((w) => lower.includes(w) || name.includes(w))) return true;
        const lines = [];
        let score = name.includes(q) ? 5 : 0;
        for (const line of text.split("\n")) {
          const l = line.toLowerCase();
          const n = words.filter((w) => l.includes(w)).length;
          if (!n) continue;
          score += n;
          if (lines.length < 4) lines.push(line.trim().slice(0, 240));
        }
        hits.push({ path: abs, title: titleOf(text, abs), score, lines, mtimeMs: st.mtimeMs });
        return hits.length < SEARCH_MAX_HITS;
      },
      { excluded: excludedFor(conn) },
    );
    hits.sort((a, b) => b.score - a.score || b.mtimeMs - a.mtimeMs);
    return { notes: hits.slice(0, Math.max(1, Math.min(100, limit))), truncated: walk.truncated };
  }

  /**
   * Line / file / count search. Pattern is a JavaScript RegExp by default; pass `literal: true`
   * (or `regex: false`) for an exact string. `pathScope` is an alias of `folder`.
   */
  async function mdGrep(
    pattern,
    conn,
    {
      regex,
      literal,
      caseSensitive = false,
      folder = "",
      pathScope = "",
      limit = 100,
      offset = 0,
      context = 0,
      mode = "lines",
    } = {},
  ) {
    const src = String(pattern || "");
    if (!src) throw new McpFileError("Say what to look for.");
    const useLiteral = literal === true || regex === false;
    let re;
    try {
      re = new RegExp(useLiteral ? src.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : src, caseSensitive ? "" : "i");
    } catch (error) {
      throw new McpFileError(`That isn't a valid regular expression: ${error.message}`, "invalid");
    }
    const outMode = ["files", "count", "lines"].includes(mode) ? mode : "lines";
    const max = Math.max(1, Math.min(GREP_MAX_HITS, Number(limit) || 100));
    const skip = Math.max(0, Number(offset) || 0);
    const ctxN = Math.max(0, Math.min(3, Number(context) || 0));
    const roots = await searchRoots(pathScope || folder, conn);
    const lineHits = [];
    const fileHits = new Map();
    let total = 0;
    let notesSearched = 0;
    const walk = await walkNotes(
      roots,
      async (abs) => {
        const st = await fs.promises.stat(abs).catch(() => null);
        if (!st || st.size > NOTE_MAX_BYTES) return true;
        notesSearched += 1;
        const text = await cachedText(abs, st);
        if (!re.test(text)) return true;
        const lines = text.split("\n");
        let fileCount = 0;
        for (let i = 0; i < lines.length; i += 1) {
          if (!re.test(lines[i])) continue;
          total += 1;
          fileCount += 1;
          if (outMode === "lines") {
            const idx = total - 1;
            if (idx < skip) continue;
            if (lineHits.length >= max) continue;
            const hit = { path: abs, line: i + 1, text: lines[i].slice(0, 300) };
            if (ctxN) {
              hit.before = lines.slice(Math.max(0, i - ctxN), i).map((l) => l.slice(0, 300));
              hit.after = lines.slice(i + 1, i + 1 + ctxN).map((l) => l.slice(0, 300));
            }
            lineHits.push(hit);
          }
        }
        if (outMode === "files" && fileCount) {
          if (!fileHits.has(abs) && fileHits.size + (skip > fileHits.size ? 0 : 0) >= 0) {
            fileHits.set(abs, (fileHits.get(abs) || 0) + fileCount);
          } else {
            fileHits.set(abs, (fileHits.get(abs) || 0) + fileCount);
          }
        }
        // Keep walking for accurate totals in count/files modes; stop early only for lines once filled past skip+max.
        if (outMode === "lines" && lineHits.length >= max && total >= skip + max) return false;
        return true;
      },
      { excluded: excludedFor(conn) },
    );

    let warning;
    if (total === 0 && !useLiteral && /[|\\*(){}[\]?]/.test(src)) {
      warning = "No matches. Pattern was treated as a regular expression; pass literal: true for an exact string.";
    }

    if (outMode === "count") {
      return { mode: "count", count: total, notesSearched, truncated: Boolean(walk.truncated), ...(warning ? { warning } : {}) };
    }
    if (outMode === "files") {
      const all = [...fileHits.entries()].map(([p, matches]) => ({ path: p, matches }));
      const sliced = all.slice(skip, skip + max);
      return {
        mode: "files",
        files: sliced,
        total: all.length,
        matchCount: total,
        notesSearched,
        truncated: Boolean(walk.truncated) || all.length > skip + max,
        ...(warning ? { warning } : {}),
      };
    }
    return {
      mode: "lines",
      hits: lineHits,
      total,
      notesSearched,
      truncated: Boolean(walk.truncated) || total > skip + lineHits.length,
      ...(warning ? { warning } : {}),
    };
  }

  /** Files by name, ranked like Home's quick open (Ctrl+P). */
  async function mdFindFiles(query, conn, { kind = "all", folder = "", limit = 20 } = {}) {
    const q = String(query || "").trim();
    if (!q) throw new McpFileError("Say part of the file name.");
    const roots = await searchRoots(folder, conn);
    const scored = [];
    const walk = await walkNotes(
      roots,
      async (abs, root) => {
        const name = path.basename(abs);
        const rel = toPosix(path.relative(root, path.dirname(abs)));
        const s = fuzzyScore(q, name, rel);
        if (s > 0) scored.push({ path: abs, name, folder: rel, s });
        return true;
      },
      { excluded: excludedFor(conn), ext: FIND_EXT[kind] || FIND_EXT.all },
    );
    const seen = new Set();
    const files0 = scored
      .sort((a, b) => b.s - a.s || a.name.localeCompare(b.name))
      .filter((f) => !seen.has(keyOf(f.path)) && seen.add(keyOf(f.path)))
      .slice(0, Math.max(1, Math.min(100, Number(limit) || 20)));
    // When the file was last changed, so "most recent" questions can be answered without a model.
    const files = await Promise.all(
      files0.map(async ({ path: p, name, folder: f }) => {
        const st = await fs.promises.stat(p).catch(() => null);
        return { path: p, name, folder: f, ...(st ? { mtimeMs: Math.round(st.mtimeMs) } : {}), wikilink: `[[${name.replace(NOTE_EXT, "")}]]` };
      }),
    );
    return { files, truncated: walk.truncated };
  }

  /** `[[name.pdf#page=N|label]]` as the note `fromNote` should write it (shortest form that resolves). */
  async function linkToPdfPage({ pdfPath, page = 0, label = "", fromNote = "" } = {}, conn) {
    const pdfAbs = await allowed(pdfPath, conn, { exts: /\.pdf$/i, mustExist: true });
    const n = Math.max(0, Math.floor(Number(page) || 0));
    const sub = n ? `#page=${n}` : "";
    const name = path.basename(pdfAbs);
    let target = name;
    const noteAbs = fromNote ? await allowed(fromNote, conn, { exts: NOTE_EXT }) : "";
    const vault = await findVaultRoot(noteAbs || pdfAbs);
    if (noteAbs) {
      // Lazy note id when creating a link from a note (identity for later moves).
      try {
        const { ensureNoteId } = require("./linkIdentity.cjs");
        await ensureNoteId(noteAbs);
      } catch {
        /* non-fatal */
      }
      const hit = await resolveNoteLink(noteAbs, name).catch(() => null);
      if (!hit?.path || hit.ambiguous || keyOf(hit.path) !== keyOf(pdfAbs)) {
        target = vault && isInside(pdfAbs, vault) ? toPosix(path.relative(vault, pdfAbs)) : toPosix(path.relative(path.dirname(noteAbs), pdfAbs));
      }
    }
    const text = String(label || (n ? `p. ${n}` : name.replace(/\.pdf$/i, ""))).replace(/[[\]|]/g, " ").trim();
    const wikilink = `[[${target}${sub}|${text}]]`;
    const relForMd = noteAbs ? toPosix(path.relative(path.dirname(noteAbs), pdfAbs)) : target;
    const markdownLink = `[${text}](<${relForMd}${sub}>)`;
    return { wikilink, markdownLink, target, page: n, pdfPath: pdfAbs, vaultRoot: vault || "" };
  }

  /** Notes (in the allowed folders) that link to `pdfPath`, with the pages they point at. */
  /** Whether a wikilink / Markdown link from `fromAbs` resolves (notes, PDFs, headings, block ids). */
  async function resolveMcpLink(fromAbs, link, conn, text) {
    const target = String(link?.target || "").trim();
    const sub = String(link?.sub || "").trim();
    if (/^[a-z]+:/i.test(target) && !/^file:/i.test(target)) return { ok: true, external: true, target };
    const sameFile = async () => {
      if (sub.startsWith("^")) {
        const id = sub.slice(1);
        return outlineOf(text).blocks.some((b) => b.id === id) ? { ok: true, kind: "block", local: true } : { ok: false, reason: "missing_block", target: `^${id}` };
      }
      if (sub && !/^page=/i.test(sub)) {
        const want = decodeLinkSub(sub).trim().toLowerCase();
        return outlineOf(text).headings.some((h) => h.text.toLowerCase() === want)
          ? { ok: true, kind: "heading", local: true }
          : { ok: false, reason: "missing_heading", target: sub };
      }
      return { ok: true, kind: "note", local: true };
    };
    if (!target) return sameFile();
    if (target.startsWith("^")) {
      const id = target.slice(1);
      return outlineOf(text).blocks.some((b) => b.id === id) ? { ok: true, kind: "block", local: true } : { ok: false, reason: "missing_block", target: `^${id}` };
    }
    const hit = await resolveNoteLink(fromAbs, `${target}${sub ? `#${sub}` : ""}`);
    if (!hit) return { ok: false, reason: "missing", target: target + (sub ? `#${sub}` : "") };
    try {
      await allowed(hit.path, conn, { mustExist: true });
    } catch (error) {
      return { ok: false, reason: error.code === "not_allowed" ? "not_allowed" : "missing", path: hit.path, target };
    }
    if (sub.startsWith("^")) {
      const disk = await readNoteFile(hit.path);
      if (!disk) return { ok: false, reason: "missing", path: hit.path, target };
      const id = sub.slice(1);
      return outlineOf(disk.text).blocks.some((b) => b.id === id)
        ? { ok: true, path: hit.path, kind: "block", target }
        : { ok: false, reason: "missing_block", path: hit.path, target: `${target}#^${id}` };
    }
    if (sub && !/^page=/i.test(sub)) {
      const want = decodeLinkSub(sub).trim().toLowerCase();
      const disk = hit.kind === "md" ? await readNoteFile(hit.path) : null;
      if (disk && !outlineOf(disk.text).headings.some((h) => h.text.toLowerCase() === want)) {
        return { ok: false, reason: "missing_heading", path: hit.path, target: `${target}#${sub}` };
      }
    }
    return { ok: true, path: hit.path, kind: hit.kind, target };
  }

  async function collectBrokenLinks(conn, { folder = "", limit = VAULT_CHECK_MAX_BROKEN } = {}) {
    const max = Math.max(1, Math.min(VAULT_CHECK_MAX_BROKEN, Number(limit) || VAULT_CHECK_MAX_BROKEN));
    const roots = await searchRoots(folder, conn);
    const broken = [];
    let notesScanned = 0;
    let truncated = false;
    const walk = await walkNotes(
      roots,
      async (abs) => {
        if (broken.length >= max) return false;
        const st = await fs.promises.stat(abs).catch(() => null);
        if (!st || st.size > NOTE_MAX_BYTES) return true;
        notesScanned += 1;
        if (notesScanned > VAULT_CHECK_MAX_NOTES) {
          truncated = true;
          return false;
        }
        const text = await cachedText(abs, st);
        for (const link of noteLinks(text)) {
          const status = await resolveMcpLink(abs, link, conn, text);
          if (status.ok || status.external) continue;
          broken.push({
            path: abs,
            line: lineOfIndex(text, link.index),
            target: status.target || link.target + (link.sub ? `#${link.sub}` : ""),
            reason: status.reason || "missing",
            context: lineAt(text, link.index),
          });
          if (broken.length >= max) return false;
        }
        return true;
      },
      { excluded: excludedFor(conn) },
    );
    truncated = truncated || walk.truncated || broken.length >= max;
    return { notesScanned, broken, truncated };
  }

  async function mdLinks(p, conn) {
    const abs = await allowed(p, conn, { exts: NOTE_EXT, mustExist: true });
    const note = await readOne(abs);
    const links = [];
    for (const link of noteLinks(note.text)) {
      const status = await resolveMcpLink(abs, link, conn, note.text);
      links.push({
        target: link.target,
        sub: link.sub,
        line: lineOfIndex(note.text, link.index),
        context: lineAt(note.text, link.index),
        ...status,
      });
    }
    return { path: abs, links };
  }

  async function mdBacklinks(target, conn, { folder = "", limit = 50 } = {}) {
    let targetAbs;
    let targetKey;
    if (/\.(md|markdown|pdf)$/i.test(String(target || ""))) {
      targetAbs = await allowed(target, conn, { mustExist: true });
      targetKey = keyOf(targetAbs);
    } else {
      const name = String(target || "").trim();
      if (!name) throw new McpFileError("Say which note or file to find backlinks for.");
      const roots = await searchRoots(folder, conn);
      const want = name.toLowerCase();
      const candidates = [];
      await walkNotes(
        roots,
        async (abs) => {
          const base = path.basename(abs).toLowerCase();
          const stem = base.replace(/\.(md|markdown|pdf)$/i, "");
          if (base === want || stem === want || base === `${want}.md`) candidates.push(abs);
          return candidates.length < 20;
        },
        { excluded: excludedFor(conn), ext: /\.(md|markdown|pdf)$/i },
      );
      const uniq = [...new Map(candidates.map((c) => [keyOf(c), c])).values()];
      if (uniq.length === 1) targetAbs = uniq[0];
      else if (!uniq.length) throw new McpFileError(`There's no note or PDF named "${name}".`, "not_found");
      else throw new McpFileError(`"${name}" matches more than one file. Pass the full path.`, "ambiguous");
      targetKey = keyOf(targetAbs);
    }
    const max = Math.max(1, Math.min(200, Number(limit) || 50));
    const roots = await searchRoots(folder, conn);
    const targetName = path.basename(targetAbs).toLowerCase();
    const targetStem = targetName.replace(/\.(md|markdown|pdf)$/i, "");
    const notes = [];
    await walkNotes(
      roots,
      async (abs) => {
        if (keyOf(abs) === targetKey) return true;
        const st = await fs.promises.stat(abs).catch(() => null);
        if (!st || st.size > NOTE_MAX_BYTES) return true;
        const text = await cachedText(abs, st);
        const hits = [];
        for (const link of noteLinks(text)) {
          const status = await resolveMcpLink(abs, link, conn, text);
          if (!status.ok) {
            const t = (link.target || "").toLowerCase();
            const tb = t.slice(t.lastIndexOf("/") + 1);
            if (tb === targetName || tb === targetStem || tb === `${targetStem}.md`) hits.push({ line: lineOfIndex(text, link.index), unresolved: true, context: lineAt(text, link.index) });
            continue;
          }
          if (status.path && keyOf(status.path) === targetKey) hits.push({ line: lineOfIndex(text, link.index), context: lineAt(text, link.index), sub: link.sub });
        }
        if (hits.length) notes.push({ path: abs, title: titleOf(text, abs), links: hits.length, lines: hits.slice(0, 5) });
        return notes.length < max;
      },
      { excluded: excludedFor(conn) },
    );
    return { target: targetAbs, backlinks: notes.slice(0, max) };
  }

  const mdBrokenLinks = (conn, o = {}) => collectBrokenLinks(conn, o).then((r) => ({ broken: r.broken, notesScanned: r.notesScanned, truncated: r.truncated }));

  async function vaultCheck(conn, { folder = "", limit = 100 } = {}) {
    const report = await collectBrokenLinks(conn, { folder, limit });
    const byReason = {};
    for (const b of report.broken) byReason[b.reason] = (byReason[b.reason] || 0) + 1;

    // Orphans: notes that no other scanned note links to (inbound wikilink). Cap work.
    const roots = await searchRoots(folder, conn);
    const noteMeta = [];
    await walkNotes(
      roots,
      async (abs) => {
        const st = await fs.promises.stat(abs).catch(() => null);
        if (!st || st.size > NOTE_MAX_BYTES) return noteMeta.length < VAULT_CHECK_MAX_NOTES;
        const text = await cachedText(abs, st);
        noteMeta.push({ path: abs, key: keyOf(abs), name: path.basename(abs).toLowerCase(), stem: path.basename(abs).replace(/\.(md|markdown)$/i, "").toLowerCase(), text });
        return noteMeta.length < VAULT_CHECK_MAX_NOTES;
      },
      { excluded: excludedFor(conn) },
    );
    const linkedTo = new Set();
    for (const note of noteMeta) {
      for (const link of noteLinks(note.text)) {
        const status = await resolveMcpLink(note.path, link, conn, note.text);
        if (status.ok && status.path) linkedTo.add(keyOf(status.path));
      }
    }
    const orphanLimit = Math.max(1, Math.min(100, Number(limit) || 100));
    const orphans = noteMeta.filter((n) => !linkedTo.has(n.key)).slice(0, orphanLimit).map((n) => ({ path: n.path, title: titleOf(n.text, n.path) }));

    return {
      notesScanned: report.notesScanned,
      brokenCount: report.broken.length,
      byReason,
      broken: report.broken,
      orphanCount: orphans.length,
      orphans,
      truncated: report.truncated || noteMeta.length >= VAULT_CHECK_MAX_NOTES,
      note: "Ledger-quote checks are not included yet.",
    };
  }

  async function searchPdfs(query, conn, { folder = "", limit = 30, perPdf = 5, searchPdf } = {}) {
    const q = String(query || "").trim();
    if (!q) throw new McpFileError("Say what to search for.");
    if (typeof searchPdf !== "function") throw new McpFileError("PDF search needs the editor renderer (open Kula or pass a single pdf_search path).", "editor");
    const roots = await searchRoots(folder, conn);
    const max = Math.max(1, Math.min(SEARCH_PDFS_MAX_MATCHES, Number(limit) || 30));
    const per = Math.max(1, Math.min(20, Number(perPdf) || 5));
    const matches = [];
    const pdfSeen = new Set();
    let pdfsSearched = 0;
    let truncated = false;
    const walk = await walkNotes(
      roots,
      async (abs, root) => {
        if (matches.length >= max) return false;
        const pdfKey = keyOf(abs);
        if (pdfSeen.has(pdfKey)) return true;
        pdfSeen.add(pdfKey);
        pdfsSearched += 1;
        if (pdfsSearched > SEARCH_PDFS_MAX_PDFS) {
          truncated = true;
          return false;
        }
        const res = await searchPdf(abs, q, per).catch(() => null);
        if (res?.matches?.length) {
          const rel = toPosix(path.relative(root, abs));
          const deck = toPosix(path.relative(root, path.dirname(abs)));
          for (const m of res.matches) {
            matches.push({
              path: abs,
              rel,
              name: path.basename(abs),
              deck: deck === "." ? "" : deck,
              page: m.page,
              snippet: m.snippet,
              ...(m.ocr ? { ocr: true } : {}),
            });
            if (matches.length >= max) return false;
          }
        }
        return true;
      },
      { excluded: excludedFor(conn), ext: /\.pdf$/i },
    );
    truncated = truncated || walk.truncated || matches.length >= max;
    return { query: q, matches, pdfsSearched, truncated };
  }

  async function notesLinkingToPdf(pdfPath, conn, { limit = 50 } = {}) {
    const pdfAbs = await allowed(pdfPath, conn, { exts: /\.pdf$/i });
    const name = path.basename(pdfAbs).toLowerCase();
    const base = name.replace(/\.pdf$/i, "");
    const vault = await findVaultRoot(pdfAbs);
    const rel = vault ? toPosix(path.relative(vault, pdfAbs)).toLowerCase() : "";
    const roots = await rootsFor(conn);
    const scan = vault && roots.some((r) => isInside(vault, r) || isInside(r, vault)) ? roots.filter((r) => isInside(r, vault) || isInside(vault, r)) : roots;
    const out = [];
    await walkNotes(scan, async (abs) => {
      const st = await fs.promises.stat(abs).catch(() => null);
      if (!st || st.size > NOTE_MAX_BYTES) return true;
      const text = await cachedText(abs, st);
      if (!text.toLowerCase().includes(base)) return true;
      const pages = new Set();
      const lines = [];
      let count = 0;
      for (const link of noteLinks(text)) {
        const t = link.target.replace(/\\/g, "/").toLowerCase();
        const tb = t.slice(t.lastIndexOf("/") + 1);
        if (!(tb === name || tb === base || (rel && (t === rel || rel.endsWith(`/${t}`))))) continue;
        if (/\.md$/i.test(tb)) continue;
        count += 1;
        const pg = Number(/page=(\d+)/.exec(link.sub)?.[1]) || 0;
        if (pg) pages.add(pg);
        if (lines.length < 3) lines.push(lineAt(text, link.index));
      }
      if (count) out.push({ path: abs, title: titleOf(text, abs), links: count, pages: [...pages].sort((a, b) => a - b), lines });
      return out.length < limit;
    }, { excluded: excludedFor(conn) });
    return { pdfPath: pdfAbs, notes: out };
  }

  async function attachmentDirFor(noteAbs) {
    const vault = await findVaultRoot(noteAbs);
    let setting = "/";
    if (vault) {
      try {
        const cfg = JSON.parse(await fs.promises.readFile(path.join(vault, ".obsidian", "app.json"), "utf8"));
        if (typeof cfg?.attachmentFolderPath === "string") setting = cfg.attachmentFolderPath;
      } catch {
        /* Obsidian's default: vault root */
      }
    }
    return { dir: resolveAttachmentDir(vault, path.dirname(noteAbs), setting), vaultRoot: vault || "" };
  }

  /**
   * Save PNG bytes as a new attachment for `noteAbs`; returns { path, name, embed }.
   * `trusted`: the user pasting into a note they have open (no AI folder limits apply).
   */
  async function saveAttachment(noteAbs, stem, buffer, conn, { trusted = false } = {}) {
    const data = Buffer.from(buffer || []);
    if (!data.length) throw new McpFileError("The image came out empty.");
    if (data.length > IMAGE_MAX_BYTES) throw new McpFileError("That image is too large.", "too_large");
    if (data.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new McpFileError("Only PNG images are saved.");
    const { dir } = await attachmentDirFor(noteAbs);
    if (!trusted) await allowed(path.join(dir, "probe.png"), conn);
    await fs.promises.mkdir(dir, { recursive: true });
    const name = await uniqueFile(dir, safeFileStem(stem), ".png");
    const abs = path.join(dir, name);
    markSelfWrite(abs);
    await fs.promises.writeFile(abs, data, { flag: "wx" });
    return { path: abs, name, embed: `![[${wikiTarget(name)}]]` };
  }

  /** Remove an attachment this session just wrote (used when inserting it into the note failed). */
  async function setAside(abs) {
    if (!(await exists(abs))) return;
    await backupCopy(abs);
    markSelfWrite(abs);
    await fs.promises.unlink(abs).catch(() => {});
  }

  /**
   * Journaled write for non-Markdown text/config files (same caps as file_read).
   * Reuses the note write path (blobs + journal + dryRun + approvals).
   */
  async function fileWrite(p, text, conn, { expectMtime = null, dryRun = false, actor = "", tool = "file_write", create = false } = {}) {
    const abs = await allowed(p, conn, { exts: FILE_TEXT_EXT, mustExist: false });
    const already = await exists(abs);
    if (create && already) throw new McpFileError(`"${path.basename(abs)}" already exists. Pass create:false to overwrite, or pick another path.`, "exists");
    if (!already && expectMtime != null) throw new McpFileError(`There's no file at "${abs}".`, "not_found");
    return updateNote(abs, () => String(text ?? ""), { create: !already, expectMtime: already ? expectMtime : null, dryRun, actor, tool, conn });
  }

  /** Set one JSON path (dot or pointer) and write the file back, journaled. */
  async function jsonSet(p, query, value, conn, { expectMtime = null, dryRun = false, actor = "", tool = "json_set" } = {}) {
    const abs = await allowed(p, conn, { exts: JSON_EXT, mustExist: true });
    return updateNote(
      abs,
      (cur) => {
        let doc;
        try {
          doc = JSON.parse(String(cur || "").replace(/^\uFEFF/, "") || "null");
        } catch (error) {
          throw new McpFileError(`Invalid JSON in "${path.basename(abs)}": ${error.message}`, "invalid");
        }
        const hit = setValueAtPath(doc, query, value);
        if (!hit.found) throw new McpFileError(`Can't set path "${query || "/"}" in "${path.basename(abs)}".`, "invalid");
        return `${JSON.stringify(hit.doc, null, 2)}\n`;
      },
      { expectMtime, dryRun, actor, tool, conn },
    );
  }

  /** Set or clear frontmatter keys (use `tags` for the tag list). Journaled like md_edit. */
  async function mdSetProperty(p, props, conn, { expectMtime = null, dryRun = false, actor = "", tool = "md_set_property", addTags = null, removeTags = null } = {}) {
    const abs = await allowed(p, conn, { exts: NOTE_EXT, mustExist: true });
    const patch = props && typeof props === "object" ? { ...props } : {};
    return updateNote(
      abs,
      (cur) => {
        const next = { ...patch };
        if (addTags || removeTags) {
          const fm = parseFrontmatter(cur);
          const current = Array.isArray(fm.tags) ? fm.tags.map((t) => String(t).replace(/^#/, "")) : typeof fm.tags === "string" ? fm.tags.split(/[\s,]+/).filter(Boolean).map((t) => t.replace(/^#/, "")) : [];
          const set = new Set(current.map((t) => t.toLowerCase()));
          const byLower = new Map(current.map((t) => [t.toLowerCase(), t]));
          for (const t of Array.isArray(addTags) ? addTags : []) {
            const clean = String(t || "").replace(/^#/, "").trim();
            if (!clean) continue;
            const key = clean.toLowerCase();
            if (!set.has(key)) {
              set.add(key);
              byLower.set(key, clean);
            }
          }
          for (const t of Array.isArray(removeTags) ? removeTags : []) {
            const key = String(t || "").replace(/^#/, "").trim().toLowerCase();
            if (!key) continue;
            set.delete(key);
            byLower.delete(key);
          }
          next.tags = [...set].map((k) => byLower.get(k) || k);
        }
        return setFrontmatterProps(cur, next);
      },
      { expectMtime, dryRun, actor, tool, conn },
    );
  }

  const { moveEntries, renameEntry } = require("./homeFileOps.cjs");
  const { relinkMoves } = require("./linkRewrite.cjs");

  async function vaultOpRoots() {
    return (await globalRoots()).map((r) => r.path);
  }

  /**
   * Tier-3 vault ops (rename / move / quarantine): dryRun preview, or hold for approval under
   * the risky/edits policy, or apply now (human / auto).
   */
  async function finishVaultOp({
    op,
    abs,
    toAbs = "",
    vault,
    rel,
    toRel = "",
    actor = "",
    tool = "",
    dryRun = false,
    relink = true,
    applyFn,
  }) {
    const batchId = newBatchId();
    const classify = approvalTiers.classifyWrite({ actor, op, path: rel });
    const policy = approvalTiers.normalizePolicy(deps.getApprovalPolicy?.());
    let linkPreview = null;
    if (relink && toAbs && abs) {
      try {
        linkPreview = await relinkMoves({ rootPaths: await vaultOpRoots(), moves: [{ oldPath: abs, newPath: toAbs }], apply: false, tool: `${tool}_relink` }, { requireRoot: false });
      } catch {
        linkPreview = null;
      }
    }
    if (dryRun) {
      return {
        dryRun: true,
        changed: true,
        pendingApproval: false,
        op,
        path: abs,
        toPath: toAbs || undefined,
        from: rel,
        to: toRel || undefined,
        batchId,
        links: linkPreview,
        next: "Nothing was written. Call again with dryRun:false (rename/move/quarantine wait for approval under the default policy).",
      };
    }
    if (approvalTiers.needsApprovalUnder(classify.tier, policy)) {
      if (!vault) throw new McpFileError("This change needs the user's approval, but the file isn't inside a vault (no approvals inbox), so nothing was written.", "not_allowed");
      const title =
        op === "quarantine"
          ? `AI wants to quarantine ${rel}`
          : op === "rename"
            ? `AI wants to rename ${rel} → ${toRel || path.basename(toAbs || "")}`
            : `AI wants to move ${rel} → ${toRel || ""}`;
      const item = approvalInbox.addItem(vault, {
        kind: "vault_op",
        tier: classify.tier,
        title,
        paths: [rel, toRel].filter(Boolean),
        batchId,
        actor,
        reason: classify.reason,
        payload: {
          tool,
          op,
          from: rel,
          to: toRel || "",
          fromAbs: abs,
          toAbs: toAbs || "",
          relink: Boolean(relink),
          policy,
        },
        now: now(),
      });
      return {
        path: abs,
        toPath: toAbs || undefined,
        from: rel,
        to: toRel || undefined,
        changed: false,
        pendingApproval: true,
        inboxId: item.id,
        batchId,
        tier: classify.tier,
        reason: classify.reason,
        links: linkPreview,
        next: "Waiting for the user's approval in Kula (History & changes → Approvals). Nothing was written.",
      };
    }
    const applied = await applyFn(batchId);
    return { ...applied, dryRun: false, pendingApproval: false, batchId, op };
  }

  async function applyRenameMove({ abs, toAbs, vault, rel, toRel, actor, tool, relink, isRename, batchId }) {
    const rootPath = vault || path.dirname(abs);
    const fromRel = toPosix(path.relative(rootPath, abs));
    if (isRename) {
      const stem = path.basename(toAbs, path.extname(toAbs));
      await renameEntry({ rootPath, rel: fromRel, newName: stem }, { requireRoot: false });
    } else {
      const destRoot = vault || path.dirname(toAbs);
      const destDirRel = toPosix(path.relative(destRoot, path.dirname(toAbs)));
      const items = [{ rel: fromRel }];
      const { results } = await moveEntries(
        { rootPath, items, destRootPath: destRoot, destDirRel: destDirRel === "." ? "" : destDirRel, onConflict: "ask" },
        { requireRoot: false },
      );
      const hit = results.find((r) => r.ok) || results[0];
      if (!hit?.ok) throw new McpFileError(hit?.error || "Move failed.", hit?.code === "exists" ? "exists" : "invalid");
    }
    let links = null;
    if (relink) {
      links = await relinkMoves(
        {
          rootPaths: await vaultOpRoots(),
          moves: [{ oldPath: abs, newPath: toAbs }],
          apply: true,
          tool: `${tool}_relink`,
          batchId: batchId || newBatchId(),
        },
        { requireRoot: false },
      );
    }
    if (vault) {
      try {
        await journal.append(vault, {
          batch_id: batchId || newBatchId(),
          actor,
          kind: "note",
          tool,
          op: isRename ? "rename" : "move",
          path: rel,
          path_from: rel,
          path_to: toRel,
          created: false,
          approval: { state: "auto" },
        });
      } catch (error) {
        noteFailure(error, "rename-move-journal");
      }
    }
    return { path: abs, toPath: toAbs, from: rel, to: toRel, changed: true, links };
  }

  /** Rename a note/PDF/file in place (keeps extension). Optionally rewrites incoming links. */
  async function mdRename(p, newName, conn, { dryRun = false, actor = "", tool = "md_rename", relink = true, expectMtime = null } = {}) {
    const abs = await allowed(p, conn, { mustExist: true });
    if (expectMtime != null) {
      const st = await fs.promises.stat(abs).catch(() => null);
      if (st && Math.abs(st.mtimeMs - Number(expectMtime)) > 1) {
        throw new McpFileError(`The file changed since you read it (now mtimeMs ${st.mtimeMs}). Read it again and retry.`, "stale");
      }
    }
    const vault = await vaultOf(abs);
    const rootPath = vault || path.dirname(abs);
    const rel = toPosix(path.relative(rootPath, abs));
    const st = await fs.promises.lstat(abs);
    const isDir = st.isDirectory();
    const ext = isDir ? "" : path.extname(abs);
    let wanted = String(newName || "").trim().replace(/[. ]+$/, "");
    if (!wanted) throw new McpFileError("Give it a name.", "invalid");
    if (/[\\/:*?"<>|]/.test(wanted)) throw new McpFileError('A name can\'t contain \\ / : * ? " < > |', "invalid");
    if (ext && wanted.toLowerCase().endsWith(ext.toLowerCase())) wanted = wanted.slice(0, -ext.length).trim();
    const toAbs = path.join(path.dirname(abs), wanted + ext);
    if (toAbs === abs) return { path: abs, toPath: toAbs, changed: false, from: rel, to: rel };
    const caseOnly = keyOf(toAbs) === keyOf(abs);
    if (!caseOnly && (await exists(toAbs))) throw new McpFileError(`"${path.basename(toAbs)}" already exists in that folder.`, "exists");
    const toRel = toPosix(path.relative(rootPath, toAbs));
    return finishVaultOp({
      op: "rename",
      abs,
      toAbs,
      vault,
      rel: vault ? relIn(vault, abs) : rel,
      toRel: vault ? relIn(vault, toAbs) : toRel,
      actor,
      tool,
      dryRun,
      relink,
      applyFn: (batchId) =>
        applyRenameMove({
          abs,
          toAbs,
          vault,
          rel: vault ? relIn(vault, abs) : rel,
          toRel: vault ? relIn(vault, toAbs) : toRel,
          actor,
          tool,
          relink,
          isRename: true,
          batchId,
        }),
    });
  }

  /** Move a file into another folder (same vault/root). Optionally rewrites path links. */
  async function mdMove(p, destDir, conn, { dryRun = false, actor = "", tool = "md_move", relink = true, expectMtime = null } = {}) {
    const abs = await allowed(p, conn, { mustExist: true });
    if (expectMtime != null) {
      const st = await fs.promises.stat(abs).catch(() => null);
      if (st && Math.abs(st.mtimeMs - Number(expectMtime)) > 1) {
        throw new McpFileError(`The file changed since you read it (now mtimeMs ${st.mtimeMs}). Read it again and retry.`, "stale");
      }
    }
    const destAbs = await allowed(destDir, conn, { mustExist: true });
    const destSt = await fs.promises.lstat(destAbs).catch(() => null);
    if (!destSt?.isDirectory()) throw new McpFileError("destDir must be an existing folder.", "invalid");
    const vault = await vaultOf(abs);
    const destVault = await vaultOf(destAbs);
    if (vault && destVault && keyOf(vault) !== keyOf(destVault)) {
      throw new McpFileError("Move stays inside one vault. Cross-vault moves aren't supported yet.", "not_allowed");
    }
    const toAbs = path.join(destAbs, path.basename(abs));
    if (keyOf(path.dirname(abs)) === keyOf(destAbs)) return { path: abs, toPath: abs, changed: false, from: relIn(vault || path.dirname(abs), abs), to: relIn(vault || path.dirname(abs), abs) };
    if (await exists(toAbs)) throw new McpFileError(`"${path.basename(toAbs)}" already exists in that folder.`, "exists");
    const root = vault || path.dirname(abs);
    return finishVaultOp({
      op: "move",
      abs,
      toAbs,
      vault: vault || destVault,
      rel: relIn(vault || root, abs),
      toRel: relIn(vault || root, toAbs),
      actor,
      tool,
      dryRun,
      relink,
      applyFn: (batchId) =>
        applyRenameMove({
          abs,
          toAbs,
          vault: vault || destVault,
          rel: relIn(vault || root, abs),
          toRel: relIn(vault || root, toAbs),
          actor,
          tool,
          relink,
          isRename: false,
          batchId,
        }),
    });
  }

  /** Move a file to `_Quarantine/` (no hard delete). Tier 3 for AI. */
  async function quarantine(p, conn, { dryRun = false, actor = "", tool = "quarantine", expectMtime = null } = {}) {
    const abs = await allowed(p, conn, { mustExist: true });
    if (expectMtime != null) {
      const st = await fs.promises.stat(abs).catch(() => null);
      if (st && Math.abs(st.mtimeMs - Number(expectMtime)) > 1) {
        throw new McpFileError(`The file changed since you read it (now mtimeMs ${st.mtimeMs}). Read it again and retry.`, "stale");
      }
    }
    const vault = await vaultOf(abs);
    if (!vault) throw new McpFileError("Quarantine only works inside a vault (folder with .obsidian).", "not_allowed");
    const rel = relIn(vault, abs);
    if (rel.split("/")[0].toLowerCase() === journalUndo.QUARANTINE_DIR.toLowerCase()) {
      throw new McpFileError("That file is already in _Quarantine.", "invalid");
    }
    const toAbs = await journalUndo.quarantineTarget(vault, rel);
    const toRel = relIn(vault, toAbs);
    return finishVaultOp({
      op: "quarantine",
      abs,
      toAbs,
      vault,
      rel,
      toRel,
      actor,
      tool,
      dryRun,
      relink: false,
      applyFn: async (batchId) => {
        await fs.promises.mkdir(path.dirname(toAbs), { recursive: true });
        markSelfWrite(abs);
        markSelfWrite(toAbs);
        await fs.promises.rename(abs, toAbs);
        try {
          await journal.append(vault, {
            batch_id: batchId || newBatchId(),
            actor,
            kind: "note",
            tool,
            op: "quarantine",
            path: rel,
            path_from: rel,
            path_to: toRel,
            moved_to: toRel,
            created: false,
            approval: { state: "auto" },
          });
        } catch (error) {
          // File already moved; keep the returned batchId useful for history even if journal I/O failed.
          noteFailure(error, "quarantine-journal");
        }
        return { path: abs, toPath: toAbs, from: rel, to: toRel, changed: true, quarantinedTo: toRel };
      },
    });
  }

  return {
    allowed,
    listRoots,
    describeRoots,
    reachView,
    hasSkips: () => excludedFor(null).length > 0,
    mdRead,
    mdReadMany,
    mdGetFrontmatter,
    listTags,
    mdNotesByTag,
    mdReadAttachment,
    getOpenTodos,
    appendDailyNote,
    fileRead,
    jsonGet,
    fileWrite,
    jsonSet,
    mdSetProperty,
    mdRename,
    mdMove,
    quarantine,
    mdOutline,
    mdWrite,
    mdEdit,
    mdAppend,
    mdReplaceSection,
    mdList,
    mdSearch,
    mdGrep,
    mdFindFiles,
    searchPdfs,
    mdLinks,
    mdBacklinks,
    mdBrokenLinks,
    vaultCheck,
    linkToPdfPage,
    notesLinkingToPdf,
    attachmentDirFor,
    saveAttachment,
    mdBatch,
    mdWriteMany,
    journalList,
    applyPending,
    journalPdf,
    updateNote,
    undo,
    setAside,
    canUndo: (id) => backups.has(id) || batches.has(id),
    /** Approve / reject an approvals-inbox item (same commit shape; liveNote honored). */
    resolveApproval: (vaultRoot, id, { state, by = null } = {}) =>
      approvalApply.resolveApproval(vaultRoot, id, { state, by, liveNote: deps.liveNote || null, journal, now }),
    getApprovalPolicy: () => approvalTiers.normalizePolicy(deps.getApprovalPolicy?.()),
    journal,
  };
}

module.exports = {
  createMcpFiles,
  insertMarkdown,
  replaceSection,
  outlineOf,
  parseFrontmatter,
  tagsFromNote,
  inlineTagsOf,
  sliceNote,
  setFrontmatterProps,
  setValueAtPath,
  serializeFrontmatter,
  formatObsidianDate,
  fuzzyScore,
  resolveAttachmentDir,
  noteLinks,
  safeFileStem,
  McpFileError,
  NOTE_EXT,
  WALK_MAX_FILES,
};
