// The WebGL (1) and WebGL2 renderers of the page.  They draw into a canvas of their own that host.js puts over the game's 2D canvas.
//
// The picture comes in as 320x200 RGBA pixels (host.js converts the VGA's palette indexes, as for the 2D canvas), goes through the
// shader of the chosen pixel-art scaler into a 640x400 texture (scaler-shaders.js; the same shaders in both versions, written once for
// GLSL ES 1.00 and ES 3.00), and is drawn onto the canvas, which is a whole multiple of 320x200 (host.js decides the size) with nearest
// pixels, as the 2D canvas does.  host.js hands over the list of draws that makes a frame (the picture, the playfield again lower by
// the sub-pixel scroll, the CRT scanlines, the information bar); this file only carries them out.
//
// WebGL2 differs from WebGL in the API it uses (immutable textures, a vertex array object, GLSL ES 3.00 shaders), not in what it draws.

import { SCALER_NAMES, optionsKey, PICTURE_W as W, PICTURE_H as H } from './scaler-shaders.js';
import { createScalerRunner, VERT_ES1, VERT_ES3 } from './scaler-runner.js';
import { glslEffect, EFFECT_NAMES, EFFECT_DERIVATIVES } from './effect-shaders.js';
import { glslDepixel, DEPIXEL_NODES_W, DEPIXEL_NODES_H, DEPIXEL_SIM_W, DEPIXEL_SIM_H } from './depixel-shaders.js';

// What a draw of the frame does (dst: the rectangle of the canvas in pixels from the top left, src: the part of the texture in 0..1): mode 0 the picture, opaque; 1 the picture with its alpha (the information bar), with the scanlines on
// what it has; 2 a fill of black scanlines (alpha from the row).  The scanline alpha of the 2D pattern: smoothstep from 35% of the row,
// at most 0.6, rounded to 3 decimals and then to 8 bits.
function presentSource(es3) {
  const head = es3
    ? '#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nout vec4 fragColor;\n#define texture2D texture\n#define OUT fragColor\n'
    : 'precision highp float;\n#define OUT gl_FragColor\n';
  return `${head}uniform sampler2D uTop;
uniform vec2 uCanvas;
uniform vec4 uDst;
uniform vec4 uSrc;
uniform vec4 uCrt;
uniform float uMode;
void main() {
  vec2 p = vec2(gl_FragCoord.x, uCanvas.y - gl_FragCoord.y);
  float L = 0.0;
  if (uCrt.x > 0.5) {
    float r = floor(p.y) - uCrt.y;
    r = r - uCrt.z * floor(r / uCrt.z);
    float xx = clamp(((r + 0.5) / uCrt.z - 0.35) / 0.65, 0.0, 1.0);
    float a = 0.6 * xx * xx * (3.0 - 2.0 * xx);
    a = floor(a * 1000.0 + 0.5) / 1000.0;
    L = floor(a * 255.0 + 0.5) / 255.0;
  }
  if (uMode > 1.5) { OUT = vec4(0.0, 0.0, 0.0, L); return; }
  vec2 t = (p - uDst.xy) / (uDst.zw - uDst.xy);
  vec2 texel = uSrc.xy + t * (uSrc.zw - uSrc.xy);
  vec4 c = texture2D(uTop, texel);
  if (uMode > 0.5) { OUT = vec4(c.rgb * (1.0 - L), c.a); return; }
  OUT = vec4(c.rgb, 1.0);
}
`;
}

