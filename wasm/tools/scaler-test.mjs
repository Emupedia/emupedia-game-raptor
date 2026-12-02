#!/usr/bin/env node
// Test bench for the pixel-art scalers (wasm/platform/scalers).  Builds scalers.c for Node, then
//   - checks every scaler against the JavaScript it was ported from (the functions in quadplay's
//     tools/scalepix.html, run in a vm with a stub for the page): every output pixel must be identical, on random
//     pictures of few colours, on drawn pictures with transparency, on odd sizes, and on frames the game drew
//     (the PNGs of wasm/run/*/out, when there are any);
//   - checks what must hold whatever the algorithm: a flat picture stays flat, nothing is written outside the
//     output, tiny pictures work;
//   - times each scaler on a 320x200 picture (and the JavaScript, for comparison).
//
//   node wasm/tools/scaler-test.mjs [--scalepix=<path to scalepix.html>] [--dosbox-sai=<path to DOSBox's render_templates_sai.h>]
//                                   [--frames=<folder with PNGs>] [--seed=1]
//
// Depixelizing Pixel Art is compared with depixel-js (--depixel-js=<path to its lib.js>, a checkout of github.com/Jimbly/depixel-js),
// 2x on every picture and 3x / 4x on a few small ones.
// hq3x and hq4x are compared with js-hqx (--js-hqx=<path to its hqx.js>, a checkout of github.com/phoboslab/js-hqx, a port of hqx's own C
// code) on the opaque pictures: its handling of alpha is not the one of hq2x's port, which hq3x and hq4x follow.
// Eagle is compared with a short JavaScript version of its definition, 2xSaI, Super 2xSaI and Super Eagle with DOSBox's own code
// (wasm/tools/sai-ref.c built around its render_templates_sai.h) on opaque pictures.  Without scalepix.html or the DOSBox
// header those comparisons are skipped.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { emcc, env } from '../emsdk.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const opt = (name, dflt) => { const a = args.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : dflt; };
const scalepixPath = opt('scalepix', 'E:/RepositoriesWork/Emupedia/quadplay.git/tools/scalepix.html');
const framesDir = opt('frames', path.join(root, 'wasm/run/RAP12R-rel/out'));
const depixelJs = opt('depixel-js', 'E:/RepositoriesWork/Emupedia/depixel-js.git/lib.js');   // a checkout of https://github.com/Jimbly/depixel-js
const hqxJsPath = opt('js-hqx', 'E:/RepositoriesWork/Emulation/js-hqx.git/hqx.js');
const saiHeader = opt('dosbox-sai', 'E:/RepositoriesWork/Emupedia/dosbox-wasm.git/vendor/dosbox/src/gui/render_templates_sai.h');
let seed = Number(opt('seed', '1')) >>> 0;
const buildDir = path.join(root, 'wasm/build/scaler-test');
fs.mkdirSync(buildDir, { recursive: true });

// ---- build ---------------------------------------------------------------------
await new Promise((resolve, reject) => {
  const p = spawn(emcc, [
    'wasm/platform/scalers/scalers.c', 'wasm/platform/scalers/depixel.c', '-O2', '-Iwasm/platform/scalers', '-o', path.join(buildDir, 'scalers.js'),
    '-sMODULARIZE=1', '-sEXPORT_NAME=createScalers', '-sENVIRONMENT=node', '-sALLOW_MEMORY_GROWTH=1',
    '-sEXPORTED_FUNCTIONS=_malloc,_free,_sc_scale,_sc_depixel,_wasm_scale_input,_wasm_scale_run,_wasm_scale_factor', '-sEXPORTED_RUNTIME_METHODS=HEAPU8',
  ], { cwd: root, env, stdio: 'inherit' });
  p.on('exit', (c) => (c === 0 ? resolve() : reject(new Error(`emcc failed (${c})`))));
});
const S = await createRequire(import.meta.url)(path.join(buildDir, 'scalers.js'))();

