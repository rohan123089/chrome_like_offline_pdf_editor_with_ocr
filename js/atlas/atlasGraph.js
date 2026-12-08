/**
 * Vault Atlas: where to look (paths), not what to cite (evidence).
 * Pure helpers over note heads — same shape as vaultLinks.parseVaultNote.
 */

import { parseVaultNote, resolveInIndex, noteLabel } from "../core/vaultLinks.js";
import { bm25Rank, tokenize, STOPWORDS } from "../core/aiText.js";

/** @typedef {{ path: string, name: string, dir: string, title: string, type: string, tags: string[], links: string[], summary: string, aliases?: string[] }} AtlasNote */

/**
 * @param {{ notes?: Array<{ rel: string, head?: string }> }} raw
 * @returns {AtlasNote[]}
 */
export function buildAtlasNotes(raw) {
  return (raw?.notes || [])
    .map((n) => parseVaultNote(n.rel, n.head || ""))
    .filter((n) => n.path && !/\s-\sStudy$/i.test(n.name));
}

function noteDoc(n) {
  return [n.title, n.name, ...(n.aliases || []), ...n.tags.map((t) => t.replace(/[/_-]/g, " ")), n.dir.replace(/\//g, " "), n.summary]
    .filter(Boolean)
    .join(" ");
}

function hitOf(note, why, score = 0) {
  return {
    path: note.path,
    title: noteLabel(note),
    dir: note.dir,
    type: note.type || "",
    tags: note.tags || [],
    why,
    score,
  };
}

/**
 * Rank notes for a question — short path list for people and MCP `where`.
 * @param {AtlasNote[]} notes
 * @param {string} query
 * @param {{ limit?: number, folder?: string|null, omitPath?: (path: string) => boolean }} opts
 */
export function atlasWhere(notes, query, opts = {}) {
  const limit = Math.min(30, Math.max(1, Number(opts.limit) || 12));
  const folder = opts.folder ? String(opts.folder).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() : "";
  let pool = notes || [];
  if (folder) {
    pool = pool.filter((n) => {
      const p = n.path.replace(/\\/g, "/").toLowerCase();
      const d = (n.dir || "").toLowerCase();
      return d === folder || d.startsWith(`${folder}/`) || p.startsWith(`${folder}/`);
    });
  }
  if (typeof opts.omitPath === "function") pool = pool.filter((n) => !opts.omitPath(n.path));
  const q = String(query || "").trim();
  if (!q) {
    return pool.slice(0, limit).map((n) => hitOf(n, n.dir ? `In ${n.dir}` : "In vault", 0));
  }
  const qLower = q.toLowerCase();
  const tagHit = pool.filter((n) => n.tags.some((t) => t.toLowerCase() === qLower || t.toLowerCase() === `type/${qLower}`));
  const ranked = bm25Rank(q, pool.map(noteDoc))
    .map((r) => ({ note: pool[r.index], score: r.score }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score);

  const seen = new Set();
  const out = [];
  const push = (note, why, score) => {
    const key = note.path.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(hitOf(note, why, score));
  };
  for (const n of tagHit) push(n, `Tagged #${q.replace(/^#/, "")}`, 10);
  for (const r of ranked) {
    const why =
      r.note.title.toLowerCase().includes(qLower) || r.note.name.toLowerCase().includes(qLower)
        ? "Title match"
        : r.note.dir.toLowerCase().includes(qLower)
          ? `Folder ${r.note.dir}`
          : "Related text";
    push(r.note, why, r.score);
    if (out.length >= limit) break;
  }
  return out.slice(0, limit);
}

/**
 * Neighbors of a note: outbound links, inbound, folder mates, shared tags.
 * @param {AtlasNote[]} notes
 * @param {string} path
 * @param {{ limit?: number }} opts
 */
export function atlasRelated(notes, path, opts = {}) {
  const limit = Math.min(40, Math.max(1, Number(opts.limit) || 20));
  const index = { notes: notes || [], pdfRel: "", pdfName: "", pdfBase: "", pdfDir: "", vaultRoot: "" };
  const self =
    notes.find((n) => n.path.replace(/\\/g, "/").toLowerCase() === String(path || "").replace(/\\/g, "/").toLowerCase()) ||
    resolveInIndex(index, path, "");
  if (!self) return { path: String(path || ""), connected: [], alsoHere: [], sharedTags: [] };

  const connected = [];
  const seen = new Set([self.path.toLowerCase()]);
  const add = (note, why) => {
    if (!note) return;
    const key = note.path.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    connected.push(hitOf(note, why));
  };

  for (const target of self.links || []) {
    add(resolveInIndex(index, target, self.dir), "Linked from this note");
  }
  for (const n of notes) {
    if (n.path === self.path) continue;
    const stem = self.path.replace(/\.md$/i, "").toLowerCase();
    const name = self.name.toLowerCase();
    if (n.links.some((t) => t === stem || t === name || t.endsWith(`/${name}`))) add(n, "Links here");
  }

  const alsoHere = notes
    .filter((n) => n.dir === self.dir && n.path !== self.path)
    .slice(0, limit)
    .map((n) => hitOf(n, "Same folder"));

  const tagSet = new Set(self.tags.map((t) => t.toLowerCase()).filter((t) => !t.startsWith("type/")));
  const sharedTags = [];
  if (tagSet.size) {
    for (const n of notes) {
      if (n.path === self.path) continue;
      const shared = n.tags.filter((t) => tagSet.has(t.toLowerCase()));
      if (!shared.length) continue;
      const hit = hitOf(n, `Shared #${shared[0].replace(/^#/, "")}`);
      sharedTags.push(hit);
      if (sharedTags.length + connected.length >= limit) break;
    }
  }

  return {
    path: self.path,
    title: noteLabel(self),
    dir: self.dir,
    connected: connected.slice(0, limit),
    alsoHere: alsoHere.slice(0, Math.min(12, limit)),
    sharedTags: sharedTags.slice(0, Math.min(12, limit)),
  };
}

/** Tiny helper for tests / UI copy. */
export function atlasExplain() {
  return "Atlas shows where to look — places and links. Map shows folder size and recent use. Ask cites passages.";
}

export { tokenize, STOPWORDS };
