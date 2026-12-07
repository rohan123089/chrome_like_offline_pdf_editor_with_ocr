/**
 * Durable Live path locks + Syncthing conflict quarantine.
 * Locks live in vault `.kula/live-locks.json` (ignored by Syncthing via .kulaignore pattern)
 * and in-memory for the current process.
 */

const fs = require("node:fs");
const path = require("node:path");
const { findVaultRootSync } = require("./kulaIgnore.cjs");

const LOCK_TTL_MS = 30 * 60 * 1000; // 30 minutes after leave still blocks conflicting sync copies
const RECENT_LIVE_MS = 30 * 60 * 1000;

function toPosix(p) {
  return String(p || "").replace(/\\/g, "/");
}

function locksPath(vaultRoot) {
  return path.join(vaultRoot, ".kula", "live-locks.json");
}

function readLocks(vaultRoot) {
  try {
    const raw = JSON.parse(fs.readFileSync(locksPath(vaultRoot), "utf8"));
    return raw && typeof raw === "object" ? raw : { locks: {} };
  } catch {
    return { locks: {} };
  }
}

function writeLocks(vaultRoot, data) {
  const p = locksPath(vaultRoot);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
  fs.renameSync(tmp, p);
}

function prune(data, now = Date.now()) {
  const locks = data.locks || {};
  for (const [k, v] of Object.entries(locks)) {
    const until = Number(v?.until || 0);
    if (!until || until < now) delete locks[k];
  }
  data.locks = locks;
  return data;
}

function setLock(vaultRoot, relPath, { workspaceId, fileId, on } = {}) {
  if (!vaultRoot || !relPath) return { ok: false };
  const rel = toPosix(relPath);
  const data = prune(readLocks(vaultRoot));
  if (on) {
    data.locks[rel] = {
      since: Date.now(),
      until: Date.now() + LOCK_TTL_MS,
      workspaceId: workspaceId || "",
      fileId: fileId || "",
      active: true,
    };
  } else if (data.locks[rel]) {
    // Keep a soft window after leave so Syncthing conflict copies can be quarantined.
    data.locks[rel] = {
      ...data.locks[rel],
      active: false,
      until: Date.now() + RECENT_LIVE_MS,
    };
  }
  writeLocks(vaultRoot, data);
  return { ok: true, locked: Boolean(data.locks[rel]?.active) };
}

function isLocked(vaultRoot, relPath, { activeOnly = true } = {}) {
  if (!vaultRoot || !relPath) return false;
  const data = prune(readLocks(vaultRoot));
  const rel = toPosix(relPath);
  const hit =
    data.locks[rel] ||
    Object.entries(data.locks).find(([k]) => k.endsWith("/" + rel) || rel.endsWith("/" + k))?.[1];
  if (!hit) return false;
  if (activeOnly) return Boolean(hit.active);
  return true;
}

function wasRecentlyLive(vaultRoot, relPath) {
  return isLocked(vaultRoot, relPath, { activeOnly: false });
}

/**
 * If Syncthing left a `.sync-conflict-*` sibling for a recently Live path, quarantine it.
 * @returns {{ moved: string[] }}
 */
function quarantineLiveConflicts(vaultRoot, absDirOrFile) {
  const moved = [];
  if (!vaultRoot || !absDirOrFile) return { moved };
  const start = path.resolve(absDirOrFile);
  const vault = path.resolve(vaultRoot);
  const queue = [fs.statSync(start).isDirectory() ? start : path.dirname(start)];
  const seen = new Set();
  while (queue.length) {
    const dir = queue.pop();
    if (seen.has(dir) || !dir.startsWith(vault)) continue;
    seen.add(dir);
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === ".stfolder" || e.name === ".stversions" || e.name === "_Quarantine") continue;
        queue.push(abs);
        continue;
      }
      if (!e.name.includes(".sync-conflict-")) continue;
      const base = e.name.replace(/\.sync-conflict-[^.]+(\.[^.]+)?$/i, (_, ext) => ext || "");
      // Syncthing pattern: name.sync-conflict-YYYYMMDD-HHMMSS.ext
      const m = e.name.match(/^(.*)\.sync-conflict-\d{8}-\d{6}(\.[^.]+)?$/i);
      const originalName = m ? `${m[1]}${m[2] || ""}` : base;
      const originalAbs = path.join(dir, originalName);
      const rel = toPosix(path.relative(vault, originalAbs));
      if (!wasRecentlyLive(vault, rel) && !wasRecentlyLive(vault, toPosix(path.relative(vault, abs)))) continue;
      const destDir = path.join(vault, "_Quarantine", "live-conflict");
      fs.mkdirSync(destDir, { recursive: true });
      const dest = path.join(destDir, `${Date.now()}-${e.name}`);
      try {
        fs.renameSync(abs, dest);
        moved.push(toPosix(path.relative(vault, dest)));
      } catch {
        /* */
      }
    }
  }
  return { moved };
}

function relForAbs(absPath, getPinnedRoots) {
  const resolved = path.resolve(absPath);
  const roots = (typeof getPinnedRoots === "function" ? getPinnedRoots() : []) || [];
  for (const root of roots.map((r) => path.resolve(r)).sort((a, b) => b.length - a.length)) {
    const rel = path.relative(root, resolved);
    if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
      return { vaultRoot: findVaultRootSync(root), rel: toPosix(rel) };
    }
  }
  const vaultRoot = findVaultRootSync(path.dirname(resolved));
  if (!vaultRoot) return null;
  const rel = path.relative(vaultRoot, resolved);
  if (!rel || rel.startsWith("..")) return null;
  return { vaultRoot, rel: toPosix(rel) };
}

module.exports = {
  LOCK_TTL_MS,
  setLock,
  isLocked,
  wasRecentlyLive,
  quarantineLiveConflicts,
  relForAbs,
  readLocks,
  prune,
};
