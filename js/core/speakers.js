/**
 * "Me" / "Them" labels from the recorder's two sources (pure): the microphone is me, the computer
 * audio is everyone else on the call or video. Each 100 ms block's level (RMS) per source is kept
 * while recording; a stretch is labelled by which source carried at least twice the energy.
 * Levels: `{ rate, mic: number[], sys: number[] }`, index = time × rate, values RMS × 10000.
 * A missing value (one source not recording then) leaves that stretch unlabelled.
 */
export const LEVEL_RATE = 10;
const RATIO = 2;
/** Below this mean RMS (×10000) on both sources it's silence, not a speaker. */
const SILENCE = 20;

export function blockLevel(block) {
  if (!block?.length) return 0;
  let sum = 0;
  for (let i = 0; i < block.length; i++) sum += block[i] * block[i];
  return Math.round(Math.sqrt(sum / block.length) * 10000);
}

export function newLevels() {
  return { rate: LEVEL_RATE, mic: [], sys: [] };
}

/** Records one block's levels at `sec` (the block's start, seconds from the recording start). */
export function addLevels(levels, sec, mic, sys) {
  const i = Math.round(sec * levels.rate);
  levels.mic[i] = mic;
  levels.sys[i] = sys;
}

/** "Me", "Them" or "" for the stretch t0..t1 (seconds). */
export function speakerFor(levels, t0, t1) {
  const rate = Number(levels?.rate) || LEVEL_RATE;
  const mic = levels?.mic;
  const sys = levels?.sys;
  if (!Array.isArray(mic) || !Array.isArray(sys)) return "";
  const i0 = Math.max(0, Math.floor(t0 * rate));
  const i1 = Math.max(i0 + 1, Math.ceil(t1 * rate));
  let me = 0;
  let them = 0;
  let n = 0;
  for (let i = i0; i < i1; i++) {
    const a = mic[i];
    const b = sys[i];
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    me += a * a;
    them += b * b;
    n += 1;
  }
  // Mostly unmeasured (a source wasn't recording): don't guess.
  if (n < (i1 - i0) / 2) return "";
  if (Math.sqrt(Math.max(me, them) / n) < SILENCE) return "";
  if (me >= RATIO * them) return "Me";
  if (them >= RATIO * me) return "Them";
  return "";
}
