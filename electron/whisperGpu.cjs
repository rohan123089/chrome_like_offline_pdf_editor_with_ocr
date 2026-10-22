/**
 * Optional NVIDIA speed-up for the recorder: the CUDA build of the same pinned whisper.cpp release,
 * downloaded on request into userData/whisper-cuda. whisperHost prefers it when installed and
 * enabled, and falls back to the bundled CPU build if no CUDA device shows up.
 *
 * The CUDA 12.4 zip is used because the 11.8 one ships without cuBLAS (ggml-cuda.dll imports
 * cublas64_11.dll, which isn't in it). Only the server, its ggml/whisper DLLs and the CUDA
 * runtime + cuBLAS are kept from the zip (about 1.15 GB on disk).
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { app, ipcMain } = require("electron");
const { downloadVerified, freeBytes, notEnoughSpace } = require("./whisperModels.cjs");

const execFileP = promisify(execFile);

const PACK = {
  version: "b5454",
  cuda: "12.4",
  file: "whisper-bin-win-cuda-12.4.0-x64.zip",
  size: 684913404,
  sha256: "afef0b881c500958921c3f5523b50e59ee2ec9b6f5cbd25b324c51ed308a957a",
};
PACK.url = `https://github.com/ggml-org/whisper.cpp/releases/download/${PACK.version}/${PACK.file}`;
/** Extracted files that are kept; the rest of the zip (tools, tests, nvrtc, SDL) isn't needed. */
const KEEP = /^(whisper-server\.exe|whisper\.dll|ggml[\w-]*\.dll|cudart64_\d+\.dll|cublas(?:Lt)?64_\d+\.dll)$/i;
/** The whole zip unpacked; kept files are moved out of it, not copied. */
const EXTRACTED_BYTES = 1.3 * 2 ** 30;

function gpuDir() {
  return path.join(app.getPath("userData"), "whisper-cuda");
}

function settingsFile() {
  return path.join(app.getPath("userData"), "whisper-gpu.json");
}

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), "utf8")) || {};
  } catch {
    return {};
  }
}

function isEnabled() {
  return readSettings().enabled !== false;
}

function setEnabled(enabled) {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify({ ...readSettings(), enabled: Boolean(enabled) }));
}

/** The installed CUDA build: { dir, exe, version, gpu: true }, or null. */
function installedGpu() {
  const dir = gpuDir();
  const exe = path.join(dir, "whisper-server.exe");
  let version = "";
  try {
    version = fs.readFileSync(path.join(dir, "VERSION"), "utf8").trim();
  } catch {
    return null;
  }
  return version === PACK.version && fs.existsSync(exe) ? { dir, exe, version, gpu: true } : null;
}

