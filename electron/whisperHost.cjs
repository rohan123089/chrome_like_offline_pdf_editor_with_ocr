/**
 * The recorder's speech-to-text: the bundled whisper-server.exe (vendor/whisper, see
 * scripts/sync-whisper.cjs) run hidden on 127.0.0.1 while a recording is transcribing, so the
 * model loads once instead of once per chunk.
 *
 * Two roles: "final" transcribes the ~30 s chunks that are kept, "draft" transcribes the last few
 * seconds for live captions. Draft uses its own server when a different (smaller) model is
 * chosen; otherwise it shares the final server and is skipped while a final chunk is waiting.
 */
const fs = require("node:fs");
const os = require("node:os");
const net = require("node:net");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { app, ipcMain } = require("electron");
const { modelPath, isDownloaded, listModels, ensureVadModel, VAD_ID } = require("./whisperModels.cjs");
const { installedGpu, isEnabled: gpuEnabled, reportRuntime, gpuStatus } = require("./whisperGpu.cjs");

const SAMPLE_RATE = 16000;
const START_TIMEOUT_MS = 90_000;
const REQUEST_TIMEOUT_MS = 180_000;
const WARM_TIMEOUT_MS = 240_000;
const PROMPT_MAX_CHARS = 800;

/** The CPU build bundled with the app. */
function bundledWhisper() {
  const dir = app.isPackaged ? path.join(process.resourcesPath, "whisper") : path.join(__dirname, "..", "vendor", "whisper");
  const exe = path.join(dir, "whisper-server.exe");
  let version = "";
  try {
    version = fs.readFileSync(path.join(dir, "VERSION"), "utf8").trim();
  } catch {}
  return fs.existsSync(exe) ? { dir, exe, version, gpu: false } : null;
}

/** Why the GPU build was dropped this run (it isn't retried until reinstalled or the app restarts). */
let gpuFailure = "";

/** Builds to try, in order: the CUDA pack when installed, enabled and not failed this run, then the CPU build. */
function whisperBuilds() {
  const gpu = gpuEnabled() && !gpuFailure ? installedGpu() : null;
  return [gpu, bundledWhisper()].filter(Boolean);
}

/** role -> { proc, port, model, gpu, cuda, device, ready: Promise, stderr: string[] } */
const servers = new Map();
let finalPending = 0;

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitHealthy(entry) {
  const until = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < until) {
    if (entry.exited) throw new Error(`Speech engine stopped while loading. ${entry.stderr.slice(-3).join(" ")}`.trim());
    try {
      const res = await fetch(`http://127.0.0.1:${entry.port}/health`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return;
    } catch {}
    await sleep(300);
  }
  throw new Error("The speech engine took too long to load the model.");
}

function threadsFor(role, shared, gpu) {
  const cores = os.cpus()?.length || 4;
  if (role === "draft") return 2;
  if (gpu) return 4;
  return Math.max(2, Math.min(8, cores - (shared ? 1 : 3)));
}

/** Reads ggml's startup lines: which CUDA device was found, and whether whisper is using it. */
function watchStartup(entry, line) {
  const dev = /Device \d+: (.+?), compute capability/.exec(line);
  if (dev) entry.device = dev[1].trim();
  if (/using CUDA\d* backend/i.test(line)) entry.cuda = true;
  if (/no GPU found|failed to initialize CUDA|ggml_cuda_init: failed/i.test(line)) entry.cuda = false;
}

