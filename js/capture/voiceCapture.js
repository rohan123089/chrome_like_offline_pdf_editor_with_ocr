/**
 * Voice for Capture: speak, stop, and the words land in the Capture box as text. Uses the same local speech
 * engine as the Recorder (whisper, offline). Nothing leaves the computer. The audio itself is not kept.
 *   voiceSupported()            true in the desktop app
 *   startVoice() -> { stop(), cancel() }   stop() resolves with the transcript
 */
import { SAMPLE_RATE, floatToPcm16 } from "../core/pcmChunker.js";

const SLICE_SEC = 25; // whisper takes short parts; a voice note is usually well under this
const PREFER = ["base.en", "small.en", "tiny.en"];

const api = () => globalThis.electronAPI;

const LIMIT_KEY = "kula.capture.voiceLimitSec";
const DEFAULT_LIMIT_SEC = 120;

/** How long a spoken capture may run before Kula moves to the Recorder. 0 means never. */
export function getVoiceLimitSec() {
  try {
    const v = Number(globalThis.localStorage?.getItem(LIMIT_KEY));
    return Number.isFinite(v) && v >= 0 && globalThis.localStorage?.getItem(LIMIT_KEY) != null ? v : DEFAULT_LIMIT_SEC;
  } catch {
    return DEFAULT_LIMIT_SEC;
  }
}

export function setVoiceLimitSec(sec) {
  try {
    globalThis.localStorage?.setItem(LIMIT_KEY, String(Math.max(0, Math.round(Number(sec) || 0))));
  } catch { /* private mode */ }
}

let recorderHandoff = null;
/** The shell tells Capture how to start the Recorder (so a long note can continue there). */
export function setRecorderHandoff(fn) {
  recorderHandoff = typeof fn === "function" ? fn : null;
}
export const canOpenRecorder = () => Boolean(recorderHandoff);
export function openRecorderFromCapture() {
  return recorderHandoff?.();
}

export const voiceSupported = () => Boolean(api()?.whisperStatus && api()?.whisperTranscribeChunk && globalThis.navigator?.mediaDevices?.getUserMedia);

/** Pick an installed speech model, preferring a good small one. */
async function pickModel() {
  const st = await api().whisperStatus().catch(() => null);
  if (!st?.available) throw new Error("The speech engine isn't included in this build.");
  const ready = (st.models || []).filter((m) => m.downloaded);
  const model = PREFER.map((id) => ready.find((m) => m.id === id)).find(Boolean) || ready[0];
  if (!model) throw new Error("No speech model yet. Open the Recorder once and download one (it works offline after that).");
  return model.id;
}

const seconds = (n) => n / SAMPLE_RATE;

export async function startVoice() {
  if (!voiceSupported()) throw new Error("Voice works in the desktop app.");
  const model = await pickModel();
  const started = await api().whisperStart({ model, draftModel: "" });
  if (!started?.ok) throw new Error(started?.error || "The speech engine didn't start.");
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    await api().whisperStop().catch(() => {});
    throw new Error("Kula couldn't use the microphone. Check that it is allowed and plugged in.");
  }
  const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
  const src = ctx.createMediaStreamSource(stream);
  const node = ctx.createScriptProcessor(4096, 1, 1);
  const parts = [];
  let total = 0;
  node.onaudioprocess = (e) => {
    const copy = new Float32Array(e.inputBuffer.getChannelData(0));
    parts.push(copy);
    total += copy.length;
  };
  src.connect(node);
  node.connect(ctx.destination);
  let done = false;

  const release = async () => {
    if (done) return;
    done = true;
    try { node.disconnect(); src.disconnect(); } catch { /* already gone */ }
    for (const t of stream.getTracks()) t.stop();
    await ctx.close().catch(() => {});
  };

  return {
    get seconds() {
      return seconds(total);
    },
    async cancel() {
      await release();
      await api().whisperStop().catch(() => {});
    },
    async stop() {
      await release();
      try {
        const all = new Float32Array(total);
        let at = 0;
        for (const p of parts) { all.set(p, at); at += p.length; }
        if (seconds(total) < 0.6) return "";
        const words = [];
        const step = SLICE_SEC * SAMPLE_RATE;
        for (let i = 0; i < all.length; i += step) {
          const res = await api().whisperTranscribeChunk({ pcm: floatToPcm16(all.subarray(i, i + step)), prompt: "" });
          if (!res?.ok) throw new Error(res?.error || "The speech engine failed.");
          for (const seg of res.segments || []) if (seg?.text) words.push(String(seg.text).trim());
        }
        return words.join(" ").replace(/\s+/g, " ").trim();
      } finally {
        await api().whisperStop().catch(() => {});
      }
    },
  };
}
