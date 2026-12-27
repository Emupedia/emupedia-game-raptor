// Sound output for the Raptor WASM port.
//
// The module renders audio itself (an OPL chip emulation, or a SoundFont synth, chosen on the
// page, plays the MUS songs; the OPL ones through the GENMIDI bank from the player's own game
// data; effects are mixed from the DMX digital patches).  This file connects that to the browser:
//
//   - copies GENMIDI_OP2 out of FILE0000.GLB into the module,
//   - owns the AudioContext and an AudioWorklet (audio-worklet.js) that asks for
//     samples when it runs low; each request renders that many frames,
//   - keeps the game's audio clock running when the browser is not consuming
//     audio (context not yet allowed to start, worklet stalled): the game
//     waits for songs and fades to finish, so audio time must never stand still.

const SERIAL = '32768GLB';
const SEED = 0x19;

function decrypt(src) {
  const out = new Uint8Array(src.length);
  let kidx = SEED % SERIAL.length;
  let prev = SERIAL.charCodeAt(kidx);
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    out[i] = (c - SERIAL.charCodeAt(kidx) - prev) & 255;
    prev = c;
    if (++kidx >= SERIAL.length) kidx = 0;
  }
  return out;
}

/** Reads one item out of a .GLB archive (see wasm/tools/glb.mjs for the format). */
export function glbItem(glb, name) {
  const record = (i) => {
    const r = decrypt(glb.subarray(i * 28, i * 28 + 28));
    const v = new DataView(r.buffer);
    let end = 12;
    while (end < 28 && r[end]) end++;
    return { opt: v.getUint32(0, true), offset: v.getUint32(4, true), size: v.getUint32(8, true), name: String.fromCharCode(...r.subarray(12, end)) };
  };
  const count = record(0).offset;
  for (let i = 1; i <= count; i++) {
    const it = record(i);
    if (it.name === name) {
      const raw = glb.subarray(it.offset, it.offset + it.size);
      return it.opt === 1 ? decrypt(raw) : raw.slice();
    }
  }
  return null;
}

export class Sound {
  constructor(module, { volume = 0.8, muted = false, log = () => {} } = {}) {
    this.M = module;
    this.log = log;
    this.volume = volume;
    this.muted = muted;
    this.ctx = null;
    this.node = null;
    this.gain = null;
    this.rate = 44100;
    this.lastPull = 0;
    this.lastTick = performance.now();
    this.pulls = 0;
    this.fallbackFrames = 0;
    this.worklet = { fill: 0, underruns: 0, peak: 0 };
    this.peakSeen = 0;
    this.renderMs = 0;                      // main-thread time spent rendering audio
    this.renderedFrames = 0;
    this.stopped = false;
  }

  /** @param {Uint8Array|undefined} glb0 contents of FILE0000.GLB */
  async start(glb0) {
    const M = this.M;

    if (glb0) {
      const gm = glbItem(glb0, 'GENMIDI_OP2');
      if (gm && gm.length <= 16384) {
        M.HEAPU8.set(gm, M._wasm_audio_genmidi_buffer());
        if (!M._wasm_audio_genmidi_commit(gm.length)) this.log('GENMIDI_OP2 was not accepted; music will be silent', true);
      } else {
        this.log('GENMIDI_OP2 not found in FILE0000.GLB; music will be silent', true);
      }
    }

    // The engine keeps time even if there is no audio device (see fallback()).
    this.fallbackTimer = setInterval(() => this.fallback(), 20);
    document.addEventListener('visibilitychange', () => this.visibility());

    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      try { this.ctx = new AC({ sampleRate: 44100, latencyHint: 'interactive' }); } catch { this.ctx = new AC(); }
      this.rate = this.ctx.sampleRate;
      M._wasm_audio_set_rate(this.rate);
      await this.ctx.audioWorklet.addModule(new URL('audio-worklet.js', import.meta.url).href);       // (next to this script, not next to the page: the scripts are in a folder of their own, see wasm/page-version.mjs)
      this.node = new AudioWorkletNode(this.ctx, 'raptor-pcm', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      // ?latency=<ms> pins the worklet's buffer (for comparing); otherwise it adapts, see audio-worklet.js
      const pinned = Number(new URLSearchParams(location.search).get('latency'));
      if (pinned >= 5 && pinned <= 500) this.node.port.postMessage({ config: { minMs: pinned, maxMs: pinned, startMs: pinned } });
      this.gain = this.ctx.createGain();
      this.applyGain();
      this.node.connect(this.gain).connect(this.ctx.destination);
      this.node.port.onmessage = (e) => {
        if (e.data.need) this.pull(e.data.need);
        else if (e.data.stats) {
          this.worklet = e.data.stats;
          this.peakSeen = Math.max(this.peakSeen, e.data.stats.peak);
        }
      };
    } catch (e) {
      this.log(`audio output unavailable (${e && e.message}); the game continues silently`, true);
    }
  }

