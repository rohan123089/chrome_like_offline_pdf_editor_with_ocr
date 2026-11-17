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
 * Rewrite links to the renamed file inside one note's text.
 * @returns {{ text: string, changed: number }}
 */
function rewriteLinksInText(text, ctx) {
  let changed = 0;
  let out = String(text).replace(/(!?\[\[)([^\]|#\n]*)((?:#[^\]|\n]*)?(?:\|[^\]\n]*)?\]\])/g, (whole, open, target, rest) => {
    if (!pointsAtOld(target, ctx)) return whole;
    changed += 1;
    return `${open}${renamedTarget(target, ctx)}${rest}`;
  });
  out = out.replace(/(!?\[[^\]\n]*\]\(\s*<?)([^)>\s#]+)((?:#[^)>\s]*)?>?(?:\s+"[^"]*")?\s*\))/g, (whole, open, target, rest) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^file:/i.test(target)) return whole;
    if (!pointsAtOld(target, ctx)) return whole;
    changed += 1;
    return `${open}${renamedTarget(target, ctx)}${rest}`;
  });
  return { text: out, changed };
}

/** Every .md under the roots (overlapping roots counted once), and how many files share a name. */
async function scan(roots, name) {
  const notes = [];
  const seen = new Set();
  let sameName = 0;
  const want = name.toLowerCase();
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
      if (e.name.toLowerCase() === want) sameName += 1;
      if (/\.md$/i.test(e.name)) notes.push(p);
    }
  };
  for (const r of roots) await walk(r);
  return { notes, sameName, truncated: notes.length >= MAX_NOTES };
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

/**
 * @param {{ rootPaths: string[], oldPath: string, newPath: string, apply?: boolean }} payload
 * @returns {Promise<{ notes: number, links: number, skipped: number, written?: number, failed?: string[], truncated: boolean }>}
 */
async function relinkAfterRename({ rootPaths = [], oldPath, newPath, apply = false } = {}, { requireRoot = true } = {}) {
  if (!oldPath || !newPath || !path.isAbsolute(oldPath) || !path.isAbsolute(newPath)) throw new Error("Missing the old or new path.");
  const roots = [...new Set((Array.isArray(rootPaths) ? rootPaths : []).filter((r) => typeof r === "string" && r && (!requireRoot || isHomeRoot(r))).map((r) => path.resolve(r)))];
  if (!roots.length) return { notes: 0, links: 0, skipped: 0, truncated: false };
  const oldName = path.basename(oldPath);
  const newName = path.basename(newPath);
  const isMd = /\.md$/i.test(oldName);
  const base = {
    oldAbs: path.resolve(oldPath),
    oldName,
    oldStem: isMd ? oldName.replace(/\.md$/i, "") : oldName,
    newName,
    newStem: isMd ? newName.replace(/\.md$/i, "") : newName,
    isMd,
    vaultRoots: vaultRootsOf(roots),
  };
  const { notes, sameName, truncated } = await scan(roots, oldName);
  // The renamed file no longer has the old name; anything still called that makes bare links ambiguous.
  const bareOk = sameName === 0;
  let links = 0;
  let skipped = 0;
  let touched = 0;
  let written = 0;
  const failed = [];
  for (const note of notes) {
    const st = await fs.promises.stat(note).catch(() => null);
    if (!st || st.size > NOTE_MAX_BYTES) continue;
    const text = await fs.promises.readFile(note, "utf8").catch(() => null);
    const lower = text == null ? "" : text.toLowerCase();
    const stem = base.oldStem.toLowerCase();
    if (!lower.includes(stem) && !lower.includes(encodeURI(stem))) continue;
    const ctx = { ...base, noteDir: path.dirname(note), bareOk };
    const res = rewriteLinksInText(text, ctx);
    if (!bareOk) skipped += rewriteLinksInText(text, { ...ctx, bareOk: true }).changed - res.changed;
    if (!res.changed) continue;
    links += res.changed;
    touched += 1;
    if (!apply) continue;
    try {
      await fs.promises.writeFile(note, res.text, "utf8");
      written += 1;
      await journalVaultWrite({ absPath: note, before: text, after: res.text, created: false, client: "app-ui", tool: "home_rename_relink", op: "edit" }).catch(() => {});
    } catch (error) {
      failed.push(`${path.basename(note)}: ${error?.message || error}`);
    }
  }
  return apply ? { notes: touched, links, skipped, written, failed, truncated } : { notes: touched, links, skipped, truncated };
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
}

module.exports = { registerLinkRewrite, relinkAfterRename, rewriteLinksInText, pointsAtOld };
