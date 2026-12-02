/**
 * Broken-links report for the pinned folders: every `[[link]]` and Markdown file link that
 * points at no file, with the closest real file names as suggestions, and a one-link fix.
 *
 * Resolution follows Obsidian: `[[Name]]` matches any `Name.md` anywhere; a target with an
 * extension (`Lec 5.pdf`) matches that file name anywhere; a target with a folder path is
 * checked relative to the note and to the vault root. `[[#Heading]]` (same note) is skipped.
 * Headings inside other notes are not checked here (the AI tools' md_broken_links does that).
 */

const fs = require("node:fs");
const path = require("node:path");
const { isHomeRoot } = require("./homeFileOps.cjs");
const { journalVaultWrite } = require("./vaultWrite.cjs");
const { shouldSkipDirName, isIgnored, findVaultRootSync } = require("./kulaIgnore.cjs");

const NOTE_MAX_BYTES = 2 * 1024 * 1024;
const MAX_NOTES = 30000;
const MAX_BROKEN = 2000;

const norm = (p) => path.resolve(p).toLowerCase();

function decode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** For comparing names: lowercase, dashes and punctuation as spaces, accents kept. */
function looseName(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/\.md$/i, "")
    .replace(/[‐-―_\-–—:;,.()[\]{}'"!?&+]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function levenshtein(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** 0..1: how close a broken target is to a real name (edit distance and shared words). */
function similarity(target, name) {
  const a = looseName(target);
  const b = looseName(name);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const max = Math.max(2, Math.floor(Math.max(a.length, b.length) * 0.4));
  const d = levenshtein(a, b, max);
  const editScore = d > max ? 0 : 1 - d / Math.max(a.length, b.length);
  const wa = new Set(a.split(" "));
  const wb = new Set(b.split(" "));
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared += 1;
  const wordScore = shared / Math.max(wa.size, wb.size);
  const contains = b.includes(a) || a.includes(b) ? 0.75 : 0;
  return Math.max(editScore, wordScore * 0.95, contains);
}

/** `[[target#sub|alias]]` and `[text](target)` links with their line numbers. */
function linksIn(text) {
  const out = [];
  const lines = String(text).split("\n");
  let fence = false;
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) {
      fence = !fence;
      return;
    }
    if (fence) return;
    const clean = line.replace(/`[^`]*`/g, (m) => " ".repeat(m.length));
    for (const m of clean.matchAll(/!?\[\[([^\]|#\n]*)(#[^\]|\n]*)?(\|[^\]\n]*)?\]\]/g)) {
      // In a table Obsidian writes [[Name\|alias]]: the backslash escapes the pipe, it isn't part of the name.
      out.push({ kind: "wiki", raw: line.slice(m.index, m.index + m[0].length), target: m[1].trim().replace(/\\$/, ""), line: i + 1 });
    }
    for (const m of clean.matchAll(/!?\[[^\]\n]*\]\(\s*<?([^)>\s#]+)(#[^)>\s]*)?>?(?:\s+"[^"]*")?\s*\)/g)) {
      const t = m[1];
      if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^file:/i.test(t)) continue;
      out.push({ kind: "md", raw: line.slice(m.index, m.index + m[0].length), target: decode(t).trim(), line: i + 1 });
    }
  });
  return out;
}

async function walk(roots) {
  const files = [];
  const seen = new Set();
  let truncated = false;
  const go = async (dir, vaultRoot) => {
    if (files.length >= MAX_NOTES * 4) {
      truncated = true;
      return;
    }
    const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!shouldSkipDirName(e.name, vaultRoot) && !isIgnored(p, vaultRoot, { isDir: true })) await go(p, vaultRoot);
      } else if (e.isFile() && !isIgnored(p, vaultRoot, { isDir: false })) {
        const key = norm(p);
        if (!seen.has(key)) {
          seen.add(key);
          files.push(p);
        }
      }
    }
  };
  for (const r of roots) await go(r, findVaultRootSync(r));
  return { files, truncated };
}

function vaultRootsOf(roots) {
  const out = new Set();
  for (const r of roots) {
    let dir = path.resolve(r);
    for (let i = 0; i < 12; i += 1) {
      if (fs.existsSync(path.join(dir, ".obsidian"))) out.add(dir);
      const up = path.dirname(dir);
      if (up === dir) break;
      dir = up;
    }
    out.add(path.resolve(r));
  }
  return [...out];
}

/**
 * @param {{ rootPaths: string[] }} payload
 * @returns {Promise<{ broken: { note: string, line: number, kind: string, raw: string, target: string, suggestions: { name: string, path: string }[] }[], notesScanned: number, truncated: boolean }>}
 */
async function findBrokenLinks({ rootPaths = [], exclude = [] } = {}, { requireRoot = true } = {}) {
  // Skipped folders (an AI connection's private ones) still count for resolving links, but their
  // notes aren't reported and their file names are never suggested.
  const skipped = (Array.isArray(exclude) ? exclude : []).filter((x) => typeof x === "string" && path.isAbsolute(x)).map(norm);
  const hidden = (p) => skipped.some((x) => norm(p) === x || norm(p).startsWith(`${x}${path.sep}`));
  const roots = [...new Set((Array.isArray(rootPaths) ? rootPaths : []).filter((r) => typeof r === "string" && r && (!requireRoot || isHomeRoot(r))).map((r) => path.resolve(r)))];
  if (!roots.length) return { broken: [], notesScanned: 0, truncated: false };
  // Names come from the whole vault around the pinned folders (attachments and notes elsewhere
  // still count); only notes inside the pinned folders are reported.
  const vaults = vaultRootsOf(roots);
  const { files, truncated } = await walk([...new Set([...vaults, ...roots])]);
  const inScope = (f) => roots.some((r) => norm(f) === norm(r) || norm(f).startsWith(`${norm(r)}${path.sep}`));
  const byName = new Map();
  const names = [];
  for (const f of files) {
    const base = path.basename(f);
    const key = base.toLowerCase();
    if (!byName.has(key)) {
      byName.set(key, f);
      if (!hidden(f)) names.push({ name: /\.md$/i.test(base) ? base.slice(0, -3) : base, path: f });
    }
  }
  // Folder name → its hub note (README.md, index.md or <folder>.md), as "Folder/README".
  const folderHubs = new Map();
  for (const f of files) {
    const base = path.basename(f).toLowerCase();
    const folder = path.basename(path.dirname(f));
    if (base === "readme.md" || base === "index.md" || base === `${folder.toLowerCase()}.md`) {
      if (hidden(f)) continue;
      const list = folderHubs.get(folder.toLowerCase()) || [];
      list.push({ name: `${folder}/${path.basename(f, ".md")}`, path: f, hub: true });
      folderHubs.set(folder.toLowerCase(), list);
    }
  }
  const exists = (abs) => fs.existsSync(abs);
  const resolves = (link, noteDir) => {
    const t = link.target.replace(/\\/g, "/").replace(/^\.\//, "");
    if (!t) return true; // [[#Heading]] in the same note
    const base = t.slice(t.lastIndexOf("/") + 1);
    const hasExt = /\.[a-z0-9]{1,5}$/i.test(base);
    if (link.kind === "md") return exists(path.resolve(noteDir, t)) || vaults.some((v) => exists(path.resolve(v, t)));
    const want = (hasExt ? base : `${base}.md`).toLowerCase();
    // Bare names resolve vault-wide; path-qualified targets must hit that path (so a move
    // can show up as broken + movedFrom instead of silently matching another folder's copy).
    if (!t.includes("/")) return byName.has(want) || (!hasExt && byName.has(base.toLowerCase()));
    const rel = hasExt ? t : `${t}.md`;
    return exists(path.resolve(noteDir, rel)) || vaults.some((v) => exists(path.resolve(v, rel)));
  };
  const broken = [];
  let notesScanned = 0;
  // Suggestions per (target, kind), from names of the same kind and a similar length.
  const memo = new Map();
  const suggestFor = (target, kind) => {
    const wanted = target.slice(target.lastIndexOf("/") + 1);
    const ext = (/\.([a-z0-9]{1,5})$/i.exec(wanted)?.[1] || (kind === "wiki" ? "md" : "")).toLowerCase();
    const key = `${ext}|${wanted.toLowerCase()}`;
    if (memo.has(key)) return memo.get(key);
    const stem = looseName(wanted.replace(/\.[a-z0-9]{1,5}$/i, ""));
    const window = Math.max(4, Math.ceil(stem.length * 0.6));
    const out = names
      .filter((n) => {
        const nExt = (/\.([a-z0-9]{1,5})$/i.exec(path.basename(n.path))?.[1] || "").toLowerCase();
        return nExt === (ext || nExt) && Math.abs(looseName(n.name.replace(/\.[a-z0-9]{1,5}$/i, "")).length - stem.length) <= window;
      })
      .map((n) => ({ ...n, s: similarity(wanted.replace(/\.[a-z0-9]{1,5}$/i, ""), n.name.replace(/\.[a-z0-9]{1,5}$/i, "")) }))
      .filter((n) => n.s >= 0.5)
      .sort((a, b) => b.s - a.s)
      .slice(0, 3)
      .map(({ name, path: p }) => ({ name, path: p }));
    // [[CSI]] where a folder "CSI" has a README / CSI.md hub: suggest that hub first.
    if (kind === "wiki" && !/\.[a-z0-9]{1,5}$/i.test(wanted)) {
      const hubs = folderHubs.get(wanted.toLowerCase()) || [];
      for (const hub of hubs.slice(0, 2).reverse()) if (!out.some((o) => o.path === hub.path)) out.unshift(hub);
      out.splice(3);
    }
    memo.set(key, out);
    return out;
  };
  // Basename → all absolute paths (for moved-from hints when a link target is missing).
  const allByBase = new Map();
  for (const f of files) {
    const base = path.basename(f).toLowerCase();
    const stem = base.replace(/\.md$/i, "");
    for (const key of new Set([base, stem])) {
      if (!allByBase.has(key)) allByBase.set(key, []);
      allByBase.get(key).push(f);
    }
  }
  const movedFromFor = (target) => {
    const base = target.slice(target.lastIndexOf("/") + 1).toLowerCase();
    const stem = base.replace(/\.md$/i, "");
    const hits = [...new Set([...(allByBase.get(base) || []), ...(allByBase.get(stem) || [])])];
    // Only hint when the basename exists elsewhere (the path-qualified target failed).
    if (!target.includes("/") && hits.length) return null;
    if (!hits.length) return null;
    return hits.slice(0, 3).map((p) => ({ path: p, name: path.basename(p) }));
  };
  for (const f of files) {
    if (!/\.md$/i.test(f) || !inScope(f) || hidden(f)) continue;
    if (notesScanned >= MAX_NOTES) break;
    const st = await fs.promises.stat(f).catch(() => null);
    if (!st || st.size > NOTE_MAX_BYTES) continue;
    const text = await fs.promises.readFile(f, "utf8").catch(() => null);
    if (text == null) continue;
    notesScanned += 1;
    if (!text.includes("[[") && !text.includes("](")) continue;
    for (const link of linksIn(text)) {
      if (resolves(link, path.dirname(f))) continue;
      const suggestions = suggestFor(link.target, link.kind);
      const movedFrom = movedFromFor(link.target);
      broken.push({
        note: f,
        line: link.line,
        kind: link.kind,
        raw: link.raw,
        target: link.target,
        suggestions,
        ...(movedFrom ? { movedFrom } : {}),
      });
      if (broken.length >= MAX_BROKEN) return { broken, notesScanned, truncated: true };
    }
  }
  return { broken, notesScanned, truncated };
}

/**
 * Files a link name would reach (`Note`, `Note.md`, `Lec 5.pdf`, or a partial path like
 * `CSI/README`), outside skipped folders. Used to refuse a fix that points at nothing.
 */
async function filesForLinkName({ rootPaths = [], exclude = [], name = "" } = {}) {
  const roots = [...new Set((rootPaths || []).filter((r) => typeof r === "string" && r).map((r) => path.resolve(r)))];
  const want = String(name || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").toLowerCase();
  if (!roots.length || !want) return [];
  const hasExt = /\.[a-z0-9]{1,5}$/i.test(want);
  const tails = hasExt ? [want] : [`${want}.md`, want];
  const skipped = (exclude || []).filter((x) => typeof x === "string" && path.isAbsolute(x)).map(norm);
  const hidden = (p) => skipped.some((x) => norm(p) === x || norm(p).startsWith(`${x}${path.sep}`));
  const { files } = await walk([...new Set([...vaultRootsOf(roots), ...roots])]);
  return files.filter((f) => {
    if (hidden(f)) return false;
    const p = f.replace(/\\/g, "/").toLowerCase();
    return tails.some((t) => p === t || p.endsWith(`/${t}`));
  });
}

/**
 * A broken link's text pointed at `newName`, keeping its #heading and |alias (and a table's "\|").
 * `keepText`: a bare [[Old]] becomes [[New|Old]] so the note still reads the same.
 */
function fixedLinkText(raw, newName, { keepText = false } = {}) {
  if (raw.includes("[[")) {
    const hasAlias = /^!?\[\[[^\]]*?\\?\|/.test(raw);
    return raw.replace(/^(!?\[\[)([^\]|#]*)/, (_m, open, target) => {
      const slash = target.lastIndexOf("/");
      // Keep a table's "\" before "|alias".
      const escape = /\\$/.test(target) ? "\\" : "";
      const shown = target.replace(/\\$/, "").slice(slash + 1).trim();
      const alias = keepText && !hasAlias && !raw.includes("#") && shown && shown !== newName ? `|${shown}` : "";
      return `${open}${slash >= 0 && !newName.includes("/") ? target.slice(0, slash + 1) : ""}${newName}${escape}${alias}`;
    });
  }
  return raw.replace(/(\]\(\s*<?)([^)>\s#]+)/, (_m, open, target) => {
    const slash = decode(target).lastIndexOf("/");
    const prefix = slash >= 0 && !newName.includes("/") ? decode(target).slice(0, slash + 1) : "";
    const file = /\.[a-z0-9]{1,5}$/i.test(newName) ? newName : `${newName}.md`;
    return `${open}${encodeURI(prefix + file)}`;
  });
}

/**
 * Point one broken link at `newName` (a note name without .md, or a file name): only that link,
 * on that line, keeping its #heading and |alias. Journaled.
 */
async function fixBrokenLink({ note, line, raw, newName } = {}, { requireRoot = true } = {}) {
  if (!note || !raw || !newName) throw new Error("Missing the note, link or new name.");
  if (requireRoot && !require("./homeFileOps.cjs").insideHomeRoot(note)) throw new Error("That note isn't in a folder shown on Home.");
  const text = await fs.promises.readFile(note, "utf8");
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const i = Number(line) - 1;
  if (!(i >= 0 && i < lines.length) || !lines[i].includes(raw)) throw new Error("That link has changed since the report; run it again.");
  const fixed = fixedLinkText(raw, newName);
  lines[i] = lines[i].replace(raw, fixed);
  const next = lines.join(nl);
  await fs.promises.writeFile(note, next, "utf8");
  await journalVaultWrite({ absPath: note, before: text, after: next, created: false, client: "app-ui", tool: "fix_broken_link", op: "edit" }).catch(() => {});
  return { ok: true, raw: fixed };
}

/**
 * Point every broken link to `target` at `newName` (one journaled write per note).
 * @returns {Promise<{ ok: true, fixed: number, notes: number, failed: string[] }>}
 */
async function fixAllBrokenLinks({ rootPaths = [], target, newName } = {}, deps = {}) {
  if (!target || !newName) throw new Error("Missing the link or new name.");
  const { broken } = await findBrokenLinks({ rootPaths }, deps);
  const mine = broken.filter((b) => b.target === target);
  const notes = new Set();
  const failed = [];
  let fixed = 0;
  for (const b of mine) {
    try {
      await fixBrokenLink({ note: b.note, line: b.line, raw: b.raw, newName }, deps);
      fixed += 1;
      notes.add(b.note);
    } catch (error) {
      failed.push(`${path.basename(b.note)}:${b.line} ${error?.message || error}`);
    }
  }
  return { ok: true, fixed, notes: notes.size, failed };
}

function registerBrokenLinks() {
  const { ipcMain } = require("electron");
  const wrap = (fn) => async (_e, payload = {}) => {
    try {
      return await fn(payload);
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    }
  };
  ipcMain.handle("vault-broken-links", wrap(findBrokenLinks));
  ipcMain.handle("vault-fix-broken-link", wrap(fixBrokenLink));
  ipcMain.handle("vault-fix-all-broken-links", wrap(fixAllBrokenLinks));
}

module.exports = { registerBrokenLinks, findBrokenLinks, fixBrokenLink, fixAllBrokenLinks, fixedLinkText, filesForLinkName, similarity, linksIn };
