/**
 * Renames and moves made outside Kula (Obsidian, File Explorer, a sync from another device),
 * found by comparing two scans of a folder: a file that disappeared and one that appeared with
 * the same size and modified time is the same file at a new place (renaming or moving keeps the
 * modified time; editing changes it). Only one-to-one matches count; empty files are ignored.
 */

const MAX_PAIRS = 500;

/**
 * @param {{ rel: string, size?: number, mtime?: number, cloud?: boolean }[]} before
 * @param {{ rel: string, size?: number, mtime?: number, cloud?: boolean }[]} after
 * @param {{ ignore?: Set<string> }} [opts] `ignore`: new rels Kula moved itself (lowercase)
 * @returns {{ fromRel: string, toRel: string }[]}
 */
export function detectRenames(before, after, { ignore = new Set() } = {}) {
  const key = (f) => `${f.size}|${f.mtime}`;
  const usable = (f) => f && !f.cloud && f.rel && Number(f.size) > 0 && Number(f.mtime) > 0;
  const beforeRels = new Set((before || []).map((f) => String(f.rel).toLowerCase()));
  const afterRels = new Set((after || []).map((f) => String(f.rel).toLowerCase()));
  const gone = new Map();
  for (const f of before || []) {
    if (!usable(f) || afterRels.has(f.rel.toLowerCase())) continue;
    const k = key(f);
    gone.set(k, gone.has(k) ? null : f); // null = two files share it: ambiguous
  }
  const added = new Map();
  for (const f of after || []) {
    if (!usable(f) || beforeRels.has(f.rel.toLowerCase()) || ignore.has(f.rel.toLowerCase())) continue;
    const k = key(f);
    added.set(k, added.has(k) ? null : f);
  }
  const out = [];
  for (const [k, from] of gone) {
    const to = added.get(k);
    if (!from || !to) continue;
    out.push({ fromRel: from.rel, toRel: to.rel });
    if (out.length >= MAX_PAIRS) break;
  }
  return out;
}
