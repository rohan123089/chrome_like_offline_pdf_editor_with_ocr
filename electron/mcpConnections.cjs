/**
 * AI Access connections: one per AI app ("Claude on laptop", "Cursor", "My script").
 * - Client ID `ope_cid_<id>` is a name tag. Secret `ope_sk_<id>_<random>` starts with the same id,
 *   so a client with only one field (a bearer header) can send just the secret.
 * - Secrets are kept encrypted (safeStorage / DPAPI when available) so Settings can show them again.
 * - Each connection carries permission switches, optional folder limits, folders to skip and an
 *   expiry; every
 *   tool call is checked against them.
 * Electron-free: the store takes its file and crypto hooks, so tests run under plain Node.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const PERMISSIONS = ["read", "write", "annotate", "images"];
const PERMISSION_LABELS = {
  read: "Read PDFs and notes",
  write: "Write and edit notes",
  annotate: "Annotate PDFs",
  images: "Add images to notes",
};
const EXPIRY_DAYS = new Set([0, 7, 30]);
const LOG_MAX = 300;
const FAILURE_MAX = 50;
const SECRET_RE = /^ope_sk_([a-z0-9]{6,16})_([A-Za-z0-9_-]{20,})$/;
const CLIENT_ID_RE = /^ope_cid_([a-z0-9]{6,16})$/;
const ID_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";

function randomId(len = 8) {
  const bytes = crypto.randomBytes(len);
  let out = "";
  for (const b of bytes) out += ID_ALPHABET[b % ID_ALPHABET.length];
  return out;
}

function makeSecret(id) {
  return `ope_sk_${id}_${crypto.randomBytes(32).toString("base64url")}`;
}

function safeEqual(a, b) {
  const x = crypto.createHash("sha256").update(String(a)).digest();
  const y = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

function cleanName(name) {
  return String(name || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 60) || "AI connection";
}

function cleanPermissions(p, fallback = true) {
  const out = {};
  for (const k of PERMISSIONS) out[k] = p && k in p ? Boolean(p[k]) : fallback;
  return out;
}

function cleanFolders(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const f of list) {
    if (typeof f !== "string" || !f.trim() || !path.isAbsolute(f.trim())) continue;
    const abs = path.resolve(f.trim());
    const key = abs.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(abs);
  }
  return out;
}

/** "ope_cid_x" / "ope_sk_x_..." / a bare id → the id, else "". */
function idFrom(value) {
  const s = String(value || "").trim();
  return CLIENT_ID_RE.exec(s)?.[1] || SECRET_RE.exec(s)?.[1] || (/^[a-z0-9]{6,16}$/.test(s) ? s : "");
}

/**
 * @param {{ file: string, encrypt?: (s: string) => Buffer, decrypt?: (b: Buffer) => string,
 *   canEncrypt?: () => boolean, now?: () => number }} opts
 */