const ALGOS = { epx: 1, mmpx: 2, xbr: 3, xbra: 4, hq2x: 5, bilinear: 6, ubilinear: 7, eagle: 8, sai2x: 9, supersai: 10, supereagle: 11, depixel: 12, cleanedge: 14, hq3x: 15, hq4x: 16, scale3x: 22 };
const FACTOR = { hq3x: 3, hq4x: 4, scale3x: 3 };                  // how many times as large the result is (2 for the others)
const fac = (algo) => FACTOR[algo] || 2;
const MAXW = 320, MAXH = 200;
const srcPtr = S._malloc(MAXW * MAXH * 4);
const GUARD = 64, GUARD_WORD = 0xDEADBEEF;
const dstPtr = S._malloc((16 * MAXW * MAXH + GUARD) * 4);

function cScale(algo, src, w, h) {
  const n = fac(algo) * fac(algo) * w * h;
  new Uint32Array(S.HEAPU8.buffer, srcPtr, w * h).set(src);
  const dst = new Uint32Array(S.HEAPU8.buffer, dstPtr, n + GUARD);
  dst.fill(0, 0, n);
  dst.fill(GUARD_WORD, n, n + GUARD);
  const ok = S._sc_scale(ALGOS[algo], srcPtr, w, h, dstPtr);
  const d2 = new Uint32Array(S.HEAPU8.buffer, dstPtr, n + GUARD);
  return { ok, out: d2.slice(0, n), guardOk: d2.slice(n).every((v) => v === GUARD_WORD) };
}

// ---- the JavaScript reference ----------------------------------------------------
let ref = null;                                  // scalepix's JavaScript, by algorithm name
if (fs.existsSync(scalepixPath)) {
  const html = fs.readFileSync(scalepixPath, 'utf8');
  const flags = { xbr_blend: false, bilinear_unbiased: false };
  const sandbox = {
    console, Math, Uint32Array, Uint8Array, Uint8ClampedArray, Float32Array, Float64Array, Array, Object, Number, performance,
    document: {
      getElementById: (id) => ({ checked: !!flags[id], innerHTML: '', style: {} }),
      createElement: () => ({
        getContext: () => ({ createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }) }),
      }),
    },
    Image: function Image() {},
  };
  vm.createContext(sandbox);
  for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], sandbox, { filename: 'scalepix.html' });
  const get = (name) => vm.runInContext(name, sandbox);
  const fn = { epx: get('runEPX'), mmpx: get('runMMPX2X'), xbr: get('runXBR2X'), bilinear: get('runBilinear2X'), ubilinear: get('runUnbiasedBilinear2X'), hq2x: get('hq2x') };
  ref = (algo, src, w, h) => {
    const dst = new Uint32Array(4 * w * h);
    const copy = new Uint32Array(src);                    // the scalers must not change their input
    if (algo === 'hq2x') {
      const r = fn.hq2x({ width: w, height: h, data: { buffer: copy.buffer } });
      return new Uint32Array(r.data.buffer);
    }
    flags.xbr_blend = algo === 'xbra';
    const f = algo === 'xbra' ? fn.xbr : fn[algo];
    f(copy, w, h, dst);
    return dst;
  };
  console.log(`reference: ${scalepixPath}`);
} else {
  console.log(`scalepix.html not found (${scalepixPath}): the comparison with the JavaScript is skipped`);
}

