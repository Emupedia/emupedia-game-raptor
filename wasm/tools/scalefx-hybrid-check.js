// Checks ScaleFX-Hybrid (the passes `scalefxhybrid` of wasm/web/scaler-passes.js) against the original shader of libretro's common-shaders, scalefx-pass4-hybrid.cg
// (Copyright (c) 2016 Sp00kyFox, MIT), which is the one pass the hybrid changes (and pass 1, whose SFX_SAA parameter the preset sets to 0.0: that is one constant).
//
// It runs in the page, with the game running (the pictures include frames of the game itself).  Load it into the page (Playwright: page.addScriptTag({ path }), or paste
// it into the console) and call
//
//   await window.__hybridCheck()                    // { games: 4, seed: 1 } are the defaults
//
// It makes its own WebGL2 context (needs float render targets) and, for every picture, runs passes 0 to 3 of the hybrid (the code under test; passes 0, 2 and 3 are
// ScaleFX's, which were checked against their originals before), then pass 4 twice on the same inputs: the one of the port, and the original Cg pass translated to GLSL ES
// 3.00 line by line (below: texture coordinates, fract, the ternaries, the float4x3 as arrays), which is the reference.  Opaque pictures must give identical pixels; the
// report counts the pixels that differ and the largest difference of a channel.  The pictures with transparency are only checked for what the port promises (no
// translucent fringe: every pixel of the result is as opaque or as transparent as the picture's pixels are, alpha 0 or 255).  It also says how many pixels of the
// result differ from plain ScaleFX's (pass 4 of scalefx on the same inputs): the reverse antialiasing is at work when that is not zero.

(() => {
  const W = 320, H = 200;

  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  }
  function makePictures(rand) {
    const pics = [];
    const colour = (a = 255) => ((a << 24) | (Math.floor(rand() * 256) << 16) | (Math.floor(rand() * 256) << 8) | Math.floor(rand() * 256)) >>> 0;
    for (const [kind, n, block, hole] of [['blocks', 5, 6, 0], ['blocks', 3, 3, 0], ['noise', 16, 1, 0], ['hud', 6, 5, 0.45]]) {
      const palette = Array.from({ length: n }, () => colour()), px = new Uint32Array(W * H), cells = new Map();
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const key = `${Math.floor(x / block)},${Math.floor(y / block)}`;
          if (!cells.has(key) || block === 1) cells.set(key, rand() < hole ? 0 : palette[Math.floor(rand() * n)]);
          px[y * W + x] = cells.get(key);
        }
      }
      pics.push({ kind, opaque: hole === 0, px });
    }
    // a gradient with a few shapes on it and a little noise: where the reverse antialiasing has most to do
    const grad = new Uint32Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let r = Math.floor(x * 255 / W), g = Math.floor(y * 255 / H), b = 128 + Math.floor(30 * Math.sin(x / 9));
        if (((x - 90) ** 2 + (y - 100) ** 2) < 1600 || (x > 180 && x < 260 && y > 40 && y < 120 && ((x + y) % 24) < 12)) { r = 255 - r; b = 40; }
        if (rand() < 0.03) g = Math.floor(rand() * 256);
        grad[y * W + x] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
      }
    }
    pics.push({ kind: 'gradient', opaque: true, px: grad });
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
      out.push({ kind: 'game', opaque: true, px });
    }
    return out;
  }

  // scalefx-pass4-hybrid.cg as GLSL ES 3.00: decal = the result of pass 3 (the tags), prev5 = the picture (PASSPREV5), both 320x200, the result 3x of that.  texCoord is
  // what the vertex shader hands over: the middle of the result pixel in the texture of the pass; the originals' float3 are vec3 and its float4x3 three arrays.
  const ORIGINAL = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D decal;
