const { app, ipcMain } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");

/**
 * Speech-to-text models for the recorder: ggml Whisper files from Hugging Face, kept in
 * userData/whisper-models. Only the files below can be downloaded, and each is checked against
 * its published size and SHA-256 before it's used.
 */

const REPO = "ggerganov/whisper.cpp";
const MODELS = {
  "tiny.en": { file: "ggml-tiny.en.bin", size: 77704715, sha256: "921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f", label: "Tiny (English)", note: "Fastest; for live captions" },
  "base.en": { file: "ggml-base.en.bin", size: 147964211, sha256: "a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002", label: "Base (English)", note: "Default; keeps up on any CPU" },
  "small.en": { file: "ggml-small.en.bin", size: 487614201, sha256: "c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d", label: "Small (English)", note: "Better with medical terms" },
  "large-v3-turbo-q5": { file: "ggml-large-v3-turbo-q5_0.bin", size: 574041195, sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2", label: "Large v3 Turbo", note: "Best quality, slowest; any language" },
  /** Silero speech detector for whisper's --vad; fetched with any speech model, never listed. */
  "silero-vad": { file: "ggml-silero-v5.1.2.bin", size: 885098, sha256: "29940d98d42b91fbd05ce489f3ecf7c72f0a42f027e4875919a28fb4c04ea2cf", label: "Speech detector", note: "", repo: "ggml-org/whisper-vad", internal: true },
};
const VAD_ID = "silero-vad";
const RETRIES = 6;

function modelsDir() {
  return path.join(app.getPath("userData"), "whisper-models");
}

function modelInfo(id) {
  const m = MODELS[String(id || "")];
  if (!m) throw new Error("Unknown speech model.");
  return m;
}

function modelPath(id) {
  return path.join(modelsDir(), modelInfo(id).file);
}

function isDownloaded(id) {
  try {
    return fs.statSync(modelPath(id)).size === modelInfo(id).size;
  } catch {
    return false;
  }
}

function listModels() {
  return Object.entries(MODELS)
    .filter(([, m]) => !m.internal)
    .map(([id, m]) => ({ id, label: m.label, note: m.note, size: m.size, downloaded: isDownloaded(id) }));
}

function modelUrl(m) {
  return `https://huggingface.co/${m.repo || REPO}/resolve/main/${m.file}`;
}

let vadFetch = null;
/** Gets the speech detector in the background (under 1 MB); failures just mean no VAD this time. */
function ensureVadModel() {
  if (isDownloaded(VAD_ID)) return Promise.resolve(true);
  const m = MODELS[VAD_ID];
  vadFetch ||= (async () => {
    fs.mkdirSync(modelsDir(), { recursive: true });
    await downloadVerified({ url: modelUrl(m), dest: modelPath(VAD_ID), size: m.size, sha256: m.sha256, signal: AbortSignal.timeout(120_000) });
    return true;
  })()
    .catch(() => false)
    .finally(() => {
      vadFetch = null;
    });
  return vadFetch;
}

async function sha256File(file) {
  const hash = crypto.createHash("sha256");
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest("hex");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const activeDownloads = new Map();

async function freeBytes(dir) {
  return fs.promises.statfs(dir).then((s) => s.bavail * s.bsize).catch(() => Infinity);
}

function notEnoughSpace(needed, free) {
  return `Not enough disk space: needs ${(needed / 2 ** 30).toFixed(2)} GB, ${(free / 2 ** 30).toFixed(2)} GB free.`;
}

/**
 * Downloads `url` to `dest` (exact `size`, checked against `sha256`). Resumes the .part file
 * across connection resets, which Hugging Face and GitHub downloads hit often.
 */
async function downloadVerified({ url, dest, size, sha256, signal, onProgress = () => {} }) {
  const part = `${dest}.part`;
  let attempt = 0;
  for (;;) {
    let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
    if (have > size) {
      fs.rmSync(part, { force: true });
      have = 0;
    }
    if (have === size) break;
    try {
      const res = await fetch(url, { signal, headers: have ? { Range: `bytes=${have}-` } : {} });
      if (!res.ok) throw Object.assign(new Error(`Download failed (HTTP ${res.status}).`), { fatal: res.status === 404 });
      if (have && res.status !== 206) have = 0;
      let loaded = have;
      let lastReport = 0;
      const counter = new Transform({
        transform(chunk, _enc, cb) {
          loaded += chunk.length;
          const now = Date.now();
          if (now - lastReport > 250) {
            lastReport = now;
            onProgress(loaded);
          }
          cb(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(res.body), counter, fs.createWriteStream(part, { flags: have ? "a" : "w" }), { signal });
      onProgress(loaded);
    } catch (err) {
      if (signal?.aborted || err?.fatal || ++attempt > RETRIES) throw err;
      await sleep(1000 * attempt);
    }
  }
  onProgress(size);
  if ((await sha256File(part)) !== sha256) {
    fs.rmSync(part, { force: true });
    throw new Error("The download didn't match its checksum. Try again.");
  }
  fs.renameSync(part, dest);
}

async function downloadModel(event, { requestId, id } = {}) {
  const sender = event.sender;
  const reqId = String(requestId || "");
  const m = modelInfo(id);
  const dest = modelPath(id);
  if (isDownloaded(id)) return { ok: true };
  const controller = new AbortController();
  activeDownloads.set(reqId, controller);
  sender.once("destroyed", () => controller.abort());
  const report = (loaded) => {
    if (!sender.isDestroyed()) sender.send("whisper-model-event", { requestId: reqId, loaded, total: m.size });
  };
  try {
    fs.mkdirSync(modelsDir(), { recursive: true });
    const free = await freeBytes(modelsDir());
    if (free < m.size * 1.05 + 50 * 2 ** 20) return { ok: false, error: notEnoughSpace(m.size, free) };
    await downloadVerified({ url: modelUrl(m), dest, size: m.size, sha256: m.sha256, signal: controller.signal, onProgress: report });
    await ensureVadModel();
    return { ok: true };
  } catch (err) {
    if (controller.signal.aborted) return { ok: false, cancelled: true };
    return { ok: false, error: err?.message || String(err) };
  } finally {
    activeDownloads.delete(reqId);
  }
}

function registerWhisperModels() {
  ipcMain.handle("whisper-models", () => listModels());
  ipcMain.handle("whisper-model-download", (event, payload) => downloadModel(event, payload));
  ipcMain.handle("whisper-model-cancel", (_event, requestId) => {
    activeDownloads.get(String(requestId || ""))?.abort();
    return true;
  });
  ipcMain.handle("whisper-model-delete", async (_event, { id } = {}) => {
    await fs.promises.rm(modelPath(id), { force: true });
    return true;
  });
}

module.exports = { registerWhisperModels, modelPath, isDownloaded, listModels, downloadVerified, freeBytes, notEnoughSpace, ensureVadModel, MODELS, VAD_ID };
