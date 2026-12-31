// The picture: the game's 320x200 screen (an 8-bit picture and its 6-bit VGA palette in the module's memory) enlarged and shown on every animation frame, by the
// 2D canvas or by WebGL, WebGL 2 or WebGPU, through the pixel-art scalers, scanlines, shape, widescreen filler, brightness and the frame rate counter, with the
// settings of the bar that choose all of that and the numpad shortcuts.
//
// What the module exports: wasm_get_fb and wasm_get_pal (required); wasm_scale_* and sc_depixel_* (the C scalers of native/scalers, built into the module);
// wasm_interp_* (optional: pictures between the game's own steps, and the sub-pixel scroll).

import { createGLRenderer } from './gl-renderer.js';
import { SCALER_IDS, SCALER_OUT, SCALER_OPTIONS, PICTURE_W, PICTURE_H } from './scaler-shaders.js';
import { EXTRA } from './scaler-extra.js';
import { packDepixelGraph } from './depixel-graph.js';
import { passDefinition, scalesOf, SCALE_CHOICES } from './scaler-passes.js';

/** `field`: the columns of the picture that move with the sub-pixel scroll, [left, width]. */
export function createVideo(core, { field = [0, PICTURE_W] } = {}) {
const { el, prefs } = core;
const W = PICTURE_W, H = PICTURE_H;
const [MAP_LEFT, MAP_WIDTH] = field;
let M = null;                 // the game's module (attach)
let fbPtr = 0, palPtr = 0;
const img = new ImageData(W, H);
const px = new Uint32Array(img.data.buffer);
const pal32 = new Uint32Array(256);
const ctx = el.canvas.getContext('2d', { alpha: false });

// How the picture is enlarged (the Scaling choice).  'pixel': the 320x200 canvas shown with nearest pixels.  'smooth': the
// browser enlarges it bilinearly.  'sharp': the picture is drawn with nearest pixels onto a canvas that is a whole multiple
// of 320x200, and the browser smooths that down to the window: skynettx/raptor's method (i_video.cpp, from Chocolate Doom).
//
// The pixel-art scalers (native/scalers/scalers.c: the algorithms of quadplay's scalepix, DOSBox's 2xSaI family, Eagle and
// Depixelizing Pixel Art) are 'sharp' with an enlargement by their own rules in front: the picture goes through the scaler, and
// the result (640x400 for the default Scale of 2x, up to 2560x1600 for 8x) is drawn with nearest pixels onto the canvas, which is a whole
// multiple of that size.  The numbers are those of the scalers' enum.
const SCALERS = {
  epx: 1, mmpx: 2, xbr: 3, xbra: 4, hq2x: 5, bilinear: 6, ubilinear: 7,
  eagle: 8, sai2x: 9, supersai: 10, supereagle: 11, depixel: 12,
  depixelmain: 12,                                                // the same, made on the page's own thread instead of in the worker
  cleanedge: 14, hq3x: 15, hq4x: 16,
  superxbr: 17, superxbr3: 18, xbrz: 19, scalefx: 20, scalefxhybrid: 21, omniscale: 23,
  sbbilinear: 24, sbsmooth: 25, sbsharp: 26, sbaa2x: 27, sbaa4x: 28, sblegacy: 29, sbaalegacy: 30,
  super2x: 31, ultra2x: 32, des2x: 33, bilinearplus: 34, bilinearplusgamma: 35, bicubic: 36, lanczos: 37,
  sabr: 38, reverseaa: 39, reverseaanr: 40, scale2xplus: 41, scalehq2x: 42, scalehq4x: 43, sal2x: 44, ddt: 45, rotsprite: 64, fastrotsprite: 65, hq2xsmart: 70, hq3xsmart: 71, hq4xsmart: 72,   // only as shaders (the GPU renderers): the 2D canvas shows the plain picture for them
  scale3x: 22,                                                    // in the module and as a shader
};
for (const x of EXTRA) Object.assign(SCALERS, x.ids);                // (the scalers of files of their own)
const inModule = (id) => id <= 16 || id === 22;                   // the scalers with these numbers exist in the module (the 2D canvas); the others only as shaders
const C_FACTOR = { hq3x: 3, hq4x: 4, scale3x: 3 };                            // how many times as large the result of a scaler of the module is (2 for the others, but the depixelizer)
// What a new browser gets: ScaleFX at 3x with fake scanlines at 100%.  A renderer that cannot run ScaleFX (it needs float textures) gets xBRZ instead, and
// the 2D canvas, which has neither, the plain pixels (see applyRenderer); the choices are only kept once made.  A phone or a tablet that was found not to keep up
// (judgeSpeed, below) gets EPX at 2x and 60 pictures a second from then on instead.
const mobile = matchMedia('(pointer: coarse)').matches;           // (a finger is its main pointer)
let lowPower = mobile && prefs.get('lowpower', '') === '1';
const DEFAULT_SCALING = lowPower ? 'epx' : 'scalefx', DEFAULT_SCALE = lowPower ? 2 : 3, DEFAULT_SCAN = 'fake100';
const FALLBACK_SCALING = ['xbrz', 'pixel'];
let defaultScaling = prefs.get('scaling', '') === '';
let scaling = prefs.get('scaling', DEFAULT_SCALING);
// the Scale dropdown: how many times as large as the picture the scaler makes its result (2x, 3x, 4x, 6x, 8x).  What the choice before it called
// 'Depixelizing Pixel Art, 4x' is now that scaler with a Scale of 4x.
let scalePick = Number(prefs.get('scale', String(DEFAULT_SCALE)));
if (!SCALE_CHOICES.includes(scalePick)) scalePick = DEFAULT_SCALE;
if (scaling === 'depixel4' || scaling === 'depixel4main') {
  scalePick = 4;
  scaling = scaling === 'depixel4' ? 'depixel' : 'depixelmain';
  prefs.set('scaling', scaling);
  prefs.set('scale', String(scalePick));
}
if (!['pixel', 'smooth', 'sharp', ...Object.keys(SCALERS)].includes(scaling)) scaling = DEFAULT_SCALING;
const srcCanvas = document.createElement('canvas');     // the plain 320x200 picture, for 'sharp'
srcCanvas.width = W; srcCanvas.height = H;
const srcCtx = srcCanvas.getContext('2d', { alpha: false });
const scaledCanvas = document.createElement('canvas');  // the picture after a pixel-art scaler, 640x400 (resized by scaleInto)
scaledCanvas.width = W * 2; scaledCanvas.height = H * 2;
const scaledCtx = scaledCanvas.getContext('2d', { alpha: false });
const hudScaledCanvas = document.createElement('canvas');   // the same for the information bar, with transparency
hudScaledCanvas.width = W * 2; hudScaledCanvas.height = H * 2;
const hudScaledCtx = hudScaledCanvas.getContext('2d');

// Depixelizing Pixel Art takes 100 to 300 ms a picture, which on this thread would stall the game, so it is made in a worker
// (depixel-worker.js, whose module tools/build-depixel.mjs builds) beside it.  The page then does not make its own pictures (the frame rate
// and the sub-pixel scroll have no effect): whenever the worker is free it is given the newest picture of the game, and what
// comes back is shown, a few pictures a second and a little behind the game.  If the worker cannot start, the page falls back to
// making them here, as the other scalers do ('failed').  'depixelmain' is the same scaler made here on purpose (to compare: the game
// and the page then wait for every picture).
const WORKER_SCALERS = new Set(['depixel']);
let dpWorker = null;
let dpState = 'none';                                   // 'none', 'loading', 'ready' or 'failed'
let dpBusy = false;                                     // a picture is on its way through the worker
let dpSeq = 0, dpSentSeq = 0, dpSentScale = 0;          // the number of the newest picture, and of the one (and its scale) given to the worker last
let dpSentGraph = false;                                // ... and whether it was asked for the graph only (the GPU renderers draw the rest)
let dpInflight = null;                                  // the picture the worker's graph is of, kept for the card to draw it from
let dpMainPic = null, dpMainK = 0;                      // the picture the GPU renderer last depixelized on the page's own thread (depixelmain)
let dpHave = false;                                     // scaledCanvas holds a result of the worker
const viaWorker = () => WORKER_SCALERS.has(scaling) && dpState !== 'failed' && typeof Worker === 'function';
let dpK = 2;                                            // the scale of the worker's last result

// Which scales (times as large as the picture) the scaler `name` can make with the renderer in use, and the one in use: the Scale choice when it
// can be made, else the nearest one that can (the smaller when two are as near).  The 2D canvas has the C scalers, which make 2x (and the depixelizer
// 2x to 4x in the worker, 2x and 4x on this thread); the GPU renderers have the shaders (scalesOf in scaler-passes.js) and make the depixelizer's
// picture at any size from its graph, when the card has float textures.
const WORKER_SCALES = [2, 3, 4], CPU_SCALES = [2, 4];
const isShaderScaler = (name) => !!(SCALER_IDS[name] || passDefinition(name));
function scalesFor(name) {
  const id = SCALERS[name];
  if (!id) return [];
  if (id === 12) {
    if (rend && rend.depixel) return SCALE_CHOICES;
    return WORKER_SCALERS.has(name) ? WORKER_SCALES : CPU_SCALES;
  }
  if (rend) return isShaderScaler(name) && rend.supports(name) ? scalesOf(name) : [];
  if (!inModule(id)) return [];
  // the 2D canvas: what the module makes (2x, 3x for hq3x and Scale3x, 4x for hq4x), and for those of 3x or more twice that too: the result is the same pixels,
  // each drawn twice as large (the canvas of the sharp step is then a multiple of 6 or 8 times the picture, see updateScaling), as the GPU renderers do with `double2`
  return SCALER_OUT[name] >= 3 ? scalesOf(name) : [C_FACTOR[name] || 2];
}
function effScale() {
  const have = scalesFor(scaling);
  let best = have[0] || scalePick;
  for (const s of have) if (Math.abs(s - scalePick) < Math.abs(best - scalePick)) best = s;
  return best;
}
const cpuId = (id, scale) => (id === 12 && scale === 4 ? 13 : id);      // the C scaler for the depixelizer at 2x / 4x

// The renderer (a dropdown): 'canvas2d' draws with the 2D canvas (the code in paintIndexed); 'webgl', 'webgl2' and 'webgpu' draw on a canvas
// of their own over it (gl-renderer.js, gpu-renderer.js), do the pixel-art scalers in shaders (scaler-shaders.js) and make the frame
// from a list of draws that paintGpu builds.  `rend` is the active one (null for the 2D canvas); `renderers` keeps the ones made.
const RENDERERS = ['canvas2d', 'webgl', 'webgl2', 'webgpu'];
const RENDER_CHAIN = ['webgpu', 'webgl2', 'webgl', 'canvas2d'];   // the best first; what a renderer that cannot start falls back to, in this order
let rendPick = prefs.get('renderer.pick', '');                  // what the player chose ('' = nothing yet: then it is the best the browser has)
let rendName = RENDERERS.includes(rendPick) ? rendPick : RENDER_CHAIN[0];
let rend = null;
const renderers = new Map();
let lastGpuFrame = null;                                // what paintGpu drew last (a result of the depixelizer's worker redraws it)

// Scanlines (a dropdown).  'off'.  'crt': a dark gap in the lower part of every row of the game's picture, drawn over the canvas
// (which is a whole multiple of 200 rows, so the rows line up) after everything else.  'fakeNN': every other row of the screen
// black at NN % as a mask over whatever is shown, and 'grilleNN': the same with the red, green and blue stripes of an aperture
// grille as well; both are an overlay at the resolution of the screen (updateScanMask), nothing is drawn into the picture.
const SCAN_MODES = ['off', 'crt', 'fake50', 'fake75', 'fake100', 'grille50', 'grille75', 'grille100'];
let scanMode = prefs.get('scanlines', DEFAULT_SCAN);
if (scanMode === '1') scanMode = 'crt';                  // the old on/off button
if (!SCAN_MODES.includes(scanMode)) scanMode = DEFAULT_SCAN;

// The effects (a dropdown; effect-shaders.js): SameBoy's screen effects CRT, Flat CRT, LCD and Monochrome LCD, which draw the screen one pixel of it at a time, for
// the GPU renderers.  'off', or 'crt', 'flatcrt', 'lcd', 'monolcd': drawn on top of the scaler and the scanlines (the effect sees what the scaler made, and the scanlines
// are still drawn over it; with a browser filter for the scaler it sees the plain 320x200 picture, as SameBoy's own effects do).  (An early version also had them instead of
// the scaler, and kept 'over-crt' and so on for these: such a choice is read as the plain name.)
const EFFECT_VALUES = ['off', 'crt', 'flatcrt', 'lcd', 'monolcd', 'zfast', 'dotmask', 'phosphor', 'tv', 'tvzero', 'bevel', 'retro', 'bead', 'rgbprinter', 'neon', 'emboss', 'kuwahara', 'fxaafx', 'fsrfx', 'grayscale', 'gbgreen', 'sgbgreen'];
let effectChoice = (prefs.get('effect', 'off') || 'off').replace(/^over-/, '');
if (!EFFECT_VALUES.includes(effectChoice)) effectChoice = 'off';
const effectUsable = () => effectChoice !== 'off' && !!rend && rend.effects.includes(effectChoice);     // (a renderer that cannot run it draws without it)
const scanPatterns = new Map();                         // rows of canvas per row of the picture -> a pattern for fillStyle
const maskPatterns = new Map();                         // 'fake50', ... -> the repeating tile of the screen-resolution overlay
let maskDrawn = '';                                     // which mode and size the overlay shows (it is only drawn when that changes)

// Frame rate: 0 draws what the game presents (23.3 fps in a mission); otherwise the pictures in between are drawn too, with
// every object at a place between its old and its new position (the module's frame interpolation), at most this many a second.
// The FPS counter: 'off', 'bar' (in the game bar) or the corner of the picture (tl, tr, bl, br); in the bar until the player chooses.
let fpsCorner = prefs.get('fpscorner', 'bar');
if (!['off', 'bar', 'tl', 'tr', 'bl', 'br'].includes(fpsCorner)) fpsCorner = 'bar';
let smoothFps = Number(prefs.get('smooth', lowPower ? '60' : '1000'));
if (![0, 60, 120, 1000].includes(smoothFps)) smoothFps = 1000;
let nextDraw = 0, drawn = 0;               // nextDraw: when the next smooth picture is due (frameLoop); drawn: pictures drawn since the last statistics update (the depixelizer worker's, for the frame rate readout)
// Sub-pixel scroll: the ground moves a whole game pixel per step, so the playfield is also moved by the fraction in between, which
// needs a canvas finer than 320x200 (a whole multiple of it).  The information bar, and whatever does not move down with the ground
// (the player's ship above all, which would jiggle), are a layer of their own that stays where it is (platform/interp.c).
let subpixel = prefs.get('subpixel', '1') === '1';
const hudCanvas = document.createElement('canvas');     // that layer of the last picture, transparent where nothing was drawn
hudCanvas.width = W; hudCanvas.height = H;
const hudCtx = hudCanvas.getContext('2d');
const hudImg = new ImageData(W, H);
const hud32 = new Uint32Array(hudImg.data.buffer);
let hudKey = '';                            // which state of the layer and which palette hudCanvas shows
const barCanvas = document.createElement('canvas');     // the layer with the CRT scanlines in it, as big as the canvas (see paintIndexed)
const barCtx = barCanvas.getContext('2d');
let barKey = '';                            // what barCanvas shows

// Widescreen (a checkbox-style button): a 16:9 stage with the picture in the middle and a blurred copy of it behind, as in raptor-web.
let wide = prefs.get('wide', '0') === '1';
const backdropCtx = el.backdrop.getContext('2d', { alpha: false });

// ---- video: scan the emulated VGA memory out on every animation frame ----------------------
// The game produces a new picture a few dozen times a second but the display
// refreshes at 60-240 Hz, so most animation frames find the same VGA contents:
// those are detected with a cheap hash and not converted and uploaded again.
let lastHash = -1;
function screenHash(mem) {
  let h = 2166136261;
  if ((fbPtr & 3) === 0) {
    const words = new Uint32Array(mem.buffer, fbPtr, W * H / 4);
    for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words[i], 16777619);
  } else {
    for (let i = 0; i < W * H; i += 3) h = Math.imul(h ^ mem[fbPtr + i], 16777619);
  }
  for (let i = 0; i < 768; i++) h = Math.imul(h ^ mem[palPtr + i], 16777619);
  return h >>> 0;
}

