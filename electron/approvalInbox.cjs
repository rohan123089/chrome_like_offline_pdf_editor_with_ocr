/**
 * Persisted approvals inbox: one JSON file per item at <vault>/.journal/inbox/<id>.json
 * (one file per item so Syncthing never produces conflict copies). Pure Node.
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const INBOX_DIR = path.join(".journal", "inbox");
const inboxDir = (vaultRoot) => path.join(vaultRoot, INBOX_DIR);

function newItemId(now = Date.now()) {
  const stamp = new Date(now).toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
  return `appr_${stamp}_${crypto.randomBytes(4).toString("hex")}`;
}

function atomicWriteJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
}

const safeId = (id) => /^[A-Za-z0-9._-]+$/.test(String(id || ""));

/** @returns {object} the stored item (state "pending"). */
function addItem(vaultRoot, { kind = "batch", tier = 2, title = "", paths = [], batchId = "", actor = null, reason = "", payload = null, now = Date.now() } = {}) {
  if (!vaultRoot) throw new Error("vaultRoot required");
  const id = newItemId(now);
  const item = {
    v: 1,
    id,
    kind,
    tier,
    state: "pending",
    title,
    paths: Array.isArray(paths) ? paths : [],
    batch_id: batchId || "",
    actor,
    reason,
    payload,
    created_ts: new Date(now).toISOString(),
    resolved_ts: "",
    resolved_by: null,
  };
  atomicWriteJson(path.join(inboxDir(vaultRoot), `${id}.json`), item);
  return item;
}

/** Items newest first. state: "pending"|"approved"|"rejected"|"all" (default all). */
function listItems(vaultRoot, { state = "all", kind = "" } = {}) {
  const dir = inboxDir(vaultRoot);
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    try {
      const it = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
      if (state !== "all" && it.state !== state) continue;
      if (kind && it.kind !== kind) continue;
      out.push(it);
    } catch {
      /* skip unreadable / mid-sync file */
    }
  }
  return out.sort((a, b) => String(b.created_ts).localeCompare(String(a.created_ts)) || String(b.id).localeCompare(String(a.id)));
}

function getItem(vaultRoot, id) {
  if (!safeId(id)) return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(inboxDir(vaultRoot), `${id}.json`), "utf8"));
  } catch {
    return null;
  }
}

/** Keeps the file; sets state + resolved ts. Returns updated item or null if missing. */
function resolveItem(vaultRoot, id, { state, by = null, now = Date.now() } = {}) {
  if (state !== "approved" && state !== "rejected") throw new Error('state must be "approved" or "rejected"');
  const it = getItem(vaultRoot, id);
  if (!it) return null;
  it.state = state;
  it.resolved_ts = new Date(now).toISOString();
  it.resolved_by = by;
  atomicWriteJson(path.join(inboxDir(vaultRoot), `${id}.json`), it);
  return it;
}

module.exports = { addItem, listItems, getItem, resolveItem, INBOX_DIR };
