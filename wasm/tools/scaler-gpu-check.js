// Checks the GPU versions of the pixel-art scalers (wasm/web/scaler-shaders.js, run by the WebGL, WebGL2 and WebGPU renderers) against the
// C versions in the game's module (wasm/platform/scalers/scalers.c, which scaler-test.mjs has compared with the JavaScript they come from).
//
// It runs in the page, with the game running (the C scalers live in the game's module and the pictures include frames of the game itself).
// Load it into the page (Playwright: page.addScriptTag({ path }), or paste it into the console) and call
//
//   await window.__gpuCheck('webgl2')                         // or 'webgl', 'webgpu'; all scalers
//   await window.__gpuCheck('webgl', { names: ['epx'] })
//   await window.__gpuCheck('webgl2', { names: ['cleanedge'], originalGlsl: <the text of wasm/tools/cleanedge-original.glsl> })
//
// With originalGlsl (cleanEdge's own shader, torcado's, MIT) the original is run too, in WebGL2, and the report says how many pixels the
// C scaler and the shader differ from it (cpuVsOriginal, gpuVsOriginal): it is the reference for cleanEdge, which has no JavaScript version.
//
// `await window.__scaleCheck('webgl2', { names: ['epx', 'xbrz'], scales: [3, 4, 6, 8] })` is the same for the scales above 2x (the Scale dropdown): see
// the comment before it at the end of this file (it needs no C scaler: the cascade of runs is checked against the shader itself, cleanEdge against its
// own shader at that factor).
//
// __gpuCheck returns, for every scaler, how many pixels of how many differ from the C result on each kind of picture:
//   game     frames of the game as they are on the screen now (a few, 700 ms apart)
//   blocks   random pictures of a few colours in blocks, opaque
//   hud      the same with fully transparent blocks, like the information bar
//   alpha    random half-transparent pixels, which the game never makes (the scalers' alpha rules matter only here)
//   noise    16 random colours per pixel

