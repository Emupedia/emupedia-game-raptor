// The WebGPU renderer of the page: the same job as gl-renderer.js (upload the 320x200 picture, run the shader of the pixel-art scaler into a
// 640x400 texture, carry out the list of draws that host.js built for the frame), with WGSL shaders (the scalers are written once in
// scaler-shaders.js and translated) and the WebGPU API.  Loaded only when the dropdown asks for WebGPU.

import { LQ_TABLES } from './lq-table.js';
import { wgslModule, SCALER_NAMES, ANY_SCALE, HQ_TABLE_OF, OPTION_SCALERS, optionVectors, optionsKey, PICTURE_W as W, PICTURE_H as H } from './scaler-shaders.js';
import { HQ2X_TABLE } from './hq2x-table.js';
import { HQ3X_TABLE, HQ4X_TABLE } from './hqx-table.js';
import { passDefinition, passNameFor, levelName, wgslPass, levelsFor, scalesOf } from './scaler-passes.js';
import { EFFECT_NAMES } from './effect-shaders.js';
import { wgslEffect } from './effect-wgsl.js';
import { wgslDepixel, DEPIXEL_NODES_W, DEPIXEL_NODES_H, DEPIXEL_SIM_W, DEPIXEL_SIM_H } from './depixel-shaders.js';

// the uniforms of a draw: canvas size, mode, the rectangle of the canvas, the part of the texture, the scanlines (see presentSource in gl-renderer.js)
const PRESENT_WGSL = `
struct U { canvas: vec2<f32>, mode: f32, pad: f32, dst: vec4<f32>, src: vec4<f32>, crt: vec4<f32> };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var tex: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  return vec4<f32>(p[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let p = pos.xy;
  var L = 0.0;
  if (u.crt.x > 0.5) {
    var r = floor(p.y) - u.crt.y;
    r = r - u.crt.z * floor(r / u.crt.z);
    let xx = clamp(((r + 0.5) / u.crt.z - 0.35) / 0.65, 0.0, 1.0);
    var a = 0.6 * xx * xx * (3.0 - 2.0 * xx);
    a = floor(a * 1000.0 + 0.5) / 1000.0;
    L = floor(a * 255.0 + 0.5) / 255.0;
  }
  if (u.mode > 1.5) { return vec4<f32>(0.0, 0.0, 0.0, L); }
  let t = (p - u.dst.xy) / (u.dst.zw - u.dst.xy);
  let texel = u.src.xy + t * (u.src.zw - u.src.xy);
  let c = textureSampleLevel(tex, smp, texel, 0.0);
  if (u.mode > 0.5) { return vec4<f32>(c.rgb * (1.0 - L), c.a); }
  return vec4<f32>(c.rgb, 1.0);
}
`;

const SLOT = 256;                                           // bytes between the uniforms of two draws (a dynamic offset must be a multiple of this)
const MAX_DRAWS = 16;

