/**
 * Folders the owner keeps off the online copy. Kula sends them as keyed hashes (the same hash that every
 * record carries in `dirs`), so the Worker never learns the folder names. Pure helpers, no Cloudflare APIs,
 * so they are tested in plain Node. Keep the hash in step with electron/cloudVault/readable.cjs `dirHash`.
 */
const HASH = /^[a-f0-9]{16}$/;

/** A clean list of folder hashes from whatever the caller sent. */
export const cleanHashes = (list) => [...new Set((Array.isArray(list) ? list : []).map(String).filter((h) => HASH.test(h)))];

/** Split pushed records into those that may be stored and those under an excluded folder. */
export function splitRecords(records, excludedHashes) {
  const ex = new Set(excludedHashes);
  const keep = [], refused = [];
  for (const r of records || []) ((r.dirs || []).some((d) => ex.has(d)) ? refused : keep).push(r);
  return { keep, refused };
}

/** Is a proposal's top-level folder hash one of the excluded ones? */
export const proposalBlocked = (topHash, excludedHashes) => excludedHashes.includes(topHash);
