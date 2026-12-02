/**
 * Pure helpers for finishing recorder sessions left behind by a crash or closing mid-recording.
 */
import { entriesFromAi, formatClock, splitTranscriptDoc, transcriptForAi } from "./transcriptDoc.js";

/** One line for the recovery list / toolbar title. */
export function recoverySummary(item) {
  const title = String(item?.title || item?.transcriptName || "Recording").replace(/\.md$/i, "");
  const sec = Number(item?.durationSec) || 0;
  const dur = sec >= 60 ? formatClock(sec) : sec ? `${Math.round(sec)} s` : "";
  return dur ? `${title} · ${dur}` : title;
}

/**
 * Session-shaped object for refine/tidy after recordingRecover (no capture or live chunker).
 * @param {{ ok?: boolean, transcriptId: string, path: string, name: string, text?: string, sidecar?: object }} rec
 * @param {{ id?: string, durationSec?: number }} [pending]
 */
export function buildRecoverySession(rec, pending = {}, { pass2 = "off", style = "lecture", customPrompt = "" } = {}) {
  const side = rec?.sidecar || {};
  const parts = splitTranscriptDoc(String(rec?.text || ""));
  const parsed = parts ? entriesFromAi(transcriptForAi(parts.transcript)) : { entries: [], timeline: [] };
  const pages = Array.isArray(side.timeline) && side.timeline.length ? side.timeline : parsed.timeline;
  const meta = { ...(side.meta && typeof side.meta === "object" ? side.meta : {}) };
  if (!meta.title) meta.title = String(rec?.name || "Recording").replace(/\.md$/i, "");
  const fromSide = Number(side.audioSec);
  const fromPending = Number(pending.durationSec);
  const fromEntries = parsed.entries.length ? parsed.entries[parsed.entries.length - 1].t0 : 0;
  const audioSec = Number.isFinite(fromPending) && fromPending > 0 ? fromPending : Number.isFinite(fromSide) && fromSide > 0 ? fromSide : fromEntries;
  const pdfPath = String(side.pdfPath || "");
  const pdfName = pdfPath ? pdfPath.split(/[\\/]/).pop() || "" : meta.pdfName || "";
  if (pdfName && !meta.pdfName) meta.pdfName = pdfName;
  const pcmId = String(side.id || pending.id || "");
  return {
    anchor: { note: null, pdf: pdfPath ? { path: pdfPath, name: pdfName } : null, folder: null },
    snapshots: [],
    doc: pdfPath ? { path: pdfPath, name: pdfName } : null,
    meta,
    promptTitle: String(meta.title || "").replace(/: recording.*$/i, "").trim() || meta.title || "",
    live: false,
    keepAudio: "discard",
    style: meta.tidyStyle || style,
    customPrompt,
    transcript: { id: rec.transcriptId, path: rec.path, name: rec.name },
    entries: parsed.entries,
    pages,
    terms: Array.isArray(side.terms) ? side.terms : [],
    vocab: { terms: [], myWords: [] },
    slidePages: [],
    pdfText: "",
    levels: side.levels || null,
    audioSec,
    audioName: String(side.audioKept || ""),
    pcmId,
    pcmFailed: false,
    pass2,
    errors: [],
    linkedToPdf: Boolean(pdfPath),
    recover: true,
  };
}