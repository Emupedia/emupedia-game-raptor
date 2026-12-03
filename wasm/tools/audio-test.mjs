#!/usr/bin/env node
// Offline test bench for the audio engine (wasm/platform/audio): builds the
// Nuked OPL2 Lite and Nuked OPL3 emulators, the port's own OPL2 model and the
// TinySoundFont synth (when a SoundFont is given), the MUS sequencer and the sample mixer for Node, then
//   - checks each chip as driven here against known facts (pitch, multiplier, level,
//     envelope), which also guards the register map and output scaling, that the
//     chips are about equally loud, and that switching chips mid-note / mid-song works,
//   - renders every song of FILE0000.GLB and reports length / level,
//   - renders sound effects and checks length and panning,
//   - writes WAV files and spectrograms to wasm/run/audio/ for inspection.
//
//   node wasm/tools/audio-test.mjs [--game=<folder with FILE0000.GLB>] [--soundfont=<.sf2>] [--seconds=30] [--wav]
//
// Needs the retail game data (read-only) for the song / effect checks.  The SoundFont chip is checked
// when a SoundFont is given (--soundfont, or wasm/gamedata/SoundFont.sf2); without one it is skipped.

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
const musicGain = Number(opt('gain', '2.0'));
const outDir = path.join(root, 'wasm/run/audio');
const buildDir = path.join(root, 'wasm/build/audio-test');
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(buildDir, { recursive: true });

// ---- build ---------------------------------------------------------------------
const exported = ['malloc', 'free', 'ae_init', 'ae_set_rate', 'ae_set_genmidi', 'ae_set_gains', 'ae_mus_register',
  'ae_mus_unregister', 'ae_mus_play', 'ae_mus_stop', 'ae_mus_fadeout', 'ae_mus_chain', 'ae_mus_playing', 'ae_mus_master',
  'ae_sfx_channels', 'ae_sfx_play', 'ae_sfx_playing', 'ae_sfx_stop', 'ae_render', 'ae_stat',
  'ae_set_mus_rate', 'ae_sfx_priority_mode', 'ae_test_opl_reg', 'ae_set_chip', 'ae_get_chip', 'ae_set_soundfont', 'ae_soundfont_loaded', 'ae_test_opl_reset', 'ae_test_opl_write', 'ae_test_opl_mono'].map((n) => `_${n}`).join(',');
await new Promise((resolve, reject) => {
  const p = spawn(emcc, [
    'wasm/platform/audio/nuked-opl2-lite/opl2.c', 'wasm/platform/audio/nuked-opl3/opl3.c', 'wasm/platform/audio/own-opl2/own_opl2.c',
    'wasm/platform/audio/tinysoundfont/tsf_synth.c', 'wasm/platform/audio/audio_engine.c', '-O2', '-o', path.join(buildDir, 'audio.js'),
    '-sMODULARIZE=1', '-sEXPORT_NAME=createAudio', '-sENVIRONMENT=node', '-sALLOW_MEMORY_GROWTH=1',
    `-sEXPORTED_FUNCTIONS=${exported}`, '-sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPF32',
  ], { cwd: root, env, stdio: 'inherit' });
  p.on('exit', (c) => (c === 0 ? resolve() : reject(new Error(`emcc failed (${c})`))));
});
const A = await createRequire(import.meta.url)(path.join(buildDir, 'audio.js'))();

// The SoundFont chip is only checked when a SoundFont is given.
const sfPath = opt('soundfont', path.join(root, 'wasm/gamedata/SoundFont.sf2'));
let sfLoaded = false;
if (fs.existsSync(sfPath)) {
  const sf = fs.readFileSync(sfPath);
  const sp = A._malloc(sf.length);
  A.HEAPU8.set(sf, sp);
  sfLoaded = A._ae_set_soundfont(sp, sf.length) === 1;
  A._free(sp);
  console.log(`SoundFont ${path.relative(root, sfPath)}: ${sfLoaded ? 'loaded' : 'NOT usable'} (${(sf.length / 1048576).toFixed(1)} MB)`);
} else {
  console.log('(no SoundFont: the SoundFont chip is not checked; pass --soundfont=<.sf2>)');
}

