/**
 * Recorder ASR router: whisper today; parakeet / cloud engines plug in later.
 * Existing whisper-* IPC stays; payload may include `engine` (default whisper).
 */
const { bundledWhisper, start, stopRecording, status, transcribeChunk, transcribeDraft } = require("./whisperHost.cjs");

const ASR_ENGINES = ["whisper", "parakeet", "deepgram", "assemblyai"];
const DEFAULT_ENGINE = "whisper";
const PENDING = new Set(["parakeet", "deepgram", "assemblyai"]);

const LABELS = {
  whisper: "Whisper",
  parakeet: "Parakeet",
  deepgram: "Deepgram",
  assemblyai: "AssemblyAI",
};

function resolveEngineId(raw) {
  const id = String(raw ?? DEFAULT_ENGINE).trim().toLowerCase();
  return ASR_ENGINES.includes(id) ? id : DEFAULT_ENGINE;
}

function notInstalled(engine) {
  const label = LABELS[engine] || engine;
  return { ok: false, error: `${label} is not installed yet.` };
}

/** @returns {{ t0: number, t1: number, text: string, noSpeech?: number }} */
function normalizeSegment(seg) {
  return {
    t0: Math.min(Number(seg?.t0 ?? seg?.start) || 0, Number.MAX_SAFE_INTEGER),
    t1: Math.min(Number(seg?.t1 ?? seg?.end) || 0, Number.MAX_SAFE_INTEGER),
    text: String(seg?.text || ""),
    ...(seg?.noSpeech != null || seg?.no_speech_prob != null
      ? { noSpeech: Number(seg.noSpeech ?? seg.no_speech_prob) || 0 }
      : {}),
  };
}

function normalizeTranscriptionResult(result) {
  if (!result || typeof result !== "object" || result.skipped) return result;
  if (!Array.isArray(result.segments)) return result;
  return { ...result, segments: result.segments.map(normalizeSegment) };
}

async function asResult(fn) {
  try {
    const data = await fn();
    if (data && typeof data === "object" && data.ok === false) return data;
    const norm = normalizeTranscriptionResult(data);
    return { ok: true, ...norm };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

function listEngines() {
  let whisperAvail = false;
  try {
    whisperAvail = Boolean(bundledWhisper());
  } catch {
    whisperAvail = false;
  }
  return ASR_ENGINES.map((id) => {
    if (id === "whisper") {
      return { id, label: LABELS.whisper, available: whisperAvail, active: true };
    }
    return { id, label: LABELS[id], available: false, active: false, error: notInstalled(id).error };
  });
}

async function engineStatus(payload = {}) {
  const engine = resolveEngineId(payload.engine);
  const base = await status();
  return { ...base, engine, engines: listEngines() };
}

async function engineStart(payload = {}) {
  const engine = resolveEngineId(payload.engine);
  if (PENDING.has(engine)) return notInstalled(engine);
  return start({ model: payload.model, draftModel: payload.draftModel });
}

function engineStop() {
  stopRecording();
  return true;
}

async function engineTranscribeChunk(payload = {}) {
  const engine = resolveEngineId(payload.engine);
  if (PENDING.has(engine)) return notInstalled(engine);
  return normalizeTranscriptionResult(await transcribeChunk({ pcm: payload.pcm, prompt: payload.prompt }));
}

async function engineTranscribeDraft(payload = {}) {
  const engine = resolveEngineId(payload.engine);
  if (PENDING.has(engine)) return notInstalled(engine);
  const data = await transcribeDraft({ pcm: payload.pcm });
  if (data?.skipped) return data;
  return normalizeTranscriptionResult(data);
}

async function enginePass2Allowed(payload = {}) {
  const engine = resolveEngineId(payload.engine);
  if (PENDING.has(engine)) return notInstalled(engine);
  return { ok: true, engine };
}

module.exports = {
  ASR_ENGINES,
  DEFAULT_ENGINE,
  PENDING,
  resolveEngineId,
  notInstalled,
  normalizeSegment,
  normalizeTranscriptionResult,
  listEngines,
  asResult,
  status: engineStatus,
  start: engineStart,
  stop: engineStop,
  transcribeChunk: engineTranscribeChunk,
  transcribeDraft: engineTranscribeDraft,
  transcribeChunkIpc: (payload) => asResult(() => engineTranscribeChunk(payload)),
  transcribeDraftIpc: (payload) => asResult(() => engineTranscribeDraft(payload)),
  pass2Allowed: enginePass2Allowed,
};