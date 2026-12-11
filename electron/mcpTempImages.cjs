/**
 * Temporary picture folder for MCP tools: page renders and extracted figures an AI looks at or copies,
 * kept outside the vault (OS temp dir / kula-mcp / images). Nothing here is precious: files older than
 * a day are removed on app start and then hourly, and the folder is capped. Electron-free, so tests can run it.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

const DAY = 24 * 60 * 60 * 1000;

function createTempImages({ root = path.join(os.tmpdir(), "kula-mcp", "images"), maxAgeMs = DAY, maxFiles = 200, now = () => Date.now(), intervalMs = 60 * 60 * 1000 } = {}) {
  let timer = null;

  const stemOf = (s) => String(s || "image").replace(/[^\p{L}\p{N}._ -]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "image";

  /** Remove old files (and the oldest beyond maxFiles). Returns how many were removed. */
  function sweep() {
    let removed = 0;
    let names;
    try { names = fs.readdirSync(root); } catch { return 0; }
    const live = [];
    for (const n of names) {
      if (!/\.png$/i.test(n)) continue;
      const abs = path.join(root, n);
      let st; try { st = fs.statSync(abs); } catch { continue; }
      if (!st.isFile()) continue;
      if (now() - st.mtimeMs > maxAgeMs) { try { fs.unlinkSync(abs); removed++; } catch { /* in use: next time */ } } else live.push({ abs, m: st.mtimeMs });
    }
    live.sort((a, b) => a.m - b.m);
    for (const f of live.slice(0, Math.max(0, live.length - maxFiles))) { try { fs.unlinkSync(f.abs); removed++; } catch { /* ignore */ } }
    return removed;
  }

  /** Write a PNG to the temp folder; returns its path. */
  function save(buffer, stem = "image") {
    const data = Buffer.from(buffer || []);
    if (!data.length) throw new Error("The image came out empty.");
    fs.mkdirSync(root, { recursive: true });
    const name = `${stemOf(stem)} ${crypto.randomBytes(3).toString("hex")}.png`;
    const abs = path.join(root, name);
    fs.writeFileSync(abs, data);
    return { path: abs, name, id: name };
  }

  /** A temp picture by id (its file name) or full path; only files inside this folder resolve. Returns the path or null. */
  function resolve(ref) {
    const r = String(ref || "").trim();
    if (!r) return null;
    const abs = path.resolve(path.isAbsolute(r) ? r : path.join(root, r));
    const rel = path.relative(root, abs);
    if (rel.startsWith("..") || path.isAbsolute(rel) || rel.includes(path.sep) || !/\.png$/i.test(abs)) return null;
    try { return fs.statSync(abs).isFile() ? abs : null; } catch { return null; }
  }

  function start() {
    sweep();
    if (timer) return;
    timer = setInterval(sweep, intervalMs);
    timer.unref?.();
  }
  function stop() { if (timer) clearInterval(timer); timer = null; }

  return { root, save, resolve, sweep, start, stop, maxAgeMs };
}

let shared = null;
/** The app-wide temp folder: created (and old files swept, hourly timer started) the first time it is asked for. */
function getTempImages() {
  if (!shared) { shared = createTempImages(); shared.start(); }
  return shared;
}

module.exports = { createTempImages, getTempImages };
