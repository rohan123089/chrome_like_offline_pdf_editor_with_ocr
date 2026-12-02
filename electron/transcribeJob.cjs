/**
 * The recorder's second pass: after Stop, the whole recording's 16 kHz PCM (see transcriptFiles)
 * is transcribed again by a bigger model with beam search, in 5-minute slices cut at the quietest
 * moment near each boundary. Each slice is prompted with the lecture's terms plus the end of the
 * previous slice. Runs in main, so closing the recorder card doesn't stop it.
 *
 * The live servers are stopped first and pass 2 is stopped before the AI tidy, so only one big
 * model is in memory at a time.
 */
const fs = require("node:fs");
const { ipcMain } = require("electron");
const { isDownloaded } = require("./whisperModels.cjs");
const { startServer, stopServer, stopAll, infer, servers, vadArgs } = require("./whisperHost.cjs");
const { pass2Allowed } = require("./asrEngine.cjs");
const { pcmFileFor } = require("./transcriptFiles.cjs");

const SAMPLE_RATE = 16000;
const BYTES_PER_SEC = SAMPLE_RATE * 2;
const SLICE_SEC = 300;
/** Look this far back from a slice boundary for the quietest 30 ms to cut at. */
const CUT_SEARCH_SEC = 10;
const FRAME = 480;
const TAIL_CHARS = 300;
const PROMPT_TERMS_CHARS = 500;

/** Where to end a slice that would end at `idealEnd` (samples): the quietest frame in the last few seconds. */
function quietCut(pcm, startSample, idealEnd) {
  const from = Math.max(startSample + SAMPLE_RATE, idealEnd - CUT_SEARCH_SEC * SAMPLE_RATE);
  let best = idealEnd;
  let bestLevel = Infinity;
  for (let f = from; f + FRAME <= idealEnd; f += FRAME) {
    let sum = 0;
    for (let i = f; i < f + FRAME; i++) {
      const v = pcm.readInt16LE(i * 2);
      sum += v * v;
    }
    if (sum < bestLevel) {
      bestLevel = sum;
      best = f + FRAME / 2;
    }
  }
  return best;
}

/** Slice boundaries in samples: [[start, end], …], each about `sliceSec` long, cut in quiet. */
function sliceBounds(pcm, sliceSec = SLICE_SEC) {
  const total = Math.floor(pcm.length / 2);
  const size = sliceSec * SAMPLE_RATE;
  const out = [];
  let start = 0;
  while (start < total) {
    let end = Math.min(total, start + size);
    // Don't leave a sliver: a last bit under a minute joins this slice.
    if (total - end < 60 * SAMPLE_RATE) end = total;
    else end = quietCut(pcm, start, end);
    out.push([start, end]);
    start = end;
  }
  return out;
}

function promptFor({ title = "", terms = [], tail = "" }) {
  const parts = [];
  if (title) parts.push(`${title}.`);
  let list = "";
  for (const t of terms) {
    if (list.length + t.length + 2 > PROMPT_TERMS_CHARS) break;
    list += `${list ? ", " : ""}${t}`;
  }
  if (list) parts.push(`Terms: ${list}.`);
  if (tail) parts.push(tail.slice(-TAIL_CHARS));
  return parts.join(" ");
}

const jobs = new Map();

/**
 * @returns {Promise<{ ok: true, segments: { t0, t1, text, noSpeech }[], model: string, gpu: boolean } | { ok: false, error?: string, cancelled?: boolean }>}
 */
async function runJob(event, { requestId, recId, model = "small.en", title = "", terms = [] } = {}) {
  const sender = event?.sender;
  const reqId = String(requestId || "");
  const controller = new AbortController();
  jobs.set(reqId, controller);
  const report = (done, total) => {
    if (sender && !sender.isDestroyed()) sender.send("transcribe-job-event", { requestId: reqId, done, total });
  };
  try {
    const allowed = await pass2Allowed(payload);
    if (!allowed.ok) return allowed;
    if (!isDownloaded(model)) return { ok: false, error: "The second-pass model isn't downloaded." };
    const pcm = await fs.promises.readFile(pcmFileFor(recId));
    if (pcm.length < BYTES_PER_SEC) return { ok: true, segments: [], model, gpu: false };
    stopAll();
    await startServer("pass2", model, { shared: true, extraArgs: [...vadArgs(), "-bs", "5", "--carry-initial-prompt"] });
    const entry = servers.get("pass2");
    const bounds = sliceBounds(pcm);
    const totalSec = pcm.length / BYTES_PER_SEC;
    const segments = [];
    let tail = "";
    report(0, totalSec);
    for (const [start, end] of bounds) {
      if (controller.signal.aborted) return { ok: false, cancelled: true };
      const slice = pcm.subarray(start * 2, end * 2);
      const offset = start / SAMPLE_RATE;
      const sliceSec = (end - start) / SAMPLE_RATE;
      // CPU Large v3 Turbo runs about real time, so allow a few times the slice length.
      const res = await infer(entry, slice, { prompt: promptFor({ title, terms, tail }), timeoutMs: Math.max(180_000, sliceSec * 4000) });
      for (const s of res.segments) segments.push({ ...s, t0: s.t0 + offset, t1: s.t1 + offset });
      tail = `${tail} ${res.segments.map((s) => s.text).join(" ")}`.trim().slice(-TAIL_CHARS * 2);
      report(end / SAMPLE_RATE, totalSec);
    }
    return { ok: true, segments, model, gpu: Boolean(entry?.gpu && entry.cuda) };
  } catch (err) {
    if (controller.signal.aborted) return { ok: false, cancelled: true };
    return { ok: false, error: err?.message || String(err) };
  } finally {
    jobs.delete(reqId);
    stopServer("pass2");
  }
}

function registerTranscribeJob() {
  ipcMain.handle("transcribe-job", (event, payload) => runJob(event, payload));
  ipcMain.handle("transcribe-job-cancel", (_event, requestId) => {
    const c = jobs.get(String(requestId || ""));
    if (c) {
      c.abort();
      stopServer("pass2");
    }
    return true;
  });
}

module.exports = { registerTranscribeJob, sliceBounds, quietCut, promptFor, runJob };
