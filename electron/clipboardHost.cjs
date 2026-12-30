/**
 * System clipboard poll (text + image) + shared-clipboard.md / blob helpers.
 */
const fs = require("fs");
const path = require("path");
const { clipboard, nativeImage, ipcMain, BrowserWindow } = require("electron");
const crypto = require("crypto");

const CLIP_REL = path.join(".kula", "shared-clipboard.md");
const BLOB_DIR = path.join(".kula", "clipboard-blobs");
const SEED = '{\n  "v": 1,\n  "items": []\n}\n';
const INLINE_MAX = 1_000_000;
const POLL_MS = 500;

const { isSecret } = require("./cloudVault/tokenPickup.cjs");

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function hashBuf(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex").slice(0, 24);
}

function compressImage(image) {
  if (!image || image.isEmpty()) return null;
  const size = image.getSize();
  let img = image;
  const maxEdge = 1920;
  const edge = Math.max(size.width, size.height);
  if (edge > maxEdge) {
    const scale = maxEdge / edge;
    img = image.resize({
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)),
      quality: "better",
    });
  }
  const jpeg = img.toJPEG(82);
  if (!jpeg?.length) return null;
  const outSize = img.getSize();
  return {
    buffer: jpeg,
    mime: "image/jpeg",
    w: outSize.width,
    h: outSize.height,
    hash: hashBuf(jpeg),
  };
}

