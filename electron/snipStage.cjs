/**
 * Temporary snip / screenshot staging for AI: PNG files under userData, listed and
 * returned as images over MCP. Clipboard copy stays separate (renderer → clipboard-write-image).
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const MAX_KEEP = 40;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const INDEX = "index.json";

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function createSnipStage({ userDataDir } = {}) {
  const root = ensureDir(path.join(String(userDataDir || ""), "AI Access", "snips"));

  function indexPath() {
    return path.join(root, INDEX);
  }

  function readIndex() {
    try {
      const raw = JSON.parse(fs.readFileSync(indexPath(), "utf8"));
      return Array.isArray(raw?.items) ? raw.items : [];
    } catch {
      return [];
    }
  }

  function writeIndex(items) {
    fs.writeFileSync(indexPath(), JSON.stringify({ version: 1, items }, null, 2), "utf8");
  }

  function prune(items) {
    const now = Date.now();
    const kept = [];
    for (const it of items) {
      const file = it?.path && path.isAbsolute(it.path) ? it.path : path.join(root, String(it?.name || ""));
      const age = now - (Number(it?.at) || 0);
      if (!fs.existsSync(file) || age > MAX_AGE_MS) {
        try {
          fs.unlinkSync(file);
        } catch {
          /* ignore */
        }
        continue;
      }
      kept.push({ ...it, path: file });
    }
    kept.sort((a, b) => (b.at || 0) - (a.at || 0));
    while (kept.length > MAX_KEEP) {
      const drop = kept.pop();
      try {
        fs.unlinkSync(drop.path);
      } catch {
        /* ignore */
      }
    }
    return kept;
  }

  function stage({ buffer, name = "", page = 0, pdfName = "", pdfPath = "", source = "snip" } = {}) {
    const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
    if (bytes.length < 8 || bytes[0] !== 0x89 || bytes[1] !== 0x50) throw new Error("That isn't a PNG.");
    const id = crypto.randomBytes(6).toString("hex");
    const stamp = new Date();
    const safeBase = String(name || `snip ${stamp.toISOString().replace(/[:.]/g, "-")}`)
      .replace(/[\\/:*?"<>|]+/g, " ")
      .trim()
      .slice(0, 80) || "snip";
    const fileName = `${stamp.toISOString().replace(/[:.]/g, "-").slice(0, 19)}_${id}_${safeBase}`.replace(/\.png$/i, "") + ".png";
    const file = path.join(root, fileName);
    fs.writeFileSync(file, bytes);
    const item = {
      id,
      name: fileName,
      path: file,
      at: stamp.getTime(),
      page: Number(page) || 0,
      pdfName: String(pdfName || ""),
      pdfPath: String(pdfPath || ""),
      source: String(source || "snip"),
      bytes: bytes.length,
    };
    const items = prune([item, ...readIndex()]);
    writeIndex(items);
    return { ...item, staged: true };
  }

  function list({ limit = 20 } = {}) {
    const items = prune(readIndex());
    writeIndex(items);
    const n = Math.max(1, Math.min(100, Number(limit) || 20));
    return { dir: root, count: items.length, items: items.slice(0, n) };
  }

  function get(id) {
    const want = String(id || "").trim();
    if (!want) throw new Error("Pass a snip id (from snip_list / editor_status).");
    const items = prune(readIndex());
    writeIndex(items);
    const item = items.find((it) => it.id === want || it.name === want || it.path === want);
    if (!item) throw new Error(`No staged snip “${want}”. Snip in Kula (Copy image) first, or pick an id from snip_list.`);
    const data = fs.readFileSync(item.path);
    return { ...item, data };
  }

  function latest() {
    const items = prune(readIndex());
    writeIndex(items);
    return items[0] || null;
  }

  function registerIpc(ipcMain) {
    ipcMain.handle("snip-stage", (_e, payload = {}) => {
      try {
        return { ok: true, ...stage(payload) };
      } catch (error) {
        return { ok: false, message: error?.message || String(error) };
      }
    });
    ipcMain.handle("snip-list", (_e, payload = {}) => list(payload));
    ipcMain.handle("snip-latest", () => latest());
  }

  return { root, stage, list, get, latest, registerIpc };
}

module.exports = { createSnipStage };
