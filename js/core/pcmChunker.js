/**
 * Cuts a 16 kHz mono stream into transcription chunks at natural pauses: after `minSec`, at the
 * first quiet stretch of `silenceSec`; never longer than `maxSec` (then at the quietest recent
 * frame). Cutting in a pause keeps words whole across chunks.
 *
 * Quiet is relative to an adaptive noise floor, so a noisy lecture hall and a silent room both work.
 *
 * Each chunk after the first starts `overlapSec` early (the end of the previous one), so a word
 * clipped at a forced cut is heard whole once; `dropOverlap` in transcriptDoc.js removes the repeat.
 */

export const SAMPLE_RATE = 16000;
const FRAME = 480; // 30 ms

function rms(buf, start, end) {
  let sum = 0;
  for (let i = start; i < end; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / Math.max(1, end - start));
}

export class PcmChunker {
  constructor({ minSec = 20, maxSec = 40, silenceSec = 0.6, overlapSec = 0.5, sampleRate = SAMPLE_RATE, minLevel = 0.004 } = {}) {
    this.rate = sampleRate;
    this.overlapSamples = Math.round(overlapSec * sampleRate);
    /** The end of the last chunk, prepended to the next one. */
    this.tail = new Float32Array(0);
    this.minSamples = Math.round(minSec * sampleRate);
    this.maxSamples = Math.round(maxSec * sampleRate);
    this.silenceFrames = Math.max(1, Math.round((silenceSec * sampleRate) / FRAME));
    this.minLevel = minLevel;
    this.buf = new Float32Array(this.maxSamples + sampleRate);
    this.len = 0;
    /** Per-frame levels of the pending audio. */
    this.levels = [];
    this.floor = 0;
    this.startSample = 0;
    this.partial = 0;
  }

  get pendingSeconds() {
    return this.len / this.rate;
  }

  get startSec() {
    return this.startSample / this.rate;
  }

  threshold() {
    return Math.max(this.minLevel, this.floor * 2.5);
  }

  /**
   * Slow-rising (~30 s), fast-falling floor: tracks background noise rather than speech. The gaps
   * between words pull it down quickly, so a long stretch of talking doesn't become "background".
   */
  trackFloor(level) {
    if (!this.floor) this.floor = level;
    else if (level < this.floor) this.floor = this.floor * 0.7 + level * 0.3;
    else this.floor = this.floor * 0.999 + level * 0.001;
  }

  /** @returns {{ pcm: Float32Array, startSec: number, endSec: number, overlapSec: number, speech: boolean }[]} */
  push(samples) {
    const out = [];
    let offset = 0;
    while (offset < samples.length) {
      const room = this.buf.length - this.len;
      const take = Math.min(room, samples.length - offset);
      this.buf.set(samples.subarray(offset, offset + take), this.len);
      const before = this.len;
      this.len += take;
      offset += take;
      this.measure(before);
      const chunk = this.maybeCut();
      if (chunk) out.push(chunk);
    }
    return out;
  }

  measure(before) {
    let start = before - this.partial;
    while (start + FRAME <= this.len) {
      const level = rms(this.buf, start, start + FRAME);
      this.levels.push(level);
      this.trackFloor(level);
      start += FRAME;
    }
    this.partial = this.len - start;
  }

  maybeCut() {
    if (this.len < this.minSamples) return null;
    const thr = this.threshold();
    const minFrame = Math.floor(this.minSamples / FRAME);
    let run = 0;
    for (let f = Math.max(0, minFrame - this.silenceFrames); f < this.levels.length; f++) {
      run = this.levels[f] < thr ? run + 1 : 0;
      if (run >= this.silenceFrames && f >= minFrame) {
        const cutFrame = f - Math.floor(run / 2);
        return this.cut(cutFrame * FRAME);
      }
    }
    if (this.len < this.maxSamples) return null;
    // No pause long enough: cut at the quietest frame in the last 5 s.
    const from = Math.max(minFrame, this.levels.length - Math.round((5 * this.rate) / FRAME));
    let best = this.levels.length - 1;
    for (let f = from; f < this.levels.length; f++) if (this.levels[f] < this.levels[best]) best = f;
    return this.cut((best + 1) * FRAME);
  }

  cut(at) {
    const end = Math.min(this.len, Math.max(FRAME, at));
    const own = this.buf.slice(0, end);
    const lead = this.tail.length;
    const pcm = new Float32Array(lead + end);
    pcm.set(this.tail, 0);
    pcm.set(own, lead);
    this.tail = own.slice(Math.max(0, end - this.overlapSamples));
    const frames = Math.floor(end / FRAME);
    const thr = this.threshold();
    const speechFrames = this.levels.slice(0, frames).filter((l) => l >= thr).length;
    const chunk = {
      pcm,
      startSec: (this.startSample - lead) / this.rate,
      endSec: (this.startSample + end) / this.rate,
      overlapSec: lead / this.rate,
      speech: speechFrames >= Math.max(3, Math.round((0.3 * this.rate) / FRAME)),
    };
    this.buf.copyWithin(0, end, this.len);
    this.len -= end;
    this.levels = this.levels.slice(frames);
    this.partial = this.len - this.levels.length * FRAME;
    this.startSample += end;
    return chunk;
  }

  /** The audio not yet cut into a chunk (what live captions show), at most `maxSec` of it. */
  pending(maxSec = 30) {
    const n = Math.min(this.len, Math.round(maxSec * this.rate));
    return { pcm: this.buf.slice(this.len - n, this.len), startSec: (this.startSample + this.len - n) / this.rate };
  }

  /** Whatever is left, as a final chunk (on Stop). */
  flush() {
    if (!this.len) return null;
    return this.cut(this.len);
  }
}

/** Float32 [-1, 1] -> Int16 PCM bytes, as Whisper's WAV input wants. */
export function floatToPcm16(samples) {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return new Uint8Array(out.buffer);
}
