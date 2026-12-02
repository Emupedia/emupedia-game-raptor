#!/usr/bin/env node
// Compares this port's hq2x, hq3x and hq4x (wasm/platform/scalers/scalers.c, the CPU version the page runs in wasm) with the C library "hqx" 1.0 that the DotEmu
// 2010 Edition of Raptor ships (hqx-1.0.zip beside its hqx.dll: Maxim Stepin's filter with the 24 bit colour of Cameron Zemek), on pictures the game drew.
//
//   node wasm/tools/hqx-compare.mjs --hqx=<hqx-1.0 folder, or hqx-1.0.zip> [--frames=<folder with PNGs>] [--out=<folder for the pictures>] [--runs=20] [--win=64x40] [--panel=360]
//
// The library is not in this repository and is not copied into it: the folder (or the zip, which is unpacked with `tar` into a temporary folder) is built with
// wasm/tools/hqx-ref.c, which fills the library's colour table the way the library does (and in the variants named below).  Needs the emsdk of the port
// (wasm/emsdk.mjs).  Nothing is written but the files in --out and the build in wasm/build/hqx-compare.
//
// What it prints, for each of hq2x, hq3x and hq4x over all the pictures (an output pixel counts when any of its three colours differs):
//   ours      this port as the page runs it   against   dll        the library as hqx.dll has it (u and v truncated then +128, white left out of the table)
//   ours-old  this port with the red and blue of its input exchanged and exchanged back: what it gave until 2 December 2026, when its colour test read red as blue   against   dll
//   dll       against its own variants: dll-long (long double sums), dll+white (white given its YUV), floor (the way of the JavaScript ports: floor of the
//             sum plus 128, white given its YUV)
//   and the check that ours and floor (the library with the JavaScript ports' arithmetic) are the same thing.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { emcc, env } from '../emsdk.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const opt = (name, dflt) => { const a = args.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : dflt; };
const hqxArg = opt('hqx', '');
const framesDir = opt('frames', path.join(root, 'wasm/run/RAP12R-rel/out'));
const outDir = opt('out', path.join(root, 'wasm/build/hqx-compare'));
const runs = Number(opt('runs', '20'));
const [WIN_W, WIN_H] = opt('win', '64x40').split('x').map(Number);       // the window of input pixels of the pictures of the difference
const PANEL = Number(opt('panel', '360'));                                // about how wide each of its three panels is, in pixels
if (!hqxArg) { console.error('usage: node wasm/tools/hqx-compare.mjs --hqx=<hqx-1.0 folder or hqx-1.0.zip> [--frames=<PNG folder>] [--out=<folder>]'); process.exit(2); }

const buildDir = path.join(root, 'wasm/build/hqx-compare');
fs.mkdirSync(buildDir, { recursive: true });
fs.mkdirSync(outDir, { recursive: true });

// ---- the library's folder ----------------------------------------------------------------
let hqxRoot = path.resolve(hqxArg);
if (hqxRoot.toLowerCase().endsWith('.zip')) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hqx-src-'));
  const r = spawnSync('tar', ['-xf', hqxRoot, '-C', tmp], { encoding: 'utf8' });
  if (r.status !== 0) { console.error(`could not unpack ${hqxRoot}: ${r.stderr}`); process.exit(1); }
  hqxRoot = path.join(tmp, fs.readdirSync(tmp).find((n) => fs.existsSync(path.join(tmp, n, 'src', 'hq2x.c'))) || '');
}
const hqxSrc = path.join(hqxRoot, 'src');
if (!fs.existsSync(path.join(hqxSrc, 'hq4x.c'))) { console.error(`${hqxRoot} has no src/hq4x.c`); process.exit(1); }