// ---- DOSBox's 2xSaI family and a definition of Eagle -------------------------------------
let saiRef = null;
if (fs.existsSync(saiHeader)) {
  await new Promise((resolve, reject) => {
    const p = spawn(emcc, [
      'wasm/tools/sai-ref.c', '-O2', '-w', `-DSAI_HEADER="${saiHeader}"`, '-o', path.join(buildDir, 'sairef.js'),
      '-sMODULARIZE=1', '-sEXPORT_NAME=createSaiRef', '-sENVIRONMENT=node', '-sALLOW_MEMORY_GROWTH=1',
      '-sEXPORTED_FUNCTIONS=_malloc,_free,_ref_sai', '-sEXPORTED_RUNTIME_METHODS=HEAPU8',
    ], { cwd: root, env, stdio: 'inherit' });
    p.on('exit', (c) => (c === 0 ? resolve() : reject(new Error(`emcc failed for sai-ref.c (${c})`))));
  });
  const R = await createRequire(import.meta.url)(path.join(buildDir, 'sairef.js'))();
  saiRef = (which, src, w, h) => {
    const stride = w + 6, pad = new Uint32Array(stride * (h + 6));
    for (let y = -3; y < h + 3; y++) for (let x = -3; x < w + 3; x++) pad[(y + 3) * stride + x + 3] = src[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
    const pp = R._malloc(pad.length * 4), dp = R._malloc(4 * w * h * 4);
    new Uint32Array(R.HEAPU8.buffer, pp, pad.length).set(pad);
    R._ref_sai(which, pp, stride, w, h, dp);
    const out = new Uint32Array(new Uint32Array(R.HEAPU8.buffer, dp, 4 * w * h));
    R._free(pp); R._free(dp);
    for (let i = 0; i < out.length; i++) out[i] = (out[i] | 0xff000000) >>> 0;   // DOSBox's interpolation drops the alpha byte
    return out;
  };
  console.log(`reference for 2xSaI, Super 2xSaI and Super Eagle: DOSBox, ${saiHeader}`);
} else {
  console.log(`DOSBox's render_templates_sai.h not found (${saiHeader}): 2xSaI, Super 2xSaI and Super Eagle are not compared with it`);
}

// Eagle 2x from its definition: a corner takes the colour of the three pixels around it when they agree
function eagleRef(src, w, h) {
  const at = (x, y) => src[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  const out = new Uint32Array(4 * w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const S = at(x - 1, y - 1), T = at(x, y - 1), U = at(x + 1, y - 1), V = at(x - 1, y), C = at(x, y), W = at(x + 1, y), X = at(x - 1, y + 1), Y = at(x, y + 1), Z = at(x + 1, y + 1);
    const o = (2 * y) * 2 * w + 2 * x;
    out[o] = V === S && S === T ? S : C;
    out[o + 1] = T === U && U === W ? U : C;
    out[o + 2 * w] = V === X && X === Y ? X : C;
    out[o + 2 * w + 1] = W === Z && Z === Y ? Z : C;
  }
  return out;
}

// Scale3x as AdvMAME3x is published (the Scale2x project's rules, with every condition written out; libretro's scale3x.cg, which scalers.c follows, factors the
// common ones into "B != H and D != F"): the nine pixels of each source pixel, on whole 32-bit pixels
function scale3xRef(src, w, h) {
  const at = (x, y) => src[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  const out = new Uint32Array(9 * w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const A = at(x - 1, y - 1), B = at(x, y - 1), C = at(x + 1, y - 1), D = at(x - 1, y), E = at(x, y), F = at(x + 1, y), G = at(x - 1, y + 1), H = at(x, y + 1), I = at(x + 1, y + 1);
    const E0 = D === B && B !== F && D !== H ? D : E;
    const E1 = (D === B && B !== F && D !== H && E !== C) || (B === F && B !== D && F !== H && E !== A) ? B : E;
    const E2 = B === F && B !== D && F !== H ? F : E;
    const E3 = (D === B && B !== F && D !== H && E !== G) || (D === H && D !== B && H !== F && E !== A) ? D : E;
    const E5 = (B === F && B !== D && F !== H && E !== I) || (H === F && H !== D && B !== F && E !== C) ? F : E;
    const E6 = D === H && D !== B && H !== F ? D : E;
    const E7 = (D === H && D !== B && H !== F && E !== I) || (H === F && H !== D && B !== F && E !== G) ? H : E;
    const E8 = H === F && H !== D && B !== F ? F : E;
    const o = (3 * y) * 3 * w + 3 * x;
    out.set([E0, E1, E2], o);
    out.set([E3, E, E5], o + 3 * w);
    out.set([E6, E7, E8], o + 6 * w);
  }
  return out;
}

// the reference for an algorithm, as a function of (picture, width, height), or null
const SAI_WHICH = { sai2x: 0, supersai: 1, supereagle: 2 };
// depixel-js (Jimb Esser's port of Kopf and Lischinski's algorithm, as Felix Kreuzer made it run on the GPU)
let depixelRef = null;
if (fs.existsSync(depixelJs)) {
  const { scaleImage } = createRequire(import.meta.url)(depixelJs);
  depixelRef = (src, w, h, scale = 2) => {
    const r = scaleImage({ data: Buffer.from(src.buffer, src.byteOffset, src.byteLength), width: w, height: h }, { height: h * scale });
    return new Uint32Array(r.data.buffer.slice(r.data.byteOffset, r.data.byteOffset + r.data.byteLength));
  };
  console.log(`reference for Depixelizing Pixel Art: depixel-js, ${depixelJs}`);
} else {
  console.log(`depixel-js not found (${depixelJs}): Depixelizing Pixel Art is not compared with it`);
}

// js-hqx (a port of hqx's C code): its hqx(canvas, scale) reads and writes a canvas, here a stub with the two calls it makes
let hqxRef = null;
if (fs.existsSync(hqxJsPath)) {
  class StubCanvas {
    constructor(w, h, bytes) { this.width = w; this.height = h; this.bytes = bytes; this.served = false; this.result = null; }
    getContext() {
      const cv = this;
      return {
        getImageData(x, y, w, h) {                        // the first call gets the picture, the one after it the empty result
          if (!cv.served) { cv.served = true; return { data: new Uint8ClampedArray(cv.bytes) }; }
          return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
        },
        putImageData(img) { cv.result = img.data; },
      };
    }
  }
  const sandbox = { console, HTMLCanvasElement: StubCanvas };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(hqxJsPath, 'utf8'), sandbox, { filename: 'hqx.js' });
  hqxRef = (algo, src, w, h) => {
    const cv = new StubCanvas(w, h, new Uint8Array(src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength)));
    sandbox.hqx(cv, fac(algo));
    return new Uint32Array(cv.result.buffer.slice(cv.result.byteOffset, cv.result.byteOffset + cv.result.byteLength));
  };
  console.log(`reference for hq3x and hq4x (opaque pictures): js-hqx, ${hqxJsPath}`);
} else {
  console.log(`js-hqx not found (${hqxJsPath}): hq3x and hq4x are not compared with it`);
}

// The JavaScript ports of hqx (scalepix's hq2x and js-hqx) read the red of a pixel from the bits that hold the blue of a canvas's 0xAABBGGRR, so their colour test sees red as
// blue; hqx's own C code does not (wasm/tools/hqx-compare.mjs checks this port against it).  They are given the pictures with the red and blue exchanged, and the results are exchanged back.
const swapRB = (p) => ((p & 0xff00ff00) | ((p & 0xff) << 16) | ((p >>> 16) & 0xff)) >>> 0;
const swapped = (rf) => (src, w, h) => rf(src.map(swapRB), w, h).map(swapRB);

function refFor(algo) {
  if (algo === 'hq3x' || algo === 'hq4x') return hqxRef ? swapped((src, w, h) => hqxRef(algo, src, w, h)) : null;
  if (algo === 'hq2x') return ref ? swapped((src, w, h) => ref(algo, src, w, h)) : null;
  if (algo === 'cleanedge') return null;          // no JavaScript to compare with: the original shader is the reference (scaler-gpu-check.js)
  if (algo === 'depixel') return depixelRef;
  if (algo === 'eagle') return eagleRef;
  if (algo === 'scale3x') return scale3xRef;
  if (algo in SAI_WHICH) return saiRef ? (src, w, h) => saiRef(SAI_WHICH[algo], src, w, h) : null;
  return ref ? (src, w, h) => ref(algo, src, w, h) : null;
}

// ---- pictures --------------------------------------------------------------------
function rnd() {                                          // xorshift32
  seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0;
  return seed / 4294967296;
}
const rgba = (r, g, b, a = 255) => (((a & 255) << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255)) >>> 0;
function palette(n, alpha) {
  const p = [];
  for (let i = 0; i < n; i++) p.push(rgba(rnd() * 256, rnd() * 256, rnd() * 256, alpha ? (rnd() < 0.5 ? 255 : Math.floor(rnd() * 256)) : 255));
  return p;
}
// pictures of few colours where neighbours often agree, the way pixel art does (blocky: in 2x2 cells)
function noise(w, h, colours, blocky) {
  const p = palette(colours, false), img = new Uint32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let c;
    if (blocky && ((x | y) & 1)) c = img[(y & ~1) * w + (x & ~1)];
    else if (x > 0 && rnd() < 0.5) c = img[y * w + x - 1];
    else if (y > 0 && rnd() < 0.5) c = img[(y - 1) * w + x];
    else c = p[Math.floor(rnd() * colours)];
    if (rnd() < 0.08) c = p[Math.floor(rnd() * colours)];
    img[y * w + x] = c;
  }
  return img;
}
// lines, rectangles and discs on a flat background, with or without a transparent background
function drawn(w, h, transparent) {
  const p = palette(8, false), img = new Uint32Array(w * h);
  img.fill(transparent ? 0 : p[0]);
  const put = (x, y, c) => { if (x >= 0 && y >= 0 && x < w && y < h) img[y * w + x] = c; };
  for (let k = 0; k < 14; k++) {
    const c = p[1 + Math.floor(rnd() * 7)], x0 = Math.floor(rnd() * w), y0 = Math.floor(rnd() * h);
    const kind = Math.floor(rnd() * 3);
    if (kind === 0) {                                     // line
      const x1 = Math.floor(rnd() * w), y1 = Math.floor(rnd() * h), n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
      for (let i = 0; i <= n; i++) put(Math.round(x0 + (x1 - x0) * i / n), Math.round(y0 + (y1 - y0) * i / n), c);
    } else if (kind === 1) {                              // rectangle
      const rw = 1 + Math.floor(rnd() * 12), rh = 1 + Math.floor(rnd() * 12);
      for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) put(x0 + x, y0 + y, c);
    } else {                                              // disc
      const r = 1 + Math.floor(rnd() * 7);
      for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r) put(x0 + x, y0 + y, c);
    }
  }
  if (transparent) for (let i = 0; i < w * h; i++) if (img[i] && rnd() < 0.05) img[i] = (img[i] & 0x00ffffff) | (Math.floor(rnd() * 256) << 24);   // some half-transparent pixels
  return img;
}
function gradient(w, h) {
  const img = new Uint32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) img[y * w + x] = rgba(x * 255 / w, y * 255 / h, (x + y) * 255 / (w + h));
  for (let i = 0; i < w * h; i++) if (rnd() < 0.03) img[i] = rgba(rnd() * 256, rnd() * 256, rnd() * 256);
  return img;
}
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
  const scale = Math.max(1, Math.round(w / MAXW));        // the dumps are the 320x200 screen enlarged with nearest pixels
  const ow = Math.floor(w / scale), oh = Math.floor(h / scale), img = new Uint32Array(ow * oh);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    const o = (y * scale) * stride + (x * scale) * bpp;
    img[y * ow + x] = rgba(px[o], px[o + 1], px[o + 2]);
  }
  return { w: ow, h: oh, img };
}