function drawFrame(force = false) {
  const mem = M.HEAPU8;                       // re-read: memory growth replaces the buffer
  const hash = screenHash(mem);
  if (!force && hash === lastHash) return;
  lastHash = hash;
  paintIndexed(fbPtr);
}

// Puts a 320x200 picture of palette indexes (at `ptr` in the module's memory) on the screen with the current palette.
//
// `layer` (from the frame interpolation, with sub-pixel scroll on) makes it a picture in layers: the playfield part of the
// picture is moved down by `layer.shift` of a game pixel and the layer that stays (the information bar and what does not move with
// the ground: `layer.hud`, where `layer.mask` is set, indexes into the same palette) is put over it, unmoved.
function paintIndexed(ptr, layer = null) {
  const mem = M.HEAPU8;
  const remote = viaWorker();                                       // depixelizing in the worker: the page only hands it the pictures
  const scale = effScale();                                         // times as large as the picture the scaler's result is
  const gpuScaler = rend && isShaderScaler(scaling) && SCALERS[scaling] !== 12 && rend.supports(scaling) ? scaling : '';   // a pixel-art scaler that the GPU renderer does in a shader
  const extAlgo = rend && !remote && SCALERS[scaling] === 12 ? cpuId(12, scale) : 0;   // the depixelizer on this thread, for the GPU renderer
  const algo = (!rend && !remote && M._wasm_scale_run && cpuId(SCALERS[scaling], scale)) || 0;     // the pixel-art scaler in use on this thread, if any
  let sig = 0;
  for (let i = 0; i < 256; i++) {
    const o = palPtr + i * 3;
    const r = mem[o] & 63, g = mem[o + 1] & 63, b = mem[o + 2] & 63;
    pal32[i] = 0xff000000 | (((b << 2) | (b >> 4)) << 16) | (((g << 2) | (g >> 4)) << 8) | ((r << 2) | (r >> 4));
    sig = Math.imul(sig ^ pal32[i], 16777619);
  }
  for (let i = 0; i < W * H; i++) px[i] = pal32[mem[ptr + i]];
  if (remote) {
    layer = null;                                                   // (frameLoop makes no layered pictures for the worker)
    dpSeq++;                                                        // px is the newest picture
    startDepixelWorker();
    submitDepixel();
  } else {
    dpHave = false;
    if (dpWorker) stopDepixelWorker();
  }
  const big = el.canvas.width !== W || el.canvas.height !== H;       // a whole multiple of 320x200 (see updateScaling)
  if (layer) {
    const key = `${layer.serial}:${sig}:${algo}:${rend ? rend.kind + extAlgo : ''}:${scale}`;
    if (big && key !== hudKey) {                                    // converted (and scaled) only when it has changed
      for (let i = 0; i < W * H; i++) hud32[i] = mem[layer.mask + i] ? pal32[mem[layer.hud + i]] : 0;
      hudCtx.putImageData(hudImg, 0, 0);
      if (algo) scaleInto(hud32, 1, algo, hudScaledCtx);
      if (rend) {
        rend.setHud(hud32);
        if (extAlgo) {                                              // the depixelizer on this thread, for the GPU renderer
          const k = scale, ptr = M._wasm_scale_input(1);
          new Uint32Array(M.HEAPU8.buffer, ptr, W * H).set(hud32);
          const g = rend.depixel && M._sc_depixel_graph ? packDepixelGraph(M, ptr) : null;
          if (g) {                                                  // the graph here, the card draws the bar
            rend.depixelRender(hud32, g, k, 'extHud');
          } else {                                                  // the whole of it here, and the result goes to the card as a picture
            const out = M._wasm_scale_run(1, extAlgo);
            if (out) rend.setExternalHud(new Uint8Array(M.HEAPU8.buffer, out, W * k * H * k * 4), k);
          }
        }
      }
      hudKey = key;
    } else if (!big) {                                              // cannot move the playfield by a fraction: the bar goes into the picture
      for (let i = 0; i < W * H; i++) if (mem[layer.mask + i]) px[i] = pal32[mem[layer.hud + i]];
    }
  }
  if (rend) {
    if (big || wide) srcCtx.putImageData(img, 0, 0);
    paintGpu(big, layer, gpuScaler, remote, extAlgo, scale);
    if (wide) {                                                     // the blurred sides
      backdropCtx.drawImage(srcCanvas, 0, 0, el.backdrop.width, el.backdrop.height);
      if (layer && big) backdropCtx.drawImage(hudCanvas, 0, 0, el.backdrop.width, el.backdrop.height);
    }
    return;
  }
  if (big || wide) srcCtx.putImageData(img, 0, 0);
  if (big) {
    const cw = el.canvas.width, ch = el.canvas.height, kx = cw / W, ky = ch / H;
    let top = srcCanvas, bar = hudCanvas;                           // what is drawn: the picture and the bar, scaled or not
    if (algo && scaleInto(px, 0, algo, scaledCtx)) { top = scaledCanvas; bar = hudScaledCanvas; }
    else if (remote && dpHave) top = scaledCanvas;                  // the last picture of the worker (the plain one until the first comes)
    const k = top.width / W;                                        // pixels of `top` for a pixel of the game's picture
    ctx.imageSmoothingEnabled = scaling === 'smooth';             // 'smooth' enlarges bilinearly, the others with nearest pixels
    ctx.drawImage(top, 0, 0, cw, ch);
    if (layer) {
      // the playfield again, lower by the fraction (the first rows keep the picture drawn above; the last ones fall off)
      const off = Math.round(layer.shift * ky), px0 = MAP_LEFT * kx, pw = MAP_WIDTH * kx;
      if (off > 0) ctx.drawImage(top, MAP_LEFT * k, 0, MAP_WIDTH * k, H * k, px0, off, pw, ch);
      if (scanMode === 'crt') {
        // The CRT scanlines move down with the ground: the eye follows scrolling ground, and lines fixed to the screen then
        // slide over the retina and are averaged away (they were "lost"), while lines that go with the ground stay put on it.
        // With the sub-pixel scroll the ground itself moves by the fraction `off` and they move with it, so every row of the game's
        // picture keeps its own gap, as on the monitor the game was made for.  Without it the ground steps by whole rows and
        // the lines glide with its average movement (`phase`), a little out of step with the rows in between.  The sides, the
        // rows the moved lines leave at the top and the information bar keep lines that stay where they are.
        const moff = Math.round(layer.phase * ky);
        ctx.fillStyle = scanPattern(ky);
        ctx.fillRect(0, 0, px0, ch);
        ctx.fillRect(px0 + pw, 0, cw - px0 - pw, ch);
        if (moff > 0) ctx.fillRect(px0, 0, pw, moff);
        ctx.save();
        ctx.translate(0, moff);                                     // the pattern moves with the origin
        ctx.fillRect(px0, 0, pw, ch - moff);
        ctx.restore();
        const bk = `${hudKey}:${cw}x${ch}:${scaling}`;              // given its lines only when it has changed
        if (bk !== barKey) {
          if (barCanvas.width !== cw || barCanvas.height !== ch) { barCanvas.width = cw; barCanvas.height = ch; }
          barCtx.clearRect(0, 0, cw, ch);
          barCtx.imageSmoothingEnabled = scaling === 'smooth';
          barCtx.drawImage(bar, 0, 0, cw, ch);
          barCtx.globalCompositeOperation = 'source-atop';           // only where the bar has something
          barCtx.fillStyle = scanPattern(ky);
          barCtx.fillRect(0, 0, cw, ch);
          barCtx.globalCompositeOperation = 'source-over';
          barKey = bk;
        }
        ctx.drawImage(barCanvas, 0, 0);
      } else {
        ctx.drawImage(bar, 0, 0, cw, ch);
      }
    } else if (scanMode === 'crt') {
      ctx.fillStyle = scanPattern(ky);
      ctx.fillRect(0, 0, cw, ch);
    }
  } else {
    ctx.putImageData(img, 0, 0);
  }
  if (wide) {                                                       // the blurred sides
    backdropCtx.drawImage(srcCanvas, 0, 0, el.backdrop.width, el.backdrop.height);
    if (layer && big) backdropCtx.drawImage(hudCanvas, 0, 0, el.backdrop.width, el.backdrop.height);
  }
}

