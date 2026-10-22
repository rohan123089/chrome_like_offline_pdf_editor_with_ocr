/**
 * The recorder's second pass, renderer side (pure): turning the whole-recording segments that
 * transcribeJob.cjs returns into transcript entries, using the page timeline saved while
 * recording, so page markers and Re-tidy's study map work exactly as with the live text.
 */
import { cleanSegments } from "./transcriptDoc.js";

/** Pass-2 choices in the recorder settings; "off" keeps the live text as the transcript. */
export const PASS2_MODELS = ["large-v3-turbo-q5", "small.en", "off"];

export function pageAtTime(timeline, t) {
  let page = 0;
  for (const s of timeline || []) {
    if (Number(s.t) > t) break;
    page = Number(s.page) || 0;
  }
  return page;
}

/**
 * Segments `{ t0, t1, text }` (seconds from the start) → entries `{ t0, text, page, speaker? }`:
 * one paragraph per run on the same page (and speaker), broken at pauses over `maxGapSec` and
 * after about `maxParaSec`, like the live chunks.
 * @param {{ maxParaSec?: number, maxGapSec?: number, speakerAt?: (t0: number, t1: number) => string }} opts
 */
export function entriesFromSegments(segments, timeline, { maxParaSec = 30, maxGapSec = 3, speakerAt = null } = {}) {
  const paras = [];
  for (const seg of cleanSegments(segments)) {
    const page = pageAtTime(timeline, seg.t0);
    const speaker = speakerAt ? speakerAt(seg.t0, seg.t1) || "" : "";
    const last = paras[paras.length - 1];
    if (last && last.page === page && last.speaker === speaker && seg.t0 - last.t1 <= maxGapSec && seg.t1 - last.t0 <= maxParaSec) {
      last.text += ` ${seg.text}`;
      last.t1 = Math.max(last.t1, seg.t1);
    } else paras.push({ t0: seg.t0, t1: seg.t1, page, speaker, text: seg.text });
  }
  return paras.map(({ t0, page, speaker, text }) => (speaker ? { t0, page, speaker, text } : { t0, page, text }));
}

/** Default second pass: Large v3 Turbo where it runs fast (the GPU), Small on the processor. */
export function defaultPass2(gpuActive) {
  return gpuActive ? "large-v3-turbo-q5" : "small.en";
}
