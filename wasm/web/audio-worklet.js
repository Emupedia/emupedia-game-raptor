// AudioWorklet side of the sound output.
//
// The game's audio engine (wasm) renders on the page's main thread, between
// game slices.  This processor only plays what it is given: it keeps a ring
// buffer, asks the page for more whenever the buffer runs low (so the engine's
// music and effects advance exactly as fast as the audio device consumes
// them), and reports its fill level and output peak now and then.
//
// The size of the buffer is the delay between the game starting an effect and
// it being heard, so it is kept small, and adapts: it starts at 30 ms; when the
// queue runs dry (the main thread was busy for too long) it grows, once the
// dropout is over, by half the dropout's length (15 to 40 ms) up to 80 ms; and it
// shrinks again by 1 ms every half second without a dropout, down to 20 ms.  The
// page can pin it (?latency=<ms>) for comparisons.

const FADE = 64;                             // frames of fade around a dropout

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
    this.configure({ minMs: 20, maxMs: 80, startMs: 30 });
    this.quiet = 0;                          // frames played since the last dropout, counted towards shrinking the buffer
    this.started = false;                    // the first audio has arrived: before that, an empty queue is not a dropout
    this.inDropout = false;
    this.dryFrames = 0;                      // frames of the current dropout so far
    this.lastL = 0;
    this.lastR = 0;
    this.fadeIn = 0;                         // frames left of the fade-in after a dropout
    this.underruns = 0;
    this.peak = 0;
    this.blocks = 0;
    this.port.onmessage = (e) => {
      if (e.data && e.data.config) this.configure(e.data.config);
      else this.push(new Float32Array(e.data));
    };
  }

  configure({ minMs, maxMs, startMs }) {
    const ms = (t) => Math.round((sampleRate * t) / 1000);
    this.minTarget = ms(minMs);
    this.maxTarget = ms(Math.max(minMs, maxMs));
    this.target = Math.min(this.maxTarget, Math.max(this.minTarget, ms(startMs)));
    this.minGrow = ms(15);
    this.maxGrow = ms(40);
  }

  push(interleaved) {
    const n = interleaved.length >> 1;
    this.started = true;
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
      let a = this.l[this.read], b = this.r[this.read];
      if (this.fadeIn > 0) {                 // coming back from a dropout: ramp up instead of jumping
        const g = 1 - this.fadeIn / FADE;
        a *= g;
        b *= g;
        this.fadeIn--;
      }
      L[i] = a;
      R[i] = b;
      this.lastL = a;
      this.lastR = b;
      const m = Math.max(Math.abs(a), Math.abs(b));
      if (m > this.peak) this.peak = m;
      if (++this.read === this.cap) this.read = 0;
      this.fill--;
    }
    const played = i;
    let dry = false;
    if (i < n) {
      const decay = 1 - 1 / 12;              // die away over a few dozen frames instead of cutting to silence (a click)
      for (; i < n; i++) {
        this.lastL *= decay;
        this.lastR *= decay;
        L[i] = this.lastL;
        R[i] = this.lastR;
      }
      dry = this.started;
    }

    // Adapt the buffer: when a dropout is over it grows by half its length (at least 15 ms, at most 40 ms),
    // and while all is well it shrinks by 1 ms every half second.
    if (dry) {
      if (!this.inDropout) {
        this.inDropout = true;
        this.underruns++;                    // counts dropouts, not the blocks they span
        this.fadeIn = FADE;
      }
      this.dryFrames += n - played;
      this.quiet = 0;
    } else {
      if (this.inDropout) {
        this.inDropout = false;
        const grow = Math.min(this.maxGrow, Math.max(this.minGrow, Math.round(this.dryFrames / 2)));
        this.target = Math.min(this.maxTarget, this.target + grow);
        this.dryFrames = 0;
      }
      if ((this.quiet += n) >= sampleRate / 2) {
        this.quiet = 0;
        this.target = Math.max(this.minTarget, this.target - Math.round(sampleRate / 1000));
      }
    }

    this.sinceRequest += n;
    if (this.pending > 0 && this.sinceRequest > sampleRate * 0.25) this.pending = 0;   // the page never answered
    const want = this.target + 256 - (this.fill + this.pending);
    if (want >= 256) {
      this.port.postMessage({ need: want });
      this.pending += want;
      this.sinceRequest = 0;
    }

    if ((++this.blocks & 63) === 0) {
      this.port.postMessage({ stats: { fill: this.fill, underruns: this.underruns, peak: this.peak, targetMs: (this.target * 1000) / sampleRate } });
      this.peak = 0;
    }
    return true;
  }
}

registerProcessor('raptor-pcm', RaptorPcm);