/** Makes the renderer for `canvas`, or returns null when the browser has no such context.  version: 1 (WebGL) or 2 (WebGL2). */
export function createGLRenderer(canvas, version, { onLost, onRestored } = {}) {
  const es3 = version === 2;
  const gl = canvas.getContext(es3 ? 'webgl2' : 'webgl', {
    alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance',
  });
  if (!gl) return null;
  let lost = false;
  // (once each: after a context comes back a new renderer is made on the same canvas, with listeners of its own)
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();                                            // (the browser may give the context back then)
    lost = true;
    canvas.dataset.lost = '1';                                     // (until it does, this canvas is of no use: video.js)
    canvas.addEventListener('webglcontextrestored', () => { delete canvas.dataset.lost; onRestored?.(); }, { once: true });
    if (onLost) onLost();
  }, { once: true });

  const runner = createScalerRunner(gl, es3);
  const { program, makeTex, makeFloatTex, setLinear, upload, runScaler, fbo, floatTargets } = runner;
  const present = program(presentSource(es3));
  // ---- geometry: one triangle over the whole target ----
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  let vao = null;
  if (es3) { vao = gl.createVertexArray(); gl.bindVertexArray(vao); }
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const bytesOf = (a) => (a instanceof Uint8Array || a instanceof Uint8ClampedArray ? a : new Uint8Array(a.buffer, a.byteOffset, a.byteLength));

  const src = makeTex(W, H), hud = makeTex(W, H);              // the picture and the information bar, as the game made them
  let scaledSrc = null, scaledHud = null;                      // their results with a shader scaler (of whatever size the scaler makes: scaledTex)
  let ext = null, extHud = null;                               // results made elsewhere (the depixelizer), any size
  let srcDirty = true, hudDirty = true, hudPresent = false;
  let scaledAlgo = '', scaledHudAlgo = '';                     // which scaler (at which scale: 'xbr@2') made what scaledSrc / scaledHud hold
  const finishPixel = new Uint8Array(4);

  function ensureExt(slot, k) {
    let tex = slot === 'ext' ? ext : extHud;
    if (!tex || tex.w !== W * k || tex.h !== H * k) {
      if (tex) gl.deleteTexture(tex.t);
      tex = makeTex(W * k, H * k);
      if (slot === 'ext') ext = tex; else extHud = tex;
    }
    return tex;
  }
  function setExt(slot, bytes, k) {
    upload(ensureExt(slot, k), bytesOf(bytes));
  }

  // ---- Depixelizing Pixel Art: the rendering stage on the card (depixel-shaders.js); the graph comes from the CPU (depixel.c) ----
  const floatTextures = es3 || !!gl.getExtension('OES_texture_float');          // the nodes are float textures (only read, never drawn to)
  let dpProgram = null, dpTex = null;
  function dpMake(w, h, kind) {                                                  // 'r8' one byte, 'f32' four floats
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    if (es3) {
      gl.texStorage2D(gl.TEXTURE_2D, 1, kind === 'f32' ? gl.RGBA32F : gl.R8, w, h);
    } else {
      const fmt = kind === 'f32' ? gl.RGBA : gl.LUMINANCE;
      gl.texImage2D(gl.TEXTURE_2D, 0, fmt, w, h, 0, fmt, kind === 'f32' ? gl.FLOAT : gl.UNSIGNED_BYTE, null);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return { t, w, h, kind };
  }
  function dpUpload(tex, data) {
    gl.bindTexture(gl.TEXTURE_2D, tex.t);
    if (tex.kind === 'r8') {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);                                    // rows of 641 bytes
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, tex.w, tex.h, es3 ? gl.RED : gl.LUMINANCE, gl.UNSIGNED_BYTE, data);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, tex.w, tex.h, gl.RGBA, gl.FLOAT, data);
    }
  }
  // A compile fails on a context that is going, which the card's side may know before the page does (isContextLost() still says no, the event comes some milliseconds later): what failed is
  // left out, and thrown only when the context is still there a second later, as on a card that cannot do it.  Answers whether it was done.
  function unlessLost(run) {
    if (lost || gl.isContextLost()) return false;
    try { run(); return true; } catch (error) { setTimeout(() => { if (!lost && !gl.isContextLost()) throw error; }, 1000); return false; }
  }
  /** Draws the depixelized picture (k times as large) into the external picture.  graph: { sim: Uint8Array, nodeA: Float32Array, nodeB: Float32Array } as
   * depixel-graph.js packs them from the C code; picture: the 320x200 pixels the graph was made from.  slot: 'ext' (the picture, the default) or
   * 'extHud' (the information bar). */
  const depixelRender = (picture, graph, k, slot = 'ext') => floatTextures && unlessLost(() => depixelNow(picture, graph, k, slot));
  function depixelNow(picture, graph, k, slot = 'ext') {
    if (!dpProgram) {
      dpProgram = program(glslDepixel(es3));
      dpTex = {
        pic: makeTex(W, H),
        sim: dpMake(DEPIXEL_SIM_W, DEPIXEL_SIM_H, 'r8'),
        nodeA: dpMake(DEPIXEL_NODES_W, DEPIXEL_NODES_H, 'f32'),
        nodeB: dpMake(DEPIXEL_NODES_W, DEPIXEL_NODES_H, 'f32'),
      };
    }
    upload(dpTex.pic, bytesOf(picture));
    dpUpload(dpTex.sim, graph.sim);
    dpUpload(dpTex.nodeA, graph.nodeA);
    dpUpload(dpTex.nodeB, graph.nodeB);
    const target = ensureExt(slot, k);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.t, 0);
    gl.viewport(0, 0, target.w, target.h);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    gl.useProgram(dpProgram.p);
    [['uPic', dpTex.pic], ['uSim', dpTex.sim], ['uNodeA', dpTex.nodeA], ['uNodeB', dpTex.nodeB]].forEach(([name, tex], unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex.t);
      gl.uniform1i(dpProgram.u[name], unit);
    });
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1f(dpProgram.u.uScale, k);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // ---- the effects (effect-shaders.js): SameBoy's CRT, Flat CRT, LCD and Monochrome LCD.  The frame is drawn into a texture of its own (the draws below, as
  // ever), and an effect shader draws that texture on the canvas, which then has one pixel for each pixel of the screen (frame.effect: ow x oh pixels, the frame
  // seen as lw x lh cells) ----
  const derivatives = es3 || !!gl.getExtension('OES_standard_derivatives');           // fwidth, which the CRT needs
  const effectList = EFFECT_NAMES.filter((n) => derivatives || !EFFECT_DERIVATIVES.has(n));
  const effectPrograms = new Map();                                                  // name -> program (null: it did not compile here)
  function effectProgram(name) {
    if (!effectPrograms.has(name)) {
      let p = null;
      try { p = program(glslEffect(name, es3)); } catch (e) { console.warn(`the effect ${name} did not compile: ${e.message}`); }
      effectPrograms.set(name, p);
    }
    return effectPrograms.get(name);
  }
  let composed = null;
  function ensureComposed(w, h) {
    if (!composed || composed.w !== w || composed.h !== h) {
      if (composed) gl.deleteTexture(composed.t);
      composed = makeTex(w, h, true);                                                // (read at the middle of a cell: linear or nearest, the same)
    }
    return composed;
  }
  function runEffect(ep, tex, e) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, e.ow, e.oh);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    gl.useProgram(ep.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex.t);
    gl.uniform1i(ep.u.uTex, 0);
    gl.uniform2f(ep.u.uOut, e.ow, e.oh);
    gl.uniform2f(ep.u.uLogical, e.lw, e.lh);
    gl.uniform1f(ep.u.uAvg, e.avg ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // ---- the frame ----
  const topLayer = { pic: null, bar: null };
  const draw = (frame) => { unlessLost(() => drawNow(frame)); };
  function drawNow(frame) {
    const { cw, ch } = frame;
    let ep = null;                                                                   // the effect program, when the frame has an effect this renderer can run
    if (frame.effect && effectList.includes(frame.effect.name)) ep = effectProgram(frame.effect.name);
    const eff = ep ? frame.effect : null;
    const tw = eff ? eff.ow : cw, th = eff ? eff.oh : ch;
    if (canvas.width !== tw || canvas.height !== th) { canvas.width = tw; canvas.height = th; }
    const algo = frame.algo || '', akey = algo ? `${algo}@${frame.scale || 0}${optionsKey(algo)}` : '';
    if (algo) {
      if (srcDirty || scaledAlgo !== akey) { scaledSrc = runScaler(algo, src, 'src', frame.scale); scaledAlgo = akey; srcDirty = false; }
      if (hudPresent && (hudDirty || scaledHudAlgo !== akey)) { scaledHud = runScaler(algo, hud, 'hud', frame.scale); scaledHudAlgo = akey; hudDirty = false; }
    } else {
      scaledAlgo = '';
      scaledHudAlgo = '';
    }
    const pic = algo ? scaledSrc : (frame.top === 'ext' && ext ? ext : src);
    const bar = algo ? scaledHud : (extHud || hud);
    setLinear(pic, frame.smooth);
    if (bar) setLinear(bar, frame.smooth);                            // (none yet: a scaler is on and no picture of the page has had an information bar)
    topLayer.pic = pic;
    topLayer.bar = bar;

    if (eff) {
      const c = ensureComposed(cw, ch);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, c.t, 0);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.viewport(0, 0, cw, ch);
    gl.useProgram(present.p);
    gl.uniform2f(present.u.uCanvas, cw, ch);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(present.u.uTop, 0);
    let boundTex = null;
    for (const d of frame.draws) {
      const tex = d.tex === 'bar' ? bar : pic;
      if (tex !== boundTex) {
        gl.bindTexture(gl.TEXTURE_2D, tex.t);
        boundTex = tex;
      }
      if (d.scissor) {
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(d.scissor[0], ch - d.scissor[1] - d.scissor[3], d.scissor[2], d.scissor[3]);     // from the bottom
      } else {
        gl.disable(gl.SCISSOR_TEST);
      }
      if (d.mode === 0) {
        gl.disable(gl.BLEND);
      } else {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      }
      gl.uniform1f(present.u.uMode, d.mode);
      gl.uniform4f(present.u.uDst, d.dst[0], d.dst[1], d.dst[2], d.dst[3]);
      gl.uniform4f(present.u.uSrc, d.src[0], d.src[1], d.src[2], d.src[3]);
      if (d.crt) gl.uniform4f(present.u.uCrt, 1, d.crt.origin, d.crt.ky, 0);
      else gl.uniform4f(present.u.uCrt, 0, 0, 1, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.SCISSOR_TEST);
    if (eff) runEffect(ep, composed, eff);
  }

  return {
    kind: es3 ? 'webgl2' : 'webgl',
    canvas,
    get lost() { return lost; },
    info() {
      const ext2 = gl.getExtension('WEBGL_debug_renderer_info');
      return `${gl.getParameter(gl.VERSION)} on ${ext2 ? gl.getParameter(ext2.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)}`;
    },
    setPicture(px) { upload(src, bytesOf(px)); srcDirty = true; },
    setHud(px) { upload(hud, bytesOf(px)); hudDirty = true; hudPresent = true; },
    setExternal(bytes, k) { setExt('ext', bytes, k); },
    setExternalHud(bytes, k) { setExt('extHud', bytes, k); },
    /** The screen effects (effect-shaders.js) this renderer can run. */
    get effects() { return effectList; },
    /** Can this renderer run the scaler (scalers with float passes need float render targets)? */
    supports: runner.supports,
    get depixel() { return floatTextures; },               // can it do the rendering stage of Depixelizing Pixel Art (needs float textures)
    depixelRender,
    /** Depixelizing as depixelRender does it, and the result as 0xAABBGGRR pixels (for tests). */
    async depixelOnly(picture, graph, k) {
      depixelNow(picture, graph, k);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ext.t, 0);
      const raw = new Uint8Array(ext.w * ext.h * 4);
      gl.readPixels(0, 0, ext.w, ext.h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return new Uint32Array(raw.buffer);
    },
    draw,
    /** Waits until the GPU has finished what was drawn (for measuring). */
    async finish() {
      gl.finish();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, finishPixel);          // reading back is what really waits for the GPU
    },
    /** The canvas as 0xAABBGGRR pixels, top row first; call it right after draw() (the buffer is not kept). */
    readCanvas() {
      const w = canvas.width, h = canvas.height, raw = new Uint8Array(w * h * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      const out = new Uint32Array(w * h), px = new Uint32Array(raw.buffer);
      for (let y = 0; y < h; y++) out.set(px.subarray((h - 1 - y) * w, (h - y) * w), y * w);
      return out;
    },
    /** A 320x200 picture through a shader scaler: the result, 640x400 pixels for 2x (the scale the scaler makes first when none is given) (for tests). */
    async scaleOnly(pixels, name, scale = 0) {
      upload(src, bytesOf(pixels));
      srcDirty = true;
      const out = runScaler(name, src, 'src', scale);
      scaledAlgo = '';
      const raw = new Uint8Array(out.w * out.h * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, out.t, 0);
      gl.readPixels(0, 0, out.w, out.h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return new Uint32Array(raw.buffer);
    },
    /** The same for a picture of any size (w x h pixels, as 0xAABBGGRR): the result is w*scale x h*scale (for tests of the cascade of runs). */
    async scaleRaw(pixels, w, h, name, scale = 0) {
      const tex = makeTex(w, h);
      upload(tex, bytesOf(pixels), w, h);
      const out = runScaler(name, tex, 'raw', scale);
      const raw = new Uint8Array(out.w * out.h * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, out.t, 0);
      gl.readPixels(0, 0, out.w, out.h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteTexture(tex.t);
      return new Uint32Array(raw.buffer);
    },
    dispose() {
      const ext2 = gl.getExtension('WEBGL_lose_context');
      if (ext2) ext2.loseContext();
    },
    scalers: SCALER_NAMES,
  };
}
