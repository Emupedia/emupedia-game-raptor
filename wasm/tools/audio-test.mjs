#!/usr/bin/env node
// Offline test bench for the audio engine (wasm/platform/audio): builds the
// Nuked OPL2 Lite emulator, the MUS sequencer and the sample mixer for Node, then
//   - checks the chip as driven here against known facts (pitch, multiplier, level,
//     envelope), which also guards the register map and output scaling,
//   - renders every song of FILE0000.GLB and reports length / level,
//   - renders sound effects and checks length and panning,
//   - writes WAV files and spectrograms to wasm/run/audio/ for inspection.
//
//   node wasm/tools/audio-test.mjs [--game=<folder with FILE0000.GLB>] [--seconds=30] [--wav]
//
// Needs the retail game data (read-only) for the song / effect checks.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { emcc, env } from '../emsdk.mjs';
import { readGlb } from './glb.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const opt = (name, dflt) => { const a = args.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : dflt; };
const gameDir = opt('game', process.env.RAPTOR_GAME_DIR || '');
const seconds = Number(opt('seconds', '30'));
const writeWav = args.includes('--wav');
const musicGain = Number(opt('gain', '1.8'));
const outDir = path.join(root, 'wasm/run/audio');
const buildDir = path.join(root, 'wasm/build/audio-test');
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(buildDir, { recursive: true });

// ---- build ---------------------------------------------------------------------
const exported = ['malloc', 'free', 'ae_init', 'ae_set_rate', 'ae_set_genmidi', 'ae_set_gains', 'ae_mus_register',
  'ae_mus_unregister', 'ae_mus_play', 'ae_mus_stop', 'ae_mus_fadeout', 'ae_mus_chain', 'ae_mus_playing', 'ae_mus_master',
  'ae_sfx_channels', 'ae_sfx_play', 'ae_sfx_playing', 'ae_sfx_stop', 'ae_render', 'ae_stat',
  'ae_test_opl_reset', 'ae_test_opl_write', 'ae_test_opl_mono'].map((n) => `_${n}`).join(',');
await new Promise((resolve, reject) => {
  const p = spawn(emcc, [
    'wasm/platform/audio/nuked-opl2-lite/opl2.c', 'wasm/platform/audio/audio_engine.c', '-O2', '-o', path.join(buildDir, 'audio.js'),
    '-sMODULARIZE=1', '-sEXPORT_NAME=createAudio', '-sENVIRONMENT=node', '-sALLOW_MEMORY_GROWTH=1',
    `-sEXPORTED_FUNCTIONS=${exported}`, '-sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPF32',
  ], { cwd: root, env, stdio: 'inherit' });
  p.on('exit', (c) => (c === 0 ? resolve() : reject(new Error(`emcc failed (${c})`))));
});
const A = await createRequire(import.meta.url)(path.join(buildDir, 'audio.js'))();