let videoCards = null;
/** Display adapter names from Win32_VideoController, read once per run. */
function listVideoCards() {
  if (process.platform !== "win32") return Promise.resolve([]);
  videoCards ||= execFileP("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "(Get-CimInstance Win32_VideoController).Name"], { windowsHide: true, timeout: 20000 })
    .then(({ stdout }) =>
      String(stdout)
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .catch(() => []);
  return videoCards;
}

/** Last known GPU outcome from whisperHost: { active, device, reason }. */
let runtime = { active: false, device: "", reason: "" };
function reportRuntime(next) {
  runtime = { ...runtime, ...next };
}

async function gpuStatus() {
  const cards = await listVideoCards();
  const nvidia = cards.find((c) => /nvidia/i.test(c)) || "";
  const bin = installedGpu();
  return {
    nvidia: Boolean(nvidia),
    card: nvidia,
    installed: Boolean(bin),
    enabled: isEnabled(),
    downloadSize: PACK.size,
    cuda: PACK.cuda,
    ...runtime,
  };
}

const active = new Map();

async function install(event, { requestId } = {}) {
  const sender = event.sender;
  const reqId = String(requestId || "");
  if (installedGpu()) return { ok: true };
  const controller = new AbortController();
  active.set(reqId, controller);
  sender.once("destroyed", () => controller.abort());
  const report = (phase, loaded = 0, total = 0) => {
    if (!sender.isDestroyed()) sender.send("whisper-gpu-event", { requestId: reqId, phase, loaded, total });
  };
  const root = app.getPath("userData");
  const zip = path.join(root, PACK.file);
  const tmp = path.join(root, "whisper-cuda.extract");
  const next = path.join(root, "whisper-cuda.new");
  try {
    const free = await freeBytes(root);
    const have = fs.existsSync(`${zip}.part`) ? fs.statSync(`${zip}.part`).size : fs.existsSync(zip) ? PACK.size : 0;
    const needed = PACK.size - have + EXTRACTED_BYTES + 100 * 2 ** 20;
    if (free < needed) return { ok: false, error: notEnoughSpace(needed, free) };
    if (!fs.existsSync(zip)) {
      await downloadVerified({ url: PACK.url, dest: zip, size: PACK.size, sha256: PACK.sha256, signal: controller.signal, onProgress: (n) => report("download", n, PACK.size) });
    }
    report("extract");
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });
    await execFileP("tar", ["-xf", zip, "-C", tmp], { windowsHide: true, signal: controller.signal, maxBuffer: 1 << 20 });
    const binDir = findDirWith(tmp, "whisper-server.exe");
    if (!binDir) throw new Error("whisper-server.exe isn't in the CUDA download.");
    fs.rmSync(next, { recursive: true, force: true });
    fs.mkdirSync(next, { recursive: true });
    for (const name of fs.readdirSync(binDir)) {
      if (KEEP.test(name)) fs.renameSync(path.join(binDir, name), path.join(next, name));
    }
    fs.writeFileSync(path.join(next, "VERSION"), `${PACK.version}\n`);
    fs.rmSync(gpuDir(), { recursive: true, force: true });
    fs.renameSync(next, gpuDir());
    fs.rmSync(zip, { force: true });
    setEnabled(true);
    // First CUDA use compiles kernels for this card (about a minute, cached by the driver after).
    report("warm");
    const warm = await require("./whisperHost.cjs").warmUpGpu();
    reportRuntime({ active: false, device: warm.device || "", reason: warm.ok ? "" : warm.reason || "" });
    return { ok: true, device: warm.device || "", warning: warm.ok ? "" : warm.reason || "" };
  } catch (err) {
    if (controller.signal.aborted) return { ok: false, cancelled: true };
    return { ok: false, error: err?.message || String(err) };
  } finally {
    active.delete(reqId);
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(next, { recursive: true, force: true });
  }
}

function findDirWith(dir, name) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, ent.name);
    if (ent.isFile() && ent.name.toLowerCase() === name.toLowerCase()) return dir;
    if (ent.isDirectory()) {
      const hit = findDirWith(abs, name);
      if (hit) return hit;
    }
  }
  return null;
}

async function remove() {
  require("./whisperHost.cjs").stopAll();
  await fs.promises.rm(gpuDir(), { recursive: true, force: true });
  reportRuntime({ active: false, device: "", reason: "" });
  return { ok: true };
}

function registerWhisperGpu() {
  // The adapter query takes a second or two; have it ready before the recorder first asks.
  setTimeout(() => listVideoCards(), 4000).unref?.();
  ipcMain.handle("whisper-gpu-status", () => gpuStatus());
  ipcMain.handle("whisper-gpu-install", (event, payload) => install(event, payload));
  ipcMain.handle("whisper-gpu-cancel", (_event, requestId) => {
    active.get(String(requestId || ""))?.abort();
    return true;
  });
  ipcMain.handle("whisper-gpu-remove", () => remove().catch((err) => ({ ok: false, error: err?.message || String(err) })));
  ipcMain.handle("whisper-gpu-set", (_event, { enabled } = {}) => {
    setEnabled(enabled);
    return gpuStatus();
  });
}

module.exports = { registerWhisperGpu, installedGpu, isEnabled, reportRuntime, gpuStatus, PACK, KEEP };