uniform sampler2D prev5;
uniform vec2 texture_size;
out vec4 oc;
#define SFX_RAA 2.0
vec4 loadCrn(vec4 x) { return floor(mod(x * 80.0 + 0.5, 9.0)); }
vec4 loadMid(vec4 x) { return floor(mod(x * 8.888888 + 0.055555, 9.0)); }
vec3 res2x(vec3 pre2, vec3 pre1, vec3 px, vec3 pos1, vec3 pos2) {
  vec3 pre[4];
  vec3 pos[4];
  vec3 df[4];
  pre[0] = pre2; pre[1] = pre1; pre[2] = px; pre[3] = pos1;
  pos[0] = pre1; pos[1] = px; pos[2] = pos1; pos[3] = pos2;
  for (int i = 0; i < 4; i++) { df[i] = pos[i] - pre[i]; }
  vec3 m = mix(px, 1.0 - px, step(px, vec3(0.5)));
  m = SFX_RAA * min(m, min(abs(df[1]), abs(df[2])));
  vec3 t = (7.0 * (df[1] + df[2]) - 3.0 * (df[0] + df[3])) / 16.0;
  return clamp(t, -m, m);
}
void main() {
  vec2 texCoord = gl_FragCoord.xy / (texture_size * 3.0);
  vec2 ps = 1.0 / texture_size;
  float dx = ps.x, dy = ps.y;
  vec4 t1 = texCoord.xxxy + vec4(0.0, -dx, -2.0 * dx, 0.0);
  vec4 t2 = texCoord.xyxy + vec4(dx, 0.0, 2.0 * dx, 0.0);
  vec4 t3 = texCoord.xyxy + vec4(0.0, -dy, 0.0, -2.0 * dy);
  vec4 t4 = texCoord.xyxy + vec4(0.0, dy, 0.0, 2.0 * dy);
  vec4 E = texture(decal, texCoord);
  vec2 fc = fract(texCoord * texture_size);
  vec2 fp = floor(3.0 * fc);
  vec4 hn = texture(decal, texCoord + vec2(fp.x - 1.0, 0.0) / texture_size);
  vec4 vn = texture(decal, texCoord + vec2(0.0, fp.y - 1.0) / texture_size);
  vec4 crn = loadCrn(E), hc = loadCrn(hn), vc = loadCrn(vn);
  vec4 mid = loadMid(E), hm = loadMid(hn), vm = loadMid(vn);
  vec3 res = fp.y == 0.0 ? (fp.x == 0.0 ? vec3(crn.x, hc.y, vc.w) : fp.x == 1.0 ? vec3(mid.x, 0.0, vm.z) : vec3(crn.y, hc.x, vc.z)) : (fp.y == 1.0 ? (fp.x == 0.0 ? vec3(mid.w, hm.y, 0.0) : fp.x == 1.0 ? vec3(0.0) : vec3(mid.y, hm.w, 0.0)) : (fp.x == 0.0 ? vec3(crn.w, hc.z, vc.x) : fp.x == 1.0 ? vec3(mid.z, 0.0, vm.x) : vec3(crn.z, hc.w, vc.y)));
  vec3 E0 = texture(prev5, t1.xw).rgb;
  vec3 B0 = texture(prev5, t3.xy).rgb, B1 = texture(prev5, t3.zw).rgb, H0 = texture(prev5, t4.xy).rgb, H1 = texture(prev5, t4.zw).rgb;
  vec3 D0 = texture(prev5, t1.yw).rgb, D1 = texture(prev5, t1.zw).rgb, F0 = texture(prev5, t2.xy).rgb, F1 = texture(prev5, t2.zw).rgb;
  vec3 sfx = res.x == 1.0 ? D0 : res.x == 2.0 ? D1 : res.x == 3.0 ? F0 : res.x == 4.0 ? F1 : res.x == 5.0 ? B0 : res.x == 6.0 ? B1 : res.x == 7.0 ? H0 : H1;
  vec2 w = 2.0 * fc - 1.0;
  w.x = res.y == 0.0 ? w.x : 0.0;
  w.y = res.z == 0.0 ? w.y : 0.0;
  vec3 r1 = res2x(D1, D0, E0, F0, F1);
  vec3 r2 = res2x(B1, B0, E0, H0, H1);
  vec3 a = min(min(min(min(B0, D0), E0), F0), H0);
  vec3 b = max(max(max(max(B0, D0), E0), F0), H0);
  vec3 raa = clamp(E0 + w.x * r1 + w.y * r2, a, b);
  oc = vec4(res.x != 0.0 ? sfx : raa, 1.0);
}
`;

  window.__hybridCheck = async function hybridCheck({ games = 4, seed = 1 } = {}) {
    const { glslPass, passDefinition } = await import(new URL('scaler-passes.js', location.href).href);
    const hybrid = passDefinition('scalefxhybrid'), plain = passDefinition('scalefx');
    if (!hybrid) return { error: 'no scalefxhybrid in scaler-passes.js' };
    const canvas = document.createElement('canvas');
    canvas.width = W * 3; canvas.height = H * 3;
    const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true, alpha: true, premultipliedAlpha: false });
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) return { error: 'WebGL2 with float render targets is needed' };

    const shader = (type, text) => {
      const o = gl.createShader(type);
      gl.shaderSource(o, text);
      gl.compileShader(o);
      if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(`${gl.getShaderInfoLog(o)}\n${text}`);
      return o;
    };
    const VS = '#version 300 es\nvoid main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }\n';
    const program = (fragment) => {
      const p = gl.createProgram();
      gl.attachShader(p, shader(gl.VERTEX_SHADER, VS));
      gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fragment));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      return p;
    };
    const makeTex = (w, h, float) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, float ? gl.RGBA32F : gl.RGBA8, w, h);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      return { t, w, h };
    };
    const fbo = gl.createFramebuffer();
    const draw = (prog, inputs, uniforms, target) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.t, 0);
      gl.viewport(0, 0, target.w, target.h);
      gl.disable(gl.BLEND);
      gl.useProgram(prog);
      inputs.forEach(([name, tex], j) => {
        gl.activeTexture(gl.TEXTURE0 + j);
        gl.bindTexture(gl.TEXTURE_2D, tex.t);
        gl.uniform1i(gl.getUniformLocation(prog, name), j);
      });
      for (const [name, x, y] of uniforms) gl.uniform2f(gl.getUniformLocation(prog, name), x, y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const read = (target) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.t, 0);
      const raw = new Uint8Array(target.w * target.h * 4);
      gl.readPixels(0, 0, target.w, target.h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      return raw;
    };
    const programs = (name) => passDefinition(name).passes.map((ps, i) => program(glslPass(name, i, true)));
    const hybridProgs = programs('scalefxhybrid'), plainProg = programs('scalefx')[4], originalProg = program(ORIGINAL);

    const src = makeTex(W, H, false);
    const originalOut = makeTex(W * 3, H * 3, false), hybridOut = makeTex(W * 3, H * 3, false), plainOut = makeTex(W * 3, H * 3, false);
    const mids = hybrid.passes.slice(0, 4).map((ps) => makeTex(W * ps.out, H * ps.out, !!ps.float));
    const texOf = (ref) => (ref === 'src' ? src : mids[Number(ref.slice(1))]);

    const pics = [...(await gamePictures(games)), ...makePictures(rng(seed))];
    const report = {};
    for (const pic of pics) {
      gl.bindTexture(gl.TEXTURE_2D, src.t);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pic.px.buffer, pic.px.byteOffset, pic.px.byteLength));
      hybrid.passes.slice(0, 4).forEach((ps, i) => draw(hybridProgs[i], ps.inputs.map((ref, j) => [`uT${j}`, texOf(ref)]), [], mids[i]));
      draw(hybridProgs[4], hybrid.passes[4].inputs.map((ref, j) => [`uT${j}`, texOf(ref)]), [], hybridOut);
      draw(originalProg, [['decal', mids[3]], ['prev5', src]], [['texture_size', W, H]], originalOut);
      // plain ScaleFX's last pass on the hybrid's own tags (so that only pass 4 differs)
      draw(plainProg, plain.passes[4].inputs.map((ref, j) => [`uT${j}`, texOf(ref)]), [], plainOut);
      const mine = read(hybridOut), orig = read(originalOut), base = read(plainOut);
      const row = report[pic.kind] || (report[pic.kind] = { pictures: 0, differFromOriginal: 0, maxChannelDiff: 0, differFromScaleFX: 0, translucentPixels: 0, pixels: W * H * 9 });
      row.pictures++;
      for (let i = 0; i < mine.length; i += 4) {
        if (pic.opaque) {
          let d = 0;
          for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(mine[i + c] - orig[i + c]));
          if (d) { row.differFromOriginal++; row.maxChannelDiff = Math.max(row.maxChannelDiff, d); }
        } else if (mine[i + 3] !== 0 && mine[i + 3] !== 255) row.translucentPixels++;
        if (mine[i] !== base[i] || mine[i + 1] !== base[i + 1] || mine[i + 2] !== base[i + 2] || mine[i + 3] !== base[i + 3]) row.differFromScaleFX++;
      }
    }
    return report;
  };
})();