// Enlarges the 320x200 `pixels` (0xAABBGGRR) with the pixel-art scaler `algo` in the module (slot 0 for the picture, 1 for the bar,
// which keeps its result until the next call) and puts the result (2x, or 4x for the 4x depixelizer) on the canvas behind `cctx`.
function scaleInto(pixels, slot, algo, cctx) {
  const buf = M.HEAPU8.buffer;                                      // re-read: memory growth replaces it
  new Uint32Array(buf, M._wasm_scale_input(slot), W * H).set(pixels);
  const out = M._wasm_scale_run(slot, algo);
  if (!out) return false;
  const k = M._wasm_scale_factor ? M._wasm_scale_factor(algo) : 2, cv = cctx.canvas;
  if (cv.width !== W * k || cv.height !== H * k) { cv.width = W * k; cv.height = H * k; }
  cctx.putImageData(new ImageData(new Uint8ClampedArray(buf, out, W * k * H * k * 4), W * k, H * k), 0, 0);
  return true;
}

// The frame for the GPU renderer: the same pictures as the 2D code above puts together, as a list of draws (rectangles in pixels of the
// canvas, parts of a texture in 0..1) that the renderer carries out: the picture, the playfield again lower by the sub-pixel scroll, the
// CRT scanlines (black with the alpha of the row, the playfield's own moving with it) and the information bar.
function paintGpu(big, layer, gpuScaler, remote, extAlgo, scale) {
  const cw = el.canvas.width, ch = el.canvas.height;
  let top = 'src';
  if (!(remote && dpHave)) rend.setPicture(px);                      // (the worker's result is what is shown, once there is one)
  if (!gpuScaler) {
    if (remote && dpHave) {
      top = 'ext';
    } else if (extAlgo && rend.depixel && M._sc_depixel_graph) {
      // the depixelizer on this thread, the card drawing the result: the graph stages here (and only for a picture it has not drawn yet)
      const k = scale;
      let same = dpMainPic && dpMainK === k;
      for (let i = 0; same && i < px.length; i++) if (px[i] !== dpMainPic[i]) same = false;
      if (!same) {
        const ptr = M._wasm_scale_input(0);
        new Uint32Array(M.HEAPU8.buffer, ptr, W * H).set(px);
        const g = packDepixelGraph(M, ptr);
        if (g && rend.depixelRender(px, g, k)) { dpMainPic = px.slice(); dpMainK = k; }
      }
      if (dpMainPic) top = 'ext';
    } else if (extAlgo) {
      new Uint32Array(M.HEAPU8.buffer, M._wasm_scale_input(0), W * H).set(px);
      const out = M._wasm_scale_run(0, extAlgo), k = scale;
      if (out) {
        rend.setExternal(new Uint8Array(M.HEAPU8.buffer, out, W * k * H * k * 4), k);
        top = 'ext';
      }
    }
  }
  const draws = [];
  const full = [0, 0, cw, ch], all = [0, 0, 1, 1];
  draws.push({ mode: 0, tex: 'pic', dst: full, src: all });
  if (big) {
    const kx = cw / W, ky = ch / H;
    if (layer) {
      const off = Math.round(layer.shift * ky), px0 = MAP_LEFT * kx, pw = MAP_WIDTH * kx;
      if (off > 0) {
        draws.push({ mode: 0, tex: 'pic', dst: [px0, off, px0 + pw, off + ch], src: [MAP_LEFT / W, 0, (MAP_LEFT + MAP_WIDTH) / W, 1], scissor: [px0, off, pw, ch - off] });
      }
      if (scanMode === 'crt') {
        const moff = Math.round(layer.phase * ky);                  // see the 2D code for why the lines move with the ground
        const lines = (rect, origin) => draws.push({ mode: 2, tex: 'pic', dst: full, src: all, scissor: rect, crt: { origin, ky } });
        lines([0, 0, px0, ch], 0);
        lines([px0 + pw, 0, cw - px0 - pw, ch], 0);
        if (moff > 0) lines([px0, 0, pw, moff], 0);
        lines([px0, moff, pw, ch - moff], moff);
        draws.push({ mode: 1, tex: 'bar', dst: full, src: all, crt: { origin: 0, ky } });
      } else {
        draws.push({ mode: 1, tex: 'bar', dst: full, src: all });
      }
    } else if (scanMode === 'crt') {
      draws.push({ mode: 2, tex: 'pic', dst: full, src: all, crt: { origin: 0, ky } });
    }
  }
  // an effect draws the frame on the screen: one pixel of the canvas for each pixel of the screen (the box of the picture in device pixels), looking at the frame
  // as cells of the picture's own pixels: 320x200, or what the scaler made of them
  let effect = null;
  if (effectUsable()) {
    const r = el.canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, k = top === 'ext' || gpuScaler ? scale : 1;
    // avg: with the sub-pixel scroll the playfield is a fraction of a pixel lower, which a cell sees only as the mean of the rows across it (not with CRT scanlines in the frame: they would be averaged away)
    effect = { name: effectChoice, lw: W * k, lh: H * k, ow: Math.max(1, Math.round(r.width * dpr)), oh: Math.max(1, Math.round(r.height * dpr)), avg: !!(big && layer && scanMode !== 'crt') };
  }
  lastGpuFrame = { cw, ch, algo: gpuScaler, scale, top, smooth: scaling === 'smooth', draws, effect };
  rend.draw(lastGpuFrame);
}

