/**
 * Files an AI can reach through AI Access: Markdown notes, links to PDF pages, and images saved
 * into a vault's attachment folder.
 * - Only paths inside the allowed folders (Home's pinned folders, the folders added in AI Access,
 *   and the Obsidian vaults around them), narrowed further by the connection's own folder limits,
 *   minus the folders skipped in Settings → AI Access (for every AI, or for one connection).
 * - Writes are .md / .markdown notes and .png attachments only. Before a note is changed, the
 *   version on disk is copied to the app's backup folder (so Undo can put it back); nothing is
 *   ever deleted, and undoing a newly created note moves it into that backup folder.
 * - A note open in the app with unsaved edits is changed through the app (liveNote hooks), so the
 *   editor and the AI never overwrite each other.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { markSelfWrite } = require("./fileSave.cjs");
const { findVaultRoot } = require("./studyFiles.cjs");
const { resolveNoteLink } = require("./noteFiles.cjs");

const NOTE_MAX_BYTES = 2 * 1024 * 1024;
const IMAGE_MAX_BYTES = 30 * 1024 * 1024;
const WALK_MAX_FILES = 50000;
const WALK_MAX_DEPTH = 24;
const SEARCH_MAX_HITS = 200;
const GREP_MAX_HITS = 500;
const READ_MANY_MAX = 20;
const CACHE_MAX_CHARS = 100 * 1024 * 1024;
const SKIP_DIRS = new Set(["node_modules", "$recycle.bin", "system volume information", "dist", "win-unpacked", ".git", ".obsidian", ".trash"]);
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
 * }} deps
 */
