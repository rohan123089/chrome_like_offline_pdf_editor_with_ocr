/**
 * Own-device Live: personal Sync Kit identity under the vault (`.kula/personal.json`).
 * Separate from classmate share workspaces. fileId is stable per vault-relative path.
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { findVaultRootSync } = require("./kulaIgnore.cjs");

const PERSONAL_FORMAT = "kula-personal";
const INDEX_FILE = "vault-personal-index.json";

function toPosix(p) {
  return String(p || "").replace(/\\/g, "/");
}

function makeId() {
  return crypto.randomUUID();
}

/** Match Android `UUID.nameUUIDFromBytes(rel.utf8)` (UUID v3 / MD5) so phone + laptop share a room. */
function fileIdForRel(rel) {
  const md5 = crypto.createHash("md5").update(String(rel || ""), "utf8").digest();
  md5[6] = (md5[6] & 0x0f) | 0x30;
  md5[8] = (md5[8] & 0x3f) | 0x80;
  const hex = md5.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function personalMetaPath(vaultRoot) {
  return path.join(vaultRoot, ".kula", "personal.json");
}

function personalYdocPath(vaultRoot, fileId) {
  const id = String(fileId || "").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120);
  if (!id) throw new Error("Invalid file id.");
  return path.join(vaultRoot, ".kula", "collab-docs", `${id}.yjs`);
}

function kindOf(absPath) {
  if (/\.pdf$/i.test(absPath)) return "pdf";
  if (/\.md$/i.test(absPath)) return "note";
  return "file";
}

function findPinnedRootForPath(absPath, pinnedRoots) {
  const resolved = path.resolve(absPath);
  const roots = (pinnedRoots || []).map((r) => path.resolve(r)).filter(Boolean);
  roots.sort((a, b) => b.length - a.length);
  for (const root of roots) {
    const rel = path.relative(root, resolved);
    if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
      return { root, rel: toPosix(rel) };
    }
  }
  return null;
}

async function loadPersonalMeta(vaultRoot) {
  const p = personalMetaPath(vaultRoot);
  try {
    const raw = JSON.parse(await fs.promises.readFile(p, "utf8"));
    if (raw?.format === PERSONAL_FORMAT && raw.id) return raw;
  } catch {
    /* missing */
  }
  return null;
}

async function savePersonalMeta(vaultRoot, meta) {
  const p = personalMetaPath(vaultRoot);
  await fs.promises.mkdir(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}`;
  await fs.promises.writeFile(tmp, `${JSON.stringify(meta, null, 2)}\n`);
  await fs.promises.rename(tmp, p);
}

async function ensurePersonalMeta(vaultRoot, { userDataDir } = {}) {
  let meta = await loadPersonalMeta(vaultRoot);
  if (meta) {
    if (userDataDir) registerPersonalIndex(userDataDir, meta.id, vaultRoot);
    return meta;
  }
  meta = {
    format: PERSONAL_FORMAT,
    version: 1,
    id: makeId(),
    createdAt: new Date().toISOString(),
    share: { remoteWorkspaceId: null, verification: null, preparedAt: null },
    files: [],
  };
  await savePersonalMeta(vaultRoot, meta);
  if (userDataDir) registerPersonalIndex(userDataDir, meta.id, vaultRoot);
  return meta;
}

function registerPersonalIndex(userDataDir, collabId, vaultRoot) {
  if (!userDataDir || !collabId) return;
  const p = path.join(userDataDir, INDEX_FILE);
  let store = { byCollabId: {} };
  try {
    store = JSON.parse(fs.readFileSync(p, "utf8")) || store;
  } catch {
    /* */
  }
  store.byCollabId = store.byCollabId || {};
  store.byCollabId[collabId] = path.resolve(vaultRoot);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, `${JSON.stringify(store, null, 2)}\n`);
}

function lookupVaultRootByCollabId(userDataDir, collabId) {
  if (!userDataDir || !collabId) return null;
  try {
    const store = JSON.parse(fs.readFileSync(path.join(userDataDir, INDEX_FILE), "utf8"));
    const root = store?.byCollabId?.[collabId];
    return root && fs.existsSync(root) ? root : null;
  } catch {
    return null;
  }
}

/**
 * Resolve a vault file for own-device Live. Null if not under a pinned root.
 * @returns {Promise<null|{ vaultRoot, pinnedRoot, meta, file, rel, mode: "personal" }>}
 */
async function resolveVaultCollab(absPath, { getPinnedRoots, userDataDir, kind = "any" } = {}) {
  if (!absPath || !getPinnedRoots) return null;
  const pinned = findPinnedRootForPath(absPath, getPinnedRoots());
  if (!pinned) return null;
  const k = kindOf(absPath);
  if (kind === "note" && k !== "note") return null;
  if (kind === "pdf" && k !== "pdf") return null;
  if (kind === "any" && k !== "note" && k !== "pdf") return null;

  const vaultRoot = findVaultRootSync(pinned.root);
  const meta = await ensurePersonalMeta(vaultRoot, { userDataDir });
  const wantId = fileIdForRel(pinned.rel);
  let file = (meta.files || []).find((f) => f.path === pinned.rel);
  if (!file) {
    file = {
      fileId: wantId,
      path: pinned.rel,
      kind: k,
      sha256: "",
      addedAt: new Date().toISOString(),
    };
    meta.files = meta.files || [];
    meta.files.push(file);
    await savePersonalMeta(vaultRoot, meta);
  } else if (file.fileId !== wantId) {
    // Align with Satchel nameUUID so both devices join the same Yjs room.
    file.fileId = wantId;
    await savePersonalMeta(vaultRoot, meta);
  }
  return {
    mode: "personal",
    vaultRoot,
    pinnedRoot: pinned.root,
    meta,
    file,
    rel: pinned.rel,
  };
}

async function loadPersonalYdoc(vaultRoot, fileId) {
  try {
    return await fs.promises.readFile(personalYdocPath(vaultRoot, fileId));
  } catch {
    return null;
  }
}

async function savePersonalYdoc(vaultRoot, fileId, bytes) {
  const p = personalYdocPath(vaultRoot, fileId);
  await fs.promises.mkdir(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}`;
  await fs.promises.writeFile(tmp, Buffer.from(bytes));
  await fs.promises.rename(tmp, p);
  return p;
}

async function patchPersonalShare(vaultRoot, sharePatch) {
  const meta = await ensurePersonalMeta(vaultRoot);
  meta.share = { ...(meta.share || {}), ...sharePatch };
  await savePersonalMeta(vaultRoot, meta);
  return meta;
}

/** Multiline `kula-live-v1` pairing for Satchel / another PC. */
function livePairingPayload({ collabId, keyB64, relayUrl, relayToken, deviceLabel }) {
  if (!collabId || !keyB64) throw new Error("Personal Live is not ready yet.");
  return [
    "kula-live-v1",
    String(collabId),
    String(keyB64),
    String(relayUrl || "").replace(/\/+$/, ""),
    String(relayToken || ""),
    String(deviceLabel || "Laptop").trim() || "Laptop",
  ].join("\n");
}

module.exports = {
  PERSONAL_FORMAT,
  personalMetaPath,
  personalYdocPath,
  loadPersonalMeta,
  savePersonalMeta,
  ensurePersonalMeta,
  findPinnedRootForPath,
  resolveVaultCollab,
  loadPersonalYdoc,
  savePersonalYdoc,
  patchPersonalShare,
  registerPersonalIndex,
  lookupVaultRootByCollabId,
  livePairingPayload,
  kindOf,
  fileIdForRel,
};