  /** Browsers only let audio start after a click or key press. */
  unlock() {
    if (this.ctx && !this.stopped && this.ctx.state !== 'running' && !document.hidden) this.ctx.resume().catch(() => {});
  }

  get running() { return !!this.ctx && this.ctx.state === 'running'; }

  applyGain() {
    if (this.gain) this.gain.gain.value = this.muted ? 0 : this.volume * this.volume;   // perceptual taper
  }
  setVolume(v) { this.volume = v; this.applyGain(); }
  setMuted(m) { this.muted = m; this.applyGain(); }

  /**
   * 0 = Nuked OPL2 Lite, 1 = Nuked OPL3, 2 = OPL2 Extra Lite (the port's own), 3 = skynettx's copy of Nuked OPL3,
   * 4 = SoundFont synth.  Takes effect at once, even mid-song.
   * @returns {boolean} false if the SoundFont synth was asked for before a SoundFont was loaded
   */
  setChip(kind) { return this.M._wasm_audio_set_chip(kind) === 1; }
  get chip() { return this.M._wasm_audio_get_chip(); }

  /** Hands a .sf2 file to the SoundFont synth.  @returns {boolean} whether it is usable */
  loadSoundFont(bytes) {
    const M = this.M;
    const ptr = M._wasm_audio_soundfont_buffer(bytes.length);
    if (!ptr) return false;
    M.HEAPU8.set(bytes, ptr);               // after the call: it may have grown the memory
    return M._wasm_audio_soundfont_commit(bytes.length) === 1;
  }
  get soundFontLoaded() { return this.M._wasm_audio_soundfont_loaded() === 1; }

  visibility() {
    if (!this.ctx || this.stopped) return;
    if (document.hidden) this.ctx.suspend().catch(() => {});
    else { this.lastTick = performance.now(); this.ctx.resume().catch(() => {}); }
  }

  render(frames) {
    const M = this.M;
    const t = performance.now();
    const ptr = M._wasm_audio_render(frames);
    this.renderMs += performance.now() - t;
    this.renderedFrames += frames;
    return new Float32Array(M.HEAPU8.buffer, ptr, frames * 2);
  }

  pull(frames) {
    frames = Math.min(Math.max(frames, 128), 8192);
    const copy = this.render(frames).slice();
    this.node.port.postMessage(copy.buffer, [copy.buffer]);
    this.pulls++;
    this.lastPull = performance.now();
    this.lastTick = this.lastPull;
  }

  /** No audio device is asking for samples: advance the game's audio clock by wall time and discard the result. */
  fallback() {
    const now = performance.now();
    const quiet = now - this.lastPull;
    const dt = now - this.lastTick;
    if (document.hidden) { this.lastTick = now; return; }
    if (quiet < 150) { this.lastTick = now; return; }
    this.lastTick = now;
    const frames = Math.min(Math.round((dt * this.rate) / 1000), 8192);
    if (frames > 0) {
      this.render(frames);
      this.fallbackFrames += frames;
    }
  }

  /** The game has exited: the sound ends for good.  A click, a key or the tab being shown again must not start the output (that is what unlock() and visibility() do): it would pull and render
   *  from the game that has quit for as long as the page is open, so the output is closed, not only suspended. */
  stop() {
    this.stopped = true;
    clearInterval(this.fallbackTimer);
    if (this.node) { this.node.port.onmessage = null; try { this.node.disconnect(); } catch { /* not connected */ } }
    if (this.ctx) this.ctx.close().catch(() => {});
  }

  info() {
    const M = this.M;
    return {
      state: this.ctx ? this.ctx.state : 'none', rate: this.rate, chip: M._wasm_audio_get_chip(), pulls: this.pulls, fallbackFrames: this.fallbackFrames,
      worklet: this.worklet, peakSeen: this.peakSeen, renderMs: this.renderMs, renderedFrames: this.renderedFrames,
      engine: { sfxVoices: M._wasm_audio_stat(0), song: M._wasm_audio_stat(1), notes: M._wasm_audio_stat(2), frames: M._wasm_audio_stat(3), peak: M._wasm_audio_stat(4) / 1000 },
    };
  }
}