function createConnectionStore(opts) {
  const now = opts.now || (() => Date.now());
  const canEncrypt = () => Boolean(opts.canEncrypt?.() && opts.encrypt && opts.decrypt);
  let data = null;
  const log = [];
  /** id → [{ at, reason }] recent failed sign-ins, for "Test connection". */
  const failures = new Map();
  let saveTimer = null;

  function load() {
    if (data) return data;
    try {
      const raw = JSON.parse(fs.readFileSync(opts.file, "utf8"));
      data = { connections: Array.isArray(raw?.connections) ? raw.connections : [] };
    } catch {
      data = { connections: [] };
    }
    return data;
  }

  function persist() {
    const dir = path.dirname(opts.file);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${opts.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, opts.file);
  }

  /** lastUsedAt changes on every call; write it at most every few seconds. */
  function persistSoon() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      try {
        persist();
      } catch {
        /* next change tries again */
      }
    }, 3000);
    saveTimer.unref?.();
  }

  function sealSecret(secret) {
    if (canEncrypt()) return { enc: true, value: opts.encrypt(secret).toString("base64") };
    return { enc: false, value: Buffer.from(secret, "utf8").toString("base64") };
  }

  function openSecret(conn) {
    const s = conn?.secret;
    if (!s?.value) return "";
    try {
      const buf = Buffer.from(s.value, "base64");
      return s.enc ? opts.decrypt(buf) : buf.toString("utf8");
    } catch {
      return "";
    }
  }

  function find(id) {
    const key = idFrom(id);
    return key ? load().connections.find((c) => c.id === key) || null : null;
  }

  function isExpired(conn) {
    return Boolean(conn.expiresAt && now() >= conn.expiresAt);
  }

  /** What Settings shows: everything but the secret. */
  function view(conn) {
    return {
      id: conn.id,
      clientId: `ope_cid_${conn.id}`,
      name: conn.name,
      app: conn.app || "",
      createdAt: conn.createdAt,
      expiresAt: conn.expiresAt || 0,
      expired: isExpired(conn),
      permissions: cleanPermissions(conn.permissions),
      folders: cleanFolders(conn.folders),
      excluded: cleanFolders(conn.excluded),
      lastUsedAt: conn.lastUsedAt || 0,
      clientName: conn.clientName || "",
      secretRotatedAt: conn.secretRotatedAt || conn.createdAt,
      lastFailure: (failures.get(conn.id) || []).at(-1) || null,
    };
  }

  function expiryFrom(days) {
    const d = Number(days) || 0;
    if (!EXPIRY_DAYS.has(d)) throw new Error("Expiry must be never, 7 days or 30 days.");
    return d ? now() + d * 86400000 : 0;
  }

  function list() {
    return load().connections.map(view);
  }

  function create({ name, app = "", permissions, folders, expiresInDays = 0 } = {}) {
    const store = load();
    let id = randomId();
    while (store.connections.some((c) => c.id === id)) id = randomId();
    const secret = makeSecret(id);
    const conn = {
      id,
      name: cleanName(name),
      app: String(app || "").slice(0, 40),
      createdAt: now(),
      expiresAt: expiryFrom(expiresInDays),
      permissions: cleanPermissions(permissions),
      folders: cleanFolders(folders),
      secret: sealSecret(secret),
      secretRotatedAt: now(),
      lastUsedAt: 0,
      clientName: "",
    };
    store.connections.push(conn);
    persist();
    return { ...view(conn), secret };
  }

  function update(id, patch = {}) {
    const conn = find(id);
    if (!conn) throw new Error("That connection no longer exists.");
    if ("name" in patch) conn.name = cleanName(patch.name);
    if ("permissions" in patch) conn.permissions = cleanPermissions({ ...cleanPermissions(conn.permissions), ...patch.permissions });
    if ("folders" in patch) conn.folders = cleanFolders(patch.folders);
    if ("excluded" in patch) conn.excluded = cleanFolders(patch.excluded);
    if ("expiresInDays" in patch) conn.expiresAt = expiryFrom(patch.expiresInDays);
    persist();
    return view(conn);
  }

  /** New secret; the old one stops working right away. The Client ID stays. */
  function regenerate(id) {
    const conn = find(id);
    if (!conn) throw new Error("That connection no longer exists.");
    const secret = makeSecret(conn.id);
    conn.secret = sealSecret(secret);
    conn.secretRotatedAt = now();
    persist();
    return { ...view(conn), secret };
  }

  function reveal(id) {
    const conn = find(id);
    if (!conn) throw new Error("That connection no longer exists.");
    const secret = openSecret(conn);
    if (!secret) throw new Error("This secret can't be read on this computer. Regenerate it.");
    return secret;
  }

  function revoke(id) {
    const store = load();
    const key = idFrom(id);
    const before = store.connections.length;
    store.connections = store.connections.filter((c) => c.id !== key);
    if (store.connections.length === before) return false;
    failures.delete(key);
    persist();
    return true;
  }

  function fail(id, reason) {
    if (!id) return;
    const list = failures.get(id) || [];
    list.push({ at: now(), reason });
    if (list.length > FAILURE_MAX) list.shift();
    failures.set(id, list);
  }

  /**
   * `credentials`: { bearer } or { clientId, secret }. Returns { ok: true, connection } or
   * { ok: false, reason, message } with a message a person can act on.
   */
  function authenticate({ bearer = "", clientId = "", secret = "" } = {}) {
    const given = String(secret || bearer || "").trim();
    const m = SECRET_RE.exec(given);
    if (!m) return { ok: false, reason: "missing", message: "No AI Access key was sent. Paste the secret from Settings → AI Access." };
    const id = m[1];
    if (clientId && idFrom(clientId) !== id) {
      fail(idFrom(clientId), "mismatch");
      return { ok: false, reason: "mismatch", message: "The Client ID and the secret belong to different connections." };
    }
    const conn = find(id);
    if (!conn) return { ok: false, reason: "revoked", message: "This connection was removed in Settings → AI Access. Create a new one." };
    const stored = openSecret(conn);
    if (!stored || !safeEqual(stored, given)) {
      fail(id, "bad-secret");
      return { ok: false, reason: "bad-secret", message: "The secret was regenerated. Paste the new one from Settings → AI Access." };
    }
    if (isExpired(conn)) {
      fail(id, "expired");
      return { ok: false, reason: "expired", message: "This connection has expired. Extend it in Settings → AI Access." };
    }
    return { ok: true, connection: view(conn) };
  }

  function touch(id, clientName = "") {
    const conn = find(id);
    if (!conn) return;
    conn.lastUsedAt = now();
    if (clientName) conn.clientName = String(clientName).slice(0, 80);
    persistSoon();
  }

  function record(entry) {
    log.push({ at: now(), ...entry });
    if (log.length > LOG_MAX) log.splice(0, log.length - LOG_MAX);
  }

  function activity({ id = "", limit = 100 } = {}) {
    const key = idFrom(id);
    const rows = key ? log.filter((e) => e.connectionId === key) : log;
    return rows.slice(-limit).reverse();
  }

  function flush() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (data) persist();
  }

  return { list, create, update, regenerate, reveal, revoke, authenticate, touch, record, activity, find: (id) => (find(id) ? view(find(id)) : null), flush };
}

/** Does `conn` allow `permission`? Returns a message for the AI when it doesn't. */
function permissionError(conn, permission) {
  if (!permission) return "";
  if (conn?.permissions?.[permission]) return "";
  return `This connection can't do that. Turn on "${PERMISSION_LABELS[permission]}" for "${conn?.name || "this connection"}" in the PDF Editor's Settings → AI Access.`;
}

module.exports = { createConnectionStore, permissionError, idFrom, PERMISSIONS, PERMISSION_LABELS, SECRET_RE };