(() => {
  const W = 320, H = 200;
  const IDS = { epx: 1, mmpx: 2, xbr: 3, xbra: 4, hq2x: 5, bilinear: 6, ubilinear: 7, eagle: 8, sai2x: 9, supersai: 10, supereagle: 11, cleanedge: 14, hq3x: 15, hq4x: 16, scale3x: 22 };
  const FAC = { hq3x: 3, hq4x: 4, scale3x: 3 };                    // how many times as large the result is (2 for the others)

  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  }
  function makePictures(rand) {
    const pics = [];
    const palette = (n, alpha) => Array.from({ length: n }, () => {
      const a = alpha === 'random' ? Math.floor(rand() * 256) : 255;
      return ((a << 24) | (Math.floor(rand() * 256) << 16) | (Math.floor(rand() * 256) << 8) | Math.floor(rand() * 256)) >>> 0;
    });
    for (const [kind, n, block, alpha, hole] of [['blocks', 5, 6, 'opaque', 0], ['blocks', 3, 3, 'opaque', 0], ['hud', 6, 5, 'opaque', 0.45], ['alpha', 5, 4, 'random', 0], ['noise', 16, 1, 'opaque', 0]]) {
      const colours = palette(n, alpha), px = new Uint32Array(W * H);
      const cells = new Map();
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const key = `${Math.floor(x / block)},${Math.floor(y / block)}`;
          if (!cells.has(key) || block === 1) cells.set(key, rand() < hole ? 0 : colours[Math.floor(rand() * n)]);
          px[y * W + x] = cells.get(key);
        }
      }
      pics.push({ kind, px });
    }
    return pics;
  }
  async function gamePictures(count) {
    const M = window.__raptor.module, out = [];
    for (let n = 0; n < count; n++) {
      await new Promise((r) => setTimeout(r, 700));
      const mem = M.HEAPU8, fb = M._wasm_get_fb(), pal = M._wasm_get_pal(), p32 = new Uint32Array(256);
      for (let i = 0; i < 256; i++) {
        const r = mem[pal + i * 3] & 63, g = mem[pal + i * 3 + 1] & 63, b = mem[pal + i * 3 + 2] & 63;
        p32[i] = 0xff000000 | (((b << 2) | (b >> 4)) << 16) | (((g << 2) | (g >> 4)) << 8) | ((r << 2) | (r >> 4));
      }
      const px = new Uint32Array(W * H);
      for (let i = 0; i < W * H; i++) px[i] = p32[mem[fb + i]];
      out.push({ kind: 'game', px });
    }
    return out;
  }

  // cleanEdge's own shader (Shadertoy form) run in WebGL2 for a 2x result: it reads the picture as `size` and puts the result pixel
  // at fragCoord / 2 of it, which is what the gist's Godot version does with UV; the result is 640x400 pixels, row 0 first
  function makeOriginalRunner(source, K = 2) {
    const canvas = document.createElement('canvas');
    canvas.width = W * K; canvas.height = H * K;
    const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true, alpha: true, premultipliedAlpha: false });
    if (!gl) throw new Error('no WebGL2 for the original shader');
    const body = source
      .replace('vec2 size = iResolution.xy;', `vec2 size = vec2(${W}.0, ${H}.0);`)
      .replace('vec2 px = fragCoord.xy/iResolution.xy*size;', `vec2 px = fragCoord.xy / ${K}.0;`)
      .replace(/texture\(iChannel0,/g, 'texture(uTex,');
    const frag = `#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nuniform sampler2D uTex;\nout vec4 oc;\n${body}\nvoid main() { mainImage(oc, gl_FragCoord.xy); }\n`;
    const sh = (type, text) => {
      const o = gl.createShader(type);
      gl.shaderSource(o, text);
      gl.compileShader(o);
      if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o));
      return o;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, '#version 300 es\nin vec2 a;\nvoid main() { gl_Position = vec4(a, 0.0, 1.0); }\n'));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, frag));
    gl.bindAttribLocation(prog, 0, 'a');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, W, H);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.useProgram(prog);
    gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0);
    return (px) => {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(px.buffer, px.byteOffset, px.byteLength));
      gl.viewport(0, 0, W * K, H * K);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const raw = new Uint8Array(W * K * H * K * 4);
      gl.readPixels(0, 0, W * K, H * K, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      return new Uint32Array(raw.buffer);
    };
  }
  const countDiff = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };

  window.__gpuCheck = async function gpuCheck(rendererName, { names = Object.keys(IDS), games = 6, seed = 1, originalGlsl = '' } = {}) {
    const raptor = window.__raptor, M = raptor.module;
    const rend = await raptor.makeRenderer(rendererName);
    if (!rend) return { error: `no ${rendererName} renderer here` };
    const pics = [...(await gamePictures(games)), ...makePictures(rng(seed))];
    const report = {};
    const original = originalGlsl ? makeOriginalRunner(originalGlsl) : null;
    for (const name of names) {
      const row = {};
      for (const p of pics) {
        const gpu = await rend.scaleOnly(p.px, name);
        new Uint32Array(M.HEAPU8.buffer, M._wasm_scale_input(1), W * H).set(p.px);
        const o = M._wasm_scale_run(1, IDS[name]);
        const f = FAC[name] || 2;
        const cpu = new Uint32Array(M.HEAPU8.buffer.slice(o, o + W * H * f * f * 4));
        let diff = 0, first = null;
        for (let i = 0; i < cpu.length; i++) {
          if (cpu[i] !== gpu[i]) {
            diff++;
            if (!first) first = { x: i % (W * f), y: Math.floor(i / (W * f)), cpu: cpu[i].toString(16), gpu: gpu[i].toString(16) };
          }
        }
        const cell = row[p.kind] || (row[p.kind] = { pictures: 0, differing: 0, pixels: 0 });
        cell.pictures++;
        if (original && name === 'cleanedge') {
          const ref = original(p.px);
          cell.cpuVsOriginal = (cell.cpuVsOriginal || 0) + countDiff(cpu, ref);
          cell.gpuVsOriginal = (cell.gpuVsOriginal || 0) + countDiff(gpu, ref);
        }
        if (diff) { cell.differing++; cell.pixels += diff; if (!cell.first) cell.first = first; }
      }
      report[name] = row;
    }
    return report;
  };

  // Depixelizing Pixel Art: the rendering stage on the card against the whole C version (the graph stages of both are the same C code).  The pictures
  // are the same kinds as above; the card's floats and the C code's doubles may differ a little, so it counts the pixels that differ at all, those
  // that differ by more than 2 in some channel, and the largest difference.
  //   await window.__depixelCheck('webgl2')            // or 'webgl', 'webgpu'; { k: 4 } for the 4x
  window.__depixelCheck = async function depixelCheck(rendererName, { k = 2, games = 4, seed = 1 } = {}) {
    const raptor = window.__raptor, M = raptor.module;
    const rend = await raptor.makeRenderer(rendererName);
    if (!rend) return { error: `no ${rendererName} renderer here` };
    if (!rend.depixel) return { error: `${rendererName} cannot do the depixelizing stage here` };
    const { packDepixelGraph } = await import('/depixel-graph.js');
    const pics = [...(await gamePictures(games)), ...makePictures(rng(seed)).filter((p) => p.kind !== 'alpha')];
    const out = {};
    for (const p of pics) {
      const ptr = M._wasm_scale_input(0);
      new Uint32Array(M.HEAPU8.buffer, ptr, W * H).set(p.px);
      const t0 = performance.now();
      const graph = packDepixelGraph(M, ptr);
      const tGraph = performance.now() - t0;
      const gpu = await rend.depixelOnly(p.px, graph, k);
      new Uint32Array(M.HEAPU8.buffer, M._wasm_scale_input(1), W * H).set(p.px);
      const t1 = performance.now();
      const o = M._wasm_scale_run(1, k === 4 ? 13 : 12);
      const tCpu = performance.now() - t1;
      const cpu = new Uint32Array(M.HEAPU8.buffer.slice(o, o + W * H * k * k * 4));
      let diff = 0, big = 0, max = 0;
      for (let i = 0; i < cpu.length; i++) {
        if (cpu[i] === gpu[i]) continue;
        diff++;
        let m = 0;
        for (let sh = 0; sh < 32; sh += 8) m = Math.max(m, Math.abs(((cpu[i] >>> sh) & 255) - ((gpu[i] >>> sh) & 255)));
        if (m > 2) big++;
        if (m > max) max = m;
      }
      const c = out[p.kind] || (out[p.kind] = { pictures: 0, pixels: cpu.length, differing: 0, over2: 0, maxDelta: 0, graphMs: 0, cpuMs: 0 });
      c.pictures++; c.differing += diff; c.over2 += big; c.maxDelta = Math.max(c.maxDelta, max);
      c.graphMs += tGraph; c.cpuMs += tCpu;
    }
    for (const c of Object.values(out)) { c.graphMs = Math.round(c.graphMs / c.pictures); c.cpuMs = Math.round(c.cpuMs / c.pictures); }
    return out;
  };
  // The scales above 2x (the Scale dropdown).  For every scaler and scale it makes the result on the card, and checks
  //   cascade   (the scalers that make 2x and are run again for 4x and 8x) the result is what the 2x shader makes of the result of the run before
  //             it, as a picture of its own (scaleRaw): the number of pixels that differ, 0 when the runs are chained right
  //   original  (cleanEdge, with originalGlsl) the pixels that differ from torcado's own shader at that factor
  //   hash      of every result, to compare between the renderers (the same on all three, give or take a level in a channel on WebGPU)
  //   await window.__scaleCheck('webgl2', { names: ['epx'], scales: [4, 8] })
  const fnv = (a) => { let h = 2166136261; for (let i = 0; i < a.length; i++) h = Math.imul(h ^ a[i], 16777619); return (h >>> 0).toString(16); };
  window.__scaleCheck = async function scaleCheck(rendererName, { names = ['epx', 'xbrz', 'cleanedge'], scales = [3, 4, 6, 8], games = 2, seed = 1, originalGlsl = '' } = {}) {
    const raptor = window.__raptor;
    const rend = await raptor.makeRenderer(rendererName);
    if (!rend) return { error: `no ${rendererName} renderer here` };
    const pics = [...(await gamePictures(games)), ...makePictures(rng(seed)).slice(0, 3)];
    const report = {};
    for (const name of names) {
      for (const scale of scales) {
        const key = `${name}@${scale}`;
        const cell = report[key] = { pictures: 0, cascade: 0, original: 0, hashes: [] };
        let originalRun = null;
        for (const p of pics) {
          let out;
          try { out = await rend.scaleOnly(p.px, name, scale); } catch (e) { cell.error = String(e && e.message || e); break; }
          cell.pictures++;
          cell.size = `${out.length / (W * H * scale * scale)}`;
          cell.hashes.push(fnv(out));
          if (name === 'cleanedge' && originalGlsl) {
            originalRun = originalRun || makeOriginalRunner(originalGlsl, scale);
            const ref = originalRun(p.px);
            cell.original += countDiff(out, ref);
            if (!cell.first) {
              for (let i = 0; i < out.length; i++) {
                if (out[i] !== ref[i]) { cell.first = { x: i % (W * scale), y: Math.floor(i / (W * scale)), kind: p.kind, gpu: out[i].toString(16), original: ref[i].toString(16) }; break; }
              }
            }
          }
        }
      }
    }
    // the cascade: 4x = 2x of the 2x result, 8x = 2x of the 4x result (for the scalers that make 2x)
    for (const name of names) {
      if (['xbrz', 'cleanedge'].includes(name)) continue;
      for (const p of pics) {
        const r2 = await rend.scaleOnly(p.px, name, 2);
        const r4 = await rend.scaleOnly(p.px, name, 4);
        const again = await rend.scaleRaw(r2, W * 2, H * 2, name, 2);
        const cell = report[`${name}@4`] || (report[`${name}@4`] = { pictures: 0, cascade: 0, original: 0, hashes: [] });
        cell.cascade += countDiff(r4, again);
        if (scales.includes(8)) {
          const r8 = await rend.scaleOnly(p.px, name, 8);
          const again8 = await rend.scaleRaw(r4, W * 4, H * 4, name, 2);
          const cell8 = report[`${name}@8`] || (report[`${name}@8`] = { pictures: 0, cascade: 0, original: 0, hashes: [] });
          cell8.cascade += countDiff(r8, again8);
        }
      }
    }
    return report;
  };
})();
