/**
 * After a note or PDF is renamed on Home, point the links to it at the new name.
 *
 * - Scans the Markdown notes in the pinned folders it is given (each must be a Home root).
 * - Rewrites `[[Old]]`, `![[Old]]`, `[[Old#Heading|alias]]`, `[[folder/Old]]`, `[[Old.pdf]]` and
 *   Markdown links `[text](Old.md)` / `(folder/Old%20Name.md)`, keeping alias, heading and path.
 * - A bare `[[Old]]` is only rewritten when no other file is still called "Old" (otherwise it
 *   may mean that one); those are counted as skipped.
 * - Two steps: `plan` counts (nothing written), `apply` writes. Each changed note is journaled
 *   (undoable like any app write) and is NOT marked as the app's own write, so a note open in an
 *   editor reloads with the new links instead of saving the old ones back.
 */

const fs = require("node:fs");
const path = require("node:path");
const { isHomeRoot } = require("./homeFileOps.cjs");
const { journalVaultWrite } = require("./vaultWrite.cjs");

const NOTE_MAX_BYTES = 2 * 1024 * 1024;
const MAX_NOTES = 30000;
const SKIP_DIRS = new Set([".git", ".obsidian", ".trash", ".journal", ".versions", "node_modules", ".claude"]);

const norm = (p) => path.resolve(p).toLowerCase();
const posix = (p) => String(p).replace(/\\/g, "/");