const pictures = [];
for (const [w, h] of [[320, 200], [97, 61], [64, 64], [33, 18], [8, 8], [5, 3], [1, 1], [2, 1], [1, 4]]) {
  pictures.push({ name: `noise 2 colours ${w}x${h}`, w, h, img: noise(w, h, 2, false) });
  pictures.push({ name: `blocky noise 4 colours ${w}x${h}`, w, h, img: noise(w, h, 4, true) });
  pictures.push({ name: `noise 16 colours ${w}x${h}`, w, h, img: noise(w, h, 16, false) });
  pictures.push({ name: `drawn ${w}x${h}`, w, h, img: drawn(w, h, false) });
  pictures.push({ name: `drawn with transparency ${w}x${h}`, w, h, img: drawn(w, h, true) });
}
pictures.push({ name: 'gradient 320x200', w: 320, h: 200, img: gradient(320, 200) });
pictures.push({ name: 'gradient 71x43', w: 71, h: 43, img: gradient(71, 43) });
let frames = 0;
if (fs.existsSync(framesDir)) {
  for (const f of fs.readdirSync(framesDir).filter((x) => x.endsWith('.png')).sort().slice(0, 24)) {
    const { w, h, img } = readPng(path.join(framesDir, f));
    pictures.push({ name: `game frame ${f} (${w}x${h})`, w, h, img });
    frames++;
  }
}
console.log(`${pictures.length} pictures (${frames} game frames)`);