// ---- the depixelizing worker -----------------------------------------------------------------------------------------------
function startDepixelWorker() {
  if (dpWorker || dpState === 'failed') return;
  try {
    dpWorker = new Worker(new URL('./depixel-worker.js', import.meta.url));
  } catch (e) {
    failDepixelWorker(e);
    return;
  }
  dpState = 'loading';
  dpWorker.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'ready') { dpState = 'ready'; submitDepixel(); return; }
    if (m.type === 'graph') {                                       // the graph stages are done: the card draws the picture from it
      dpBusy = false;
      if (viaWorker() && rend && rend.depixel && dpInflight && dpInflight.seq === m.seq) {
        const g = { sim: new Uint8Array(m.sim), nodeA: new Float32Array(m.nodeA), nodeB: new Float32Array(m.nodeB) };
        if (rend.depixelRender(dpInflight.pic, g, m.scale)) {
          dpHave = true;
          dpK = m.scale;
          drawn++;
          if (lastGpuFrame) {
            lastGpuFrame.top = 'ext';
            lastGpuFrame.algo = '';
            if (lastGpuFrame.effect) { lastGpuFrame.effect.lw = W * dpK; lastGpuFrame.effect.lh = H * dpK; }
            rend.draw(lastGpuFrame);
          }
        }
      }
      submitDepixel();
      return;
    }
    dpBusy = false;
    if (m.type === 'error') { failDepixelWorker(m.message); return; }
    if (viaWorker()) {                                              // (not if the choice was changed while it worked)
      const k = m.scale;
      dpHave = true;
      dpK = k;
      drawn++;
      if (rend) {                                                   // the GPU renderer takes it as a texture and draws the frame again
        rend.setExternal(new Uint8Array(m.out), k);
        if (lastGpuFrame) { lastGpuFrame.top = 'ext'; lastGpuFrame.algo = ''; rend.draw(lastGpuFrame); }
      } else {
        if (scaledCanvas.width !== W * k || scaledCanvas.height !== H * k) { scaledCanvas.width = W * k; scaledCanvas.height = H * k; }
        scaledCtx.putImageData(new ImageData(new Uint8ClampedArray(m.out), W * k, H * k), 0, 0);
        presentScaled();
      }
    }
    submitDepixel();                                                // the game has gone on meanwhile: the newest picture now
  };
  dpWorker.onerror = (e) => failDepixelWorker((e && e.message) || 'the worker did not start');
}

function stopDepixelWorker() {
  if (dpWorker) dpWorker.terminate();
  dpWorker = null;
  if (dpState !== 'failed') dpState = 'none';
  dpBusy = false;
  dpSentSeq = dpSentScale = 0;
  dpSentGraph = false;
  dpInflight = null;
}

function failDepixelWorker(why) {
  stopDepixelWorker();
  dpState = 'failed';
  core.log(`depixelizing in a worker is not available (${why}): it is made on the page's own thread, which slows the game down`, true);
  if (M && fbPtr) updateScaling(true);                              // draw again, now the way the other scalers do
}

// Gives the worker the newest picture (the one in `px`) when it is free and has not had it yet.
function submitDepixel() {
  if (dpBusy || dpState !== 'ready' || !dpSeq || !viaWorker()) return;
  const scale = effScale(), graph = !!(rend && rend.depixel);        // with a GPU renderer only the graph is made here, the card draws the rest
  if (dpSentSeq === dpSeq && dpSentScale === scale && dpSentGraph === graph) return;   // it has this one (or its result has been shown)
  const copy = px.slice().buffer;
  dpInflight = graph ? { seq: dpSeq, pic: px.slice() } : null;
  dpSentSeq = dpSeq;
  dpSentScale = scale;
  dpSentGraph = graph;
  dpBusy = true;
  dpWorker.postMessage({ seq: dpSeq, scale, pixels: copy, graph }, [copy]);
}

