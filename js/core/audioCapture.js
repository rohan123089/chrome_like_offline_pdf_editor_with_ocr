/**
 * Recorder audio: the microphone and/or the computer's own audio (Windows loopback, granted by
 * the main process's display-media handler) mixed in one AudioContext.
 * - 16 kHz mono PCM blocks go to `onPcm` (for Whisper) via js/workers/pcmWorklet.js, with each
 *   source's level for that block (null when the source isn't recording).
 * - The same mix goes to a MediaRecorder (Opus), whose blobs go to `onAudioData` (the kept file).
 * - Each source has its own gain and a level meter.
 */

import { blockLevel } from "./speakers.js";

const WORKLET_URL = new URL("../workers/pcmWorklet.js", import.meta.url).href;
const AUDIO_SLICE_MS = 5000;

export async function listMics() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === "audioinput").map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
}

async function openMic(deviceId) {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      channelCount: 1,
      // Cancels the meeting audio the mic hears from the speakers, so it isn't transcribed twice.
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
}

async function openSystemAudio() {
  const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
  for (const t of stream.getVideoTracks()) {
    t.stop();
    stream.removeTrack(t);
  }
  if (!stream.getAudioTracks().length) throw new Error("Windows didn't share the computer's audio.");
  return stream;
}

function pickMime() {
  for (const m of ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm"]) {
    if (globalThis.MediaRecorder?.isTypeSupported?.(m)) return m;
  }
  return "";
}

/**
 * @param {{ mic?: boolean, micId?: string, system?: boolean, record?: boolean,
 *   onPcm: (block: Float32Array, levels: { mic: number|null, sys: number|null }) => void,
 *   onAudioData?: (bytes: Uint8Array) => void,
 *   onTrackEnded?: (source: "mic"|"system") => void }} opts
 */
export async function startCapture(opts) {
  const streams = {};
  const warnings = [];
  if (opts.mic) {
    try {
      streams.mic = await openMic(opts.micId);
    } catch (err) {
      if (opts.micId) streams.mic = await openMic("").catch(() => null);
      if (!streams.mic) warnings.push(`Microphone unavailable (${err?.message || err}).`);
    }
  }
  if (opts.system) {
    try {
      streams.system = await openSystemAudio();
    } catch (err) {
      warnings.push(`Computer audio unavailable (${err?.message || err}).`);
    }
  }
  if (!streams.mic && !streams.system) throw new Error(warnings.join(" ") || "No audio source selected.");

  const ctx = new AudioContext();
  await ctx.audioWorklet.addModule(WORKLET_URL);
  const mix = ctx.createGain();
  const nodes = {};
  for (const [source, stream] of Object.entries(streams)) {
    const src = ctx.createMediaStreamSource(stream);
    const gain = ctx.createGain();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    src.connect(gain);
    gain.connect(analyser);
    gain.connect(mix);
    nodes[source] = { gain, analyser, data: new Float32Array(analyser.fftSize) };
    for (const track of stream.getAudioTracks()) track.addEventListener("ended", () => opts.onTrackEnded?.(source));
  }

  const worklet = new AudioWorkletNode(ctx, "pcm-capture", { numberOfInputs: 2, numberOfOutputs: 1, channelCount: 1, channelCountMode: "explicit" });
  worklet.port.onmessage = (e) => {
    const { mic, sys } = e.data;
    const block = new Float32Array(mic.length);
    for (let i = 0; i < block.length; i++) block[i] = mic[i] + sys[i];
    opts.onPcm(block, { mic: nodes.mic ? blockLevel(mic) : null, sys: nodes.system ? blockLevel(sys) : null });
  };
  for (const [source, n] of Object.entries(nodes)) n.gain.connect(worklet, 0, source === "mic" ? 0 : 1);
  // Chromium only pulls nodes that reach the destination; a muted gain keeps the worklet running.
  const sink = ctx.createGain();
  sink.gain.value = 0;
  worklet.connect(sink);
  sink.connect(ctx.destination);

  let recorder = null;
  let mime = "";
  let delivered = Promise.resolve();
  if (opts.record && opts.onAudioData) {
    const dest = ctx.createMediaStreamDestination();
    mix.connect(dest);
    mime = pickMime();
    recorder = new MediaRecorder(dest.stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32000 });
    recorder.ondataavailable = (e) => {
      if (!e.data?.size) return;
      const blob = e.data;
      delivered = delivered.then(async () => opts.onAudioData(new Uint8Array(await blob.arrayBuffer()))).catch(() => {});
    };
    recorder.start(AUDIO_SLICE_MS);
  }

  function level(source) {
    const n = nodes[source];
    if (!n) return null;
    n.analyser.getFloatTimeDomainData(n.data);
    let peak = 0;
    for (const v of n.data) peak = Math.max(peak, Math.abs(v));
    return peak;
  }

  return {
    sources: Object.keys(streams),
    warnings,
    audioExt: mime.includes("ogg") ? "ogg" : "webm",
    level,
    setGain(source, value) {
      if (nodes[source]) nodes[source].gain.gain.value = Math.max(0, Math.min(4, Number(value) || 0));
    },
    async pause() {
      if (recorder?.state === "recording") recorder.pause();
      await ctx.suspend();
    },
    async resume() {
      await ctx.resume();
      if (recorder?.state === "paused") recorder.resume();
    },
    /** Resolves after the recorder's last blob has been handed to onAudioData. */
    async stop() {
      if (recorder && recorder.state !== "inactive") {
        await new Promise((resolve) => {
          recorder.addEventListener("stop", resolve, { once: true });
          recorder.stop();
        });
      }
      await delivered;
      worklet.port.onmessage = null;
      for (const stream of Object.values(streams)) for (const t of stream.getTracks()) t.stop();
      await ctx.close().catch(() => {});
    },
  };
}