// ---- builds -----------------------------------------------------------------------------------
const run = (argv) => new Promise((resolve, reject) => {
  const p = spawn(emcc, argv, { cwd: root, env, stdio: 'inherit' });
  p.on('exit', (c) => (c === 0 ? resolve() : reject(new Error(`emcc failed (${c})`))));
});
await run([
  'wasm/platform/scalers/scalers.c', 'wasm/platform/scalers/depixel.c', '-O2', '-Iwasm/platform/scalers', '-o', path.join(buildDir, 'ours.js'),
  '-sMODULARIZE=1', '-sEXPORT_NAME=createOurs', '-sENVIRONMENT=node', '-sALLOW_MEMORY_GROWTH=1',
  '-sEXPORTED_FUNCTIONS=_malloc,_free,_sc_scale', '-sEXPORTED_RUNTIME_METHODS=HEAPU8',
]);
await run([
  'wasm/tools/hqx-ref.c', path.join(hqxSrc, 'hq2x.c'), path.join(hqxSrc, 'hq3x.c'), path.join(hqxSrc, 'hq4x.c'), '-O2', `-I${hqxSrc}`, '-w', '-o', path.join(buildDir, 'ref.js'),
  '-sMODULARIZE=1', '-sEXPORT_NAME=createRef', '-sENVIRONMENT=node', '-sINITIAL_MEMORY=200MB', '-sALLOW_MEMORY_GROWTH=1',
  '-sEXPORTED_FUNCTIONS=_malloc,_free,_ref_prepare,_ref_init_full,_ref_yuv,_ref_scale', '-sEXPORTED_RUNTIME_METHODS=HEAPU8',
]);
const require = createRequire(import.meta.url);
const O = await require(path.join(buildDir, 'ours.js'))();
const R = await require(path.join(buildDir, 'ref.js'))();