/** Makes the renderer for `canvas`, or resolves to null when there is no WebGPU (or no adapter, or no device). */
export async function createGPURenderer(canvas, { onLost } = {}) {
  if (!navigator.gpu) return null;
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return null;
  const device = await adapter.requestDevice();
  const context = canvas.getContext('webgpu');
  if (!context) return null;
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: 'opaque', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  let lost = false;
  device.lost.then((info) => { lost = true; if (onLost && info.reason !== 'destroyed') onLost(); });

  const TEX = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC;
  const makeTex = (w, h, format = 'rgba8unorm') => ({ t: device.createTexture({ size: [w, h], format, usage: TEX }), w, h });
  const bytesOf = (a) => (a instanceof Uint8Array || a instanceof Uint8ClampedArray ? a : new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  const upload = (tex, bytes) => device.queue.writeTexture({ texture: tex.t }, bytesOf(bytes), { bytesPerRow: tex.w * 4, rowsPerImage: tex.h }, [tex.w, tex.h]);

  const src = makeTex(W, H), hud = makeTex(W, H);
  let scaledSrc = null, scaledHud = null;                       // their results with a shader scaler (of whatever size the scaler makes: scaledTex)
  const scaledCache = new Map();
  function scaledTex(slot, w, h) {
    const key = `${slot}:${w}x${h}`;
    let t = scaledCache.get(key);
    if (!t) { t = makeTex(w, h); scaledCache.set(key, t); }
    return t;
  }
  let ext = null, extHud = null;
  let srcDirty = true, hudDirty = true, hudPresent = false;
  let scaledAlgo = '', scaledHudAlgo = '';                      // which scaler (at which scale: 'xbr@2') made what scaledSrc / scaledHud hold
  const hqTex = {};                                            // the tables of the cases of hq2x, hq3x and hq4x (HQ_ROWS rows of 256 cases)
  for (const [n, rows, table] of [['hq2x', 8, HQ2X_TABLE], ['hq3x', 18, HQ3X_TABLE], ['hq4x', 32, HQ4X_TABLE], ...LQ_TABLES]) { hqTex[n] = makeTex(256, rows); upload(hqTex[n], table); }
  for (const [name, of] of Object.entries(HQ_TABLE_OF)) hqTex[name] = hqTex[of];          // (the Smart ones read the table of the plain ones)

  // ---- scaler pipelines ----
  const scalerPipelines = new Map();
  function scalerPipeline(name, K) {
    const key = ANY_SCALE.has(name) ? `${name}@${K}` : name;
    let sp = scalerPipelines.get(key);
    if (!sp) {
      const module = device.createShaderModule({ code: wgslModule(name, K) });
      const pipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba8unorm' }] },
        primitive: { topology: 'triangle-list' },
      });
      sp = { pipeline, groups: new WeakMap(), opt: OPTION_SCALERS.has(name) ? device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }) : null };
      scalerPipelines.set(key, sp);
    }
    return sp;
  }
  function scalerGroup(name, sp, from) {
    let bg = sp.groups.get(from);
    if (!bg) {
      const entries = [{ binding: 0, resource: from.t.createView() }];
      if (hqTex[name]) entries.push({ binding: 1, resource: hqTex[name].t.createView() });
      if (sp.opt) entries.push({ binding: 2, resource: { buffer: sp.opt } });
      bg = device.createBindGroup({ layout: sp.pipeline.getBindGroupLayout(0), entries });
      sp.groups.set(from, bg);
    }
    return bg;
  }
  // a scaler of several passes (scaler-passes.js): every pass into a texture of its own, the last into the result of the slot; returns the result.
  // `level`: which run of the scaler on its own result this is (0 for the picture), `from` is what it reads
  const passPipelines = new Map(), passTextures = new Map();
  function encodePasses(encoder, name, def, from, slot, level) {
    const outs = [], bw = from.w, bh = from.h;
    def.passes.forEach((ps, i) => {
      let target;
      if (i === def.passes.length - 1) {
        target = scaledTex(slot, bw * ps.out, bh * ps.out);
      } else {
        const key = `${slot}:${name}:${level}:${i}:${bw}x${bh}`;
        target = passTextures.get(key);
        if (!target) { target = makeTex(bw * ps.out, bh * ps.out, ps.float ? 'rgba32float' : 'rgba8unorm'); passTextures.set(key, target); }
      }
      const pkey = `${name}:${i}:${bw}x${bh}`;
      let p = passPipelines.get(pkey);
      if (!p) {
        const module = device.createShaderModule({ code: wgslPass(name, i, bw, bh) });
        const bgl = device.createBindGroupLayout({
          entries: ps.inputs.map((_, j) => ({ binding: j, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'unfilterable-float' } })),
        });
        const pipeline = device.createRenderPipeline({
          layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
          vertex: { module, entryPoint: 'vs' },
          fragment: { module, entryPoint: 'fs', targets: [{ format: ps.float ? 'rgba32float' : 'rgba8unorm' }] },
          primitive: { topology: 'triangle-list' },
        });
        p = { pipeline, bgl };
        passPipelines.set(pkey, p);
      }
      const group = device.createBindGroup({
        layout: p.bgl,
        entries: ps.inputs.map((ref, j) => ({ binding: j, resource: (ref === 'src' ? from : outs[Number(ref.slice(1))]).t.createView() })),
      });
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: target.t.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }],
      });
      pass.setPipeline(p.pipeline);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
      outs.push(target);
    });
    return outs[outs.length - 1];
  }

  // The scaler `name` on `from` (the picture) for a result `scale` times as large (the first scale it can make when it is not given): one run of its
  // shader or, for 4x and 8x of the scalers that make 2x (see levelsFor), the same shader again on what it made before; returns the result.
  function encodeScaler(encoder, name, from, slot, scale = 0) {
    let cur = from;
    levelsFor(name, scale || scalesOf(name)[0]).forEach((K, level) => { cur = encodeLevel(encoder, name, cur, slot, level, K); });
    return cur;
  }
  function encodeLevel(encoder, name, from, slot, level, K) {
    const pname = passNameFor(name, K), def = passDefinition(pname);
    if (def) return encodePasses(encoder, pname, def, from, slot, level);
    const sname = levelName(name, level);                              // (the second run of hq3x or hq4x doubles the pixels of the first)
    const to = scaledTex(slot, from.w * K, from.h * K);
    const sp = scalerPipeline(sname, K);
    if (sp.opt) { const [a, b] = optionVectors(sname); device.queue.writeBuffer(sp.opt, 0, new Float32Array([...a, ...b])); }
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: to.t.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }],
    });
    pass.setPipeline(sp.pipeline);
    pass.setBindGroup(0, scalerGroup(sname, sp, from));
    pass.draw(3);
    pass.end();
    return to;
  }

  // ---- the present pipelines: opaque and blended, one bind group layout with a dynamic offset for the uniforms of each draw ----
  const bgl = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 64 } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
    ],
  });
  const presentModule = device.createShaderModule({ code: PRESENT_WGSL });
  const presentLayout = device.createPipelineLayout({ bindGroupLayouts: [bgl] });
  const blend = {
    color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  };
  const presentPipeline = (blended, fmt = format) => device.createRenderPipeline({
    layout: presentLayout,
    vertex: { module: presentModule, entryPoint: 'vs' },
    fragment: { module: presentModule, entryPoint: 'fs', targets: [blended ? { format: fmt, blend } : { format: fmt }] },
    primitive: { topology: 'triangle-list' },
  });
  const opaquePipeline = presentPipeline(false), blendedPipeline = presentPipeline(true);
  // the pipelines that draw into the texture of an effect (always rgba8unorm: the format of the canvas can be another one)
  let composedPipes = null;
  const pipesFor = (intoTexture) => {
    if (!intoTexture || format === 'rgba8unorm') return { opaque: opaquePipeline, blended: blendedPipeline };
    if (!composedPipes) composedPipes = { opaque: presentPipeline(false, 'rgba8unorm'), blended: presentPipeline(true, 'rgba8unorm') };
    return composedPipes;
  };
  const nearest = device.createSampler({ magFilter: 'nearest', minFilter: 'nearest', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
  const linear = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
  const ubuf = device.createBuffer({ size: SLOT * MAX_DRAWS, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const udata = new Float32Array((SLOT * MAX_DRAWS) / 4);
  const presentGroups = new WeakMap();                      // texture object -> { nearest, linear } bind groups
  function presentGroup(tex, smooth) {
    let g = presentGroups.get(tex);
    if (!g) { g = {}; presentGroups.set(tex, g); }
    const key = smooth ? 'linear' : 'nearest';
    if (!g[key]) {
      g[key] = device.createBindGroup({
        layout: bgl,
        entries: [
          { binding: 0, resource: { buffer: ubuf, offset: 0, size: 64 } },
          { binding: 1, resource: tex.t.createView() },
          { binding: 2, resource: smooth ? linear : nearest },
        ],
      });
    }
    return g[key];
  }

  function ensureExt(slot, k) {
    let tex = slot === 'ext' ? ext : extHud;
    if (!tex || tex.w !== W * k || tex.h !== H * k) {
      if (tex) tex.t.destroy();
      tex = makeTex(W * k, H * k);
      if (slot === 'ext') ext = tex; else extHud = tex;
    }
    return tex;
  }
  function setExt(slot, bytes, k) {
    upload(ensureExt(slot, k), bytes);
  }

  // ---- Depixelizing Pixel Art: the rendering stage on the card (depixel-shaders.js); the graph comes from the CPU (depixel.c) ----
  let dpPipeline = null, dpBgl = null, dpTex = null, dpUbuf = null;
  function depixelRender(picture, graph, k, slot = 'ext') {
    if (!dpPipeline) {
      const sample = { sampleType: 'unfilterable-float' };
      dpBgl = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
          { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: sample },
          { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: sample },
          { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: sample },
          { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: sample },
        ],
      });
      const module = device.createShaderModule({ code: wgslDepixel() });
      dpPipeline = device.createRenderPipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [dpBgl] }),
        vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba8unorm' }] },
        primitive: { topology: 'triangle-list' },
      });
      const data = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST;
      dpTex = {
        pic: makeTex(W, H),
        sim: device.createTexture({ size: [DEPIXEL_SIM_W, DEPIXEL_SIM_H], format: 'r8unorm', usage: data }),
        nodeA: device.createTexture({ size: [DEPIXEL_NODES_W, DEPIXEL_NODES_H], format: 'rgba32float', usage: data }),
        nodeB: device.createTexture({ size: [DEPIXEL_NODES_W, DEPIXEL_NODES_H], format: 'rgba32float', usage: data }),
      };
      dpUbuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    }
    upload(dpTex.pic, picture);
    device.queue.writeTexture({ texture: dpTex.sim }, graph.sim, { bytesPerRow: DEPIXEL_SIM_W, rowsPerImage: DEPIXEL_SIM_H }, [DEPIXEL_SIM_W, DEPIXEL_SIM_H]);
    device.queue.writeTexture({ texture: dpTex.nodeA }, graph.nodeA, { bytesPerRow: DEPIXEL_NODES_W * 16, rowsPerImage: DEPIXEL_NODES_H }, [DEPIXEL_NODES_W, DEPIXEL_NODES_H]);
    device.queue.writeTexture({ texture: dpTex.nodeB }, graph.nodeB, { bytesPerRow: DEPIXEL_NODES_W * 16, rowsPerImage: DEPIXEL_NODES_H }, [DEPIXEL_NODES_W, DEPIXEL_NODES_H]);
    device.queue.writeBuffer(dpUbuf, 0, new Float32Array([k, 0, 0, 0]));
    const target = ensureExt(slot, k);
    const group = device.createBindGroup({
      layout: dpBgl,
      entries: [
        { binding: 0, resource: { buffer: dpUbuf } },
        { binding: 1, resource: dpTex.pic.t.createView() },
        { binding: 2, resource: dpTex.sim.createView() },
        { binding: 3, resource: dpTex.nodeA.createView() },
        { binding: 4, resource: dpTex.nodeB.createView() },
      ],
    });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: target.t.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }],
    });
    pass.setPipeline(dpPipeline);
    pass.setBindGroup(0, group);
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
    return true;
  }

  // ---- the effects (effect-shaders.js): SameBoy's CRT, Flat CRT, LCD and Monochrome LCD.  The frame is drawn into a texture of its own (the draws below, as
  // ever), and a second pass draws that texture on the canvas through an effect shader; the canvas then has one pixel for each pixel of the screen (frame.effect:
  // ow x oh pixels, the frame seen as lw x lh cells) ----
  const effectModules = new Map();                              // name -> shader module, for the effects that compiled
  const effectBgl = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
    ],
  });
  const effectLayout = device.createPipelineLayout({ bindGroupLayouts: [effectBgl] });
  const effectPipelines = new Map();
  const effectPipeline = (name) => {
    let p = effectPipelines.get(name);
    if (!p) {
      const module = effectModules.get(name);
      p = device.createRenderPipeline({
        layout: effectLayout,
        vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: [{ format }] },
        primitive: { topology: 'triangle-list' },
      });
      effectPipelines.set(name, p);
    }
    return p;
  };
  const effectUbuf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const effectGroups = new WeakMap();                           // the texture of the frame -> its bind group
  let composed = null;
  function ensureComposed(w, h) {
    if (!composed || composed.w !== w || composed.h !== h) {
      if (composed) composed.t.destroy();
      composed = makeTex(w, h);
    }
    return composed;
  }
  function effectGroup(tex) {
    let g = effectGroups.get(tex);
    if (!g) {
      g = device.createBindGroup({ layout: effectBgl, entries: [{ binding: 0, resource: { buffer: effectUbuf } }, { binding: 1, resource: tex.t.createView() }, { binding: 2, resource: linear }] });
      effectGroups.set(tex, g);
    }
    return g;
  }

  // ---- the frame ----
  function draw(frame) {
    if (lost) return;
    const { cw, ch } = frame;
    const eff = frame.effect && effectModules.has(frame.effect.name) ? frame.effect : null;
    const tw = eff ? eff.ow : cw, th = eff ? eff.oh : ch;
    if (canvas.width !== tw || canvas.height !== th) { canvas.width = tw; canvas.height = th; }
    const encoder = device.createCommandEncoder();
    const algo = frame.algo || '', akey = algo ? `${algo}@${frame.scale || 0}${optionsKey(algo)}` : '';
    if (algo) {
      if (srcDirty || scaledAlgo !== akey) { scaledSrc = encodeScaler(encoder, algo, src, 'src', frame.scale); scaledAlgo = akey; srcDirty = false; }
      if (hudPresent && (hudDirty || scaledHudAlgo !== akey)) { scaledHud = encodeScaler(encoder, algo, hud, 'hud', frame.scale); scaledHudAlgo = akey; hudDirty = false; }
    } else {
      scaledAlgo = '';
      scaledHudAlgo = '';
    }
    const pic = algo ? scaledSrc : (frame.top === 'ext' && ext ? ext : src);
    const bar = algo ? scaledHud : (extHud || hud);

    const draws = frame.draws.slice(0, MAX_DRAWS);
    draws.forEach((d, i) => {
      const o = (i * SLOT) / 4;
      udata[o] = cw; udata[o + 1] = ch; udata[o + 2] = d.mode; udata[o + 3] = 0;
      udata.set(d.dst, o + 4);
      udata.set(d.src, o + 8);
      if (d.crt) udata.set([1, d.crt.origin, d.crt.ky, 0], o + 12);
      else udata.set([0, 0, 1, 0], o + 12);
    });
    device.queue.writeBuffer(ubuf, 0, udata, 0, (draws.length * SLOT) / 4);

    const target = eff ? ensureComposed(cw, ch) : null, pipes = pipesFor(!!eff);
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: eff ? target.t.createView() : context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
    });
    draws.forEach((d, i) => {
      pass.setPipeline(d.mode === 0 ? pipes.opaque : pipes.blended);
      pass.setBindGroup(0, presentGroup(d.tex === 'bar' ? bar : pic, frame.smooth), [i * SLOT]);
      if (d.scissor) {
        const x = Math.max(0, Math.floor(d.scissor[0])), y = Math.max(0, Math.floor(d.scissor[1]));
        const w = Math.min(cw, Math.floor(d.scissor[0] + d.scissor[2])) - x, h = Math.min(ch, Math.floor(d.scissor[1] + d.scissor[3])) - y;
        if (w <= 0 || h <= 0) return;
        pass.setScissorRect(x, y, w, h);
      } else {
        pass.setScissorRect(0, 0, cw, ch);
      }
      pass.draw(3);
    });
    pass.end();
    if (eff) {
      device.queue.writeBuffer(effectUbuf, 0, new Float32Array([eff.ow, eff.oh, eff.lw, eff.lh, eff.avg ? 1 : 0, 0, 0, 0]));
      const second = encoder.beginRenderPass({
        colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
      });
      second.setPipeline(effectPipeline(eff.name));
      second.setBindGroup(0, effectGroup(target));
      second.draw(3);
      second.end();
    }
    device.queue.submit([encoder.finish()]);
  }

  async function readTexture(tex) {
    const bytesPerRow = Math.ceil((tex.width * 4) / 256) * 256;
    const buf = device.createBuffer({ size: bytesPerRow * tex.height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow }, [tex.width, tex.height]);
    device.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const raw = new Uint8Array(buf.getMappedRange());
    const out = new Uint32Array(tex.width * tex.height);
    for (let y = 0; y < tex.height; y++) out.set(new Uint32Array(raw.buffer.slice(raw.byteOffset + y * bytesPerRow, raw.byteOffset + y * bytesPerRow + tex.width * 4)), y * tex.width);
    buf.unmap();
    buf.destroy();
    return out;
  }

  await Promise.all(EFFECT_NAMES.map(async (name) => {
    const module = device.createShaderModule({ code: wgslEffect(name) });
    const errors = (await module.getCompilationInfo()).messages.filter((m) => m.type === 'error');
    if (errors.length) console.warn(`the effect ${name} did not compile: ${errors.map((m) => m.message).join('; ')}`);
    else effectModules.set(name, module);
  }));

  return {
    kind: 'webgpu',
    canvas,
    get lost() { return lost; },
    info() {
      const i = adapter.info || {};
      return `WebGPU ${[i.vendor, i.architecture, i.description].filter(Boolean).join(' ') || 'adapter'}, canvas ${format}`;
    },
    setPicture(px) { upload(src, px); srcDirty = true; },
    setHud(px) { upload(hud, px); hudDirty = true; hudPresent = true; },
    setExternal(bytes, k) { setExt('ext', bytes, k); },
    setExternalHud(bytes, k) { setExt('extHud', bytes, k); },
    supports() { return true; },
    /** The screen effects (effect-shaders.js) this renderer can run. */
    get effects() { return EFFECT_NAMES.filter((n) => effectModules.has(n)); },
    depixel: true,
    depixelRender,
    /** Depixelizing as depixelRender does it, and the result as 0xAABBGGRR pixels (for tests). */
    async depixelOnly(picture, graph, k) {
      depixelRender(picture, graph, k);
      return readTexture(ext.t);
    },
    draw,
    async finish() { await device.queue.onSubmittedWorkDone(); },
    /** The canvas as 0xAABBGGRR pixels (the format of the canvas is BGRA on some systems: swapped to RGBA here); call it right after draw(). */
    async readCanvas() {
      const tex = context.getCurrentTexture();
      const px = await readTexture(tex);
      if (format.startsWith('bgra')) for (let i = 0; i < px.length; i++) { const v = px[i]; px[i] = (v & 0xff00ff00) | ((v & 0xff) << 16) | ((v >>> 16) & 0xff); }
      return px;
    },
    /** A 320x200 picture through a shader scaler: the result, 640x400 pixels for 2x (the scale the scaler makes first when none is given) (for tests). */
    async scaleOnly(pixels, name, scale = 0) {
      upload(src, pixels);
      srcDirty = true;
      const encoder = device.createCommandEncoder();
      const out = encodeScaler(encoder, name, src, 'src', scale);
      device.queue.submit([encoder.finish()]);
      scaledAlgo = '';
      return readTexture(out.t);
    },
    /** The same for a picture of any size (w x h pixels, as 0xAABBGGRR): the result is w*scale x h*scale (for tests of the cascade of runs). */
    async scaleRaw(pixels, w, h, name, scale = 0) {
      const tex = makeTex(w, h);
      upload(tex, pixels);
      const encoder = device.createCommandEncoder();
      const out = encodeScaler(encoder, name, tex, 'raw', scale);
      device.queue.submit([encoder.finish()]);
      const px = await readTexture(out.t);
      tex.t.destroy();
      return px;
    },
    dispose() { device.destroy(); },
    scalers: SCALER_NAMES,
  };
}
