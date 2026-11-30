/**
 * Backlinks: the notes in the pinned folders that link to a note or PDF, with the line and the
 * text around each link (a PDF `#page=N` link reports its page). Matching is the same as the
 * rename relink (electron/linkRewrite.cjs), so "linked from" and "rename updates" agree.
 * Each note's links are cached by modified time, so repeat lookups only re-read changed notes.
 */

const fs = require("node:fs");
const path = require("node:path");
const { isHomeRoot } = require("./homeFileOps.cjs");
const { pointsAtOld } = require("./linkRewrite.cjs");
const { linksIn } = require("./brokenLinks.cjs");
const { shouldSkipDirName, isIgnored, findVaultRootSync } = require("./kulaIgnore.cjs");

const NOTE_MAX_BYTES = 2 * 1024 * 1024;
const MAX_NOTES = 30000;
const norm = (p) => path.resolve(p).toLowerCase();

/** note path → { mtimeMs, size, lines, links } */
const cache = new Map();

async function notesUnder(roots) {
  const out = [];
  const seen = new Set();
  const walk = async (dir, vaultRoot) => {
    if (out.length >= MAX_NOTES) return;
    const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!shouldSkipDirName(e.name, vaultRoot) && !isIgnored(p, vaultRoot, { isDir: true })) await walk(p, vaultRoot);
      } else if (e.isFile() && /\.md$/i.test(e.name) && !seen.has(norm(p)) && !isIgnored(p, vaultRoot, { isDir: false })) {
        seen.add(norm(p));
        out.push(p);
      }
    }
  };
  for (const r of roots) await walk(r, findVaultRootSync(r));
  return out;
}

async function linksOf(note) {
  const st = await fs.promises.stat(note).catch(() => null);
  if (!st || st.size > NOTE_MAX_BYTES) return null;
  const hit = cache.get(note);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit;
  const text = await fs.promises.readFile(note, "utf8").catch(() => null);
  if (text == null) return null;
  const entry = { mtimeMs: st.mtimeMs, size: st.size, lines: text.split(/\r?\n/), links: text.includes("[[") || text.includes("](") ? linksIn(text) : [] };
  cache.set(note, entry);
  return entry;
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
 * @param {{ rootPaths: string[], targetPath: string }} payload
 * @returns {Promise<{ target: string, notes: { note: string, links: { line: number, context: string, page: number }[] }[], total: number }>}
 */
async function findBacklinks({ rootPaths = [], targetPath } = {}, { requireRoot = true } = {}) {
  if (!targetPath || !path.isAbsolute(targetPath)) throw new Error("Which note or PDF?");
  const roots = [...new Set((Array.isArray(rootPaths) ? rootPaths : []).filter((r) => typeof r === "string" && r && (!requireRoot || isHomeRoot(r))).map((r) => path.resolve(r)))];
  const target = path.resolve(targetPath);
  const name = path.basename(target);
  const isMd = /\.md$/i.test(name);
  const notes = await notesUnder(roots);
  // A bare [[Name]] means this file unless another file with the same name exists.
  const sameName = notes.filter((n) => path.basename(n).toLowerCase() === name.toLowerCase() && norm(n) !== norm(target)).length;
  const base = { oldAbs: target, oldName: name, oldStem: isMd ? name.slice(0, -3) : name, isMd, vaultRoots: vaultRootsOf(roots), bareOk: sameName === 0 };
  const stem = base.oldStem.toLowerCase();
  const out = [];
  let total = 0;
  for (const note of notes) {
    if (norm(note) === norm(target)) continue;
    const entry = await linksOf(note);
    if (!entry?.links.length) continue;
    const ctx = { ...base, noteDir: path.dirname(note) };
    const hits = [];
    for (const link of entry.links) {
      const t = link.target.toLowerCase();
      // Cheap filter first (targets are already decoded); the exact match decides.
      if (!t.includes(stem.slice(0, 30))) continue;
      if (!pointsAtOld(link.target, ctx)) continue;
      const page = Number(/#page=(\d+)/i.exec(link.raw)?.[1]) || 0;
      const context = String(entry.lines[link.line - 1] || "").trim().slice(0, 220);
      hits.push({ line: link.line, context, page });
    }
    if (hits.length) {
      out.push({ note, links: hits });
      total += hits.length;
    }
  }
  out.sort((a, b) => b.links.length - a.links.length || path.basename(a.note).localeCompare(path.basename(b.note)));
  return { target, notes: out, total };
}

function registerBacklinks() {
  const { ipcMain } = require("electron");
  ipcMain.handle("vault-backlinks", async (_e, payload = {}) => {
    try {
      return await findBacklinks(payload);
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    }
  });
}

module.exports = { registerBacklinks, findBacklinks };
