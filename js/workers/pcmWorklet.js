/**
 * Recorder AudioWorklet: two inputs (0 = microphone, 1 = computer audio), each mixed to mono and
 * downsampled to 16 kHz (Whisper's rate) with a box filter, posted as 100 ms `{ mic, sys }`
 * Float32 blocks. An unconnected input gives silence. Mixing and chunking happen on the page side,
 * which also keeps each source's level (for Me/Them labels).
 */
const TARGET_RATE = 16000;
const BLOCK = TARGET_RATE / 10;

function mono(input, i) {
  if (!input || !input.length || !input[0]) return 0;
  let s = 0;
  for (let c = 0; c < input.length; c++) s += input[c][i];
  return s / input.length;
}

class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / TARGET_RATE;
    this.accMic = 0;
    this.accSys = 0;
    this.n = 0;
    this.pos = 0;
    this.mic = new Float32Array(BLOCK);
    this.sys = new Float32Array(BLOCK);
    this.fill = 0;
  }

  process(inputs) {
    const [micIn, sysIn] = inputs;
    const frames = micIn?.[0]?.length || sysIn?.[0]?.length || 0;
    for (let i = 0; i < frames; i++) {
      this.accMic += mono(micIn, i);
      this.accSys += mono(sysIn, i);
      this.n += 1;
      this.pos += 1;
      if (this.pos >= this.ratio) {
        this.mic[this.fill] = this.accMic / this.n;
        this.sys[this.fill] = this.accSys / this.n;
        this.fill += 1;
        this.accMic = 0;
        this.accSys = 0;
        this.n = 0;
        this.pos -= this.ratio;
        if (this.fill === BLOCK) {
          this.port.postMessage({ mic: this.mic, sys: this.sys }, [this.mic.buffer, this.sys.buffer]);
          this.mic = new Float32Array(BLOCK);
          this.sys = new Float32Array(BLOCK);
          this.fill = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor("pcm-capture", PcmCapture);
