/**
 * W4: offline share pack — encrypted workspace blob + invite stub written to a single file.
 * Use when the LAN/cloud relay is unreachable (USB / email / AirDrop).
 *
 * File format (JSON):
 * {
 *   format: "kula-share-local",
 *   version: 1,
 *   invite: "kula://join/…#key",   // key still only in fragment
 *   name, workspaceId, verification,
 *   createdAt,
 *   manifestBox: { nonceB64, cipherB64 },
 *   blobs: [{ blobId, nonceB64, cipherB64 }]
 * }
 */

const fs = require("node:fs");
const path = require("node:path");
const { packWorkspace, unpackWorkspace, PACK_FORMAT } = require("./pack.cjs");
const { encodeInvite, decodeInvite } = require("./invite.cjs");
const { verificationCode, keyToB64url } = require("./crypto.cjs");

const LOCAL_FORMAT = "kula-share-local";
const LOCAL_VERSION = 1;
const EXT = ".kula-share";

async function buildLocalPack({ workspacePath, meta, key, relayUrl = "local://offline", token = "" }) {
  const packed = await packWorkspace(workspacePath, meta, key);
  const invite = encodeInvite({
    workspaceId: meta.id,
    relayUrl,
    name: meta.name || "Shared workspace",
    key,
    token: token || undefined,
  });
  return {
    format: LOCAL_FORMAT,
    version: LOCAL_VERSION,
    invite,
    name: meta.name || "Shared workspace",
    workspaceId: meta.id,
    verification: verificationCode(key),
    createdAt: new Date().toISOString(),
    fileCount: packed.blobs.length,
    manifestBox: packed.manifestBox,
    blobs: packed.blobs.map((b) => ({
      blobId: b.blobId,
      nonceB64: b.nonceB64,
      cipherB64: b.cipherB64,
    })),
  };
}

async function writeLocalPackFile(destPath, packObj) {
  const abs = path.resolve(destPath);
  await fs.promises.mkdir(path.dirname(abs), { recursive: true });
  await fs.promises.writeFile(abs, `${JSON.stringify(packObj)}\n`, "utf8");
  return abs;
}

async function readLocalPackFile(filePath) {
  const raw = JSON.parse(await fs.promises.readFile(filePath, "utf8"));
  if (raw.format !== LOCAL_FORMAT) throw new Error("Not a Kula share pack file.");
  if (raw.version > LOCAL_VERSION) throw new Error("This share pack needs a newer Kula.");
  if (!raw.manifestBox || !Array.isArray(raw.blobs)) throw new Error("Share pack is incomplete.");
  return raw;
}

/**
 * Unpack a local pack into destPath. Returns same shape as joinInvite (minus registry).
 */
async function unpackLocalPack(destPath, packObj, { allowLoopback = true } = {}) {
  const decoded = decodeInvite(packObj.invite, { allowLoopback });
  const blobMap = new Map(packObj.blobs.map((b) => [b.blobId, b]));
  const { meta, fileCount } = await unpackWorkspace(destPath, decoded.key, {
    manifestBox: packObj.manifestBox,
    getBlob: async (blobId) => {
      const box = blobMap.get(blobId);
      if (!box) throw new Error(`Missing blob ${blobId}`);
      return box;
    },
  });
  return {
    meta,
    fileCount,
    verification: decoded.verification,
    remoteWorkspaceId: decoded.workspaceId,
    name: meta.name,
    key: decoded.key,
    keyB64: keyToB64url(decoded.key),
    invite: packObj.invite,
  };
}

module.exports = {
  LOCAL_FORMAT,
  LOCAL_VERSION,
  EXT,
  PACK_FORMAT,
  buildLocalPack,
  writeLocalPackFile,
  readLocalPackFile,
  unpackLocalPack,
};
