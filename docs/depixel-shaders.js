// The rendering stage of "Depixelizing Pixel Art" as a fragment shader, for the WebGL, WebGL2 and WebGPU renderers.
//
// The graph stages (similarity graph, removing crossings, the graph of the cells, moving the nodes) are the C code of
// wasm/platform/scalers/depixel.c (sc_depixel_graph, in the worker's module or the game's); what comes out of them is what this shader reads:
//   uSim     the edges of every pixel, one byte each, in a (2w+1) x (2h+1) grid (the g channel of the final similarity graph)
//   uNodeA   one texel per node of the cell graph (two nodes for each 2x2 block of pixels, row after row): x, y of the corrected position, flags
//   uNodeB   one texel per node: its north, east, south and west neighbour (-1: none)
//   uPic     the picture the graph was made from
// For every pixel of the result it works out which of the four nearest pixels it can see (not behind a spline of the cell, which it builds from the
// nodes as the paper and Kreuzer's GPU version do), takes the pixels reachable from those through the similarity graph in a window of 6x6 and blends
// them with Gaussian weights.  It is written once in the dialect of scaler-shaders.js (plus integers, arrays and loops: toWGSL handles those) and is
// a translation of gauss_rasterize / build_cell_segments of depixel.c, which follow depixel-js (Jimb Esser, MIT), itself after Kreuzer's
// GaussRasterizer.frag (Felix Kreuzer, MIT).  See wasm/platform/scalers/NOTICE.md.
//
// The picture is 320x200 (the only size the page uses), so the sizes of the textures are constants.

import { toWGSL } from './scaler-shaders.js';

export const DEPIXEL_W = 320, DEPIXEL_H = 200;
export const DEPIXEL_NODES_W = 2 * (DEPIXEL_W - 1), DEPIXEL_NODES_H = DEPIXEL_H - 1;            // 638 x 199 nodes
export const DEPIXEL_SIM_W = 2 * DEPIXEL_W + 1, DEPIXEL_SIM_H = 2 * DEPIXEL_H + 1;              // 641 x 401

const F = (n) => n.toFixed(1);

