/**
 * Conflict-free per-device registry stored inside the synced vault at `.kula/devices/<safeId>.json`.
 * Mirrors `tablet/syncthing/.../DeviceRegistry.kt` byte-for-byte in schema (`kula-device-v1`).
 * Pure Node (no Electron dependency) so unit tests run directly.
 */
const fs = require("node:fs");
const path = require("node:path");

const SCHEMA = "kula-device-v1";
const REL_DIR = path.join(".kula", "devices");
const CONFLICT_RE = /^(.*)\.sync-conflict-(\d{8})-(\d{6})-([A-Za-z0-9]+)(\.[^./\\]+)?$/;
const SKIP_DIRS = new Set([".stfolder", ".stversions", ".journal", ".obsidian", ".git", "node_modules", "_Quarantine"]);

function sanitizeId(raw) {
  const cleaned = String(raw || "")
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  return cleaned || "device";
}

function shortId(id) {
  return String(id || "").slice(0, 7);
}

function fileFor(vaultRoot, id) {
  return path.join(vaultRoot, REL_DIR, `${sanitizeId(id)}.json`);
}

function normalizeRecord(rec) {
  if (!rec || typeof rec !== "object") return null;
  const id = String(rec.id || "").trim();
  if (!id) return null;
  const channels = Array.isArray(rec.channels)
    ? [...new Set(rec.channels.map((c) => String(c || "").trim()).filter(Boolean))]
    : [];
  const out = {
    schema: SCHEMA,
    id,
    name: String(rec.name || "").trim() || id,
    kind: String(rec.kind || "").trim() || "desktop",
    app: String(rec.app || "").trim() || "kula",
    platform: String(rec.platform || "").trim() || process.platform,
    lastSeen: String(rec.lastSeen || "").trim() || new Date().toISOString(),
    channels,
  };
  if (rec.syncthingId) out.syncthingId = String(rec.syncthingId).trim();
  return out;
}

function writeDeviceRecord(vaultRoot, record) {
  if (!vaultRoot) return false;
  const norm = normalizeRecord(record);
  if (!norm) return false;
  try {
    const dir = path.join(vaultRoot, REL_DIR);
    fs.mkdirSync(dir, { recursive: true });
    const target = fileFor(vaultRoot, norm.id);
    const tmp = path.join(dir, `.${path.basename(target)}.${process.pid}.${Date.now()}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(norm, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, target);
    return true;
  } catch {
    return false;
  }
}

function readDeviceRecords(vaultRoot) {
  if (!vaultRoot) return [];
  const dir = path.join(vaultRoot, REL_DIR);
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out = [];
  for (const name of names) {
    if (name.startsWith(".") || !name.endsWith(".json")) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
      const norm = normalizeRecord(parsed);
      if (norm) out.push(norm);
    } catch {}
  }
  return out.sort((a, b) => String(b.lastSeen).localeCompare(String(a.lastSeen)));
}

/**
 * Enrich `.kula/devices/*.json` records with live Syncthing peer state (connected / address).
 * Also surfaces Syncthing peers that haven't announced a `.kula/devices/` file yet.
 */
function mergeSyncthingDevices(records = [], syncthingDevices = [], connections = {}, myId = "") {
  const byShort = new Map();
  const list = [];
  for (const rec of records) {
    const item = { ...rec, connected: false, self: Boolean(myId && rec.syncthingId === myId) };
    list.push(item);
    const key = shortId(rec.syncthingId || rec.id);
    if (key) byShort.set(key, item);
  }
  const connMap = connections && typeof connections === "object" ? connections : {};
  for (const d of Array.isArray(syncthingDevices) ? syncthingDevices : []) {
    const devId = String(d?.deviceID || "").trim();
    if (!devId) continue;
    const key = shortId(devId);
    const connected = Boolean(connMap[devId]?.connected) || devId === myId;
    const existing = byShort.get(key);
    if (existing) {
      existing.connected = connected;
      existing.syncthingId = devId;
      if (devId === myId) existing.self = true;
    } else {
      const added = {
        schema: SCHEMA,
        id: `syncthing:${key}`,
        name: String(d?.name || "").trim() || key,
        kind: "device",
        app: "syncthing",
        platform: "unknown",
        lastSeen: "",
        channels: ["syncthing"],
        syncthingId: devId,
        connected,
        self: devId === myId,
      };
      list.push(added);
      byShort.set(key, added);
    }
  }
  return list.sort((a, b) => {
    if (a.self !== b.self) return a.self ? -1 : 1;
    if (a.connected !== b.connected) return a.connected ? -1 : 1;
    return String(b.lastSeen || "").localeCompare(String(a.lastSeen || ""));
  });
}

function parseConflictName(name) {
  const m = CONFLICT_RE.exec(String(name || ""));
  if (!m || !m[1]) return null;
  const [, stem, date, time, deviceHint, ext = ""] = m;
  return {
    conflictName: name,
    originalName: `${stem}${ext}`,
    timestamp: `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)} ${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4, 6)}`,
    deviceHint,
  };
}

function findConflicts(vaultRoot, { limit = 200 } = {}) {
  if (!vaultRoot) return [];
  const out = [];
  const queue = [""];
  while (queue.length && out.length < limit) {
    const relDir = queue.shift();
    const absDir = relDir ? path.join(vaultRoot, relDir) : vaultRoot;
    let entries = [];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (out.length >= limit) break;
      const name = ent.name;
      if (name.startsWith(".") || SKIP_DIRS.has(name)) continue;
      const rel = relDir ? `${relDir}/${name}` : name;
      if (ent.isDirectory()) {
        queue.push(rel);
      } else if (name.includes(".sync-conflict-")) {
        const info = parseConflictName(name);
        out.push({
          vaultRoot,
          conflictRel: rel,
          originalRel: relDir ? `${relDir}/${info?.originalName || name}` : (info?.originalName || name),
          name,
          deviceHint: info?.deviceHint || "",
          timestamp: info?.timestamp || "",
        });
      }
    }
  }
  return out;
}

module.exports = {
  SCHEMA,
  REL_DIR,
  sanitizeId,
  shortId,
  fileFor,
  writeDeviceRecord,
  readDeviceRecords,
  mergeSyncthingDevices,
  parseConflictName,
  findConflicts,
};
