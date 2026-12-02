/**
 * Renames and moves made outside Kula (Obsidian, File Explorer, a sync from another device),
 * found by comparing two scans of a folder.
 *
 * Identity (first match wins, one-to-one only):
 *   1. content hash when both sides have it
 *   2. inode/dev (Windows file index) when both sides have it
 *   3. size|mtime (rename/move keeps mtime; editing changes it)
 *
 * A file with the same name but a different hash is a new file, not a move — those never
 * appear as gone+added at the same rel, so they are not paired here.
 */

const MAX_PAIRS = 500;

/** Prefer content hash, then inode identity, then size|mtime. */
export function identityKey(f) {
  if (!f) return "";
  if (f.hash) return `h:${f.hash}`;
  if (f.ino != null && f.ino !== 0 && f.dev != null) return `i:${f.dev}:${f.ino}`;
  if (Number(f.size) > 0 && Number(f.mtime) > 0) return `s:${f.size}|${f.mtime}`;
  return "";
}

/**
 * @param {{ rel: string, size?: number, mtime?: number, hash?: string, ino?: number, dev?: number, cloud?: boolean }[]} before
 * @param {{ rel: string, size?: number, mtime?: number, hash?: string, ino?: number, dev?: number, cloud?: boolean }[]} after
 * @param {{ ignore?: Set<string> }} [opts] `ignore`: new rels Kula moved itself (lowercase)
 * @returns {{ fromRel: string, toRel: string }[]}
 */
export function detectRenames(before, after, { ignore = new Set() } = {}) {
  const usable = (f) => f && !f.cloud && f.rel && identityKey(f);
  const beforeRels = new Set((before || []).map((f) => String(f.rel).toLowerCase()));
  const afterRels = new Set((after || []).map((f) => String(f.rel).toLowerCase()));
  const gone = new Map();
  for (const f of before || []) {
    if (!usable(f) || afterRels.has(f.rel.toLowerCase())) continue;
    const k = identityKey(f);
    gone.set(k, gone.has(k) ? null : f); // null = two files share it: ambiguous
  }
  const added = new Map();
  for (const f of after || []) {
    if (!usable(f) || beforeRels.has(f.rel.toLowerCase()) || ignore.has(f.rel.toLowerCase())) continue;
    const k = identityKey(f);
    added.set(k, added.has(k) ? null : f);
  }
  const out = [];
  for (const [k, from] of gone) {
    const to = added.get(k);
    if (!from || !to) continue;
    // Same basename + different hash means delete+create, not a move — only when both have hashes.
    if (from.hash && to.hash && from.hash !== to.hash) continue;
    out.push({ fromRel: from.rel, toRel: to.rel });
    if (out.length >= MAX_PAIRS) break;
  }
  return out;
}