// ---- helpers -------------------------------------------------------------------------
let failures = 0;
const check = (ok, what, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}${detail ? '  ' + detail : ''}`); if (!ok) failures++; };

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = i + k + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

/** Dominant frequency of mono samples (Hann window, parabolic peak interpolation). */
function dominant(samples, rate, from = 0, n = 16384) {
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = (samples[from + i] || 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  fft(re, im);
  let best = 1, mag = 0;
  const m = (i) => Math.hypot(re[i], im[i]);
  for (let i = 1; i < n / 2; i++) if (m(i) > mag) { mag = m(i); best = i; }
  const a = Math.log(m(best - 1) + 1e-9), b = Math.log(m(best) + 1e-9), c = Math.log(m(best + 1) + 1e-9);
  const off = (0.5 * (a - c)) / (a - 2 * b + c);
  return ((best + off) * rate) / n;
}

function oplSamples(n) {
  const p = A._malloc(n * 4);
  A._ae_test_opl_mono(p, n);
  const out = Float32Array.from(A.HEAPF32.subarray(p / 4, p / 4 + n));
  A._free(p);
  return out;
}

function renderStereo(frames, chunk = 4096) {
  const L = new Float32Array(frames), R = new Float32Array(frames);
  const p = A._malloc(chunk * 2 * 4);
  for (let done = 0; done < frames; done += chunk) {
    const n = Math.min(chunk, frames - done);
    A._ae_render(p, n);
    const v = A.HEAPF32.subarray(p / 4, p / 4 + n * 2);
    for (let i = 0; i < n; i++) { L[done + i] = v[2 * i]; R[done + i] = v[2 * i + 1]; }
  }
  A._free(p);
  return { L, R };
}

const peak = (a) => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
const rms = (a) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length);

function wavFile(file, L, R, rate) {
  const n = L.length, buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(L[i] * 32767))), 44 + i * 4);
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(R[i] * 32767))), 46 + i * 4);
  }
  fs.writeFileSync(file, buf);
}

function pngGray(file, w, h, pix) {
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w + 1)] = 0; pix.copy(raw, y * (w + 1) + 1, y * w, (y + 1) * w); }
  const table = [];
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  const crc = (b) => { let c = 0xFFFFFFFF; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

/** Spectrogram 0..5 kHz, log magnitude; time runs left to right. */
function spectrogram(file, mono, rate, maxWidth = 1400) {
  const win = 1024, bins = 256;
  const hop = Math.max(512, Math.floor((mono.length - win) / maxWidth));
  const cols = Math.floor((mono.length - win) / hop);
  const pix = Buffer.alloc(cols * bins);
  const re = new Float64Array(win), im = new Float64Array(win);
  const top = Math.floor((4000 / rate) * win);
  let gmax = 1e-9; const mags = [];
  for (let x = 0; x < cols; x++) {
    for (let i = 0; i < win; i++) { re[i] = mono[x * hop + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / win)); im[i] = 0; }
    fft(re, im);
    for (let y = 0; y < bins; y++) {
      const b = Math.floor((y / bins) * top);
      const db = 20 * Math.log10(Math.hypot(re[b], im[b]) / win + 1e-7);
      pix[(bins - 1 - y) * cols + x] = Math.max(0, Math.min(255, Math.round(((db + 85) / 60) * 255)));
    }
  }
  pngGray(file, cols, bins, pix);
}

// The page asks for samples as soon as its audio device runs, which can be before the game has
// called DMX_Init.  A chip that was never reset has a resampling ratio of 0 and used to hang the
// whole page, so this runs in a child process with a time limit.
{
  const code = `
    const A = await require(${JSON.stringify(path.join(buildDir, 'audio.js'))})();
    A._ae_set_rate(44100);
    const p = A._malloc(1024 * 8);
    A._ae_render(p, 1024);
    process.stdout.write('rendered');
  `;
  const r = spawnSync(process.execPath, ['--input-type=commonjs', '-e', `(async () => { ${code} })()`], { timeout: 10000, encoding: 'utf8' });
  check(r.status === 0 && r.stdout === 'rendered', 'rendering before any init call returns (no hang)', r.error ? String(r.error.code || r.error.message) : `exit ${r.status}`);
}

// ---- chip checks ------------------------------------------------------------------
function chip(setup) { A._ae_init(); A._ae_test_opl_reset(49716); setup(); }   // native rate: no resampling
const w = (r, v) => A._ae_test_opl_write(r, v);
function simpleTone({ fnum, block, mult = 1, carrierWave = 0, modTL = 63, fb = 0, additive = 0 }) {
  w(0x01, 0x20);
  w(0x20, 0x01 | 0x20); w(0x23, mult | 0x20);            // sustained, multiplier
  w(0x40, modTL); w(0x43, 0x00);                          // carrier at full level
  w(0x60, 0xF0); w(0x63, 0xF0);                           // instant attack, no decay
  w(0x80, 0x0F); w(0x83, 0x0F);
  w(0xE0, 0); w(0xE3, carrierWave);
  w(0xC0, (fb << 1) | additive);
  w(0xA0, fnum & 255); w(0xB0, 0x20 | (block << 2) | (fnum >> 8));
}

console.log('== OPL chip as driven here');
chip(() => simpleTone({ fnum: 580, block: 4 }));
let s = oplSamples(32768);
let f = dominant(s, 49716, 4096);
check(Math.abs(f - 440) < 3, 'A4 (fnum 580, block 4) sounds at 440 Hz', `measured ${f.toFixed(1)} Hz`);
check(peak(s.subarray(4096)) > 0.1 && peak(s) < 0.14, 'full-level carrier peaks near 0.125', `peak ${peak(s).toFixed(3)}`);

chip(() => simpleTone({ fnum: 580, block: 4, mult: 2 }));
s = oplSamples(32768);
f = dominant(s, 49716, 4096);
check(Math.abs(f - 880) < 6, 'multiplier 2 doubles the frequency', `measured ${f.toFixed(1)} Hz`);

chip(() => simpleTone({ fnum: 580, block: 4 }));
s = oplSamples(8192);
const level = rms(s.subarray(4096));
w(0x40, 63 - 0);                                            // quiet modulator stays quiet
w(0x43, 0x10);                                              // carrier TL 16 -> 12 dB down
s = oplSamples(8192);
const level2 = rms(s.subarray(4096));
check(Math.abs(20 * Math.log10(level2 / level) + 12) < 1.0, 'carrier total level 16 attenuates 12 dB', `${(20 * Math.log10(level2 / level)).toFixed(1)} dB`);

chip(() => simpleTone({ fnum: 580, block: 4, modTL: 0, fb: 0 }));
s = oplSamples(32768);
let fm = 0;
{ const re = new Float64Array(16384), im = new Float64Array(16384); for (let i = 0; i < 16384; i++) re[i] = s[4096 + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 16384)); fft(re, im); let tot = 0, fund = 0; for (let i = 1; i < 8192; i++) { const m = Math.hypot(re[i], im[i]); tot += m; if (Math.abs((i * 49716) / 16384 - 440) < 30) fund += m; } fm = 1 - fund / tot; }
check(fm > 0.3, 'strong FM modulation spreads energy into sidebands', `${(fm * 100).toFixed(0)}% outside the fundamental`);

// envelope: slow decay then release
chip(() => {
  simpleTone({ fnum: 580, block: 4 });
  w(0x63, 0xA8);                                            // attack 10, decay 8
  w(0x83, 0x4A);                                            // sustain level 4, release 10
  w(0xB0, 0x20 | (4 << 2) | (580 >> 8));
});
{
  w(0xB0, 0x00 | (4 << 2) | (580 >> 8)); w(0xB0, 0x20 | (4 << 2) | (580 >> 8));   // retrigger
  const seg = (n) => rms(oplSamples(n));
  const early = seg(2000); seg(20000);
  const late = seg(8000);
  check(late < early, 'decay lowers the level after the attack', `${early.toFixed(4)} -> ${late.toFixed(4)}`);
  w(0xB0, (4 << 2) | (580 >> 8));
  seg(60000);
  const rel = seg(4000);
  check(rel < late * 0.2, 'release fades the note after key-off', `${late.toFixed(4)} -> ${rel.toFixed(4)}`);
}

// ---- game data -----------------------------------------------------------------------------------
if (!gameDir || !fs.existsSync(path.join(gameDir, 'FILE0000.GLB'))) {
  console.log('\n(no game folder: set --game or RAPTOR_GAME_DIR to run the song and effect checks)');
  process.exit(failures ? 1 : 0);
}
const glb = readGlb(path.join(gameDir, 'FILE0000.GLB'));
const item = (name) => glb.read(glb.items.find((x) => x.name === name));
const toHeap = (buf) => { const p = A._malloc(buf.length); A.HEAPU8.set(buf, p); return p; };

const RATE = 44100;
A._ae_init();
A._ae_set_rate(RATE);
const gm = item('GENMIDI_OP2');
check(A._ae_set_genmidi(toHeap(gm), gm.length) === 1, 'GENMIDI_OP2 accepted', `${gm.length} bytes`);

console.log('\n== songs');
const songs = glb.items.filter((x) => x.name.endsWith('_MUS'));
for (const it of songs) {
  A._ae_init(); A._ae_set_rate(RATE); A._ae_set_genmidi(toHeap(gm), gm.length); A._ae_set_gains(musicGain, 0.55);
  const data = glb.read(it);
  const id = A._ae_mus_register(toHeap(data));
  if (id < 0) { check(false, `${it.name} registers`); continue; }
  A._ae_mus_play(id, 127, 0);
  const frames = Math.floor(seconds * RATE);
  const { L, R } = renderStereo(frames);
  let endedAt = -1;
  // find when the song stopped by re-rendering in blocks is costly; instead query playing now and use total notes
  const stillPlaying = A._ae_mus_playing(id);
  const mono = L;
  const lastActive = (() => { const step = 2205; let last = 0; for (let i = 0; i + step <= mono.length; i += step) if (rms(mono.subarray(i, i + step)) > 0.002) last = i + step; return last / RATE; })();
  check(peak(mono) > 0.05 && peak(mono) <= 1.0, `${it.name.padEnd(13)} audible, peak ${peak(mono).toFixed(2)} rms ${rms(mono).toFixed(3)}`, stillPlaying ? `still playing at ${seconds}s` : `ended, last sound at ${lastActive.toFixed(1)} s`);
  if (writeWav) wavFile(path.join(outDir, `${it.name}.wav`), L, R, RATE);
  if (it.name === 'MAINMENU_MUS' || it.name === 'RAP1_MUS') spectrogram(path.join(outDir, `${it.name}.png`), mono, RATE);
}

console.log('\n== chunking and cost');
{
  const rap3 = glb.read(glb.items.find((x) => x.name === 'RAP3_MUS'));
  const fresh = () => {
    A._ae_init(); A._ae_set_rate(RATE); A._ae_set_genmidi(toHeap(gm), gm.length); A._ae_set_gains(musicGain, 0.55);
    const id = A._ae_mus_register(toHeap(rap3));
    A._ae_mus_play(id, 127, 0);
  };
  const frames = RATE * 8;
  fresh();
  const whole = renderStereo(frames, 8192).L;
  fresh();
  const parts = new Float32Array(frames);
  const p = A._malloc(8192 * 8);
  const sizes = [128, 512, 777, 2205, 3071, 1024, 4096, 333];
  for (let done = 0, k = 0; done < frames;) {
    const n = Math.min(sizes[k++ % sizes.length], frames - done);
    A._ae_render(p, n);
    const v = A.HEAPF32.subarray(p / 4, p / 4 + n * 2);
    for (let i = 0; i < n; i++) parts[done + i] = v[2 * i];
    done += n;
  }
  let maxdiff = 0, jump = 0;
  for (let i = 0; i < frames; i++) maxdiff = Math.max(maxdiff, Math.abs(whole[i] - parts[i]));
  for (let i = 1; i < frames; i++) jump = Math.max(jump, Math.abs(parts[i] - parts[i - 1]));
  check(maxdiff === 0, 'rendering in irregular chunks is bit-identical to one render', `max difference ${maxdiff}`);
  check(jump < 0.9, 'no discontinuities between samples', `largest step ${jump.toFixed(2)}`);
  fresh();
  const t0 = performance.now();
  renderStereo(RATE * 4);
  console.log(`      render cost: ${((performance.now() - t0) / 4).toFixed(1)} ms of CPU per second of audio (Node, music + OPL)`);
}

console.log('\n== effects');
{
  const names = glb.items.filter((x) => x.name.endsWith('_FX') && x.size === 0);
  for (const base of ['EXPLO_FX', 'GUN_FX', 'LASER_FX']) {
    const idx = glb.items.find((x) => x.name === base).index + 4;
    const patch = glb.read(glb.items[idx]);
    A._ae_init(); A._ae_set_rate(RATE);
    const len = patch.readUInt32LE(4) - 32, rate = patch.readUInt16LE(2);
    const h = A._ae_sfx_play(toHeap(patch), 128, 127, 127, 5);
    const expect = (len / rate);
    const { L, R } = renderStereo(Math.floor((expect + 0.5) * RATE));
    const nz = (() => { let last = 0; for (let i = 0; i < L.length; i++) if (Math.abs(L[i]) > 1e-4 || Math.abs(R[i]) > 1e-4) last = i; return last / RATE; })();
    check(h > 0 && Math.abs(nz - expect) < 0.05 && !A._ae_sfx_playing(h), `${base} plays ${expect.toFixed(2)} s at ${rate} Hz`, `last sample at ${nz.toFixed(2)} s, peak ${peak(L).toFixed(2)}`);
    if (base === 'EXPLO_FX') {
      A._ae_init(); A._ae_set_rate(RATE);
      A._ae_sfx_play(toHeap(patch), 128, 20, 127, 5);
      const left = renderStereo(8192);
      A._ae_init(); A._ae_set_rate(RATE);
      A._ae_sfx_play(toHeap(patch), 128, 235, 127, 5);
      const right = renderStereo(8192);
      check(rms(left.L) > rms(left.R) * 1.5 && rms(right.R) > rms(right.L) * 1.5, 'pan: sep 20 is left, sep 235 is right', `L/R ${rms(left.L).toFixed(3)}/${rms(left.R).toFixed(3)}  ${rms(right.L).toFixed(3)}/${rms(right.R).toFixed(3)}`);
      A._ae_init(); A._ae_set_rate(RATE);
      A._ae_sfx_play(toHeap(patch), 128 + 64, 127, 127, 5);
      const hi = renderStereo(Math.floor((expect / 2 + 0.3) * RATE));
      let last = 0; for (let i = 0; i < hi.L.length; i++) if (Math.abs(hi.L[i]) > 1e-4) last = i;
      check(Math.abs(last / RATE - expect / 2) < 0.06, 'pitch 192 plays an octave up (half the length)', `${(last / RATE).toFixed(2)} s`);
    }
  }
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
console.log(`output: ${path.relative(root, outDir)}`);
process.exit(failures ? 1 : 0);