// ---- comparison ------------------------------------------------------------------
let failures = 0, checks = 0;
const fail = (msg) => { failures++; console.log('FAIL', msg); };
for (const algo of Object.keys(ALGOS)) {
  let compared = 0, bad = 0;
  for (const pic of pictures) {
    const c = cScale(algo, pic.img, pic.w, pic.h);
    checks++;
    if (!c.ok) { if (algo === 'depixel' && (pic.w < 2 || pic.h < 2)) continue; fail(`${algo}: ${pic.name}: not supported`); continue; }
    if (!c.guardOk) fail(`${algo}: ${pic.name}: wrote beyond the output`);
    const rf = refFor(algo);
    if (!rf) continue;
    if ((algo in SAI_WHICH || algo === 'hq3x' || algo === 'hq4x') && pic.img.some((v) => (v >>> 24) !== 255)) continue;   // the originals know no alpha (js-hqx has its own)
    if (algo === 'depixel' && (pic.w < 2 || pic.h < 2)) continue;                    // no cells in a picture one pixel wide
    const r = rf(pic.img, pic.w, pic.h);
    compared++;
    let diffs = 0, first = -1;
    for (let i = 0; i < r.length; i++) if (r[i] !== c.out[i]) { if (first < 0) first = i; diffs++; }
    if (diffs) {
      bad++;
      const x = first % (fac(algo) * pic.w), y = Math.floor(first / (fac(algo) * pic.w));
      fail(`${algo}: ${pic.name}: ${diffs} of ${r.length} pixels differ (first at ${x},${y}: JavaScript ${r[first].toString(16)}, C ${c.out[first].toString(16)})`);
    }
  }
  if (compared) console.log(`${algo.padEnd(10)} ${compared - bad}/${compared} pictures identical to ${algo === 'eagle' || algo === 'scale3x' ? 'its definition' : (algo in SAI_WHICH) ? 'DOSBox' : (algo === 'hq3x' || algo === 'hq4x') ? 'js-hqx' : algo === 'depixel' ? 'depixel-js' : 'the JavaScript'}`);
}