function registerClipboardHost({ getMainWindow } = {}) {
  let timer = null;
  let lastText = "";
  let lastImageHash = "";
  let suppressUntil = 0;
  let watching = false;
  let vaultRootForBlobs = "";
  const localListeners = new Set();

  function notifyLocal(payload) {
    for (const fn of localListeners) {
      try {
        fn(payload);
      } catch {
        /* a listener must never break the poll */
      }
    }
  }

  function broadcast(channel, payload) {
    for (const win of BrowserWindow.getAllWindows()) {
      try {
        win.webContents.send(channel, payload);
      } catch {
        /* closed */
      }
    }
  }

  function pollOnce() {
    if (Date.now() < suppressUntil) return;
    try {
      // Prefer image when present so screenshots aren't skipped if a path/label
      // string also landed on the clipboard in the same copy.
      const image = clipboard.readImage();
      if (image && !image.isEmpty()) {
        const packed = compressImage(image);
        if (packed && packed.hash !== lastImageHash) {
          lastImageHash = packed.hash;
          lastText = clipboard.readText() || "";
          const id = `img-${packed.hash}`;
          let blobRel = "";
          const tooLarge = packed.buffer.length > INLINE_MAX;
          if (vaultRootForBlobs) {
            try {
              const dir = path.join(vaultRootForBlobs, BLOB_DIR);
              ensureDir(dir);
              const abs = path.join(dir, `${id}.jpg`);
              fs.writeFileSync(abs, packed.buffer);
              blobRel = path.join(BLOB_DIR, `${id}.jpg`).replace(/\\/g, "/");
            } catch {
              /* best-effort */
            }
          }
          notifyLocal({
            kind: "image",
            buffer: packed.buffer,
            mime: packed.mime,
            w: packed.w,
            h: packed.h,
            hash: packed.hash,
            t: Date.now(),
          });
          broadcast("clipboard-changed", {
            kind: "image",
            id,
            mime: packed.mime,
            w: packed.w,
            h: packed.h,
            hash: packed.hash,
            bytesB64: tooLarge ? "" : packed.buffer.toString("base64"),
            blobRel,
            tooLarge,
            t: Date.now(),
          });
          return;
        }
      }
      const text = clipboard.readText() || "";
      if (text && text !== lastText) {
        lastText = text;
        lastImageHash = "";
        if (isSecret(text)) return; // a key being used to set up the account: not for the history, not for other devices
        notifyLocal({ kind: "text", text, t: Date.now() });
        broadcast("clipboard-changed", {
          kind: "text",
          text,
          t: Date.now(),
        });
      }
    } catch {
      /* clipboard can throw briefly on some Windows builds */
    }
  }

  function startWatch() {
    if (watching) return { ok: true };
    watching = true;
    timer = setInterval(pollOnce, POLL_MS);
    if (timer.unref) timer.unref();
    pollOnce();
    return { ok: true };
  }

  function stopWatch() {
    watching = false;
    if (timer) clearInterval(timer);
    timer = null;
    return { ok: true };
  }

  ipcMain.handle("clipboard-watch-start", (_e, { vaultRoot } = {}) => {
    if (vaultRoot) vaultRootForBlobs = path.resolve(String(vaultRoot));
    return startWatch();
  });
  ipcMain.handle("clipboard-watch-stop", () => stopWatch());
  ipcMain.handle("clipboard-set-vault", (_e, { vaultRoot } = {}) => {
    vaultRootForBlobs = vaultRoot ? path.resolve(String(vaultRoot)) : "";
    return { ok: true };
  });
  ipcMain.handle("clipboard-suppress", (_e, ms = 1500) => {
    suppressUntil = Date.now() + Number(ms || 1500);
    return { ok: true };
  });
  ipcMain.handle("clipboard-read-text", () => clipboard.readText() || "");
  ipcMain.handle("clipboard-write-text", (_e, text) => {
    suppressUntil = Date.now() + 1200;
    clipboard.writeText(String(text || ""));
    lastText = String(text || "");
    return { ok: true };
  });
  ipcMain.handle("clipboard-write-image-b64", (_e, b64) => {
    const buf = Buffer.from(String(b64 || ""), "base64");
    const image = nativeImage.createFromBuffer(buf);
    if (image.isEmpty()) throw new Error("Couldn't read that image.");
    suppressUntil = Date.now() + 1200;
    clipboard.writeImage(image);
    const packed = compressImage(image);
    lastImageHash = packed?.hash || "";
    return { ok: true };
  });

  ipcMain.handle("ensure-clipboard-backing", async (_e, { vaultRoot } = {}) => {
    const root = path.resolve(String(vaultRoot || ""));
    if (!root || !fs.existsSync(root)) throw new Error("Vault folder missing.");
    const file = path.join(root, CLIP_REL);
    ensureDir(path.dirname(file));
    ensureDir(path.join(root, BLOB_DIR));
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, SEED, "utf8");
    }
    return { ok: true, path: file, rel: CLIP_REL.replace(/\\/g, "/") };
  });

  ipcMain.handle("clipboard-write-blob", async (_e, { vaultRoot, id, bytesB64 } = {}) => {
    const root = path.resolve(String(vaultRoot || ""));
    const safeId = String(id || "").replace(/[^a-zA-Z0-9_-]/g, "");
    if (!root || !safeId) throw new Error("Missing vault or id.");
    const dir = path.join(root, BLOB_DIR);
    ensureDir(dir);
    const rel = path.join(BLOB_DIR, `${safeId}.jpg`).replace(/\\/g, "/");
    const abs = path.join(root, BLOB_DIR, `${safeId}.jpg`);
    const buf = Buffer.from(String(bytesB64 || ""), "base64");
    if (!buf.length) throw new Error("Empty image.");
    fs.writeFileSync(abs, buf);
    return { ok: true, blobRel: rel, bytes: buf.length };
  });

  ipcMain.handle("clipboard-read-blob", async (_e, { vaultRoot, blobRel } = {}) => {
    const root = path.resolve(String(vaultRoot || ""));
    const rel = String(blobRel || "").replace(/\\/g, "/");
    if (!root || !rel.startsWith(".kula/clipboard-blobs/")) throw new Error("Bad blob path.");
    const abs = path.join(root, ...rel.split("/"));
    if (!fs.existsSync(abs)) return { ok: false, missing: true };
    const buf = fs.readFileSync(abs);
    return { ok: true, bytesB64: buf.toString("base64") };
  });

  /** Put a clip that arrived from another device on this machine's clipboard (no echo). */
  function applyRemote({ kind, text, bytes }) {
    suppressUntil = Date.now() + 1200;
    if (kind === "image") {
      const image = nativeImage.createFromBuffer(Buffer.from(bytes));
      if (image.isEmpty()) return false;
      clipboard.writeImage(image);
      lastImageHash = compressImage(image)?.hash || "";
      return true;
    }
    clipboard.writeText(String(text || ""));
    lastText = String(text || "");
    lastImageHash = "";
    return true;
  }

  return {
    startWatch,
    stopWatch,
    applyRemote,
    isWatching: () => watching,
    onLocalCopy(fn) {
      localListeners.add(fn);
      return () => localListeners.delete(fn);
    },
  };
}

module.exports = { registerClipboardHost, CLIP_REL, BLOB_DIR };
