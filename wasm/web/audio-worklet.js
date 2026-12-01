// AudioWorklet side of the sound output.
//
// The game's audio engine (wasm) renders on the page's main thread, between
// game slices.  This processor only plays what it is given: it keeps a ring
// buffer, asks the page for more whenever the buffer runs low (so the engine's
// music and effects advance exactly as fast as the audio device consumes
// them), and reports its fill level and output peak now and then.

class RaptorPcm extends AudioWorkletProcessor {
  constructor() {
    super();
    this.cap = 1 << 15;
    this.l = new Float32Array(this.cap);
    this.r = new Float32Array(this.cap);
    this.read = 0;
    this.fill = 0;
    this.pending = 0;                        // frames requested but not yet delivered
    this.sinceRequest = 0;
    this.target = Math.round(sampleRate * 0.05);   // ~50 ms of audio kept queued
    this.underruns = 0;
    this.peak = 0;
    this.blocks = 0;
    this.port.onmessage = (e) => this.push(new Float32Array(e.data));
  }

  push(interleaved) {
    const n = interleaved.length >> 1;
    this.pending = Math.max(0, this.pending - n);
    if (this.fill + n > this.cap) {          // far too much queued: drop the oldest audio
      const drop = this.fill + n - this.cap;
      this.read = (this.read + drop) % this.cap;
      this.fill -= drop;
    }
    let w = (this.read + this.fill) % this.cap;
    for (let i = 0; i < n; i++) {
      this.l[w] = interleaved[2 * i];
      this.r[w] = interleaved[2 * i + 1];
      if (++w === this.cap) w = 0;
    }
    this.fill += n;
  }

  process(inputs, outputs) {
    const out = outputs[0];
    const L = out[0], R = out[1] || out[0];
    const n = L.length;
    let i = 0;
    for (; i < n && this.fill > 0; i++) {
      const a = this.l[this.read], b = this.r[this.read];
      L[i] = a;
      R[i] = b;
      const m = Math.max(Math.abs(a), Math.abs(b));
      if (m > this.peak) this.peak = m;
      if (++this.read === this.cap) this.read = 0;
      this.fill--;
    }
    if (i < n) {
      for (; i < n; i++) { L[i] = 0; R[i] = 0; }
      this.underruns++;
    }

    this.sinceRequest += n;
    if (this.pending > 0 && this.sinceRequest > sampleRate * 0.25) this.pending = 0;   // the page never answered
    const want = this.target + 1024 - (this.fill + this.pending);
    if (want >= 512) {
      this.port.postMessage({ need: want });
      this.pending += want;
      this.sinceRequest = 0;
    }

    if ((++this.blocks & 63) === 0) {
      this.port.postMessage({ stats: { fill: this.fill, underruns: this.underruns, peak: this.peak } });
      this.peak = 0;
    }
    return true;
  }
}

registerProcessor('raptor-pcm', RaptorPcm);