const DIALECT = `
const float NW = ${F(DEPIXEL_NODES_W)};
const float NNODES = ${F(DEPIXEL_NODES_W * DEPIXEL_NODES_H)};
const float GM = 1.0204081632653061;

bool bit(float f, float b) {
  if (b < 0.5) { return true; }
  return fmod(floor(f / b), 2.0) > 0.5;
}
float valence(float f) {
  float v = 0.0;
  if (bit(f, 1.0)) { v += 1.0; }
  if (bit(f, 2.0)) { v += 1.0; }
  if (bit(f, 4.0)) { v += 1.0; }
  if (bit(f, 8.0)) { v += 1.0; }
  return v;
}
bool nvalid(float idx) { return idx >= 0.0 && idx < NNODES; }
float nflags(float idx) {
  if (!nvalid(idx)) { return 0.0; }
  return nodeA(idx).z;
}
vec2 npos(float idx) { return nodeA(idx).xy; }
float nbr(float idx, float dir) {
  if (!nvalid(idx)) { return -1.0; }
  vec4 b = nodeB(idx);
  if (dir == 128.0) { return b.x; }
  if (dir == 32.0) { return b.y; }
  if (dir == 8.0) { return b.z; }
  if (dir == 2.0) { return b.w; }
  return -1.0;
}

// the control points of the spline that leaves the node n0 in direction dir (get_cps of depixel.c)
vec2 getCps(float n0, float dir) {
  float cp0 = n0;
  float cp1 = -1.0;
  float fwd0 = 0.0;
  float fwd1 = 0.0;
  float fwd2 = 0.0;
  float back = 0.0;
  float d0 = 0.0;
  float d1 = 0.0;
  if (dir == 128.0) {
    fwd0 = 16.0; fwd1 = 32.0; fwd2 = 128.0; back = 64.0; d0 = 32.0; d1 = 2.0;
  } else if (dir == 32.0) {
    fwd0 = 32.0; fwd1 = 64.0; fwd2 = 16.0; back = 128.0; d0 = 8.0; d1 = 128.0;
  } else if (dir == 8.0) {
    fwd0 = 64.0; fwd1 = 128.0; fwd2 = 32.0; back = 16.0; d0 = 2.0; d1 = 32.0;
  } else if (dir == 2.0) {
    fwd0 = 128.0; fwd1 = 16.0; fwd2 = 64.0; back = 32.0; d0 = 128.0; d1 = 8.0;
  }
  float nf = nflags(n0);
  if (bit(nf, back)) {
    float which = -1.0;
    float nn = -1.0;
    if (bit(nf, fwd0)) {
      nn = nbr(n0, dir);
      which = 0.0;
    } else if (bit(nf, fwd1)) {
      nn = nbr(n0, d0);
      which = 1.0;
    } else if (bit(nf, fwd2)) {
      nn = nbr(n0, d1);
      which = 2.0;
    }
    if (which > -0.5) {
      if (bit(nflags(nn), 256.0)) { cp1 = nn + 1.0; } else { cp1 = nn; }
    }
  } else if (bit(nf, 256.0)) {
    cp0 += 1.0;
  }
  return vec2(cp0, cp1);
}

vec2 splinePt(vec2 p0, vec2 p1, vec2 p2, float t) {
  float t2 = 0.5 * t * t;
  float a = t2 - t + 0.5;
  float b = -2.0 * t2 + t + 0.5;
  return a * p0 + b * p1 + t2 * p2;
}
bool inter(vec2 a0, vec2 a1, vec2 b0, vec2 b1) {
  vec2 r = a1 - a0;
  vec2 s = b1 - b0;
  float rXs = r.x * s.y - r.y * s.x;
  if (rXs == 0.0) { return false; }
  vec2 ba = b0 - a0;
  float t = (ba.x * s.y - ba.y * s.x) / rXs;
  if (t < 0.0 || t > 1.0) { return false; }
  float u = (ba.x * r.y - ba.y * r.x) / rXs;
  if (u < 0.0 || u > 1.0) { return false; }
  return true;
}

// infl: which of the four nearest pixels (upper left, upper right, lower left, lower right) can still be seen from the fragment cs; the spline through the
// nodes i0, i1, i2 (control points) is cut into five straight pieces and takes away the pixels whose line to cs crosses one of them.  A node that does not
// exist makes numbers that are not numbers, and then every line crosses (as in the JavaScript).
vec4 spl(vec4 infl, vec2 cs, float i0, float i1, float i2) {
  if (!nvalid(i0) || !nvalid(i1) || !nvalid(i2)) { return vec4(0.0); }
  vec2 fl = floor(cs);
  vec2 ce = ceil(cs);
  vec2 ul = vec2(fl.x, ce.y);
  vec2 ur = vec2(ce.x, ce.y);
  vec2 ll = vec2(fl.x, fl.y);
  vec2 lr = vec2(ce.x, fl.y);
  vec2 p0 = npos(i0);
  vec2 p1 = npos(i1);
  vec2 p2 = npos(i2);
  // the curve is a weighted average of its control points (all weights positive): when their bounding box is clear of the block of the fragment,
  // so is the curve and nothing it could cross is left to find (the same shortcut as collect_segments of depixel.c)
  vec2 lo = min(p0, min(p1, p2));
  vec2 hi = max(p0, max(p1, p2));
  if (hi.x < fl.x - 0.000001 || lo.x > fl.x + 1.000001 || hi.y < fl.y - 0.000001 || lo.y > fl.y + 1.000001) { return infl; }
  vec4 r = infl;
  vec2 a = splinePt(p0, p1, p2, 0.0);
  for (int i = 1; i <= 5; i++) {
    vec2 b = splinePt(p0, p1, p2, float(i) * 0.2);
    if (r.x > 0.5 && inter(cs, ul, a, b)) { r.x = 0.0; }
    if (r.y > 0.5 && inter(cs, ur, a, b)) { r.y = 0.0; }
    if (r.z > 0.5 && inter(cs, ll, a, b)) { r.z = 0.0; }
    if (r.w > 0.5 && inter(cs, lr, a, b)) { r.w = 0.0; }
    a = b;
  }
  return r;
}
// the spline (n, c0, c1) with its second control point missing when c1 is -1
vec4 spl2(vec4 infl, vec2 cs, float n, vec2 c) {
  if (c.y > -1.0) { return spl(infl, cs, n, c.x, c.y); }
  return spl(infl, cs, n, c.x, c.x);
}

// the splines of the two nodes of the block of cells whose first node is base (build_cell_segments of depixel.c)
vec4 cellInfl(vec2 cs, float base) {
  vec4 r = vec4(1.0);
  bool hasCorr = false;
  float f0 = nflags(base);
  if (f0 > 0.0) {
    vec4 nb0 = nodeB(base);
    float v0 = valence(f0);
    if (v0 == 1.0) {
      vec2 cp = vec2(-1.0, -1.0);
      if (bit(f0, 1.0)) { cp = getCps(nb0.x, 128.0); }
      else if (bit(f0, 2.0)) { cp = getCps(nb0.y, 32.0); }
      else if (bit(f0, 4.0)) { cp = getCps(nb0.z, 8.0); }
      else if (bit(f0, 8.0)) { cp = getCps(nb0.w, 2.0); }
      r = spl(r, cs, base, base, cp.x);
      r = spl2(r, cs, base, cp);
    } else if (v0 == 2.0 || v0 == 3.0) {
      bool v3 = v0 == 3.0;
      vec4 cpa = vec4(-1.0);
      bool found = false;
      float tDir = 0.0;
      float tNb = -1.0;
      if (v3) { hasCorr = true; }
      if (bit(f0, 1.0)) {
        if (v3 && !bit(f0, 16.0)) {
          tDir = 128.0; tNb = nb0.x;
        } else {
          vec2 tmp = getCps(nb0.x, 128.0);
          if (found) { cpa.z = tmp.x; cpa.w = tmp.y; } else { cpa.x = tmp.x; cpa.y = tmp.y; found = true; }
        }
      }
      if (bit(f0, 2.0)) {
        if (v3 && !bit(f0, 32.0)) {
          tDir = 32.0; tNb = nb0.y;
        } else {
          vec2 tmp = getCps(nb0.y, 32.0);
          if (found) { cpa.z = tmp.x; cpa.w = tmp.y; } else { cpa.x = tmp.x; cpa.y = tmp.y; found = true; }
        }
      }
      if (bit(f0, 4.0)) {
        if (v3 && !bit(f0, 64.0)) {
          tDir = 8.0; tNb = nb0.z;
        } else {
          vec2 tmp = getCps(nb0.z, 8.0);
          if (found) { cpa.z = tmp.x; cpa.w = tmp.y; } else { cpa.x = tmp.x; cpa.y = tmp.y; found = true; }
        }
      }
      if (bit(f0, 8.0)) {
        if (v3 && !bit(f0, 128.0)) {
          tDir = 2.0; tNb = nb0.w;
        } else {
          vec2 tmp = getCps(nb0.w, 2.0);
          cpa.z = tmp.x; cpa.w = tmp.y;
        }
      }
      r = spl(r, cs, cpa.x, base, cpa.z);
      r = spl2(r, cs, base, cpa.xy);
      r = spl2(r, cs, base, cpa.zw);
      if (v3) {
        vec2 tc = getCps(tNb, tDir);
        r = spl(r, cs, base + 1.0, base + 1.0, tc.x);
        r = spl2(r, cs, base + 1.0, tc);
      }
    } else {
      vec2 c0 = getCps(nb0.x, 128.0);
      r = spl(r, cs, base, base, c0.x);
      r = spl2(r, cs, base, c0);
      vec2 c1 = getCps(nb0.y, 32.0);
      r = spl(r, cs, base, base, c1.x);
      r = spl2(r, cs, base, c1);
      vec2 c2 = getCps(nb0.z, 8.0);
      r = spl(r, cs, base, base, c2.x);
      r = spl2(r, cs, base, c2);
      vec2 c3 = getCps(nb0.w, 2.0);
      r = spl(r, cs, base, base, c3.x);
      r = spl2(r, cs, base, c3);
    }
  }
  if (!hasCorr) {
    float b1 = base + 1.0;
    float f1 = nflags(b1);
    if (f1 > 0.0) {
      vec4 nb1 = nodeB(b1);
      float v1 = valence(f1);
      if (v1 == 1.0) {
        vec2 cp = vec2(-1.0, -1.0);
        if (bit(f1, 1.0)) { cp = getCps(nb1.x, 128.0); }
        else if (bit(f1, 2.0)) { cp = getCps(nb1.y, 32.0); }
        else if (bit(f1, 4.0)) { cp = getCps(nb1.z, 8.0); }
        else if (bit(f1, 8.0)) { cp = getCps(nb1.w, 2.0); }
        r = spl(r, cs, b1, b1, cp.x);
        r = spl2(r, cs, b1, cp);
      } else if (v1 == 2.0) {
        vec4 cpa = vec4(-1.0);
        bool found = false;
        if (bit(f1, 1.0)) {
          vec2 tmp = getCps(nb1.x, 128.0);
          cpa.x = tmp.x; cpa.y = tmp.y; found = true;
        }
        if (bit(f1, 2.0)) {
          vec2 tmp = getCps(nb1.y, 32.0);
          if (found) { cpa.z = tmp.x; cpa.w = tmp.y; } else { cpa.x = tmp.x; cpa.y = tmp.y; found = true; }
        }
        if (bit(f1, 4.0)) {
          vec2 tmp = getCps(nb1.z, 8.0);
          if (found) { cpa.z = tmp.x; cpa.w = tmp.y; } else { cpa.x = tmp.x; cpa.y = tmp.y; found = true; }
        }
        if (bit(f1, 8.0)) {
          vec2 tmp = getCps(nb1.w, 2.0);
          cpa.z = tmp.x; cpa.w = tmp.y;
        }
        r = spl(r, cs, cpa.x, b1, cpa.z);
        r = spl2(r, cs, b1, cpa.xy);
        r = spl2(r, cs, b1, cpa.zw);
      }
    }
  }
  return r;
}

// one pixel of the result; the colour as 0..255
vec4 raster(float ox, float oy, float scale) {
  float cs0 = (ox + 0.5) / scale - 0.5 + 0.00001;
  float cs1 = (oy + 0.5) / scale - 0.5 + 0.00001;
  vec2 cs = vec2(cs0, cs1);
  float fx = floor(cs0);
  float fy = floor(cs1);
  float cx = ceil(cs0);
  float cy = ceil(cs1);
  float base = 2.0 * fx + fy * 2.0 * 319.0;
  vec4 infl = cellInfl(cs, base);
  float winX = fx - 2.0;
  float winY = fy - 2.0;
  float reach[36];
  for (int ly = 0; ly < 6; ly++) {
    for (int lx = 0; lx < 6; lx++) {
      float px = winX + float(lx);
      float py = winY + float(ly);
      float sd = 0.0;
      if (infl.x > 0.5 && px == fx && py == cy) { sd = 1.0; }
      if (infl.y > 0.5 && px == cx && py == cy) { sd = 1.0; }
      if (infl.z > 0.5 && px == fx && py == fy) { sd = 1.0; }
      if (infl.w > 0.5 && px == cx && py == fy) { sd = 1.0; }
      reach[ly * 6 + lx] = sd;
    }
  }
  // everything reachable from the seeds through the edges of the similarity graph, inside the window
  for (int iter = 0; iter < 16; iter++) {
    bool changed = false;
    for (int ly = 0; ly < 6; ly++) {
      for (int lx = 0; lx < 6; lx++) {
        if (reach[ly * 6 + lx] > 0.5) {
          float e = simG(2.0 * (winX + float(lx)) + 1.0, 2.0 * (winY + float(ly)) + 1.0);
          if (bit(e, 128.0) && ly + 1 < 6 && reach[(ly + 1) * 6 + lx] < 0.5) { reach[(ly + 1) * 6 + lx] = 1.0; changed = true; }
          if (bit(e, 64.0) && ly + 1 < 6 && lx + 1 < 6 && reach[(ly + 1) * 6 + lx + 1] < 0.5) { reach[(ly + 1) * 6 + lx + 1] = 1.0; changed = true; }
          if (bit(e, 32.0) && lx + 1 < 6 && reach[ly * 6 + lx + 1] < 0.5) { reach[ly * 6 + lx + 1] = 1.0; changed = true; }
          if (bit(e, 16.0) && ly > 0 && lx + 1 < 6 && reach[(ly - 1) * 6 + lx + 1] < 0.5) { reach[(ly - 1) * 6 + lx + 1] = 1.0; changed = true; }
          if (bit(e, 8.0) && ly > 0 && reach[(ly - 1) * 6 + lx] < 0.5) { reach[(ly - 1) * 6 + lx] = 1.0; changed = true; }
          if (bit(e, 4.0) && ly > 0 && lx > 0 && reach[(ly - 1) * 6 + lx - 1] < 0.5) { reach[(ly - 1) * 6 + lx - 1] = 1.0; changed = true; }
          if (bit(e, 2.0) && lx > 0 && reach[ly * 6 + lx - 1] < 0.5) { reach[ly * 6 + lx - 1] = 1.0; changed = true; }
          if (bit(e, 1.0) && ly + 1 < 6 && lx > 0 && reach[(ly + 1) * 6 + lx - 1] < 0.5) { reach[(ly + 1) * 6 + lx - 1] = 1.0; changed = true; }
        }
      }
    }
    if (!changed) { break; }
  }
  float sum0 = 0.0;
  float sum1 = 0.0;
  float sum2 = 0.0;
  float sum3 = 0.0;
  float wsum = 0.0;
  for (int ly = 0; ly < 6; ly++) {
    for (int lx = 0; lx < 6; lx++) {
      if (reach[ly * 6 + lx] > 0.5) {
        float px = winX + float(lx);
        float py = winY + float(ly);
        vec4 c = srcPx(px, py);
        float dx = cs0 - px;
        float dy = cs1 - py;
        float wgt = exp(-dx * dx * GM) * exp(-dy * dy * GM);
        sum0 += c.r * wgt;
        sum1 += c.g * wgt;
        sum2 += c.b * wgt;
        sum3 += c.a * wgt;
        wsum += wgt;
      }
    }
  }
  if (wsum == 0.0) {
    return srcPx(clamp(floor(cs0 + 0.5), 0.0, 319.0), clamp(floor(cs1 + 0.5), 0.0, 199.0));
  }
  return clamp(floor(vec4(sum0, sum1, sum2, sum3) / wsum + 0.5), vec4(0.0), vec4(255.0));
}
`;