function decode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** How a link target names a file: its folder part and its last part, with and without extension. */
function splitTarget(raw) {
  // In a table, [[Name\|alias]] escapes the pipe; the backslash isn't part of the name.
  const t = posix(decode(String(raw || "").trim().replace(/\\$/, ""))).replace(/^\.\//, "");
  const slash = t.lastIndexOf("/");
  const dir = slash >= 0 ? t.slice(0, slash) : "";
  const base = slash >= 0 ? t.slice(slash + 1) : t;
  return { t, dir, base };
}

/**
 * Does this link target mean the renamed file?
 * @param {string} target as written in the link
 * @param {{ noteDir: string, vaultRoots: string[], oldAbs: string, oldName: string, oldStem: string, isMd: boolean, bareOk: boolean }} ctx
 */
function pointsAtOld(target, ctx) {
  const { t, dir, base } = splitTarget(target);
  if (!t) return false;
  const b = base.toLowerCase();
  const nameHit = b === ctx.oldName.toLowerCase() || (ctx.isMd && b === ctx.oldStem.toLowerCase());
  if (!nameHit) return false;
  if (!dir) return ctx.bareOk || norm(path.join(ctx.noteDir, ctx.oldName)) === norm(ctx.oldAbs);
  const withExt = b.includes(".") && b === ctx.oldName.toLowerCase() ? t : `${t}${ctx.isMd ? ".md" : ""}`;
  const candidates = [path.resolve(ctx.noteDir, withExt), ...ctx.vaultRoots.map((r) => path.resolve(r, withExt))];
  return candidates.some((c) => norm(c) === norm(ctx.oldAbs));
}

/** The link target with its last part renamed, in the same style (extension or not, %20 or not). */
function renamedTarget(target, ctx) {
  const raw = String(target);
  const lead = raw.match(/^\s*/)[0];
  const trail = raw.match(/\s*$/)[0];
  const trimmed = raw.trim();
  const escape = /\\$/.test(trimmed) ? "\\" : "";
  const core = escape ? trimmed.slice(0, -1) : trimmed;
  const slash = Math.max(core.lastIndexOf("/"), core.lastIndexOf("\\"));
  const prefix = slash >= 0 ? core.slice(0, slash + 1) : "";
  const lastRaw = core.slice(slash + 1);
  const encoded = /%[0-9a-f]{2}/i.test(lastRaw);
  const last = decode(lastRaw);
  const hadExt = last.toLowerCase() === ctx.oldName.toLowerCase();
  let next = hadExt ? ctx.newName : ctx.newStem;
  if (encoded) next = encodeURI(next);
  return `${lead}${prefix}${next}${escape}${trail}`;
}

/**
 * The link target for the file's new place, written in the link's own style, or null when the
 * link needs no change. A rename changes the last part; a move rebuilds a path link from the
 * folder it was relative to (the note's folder or the vault root). A bare [[Name]] survives a
 * move (Obsidian finds notes by name), so it only changes when the name does.
 */
function retarget(target, ctx) {
  if (!ctx.moved) return renamedTarget(target, ctx);
  const { t, dir, base } = splitTarget(target);
  const renamed = ctx.newName !== ctx.oldName;
  if (!dir) return renamed ? renamedTarget(target, ctx) : null;
  const raw = String(target);
  const lead = raw.match(/^\s*/)[0];
  const trail = raw.match(/\s*$/)[0];
  const trimmed = raw.trim();
  const escape = /\\$/.test(trimmed) ? "\\" : "";
  const core = escape ? trimmed.slice(0, -1) : trimmed;
  const encoded = /%[0-9a-f]{2}/i.test(core);
  const hadExt = base.toLowerCase() === ctx.oldName.toLowerCase();
  const withExt = hadExt ? t : `${t}${ctx.isMd ? ".md" : ""}`;
  let from = null;
  if (norm(path.resolve(ctx.noteDir, withExt)) === norm(ctx.oldAbs)) from = ctx.noteDir;
  else from = ctx.vaultRoots.find((r) => norm(path.resolve(r, withExt)) === norm(ctx.oldAbs)) || null;
  if (!from) return null;
  let rel = path.relative(from, ctx.newAbs).split(path.sep).join("/");
  if (!hadExt && ctx.isMd) rel = rel.replace(/\.md$/i, "");
  if (/^\.\//.test(core) && !rel.startsWith(".")) rel = `./${rel}`;
  if (encoded) rel = encodeURI(rel);
  return `${lead}${rel}${escape}${trail}`;
}

/**
 * Rewrite links to the renamed or moved file inside one note's text.
 * @returns {{ text: string, changed: number }}
 */
function rewriteLinksInText(text, ctx) {
  let changed = 0;
  const swap = (whole, open, target, rest) => {
    if (!pointsAtOld(target, ctx)) return whole;
    const next = retarget(target, ctx);
    if (next == null || next === target) return whole;
    changed += 1;
    return `${open}${next}${rest}`;
  };
  let out = String(text).replace(/(!?\[\[)([^\]|#\n]*)((?:#[^\]|\n]*)?(?:\|[^\]\n]*)?\]\])/g, swap);
  out = out.replace(/(!?\[[^\]\n]*\]\(\s*<?)([^)>\s#]+)((?:#[^)>\s]*)?>?(?:\s+"[^"]*")?\s*\))/g, (whole, open, target, rest) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^file:/i.test(target)) return whole;
    return swap(whole, open, target, rest);
  });
  return { text: out, changed };
}

/** Every .md under the roots (overlapping roots counted once), and how many files still carry each old name. */
async function scan(roots, names) {
  const notes = [];
  const seen = new Set();
  const sameNames = new Map();
  const want = new Set((names || []).map((n) => String(n).toLowerCase()));
  const walk = async (dir) => {
    if (notes.length >= MAX_NOTES) return;
    const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !e.name.startsWith(".")) await walk(p);
        continue;
      }
      if (!e.isFile()) continue;
      const key = norm(p);
      if (seen.has(key)) continue;
      seen.add(key);
      const lname = e.name.toLowerCase();
      if (want.has(lname)) sameNames.set(lname, (sameNames.get(lname) || 0) + 1);
      if (/\.md$/i.test(e.name)) notes.push(p);
    }
  };
  for (const r of roots) await walk(r);
  return { notes, sameNames, truncated: notes.length >= MAX_NOTES };
}

/** The vault roots (folders with `.obsidian`) among and above the pinned roots, for vault-relative paths. */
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

const MAX_PAIRS = 3000;

/** A moved or renamed folder becomes one pair per file inside it (it's already at its new place). */
async function expandFolderMoves(moves) {
  const pairs = [];
  for (const m of moves) {
    const oldAbs = path.resolve(m.oldPath);
    const newAbs = path.resolve(m.newPath);
    const st = await fs.promises.stat(newAbs).catch(() => null);
    if (!st?.isDirectory()) {
      pairs.push({ oldAbs, newAbs });
      continue;
    }
    const walk = async (dir) => {
      for (const e of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (pairs.length >= MAX_PAIRS) return;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (!SKIP_DIRS.has(e.name) && !e.name.startsWith(".")) await walk(p);
        } else if (e.isFile()) pairs.push({ oldAbs: path.join(oldAbs, path.relative(newAbs, p)), newAbs: p });
      }
    };
    await walk(newAbs);
  }
  return pairs;
}

/**
 * Point the links at files that were renamed or moved (folders included) at their new places.
 * `apply: false` only counts. Bare [[Name]] links change only when the name changed; one is
 * skipped when another file still has the old name (it may mean that one).
 * @param {{ rootPaths: string[], moves: { oldPath: string, newPath: string }[], apply?: boolean, tool?: string }} payload
 * @returns {Promise<{ notes: number, links: number, skipped: number, written?: number, failed?: string[], truncated: boolean }>}
 */
async function relinkMoves({ rootPaths = [], moves = [], apply = false, tool = "home_relink" } = {}, { requireRoot = true } = {}) {
  const list = (Array.isArray(moves) ? moves : []).filter((m) => m?.oldPath && m?.newPath && path.isAbsolute(m.oldPath) && path.isAbsolute(m.newPath));
  if (!list.length) throw new Error("Missing the old or new path.");
  const roots = [...new Set((Array.isArray(rootPaths) ? rootPaths : []).filter((r) => typeof r === "string" && r && (!requireRoot || isHomeRoot(r))).map((r) => path.resolve(r)))];
  if (!roots.length) return { notes: 0, links: 0, skipped: 0, truncated: false };
  const vaultRoots = vaultRootsOf(roots);
  const pairs = (await expandFolderMoves(list)).map(({ oldAbs, newAbs }) => {
    const oldName = path.basename(oldAbs);
    const newName = path.basename(newAbs);
    const isMd = /\.md$/i.test(oldName);
    return {
      oldAbs,
      newAbs,
      oldName,
      oldStem: isMd ? oldName.replace(/\.md$/i, "") : oldName,
      newName,
      newStem: isMd ? newName.replace(/\.md$/i, "") : newName,
      isMd,
      moved: norm(path.dirname(oldAbs)) !== norm(path.dirname(newAbs)),
      vaultRoots,
    };
  });
  const { notes, sameNames, truncated } = await scan(roots, pairs.map((p) => p.oldName));
  let links = 0;
  let skipped = 0;
  let touched = 0;
  let written = 0;
  const failed = [];
  for (const note of notes) {
    const st = await fs.promises.stat(note).catch(() => null);
    if (!st || st.size > NOTE_MAX_BYTES) continue;
    const before = await fs.promises.readFile(note, "utf8").catch(() => null);
    if (before == null) continue;
    const lower = before.toLowerCase();
    let text = before;
    let changedHere = 0;
    for (const pair of pairs) {
      const stem = pair.oldStem.toLowerCase();
      if (!lower.includes(stem) && !lower.includes(encodeURI(stem))) continue;
      // The file no longer has the old name; anything still called that makes bare links ambiguous.
      const bareOk = (sameNames.get(pair.oldName.toLowerCase()) || 0) === 0;
      const ctx = { ...pair, noteDir: path.dirname(note), bareOk };
      const res = rewriteLinksInText(text, ctx);
      if (!bareOk && pair.newName !== pair.oldName) skipped += rewriteLinksInText(text, { ...ctx, bareOk: true }).changed - res.changed;
      text = res.text;
      changedHere += res.changed;
    }
    if (!changedHere) continue;
    links += changedHere;
    touched += 1;
    if (!apply) continue;
    try {
      await fs.promises.writeFile(note, text, "utf8");
      written += 1;
      await journalVaultWrite({ absPath: note, before, after: text, created: false, client: "app-ui", tool, op: "edit" }).catch(() => {});
    } catch (error) {
      failed.push(`${path.basename(note)}: ${error?.message || error}`);
    }
  }
  return apply ? { notes: touched, links, skipped, written, failed, truncated } : { notes: touched, links, skipped, truncated };
}

/** One file renamed in place (kept for callers and the rename flow). */
function relinkAfterRename({ rootPaths = [], oldPath, newPath, apply = false } = {}, deps = {}) {
  return relinkMoves({ rootPaths, moves: [{ oldPath, newPath }], apply, tool: "home_rename_relink" }, deps);
}

function registerLinkRewrite() {
  const { ipcMain } = require("electron");
  ipcMain.handle("home-relink-after-rename", async (_event, payload = {}) => {
    try {
      return await relinkAfterRename(payload);
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    }
  });
  // Moves (folders included) and renames noticed outside Kula: { moves: [{ oldPath, newPath }] }.
  ipcMain.handle("home-relink-moves", async (_event, payload = {}) => {
    try {
      return await relinkMoves(payload);
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    }
  });
}

module.exports = { registerLinkRewrite, relinkAfterRename, relinkMoves, rewriteLinksInText, pointsAtOld };
