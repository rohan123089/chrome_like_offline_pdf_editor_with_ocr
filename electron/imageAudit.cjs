/**
 * Read-only audit of picture files that AI tools may have left in a vault: PNGs named the way
 * pdf_image_to_note names them ("<pdf> p12.png", "<pdf> p12 fig3.png", with an optional " 2" suffix),
 * and whether any note still embeds each one. It never deletes or moves anything.
 */
const fs = require("node:fs");
const path = require("node:path");

const AI_NAME = /^(.+) p(\d+)(?: fig(\d+))?(?: (\d+))?\.png$/i;
const SKIP_DIRS = new Set([".obsidian", ".git", ".trash", "node_modules", "_quarantine", ".stfolder", ".stversions"]);

function walk(dir, out, depth = 0) {
  if (depth > 12) return;
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    if (e.name.startsWith(".") || SKIP_DIRS.has(e.name.toLowerCase())) continue;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) walk(abs, out, depth + 1); else if (e.isFile()) out.push(abs);
  }
}

/** Lower-cased file names embedded by a note: ![[x.png]], ![[x.png|300]], ![](dir/x.png), ![](<dir/x y.png>). */
function embeddedNames(text) {
  const out = new Set();
  for (const m of String(text).matchAll(/!\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)) out.add(path.basename(m[1].trim()).toLowerCase());
  for (const m of String(text).matchAll(/!\[[^\]]*\]\(\s*<?([^)>]+?)>?\s*(?:"[^"]*")?\)/g)) { let t = m[1]; try { t = decodeURIComponent(t); } catch { /* keep */ } out.add(path.basename(t.trim()).toLowerCase()); }
  return out;
}

/** @returns {{scannedNotes:number, pngs:number, candidates:Array}} candidates: AI-named PNGs with `usedBy` (notes embedding them). */
function auditVault(roots, { limit = 500 } = {}) {
  const files = [];
  for (const r of roots) walk(r, files);
  const md = files.filter((f) => /\.md$/i.test(f));
  const pngs = files.filter((f) => /\.png$/i.test(f));
  const usedBy = new Map();
  for (const f of md) {
    let t; try { t = fs.readFileSync(f, "utf8"); } catch { continue; }
    for (const n of embeddedNames(t)) { if (!AI_NAME.test(n) && !/\.png$/.test(n)) continue; (usedBy.get(n) || usedBy.set(n, []).get(n)).push(f); }
  }
  const candidates = [];
  for (const f of pngs) {
    const name = path.basename(f);
    const m = AI_NAME.exec(name);
    if (!m) continue;
    let st; try { st = fs.statSync(f); } catch { continue; }
    const users = usedBy.get(name.toLowerCase()) || [];
    candidates.push({ path: f, bytes: st.size, mtime: st.mtimeMs, fromPdf: m[1], page: +m[2], usedByNotes: users.length, usedBy: users.slice(0, 3) });
  }
  candidates.sort((a, b) => (a.usedByNotes - b.usedByNotes) || (b.mtime - a.mtime));
  const unused = candidates.filter((c) => !c.usedByNotes);
  return {
    scannedNotes: md.length, pngs: pngs.length,
    candidates: candidates.length, unusedCount: unused.length, unusedBytes: unused.reduce((s, c) => s + c.bytes, 0),
    list: candidates.slice(0, limit), truncated: candidates.length > limit,
    note: "Nothing was changed. 'Unused' means no note embeds the file by name; those are the likely leftovers from extract mode. Files a note embeds are in use.",
  };
}

module.exports = { auditVault, embeddedNames, AI_NAME };