// ---- depixel at other scales ---------------------------------------------------------------------
if (depixelRef) {
  for (const scale of [1, 3, 4]) {
    let bad = 0, n = 0;
    for (const pic of pictures.filter((p) => p.w >= 5 && p.w * p.h <= 97 * 61).slice(0, 9)) {
      new Uint32Array(S.HEAPU8.buffer, srcPtr, pic.w * pic.h).set(pic.img);
      const dst = new Uint32Array(S.HEAPU8.buffer, dstPtr, pic.w * pic.h * scale * scale);
      S._sc_depixel(srcPtr, pic.w, pic.h, scale, dstPtr);
      const mine = new Uint32Array(dst), r = depixelRef(pic.img, pic.w, pic.h, scale);
      n++; checks++;
      let diffs = 0;
      for (let i = 0; i < r.length; i++) if (r[i] !== mine[i]) diffs++;
      if (diffs) { bad++; fail(`depixel x${scale}: ${pic.name}: ${diffs} of ${r.length} pixels differ`); }
    }
    console.log(`depixel x${scale}  ${n - bad}/${n} pictures identical to depixel-js`);
  }
}

// ---- depixel through the page's slots: whole pictures only, and nothing when the picture is the same ----
{
  const pic = pictures.find((p) => p.w === MAXW && p.h === MAXH && p.name.startsWith('drawn ('))
    || pictures.find((p) => p.w === MAXW && p.h === MAXH);
  for (const [id, scale] of [[12, 2], [13, 4]]) {
    new Uint32Array(S.HEAPU8.buffer, S._wasm_scale_input(1), MAXW * MAXH).set(pic.img);
    const p1 = S._wasm_scale_run(1, id), got = new Uint32Array(new Uint32Array(S.HEAPU8.buffer, p1, scale * scale * MAXW * MAXH));
    new Uint32Array(S.HEAPU8.buffer, srcPtr, MAXW * MAXH).set(pic.img);
    S._sc_depixel(srcPtr, MAXW, MAXH, scale, dstPtr);
    const want = new Uint32Array(new Uint32Array(S.HEAPU8.buffer, dstPtr, scale * scale * MAXW * MAXH));
    const p2 = S._wasm_scale_run(1, id);
    checks += 2;
    if (S._wasm_scale_factor(id) !== scale) fail(`depixel x${scale}: wasm_scale_factor says ${S._wasm_scale_factor(id)}`);
    if (!got.every((v, i) => v === want[i])) fail(`depixel x${scale}: the slot's result differs from sc_depixel`);
    if (p2 !== p1) fail(`depixel x${scale}: an unchanged picture was not left alone`);
  }
  console.log('depixel 2x and 4x through the slots: same as sc_depixel, an unchanged picture is left alone');
}