// ---- pictures -------------------------------------------------------------------------------
const W = 320, H = 200;
const rgba = (r, g, b, a = 255) => (((a & 255) << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255)) >>> 0;     // the byte order of the page: 0xAABBGGRR
function readPng(file) {
  const b = fs.readFileSync(file);
  let p = 8, w = 0, h = 0, ct = 0;
  const idat = [];
  while (p < b.length) {
    const len = b.readUInt32BE(p), type = b.toString('latin1', p + 4, p + 8), data = b.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); ct = data[9]; }
    if (type === 'IDAT') idat.push(data);
    p += 12 + len;
  }
  const bpp = ct === 2 ? 3 : ct === 6 ? 4 : 0;
  if (!bpp) throw new Error(`${file}: unsupported PNG colour type ${ct}`);
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp, px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const ft = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), out = px.subarray(y * stride, (y + 1) * stride);
    const up = y ? px.subarray((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[x - bpp] : 0, c = x >= bpp ? up[x - bpp] : 0, u = up[x];
      let v = line[x];
      if (ft === 1) v += a; else if (ft === 2) v += u; else if (ft === 3) v += (a + u) >> 1;
      else if (ft === 4) { const pp = a + u - c, pa = Math.abs(pp - a), pb = Math.abs(pp - u), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? u : c; }
      out[x] = v & 255;
    }
  }
  const scale = Math.max(1, Math.round(w / W));              // the dumps are the 320x200 screen enlarged with nearest pixels
  const ow = Math.floor(w / scale), oh = Math.floor(h / scale), img = new Uint32Array(ow * oh);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    const o = (y * scale) * stride + (x * scale) * bpp;
    img[y * ow + x] = rgba(px[o], px[o + 1], px[o + 2]);
  }
  return { w: ow, h: oh, img };
}
function writePng(file, w, h, rgb) {                          // rgb: Uint8Array of w*h*3
  const rowLen = w * 3 + 1, raw = Buffer.alloc(rowLen * h);
  for (let y = 0; y < h; y++) { raw[y * rowLen] = 0; Buffer.from(rgb.buffer, rgb.byteOffset + y * w * 3, w * 3).copy(raw, y * rowLen + 1); }
  const table = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = (buf) => { let c = -1; for (const x of buf) c = table[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
const frames = [];
for (const f of fs.readdirSync(framesDir).filter((x) => x.endsWith('.png')).sort()) {
  const { w, h, img } = readPng(path.join(framesDir, f));
  if (w === W && h === H) frames.push({ name: f, img });
}
if (!frames.length) { console.error(`no 320x200 pictures in ${framesDir}`); process.exit(1); }
const countWhite = frames.reduce((n, f) => n + f.img.reduce((m, p) => m + ((p & 0xffffff) === 0xffffff ? 1 : 0), 0), 0);
console.log(`${frames.length} game pictures of ${W}x${H}; ${countWhite} pixels of pure white (255, 255, 255) among them`);

// ---- the scalers ---------------------------------------------------------------------------------
const ALGO = { 2: 5, 3: 15, 4: 16 };                          // scalers.h: SC_HQ2X, SC_HQ3X, SC_HQ4X
const swapRB = (p) => ((p & 0xff00ff00) | ((p & 0xff) << 16) | ((p >>> 16) & 0xff)) >>> 0;          // 0xAABBGGRR <-> 0xAARRGGBB
const oSrc = O._malloc(W * H * 4), oDst = O._malloc(16 * W * H * 4);
const rSrc = R._malloc(W * H * 4), rDst = R._malloc(16 * W * H * 4);
function ours(n, img, swap) {                                 // the page's way (swap: false), or as it was before the fix: the red and blue exchanged going in and coming out
  const inp = swap ? img.map(swapRB) : img;
  new Uint32Array(O.HEAPU8.buffer, oSrc, W * H).set(inp);
  if (!O._sc_scale(ALGO[n], oSrc, W, H, oDst)) throw new Error('sc_scale failed');
  const out = new Uint32Array(O.HEAPU8.buffer, oDst, n * n * W * H).slice();
  return swap ? out.map(swapRB) : out;
}
const MODES = { dll: 0, 'dll-long': 2, 'dll+white': 4, floor: 1 | 4, exact: 8 | 4 };
function lib(n, img, mode) {                                  // the library, given the true colours (0x00RRGGBB), result back in the page's order
  const inp = new Uint32Array(W * H);
  for (let i = 0; i < W * H; i++) inp[i] = swapRB(img[i]) & 0x00ffffff;
  new Uint32Array(R.HEAPU8.buffer, rSrc, W * H).set(inp);
  R._ref_prepare(rSrc, W * H, mode);
  R._ref_scale(n, rSrc, rDst, W, H);
  const out = new Uint32Array(R.HEAPU8.buffer, rDst, n * n * W * H);
  const res = new Uint32Array(out.length);
  for (let i = 0; i < out.length; i++) res[i] = (swapRB(out[i]) | 0xff000000) >>> 0;
  return res;
}
function diff(a, b) {                                         // output pixels that differ in any colour, and the largest difference of one colour
  let n = 0, max = 0, sum = 0;
  for (let i = 0; i < a.length; i++) {
    if ((a[i] & 0xffffff) === (b[i] & 0xffffff)) continue;
    n++;
    const d = Math.max(Math.abs((a[i] & 255) - (b[i] & 255)), Math.abs(((a[i] >> 8) & 255) - ((b[i] >> 8) & 255)), Math.abs(((a[i] >> 16) & 255) - ((b[i] >> 16) & 255)));
    if (d > max) max = d;
    sum += d;
  }
  return { n, max, mean: n ? sum / n : 0 };
}

const rows = [];
const worst = {};
const addRow = (label, n, acc, total, nframes) => {
  rows.push(`${String(n) + 'x'.padEnd(2)} ${label.padEnd(26)} ${String(acc.n).padStart(9)} ${(100 * acc.n / total).toFixed(4).padStart(9)}%   ${String(acc.frames).padStart(3)}/${nframes} pictures   largest ${String(acc.max).padStart(3)}   mean ${acc.mean.toFixed(1)}`);
};
for (const n of [2, 3, 4]) {
  const pairs = [
    ['ours vs dll', (img) => [ours(n, img, false), lib(n, img, MODES.dll)]],
    ['ours-old vs dll', (img) => [ours(n, img, true), lib(n, img, MODES.dll)]],
    ['ours vs ours-old', (img) => [ours(n, img, false), ours(n, img, true)]],
    ['dll vs dll-long', (img) => [lib(n, img, MODES.dll), lib(n, img, MODES['dll-long'])]],
    ['dll vs dll+white', (img) => [lib(n, img, MODES.dll), lib(n, img, MODES['dll+white'])]],
    ['dll+white vs floor', (img) => [lib(n, img, MODES['dll+white']), lib(n, img, MODES.floor)]],
    ['ours vs floor (check)', (img) => [ours(n, img, false), lib(n, img, MODES.floor)]],
    ['dll vs exact (the shaders)', (img) => [lib(n, img, MODES.dll), lib(n, img, MODES.exact)]],
    ['ours vs exact (the shaders)', (img) => [ours(n, img, false), lib(n, img, MODES.exact)]],
  ];
  for (const [label, make] of pairs) {
    const acc = { n: 0, max: 0, frames: 0, sum: 0, cnt: 0, mean: 0 };
    let total = 0;
    for (const f of frames) {
      const [a, b] = make(f.img);
      const d = diff(a, b);
      total += a.length;
      acc.n += d.n; if (d.n) acc.frames++; acc.max = Math.max(acc.max, d.max); acc.sum += d.mean * d.n; acc.cnt += d.n;
      if (label === 'ours-old vs dll' && (!worst[n] || d.n > worst[n].n)) worst[n] = { n: d.n, frame: f, a, b };
    }
    acc.mean = acc.cnt ? acc.sum / acc.cnt : 0;
    addRow(label, n, acc, total, frames.length);
  }
}
console.log('\nfactor  comparison                 pixels differing   (of all output)   pictures   how much');
console.log(rows.join('\n'));

// ---- pictures that are not the game's: random blocks of a few colours, white and near-white among them, to see what the game's pictures do not show ----------
{
  let seed = 12345;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const pool = [rgba(255, 255, 255), rgba(254, 254, 254), rgba(250, 250, 250), rgba(0, 0, 0), rgba(8, 8, 8), rgba(200, 40, 40), rgba(40, 40, 200), rgba(40, 200, 40), rgba(220, 180, 60), rgba(120, 120, 120), rgba(128, 100, 90), rgba(90, 100, 128)];
  const stress = [];
  for (let k = 0; k < 30; k++) {
    const img = new Uint32Array(W * H);
    for (let by = 0; by < H; by += 4) for (let bx = 0; bx < W; bx += 4) {
      const c = pool[Math.floor(rnd() * pool.length)];
      for (let y = by; y < by + 4; y++) for (let x = bx; x < bx + 4; x++) img[y * W + x] = rnd() < 0.15 ? pool[Math.floor(rnd() * pool.length)] : c;
    }
    stress.push(img);
  }
  console.log('\n30 random pictures of blocks of 12 colours (pure white, near-white, black, grey, reds, blues among them): every pair below on them');
  for (const n of [2]) {
    for (const [label, make] of [
      ['dll vs dll+white', (img) => [lib(n, img, MODES.dll), lib(n, img, MODES['dll+white'])]],
      ['dll+white vs floor', (img) => [lib(n, img, MODES['dll+white']), lib(n, img, MODES.floor)]],
      ['dll vs dll-long', (img) => [lib(n, img, MODES.dll), lib(n, img, MODES['dll-long'])]],
      ['ours vs floor (check)', (img) => [ours(n, img, false), lib(n, img, MODES.floor)]],
    ]) {
      const acc = { n: 0, max: 0, frames: 0, mean: 0, sum: 0, cnt: 0 };
      let total = 0;
      for (const img of stress) {
        const [a, b] = make(img);
        const d = diff(a, b);
        total += a.length;
        acc.n += d.n; if (d.n) acc.frames++; acc.max = Math.max(acc.max, d.max); acc.sum += d.mean * d.n; acc.cnt += d.n;
      }
      acc.mean = acc.cnt ? acc.sum / acc.cnt : 0;
      console.log(`  ${n}x ${label.padEnd(26)} ${String(acc.n).padStart(8)} ${(100 * acc.n / total).toFixed(4).padStart(8)}%   ${acc.frames}/${stress.length} pictures   largest ${acc.max}`);
    }
  }
}

// ---- the colour test on its own: how many of the colours in the pictures get another YUV --------------------
const colours = new Set();
for (const f of frames) for (const p of f.img) colours.add(swapRB(p) & 0xffffff);
const list = Uint32Array.from(colours);
new Uint32Array(R.HEAPU8.buffer, rSrc, list.length).set(list);
const yuv = (mode) => { R._ref_prepare(rSrc, list.length, mode); return list.map((c) => R._ref_yuv(c)); };
const yd = yuv(MODES.dll), yf = yuv(MODES.floor), yl = yuv(MODES['dll-long']);
let dU = 0, dL = 0;
for (let i = 0; i < list.length; i++) { if (yd[i] !== yf[i]) dU++; if (yd[i] !== yl[i]) dL++; }
console.log(`\n${list.length} distinct colours: the library's table and the floor way differ for ${dU} of them (u or v one apart); double and long double differ for ${dL}`);

// ---- speed ----------------------------------------------------------------------------------------------
const probe = frames[Math.floor(frames.length / 2)].img;
const time = (fn) => { fn(); const t = performance.now(); for (let i = 0; i < runs; i++) fn(); return (performance.now() - t) / runs; };
console.log('\nmilliseconds for one 320x200 picture (wasm, node), average of', runs);
for (const n of [2, 3, 4]) {
  const to = time(() => { new Uint32Array(O.HEAPU8.buffer, oSrc, W * H).set(probe); O._sc_scale(ALGO[n], oSrc, W, H, oDst); });
  const inp = new Uint32Array(W * H); for (let i = 0; i < W * H; i++) inp[i] = swapRB(probe[i]) & 0xffffff;
  new Uint32Array(R.HEAPU8.buffer, rSrc, W * H).set(inp);
  R._ref_prepare(rSrc, W * H, MODES.dll);
  const tr = time(() => R._ref_scale(n, rSrc, rDst, W, H));
  console.log(`  hq${n}x  ours ${to.toFixed(2)}   library ${tr.toFixed(2)}   (the library with its table already filled)`);
}
const t0 = performance.now();
R._ref_init_full(MODES.dll);
console.log(`  the library's own start-up, the 16,777,216-entry table (64 MB): ${(performance.now() - t0).toFixed(0)} ms in wasm`);

// ---- pictures of the biggest difference ------------------------------------------------------------------
for (const n of [2, 3, 4]) {
  const w = worst[n];
  if (!w || !w.n) continue;
  // the window of input pixels (--win, 64x40) with the most differing output pixels
  const ow = W * n, oh = H * n, bw = WIN_W, bh = WIN_H;
  let best = -1, bx = 0, by = 0;
  const dmask = new Uint8Array(ow * oh);
  for (let i = 0; i < w.a.length; i++) dmask[i] = (w.a[i] & 0xffffff) !== (w.b[i] & 0xffffff) ? 1 : 0;
  for (let y = 0; y + bh <= H; y += 8) for (let x = 0; x + bw <= W; x += 8) {
    let c = 0;
    for (let yy = y * n; yy < (y + bh) * n; yy += 2) for (let xx = x * n; xx < (x + bw) * n; xx += 2) c += dmask[yy * ow + xx] + dmask[yy * ow + xx + 1];
    if (c > best) { best = c; bx = x; by = y; }
  }
  const zoom = Math.max(1, Math.floor(PANEL / (bw * n)));
  const pw = bw * n * zoom, ph = bh * n * zoom, gap = 6, total = pw * 3 + gap * 2;
  const rgb = new Uint8Array(total * ph * 3).fill(40);
  const put = (panel, src, mark) => {
    for (let y = 0; y < bh * n; y++) for (let x = 0; x < bw * n; x++) {
      const i = (by * n + y) * ow + bx * n + x, p = src[i];
      for (let zy = 0; zy < zoom; zy++) for (let zx = 0; zx < zoom; zx++) {
        const o = ((y * zoom + zy) * total + panel * (pw + gap) + x * zoom + zx) * 3;
        if (mark) { const v = dmask[i] ? 255 : 0; rgb[o] = v; rgb[o + 1] = v; rgb[o + 2] = v; }
        else { rgb[o] = p & 255; rgb[o + 1] = (p >> 8) & 255; rgb[o + 2] = (p >> 16) & 255; }
      }
    }
  };
  put(0, w.a, false); put(1, w.b, false); put(2, w.a, true);
  const file = path.join(outDir, `hq${n}x-ours-library-diff.png`);
  writePng(file, total, ph, rgb);
  console.log(`\nhq${n}x, ${w.frame.name}: ${w.n} output pixels differed before the fix; the window at (${bx}, ${by}) is in ${file}  (left as it was, middle the library, right where they differed)`);
}