function spawnServer(bin, model, { role, shared, port, extraArgs = [] }) {
  const args = [
    "-m", modelPath(model),
    "--host", "127.0.0.1",
    "--port", String(port),
    "-t", String(threadsFor(role, shared, bin.gpu)),
    "-l", /\.en$/.test(model) ? "en" : "auto",
    ...extraArgs,
  ];
  const proc = spawn(bin.exe, args, { cwd: bin.dir, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  const entry = { proc, port, model, gpu: bin.gpu, cuda: null, device: "", exited: false, stderr: [] };
  proc.stderr.setEncoding("utf8");
  proc.stderr.on("data", (text) => {
    for (const line of String(text).split(/\r?\n/)) {
      if (!line.trim()) continue;
      entry.stderr.push(line.trim());
      if (bin.gpu) watchStartup(entry, line);
    }
    if (entry.stderr.length > 40) entry.stderr.splice(0, entry.stderr.length - 40);
  });
  proc.on("exit", () => {
    entry.exited = true;
    if (servers.get(role) === entry) servers.delete(role);
  });
  proc.on("error", (err) => {
    entry.exited = true;
    entry.stderr.push(err.message);
  });
  return entry;
}

function killEntry(entry) {
  if (entry && !entry.exited) {
    try {
      entry.proc.kill();
    } catch {}
  }
}

/**
 * Starts a whisper-server for `role`, on the GPU build first when there is one. A GPU server that
 * doesn't come up, or comes up without a CUDA device, is replaced by the CPU build, and the
 * reason is kept for status().
 */
async function startServer(role, model, { shared, extraArgs = [] }) {
  const existing = servers.get(role);
  const key = JSON.stringify(extraArgs);
  if (existing && existing.model === model && existing.key === key && !existing.exited) return existing.ready;
  stopServer(role);
  const builds = whisperBuilds();
  if (!builds.length) throw new Error("The speech engine isn't bundled with this build (run npm run sync:whisper).");
  if (!isDownloaded(model)) throw new Error("That speech model isn't downloaded yet.");
  let lastErr = null;
  for (const bin of builds) {
    const entry = spawnServer(bin, model, { role, shared, port: await freePort(), extraArgs });
    entry.key = key;
    entry.ready = waitHealthy(entry);
    servers.set(role, entry);
    try {
      await entry.ready;
      if (bin.gpu && entry.cuda !== true) throw Object.assign(new Error(entry.device ? `CUDA didn't start on ${entry.device}` : "no CUDA device was found"), { gpuOnly: true });
      if (bin.gpu) reportRuntime({ active: true, device: entry.device, reason: "" });
      else if (!builds[0].gpu) reportRuntime({ active: false });
      return entry.ready;
    } catch (err) {
      killEntry(entry);
      if (servers.get(role) === entry) servers.delete(role);
      lastErr = err;
      if (!bin.gpu) break;
      gpuFailure = err?.gpuOnly ? err.message : `the GPU build didn't start (${err?.message || err})`;
      reportRuntime({ active: false, reason: gpuFailure });
    }
  }
  throw lastErr || new Error("The speech engine didn't start.");
}

/**
 * Right after the GPU pack is installed: load the smallest downloaded model on it and transcribe
 * a second of silence, so the driver compiles and caches its kernels before the first recording.
 */
async function warmUpGpu() {
  gpuFailure = "";
  const bin = installedGpu();
  if (!bin) return { ok: false, reason: "The GPU pack isn't installed." };
  const model = ["tiny.en", "base.en", "small.en", "large-v3-turbo-q5"].find((m) => isDownloaded(m));
  if (!model) return { ok: true, reason: "" };
  const entry = spawnServer(bin, model, { role: "warm", shared: true, port: await freePort() });
  try {
    await waitHealthy(entry);
    if (entry.cuda !== true) return { ok: false, device: entry.device, reason: entry.device ? `CUDA didn't start on ${entry.device}` : "No CUDA device was found; recordings will use the CPU." };
    await infer(entry, Buffer.alloc(SAMPLE_RATE * 2), { timeoutMs: WARM_TIMEOUT_MS });
    return { ok: true, device: entry.device };
  } catch (err) {
    return { ok: false, device: entry.device, reason: err?.message || String(err) };
  } finally {
    killEntry(entry);
  }
}

function stopServer(role) {
  const entry = servers.get(role);
  servers.delete(role);
  killEntry(entry);
}

function stopAll() {
  for (const role of [...servers.keys()]) stopServer(role);
}

/** 16-bit mono PCM at 16 kHz -> WAV bytes. */
function wavFromPcm16(pcm) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function toBuffer(pcm) {
  if (Buffer.isBuffer(pcm)) return pcm;
  if (pcm instanceof ArrayBuffer) return Buffer.from(pcm);
  if (ArrayBuffer.isView(pcm)) return Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  throw new Error("Missing audio.");
}

async function infer(entry, pcm, { prompt = "", timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  const form = new FormData();
  form.append("file", new Blob([wavFromPcm16(toBuffer(pcm))], { type: "audio/wav" }), "chunk.wav");
  form.append("response_format", "verbose_json");
  form.append("temperature", "0.0");
  form.append("temperature_inc", "0.2");
  form.append("suppress_non_speech", "true");
  if (prompt) form.append("prompt", String(prompt).slice(-PROMPT_MAX_CHARS));
  const res = await fetch(`http://127.0.0.1:${entry.port}/inference`, { method: "POST", body: form, signal: AbortSignal.timeout(timeoutMs) });
  const body = await res.text();
  if (!res.ok) throw new Error(`Speech engine error (HTTP ${res.status}): ${body.slice(0, 200)}`);
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    throw new Error("The speech engine returned an unreadable reply.");
  }
  if (data?.error) throw new Error(String(data.error));
  const seconds = toBuffer(pcm).length / 2 / SAMPLE_RATE;
  // Whisper pads to 30 s, so the last segment can claim to end after the audio does.
  const segments = (Array.isArray(data.segments) ? data.segments : []).map((s) => ({
    t0: Math.min(Number(s.start) || 0, seconds),
    t1: Math.min(Number(s.end) || 0, seconds),
    text: String(s.text || ""),
    noSpeech: Number(s.no_speech_prob) || 0,
  }));
  return { text: String(data.text || ""), segments };
}

async function transcribeChunk({ pcm, prompt } = {}) {
  const entry = servers.get("final");
  if (!entry || entry.exited) throw new Error("The speech engine isn't running.");
  finalPending += 1;
  try {
    await entry.ready;
    return await infer(entry, pcm, { prompt });
  } finally {
    finalPending -= 1;
  }
}

async function transcribeDraft({ pcm } = {}) {
  const own = servers.get("draft");
  const entry = own && !own.exited ? own : servers.get("final");
  if (!entry || entry.exited) return { skipped: true };
  if (entry === servers.get("final") && finalPending > 0) return { skipped: true };
  await entry.ready;
  return infer(entry, pcm);
}

async function status() {
  const bin = bundledWhisper();
  const gpu = await gpuStatus();
  return {
    available: Boolean(bin),
    version: bin?.version || "",
    models: listModels(),
    running: Object.fromEntries([...servers].map(([role, e]) => [role, { model: e.model, gpu: Boolean(e.gpu && e.cuda) }])),
    gpu: { ...gpu, reason: gpuFailure || gpu.reason || "" },
  };
}

function gpuResult() {
  const final = servers.get("final");
  const active = Boolean(final?.gpu && final.cuda);
  return { active, device: active ? final.device : "", reason: active ? "" : gpuFailure };
}

/**
 * Silero speech detection: whisper only decodes the speech, which skips silence faster and stops
 * it inventing text in pauses. Timestamps stay in the chunk's own time.
 */
function vadArgs() {
  if (!isDownloaded(VAD_ID)) {
    ensureVadModel();
    return [];
  }
  return ["--vad", "-vm", modelPath(VAD_ID), "-vsd", "300", "-vp", "200"];
}

async function start({ model, draftModel } = {}) {
  try {
    const separateDraft = Boolean(draftModel && draftModel !== model && isDownloaded(draftModel));
    await startServer("final", String(model || ""), { shared: !separateDraft, extraArgs: vadArgs() });
    if (separateDraft) await startServer("draft", draftModel, { shared: false });
    else stopServer("draft");
    return { ok: true, separateDraft, gpu: gpuResult() };
  } catch (err) {
    stopAll();
    return { ok: false, error: err?.message || String(err) };
  }
}

/** IPC strips error details, so failures come back as data. */
async function asResult(fn) {
  try {
    return await fn();
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

function registerWhisperHost() {
  ipcMain.handle("whisper-status", () => status());
  ipcMain.handle("whisper-start", (_event, payload) => start(payload));
  ipcMain.handle("whisper-transcribe-chunk", (_event, payload) => asResult(async () => ({ ok: true, ...(await transcribeChunk(payload)) })));
  ipcMain.handle("whisper-draft", (_event, payload) => asResult(async () => ({ ok: true, ...(await transcribeDraft(payload)) })));
  ipcMain.handle("whisper-stop", () => {
    stopAll();
    return true;
  });
  app.on("will-quit", stopAll);
}

module.exports = { registerWhisperHost, bundledWhisper, wavFromPcm16, stopAll, warmUpGpu, startServer, stopServer, infer, servers, vadArgs };