// ---- the factor the page asks the module for ---------------------------------------------------
for (const algo of Object.keys(ALGOS)) {
  if (algo === 'depixel') continue;
  checks++;
  if (S._wasm_scale_factor(ALGOS[algo]) !== fac(algo)) fail(`${algo}: wasm_scale_factor says ${S._wasm_scale_factor(ALGOS[algo])}, not ${fac(algo)}`);
}

// ---- incremental: the page's slots work out only what changed since their last picture --------
function slotScale(slot, algo, img) {
  new Uint32Array(S.HEAPU8.buffer, S._wasm_scale_input(slot), MAXW * MAXH).set(img);
  const p = S._wasm_scale_run(slot, ALGOS[algo]);
  return p ? new Uint32Array(new Uint32Array(S.HEAPU8.buffer, p, fac(algo) * fac(algo) * MAXW * MAXH)) : null;
}
const baseFrames = pictures.filter((p) => p.w === MAXW && p.h === MAXH);
for (const algo of Object.keys(ALGOS).filter((a) => a !== 'depixel')) {
  let bad = 0, total = 0;
  for (const base of [baseFrames[0], baseFrames.find((p) => p.name.startsWith('drawn with')), baseFrames[baseFrames.length - 1]]) {
    if (!base) continue;
    let cur = new Uint32Array(base.img);
    for (let step = 0; step < 8; step++) {
      const next = new Uint32Array(cur);
      const rects = step === 0 ? 0 : 1 + Math.floor(rnd() * 3);
      for (let k = 0; k < rects; k++) {                  // changes anywhere, also at the edges and in the corners
        const rw = 1 + Math.floor(rnd() * 30), rh = 1 + Math.floor(rnd() * 20);
        const edge = Math.floor(rnd() * 5);
        const rx = edge === 1 ? 0 : edge === 2 ? MAXW - rw : Math.floor(rnd() * (MAXW - rw));
        const ry = edge === 3 ? 0 : edge === 4 ? MAXH - rh : Math.floor(rnd() * (MAXH - rh));
        const c = rgba(rnd() * 256, rnd() * 256, rnd() * 256);
        for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) next[(ry + y) * MAXW + rx + x] = rnd() < 0.8 ? c : cur[(ry + y) * MAXW + rx + x] ^ 0x00010203;
      }
      if (step === 5) next.fill(rgba(30, 60, 90));       // the whole picture at once
      const inc = slotScale(0, algo, next);
      const full = cScale(algo, next, MAXW, MAXH).out;
      total++; checks++;
      if (!inc || inc.length !== full.length || inc.some((v, i) => v !== full[i])) { bad++; fail(`${algo}: incremental result differs from a full one (${base.name}, step ${step})`); }
      cur = next;
    }
  }
  // two slots do not disturb each other, and a change of algorithm starts afresh
  const a = baseFrames[0].img, b = baseFrames[baseFrames.length - 1].img;
  slotScale(0, algo, a); slotScale(1, algo, b);
  const other = Object.keys(ALGOS).find((k) => k !== algo);
  slotScale(0, other, a);
  const again = slotScale(0, algo, a), fullA = cScale(algo, a, MAXW, MAXH).out, again1 = slotScale(1, algo, b), fullB = cScale(algo, b, MAXW, MAXH).out;
  checks++;
  if (!again.every((v, i) => v === fullA[i]) || !again1.every((v, i) => v === fullB[i])) fail(`${algo}: slots or algorithm changes disturb the result`);
  console.log(`${algo.padEnd(9)} incremental: ${total - bad}/${total} pictures identical to a full run`);
}