// ---- helpers -------------------------------------------------------------------------
let failures = 0;
let tag = '';                           // names the chip a check ran on
const check = (ok, what, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'}  ${tag}${what}${detail ? '  ' + detail : ''}`); if (!ok) failures++; };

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
for (const kind of [0, 1, 2, 3]) {
  const code = `
    const A = await require(${JSON.stringify(path.join(buildDir, 'audio.js'))})();
    A._ae_set_chip(${kind});
    A._ae_set_rate(44100);
    const p = A._malloc(1024 * 8);
    A._ae_render(p, 1024);
    process.stdout.write('rendered');
  `;
  const r = spawnSync(process.execPath, ['--input-type=commonjs', '-e', `(async () => { ${code} })()`], { timeout: 10000, encoding: 'utf8' });
  check(r.status === 0 && r.stdout === 'rendered', `rendering before any init call returns (no hang), chip ${kind}`, r.error ? String(r.error.code || r.error.message) : `exit ${r.status}`);
}

{
  const code = `
    const A = await require(${JSON.stringify(path.join(buildDir, 'audio.js'))})();
    process.stdout.write(A._ae_set_chip(4) + ':' + A._ae_get_chip() + ':' + A._ae_soundfont_loaded());
  `;
  const r = spawnSync(process.execPath, ['--input-type=commonjs', '-e', `(async () => { ${code} })()`], { timeout: 10000, encoding: 'utf8' });
  check(r.stdout === '0:0:0', 'the SoundFont chip is refused until a SoundFont is loaded, and the chip stays', r.stdout || String(r.error));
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

const CHIPS = [{ kind: 0, name: 'OPL2 Lite' }, { kind: 1, name: 'OPL3' }, { kind: 2, name: 'own model' }, { kind: 4, name: 'SoundFont' }];
const chipName = (kind) => CHIPS.find((c) => c.kind === kind).name;
const OPL_CHIPS = CHIPS.filter((c) => c.kind !== 4);          // the ones driven by OPL registers
const ACTIVE = sfLoaded ? CHIPS : OPL_CHIPS;                  // the ones that can play a song here
function chipChecks({ kind, name }) {
  tag = `[${name}] `;
  A._ae_set_chip(kind);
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
}
for (const c of OPL_CHIPS) chipChecks(c);
tag = '';
A._ae_set_chip(0);

console.log('\n== the chips against each other');
{
  A._ae_set_rate(49716);                                      // the chip's native rate: no resampling
  const tone = (kind) => { A._ae_set_chip(kind); A._ae_init(); A._ae_test_opl_reset(49716); simpleTone({ fnum: 580, block: 4 }); };
  const level = [];
  for (const c of OPL_CHIPS) { tone(c.kind); oplSamples(8192); level.push(rms(oplSamples(16384))); }
  for (const c of OPL_CHIPS.slice(1)) {
    const dB = 20 * Math.log10(level[c.kind] / level[0]);
    check(Math.abs(dB) < 1.0, `${c.name} is as loud as OPL2 Lite for the same tone`, `${dB.toFixed(2)} dB`);
  }

  for (const [from, to] of [[0, 1], [1, 0], [0, 2], [2, 0], [1, 2], [2, 1]]) {
    tone(from); oplSamples(12000);
    const before = rms(oplSamples(8192));
    A._ae_set_chip(to);
    check(A._ae_get_chip() === to, `ae_get_chip reports chip ${to} after switching from ${from}`);
    oplSamples(8192);                                         // the sounding note starts again from its attack
    const after = oplSamples(32768);
    const hz = dominant(after, 49716, 4096);
    const dd = 20 * Math.log10(rms(after.subarray(4096)) / before);
    check(Math.abs(hz - 440) < 3 && Math.abs(dd) < 1.0, `switching ${chipName(from)} -> ${chipName(to)} keeps the sounding note`, `${hz.toFixed(1)} Hz, ${dd.toFixed(2)} dB`);
  }

  tone(0);
  for (let i = 0; i < 300; i++) { A._ae_set_chip(i % 3); oplSamples(97); }
  check(A._ae_get_chip() === 2 && peak(oplSamples(4096)) > 0.01, 'switching 300 times while rendering completes and leaves the note sounding');
  A._ae_set_chip(2); A._ae_init();
  check(A._ae_get_chip() === 2, 'the chosen chip survives ae_init');
  A._ae_set_chip(7);
  check(A._ae_get_chip() === 0, 'an unknown chip number selects OPL2 Lite');
  A._ae_set_chip(3);
  check(A._ae_get_chip() === 0, 'the number of the removed chip (3) selects OPL2 Lite too');
  A._ae_set_rate(44100);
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

console.log('\n== music driver (what DMX does)');
{
  // A tiny MUS song builder: events are byte arrays; `last` marks the end of a group, which is followed by a delay.
  const varint = (t) => { const o = [t & 127]; for (t >>= 7; t > 0; t >>= 7) o.unshift((t & 127) | 128); return o; };
  const program = (ch, prog) => [0x40 | ch, 0, prog];
  const ctl3 = (ch, v, last) => [0x40 | ch | (last ? 0x80 : 0), 3, v];
  const noteOn = (ch, key, vel, last) => [0x10 | ch | (last ? 0x80 : 0), key | 0x80, vel];
  const mus = (...parts) => {
    const score = Buffer.from(parts.flat(2));
    const h = Buffer.alloc(16);
    h.write('MUS\x1a', 0, 'latin1'); h.writeUInt16LE(score.length, 4); h.writeUInt16LE(16, 6); h.writeUInt16LE(1, 8);
    return Buffer.concat([h, score]);
  };
  const END = [0x60];
  const reg = (r) => A._ae_test_opl_reg(r);
  const TICK = RATE / 70;                                     // 630 frames at 44100: one sequencer tick
  const pb = A._malloc(TICK * 8);
  const steps = (n) => { for (let i = 0; i < n; i++) A._ae_render(pb, TICK); };
  const start = (song, opts = {}) => {
    A._ae_set_chip(0); A._ae_init(); A._ae_set_rate(RATE); A._ae_set_genmidi(toHeap(gm), gm.length); A._ae_set_mus_rate(70);
    const id = A._ae_mus_register(toHeap(song));
    if (opts.chain) A._ae_mus_chain(id, id);
    A._ae_mus_play(id, 127, opts.fadeMs || 0);
    return id;
  };
  // GENMIDI facts: find plain one-voice and two-voice melodic instruments, and one with no base-note offset.
  const ins = (i) => ({ flags: gm.readUInt16LE(8 + 36 * i), fixed: gm[8 + 36 * i + 3], offset: gm.readInt16LE(8 + 36 * i + 18) });
  const plain = [...Array(128).keys()].filter((i) => ins(i).flags === 0);
  const noOffset = plain.find((i) => ins(i).offset === 0);
  const twoVoice = [...Array(128).keys()].find((i) => (ins(i).flags & 4) && !(ins(i).flags & 1));
  const carTL = () => reg(0x43) & 0x3F;                       // carrier level of voice 0

  // pitch: DMX's frequency table (skynettx/raptor i_oplmusic.cpp, as in Chocolate Doom) gives these OPL values
  // for MIDI notes, an octave above the standard frequencies; the instruments compensate with multiplier 0.5.
  const DMX = { 36: [689, 2], 60: [689, 4], 69: [580, 5], 84: [689, 6] };
  for (const [key, [fnum, block]] of Object.entries(DMX)) {
    start(mus(program(0, noOffset), noteOn(0, Number(key), 100, true), varint(70), END));
    steps(1);
    const f = reg(0xA0) | ((reg(0xB0) & 3) << 8), b = (reg(0xB0) >> 2) & 7;
    check(Math.abs(f - fnum) <= 1 && b === block, `note ${key} is written as fnum ${fnum} block ${block}, DMX's table (an octave above standard MIDI)`, `fnum ${f} block ${b}`);
  }

  // channel volume is used as it is (default 100): 127 is louder than 100, and nothing above 100 is flattened
  const tlAt = (v) => { start(mus(program(0, noOffset), ctl3(0, v, false), noteOn(0, 60, 127, true), varint(70), END)); steps(1); return carTL(); };
  const tl127 = tlAt(127), tl100 = tlAt(100), tl60 = tlAt(60);
  check(tl127 < tl100 && tl100 < tl60, 'channel volume 127 is louder than 100, which is louder than 60 (used unscaled)', `carrier level ${tl127} / ${tl100} / ${tl60} (smaller is louder)`);

  // a volume change reaches the notes that are already sounding
  start(mus(program(0, noOffset), ctl3(0, 127, false), noteOn(0, 60, 127, true), varint(5), ctl3(0, 50, true), varint(70), END));
  steps(1);
  const before = carTL();
  steps(8);
  check(carTL() > before, 'a volume change in the song reaches a note that is already sounding', `carrier level ${before} -> ${carTL()}`);

  // master volume clamps the channel volumes, also for sounding notes
  start(mus(program(0, noOffset), noteOn(0, 60, 127, true), varint(200), END));
  steps(1);
  const full = carTL();
  A._ae_mus_master(40);
  const low = carTL();
  A._ae_mus_master(127);
  check(low > full && carTL() === full, 'the master volume holds the channels down at once, and lets go again', `carrier level ${full} -> ${low} -> ${carTL()}`);

  // fade-in: the song starts silent and rises; fade-out ends the song after about its length
  start(mus(program(0, noOffset), noteOn(0, 60, 127, true), varint(300), END), { fadeMs: 1000 });
  steps(10);
  const early = carTL();
  steps(60);
  check(carTL() < early, 'a fade-in starts quiet and gets louder', `carrier level ${early} -> ${carTL()}`);
  const id = 1;
  A._ae_mus_fadeout(id, 1000);
  steps(40);
  const mid = A._ae_mus_playing(id);
  steps(40);
  check(mid === 1 && A._ae_mus_playing(id) === 0, 'a one-second fade-out ends the song after about a second', `${mid ? 'still playing at 0.57 s' : 'stopped early'}, ${A._ae_mus_playing(id) ? 'still playing' : 'stopped'} at 1.1 s`);

  // voices: with every voice busy a note takes one voice, and a second voice that finds none is dropped
  const keys = [40, 41, 42, 43, 44, 45, 46, 47, 48];
  start(mus(program(0, plain[0]), keys.map((k, i) => noteOn(0, k, 100, i === keys.length - 1)), varint(3),
    program(1, twoVoice), noteOn(1, 70, 100, true), varint(70), END));
  steps(1);
  const pitch = () => [...Array(9).keys()].map((v) => `${reg(0xA0 + v)}/${reg(0xB0 + v)}`);
  const was = pitch();
  steps(5);
  const now = pitch();
  const changed = now.filter((x, i) => x !== was[i]).length;
  check(changed === 1, 'a two-voice note with every voice busy takes one voice and drops its second', `${changed} voice(s) changed`);

  // a looping song has no gap at the loop point
  start(mus(noteOn(0, 60, 100, true), varint(70), END), { chain: true });
  const at = [];
  let last = 0;
  for (let t = 1; t <= 300; t++) { steps(1); const n = A._ae_stat(6); if (n > last) { at.push(t); last = n; } }
  const gaps = at.slice(1).map((x, i) => x - at[i]);
  check(at.length >= 4 && gaps.every((g) => g === 70), 'a looping song repeats exactly every 70 ticks (no lost tick at the loop point)', `notes at ticks ${at.join(', ')}`);

  // helpers for what is sounding now
  const OP2 = [3, 4, 5, 11, 12, 13, 19, 20, 21];
  const sounding = () => [...Array(9).keys()].filter((v) => reg(0xB0 + v) & 0x20);
  const levelOfSounding = () => { const v = sounding()[0]; return v === undefined ? -1 : reg(0x40 + OP2[v]) & 0x3F; };
  const written = () => { const v = sounding()[0]; return v === undefined ? null : [reg(0xA0 + v) | ((reg(0xB0 + v) & 3) << 8), (reg(0xB0 + v) >> 2) & 7]; };
  const fnumBlock = (note) => {                               // what the driver writes for a note: the formula of voice_pitch, to tell notes apart
    const f = 440 * 2 ** ((note + 12 - 69) / 12);
    let block = 0, fnum = 1;
    for (; block < 8; block++) { fnum = Math.round((f * 2 ** (20 - block)) / 49716); if (fnum <= 1023) break; }
    return [fnum, block];
  };

  // percussion: the key chooses the drum, and a drum that is not fixed-pitch plays note 60
  const drumKey = [...Array(47).keys()].map((k) => 35 + k).find((k) => !(ins(128 + k - 35).flags & 1) && k !== 60);
  if (drumKey === undefined) {
    console.log('      (every percussion instrument is fixed-pitch in this GENMIDI: the note 60 check is skipped)');
  } else {
    start(mus(noteOn(15, drumKey, 100, true), varint(70), END));
    steps(1);
    const off = ins(128 + drumKey - 35).offset, w = written(), at60 = fnumBlock(60 + off), atKey = fnumBlock(drumKey + off);
    check(w !== null && Math.abs(w[0] - at60[0]) <= 1 && w[1] === at60[1] && (w[0] !== atKey[0] || w[1] !== atKey[1]),
      `percussion key ${drumKey} (not fixed-pitch) plays note 60 plus the instrument's offset ${off}, not its own key`, w ? `fnum ${w[0]} block ${w[1]}` : 'no voice');
  }

  // system event 14 ("restore volume"): the channel's notes stop and its volume becomes its last note velocity
  const sys14 = (ch, last) => [0x30 | ch | (last ? 0x80 : 0), 14];
  start(mus(program(0, noOffset), ctl3(0, 127, false), noteOn(0, 60, 40, true), varint(3), sys14(0, true), varint(2), noteOn(0, 60, 127, true), varint(70), END));
  steps(1);
  const held = A._ae_stat(2);
  steps(4);
  const stopped = A._ae_stat(2);
  steps(2);
  const lvAfter = levelOfSounding();
  start(mus(program(0, noOffset), ctl3(0, 40, false), noteOn(0, 60, 127, true), varint(70), END));
  steps(1);
  check(held === 1 && stopped === 0 && lvAfter === levelOfSounding(), "system event 14 stops the channel's notes and sets its volume to the last note velocity (40)", `${held} note, then ${stopped}; level ${lvAfter}`);

  // a note-on with velocity 0 is a note-off
  start(mus(noteOn(0, 60, 100, true), varint(2), noteOn(0, 60, 0, true), varint(70), END));
  steps(1);
  const sounded = A._ae_stat(2);
  steps(3);
  check(sounded === 1 && A._ae_stat(2) === 0, 'a note-on with velocity 0 ends the note', `${sounded} voice, then ${A._ae_stat(2)}`);
  A._free(pb);
}

console.log('\n== sound effect pan');
{
  const patch = Buffer.alloc(8 + 16 + 11025 + 16);
  patch.writeUInt16LE(3, 0); patch.writeUInt16LE(11025, 2); patch.writeUInt32LE(11025 + 32, 4); patch.fill(160, 24, 24 + 11025);   // a steady +0.25
  const pp = toHeap(patch);
  // DMX's pan table (skynettx/raptor dspapi.cpp) at the places used here; a side's gain is table / 256
  const PAN = { 0: 14, 63: 174, 64: 175, 127: 225, 128: 225, 191: 247, 192: 247, 255: 255 };
  const level = (sep) => {
    A._ae_init(); A._ae_set_rate(RATE); A._ae_set_gains(musicGain, 0.55);
    A._ae_sfx_play(pp, 128, sep, 127, 5);
    const { L, R } = renderStereo(2000);
    return [rms(L.subarray(500)), rms(R.subarray(500))];
  };
  const seps = [0, 64, 128, 192, 255], got = [];
  let worst = 0;
  for (const sep of seps) {
    const [l, r] = level(sep);
    const wl = PAN[255 - sep] / 256, wr = PAN[sep] / 256;
    worst = Math.max(worst, Math.abs(l / (0.25 * 0.55) / wl - 1), Math.abs(r / (0.25 * 0.55) / wr - 1));
    got.push(`${sep}: ${(20 * Math.log10(l / r)).toFixed(1)} dB`);
  }
  check(worst < 0.01, "each side's gain follows DMX's pan table (left minus right, in dB, per separation: " + got.join(', ') + ')', `worst error ${(worst * 100).toFixed(2)}%`);
}

console.log('\n== sound effect priorities');
{
  const patch = Buffer.alloc(8 + 16 + 11025 + 16);
  patch.writeUInt16LE(3, 0); patch.writeUInt16LE(11025, 2); patch.writeUInt32LE(11025 + 32, 4); patch.fill(160, 24, 24 + 11025);
  const pp = toHeap(patch);
  const play = (pri) => A._ae_sfx_play(pp, 128, 127, 127, pri);
  const fill = (pri) => { A._ae_init(); A._ae_set_rate(RATE); for (let i = 0; i < 8; i++) play(pri); };

  A._ae_sfx_priority_mode(1);                                 // v1.1 and later: a smaller number is more important
  fill(10);
  check(play(0) > 0, 'v1.1+: a priority 0 sound takes a voice from priority 10 sounds');
  check(play(20) === -1, 'v1.1+: a less important sound (20) does not take a voice from the others');
  fill(10);
  check(play(10) > 0, 'v1.1+: an equally important sound does take the nearest-to-finished voice');
  fill(0);
  check(play(0) === -1 && play(10) === -1, 'v1.1+: priority 0 sounds are never cut, even by another priority 0');

  A._ae_sfx_priority_mode(0);                                 // v1.0: a larger number is more important
  fill(1);
  check(play(20) > 0, 'v1.0: a priority 20 sound takes a voice from priority 1 sounds');
  fill(20);
  check(play(1) === -1, 'v1.0: a priority 1 sound cannot take a voice from priority 20 sounds');
  A._ae_sfx_priority_mode(0);
}

console.log('\n== music tempo');
{
  // MUS delays are ticks of the music service; DMX_Init's rate (70 for Raptor) makes a tick.  The songs are
  // written for it (BOSS4_MUS is 1400 ticks = 20 s at 70), and the engine once ran them at 140, twice as fast.
  const ticksOf = (d) => {
    let pos = d[6] | (d[7] << 8), ticks = 0;
    while (pos < d.length) {
      const desc = d[pos++], last = desc & 0x80, type = (desc >> 4) & 7;
      if (type === 0) pos++;
      else if (type === 1) { const a = d[pos++]; if (a & 0x80) pos++; }
      else if (type === 2 || type === 3) pos++;
      else if (type === 4) pos += 2;
      else if (type === 6) break;
      if (last) { let t = 0, b; do { b = d[pos++]; t = t * 128 + (b & 127); } while (b & 0x80); ticks += t; }
    }
    return ticks;
  };
  const run = (name, hz) => {
    A._ae_set_chip(0); A._ae_init(); A._ae_set_rate(RATE); A._ae_set_genmidi(toHeap(gm), gm.length); A._ae_set_mus_rate(hz);
    const data = glb.read(glb.items.find((x) => x.name === name));
    const id = A._ae_mus_register(toHeap(data));
    A._ae_mus_play(id, 127, 0);
    const p = A._malloc(441 * 8);
    let frames = 0;
    while (A._ae_mus_playing(id) && frames < RATE * 120) { A._ae_render(p, 441); frames += 441; }
    A._free(p);
    return { seconds: frames / RATE, ticks: ticksOf(data) };
  };
  for (const name of ['BOSS1_MUS', 'BOSS4_MUS', 'APOGEE_MUS']) {
    const r = run(name, 70);
    check(Math.abs(r.seconds - r.ticks / 70) < 0.1, `${name.padEnd(11)} lasts ticks / 70 s at DMX's 70 ticks per second`, `${r.seconds.toFixed(2)} s, expected ${(r.ticks / 70).toFixed(2)} s`);
  }
  const fast = run('BOSS4_MUS', 140);
  check(Math.abs(fast.seconds - fast.ticks / 140) < 0.1, 'the tick rate follows ae_set_mus_rate (140: half the time)', `${fast.seconds.toFixed(2)} s`);
  A._ae_set_mus_rate(70);
}

console.log('\n== chunking and cost');
for (const c of ACTIVE) {
  tag = `[${c.name}] `;
  A._ae_set_chip(c.kind);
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
  console.log(`      render cost: ${((performance.now() - t0) / 4).toFixed(1)} ms of CPU per second of audio (Node, music + ${c.name})`);
}
tag = '';
A._ae_set_chip(0);


console.log('\n== the chips on real songs');
{
  const secs = 10;
  const play = (name, kind, switchAt = -1, kindAfter = 0) => {
    const data = glb.read(glb.items.find((x) => x.name === name));
    A._ae_set_chip(kind); A._ae_init(); A._ae_set_rate(RATE); A._ae_set_genmidi(toHeap(gm), gm.length); A._ae_set_gains(musicGain, 0.55);
    A._ae_mus_play(A._ae_mus_register(toHeap(data)), 127, 0);
    const first = renderStereo(Math.floor((switchAt < 0 ? secs : switchAt) * RATE)).L;
    if (switchAt < 0) return first;
    A._ae_set_chip(kindAfter);
    const rest = renderStereo(Math.floor((secs - switchAt) * RATE)).L;
    return Float32Array.from([...first, ...rest]);
  };
  const half = (a) => a.subarray(a.length >> 1);
  for (const name of ['MAINMENU_MUS', 'RAP1_MUS', 'RAP3_MUS']) {
    const rendered = {};                                       // by chip number
    for (const c of ACTIVE) rendered[c.kind] = play(name, c.kind);
    for (const c of ACTIVE.slice(1)) {
      const dB = 20 * Math.log10(rms(rendered[c.kind]) / rms(rendered[0]));
      // The OPL emulations agree closely; a General MIDI font is a different instrument set, so it only has to be
      // in the same ballpark per song (its trim centres the median of all 16 songs, within about a dB).
      const tol = c.kind === 4 ? 14 : 2.0;
      check(Math.abs(dB) < tol && peak(rendered[0]) > 0.05 && peak(rendered[c.kind]) > 0.05 && peak(rendered[c.kind]) <= 1.0, `${name.padEnd(13)} ${c.name} is ${c.kind === 4 ? 'in the same ballpark as' : 'about as loud as'} OPL2 Lite`, `${dB.toFixed(2)} dB, peaks ${peak(rendered[0]).toFixed(2)} / ${peak(rendered[c.kind]).toFixed(2)}`);
    }
  }
  const pairs = [[0, 1], [1, 2], [2, 0], ...(sfLoaded ? [[0, 4], [4, 2], [1, 4], [4, 0]] : [])];
  for (const [from, to] of pairs) {
    const ref = play('RAP3_MUS', to);
    const sw = play('RAP3_MUS', from, secs / 2, to);
    const dd = 20 * Math.log10(rms(half(sw)) / rms(half(ref)));
    check(peak(half(sw)) > 0.05 && Math.abs(dd) < 2.0, `RAP3_MUS keeps playing after a switch ${chipName(from)} -> ${chipName(to)} mid-song`, `second half ${dd.toFixed(2)} dB from ${chipName(to)} alone`);
  }
  A._ae_set_chip(0);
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
