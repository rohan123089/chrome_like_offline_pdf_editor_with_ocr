/**
 * Empties `_Quarantine/` of files that have sat there longer than 30 days.
 *
 * Age = when the file was quarantined, from the journal's quarantine entry for it; with none
 * (an old or foreign file), its modified time. Only regular files inside `<vault>/_Quarantine`
 * are removed (never a link, never anything outside it), then empty folders. Earlier text of every
 * note stays in the journal's blobs, so History can still show what was in it.
 */
const fs = require("node:fs");
const path = require("node:path");

const QUARANTINE_DIR = "_Quarantine";
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_AGE_DAYS = 30;

async function listFiles(dir, base, out = []) {
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) await listFiles(abs, base, out);
    else if (e.isFile()) out.push({ abs, rel: path.relative(base, abs).split(path.sep).join("/") });
  }
  return out;
}

async function removeEmptyDirs(dir, keep) {
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) if (e.isDirectory()) await removeEmptyDirs(path.join(dir, e.name), false);
  if (keep) return;
  const left = await fs.promises.readdir(dir).catch(() => ["x"]);
  if (!left.length) await fs.promises.rmdir(dir).catch(() => {});
}

/**
 * @param {string} vaultRoot
 * @param {{ now?: number, maxAgeDays?: number, quarantinedAt?: Map<string, number> }} [opts]
 *   quarantinedAt: vault-relative path in _Quarantine -> ms it was quarantined (from the journal)
 * @returns {Promise<{ removed: string[], kept: number }>}
 */
async function purgeQuarantine(vaultRoot, { now = Date.now(), maxAgeDays = MAX_AGE_DAYS, quarantinedAt = new Map() } = {}) {
  const qRoot = path.join(vaultRoot, QUARANTINE_DIR);
  const st = await fs.promises.lstat(qRoot).catch(() => null);
  if (!st || !st.isDirectory() || st.isSymbolicLink()) return { removed: [], kept: 0 };
  const files = await listFiles(qRoot, vaultRoot);
  const removed = [];
  let kept = 0;
  for (const f of files) {
    const stat = await fs.promises.lstat(f.abs).catch(() => null);
    if (!stat || !stat.isFile()) continue;
    const since = quarantinedAt.get(f.rel) || stat.mtimeMs;
    if (now - since > maxAgeDays * DAY_MS) {
      await fs.promises.unlink(f.abs).then(() => removed.push(f.rel), () => {});
    } else kept += 1;
  }
  if (removed.length) await removeEmptyDirs(qRoot, true);
  return { removed, kept };
}

/** Journal-backed variant: reads when each file was quarantined, then purges. Never throws. */
async function purgeVault(vaultRoot, { readMerged, now = Date.now() } = {}) {
  try {
    const quarantinedAt = new Map();
    if (readMerged) {
      const { entries } = await readMerged(vaultRoot, { limit: 0, order: "asc", match: (r) => String(r.op || "").toLowerCase() === "quarantine" });
      for (const r of entries) {
        const to = String(r.moved_to || r.path_to || "").replace(/\\/g, "/");
        const ts = Date.parse(r.ts || "");
        if (to && Number.isFinite(ts)) quarantinedAt.set(to, ts); // later entries win
      }
    }
    return await purgeQuarantine(vaultRoot, { now, quarantinedAt });
  } catch {
    return { removed: [], kept: 0 };
  }
}

/** Purge every vault (folder with `.obsidian`) among the given roots (paths or { path }). Never throws. */
async function purgeAll(roots, { readMerged, now = Date.now() } = {}) {
  const seen = new Set();
  const out = [];
  for (const r of roots || []) {
    const p = typeof r === "string" ? r : r?.path;
    if (!p || typeof p !== "string") continue;
    const dir = path.resolve(p);
    if (seen.has(dir.toLowerCase())) continue;
    seen.add(dir.toLowerCase());
    const isVault = await fs.promises.stat(path.join(dir, ".obsidian")).then((x) => x.isDirectory(), () => false);
    if (isVault) out.push({ vaultRoot: dir, ...(await purgeVault(dir, { readMerged, now })) });
  }
  return out;
}

module.exports = {
  purgeAll, purgeQuarantine, purgeVault, QUARANTINE_DIR, MAX_AGE_DAYS };