const NW = F(DEPIXEL_NODES_W), NH = F(DEPIXEL_NODES_H), SW = F(DEPIXEL_SIM_W), SH = F(DEPIXEL_SIM_H);

/** The GLSL fragment shader (ES 1.00 for WebGL, ES 3.00 for WebGL2).  Uniforms: uPic, uSim, uNodeA, uNodeB (sampler2D, nearest), uScale. */
export function glslDepixel(es3) {
  const head = es3
    ? '#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nout vec4 fragColor;\n#define texture2D texture\n'
    : 'precision highp float;\n';
  return `${head}uniform sampler2D uPic;
uniform sampler2D uSim;
uniform sampler2D uNodeA;
uniform sampler2D uNodeB;
uniform float uScale;
float fmod(float x, float y) { return x - y * floor(x / y); }
vec2 nodeUv(float idx) {
  float row = floor((idx + 0.5) / ${NW});
  float col = idx - row * ${NW};
  return (vec2(col, row) + 0.5) / vec2(${NW}, ${NH});
}
vec4 nodeA(float idx) { return texture2D(uNodeA, nodeUv(idx)); }
vec4 nodeB(float idx) { return texture2D(uNodeB, nodeUv(idx)); }
float simG(float x, float y) {
  if (x < 0.0 || y < 0.0 || x >= ${SW} || y >= ${SH}) { return 0.0; }
  return floor(texture2D(uSim, (vec2(x, y) + 0.5) / vec2(${SW}, ${SH})).r * 255.0 + 0.5);
}
vec4 srcPx(float x, float y) {
  return floor(texture2D(uPic, (vec2(clamp(x, 0.0, ${F(DEPIXEL_W - 1)}), clamp(y, 0.0, ${F(DEPIXEL_H - 1)})) + 0.5) / vec2(${F(DEPIXEL_W)}, ${F(DEPIXEL_H)})) * 255.0 + 0.5);
}
${DIALECT}
void main() {
  vec2 o = floor(gl_FragCoord.xy);
  vec4 c = raster(o.x, o.y, uScale) / 255.0;
  ${es3 ? 'fragColor = c;' : 'gl_FragColor = c;'}
}
`;
}