function createMcpFiles(deps) {
  const now = deps.now || (() => Date.now());
  /** backup id → { target, backup: string|null (null = the note was new) } for Undo. */
  const backups = new Map();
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
    return new McpFileError("The AI can't see any folders yet. In the PDF Editor, pin a folder on Home or add one in Settings → AI Access.", "no_folders");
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

  /**
   * Change a note with `transform(currentText) → newText`. Goes through the app when the note is
   * open there with unsaved edits. Returns { path, created, changed, backupId, mtimeMs, text }.
   */
  async function updateNote(abs, transform, { create = false, expectMtime = null } = {}) {
    const disk = await readNoteFile(abs);
    if (!disk && !create) throw new McpFileError(`There's no note at "${abs}". Use md_write to create it.`, "not_found");
    if (disk && expectMtime != null && Math.abs(disk.mtimeMs - Number(expectMtime)) > 1) {
      throw new McpFileError(`The note changed since you read it (now mtimeMs ${disk.mtimeMs}). Read it again (md_read or md_outline) and retry.`, "stale");
    }
    const live = deps.liveNote ? await deps.liveNote.get(abs).catch(() => null) : null;
    const base = live ?? disk?.text ?? "";
    const next = String(transform(base) ?? "").replace(/\r\n?/g, "\n");
    if (Buffer.byteLength(next, "utf8") > NOTE_MAX_BYTES) throw new McpFileError("The note would be over 2 MB.", "too_large");
    if (next === base && disk) return { path: abs, created: false, changed: false, backupId: "", mtimeMs: disk.mtimeMs, text: next };
    const id = crypto.randomBytes(6).toString("hex");
    const backup = disk ? await backupCopy(abs) : null;
    backups.set(id, { target: abs, backup });
    if (live != null) {
      await deps.liveNote.set(abs, next);
    } else {
      await atomicWrite(abs, disk?.crlf ? next.replace(/\n/g, "\r\n") : next);
    }
    const st = await fs.promises.stat(abs).catch(() => null);
    return { path: abs, created: !disk, changed: true, backupId: id, mtimeMs: st?.mtimeMs || 0, text: next };
  }

  /** Undo one AI change to a note: restore the copy from before it, or set a new note aside. */
  async function undo(backupId) {
    const entry = backups.get(backupId);
    if (!entry) throw new McpFileError("That change can't be undone any more.", "not_found");
    backups.delete(backupId);
    if (entry.backup) {
      const data = await fs.promises.readFile(entry.backup);
      const live = deps.liveNote ? await deps.liveNote.get(entry.target).catch(() => null) : null;
      if (live != null) await deps.liveNote.set(entry.target, data.toString("utf8").replace(/\r\n?/g, "\n"));
      else await atomicWrite(entry.target, data);
      return { path: entry.target, restored: true };
    }
    if (await exists(entry.target)) {
      const aside = await backupCopy(entry.target);
      markSelfWrite(entry.target);
      await fs.promises.unlink(entry.target);
      return { path: entry.target, restored: false, movedTo: aside };
    }
    return { path: entry.target, restored: false };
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
            if (depth < WALK_MAX_DEPTH && !SKIP_DIRS.has(ent.name.toLowerCase()) && !skippedBy(abs, excluded)) queue.push({ dir: abs, depth: depth + 1 });
          } else if (ent.isFile() && ext.test(ent.name)) {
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
        .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !SKIP_DIRS.has(e.name.toLowerCase()))
        .map((e) => path.join(r.path, e.name))
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))
        .map((p) => ({ path: p, name: path.basename(p), skipped: Boolean(skippedBy(p, excluded)) }));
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

  async function mdRead(p, conn) {
    return readOne(await allowed(p, conn, { exts: /\.(md|markdown|txt)$/i, mustExist: true }));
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

  async function mdWrite(p, content, conn, { expectMtime = null } = {}) {
    const abs = await allowed(p, conn, { exts: NOTE_EXT });
    if (typeof content !== "string") throw new McpFileError("Missing note content.");
    return updateNote(abs, () => content, { create: true, expectMtime });
  }

  async function mdEdit(p, find, replace, conn, { all = false, expectMtime = null } = {}) {
    const abs = await allowed(p, conn, { exts: NOTE_EXT, mustExist: true });
    if (!find) throw new McpFileError("Say what text to find.");
    let count = 0;
    const res = await updateNote(
      abs,
      (text) => {
        const parts = text.split(find);
        count = parts.length - 1;
        if (!count) throw new McpFileError("That text isn't in the note. Read it again (md_read) and copy the exact text.", "no_match");
        if (count > 1 && !all) throw new McpFileError(`That text appears ${count} times. Include more of the surrounding text, or set all: true.`, "ambiguous");
        return parts.join(String(replace ?? ""));
      },
      { expectMtime },
    );
    return { ...res, replaced: count };
  }

  async function mdAppend(p, text, conn, { heading = "", atStart = false, expectMtime = null } = {}) {
    const abs = await allowed(p, conn, { exts: NOTE_EXT });
    const position = heading ? { at: "afterHeading", heading } : atStart ? "start" : "end";
    return updateNote(abs, (doc) => insertMarkdown(doc, text, position), { create: !heading, expectMtime });
  }

  async function mdReplaceSection(p, heading, text, conn, { occurrence = 0, expectMtime = null } = {}) {
    const abs = await allowed(p, conn, { exts: NOTE_EXT, mustExist: true });
    return updateNote(abs, (doc) => replaceSection(doc, heading, text, { occurrence }), { expectMtime });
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

  /** Exact or regex matches, line by line, with optional context lines. */
  async function mdGrep(pattern, conn, { regex = false, caseSensitive = false, folder = "", limit = 100, context = 0 } = {}) {
    const src = String(pattern || "");
    if (!src) throw new McpFileError("Say what to look for.");
    let re;
    try {
      re = new RegExp(regex ? src : src.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), caseSensitive ? "" : "i");
    } catch (error) {
      throw new McpFileError(`That isn't a valid regular expression: ${error.message}`, "invalid");
    }
    const max = Math.max(1, Math.min(GREP_MAX_HITS, Number(limit) || 100));
    const ctxN = Math.max(0, Math.min(3, Number(context) || 0));
    const roots = await searchRoots(folder, conn);
    const hits = [];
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
        for (let i = 0; i < lines.length && hits.length < max; i += 1) {
          if (!re.test(lines[i])) continue;
          const hit = { path: abs, line: i + 1, text: lines[i].slice(0, 300) };
          if (ctxN) {
            hit.before = lines.slice(Math.max(0, i - ctxN), i).map((l) => l.slice(0, 300));
            hit.after = lines.slice(i + 1, i + 1 + ctxN).map((l) => l.slice(0, 300));
          }
          hits.push(hit);
        }
        return hits.length < max;
      },
      { excluded: excludedFor(conn) },
    );
    return { hits, notesSearched, truncated: walk.truncated || hits.length >= max };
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
    const files = scored
      .sort((a, b) => b.s - a.s || a.name.localeCompare(b.name))
      .filter((f) => !seen.has(keyOf(f.path)) && seen.add(keyOf(f.path)))
      .slice(0, Math.max(1, Math.min(100, Number(limit) || 20)))
      .map(({ path: p, name, folder: f }) => ({ path: p, name, folder: f, wikilink: `[[${name.replace(NOTE_EXT, "")}]]` }));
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
      const hit = await resolveNoteLink(noteAbs, name).catch(() => null);
      if (!hit || keyOf(hit.path) !== keyOf(pdfAbs)) {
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

  return {
    allowed,
    listRoots,
    describeRoots,
    reachView,
    hasSkips: () => excludedFor(null).length > 0,
    mdRead,
    mdReadMany,
    mdOutline,
    mdWrite,
    mdEdit,
    mdAppend,
    mdReplaceSection,
    mdList,
    mdSearch,
    mdGrep,
    mdFindFiles,
    linkToPdfPage,
    notesLinkingToPdf,
    attachmentDirFor,
    saveAttachment,
    updateNote,
    undo,
    setAside,
    canUndo: (id) => backups.has(id),
  };
}

module.exports = {
  createMcpFiles,
  insertMarkdown,
  replaceSection,
  outlineOf,
  fuzzyScore,
  resolveAttachmentDir,
  noteLinks,
  safeFileStem,
  McpFileError,
  NOTE_EXT,
  WALK_MAX_FILES,
};