// ---- properties ------------------------------------------------------------------
for (const algo of Object.keys(ALGOS)) {
  for (const colour of [rgba(10, 200, 30), rgba(0, 0, 0, 0), rgba(255, 255, 255)]) {
    const flat = new Uint32Array(40 * 30).fill(colour);
    const c = cScale(algo, flat, 40, 30);
    checks++;
    if (!c.out.every((v) => v === colour)) fail(`${algo}: a flat picture of ${colour.toString(16)} does not stay flat`);
  }
}

// ---- time ------------------------------------------------------------------------
// every 320x200 picture the game drew (a mission's picture costs more than a title screen: more edges to look at)
const full = pictures.filter((p) => p.w === 320 && p.h === 200 && p.name.startsWith('game frame'));
const timed = full.length ? full : pictures.filter((p) => p.w === 320 && p.h === 200);
console.log(`time per 320x200 picture over ${timed.length} pictures (${full.length ? 'game frames' : 'test pictures'}), C in wasm under Node: mean / slowest`);
for (const algo of Object.keys(ALGOS)) {
  const times = [];
  for (const pic of timed) {
    new Uint32Array(S.HEAPU8.buffer, srcPtr, pic.w * pic.h).set(pic.img);
    S._sc_scale(ALGOS[algo], srcPtr, pic.w, pic.h, dstPtr);
    const n = 10, t0 = performance.now();
    for (let i = 0; i < n; i++) S._sc_scale(ALGOS[algo], srcPtr, pic.w, pic.h, dstPtr);
    times.push((performance.now() - t0) / n);
  }
  console.log(`  ${algo.padEnd(9)} ${(times.reduce((a, b) => a + b, 0) / times.length).toFixed(2)} / ${Math.max(...times).toFixed(2)} ms`);
}

console.log(failures ? `\n${failures} failures in ${checks} checks` : `\nall ${checks} checks passed`);
process.exit(failures ? 1 : 0);