/** The WGSL module.  Bindings of group 0: 0 uniform { scale }, 1 uPic (rgba8unorm), 2 uSim (r8unorm), 3 uNodeA and 4 uNodeB (rgba32float, textureLoad). */
export function wgslDepixel() {
  return `struct U { scale: f32 };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var picTex: texture_2d<f32>;
@group(0) @binding(2) var simTex: texture_2d<f32>;
@group(0) @binding(3) var nodeATex: texture_2d<f32>;
@group(0) @binding(4) var nodeBTex: texture_2d<f32>;
fn fmod(x: f32, y: f32) -> f32 { return x - y * floor(x / y); }
fn nodeA(idx: f32) -> vec4<f32> {
  let row = floor((idx + 0.5) / ${NW});
  let col = idx - row * ${NW};
  return textureLoad(nodeATex, vec2<i32>(i32(col), i32(row)), 0);
}
fn nodeB(idx: f32) -> vec4<f32> {
  let row = floor((idx + 0.5) / ${NW});
  let col = idx - row * ${NW};
  return textureLoad(nodeBTex, vec2<i32>(i32(col), i32(row)), 0);
}
fn simG(x: f32, y: f32) -> f32 {
  if (x < 0.0 || y < 0.0 || x >= ${SW} || y >= ${SH}) { return 0.0; }
  return floor(textureLoad(simTex, vec2<i32>(i32(x), i32(y)), 0).r * 255.0 + 0.5);
}
fn srcPx(x: f32, y: f32) -> vec4<f32> {
  let c = vec2<i32>(clamp(i32(x), 0, ${DEPIXEL_W - 1}), clamp(i32(y), 0, ${DEPIXEL_H - 1}));
  return floor(textureLoad(picTex, c, 0) * 255.0 + 0.5);
}
${toWGSL(DIALECT)}
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  return vec4<f32>(p[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let o = floor(pos.xy);
  return raster(o.x, o.y, u.scale) / 255.0;
}
`;
}