// Shows the worker's latest result at once (it came between two pictures of the game).
function presentScaled() {
  const cw = el.canvas.width, ch = el.canvas.height;
  if (cw === W && ch === H) return;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(scaledCanvas, 0, 0, cw, ch);
  if (scanMode === 'crt') {
    ctx.fillStyle = scanPattern(ch / H);
    ctx.fillRect(0, 0, cw, ch);
  }
}

// A pattern one pixel wide and `ky` rows high that darkens the lower part of a row of the picture: nothing in the upper
// half, then more and more towards the gap between two rows.
function scanPattern(ky) {
  let pat = scanPatterns.get(ky);
  if (!pat) {
    const c = document.createElement('canvas');
    c.width = 1; c.height = ky;
    const cc = c.getContext('2d');
    for (let r = 0; r < ky; r++) {
      const x = Math.min(1, Math.max(0, ((r + 0.5) / ky - 0.35) / 0.65));
      cc.fillStyle = `rgba(0,0,0,${(0.6 * x * x * (3 - 2 * x)).toFixed(3)})`;
      cc.fillRect(0, r, 1, 1);
    }
    pat = ctx.createPattern(c, 'repeat');
    scanPatterns.set(ky, pat);
  }
  return pat;
}

// Does the canvas have to be a whole multiple of 320x200?  For 'sharp' scaling and the pixel-art scalers, for scanlines, and to
// move the playfield by fractions of a pixel.
const wantsBig = () => scaling === 'sharp' || !!SCALERS[scaling] || scanMode === 'crt' || (smoothFps > 0 && subpixel);

// The size of the canvas follows the scaling choice: 320x200, or (for 'sharp', the pixel-art scalers, scanlines and the sub-pixel
// scroll) the next whole multiple of 320x200 above the size the picture has on the screen, in device pixels (each direction on
// its own, as skynettx/raptor does; a multiple of the scaler's Scale: 2, 3, 4, 6 or 8, up to 12 times 320 wide and 20 times 200 high or the
// nearest multiple of the Scale below that).  The sub-pixel scroll and the scanlines need at least 4 rows of canvas for each row of the picture.
function updateScaling(force = false) {
  let w = W, h = H;
  if (wantsBig()) {
    const r = el.canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const s = scalesFor(scaling).length ? effScale() : 1;        // a pixel-art scaler's result must fit a whole number of times
    const quarter = scanMode === 'crt' || (smoothFps > 0 && subpixel) ? 4 : 1;   // at least quarters of a row for the scroll and the scanlines
    const minKy = Math.ceil(quarter / s) * s;
    const capX = Math.floor(12 / s) * s || s, capY = Math.floor(20 / s) * s || s;
    const kx = Math.min(capX, Math.max(s, Math.ceil((r.width * dpr) / W / s - 1e-6) * s));
    const ky = Math.min(capY, Math.max(minKy, Math.ceil((r.height * dpr) / H / s - 1e-6) * s));
    w = W * kx;
    h = H * ky;
  }
  if (force || el.canvas.width !== w || el.canvas.height !== h) {
    el.canvas.width = w;                                // resizing clears the canvas: draw again at once
    el.canvas.height = h;
    lastHash = -1;
    if (M && fbPtr) drawFrame(true);
  }
}

let statT = 0, frames = 0;                                 // the start of the second being counted, and the frames of the page in it
// The rate of the screen, from the gaps between the timestamps of the animation frames (the 10th percentile of the last 120, the best of the last
// eight readings: a page that is busy for a while only makes frames late), said in the name of the display-rate choice of the Frame rate
// dropdown, as the other choices say theirs.  Below 25 a second it is not believed.
const refreshGaps = [], hzSeen = [];
let lastRafT = 0, gapCount = 0, shownHz = 0;
// the timestamps wobble a little (147 for a 144 Hz screen): a reading within 3% of a rate that screens have is that rate
const COMMON_HZ = [24, 25, 30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 180, 240, 360];
const snapHz = (hz) => {
  const c = COMMON_HZ.reduce((best, r) => (Math.abs(r - hz) < Math.abs(best - hz) ? r : best));
  return Math.abs(c - hz) / c <= 0.03 ? c : hz;
};
function noteRefresh(t) {
  const gap = t - lastRafT;
  lastRafT = t;
  if (!(gap > 0 && gap < 100)) return;
  refreshGaps.push(gap);
  if (refreshGaps.length > 120) refreshGaps.shift();
  if (++gapCount % 60 || refreshGaps.length < 60) return;
  const sorted = [...refreshGaps].sort((a, b) => a - b);
  hzSeen.push(Math.round(1000 / sorted[sorted.length / 10 | 0]));       // the 10th percentile: a frame can come late, never before the screen's own beat
  if (hzSeen.length > 8) hzSeen.shift();
  const hz = snapHz(Math.max(...hzSeen));                               // and the best of the last few readings: a busy page only reads low
  if (hz < 25 || hz === shownHz) return;
  shownHz = hz;
  const opt = [...el.smooth.options].find((o) => o.value === '1000');
  if (opt) opt.textContent = `Smooth (display rate, ${hz} fps)`;
}
// A phone or a tablet that cannot keep the display's rate falls back to lighter settings: EPX at 2x and 60 pictures a second, for whichever of the three the
// player has not chosen themselves.  Only a mission says how fast the device is (elsewhere there is little to draw): a second counts when the game took steps in
// it.  The first two of a mission are let pass (loading, shaders), then four in a row under 85% of the screen's rate (60 at least) are enough.  Kept.
let lastStep = 0, missionSeconds = 0, slowSeconds = 0;
function judgeSpeed(seconds) {
  if (!mobile || lowPower || smoothFps !== 1000 || document.hidden || viaWorker() || !M._wasm_interp_info) return;
  const step = M._wasm_interp_info(0), flying = step !== lastStep;           // (the steps recorded: missions only, and not while a dialog is up)
  lastStep = step;
  if (!flying) { missionSeconds = slowSeconds = 0; return; }
  if (++missionSeconds <= 2) return;
  slowSeconds = frames / seconds < Math.max(shownHz, 60) * 0.85 ? slowSeconds + 1 : 0;
  if (slowSeconds >= 4) fallBack();
}
function fallBack() {
  const open = (key) => prefs.get(key, '') === '';        // (not chosen by the player)
  if (!open('scaling') && !open('scale') && !open('smooth')) return;
  lowPower = true;
  prefs.set('lowpower', '1');
  if (open('scaling')) scaling = 'epx';
  if (open('scale')) scalePick = 2;
  if (open('smooth')) smoothFps = 60;
  el.smooth.value = String(smoothFps);
  applyScaling();
  applySubpixel();
  core.toast('This device could not keep up: lighter picture settings are on (Settings, Video)', 6000);
}
let paintMs = 0;                                          // how long a smooth picture takes to make and show (smoothed)
let interpFailed = 0;                                      // redraws that trapped (see frameLoop)
function frameLoop(t) {
  if (!M) return;
  const t0 = performance.now();
  if (core.running) requestAnimationFrame(frameLoop);
  noteRefresh(t);
  if (smoothFps && !viaWorker() && M._wasm_interp_render) {
    // in a mission: a picture between the last two steps of the game, at most smoothFps a second; elsewhere the screen as it is.
    // The limit is kept as an average: every frame that goes on uses up one interval (1000 / smoothFps ms) of a budget, nextDraw, and a frame
    // that comes before it is due is skipped.  On a 144 Hz screen 60 a second is therefore frames of two and of three refreshes in turn
    // (60 on average, never more); a single "wait this long since the last one" gave 72, every second refresh.  One millisecond of slack,
    // because the timestamps of the animation frames wobble by about that.  And not so often that making the pictures takes more than
    // two thirds of the page's time (the game runs on it as well): a slow pixel-art scaler gives fewer pictures a second instead of a slower
    // game; that is the second line below.
    if (t < nextDraw - 1) return;
    nextDraw = Math.max(nextDraw + 1000 / smoothFps, t);       // (never behind by more than the frame itself: after a stall there is no burst to catch up)
    let p = 0;
    const sp = M.stackSave ? M.stackSave() : 0;
    try {
      p = M._wasm_interp_render(performance.now());
      if (p) {
        const hud = M._wasm_interp_hud();                   // set when the picture is in layers (sub-pixel scroll)
        paintIndexed(p, hud ? { hud, mask: M._wasm_interp_mask(), shift: M._wasm_interp_shift(), phase: M._wasm_interp_phase(), serial: M._wasm_interp_layer() } : null);
        paintMs += (performance.now() - t0 - paintMs) * 0.2;
        lastHash = -1; drawn++;
        nextDraw = Math.max(nextDraw, t + paintMs * 1.5);
      }
    } catch (e) {
      // A trap in the redraw must not leave the game drawing into the redraw's buffers (it would stay black): give them back
      // and go on with the screen as the game has it.
      if (M.stackRestore) M.stackRestore(sp);
      M._wasm_interp_recover();
      p = 0; lastHash = -1;
      if (!interpFailed++) core.log(`frame interpolation stopped a picture: ${(e && e.message) || e}`, true);
    }
    if (!p) drawFrame();
  } else {
    drawFrame();
  }
  frames++;
  if (t - statT >= 1000) {
    const dt = (t - statT) / 1000;
    // The true frame rate: the frames this page produced in the last second, not the game's own steps (23.3 a second in a mission).  Every animation
    // frame that was not skipped above counts, a still menu too (the screen is shown again each time), so it is the display's rate when the page keeps
    // up, the limit of the Frame rate dropdown when that is lower, and less when the scaler or the renderer takes too long.  The depixelizer's worker
    // makes the pictures itself, a few a second whatever the page's frames are: there it is the pictures that came back.
    if (statT && core.running) el.stats.textContent = el.fps.textContent = `${Math.round((viaWorker() ? drawn : frames) / dt)} fps`;   // (a frame asked for before a stop still comes)
    if (statT) judgeSpeed(dt);
    frames = 0;
    drawn = 0;
    statT = t;
  }
}

