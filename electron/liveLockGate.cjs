/**
 * Thin gate so textFiles / journal writers can ask whether a vault path is Live
 * without importing the full Sync Kit host (avoids cycles).
 */

const path = require("node:path");
const liveLocks = require("./liveLocks.cjs");

let getPinnedRoots = () => [];
let memIsLocked = () => false;

function configureLiveLockGate(opts = {}) {
  if (typeof opts.getPinnedRoots === "function") getPinnedRoots = opts.getPinnedRoots;
  if (typeof opts.memIsLocked === "function") memIsLocked = opts.memIsLocked;
}

function isLiveLockedPath(absPath) {
  const resolved = path.resolve(absPath || "");
  if (memIsLocked(resolved)) return true;
  const hit = liveLocks.relForAbs(resolved, getPinnedRoots);
  if (!hit) return false;
  if (memIsLocked(hit.rel)) return true;
  return liveLocks.isLocked(hit.vaultRoot, hit.rel, { activeOnly: true });
}

module.exports = { configureLiveLockGate, isLiveLockedPath };
