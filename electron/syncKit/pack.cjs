/**
 * Pack / unpack a workspace folder into encrypted blobs for the Sync Kit relay (W2).
 * Only files listed in .ope-workspace/workspace.json (plus any other non-meta files under the root).
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { META_DIR } = require("../workspaces.cjs");
const { isSafeBundlePath } = require("../importBundle.cjs");
const { encrypt, decrypt, encryptJson, decryptJson } = require("./crypto.cjs");

function assertInsideDest(destPath, rel) {
  const posix = String(rel || "").replace(/\\/g, "/");
  if (!isSafeBundlePath(posix)) throw new Error(`Unsafe path in share pack: ${String(rel).slice(0, 120)}`);
  const abs = path.resolve(destPath, ...posix.split("/"));
  const relCheck = path.relative(path.resolve(destPath), abs);
  if (!relCheck || relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
    throw new Error(`Share pack path escapes workspace: ${String(rel).slice(0, 120)}`);
  }
  return { abs, path: posix };
}

const PACK_FORMAT = "kula-share-pack";
const PACK_VERSION = 1;

function toPosix(p) {
  return p.split(path.sep).join("/");
}

async function listWorkspaceFiles(workspacePath, meta) {
  const listed = Array.isArray(meta?.files) ? meta.files : [];
  const out = [];
  const seen = new Set();
  for (const f of listed) {
    const rel = String(f.path || "").replace(/\\/g, "/");
    if (!rel || rel.startsWith(`${META_DIR}/`) || seen.has(rel.toLowerCase())) continue;
    const abs = path.join(workspacePath, ...rel.split("/"));
    const st = await fs.promises.stat(abs).catch(() => null);
    if (!st?.isFile()) continue;
    seen.add(rel.toLowerCase());
    out.push({ rel, abs, kind: f.kind || "file", fileId: f.fileId || null });
  }
  // Also pick up files present on disk but not yet in meta (except .ope-workspace)
  async function walk(dir, relBase) {
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith(".")) continue;
      const rel = relBase ? `${relBase}/${ent.name}` : ent.name;
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === META_DIR.replace(/^\./, "") && !relBase) continue;
        await walk(abs, rel);
      } else if (ent.isFile() && !seen.has(rel.toLowerCase())) {
        seen.add(rel.toLowerCase());
        out.push({ rel, abs, kind: "file", fileId: null });
      }
    }
  }
  await walk(workspacePath, "");
  return out;
}

/**
 * Build encrypted pack: { manifest (object plaintext fields + encrypted file index), blobs: Map<blobId, Buffer ciphertext file> }
 * Actually store blobs as { blobId, nonceB64, cipherB64 } for JSON transport, or raw buffers for HTTP.
 */
async function packWorkspace(workspacePath, meta, key) {
  const files = await listWorkspaceFiles(workspacePath, meta);
  const manifestFiles = [];
  const blobs = [];
  for (const f of files) {
    const data = await fs.promises.readFile(f.abs);
    const sha256 = crypto.createHash("sha256").update(data).digest("hex");
    const blobId = crypto.randomUUID();
    const box = encrypt(key, data);
    blobs.push({ blobId, ...box, size: data.length });
    manifestFiles.push({
      path: f.rel,
      kind: f.kind,
      fileId: f.fileId,
      sha256,
      size: data.length,
      blobId,
    });
  }
  const manifest = {
    format: PACK_FORMAT,
    version: PACK_VERSION,
    workspaceId: meta.id,
    name: meta.name,
    createdAt: new Date().toISOString(),
    files: manifestFiles,
  };
  const manifestBox = encryptJson(key, manifest);
  return { manifest, manifestBox, blobs };
}

async function unpackWorkspace(destPath, key, { manifestBox, getBlob }) {
  const manifest = decryptJson(key, manifestBox);
  if (manifest.format !== PACK_FORMAT) throw new Error("Not a Kula share pack.");
  if (manifest.version > PACK_VERSION) throw new Error("This share needs a newer Kula.");
  await fs.promises.mkdir(path.join(destPath, META_DIR), { recursive: true });
  const metaFiles = [];
  for (const f of manifest.files || []) {
    const { abs, path: safeRel } = assertInsideDest(destPath, f.path);
    const box = await getBlob(f.blobId);
    const data = decrypt(key, box);
    const sha = crypto.createHash("sha256").update(data).digest("hex");
    if (f.sha256 && sha !== f.sha256) throw new Error(`Checksum failed for ${safeRel}`);
    await fs.promises.mkdir(path.dirname(abs), { recursive: true });
    await fs.promises.writeFile(abs, data);
    metaFiles.push({
      fileId: f.fileId || crypto.randomUUID(),
      path: safeRel,
      kind: f.kind || "file",
      sha256: sha,
      addedAt: new Date().toISOString(),
      origin: { path: `share:${manifest.workspaceId}`, sha256: sha },
    });
  }
  const meta = {
    format: "ope-workspace",
    version: 1,
    id: crypto.randomUUID(), // local id; remote id kept in share
    name: manifest.name || "Shared workspace",
    createdAt: new Date().toISOString(),
    files: metaFiles,
    share: {
      remoteWorkspaceId: manifest.workspaceId,
      joinedAt: new Date().toISOString(),
    },
  };
  await fs.promises.writeFile(path.join(destPath, META_DIR, "workspace.json"), `${JSON.stringify(meta, null, 2)}\n`);
  return { meta, manifest, fileCount: metaFiles.length };
}

module.exports = {
  PACK_FORMAT,
  PACK_VERSION,
  listWorkspaceFiles,
  packWorkspace,
  unpackWorkspace,
};