// ---- the choices of the picture: shape, frame rate, sub-pixel scroll, widescreen, scaler, scale, scanlines, brightness, FPS counter, renderer ----------
// Aspect ratio of the picture.  The game draws 320x200 for a 4:3 monitor (tall pixels);
// 16:10 shows square pixels; "fill" stretches to the whole window (an ultrawide
// screen gets a very wide picture).
const ASPECTS = [
  { id: '4:3', label: 'Aspect ratio: 4:3 (original)', cls: '' },
  { id: '16:10', label: 'Aspect ratio: 16:10 (square pixels)', cls: 'square' },
  { id: 'fill', label: 'Aspect ratio: stretch to fill', cls: 'fill' },
];
let aspectIndex = Math.max(0, ASPECTS.findIndex((a) => a.id === prefs.get('aspect', '16:10')));
function applyAspect() {
  const a = ASPECTS[aspectIndex];
  el.frame.classList.remove('square', 'fill');
  if (a.cls) el.frame.classList.add(a.cls);
  core.setLabel(el.aspect, a.label);
  el.shape.value = a.id;                                      // the dropdown of the settings says the same as the button of the bar
  prefs.set('aspect', a.id);
  if (typeof updateScanMask === 'function') updateScanMask();   // (called once before the mask code has run)
}
applyAspect();
el.aspect.addEventListener('click', () => {
  aspectIndex = (aspectIndex + 1) % ASPECTS.length;
  applyAspect();
  el.canvas.focus();
});
el.shape.addEventListener('change', () => {
  aspectIndex = Math.max(0, ASPECTS.findIndex((a) => a.id === el.shape.value));
  applyAspect();
  el.canvas.focus();
});

el.smooth.value = String(smoothFps);
el.smooth.addEventListener('change', () => {
  smoothFps = Number(el.smooth.value);
  prefs.set('smooth', String(smoothFps));
  if (M?._wasm_interp_enable) M._wasm_interp_enable(smoothFps ? 1 : 0);
  lastHash = -1;                                        // show the screen as it is when switching back
  applySubpixel();
  el.canvas.focus();
});

function applySubpixel() {
  el.subpixel.disabled = smoothFps === 0;               // the scroll in between needs the pictures in between
  core.toggle(el.subpixel, subpixel);
  if (M?._wasm_interp_subpixel) M._wasm_interp_subpixel(subpixel ? 1 : 0);
  updateScaling(true);                                  // the canvas gets (or loses) the finer grid
}
el.subpixel.addEventListener('click', () => {
  subpixel = !subpixel;
  prefs.set('subpixel', subpixel ? '1' : '0');
  applySubpixel();
  el.canvas.focus();
});

function applyWide() {
  el.frame.classList.toggle('wide', wide);
  core.toggle(el.wide, wide);
  prefs.set('wide', wide ? '1' : '0');
  if (typeof updateScanMask === 'function') updateScanMask();
  lastHash = -1;                                        // the backdrop needs the current picture at once
  if (M && fbPtr) drawFrame(true);
}
applyWide();
el.wide.addEventListener('click', () => {
  wide = !wide;
  applyWide();
  el.canvas.focus();
});

// The Scale dropdown shows the scale in use and greys out the ones the scaler cannot make with this renderer (all of them for the browser filters)
function syncScaleOptions() {
  const have = scalesFor(scaling), now = effScale();
  for (const o of el.scale.options) o.disabled = !have.includes(Number(o.value));
  el.scale.disabled = !have.length;
  el.scale.value = String(now);
}
// The Effects dropdown: the effects the renderer cannot run are greyed out
function syncEffectOptions() {
  for (const o of el.effect.options) o.disabled = o.value !== 'off' && !(rend && rend.effects.includes(o.value));
  el.effect.value = effectChoice;
}
function applyScaling() {
  syncEffectOptions();
  el.scaling.value = scaling;
  syncScaleOptions();
  // the CSS then lets the browser filter (bilinear) instead of showing nearest pixels; the CRT scanlines need that to come out even
  el.frame.classList.toggle('smooth', scaling !== 'pixel' || scanMode === 'crt');
  el.scan.value = scanMode;
  if (M?._wasm_interp_follow) M._wasm_interp_follow(scanMode === 'crt' ? 1 : 0);   // the CRT lines go with the ground: the pictures come in layers
  updateScaling(true);
  updateScanMask();
}
applySubpixel();
applyScaling();
el.scan.addEventListener('change', () => {
  scanMode = el.scan.value;
  prefs.set('scanlines', scanMode);
  applyScaling();
  el.canvas.focus();
});
el.effect.addEventListener('change', () => {
  effectChoice = el.effect.value;
  prefs.set('effect', effectChoice);
  applyScaling();
  el.canvas.focus();
});

// The overlay of the 'fake' and 'grille' scanlines: a canvas with one pixel for each pixel of the screen, over the picture and
// multiplied with it (CSS mix-blend-mode), so it is the same at any window size and never scaled or smoothed, which is what
// makes a one pixel row come out even.  Its pattern is a tile that repeats: two rows (the second one darkened to 1 - strength),
// and for the grille three columns, one for each of red, green and blue, which let their own colour through and darken the
// other two to 1 - strength.  Nothing changes from frame to frame, so it is only drawn when its size or mode changes.
function maskPattern(kind, strength) {
  const id = kind + strength;
  let pat = maskPatterns.get(id);
  if (!pat) {
    const cols = kind === 'grille' ? 3 : 1, tile = new ImageData(cols, 2), d = tile.data, dark = 1 - strength;
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < cols; x++) {
        const row = y ? dark : 1, o = (y * cols + x) * 4;
        d[o] = Math.round(255 * row * (cols === 3 && x !== 0 ? dark : 1));
        d[o + 1] = Math.round(255 * row * (cols === 3 && x !== 1 ? dark : 1));
        d[o + 2] = Math.round(255 * row * (cols === 3 && x !== 2 ? dark : 1));
        d[o + 3] = 255;
      }
    }
    const t = document.createElement('canvas');
    t.width = cols; t.height = 2;
    t.getContext('2d').putImageData(tile, 0, 0);
    pat = el.scanmask.getContext('2d').createPattern(t, 'repeat');
    maskPatterns.set(id, pat);
  }
  return pat;
}
function updateScanMask() {
  layoutGl();
  const m = /^(fake|grille)(\d+)$/.exec(scanMode), r = el.canvas.getBoundingClientRect(), s = el.scanmask;
  if (!m || r.width < 2 || r.height < 2) { s.style.display = 'none'; return; }
  const dpr = window.devicePixelRatio || 1, f = el.frame, fr = f.getBoundingClientRect();
  // whole pixels of the screen, so that the mask is not scaled (the last fraction of a pixel of the picture goes without)
  const w = Math.max(1, Math.floor(r.width * dpr)), h = Math.max(1, Math.floor(r.height * dpr));
  s.style.display = 'block';
  s.style.left = `${r.left - fr.left - f.clientLeft}px`;
  s.style.top = `${r.top - fr.top - f.clientTop}px`;
  s.style.width = `${w / dpr}px`;
  s.style.height = `${h / dpr}px`;
  const key = `${scanMode}:${w}x${h}`;
  if (key === maskDrawn) return;
  if (s.width !== w || s.height !== h) { s.width = w; s.height = h; }
  const c = s.getContext('2d');
  c.fillStyle = maskPattern(m[1], Number(m[2]) / 100);
  c.fillRect(0, 0, w, h);
  maskDrawn = key;
}
new ResizeObserver(updateScanMask).observe(el.frame);
document.addEventListener('fullscreenchange', updateScanMask);
el.scaling.addEventListener('change', () => {
  scaling = el.scaling.value;
  prefs.set('scaling', scaling);
  applyScaling();
  el.canvas.focus();
});
el.scale.addEventListener('change', () => {
  scalePick = Number(el.scale.value);
  prefs.set('scale', String(scalePick));
  applyScaling();
  el.canvas.focus();
});

