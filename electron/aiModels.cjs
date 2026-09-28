const { app, ipcMain, protocol } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");

/**
 * Built-in AI model files: downloaded from Hugging Face into userData/ai-models and served to
 * the model worker over aimodel://models/<repo>/<file>.
 */

const SCHEME = "aimodel";
const ALLOWED_REPOS = new Set(["onnx-community/Qwen2.5-0.5B-Instruct", "onnx-community/Llama-3.2-1B-Instruct"]);
const SAFE_PATH = /^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*$/;
const MIME = { ".json": "application/json", ".onnx": "application/octet-stream", ".jinja": "text/plain" };

function modelsDir() {
  return path.join(app.getPath("userData"), "ai-models");
}

/** Must run before app `ready`. */
function registerAiModelScheme() {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  ]);
}

function checkRepo(repo) {
  if (!ALLOWED_REPOS.has(repo)) throw new Error("Unknown model.");
  return repo;
}

function checkFilePath(p) {
  const rel = String(p || "");
  if (!SAFE_PATH.test(rel) || rel.split("/").includes("..")) throw new Error("Invalid model file.");
  return rel;
}

function localFile(repo, rel) {
  const file = path.join(modelsDir(), ...repo.split("/"), ...rel.split("/"));
  if (!file.startsWith(modelsDir() + path.sep)) throw new Error("Invalid model file.");
  return file;
}

function fileComplete(file, size) {
  try {
    const st = fs.statSync(file);
    return st.isFile() && (!size || st.size === size);
  } catch {
    return false;
  }
}

function modelStatus({ repo, files } = {}) {
  checkRepo(repo);
  let present = 0;
  let complete = true;
  for (const f of files || []) {
    const rel = checkFilePath(f.path);
    const ok = fileComplete(localFile(repo, rel), Number(f.size) || 0);
    if (ok) present += Number(f.size) || 0;
    else if (!f.optional) complete = false;
  }
  return { complete, present };
}

async function freeBytes(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const st = await fs.promises.statfs(dir);
    return st.bavail * st.bsize;
  } catch {
    return Infinity;
  }
}

const activeDownloads = new Map();

async function downloadModel(event, { requestId, repo, files } = {}) {
  const sender = event.sender;
  const id = String(requestId || "");
  try {
    checkRepo(repo);
    const list = (files || []).map((f) => ({ path: checkFilePath(f.path), size: Number(f.size) || 0, optional: Boolean(f.optional) }));
    const total = list.reduce((n, f) => n + f.size, 0);
    const needed = list.reduce((n, f) => n + (fileComplete(localFile(repo, f.path), f.size) ? 0 : f.size), 0);
    const free = await freeBytes(modelsDir());
    if (free < needed * 1.05 + 50 * 2 ** 20) {
      return { ok: false, error: `Not enough disk space: needs ${(needed / 2 ** 30).toFixed(1)} GB, ${(free / 2 ** 30).toFixed(1)} GB free.` };
    }
    const controller = new AbortController();
    activeDownloads.set(id, controller);
    sender.once("destroyed", () => controller.abort());
    let done = 0;
    const report = (file) => {
      if (!sender.isDestroyed()) sender.send("ai-model-event", { requestId: id, loaded: done, total, file });
    };
    for (const f of list) {
      const dest = localFile(repo, f.path);
      if (fileComplete(dest, f.size) && (f.size || fs.statSync(dest).size > 0)) {
        done += f.size;
        report(f.path);
        continue;
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const res = await fetch(`https://huggingface.co/${repo}/resolve/main/${f.path}`, { signal: controller.signal });
      if (!res.ok) {
        if (f.optional && res.status === 404) continue;
        throw new Error(`Download failed (HTTP ${res.status}) for ${f.path}`);
      }
      const part = `${dest}.part`;
      let lastReport = 0;
      const counter = new Transform({
        transform(chunk, _enc, cb) {
          done += chunk.length;
          const now = Date.now();
          if (now - lastReport > 250) {
            lastReport = now;
            report(f.path);
          }
          cb(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(res.body), counter, fs.createWriteStream(part), { signal: controller.signal });
      if (f.size && fs.statSync(part).size !== f.size) {
        fs.rmSync(part, { force: true });
        throw new Error(`Download of ${f.path} was incomplete.`);
      }
      fs.renameSync(part, dest);
      report(f.path);
    }
    return { ok: true };
  } catch (err) {
    const controller = activeDownloads.get(id);
    if (controller?.signal.aborted) return { ok: false, cancelled: true };
    return { ok: false, error: err?.message || String(err) };
  } finally {
    activeDownloads.delete(id);
  }
}

async function serveModelFile(request) {
  try {
    const url = new URL(request.url);
    if (url.hostname !== "models") return new Response("Not found", { status: 404 });
    const parts = decodeURIComponent(url.pathname).replace(/^\/+/, "").split("/");
    const repo = checkRepo(parts.slice(0, 2).join("/"));
    const rel = checkFilePath(parts.slice(2).join("/"));
    const file = localFile(repo, rel);
    const st = await fs.promises.stat(file).catch(() => null);
    if (!st?.isFile()) return new Response("Not found", { status: 404, headers: { "Access-Control-Allow-Origin": "*" } });
    return new Response(Readable.toWeb(fs.createReadStream(file)), {
      status: 200,
      headers: {
        "Content-Type": MIME[path.extname(file)] || "application/octet-stream",
        "Content-Length": String(st.size),
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch {
    return new Response("Not found", { status: 404, headers: { "Access-Control-Allow-Origin": "*" } });
  }
}

/** Call after app `ready`. */
function registerAiModels() {
  protocol.handle(SCHEME, serveModelFile);
  ipcMain.handle("ai-model-status", (_event, payload) => modelStatus(payload));
  ipcMain.handle("ai-model-download", (event, payload) => downloadModel(event, payload));
  ipcMain.handle("ai-model-cancel", (_event, requestId) => {
    activeDownloads.get(String(requestId || ""))?.abort();
    return true;
  });
  ipcMain.handle("ai-model-delete", async (_event, { repo } = {}) => {
    checkRepo(repo);
    await fs.promises.rm(path.join(modelsDir(), ...repo.split("/")), { recursive: true, force: true });
    return true;
  });
}

module.exports = { registerAiModelScheme, registerAiModels, modelStatus, checkFilePath, ALLOWED_REPOS };
