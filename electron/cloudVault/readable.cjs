/** Builds the sealed record for one note or PDF's text. Same hashing rules as relay/kula-mcp/src. */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { seal } = require("./seal.cjs");

const BODY_MAX = 1_500_000;
let tokP = null;
function workerSrc() {
  const c = [path.join(__dirname, "..", "..", "relay", "kula-mcp", "src")];
  try { if (process.resourcesPath) c.push(path.join(process.resourcesPath, "kula-mcp-relay", "src")); } catch {}
  const d = c.find((p) => fs.existsSync(path.join(p, "tokenize.js")));
  if (!d) throw new Error("tokenize.js not found");
  return d;
}
/** The tokenizer is shared with the Worker (one source of truth); load it as an ES module from a .mjs copy. */
function loadTokenizer() {
  return (tokP ||= (async () => {
    const src = path.join(workerSrc(), "tokenize.js");
    const tmp = path.join(require("node:os").tmpdir(), "kula-tokenize");
    fs.mkdirSync(tmp, { recursive: true });
    const copy = path.join(tmp, `tokenize-${crypto.createHash("sha1").update(fs.readFileSync(src)).digest("hex").slice(0, 10)}.mjs`);
    if (!fs.existsSync(copy)) fs.copyFileSync(src, copy);
    return import(pathToFileURL(copy).href);
  })());
}

const hm = (key, msg, bytes) => crypto.createHmac("sha256", key).update(msg).digest().subarray(0, bytes).toString("hex");

async function buildRecord(keys, relPath, bodyIn, { kind, mtime, size }) {
  const { tokenize, dirPrefixes, normPath } = await loadTokenizer();
  const norm = normPath(relPath);
  const id = hm(keys.search, "f:" + norm.toLowerCase(), 16);
  let body = String(bodyIn);
  const truncated = body.length > BODY_MAX;
  if (truncated) body = body.slice(0, BODY_MAX);
  const bodyHash = crypto.createHash("sha256").update(body).update(norm).digest("hex");
  return {
    id, kind, mtime: Math.round(mtime), size,
    hash: hm(keys.search, "c:" + bodyHash, 16),
    truncated: truncated ? 1 : 0,
    encPath: seal(keys.content, Buffer.from(norm), `p:${id}`).toString("base64"),
    encBody: seal(keys.content, Buffer.from(body), `b:${id}`).toString("base64"),
    toks: tokenize(body).map((t) => hm(keys.search, "w:" + t, 8)).join(" "),
    ptoks: tokenize(norm.replace(/[\/._-]+/g, " ")).map((t) => hm(keys.search, "w:" + t, 8)).join(" "),
    dirs: dirPrefixes(norm).map((d) => hm(keys.search, "d:" + d, 8)),
  };
}
/** The keyed hash of a top-level folder name, as stored in each record's `dirs` (the Worker never sees the name). */
const dirHash = (keys, name) => hm(keys.search, "d:" + String(name).trim().toLowerCase(), 8);
const recordId = async (keys, relPath) => { const { normPath } = await loadTokenizer(); return hm(keys.search, "f:" + normPath(relPath).toLowerCase(), 16); };

module.exports = { buildRecord, recordId, dirHash, loadTokenizer };
