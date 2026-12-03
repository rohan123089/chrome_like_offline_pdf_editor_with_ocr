/**
 * Encrypted file storage. Each file is cut into 8 MB chunks; each chunk is sealed with a key made for that
 * file from the files key, then stored under a name made from a keyed hash of the file's contents. The list
 * of files (names, folders, sizes) is one sealed manifest. The Worker only ever sees opaque chunks.
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const { seal, open } = require("./seal.cjs");

const CHUNK = 8 * 1024 * 1024;

function sha256File(abs) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash("sha256");
    fs.createReadStream(abs).on("data", (d) => h.update(d)).on("error", reject).on("end", () => resolve(h.digest("hex")));
  });
}
const fileIdFor = (keys, sha) => crypto.createHmac("sha256", keys.files).update("id:" + sha).digest("hex").slice(0, 32);
const chunkKey = (keys, fileId) => Buffer.from(crypto.hkdfSync("sha256", keys.files, Buffer.from("kula-chunk"), fileId, 32));
const chunkCount = (size) => Math.max(1, Math.ceil(size / CHUNK));
const chunkNames = (id, size) => Array.from({ length: chunkCount(size) }, (_, i) => `${id}.${i}`);

async function uploadFile(client, keys, abs, fileId, size, onBytes = () => {}) {
  const key = chunkKey(keys, fileId);
  const fh = await fs.promises.open(abs, "r");
  try {
    const n = chunkCount(size);
    for (let i = 0; i < n; i++) {
      const want = Math.min(CHUNK, size - i * CHUNK);
      const buf = Buffer.alloc(want);
      let got = 0;
      while (got < want) { const r = await fh.read(buf, got, want - got, i * CHUNK + got); if (!r.bytesRead) break; got += r.bytesRead; }
      if (got !== want) throw new Error("File changed while uploading; it will be retried next sync.");
      await client.putBlob(`${fileId}.${i}`, seal(key, buf.subarray(0, got), `${fileId}.${i}`));
      onBytes(got);
    }
  } finally { await fh.close(); }
  return n_(size);
}
const n_ = chunkCount;

async function downloadFile(client, keys, entry, outPath) {
  const key = chunkKey(keys, entry.id);
  const out = await fs.promises.open(outPath, "w");
  const h = crypto.createHash("sha256");
  try {
    for (let i = 0; i < entry.chunks; i++) {
      const plain = open(key, await client.getBlob(`${entry.id}.${i}`), `${entry.id}.${i}`);
      h.update(plain);
      await out.write(plain);
    }
  } finally { await out.close(); }
  if (entry.sha && h.digest("hex") !== entry.sha) throw new Error("Downloaded file doesn't match what was stored.");
}

async function loadManifest(client, keys) {
  const raw = await client.getManifestFile();
  if (!raw) return { v: 1, entries: {} };
  return JSON.parse(open(keys.files, raw, "manifest").toString("utf8"));
}
async function saveManifest(client, keys, manifest) {
  manifest.updated = Date.now();
  await client.putManifestFile(seal(keys.files, Buffer.from(JSON.stringify(manifest)), "manifest"));
}

/** What is stored, grouped by top-level folder (for the Settings storage view). */
function breakdown(manifest) {
  const by = {};
  for (const [rel, e] of Object.entries(manifest.entries || {})) {
    const top = rel.includes("/") ? rel.split("/")[0] : "(top level)";
    const g = (by[top] ||= { folder: top, files: 0, bytes: 0 });
    g.files++; g.bytes += e.size || 0;
  }
  return Object.values(by).sort((a, b) => b.bytes - a.bytes);
}

module.exports = { CHUNK, sha256File, fileIdFor, uploadFile, downloadFile, loadManifest, saveManifest, chunkNames, chunkCount, breakdown };