// Brightness (the Video section): of the picture alone, whatever draws it, in percent; the scanlines over it are not brightened, so it makes up for the dark they add.
let brightness = Math.min(200, Math.max(50, Number(prefs.get('brightness', '115')) || 115));
function applyBrightness() {
  el.frame.classList.toggle('bright', brightness !== 100);        // (at 100% no filter at all: nothing more for the browser to do)
  el.frame.style.setProperty('--bright', String(brightness / 100));
}
el.brightness.value = String(brightness);
applyBrightness();
el.brightness.addEventListener('input', () => {
  brightness = Number(el.brightness.value);
  prefs.set('brightness', String(brightness));
  applyBrightness();
});

// cleanEdge's settings, the ones of its page (torcado.com/cleanEdge): slopes (2:1 grade lines as well as 45 degree ones), line width (1; about 0.71 lines slopes up along the
// diagonal) and the highest colour (white; the colour of the outlines of the art often works better).  The shader of the GPU renderers reads them as uniforms (SCALER_OPTIONS in
// scaler-shaders.js); the C version of the 2D canvas has the defaults.
let ceSlopes = prefs.get('ce-slopes', '1') === '1';
let ceWidth = Number(prefs.get('ce-width', '1'));
ceWidth = Number.isFinite(ceWidth) ? Math.min(2, Math.max(0, ceWidth)) : 1;
let ceColor = String(prefs.get('ce-color', '')).toLowerCase();
if (!/^#[0-9a-f]{6}$/.test(ceColor)) ceColor = '#ffffff';
function applyCleanEdge() {
  const o = SCALER_OPTIONS.cleanedge;
  o.slopes = ceSlopes;
  o.width = ceWidth;
  o.color = [1, 3, 5].map((i) => parseInt(ceColor.slice(i, i + 2), 16) / 255);
  core.toggle(el.ceSlopes, ceSlopes);
  el.ceWidth.value = String(ceWidth);
  el.ceColor.value = ceColor;
  if (scaling === 'cleanedge' && M && fbPtr) { lastHash = -1; drawFrame(true); }
}
applyCleanEdge();
el.ceSlopes.addEventListener('click', () => { ceSlopes = !ceSlopes; prefs.set('ce-slopes', ceSlopes ? '1' : '0'); applyCleanEdge(); });
el.ceWidth.addEventListener('input', () => { ceWidth = Number(el.ceWidth.value); prefs.set('ce-width', String(ceWidth)); applyCleanEdge(); });
el.ceColor.addEventListener('input', () => { ceColor = el.ceColor.value.toLowerCase(); prefs.set('ce-color', ceColor); applyCleanEdge(); });

// The FPS counter: off, in the bar (bar) or over the picture in a corner is data-fps of the frame, which the stylesheet turns into where the number shows.
function applyFpsCorner() {
  el.frame.dataset.fps = fpsCorner;
  el.fpsShow.value = fpsCorner;
}
applyFpsCorner();
el.fpsShow.addEventListener('change', () => {
  fpsCorner = el.fpsShow.value;
  prefs.set('fpscorner', fpsCorner);
  applyFpsCorner();
  el.canvas.focus();
});

// ---- the renderer dropdown ---------------------------------------------------------------------------------------------------
// A canvas can have only one kind of context, so each GPU renderer has a canvas of its own, put over the game's 2D canvas (which stays
// where the mouse, the keyboard focus and the pointer lock are, drawn with nothing and made invisible while a GPU renderer is on).
const GL_VERSION = { webgl: 1, webgl2: 2 };
function glCanvasFor(name) {
  let c = el.frame.querySelector(`canvas.gl-screen[data-renderer="${name}"]`);
  if (!c) {
    c = document.createElement('canvas');
    c.className = 'gl-screen';
    c.dataset.renderer = name;
    c.setAttribute('aria-hidden', 'true');
    c.style.display = 'none';
    el.canvas.after(c);                                               // under the scanline mask, over the game's canvas
  }
  return c;
}
// the canvas of the GPU renderer in the place of the 2D canvas (the same box on the page: the 2D canvas is laid out by the CSS, this one follows it)
function layoutGl() {
  if (!rend) return;
  const r = el.canvas.getBoundingClientRect(), f = el.frame, fr = f.getBoundingClientRect(), s = rend.canvas.style;
  s.left = `${r.left - fr.left - f.clientLeft}px`;
  s.top = `${r.top - fr.top - f.clientTop}px`;
  s.width = `${r.width}px`;
  s.height = `${r.height}px`;
}
async function makeRenderer(name) {
  const cached = renderers.get(name);
  if (cached && !cached.lost) return cached;
  let r = null;
  if (name === 'webgpu') {
    const mod = await import('./gpu-renderer.js');
    r = await mod.createGPURenderer(glCanvasFor(name), { onLost: () => { rendererLost(name); askAgain(); } });
  } else {
    let canvas = glCanvasFor(name);
    if (canvas.dataset.lost) { canvas.remove(); canvas = glCanvasFor(name); }      // (a context that has not come back stays lost: a new canvas has a new one)
    r = createGLRenderer(canvas, GL_VERSION[name], { onLost: () => rendererLost(name), onRestored: contextBack });
  }
  if (r) renderers.set(name, r);
  return r;
}
// Graphics that are lost (a driver reset, sleep, too many contexts) are left for the next renderer of the chain, which draws from the same picture; the one that was in use
// is taken up again when the browser gives a context back ('' = none to take up), unless the player picks one meanwhile.  The player's saved choice stays as it is.
let home = '';
const labelOf = (name) => [...el.renderer.options].find((o) => o.value === name).textContent;
function rendererLost(name) {
  renderers.delete(name);
  if (rendName !== name) { core.log(`the ${name} renderer lost its device`, true); return; }
  const next = RENDER_CHAIN[RENDER_CHAIN.indexOf(name) + 1] || 'canvas2d';
  core.log(`the ${name} renderer lost its device: using ${next}`, true);
  home ||= name;                                                    // (a reset takes the one that stood in as well: the first is the one to go back to)
  core.toast(`${labelOf(name)} was lost: using ${labelOf(next)}`, 3000);
  rendName = next;
  applyRenderer();
}
function contextBack() {
  const name = home;
  if (!name) return;
  home = '';
  rendName = name;
  applyRenderer().then(() => { if (rendName === name) core.toast(`${labelOf(name)} is back`, 3000); });
}
// WebGPU says nothing when a device can be had again, so it is asked for a little later.  One that is lost again within half a minute of that is left alone.
let askedAt = -Infinity;
function askAgain() {
  if (home !== 'webgpu' || performance.now() - askedAt < 30000) return;
  setTimeout(() => { if (home === 'webgpu') { askedAt = performance.now(); contextBack(); } }, 2000);
}
let rendToken = 0;
// Starts the renderer in rendName, or the next best that the browser has (WebGPU, WebGL 2, WebGL, the 2D canvas).  `explicit`: the player chose it
// (the dropdown, the numpad): only then is it kept for the next visit; the automatic choice follows what the browser has.
async function applyRenderer(explicit = false) {
  const token = ++rendToken;
  const want = rendName;
  let next = null, used = 'canvas2d';
  if (explicit) { home = ''; rendPick = want; prefs.set('renderer.pick', want); }
  for (const name of RENDER_CHAIN.slice(RENDER_CHAIN.indexOf(want))) {
    if (name === 'canvas2d') break;
    try {
      next = await makeRenderer(name);
    } catch (e) {
      core.log(`${name} did not start: ${(e && e.message) || e}`, explicit);
      next = null;
    }
    if (token !== rendToken) return;                                  // the choice changed while it started
    if (next) { used = name; break; }
  }
  if (used !== want) core.log(`${want} is not available here: using ${used}`, explicit);
  rendName = used;
  rend = next;
  el.renderer.value = rendName;
  syncGpuOnly();
  syncEffectOptions();
  if (defaultScaling) {                                               // nothing chosen yet: the default, unless this renderer cannot do it
    defaultScaling = false;
    if (scaling === DEFAULT_SCALING && !scalesFor(scaling).length) { scaling = FALLBACK_SCALING.find((s) => s === 'pixel' || scalesFor(s).length); applyScaling(); }
  }
  syncScaleOptions();
  el.canvas.classList.toggle('gpu', !!rend);
  for (const c of el.frame.querySelectorAll('canvas.gl-screen')) c.style.display = rend && c === rend.canvas ? 'block' : 'none';
  if (rend) core.log(`renderer: ${rend.kind}, ${rend.info()}`);
  lastGpuFrame = null;
  dpMainPic = null;
  lastHash = -1;
  layoutGl();
  updateScaling();                                                    // (the scale in use can differ between the renderers: the size of the canvas follows)
  if (M && fbPtr) drawFrame(true);
}
{
  const has = { webgl: !!document.createElement('canvas').getContext('webgl'), webgl2: !!document.createElement('canvas').getContext('webgl2'), webgpu: 'gpu' in navigator };
  for (const o of el.renderer.options) {
    if (has[o.value] === false) { o.disabled = true; o.textContent += ' (not available)'; }
  }
}
// The scalers that exist only as shaders (no C version for the 2D canvas) are for the GPU renderers: greyed out without one
function syncGpuOnly() {
  for (const o of el.scaling.options) if ('gpu' in o.dataset) o.disabled = !rend || !rend.supports(o.value);
}
function chooseRenderer(name) {
  const opt = [...el.renderer.options].find((o) => o.value === name);
  if (!opt || opt.disabled) { core.toast(`${opt ? opt.textContent.replace(' (not available)', '') : name} is not available here`); return; }
  rendName = name;
  el.renderer.value = name;
  applyRenderer(true).then(() => core.toast(`Renderer: ${[...el.renderer.options].find((o) => o.value === rendName).textContent}`));
}
el.renderer.addEventListener('change', () => {
  chooseRenderer(el.renderer.value);
  el.canvas.focus();
});
el.renderer.value = rendName;
syncGpuOnly();
applyRenderer();

// Shortcut keys of the page, taken before the game sees them (the game has these numpad keys too): numpad + and - go to the next and the previous choice
// of the Scaler dropdown (the ones greyed out are skipped), numpad * and / make the Scale larger and smaller, numpad 0 1 2 3 choose the renderer: Canvas 2D,
// WebGL, WebGL 2, WebGPU.  Num Lock switches Sub-pixel scroll (the keyboard's own Num Lock changes with it: a page cannot stop that).
const NUMPAD_RENDERER = { Numpad0: 'canvas2d', Numpad1: 'webgl', Numpad2: 'webgl2', Numpad3: 'webgpu' };
const NUMPAD_SCALE = { NumpadMultiply: 1, NumpadDivide: -1 };
const isShortcutKey = (e) => e.code in NUMPAD_RENDERER || e.code in NUMPAD_SCALE || e.code === 'NumpadAdd' || e.code === 'NumpadSubtract' || e.code === 'NumLock';
// the next Scale up or down among those the scaler can make; it stops at the ends
function stepScale(dir) {
  const have = [...el.scale.options].filter((o) => !o.disabled);
  if (el.scale.disabled || !have.length) { core.toast('Scale: not used by this scaler'); return; }
  const now = Number(el.scale.value);
  const next = dir > 0 ? have.find((o) => Number(o.value) > now) : have.filter((o) => Number(o.value) < now).pop();
  if (!next) { core.toast(`Scale: ${now}x, the ${dir > 0 ? 'largest' : 'smallest'}`); return; }
  el.scale.value = next.value;
  el.scale.dispatchEvent(new Event('change'));
  core.toast(`Scale: ${effScale()}x`);
}
function toggleSubpixel() {
  if (el.subpixel.disabled) { core.toast('Sub-pixel scroll needs a Smooth frame rate'); return; }
  el.subpixel.click();
  core.toast(`Sub-pixel scroll: ${subpixel ? 'on' : 'off'}`);
}
function stepScaling(dir) {
  const opts = [...el.scaling.options].filter((o) => !o.disabled);
  if (!opts.length) return;
  const at = Math.max(0, opts.findIndex((o) => o.value === el.scaling.value));
  const next = opts[(at + dir + opts.length) % opts.length];
  el.scaling.value = next.value;
  el.scaling.dispatchEvent(new Event('change'));
  core.toast(`Scaler: ${next.textContent}${scalesFor(scaling).length ? ` (${effScale()}x)` : ''}`);
}
addEventListener('keydown', (e) => {
  if (!isShortcutKey(e) || e.ctrlKey || e.altKey || e.metaKey || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.repeat) return;
  if (e.code === 'NumpadAdd') stepScaling(1);
  else if (e.code === 'NumpadSubtract') stepScaling(-1);
  else if (e.code in NUMPAD_SCALE) stepScale(NUMPAD_SCALE[e.code]);
  else if (e.code === 'NumLock') toggleSubpixel();
  else chooseRenderer(NUMPAD_RENDERER[e.code]);
}, true);
addEventListener('keyup', (e) => {
  if (isShortcutKey(e) && !e.ctrlKey && !e.altKey && !e.metaKey && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);
// The 'sharp' size depends on how big the picture is on the screen.
// (an effect has the box of the picture in device pixels as its screen: it is drawn again when that changes)
const boxChanged = () => {
  if (wantsBig()) updateScaling();
  if (effectUsable() && M && fbPtr) { lastHash = -1; drawFrame(true); }
  updateScanMask();
};
new ResizeObserver(boxChanged).observe(el.canvas);
addEventListener('resize', boxChanged);
// The 2D canvases lose their pictures too when the graphics process dies, and say when they can be drawn on again, empty: what is drawn only when something has
// changed is drawn once more.
function canvasesBack() {
  hudKey = barKey = maskDrawn = '';
  scanPatterns.clear();
  maskPatterns.clear();
  dpHave = false;                                        // (the depixelizer's last picture is gone with them: the plain one shows until the next)
  lastHash = -1;
  updateScanMask();
  if (M && fbPtr) drawFrame(true);
}
for (const canvas of [el.canvas, el.scanmask, hudCanvas, barCanvas]) canvas.addEventListener('contextrestored', canvasesBack);

return {
  /** The game's module, once loaded: the picture is read from it. */
  attach(module) {
    M = module;
    fbPtr = M._wasm_get_fb();
    palPtr = M._wasm_get_pal();
    M._wasm_interp_enable?.(smoothFps ? 1 : 0);
    M._wasm_interp_subpixel?.(subpixel ? 1 : 0);
    M._wasm_interp_follow?.(scanMode === 'crt' ? 1 : 0);
    if (!M._wasm_interp_render) el.smooth.disabled = el.subpixel.disabled = true;
  },
  /** Draws on every animation frame while core.running. */
  start() { requestAnimationFrame(frameLoop); },
  draw: (force) => drawFrame(force),
  /** The picture's box changed: the canvas, the mask of the scanlines and the canvas of the renderer follow it. */
  relayout() { boxChanged(); },
  // tests and benchmarks
  frame: (t) => frameLoop(t),                      // one step of the paint loop (a hidden page gets no animation frames)
  redraw() { lastHash = -1; drawFrame(true); },    // draw the current picture again, now
  paint: () => paintIndexed(fbPtr),                // paint the module's picture as it is, once
  makeRenderer: (name) => makeRenderer(name),      // a renderer by name without switching to it
  get renderer() { return rend; },
  get depixelState() { return { state: dpState, have: dpHave, viaWorker: viaWorker(), k: dpK, busy: dpBusy, sentGraph: dpSentGraph, scaling, scale: effScale(), rend: rend && rend.kind }; },
  get scales() { return scalesFor(scaling); },
};
}
