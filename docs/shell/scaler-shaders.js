// The pixel-art scalers of native/scalers/scalers.c as fragment shaders, for the WebGL, WebGL2 and WebGPU renderers.
//
// Each scaler is written once, here, in a small dialect of GLSL (floats, bools, vec2..vec4, braces everywhere, no ternary, no integers,
// no assignment to parameters, one declaration per statement), and turned into GLSL (WebGL 1 and 2) and WGSL (WebGPU) by the few
// rewriting rules of toWGSL() and the two preludes.  A shader makes one pixel of the 2x result: it knows the source pixel `ip` and which of
// its four output pixels it is (sx, sy: 0 or 1), reads the neighbours with P(dx, dy) (the colour as 0..255 in every channel, the edge
// pixel for what is outside the picture, which is what the padded copy of the C code does) and returns the colour as 0..255.
//
// The C code is the reference: a scaler here must give the same pixels as the scaler there (see tools/scaler-gpu-check.mjs).
//   EPX / Scale2x     Eric Johnston, Andrea Mazzoleni; scalepix implementation (c) 2020 Morgan McGuire, MIT
//   MMPX              Morgan McGuire, Mara Gagiu (JCGT 2021); scalepix implementation (c) 2020 Morgan McGuire, MIT
//   bilinear          scalepix implementations (c) 2020 Morgan McGuire, MIT
//   xBR 2x            Hyllian; JavaScript implementation xBRjs (c) 2020 Josep del Rio, MIT
//   Scale3x           AdvMAME3x, Andrea Mazzoleni (GPL 2 or later), in the form of libretro's scale3x.cg; 3x
//   hq2x              Maxim Stepin; the cases come from hq2x-table.js (javascript-hqx, LGPL 3 or later)
//   hq3x, hq4x        Maxim Stepin; the cases come from hqx-table.js (js-hqx, a port of hqx's C code, LGPL 2.1 or later), for 3x and 4x
//   Eagle             Dirk Stevens
//   2xSaI family      Derek Liauw Kie Fa ("Kreed"), in the form of DOSBox's render_templates_sai.h (GPL 2 or later)
//   xBRZ              Zenju; the "xbrz-freescale" shader of libretro's common-shaders (DeSmuME team, GPL 2 or later; Hyllian, MIT), for 2x
//   cleanEdge         torcado, the shader of https://gist.github.com/torcado194/e2794f5a4b22049ac0a41f972d14c329 (c) 2022 torcado, MIT
//   OmniScale         Lior Halphon, SameBoy's Shaders/OmniScale.fsh (c) 2015-2026 Lior Halphon, MIT (the Expat licence), in linear light as SameBoy's wrapper has it
//   SameBoy's others  Lior Halphon, the other scaling shaders of SameBoy (Shaders/Bilinear, SmoothBilinear, Pixelated, AAScale2x, AAScale4x, OmniScaleLegacy, AAOmniScaleLegacy,
//                     HQ2x .fsh; the last after Clement Boesch's article "Butchering hqx scaling filters"), MIT (the Expat licence), in linear light as SameBoy's wrapper has it
// See native/scalers/NOTICE.md for the authors and licences.

export const SCALER_IDS = { epx: 1, mmpx: 2, xbr: 3, xbra: 4, hq2x: 5, bilinear: 6, ubilinear: 7, eagle: 8, sai2x: 9, supersai: 10, supereagle: 11, cleanedge: 14, hq3x: 15, hq4x: 16, xbrz: 19, scale3x: 22, omniscale: 23,
  sbbilinear: 24, sbsmooth: 25, sbsharp: 26, sbaa2x: 27, sbaa4x: 28, sblegacy: 29, sbaalegacy: 30, sbhq2x: 31 };
export const HQ2X = 5;
/** The scalers of a fixed output that is not 2x: how many times as large the result of one run is.  hq2x makes 2x only; hq3x and scale3x make 3x, and 6x by
 * doubling every pixel of their result (the shader double2); hq4x makes 4x and 8x the same way (scaler-passes.js: scalesOf, levelsFor, levelName). */
export const SCALER_OUT = { hq2x: 2, hq3x: 3, hq4x: 4, scale3x: 3 };
/** The scalers that read the table of their cases from a texture (uHq), and how many rows it has: 256 columns, one case each. */
export const HQ_ROWS = { hq2x: 8, hq3x: 18, hq4x: 32 };
/** The scalers whose shader makes a result of any whole number of times the picture at once (they are told the factor K): the others make 2x and are
 * run again on their own result for 4x and 8x (scaler-passes.js: scalesOf, levelsFor). */
export const ANY_SCALE = new Set(['cleanedge', 'xbrz', 'omniscale', 'sbbilinear', 'sbsmooth', 'sbsharp', 'sbaa2x', 'sbaa4x', 'sblegacy', 'sbaalegacy', 'sbhq2x']);
export const PICTURE_W = 320, PICTURE_H = 200;

import { HQX_TESTS } from './hqx-table.js';

// ---- the scalers in the dialect ------------------------------------------------------------------------------------------------

const BASE = `
float idiv(float n, float d) { return floor((n + 0.5) / d); }
bool ne(vec4 a, vec4 b) { return !eq(a, b); }
`;

// the alpha-aware weighted average of the SaI scalers (mixn of scalers.c): up to four colours, weights of zero for unused ones
const MIXW = `
vec4 mixw(vec4 a, vec4 b, vec4 c, vec4 d, float wa, float wb, float wc, float wd) {
  float wsum = wa + wb + wc + wd;
  bool opaque = (a.a == 255.0 || wa == 0.0) && (b.a == 255.0 || wb == 0.0) && (c.a == 255.0 || wc == 0.0) && (d.a == 255.0 || wd == 0.0);
  if (opaque) {
    vec3 s = a.rgb * wa + b.rgb * wb + c.rgb * wc + d.rgb * wd;
    return vec4(floor((s + 0.5) / wsum), 255.0);
  }
  float aa = a.a * wa;
  float ab = b.a * wb;
  float ac = c.a * wc;
  float ad = d.a * wd;
  float asum = aa + ab + ac + ad;
  if (asum == 0.0) { return vec4(0.0); }
  vec3 t = a.rgb * aa + b.rgb * ab + c.rgb * ac + d.rgb * ad;
  return vec4(floor((t + 0.5) / asum), idiv(asum, wsum));
}
vec4 mix2(vec4 a, vec4 b, float wa, float wb) { return mixw(a, b, a, a, wa, wb, 0.0, 0.0); }
vec4 mix3(vec4 a, vec4 b, vec4 c, float wa, float wb, float wc) { return mixw(a, b, c, a, wa, wb, wc, 0.0); }
vec4 mix4(vec4 a, vec4 b, vec4 c, vec4 d) { return mixw(a, b, c, d, 1.0, 1.0, 1.0, 1.0); }
`;

const SCALERS = {};

// every pixel twice as wide and high, nothing else: what follows a run of hq3x or hq4x for a scale of 6x or 8x (not a choice of the dropdown)
SCALERS.double2 = `
vec4 scale(float sx, float sy) {
  return P(0.0, 0.0);
}
`;

SCALERS.epx = `
vec4 scale(float sx, float sy) {
  vec4 B = P(0.0, -1.0);
  vec4 D = P(-1.0, 0.0);
  vec4 E = P(0.0, 0.0);
  vec4 F = P(1.0, 0.0);
  vec4 H = P(0.0, 1.0);
  if (sx < 0.5) {
    if (sy < 0.5) {
      if (eq(D, B) && ne(H, B) && ne(F, B)) { return B; }
    } else {
      if (eq(H, D) && ne(F, D) && ne(B, D)) { return D; }
    }
  } else {
    if (sy < 0.5) {
      if (eq(B, F) && ne(D, F) && ne(H, F)) { return F; }
    } else {
      if (eq(F, H) && ne(B, H) && ne(D, H)) { return H; }
    }
  }
  return E;
}
`;

// Scale3x (AdvMAME3x): the result pixel (sx, sy) of the 3x3 of a pixel E, which is E itself unless B and H differ, D and F differ and the neighbours make
// the edge the rules of libretro's scale3x.cg say.  E0 E1 E2 / E3 E E5 / E6 E7 E8 are the nine, A B C / D E F / G H I the pixels around E.
SCALERS.scale3x = `
vec4 scale(float sx, float sy) {
  vec4 A = P(-1.0, -1.0);
  vec4 B = P(0.0, -1.0);
  vec4 C = P(1.0, -1.0);
  vec4 D = P(-1.0, 0.0);
  vec4 E = P(0.0, 0.0);
  vec4 F = P(1.0, 0.0);
  vec4 G = P(-1.0, 1.0);
  vec4 H = P(0.0, 1.0);
  vec4 I = P(1.0, 1.0);
  if (eq(B, H) || eq(D, F)) { return E; }
  bool bd = eq(B, D);
  bool bf = eq(B, F);
  bool hd = eq(H, D);
  bool hf = eq(H, F);
  if (sy < 0.5) {
    if (sx < 0.5) {
      if (bd) { return B; }
    } else if (sx < 1.5) {
      if ((bd && ne(E, C)) || (bf && ne(E, A))) { return B; }
    } else {
      if (bf) { return B; }
    }
  } else if (sy < 1.5) {
    if (sx < 0.5) {
      if ((bd && ne(E, G)) || (hd && ne(E, A))) { return D; }
    } else if (sx > 1.5) {
      if ((bf && ne(E, I)) || (hf && ne(E, C))) { return F; }
    }
  } else {
    if (sx < 0.5) {
      if (hd) { return H; }
    } else if (sx < 1.5) {
      if ((hd && ne(E, I)) || (hf && ne(E, G))) { return H; }
    } else {
      if (hf) { return H; }
    }
  }
  return E;
}
`;

SCALERS.eagle = `
vec4 scale(float sx, float sy) {
  vec4 S = P(-1.0, -1.0);
  vec4 T = P(0.0, -1.0);
  vec4 U = P(1.0, -1.0);
  vec4 V = P(-1.0, 0.0);
  vec4 C = P(0.0, 0.0);
  vec4 W = P(1.0, 0.0);
  vec4 X = P(-1.0, 1.0);
  vec4 Y = P(0.0, 1.0);
  vec4 Z = P(1.0, 1.0);
  if (sx < 0.5) {
    if (sy < 0.5) {
      if (eq(V, S) && eq(S, T)) { return S; }
    } else {
      if (eq(V, X) && eq(X, Y)) { return X; }
    }
  } else {
    if (sy < 0.5) {
      if (eq(T, U) && eq(U, W)) { return U; }
    } else {
      if (eq(W, Z) && eq(Z, Y)) { return Z; }
    }
  }
  return C;
}
`;

SCALERS.mmpx = `
float luma(vec4 c) { return (c.r + c.g + c.b + 1.0) * (256.0 - c.a); }
bool ae2(vec4 B, vec4 A0, vec4 A1) { return eq(B, A0) && eq(B, A1); }
bool ae3(vec4 B, vec4 A0, vec4 A1, vec4 A2) { return eq(B, A0) && eq(B, A1) && eq(B, A2); }
bool ae4(vec4 B, vec4 A0, vec4 A1, vec4 A2, vec4 A3) { return eq(B, A0) && eq(B, A1) && eq(B, A2) && eq(B, A3); }
bool any3(vec4 B, vec4 A0, vec4 A1, vec4 A2) { return eq(B, A0) || eq(B, A1) || eq(B, A2); }
bool none2(vec4 B, vec4 A0, vec4 A1) { return ne(B, A0) && ne(B, A1); }
bool none4(vec4 B, vec4 A0, vec4 A1, vec4 A2, vec4 A3) { return ne(B, A0) && ne(B, A1) && ne(B, A2) && ne(B, A3); }

vec4 scale(float sx, float sy) {
  vec4 A = P(-1.0, -1.0);
  vec4 B = P(0.0, -1.0);
  vec4 C = P(1.0, -1.0);
  vec4 D = P(-1.0, 0.0);
  vec4 E = P(0.0, 0.0);
  vec4 F = P(1.0, 0.0);
  vec4 G = P(-1.0, 1.0);
  vec4 H = P(0.0, 1.0);
  vec4 I = P(1.0, 1.0);
  vec4 Q = P(-2.0, 0.0);
  vec4 R = P(2.0, 0.0);
  vec4 J = E;
  vec4 K = E;
  vec4 L = E;
  vec4 M = E;
  if (!(eq(A, E) && eq(B, E) && eq(C, E) && eq(D, E) && eq(F, E) && eq(G, E) && eq(H, E) && eq(I, E))) {
    vec4 Pp = P(0.0, -2.0);
    vec4 S = P(0.0, 2.0);
    float Bl = luma(B);
    float Dl = luma(D);
    float El = luma(E);
    float Fl = luma(F);
    float Hl = luma(H);

    if ((eq(D, B) && ne(D, H) && ne(D, F)) && (El >= Dl || eq(E, A)) && any3(E, A, C, G) && ((El < Dl) || ne(A, D) || ne(E, Pp) || ne(E, Q))) { J = D; }
    if ((eq(B, F) && ne(B, D) && ne(B, H)) && (El >= Bl || eq(E, C)) && any3(E, A, C, I) && ((El < Bl) || ne(C, B) || ne(E, Pp) || ne(E, R))) { K = B; }
    if ((eq(H, D) && ne(H, F) && ne(H, B)) && (El >= Hl || eq(E, G)) && any3(E, A, G, I) && ((El < Hl) || ne(G, H) || ne(E, S) || ne(E, Q))) { L = H; }
    if ((eq(F, H) && ne(F, B) && ne(F, D)) && (El >= Fl || eq(E, I)) && any3(E, C, G, I) && ((El < Fl) || ne(I, H) || ne(E, R) || ne(E, S))) { M = F; }

    if ((ne(E, F) && ae4(E, C, I, D, Q) && ae2(F, B, H)) && ne(F, P(3.0, 0.0))) { K = F; M = F; }
    if ((ne(E, D) && ae4(E, A, G, F, R) && ae2(D, B, H)) && ne(D, P(-3.0, 0.0))) { J = D; L = D; }
    if ((ne(E, H) && ae4(E, G, I, B, Pp) && ae2(H, D, F)) && ne(H, P(0.0, 3.0))) { L = H; M = H; }
    if ((ne(E, B) && ae4(E, A, C, H, S) && ae2(B, D, F)) && ne(B, P(0.0, -3.0))) { J = B; K = B; }

    if (Bl < El && ae4(E, G, H, I, S) && none4(E, A, D, C, F)) { J = B; K = B; }
    if (Hl < El && ae4(E, A, B, C, Pp) && none4(E, D, G, I, F)) { L = H; M = H; }
    if (Fl < El && ae4(E, A, D, G, Q) && none4(E, B, C, I, H)) { K = F; M = F; }
    if (Dl < El && ae4(E, C, F, I, R) && none4(E, B, A, G, H)) { J = D; L = D; }

    if (ne(H, B)) {
      if (ne(H, A) && ne(H, E) && ne(H, C)) {
        if (ae3(H, G, F, R) && none2(H, D, P(2.0, -1.0))) { L = M; }
        if (ae3(H, I, D, Q) && none2(H, F, P(-2.0, -1.0))) { M = L; }
      }
      if (ne(B, I) && ne(B, G) && ne(B, E)) {
        if (ae3(B, A, F, R) && none2(B, D, P(2.0, 1.0))) { J = K; }
        if (ae3(B, C, D, Q) && none2(B, F, P(-2.0, 1.0))) { K = J; }
      }
    }
    if (ne(F, D)) {
      if (ne(D, I) && ne(D, E) && ne(D, C)) {
        if (ae3(D, A, H, S) && none2(D, B, P(1.0, 2.0))) { J = L; }
        if (ae3(D, G, B, Pp) && none2(D, H, P(1.0, -2.0))) { L = J; }
      }
      if (ne(F, E) && ne(F, A) && ne(F, G)) {
        if (ae3(F, C, H, S) && none2(F, B, P(-1.0, 2.0))) { K = M; }
        if (ae3(F, I, B, Pp) && none2(F, H, P(-1.0, -2.0))) { M = K; }
      }
    }
  }
  if (sx < 0.5) {
    if (sy < 0.5) { return J; }
    return L;
  }
  if (sy < 0.5) { return K; }
  return M;
}
`;

// the average of two colours, premultiplied by alpha so that blending towards transparency does not darken (average2 of scalers.c)
const AVERAGE = `
float jsround(float v) { return floor(v) + step(0.5, v - floor(v)); }
vec4 average2(vec4 C, vec4 D) {
  if (C.r + C.g + C.b + C.a + D.r + D.g + D.b + D.a == 0.0) { return vec4(0.0); }
  if (C.a == 255.0 && D.a == 255.0) { return vec4(floor((C.rgb + D.rgb) * 0.5), 255.0); }
  float Ea = C.a + D.a;
  float scl = 1.0 / max(Ea, 1.0);
  vec3 E = min(vec3(jsround((C.r * C.a + D.r * D.a) * scl), jsround((C.g * C.a + D.g * D.a) * scl), jsround((C.b * C.a + D.b * D.a) * scl)), vec3(255.0));
  return vec4(E, floor(Ea * 0.5));
}
vec4 average4(vec4 A, vec4 B, vec4 C, vec4 D) { return average2(average2(A, B), average2(C, D)); }
`;

SCALERS.bilinear = `${AVERAGE}
vec4 scale(float sx, float sy) {
  vec4 E = P(0.0, 0.0);
  vec4 F = P(1.0, 0.0);
  vec4 H = P(0.0, 1.0);
  vec4 I = P(1.0, 1.0);
  if (sx < 0.5) {
    if (sy < 0.5) { return E; }
    return average2(E, H);
  }
  if (sy < 0.5) { return average2(E, F); }
  return average2(average2(E, F), average2(H, I));
}
`;

SCALERS.ubilinear = `${AVERAGE}
vec4 scale(float sx, float sy) {
  vec4 A = P(-1.0, -1.0);
  vec4 B = P(0.0, -1.0);
  vec4 C = P(1.0, -1.0);
  vec4 D = P(-1.0, 0.0);
  vec4 E = P(0.0, 0.0);
  vec4 F = P(1.0, 0.0);
  vec4 G = P(-1.0, 1.0);
  vec4 H = P(0.0, 1.0);
  vec4 I = P(1.0, 1.0);
  if (sx < 0.5) {
    if (sy < 0.5) { return average2(E, average4(A, B, D, E)); }
    return average2(E, average4(D, E, G, H));
  }
  if (sy < 0.5) { return average2(E, average4(B, C, E, F)); }
  return average2(E, average4(E, F, H, I));
}
`;

// xBR 2x of xBRjs; BLEND is 0.0 for "xBR" and 1.0 for "xBR, blended edges" (replaced when the source is made)
const XBR = `
float xy(vec4 c) { return c.r * 0.299 + c.g * 0.587 + c.b * 0.114; }
float xu(vec4 c) { return c.r * -0.168736 + c.g * -0.331264 + c.b * 0.5; }
float xv(vec4 c) { return c.r * 0.5 + c.g * -0.418688 + c.b * -0.081312; }
float xdf(vec4 A, vec4 B) {
  if (A.a == 0.0 && B.a == 0.0) { return 0.0; }
  if (A.a == 0.0 || B.a == 0.0) { return 1000000.0; }
  return abs(xy(A) - xy(B)) * 48.0 + abs(xu(A) - xu(B)) * 7.0 + abs(xv(A) - xv(B)) * 6.0;
}
float xdf0(vec4 A, vec4 B) {
  if (A.a == 0.0 && B.a == 0.0) { return 0.0; }
  if (A.a < 255.0 || B.a < 255.0) { return 1000000.0; }
  return abs(xy(A) - xy(B)) * 48.0 + abs(xu(A) - xu(B)) * 7.0 + abs(xv(A) - xv(B)) * 6.0;
}
// xdf without the 1000000 (the real part, 0 when it would be that) and how many 1000000s: the sums of the C code have both, and a float
// that holds 1000000 plus a distance forgets the distance
float xdr(vec4 A, vec4 B) {
  if (A.a == 0.0 || B.a == 0.0) { return 0.0; }
  return abs(xy(A) - xy(B)) * 48.0 + abs(xu(A) - xu(B)) * 7.0 + abs(xv(A) - xv(B)) * 6.0;
}
float xdk(vec4 A, vec4 B) {
  if (A.a == 0.0 && B.a == 0.0) { return 0.0; }
  if (A.a == 0.0 || B.a == 0.0) { return 1.0; }
  return 0.0;
}
float xdr0(vec4 A, vec4 B) {
  if (A.a < 255.0 || B.a < 255.0) { return 0.0; }
  return abs(xy(A) - xy(B)) * 48.0 + abs(xu(A) - xu(B)) * 7.0 + abs(xv(A) - xv(B)) * 6.0;
}
float xdk0(vec4 A, vec4 B) {
  if (A.a == 0.0 && B.a == 0.0) { return 0.0; }
  if (A.a < 255.0 || B.a < 255.0) { return 1.0; }
  return 0.0;
}
bool xeq(vec4 A, vec4 B) {
  if (A.a == 0.0 && B.a == 0.0) { return true; }
  if (A.a == 0.0 || B.a == 0.0) { return false; }
  if (abs(xy(A) - xy(B)) > 48.0) { return false; }
  if (abs(xu(A) - xu(B)) > 7.0) { return false; }
  if (abs(xv(A) - xv(B)) > 6.0) { return false; }
  return true;
}
vec4 xinterp(vec4 A, vec4 B, float q1, float q2) {
  vec3 c = vec3(0.0);
  if (A.a == 0.0) {
    c = B.rgb;
  } else if (B.a == 0.0) {
    c = A.rgb;
  } else {
    c = floor((B.rgb * q2 + A.rgb * q1 + 0.5) / (q1 + q2));
  }
  return vec4(c, floor((B.a * q2 + A.a * q1 + 0.5) / (q1 + q2)));
}
vec4 blend64(vec4 dst, vec4 src) { if (BLEND > 0.5) { return xinterp(dst, src, 3.0, 1.0); } return dst; }
vec4 blend128(vec4 dst, vec4 src) { if (BLEND > 0.5) { return xinterp(dst, src, 1.0, 1.0); } return dst; }
vec4 blend192(vec4 dst, vec4 src) { if (BLEND > 0.5) { return xinterp(dst, src, 1.0, 3.0); } return src; }

// one corner of the pixel (kernel2Xv5): the pixel n1, n2 or n3 of this corner's three (role 1, 2, 3) takes what the corner makes of it
vec4 xkernel(float role, vec4 cur, vec4 pe, vec4 pi, vec4 ph, vec4 pf, vec4 pg, vec4 pc, vec4 pd, vec4 pb, vec4 f4, vec4 i4, vec4 h5, vec4 i5) {
  if (!(ne(pe, ph) && ne(pe, pf))) { return cur; }
  float e = (xdr(pe, pc) + xdr(pe, pg) + xdr(pi, h5) + xdr(pi, f4)) + floor(xdr0(ph, pf)) * 4.0;
  float i = (xdr(ph, pd) + xdr(ph, i5) + xdr(pf, i4) + xdr(pf, pb)) + floor(xdr0(pe, pi)) * 4.0;
  float ek = xdk(pe, pc) + xdk(pe, pg) + xdk(pi, h5) + xdk(pi, f4) + xdk0(ph, pf) * 4.0;
  float ik = xdk(ph, pd) + xdk(ph, i5) + xdk(pf, i4) + xdk(pf, pb) + xdk0(pe, pi) * 4.0;
  bool lt = (ek < ik) || (ek == ik && e < i);
  bool le = (ek < ik) || (ek == ik && e <= i);
  vec4 px = ph;
  if (xdf(pe, pf) <= xdf(pe, ph)) { px = pf; }
  vec4 res = cur;
  if (lt && ((!xeq(pf, pb) && !xeq(ph, pd)) || (xeq(pe, pi) && (!xeq(pf, i4) && !xeq(ph, i5))) || xeq(pe, pg) || xeq(pe, pc))) {
    float ke = xdf(pf, pg);
    float ki = xdf(ph, pc);
    float ke1 = floor(ke) * 2.0;
    float ki1 = floor(ki) * 2.0;
    bool ex2 = (ne(pe, pc) && ne(pb, pc));
    bool ex3 = (ne(pe, pg) && ne(pd, pg));
    if ((ke1 <= ki && ex3) || (ke >= ki1 && ex2)) {
      if (ke1 <= ki && ex3) {
        if (role > 2.5) { res = blend192(res, px); }
        if (role > 1.5 && role < 2.5) { res = blend64(res, px); }
      }
      if (ke >= ki1 && ex2) {
        if (role > 2.5) { res = blend192(res, px); }
        if (role < 1.5) { res = blend64(res, px); }
      }
    } else {
      if (role > 2.5) { res = blend128(res, px); }
    }
  } else if (le) {
    if (role > 2.5) { res = blend64(res, px); }
  }
  return res;
}

vec4 scale(float sx, float sy) {
  vec4 a1 = P(-1.0, -2.0);
  vec4 b1 = P(0.0, -2.0);
  vec4 c1 = P(1.0, -2.0);
  vec4 a0 = P(-2.0, -1.0);
  vec4 pa = P(-1.0, -1.0);
  vec4 pb = P(0.0, -1.0);
  vec4 pc = P(1.0, -1.0);
  vec4 c4 = P(2.0, -1.0);
  vec4 d0 = P(-2.0, 0.0);
  vec4 pd = P(-1.0, 0.0);
  vec4 pe = P(0.0, 0.0);
  vec4 pf = P(1.0, 0.0);
  vec4 f4 = P(2.0, 0.0);
  vec4 g0 = P(-2.0, 1.0);
  vec4 pg = P(-1.0, 1.0);
  vec4 ph = P(0.0, 1.0);
  vec4 pi = P(1.0, 1.0);
  vec4 i4 = P(2.0, 1.0);
  vec4 g5 = P(-1.0, 2.0);
  vec4 h5 = P(0.0, 2.0);
  vec4 i5 = P(1.0, 2.0);
  float o = sx + 2.0 * sy;
  vec4 cur = pe;
  // the four corners in the order of the C code; which of its n1 n2 n3 this output pixel (0 1 / 2 3) is, in each
  float r1 = 0.0;
  float r2 = 0.0;
  float r3 = 0.0;
  float r4 = 0.0;
  if (o < 0.5) { r2 = 1.0; r3 = 3.0; r4 = 2.0; }
  else if (o < 1.5) { r1 = 1.0; r2 = 3.0; r3 = 2.0; }
  else if (o < 2.5) { r1 = 2.0; r3 = 1.0; r4 = 3.0; }
  else { r1 = 3.0; r2 = 2.0; r4 = 1.0; }
  if (r1 > 0.5) { cur = xkernel(r1, cur, pe, pi, ph, pf, pg, pc, pd, pb, f4, i4, h5, i5); }
  if (r2 > 0.5) { cur = xkernel(r2, cur, pe, pc, pf, pb, pi, pa, ph, pd, b1, c1, f4, c4); }
  if (r3 > 0.5) { cur = xkernel(r3, cur, pe, pa, pb, pd, pc, pg, pf, ph, d0, a0, b1, a1); }
  if (r4 > 0.5) { cur = xkernel(r4, cur, pe, pg, pd, ph, pa, pi, pb, pf, h5, g5, d0, g0); }
  return cur;
}
`;
SCALERS.xbr = XBR.replace(/BLEND/g, '0.0');
SCALERS.xbra = XBR.replace(/BLEND/g, '1.0');

const SAI_RESULT = `
float sai_result(vec4 A, vec4 B, vec4 C, vec4 D) {
  bool ac = eq(A, C);
  bool bc = eq(B, C);
  bool ad = eq(A, D);
  bool bd = eq(B, D);
  float x = 0.0;
  float y = 0.0;
  if (ac) { x += 1.0; }
  if (ad) { x += 1.0; }
  if (bc && !ac) { y += 1.0; }
  if (bd && !ad) { y += 1.0; }
  if (y < 1.5) {
    if (x > 1.5) { return -1.0; }
    return 0.0;
  }
  if (x > 1.5) { return 0.0; }
  return 1.0;
}
`;

const SAI_NEIGHBOURS = `
  vec4 C0 = P(-1.0, -1.0);
  vec4 C1 = P(0.0, -1.0);
  vec4 C2 = P(1.0, -1.0);
  vec4 D3 = P(2.0, -1.0);
  vec4 C3 = P(-1.0, 0.0);
  vec4 C4 = P(0.0, 0.0);
  vec4 C5 = P(1.0, 0.0);
  vec4 D4 = P(2.0, 0.0);
  vec4 C6 = P(-1.0, 1.0);
  vec4 C7 = P(0.0, 1.0);
  vec4 C8 = P(1.0, 1.0);
  vec4 D5 = P(2.0, 1.0);
  vec4 D0 = P(-1.0, 2.0);
  vec4 D1 = P(0.0, 2.0);
  vec4 D2 = P(1.0, 2.0);
  vec4 D6 = P(2.0, 2.0);
  vec4 l00 = C4;
  vec4 l01 = C4;
  vec4 l10 = C4;
  vec4 l11 = C4;
`;
const SAI_SELECT = `
  if (sx < 0.5) {
    if (sy < 0.5) { return l00; }
    return l10;
  }
  if (sy < 0.5) { return l01; }
  return l11;
}
`;

SCALERS.supersai = `${MIXW}${SAI_RESULT}
vec4 scale(float sx, float sy) {${SAI_NEIGHBOURS}
  if (eq(C7, C5) && ne(C4, C8)) {
    l11 = C7;
    l01 = C7;
  } else if (eq(C4, C8) && ne(C7, C5)) {
    l11 = C4;
    l01 = C4;
  } else if (eq(C4, C8) && eq(C7, C5)) {
    float r = 0.0;
    r += sai_result(C5, C4, C6, D1);
    r += sai_result(C5, C4, C3, C1);
    r += sai_result(C5, C4, D2, D5);
    r += sai_result(C5, C4, C2, D4);
    if (r > 0.0) {
      l11 = C5;
      l01 = C5;
    } else if (r < 0.0) {
      l11 = C4;
      l01 = C4;
    } else {
      l11 = mix2(C4, C5, 1.0, 1.0);
      l01 = l11;
    }
  } else {
    if (eq(C5, C8) && eq(C8, D1) && ne(C7, D2) && ne(C8, D0)) {
      l11 = mix2(C8, C7, 3.0, 1.0);
    } else if (eq(C4, C7) && eq(C7, D2) && ne(D1, C8) && ne(C7, D6)) {
      l11 = mix2(C7, C8, 3.0, 1.0);
    } else {
      l11 = mix2(C7, C8, 1.0, 1.0);
    }
    if (eq(C5, C8) && eq(C5, C1) && ne(C4, C2) && ne(C5, C0)) {
      l01 = mix2(C5, C4, 3.0, 1.0);
    } else if (eq(C4, C7) && eq(C4, C2) && ne(C1, C5) && ne(C4, D3)) {
      l01 = mix2(C4, C5, 3.0, 1.0);
    } else {
      l01 = mix2(C4, C5, 1.0, 1.0);
    }
  }
  if (eq(C4, C8) && ne(C7, C5) && eq(C3, C4) && ne(C4, D2)) {
    l10 = mix2(C7, C4, 1.0, 1.0);
  } else if (eq(C4, C6) && eq(C5, C4) && ne(C3, C7) && ne(C4, D0)) {
    l10 = mix2(C7, C4, 1.0, 1.0);
  } else {
    l10 = C7;
  }
  if (eq(C7, C5) && ne(C4, C8) && eq(C6, C7) && ne(C7, C2)) {
    l00 = mix2(C7, C4, 1.0, 1.0);
  } else if (eq(C3, C7) && eq(C8, C7) && ne(C6, C4) && ne(C7, C0)) {
    l00 = mix2(C7, C4, 1.0, 1.0);
  } else {
    l00 = C4;
  }${SAI_SELECT}`;

SCALERS.supereagle = `${MIXW}${SAI_RESULT}
vec4 scale(float sx, float sy) {${SAI_NEIGHBOURS}
  if (ne(C4, C8)) {
    if (eq(C7, C5)) {
      l01 = C7;
      l10 = C7;
      if (eq(C6, C7) || eq(C5, C2)) {
        l00 = mix2(C7, C4, 3.0, 1.0);
      } else {
        l00 = mix2(C4, C5, 1.0, 1.0);
      }
      if (eq(C5, D4) || eq(C7, D1)) {
        l11 = mix2(C7, C8, 3.0, 1.0);
      } else {
        l11 = mix2(C7, C8, 1.0, 1.0);
      }
    } else {
      l11 = mix3(C8, C7, C5, 6.0, 1.0, 1.0);
      l00 = mix3(C4, C7, C5, 6.0, 1.0, 1.0);
      l10 = mix3(C7, C4, C8, 6.0, 1.0, 1.0);
      l01 = mix3(C5, C4, C8, 6.0, 1.0, 1.0);
    }
  } else {
    if (ne(C7, C5)) {
      l11 = C4;
      l00 = C4;
      if (eq(C1, C4) || eq(C8, D5)) {
        l01 = mix2(C4, C5, 3.0, 1.0);
      } else {
        l01 = mix2(C4, C5, 1.0, 1.0);
      }
      if (eq(C8, D2) || eq(C3, C4)) {
        l10 = mix2(C4, C7, 3.0, 1.0);
      } else {
        l10 = mix2(C7, C8, 1.0, 1.0);
      }
    } else {
      float r = 0.0;
      r += sai_result(C5, C4, C6, D1);
      r += sai_result(C5, C4, C3, C1);
      r += sai_result(C5, C4, D2, D5);
      r += sai_result(C5, C4, C2, D4);
      if (r > 0.0) {
        l01 = C7;
        l10 = C7;
        l00 = mix2(C4, C5, 1.0, 1.0);
        l11 = l00;
      } else if (r < 0.0) {
        l11 = C4;
        l00 = C4;
        l01 = mix2(C4, C5, 1.0, 1.0);
        l10 = l01;
      } else {
        l11 = C4;
        l00 = C4;
        l01 = C7;
        l10 = C7;
      }
    }
  }${SAI_SELECT}`;

SCALERS.sai2x = `${MIXW}${SAI_RESULT}
vec4 scale(float sx, float sy) {${SAI_NEIGHBOURS}
  if (eq(C4, C8) && ne(C5, C7)) {
    if ((eq(C4, C1) && eq(C5, D5)) || (eq(C4, C7) && eq(C4, C2) && ne(C5, C1) && eq(C5, D3))) {
      l01 = C4;
    } else {
      l01 = mix2(C4, C5, 1.0, 1.0);
    }
    if ((eq(C4, C3) && eq(C7, D2)) || (eq(C4, C5) && eq(C4, C6) && ne(C3, C7) && eq(C7, D0))) {
      l10 = C4;
    } else {
      l10 = mix2(C4, C7, 1.0, 1.0);
    }
    l11 = C4;
  } else if (eq(C5, C7) && ne(C4, C8)) {
    if ((eq(C5, C2) && eq(C4, C6)) || (eq(C5, C1) && eq(C5, C8) && ne(C4, C2) && eq(C4, C0))) {
      l01 = C5;
    } else {
      l01 = mix2(C4, C5, 1.0, 1.0);
    }
    if ((eq(C7, C6) && eq(C4, C2)) || (eq(C7, C3) && eq(C7, C8) && ne(C4, C6) && eq(C4, C0))) {
      l10 = C7;
    } else {
      l10 = mix2(C4, C7, 1.0, 1.0);
    }
    l11 = C5;
  } else if (eq(C4, C8) && eq(C5, C7)) {
    if (eq(C4, C5)) {
      l01 = C4;
      l10 = C4;
      l11 = C4;
    } else {
      float r = 0.0;
      r += sai_result(C4, C5, C3, C1);
      r -= sai_result(C5, C4, D4, C2);
      r -= sai_result(C5, C4, C6, D1);
      r += sai_result(C4, C5, D5, D2);
      if (r > 0.0) {
        l11 = C4;
      } else if (r < 0.0) {
        l11 = C5;
      } else {
        l11 = mix4(C4, C5, C7, C8);
      }
      l10 = mix2(C4, C7, 1.0, 1.0);
      l01 = mix2(C4, C5, 1.0, 1.0);
    }
  } else {
    l11 = mix4(C4, C5, C7, C8);
    if (eq(C4, C7) && eq(C4, C2) && ne(C5, C1) && eq(C5, D3)) {
      l01 = C4;
    } else if (eq(C5, C1) && eq(C5, C8) && ne(C4, C2) && eq(C4, C0)) {
      l01 = C5;
    } else {
      l01 = mix2(C4, C5, 1.0, 1.0);
    }
    if (eq(C4, C5) && eq(C4, C6) && ne(C3, C7) && eq(C7, D0)) {
      l10 = C4;
    } else if (eq(C7, C3) && eq(C7, C8) && ne(C4, C6) && eq(C4, C0)) {
      l10 = C7;
    } else {
      l10 = mix2(C4, C7, 1.0, 1.0);
    }
  }
  l00 = C4;${SAI_SELECT}`;

// hq2x: the 8 neighbours that differ from the centre make the case (0..255), the table says what each of the four pixels is made of
const HQ_COMMON = `
vec3 hqyuv(vec4 c) {
  float hr = c.r;
  float hg = c.g;
  float hb = c.b;
  float y = floor((299.0 * hr + 587.0 * hg + 114.0 * hb + 0.5) / 1000.0);
  float u = floor((-169.0 * hr - 331.0 * hg + 500.0 * hb + 128000.0 + 0.5) / 1000.0);
  float v = floor((500.0 * hr - 419.0 * hg - 81.0 * hb + 128000.0 + 0.5) / 1000.0);
  return vec3(y, u, v);
}
bool hqdiff(vec4 a, vec4 b) {
  vec3 ya = hqyuv(a);
  vec3 yb = hqyuv(b);
  return abs(ya.x - yb.x) > 48.0 || abs(ya.y - yb.y) > 7.0 || abs(ya.z - yb.z) > 6.0 || a.a != b.a;
}
vec4 hqpick(float i, vec4 w0, vec4 w1, vec4 w2, vec4 w3, vec4 w4, vec4 w5, vec4 w6, vec4 w7, vec4 w8) {
  if (i < 0.5) { return w0; }
  if (i < 1.5) { return w1; }
  if (i < 2.5) { return w2; }
  if (i < 3.5) { return w3; }
  if (i < 4.5) { return w4; }
  if (i < 5.5) { return w5; }
  if (i < 6.5) { return w6; }
  if (i < 7.5) { return w7; }
  return w8;
}
// the weighted mix of the hq2x port: every channel floor(sum / div); the alpha byte as the port's signed shifts leave it
vec4 hqmix(vec4 c1, vec4 c2, vec4 c3, float w1, float w2, float w3, float div) {
  vec3 s = c1.rgb * w1 + c2.rgb * w2 + c3.rgb * w3;
  float a1 = c1.a;
  float a2 = c2.a;
  float a3 = c3.a;
  if (a1 >= 128.0) { a1 -= 256.0; }
  if (a2 >= 128.0) { a2 -= 256.0; }
  if (a3 >= 128.0) { a3 -= 256.0; }
  float sa = (a1 * w1 + a2 * w2 + a3 * w3) / div;
  float am = sa - 256.0 * floor(sa / 256.0);
  return vec4(floor((s + 0.5) / div), floor(am));
}
`;

SCALERS.hq2x = `${HQ_COMMON}vec4 hqexpr(float b0, float b1, vec4 w0, vec4 w1, vec4 w2, vec4 w3, vec4 w4, vec4 w5, vec4 w6, vec4 w7, vec4 w8) {
  float kind = b0 - 16.0 * floor(b0 / 16.0);
  float ia = floor(b0 / 16.0);
  float ib = b1 - 16.0 * floor(b1 / 16.0);
  float ic = floor(b1 / 16.0);
  vec4 ca = hqpick(ia, w0, w1, w2, w3, w4, w5, w6, w7, w8);
  if (kind < 0.5) { return ca; }
  vec4 cb = hqpick(ib, w0, w1, w2, w3, w4, w5, w6, w7, w8);
  vec4 cc = hqpick(ic, w0, w1, w2, w3, w4, w5, w6, w7, w8);
  if (kind < 1.5) { return hqmix(ca, cb, cb, 3.0, 1.0, 0.0, 4.0); }
  if (kind < 2.5) { return hqmix(ca, cb, cc, 2.0, 1.0, 1.0, 4.0); }
  if (kind < 3.5) { return hqmix(ca, cb, cc, 5.0, 2.0, 1.0, 8.0); }
  if (kind < 4.5) { return hqmix(ca, cb, cc, 6.0, 1.0, 1.0, 8.0); }
  if (kind < 5.5) { return hqmix(ca, cb, cc, 2.0, 3.0, 3.0, 8.0); }
  return hqmix(ca, cb, cc, 14.0, 1.0, 1.0, 16.0);
}
vec4 scale(float sx, float sy) {
  vec4 w0 = P(-1.0, -1.0);
  vec4 w1 = P(0.0, -1.0);
  vec4 w2 = P(1.0, -1.0);
  vec4 w3 = P(-1.0, 0.0);
  vec4 w4 = P(0.0, 0.0);
  vec4 w5 = P(1.0, 0.0);
  vec4 w6 = P(-1.0, 1.0);
  vec4 w7 = P(0.0, 1.0);
  vec4 w8 = P(1.0, 1.0);
  float pattern = 0.0;
  if (ne(w0, w4) && hqdiff(w4, w0)) { pattern += 1.0; }
  if (ne(w1, w4) && hqdiff(w4, w1)) { pattern += 2.0; }
  if (ne(w2, w4) && hqdiff(w4, w2)) { pattern += 4.0; }
  if (ne(w3, w4) && hqdiff(w4, w3)) { pattern += 8.0; }
  if (ne(w5, w4) && hqdiff(w4, w5)) { pattern += 16.0; }
  if (ne(w6, w4) && hqdiff(w4, w6)) { pattern += 32.0; }
  if (ne(w7, w4) && hqdiff(w4, w7)) { pattern += 64.0; }
  if (ne(w8, w4) && hqdiff(w4, w8)) { pattern += 128.0; }
  float o = sx + 2.0 * sy;
  vec4 t = HQ(pattern, o);
  float test = HQ(pattern, 4.0 + o).x;
  bool d = false;
  if (test < 0.5) { d = hqdiff(w3, w1); }
  else if (test < 1.5) { d = hqdiff(w1, w5); }
  else if (test < 2.5) { d = hqdiff(w7, w3); }
  else { d = hqdiff(w5, w7); }
  if (d) { return hqexpr(t.x, t.y, w0, w1, w2, w3, w4, w5, w6, w7, w8); }
  return hqexpr(t.z, t.w, w0, w1, w2, w3, w4, w5, w6, w7, w8);
}
`;

// hq3x and hq4x: the same as hq2x for the n x n pixels of a source pixel (n = 3, 4).  The table (hqx-table.js) has 2 n^2 rows: the expression of each
// pixel (A0 A1 B0 B1: the one for a true test and the one for a false one), then the test of each (one of the pairs of HQX_TESTS).  There are eleven
// kinds of expression: the pixel as it is, and the ten mixes of hqx (Interp1 .. Interp10).
function hqx(n) {
  const w = (i) => `w${i}`;
  const tests = HQX_TESTS[n].map(([a, b], i, all) => (i === all.length - 1
    ? `{ d = hqdiff(${w(a)}, ${w(b)}); }`
    : `if (test < ${i}.5) { d = hqdiff(${w(a)}, ${w(b)}); } else `)).join('');
  return `${HQ_COMMON}vec4 hqexpr(float b0, float b1, vec4 w0, vec4 w1, vec4 w2, vec4 w3, vec4 w4, vec4 w5, vec4 w6, vec4 w7, vec4 w8) {
  float kind = b0 - 16.0 * floor(b0 / 16.0);
  float ia = floor(b0 / 16.0);
  float ib = b1 - 16.0 * floor(b1 / 16.0);
  float ic = floor(b1 / 16.0);
  vec4 ca = hqpick(ia, w0, w1, w2, w3, w4, w5, w6, w7, w8);
  if (kind < 0.5) { return ca; }
  vec4 cb = hqpick(ib, w0, w1, w2, w3, w4, w5, w6, w7, w8);
  vec4 cc = hqpick(ic, w0, w1, w2, w3, w4, w5, w6, w7, w8);
  if (kind < 1.5) { return hqmix(ca, cb, cb, 3.0, 1.0, 0.0, 4.0); }
  if (kind < 2.5) { return hqmix(ca, cb, cc, 2.0, 1.0, 1.0, 4.0); }
  if (kind < 3.5) { return hqmix(ca, cb, cb, 7.0, 1.0, 0.0, 8.0); }
  if (kind < 4.5) { return hqmix(ca, cb, cc, 2.0, 7.0, 7.0, 16.0); }
  if (kind < 5.5) { return hqmix(ca, cb, cb, 1.0, 1.0, 0.0, 2.0); }
  if (kind < 6.5) { return hqmix(ca, cb, cc, 5.0, 2.0, 1.0, 8.0); }
  if (kind < 7.5) { return hqmix(ca, cb, cc, 6.0, 1.0, 1.0, 8.0); }
  if (kind < 8.5) { return hqmix(ca, cb, cb, 5.0, 3.0, 0.0, 8.0); }
  if (kind < 9.5) { return hqmix(ca, cb, cc, 2.0, 3.0, 3.0, 8.0); }
  return hqmix(ca, cb, cc, 14.0, 1.0, 1.0, 16.0);
}
vec4 scale(float sx, float sy) {
  vec4 w0 = P(-1.0, -1.0);
  vec4 w1 = P(0.0, -1.0);
  vec4 w2 = P(1.0, -1.0);
  vec4 w3 = P(-1.0, 0.0);
  vec4 w4 = P(0.0, 0.0);
  vec4 w5 = P(1.0, 0.0);
  vec4 w6 = P(-1.0, 1.0);
  vec4 w7 = P(0.0, 1.0);
  vec4 w8 = P(1.0, 1.0);
  float pattern = 0.0;
  if (ne(w0, w4) && hqdiff(w4, w0)) { pattern += 1.0; }
  if (ne(w1, w4) && hqdiff(w4, w1)) { pattern += 2.0; }
  if (ne(w2, w4) && hqdiff(w4, w2)) { pattern += 4.0; }
  if (ne(w3, w4) && hqdiff(w4, w3)) { pattern += 8.0; }
  if (ne(w5, w4) && hqdiff(w4, w5)) { pattern += 16.0; }
  if (ne(w6, w4) && hqdiff(w4, w6)) { pattern += 32.0; }
  if (ne(w7, w4) && hqdiff(w4, w7)) { pattern += 64.0; }
  if (ne(w8, w4) && hqdiff(w4, w8)) { pattern += 128.0; }
  float o = sx + ${n}.0 * sy;
  vec4 t = HQ(pattern, o);
  float test = HQ(pattern, ${n * n}.0 + o).x;
  bool d = false;
  ${tests}
  if (d) { return hqexpr(t.x, t.y, w0, w1, w2, w3, w4, w5, w6, w7, w8); }
  return hqexpr(t.z, t.w, w0, w1, w2, w3, w4, w5, w6, w7, w8);
}
`;
}
SCALERS.hq3x = hqx(3);
SCALERS.hq4x = hqx(4);


// cleanEdge by torcado (https://torcado.com/cleanEdge/, MIT, Copyright (c) 2022 torcado), the gist's shader for a result of K times the picture (the
// gist's is for any size; K is 2 for the tests against it): the result pixel (sx, sy) of its picture pixel is at ((sx, sy) + 0.5) / K of it; the
// neighbours are read from the quadrant of the pixel they are in; defaults: slopes and cleanup on, white as the colour of the highest priority, a
// similar colour threshold of 0, a line width of 1.  Colours are 0..1 here, as the shader has them.
SCALERS.cleanedge = `
bool similar(vec4 c1, vec4 c2) { return (c1.a == 0.0 && c2.a == 0.0) || eq(c1, c2); }
bool similar3(vec4 c1, vec4 c2, vec4 c3) { return similar(c1, c2) && similar(c2, c3); }
bool similar4(vec4 c1, vec4 c2, vec4 c3, vec4 c4) { return similar(c1, c2) && similar(c2, c3) && similar(c3, c4); }
bool higher(vec4 thisCol, vec4 otherCol) {
  if (similar(thisCol, otherCol)) { return false; }
  if (thisCol.a == otherCol.a) { return distance(thisCol.rgb, vec3(1.0)) < distance(otherCol.rgb, vec3(1.0)); }
  return thisCol.a > otherCol.a;
}
float cd(vec4 c1, vec4 c2) { return distance(c1, c2); }
float distToLine(vec2 testPt, vec2 pt1, vec2 pt2, vec2 dir) {
  vec2 lineDir = pt2 - pt1;
  vec2 perpDir = vec2(lineDir.y, -lineDir.x);
  vec2 dirToPt1 = pt1 - testPt;
  float sgn = -1.0;
  if (dot(perpDir, dir) > 0.0) { sgn = 1.0; }
  return sgn * dot(normalize(perpDir), dirToPt1);
}
vec4 CN(float dx, float dy, vec2 pd) { return P(dx * pd.x, dy * pd.y) / 255.0; }

vec4 sliceDist(vec2 point0, vec2 mainDir, vec2 pointDir, vec4 ub, vec4 u, vec4 uf, vec4 uff, vec4 b, vec4 c, vec4 f, vec4 ff, vec4 db, vec4 d, vec4 df, vec4 dff, vec4 ddb, vec4 dd, vec4 ddf) {
  float lw = 1.0;
  vec2 point = mainDir * (point0 - 0.5) + 0.5;
  float distAgainst = 4.0 * cd(f, d) + cd(uf, c) + cd(c, db) + cd(ff, df) + cd(df, dd);
  float distTowards = 4.0 * cd(c, df) + cd(u, f) + cd(f, dff) + cd(b, d) + cd(d, ddf);
  bool shouldSlice = (distAgainst < distTowards) || ((distAgainst < distTowards + 0.001) && !higher(c, f));
  if (similar4(f, d, b, u) && similar4(uf, df, db, ub) && !similar(c, f)) { shouldSlice = false; }
  if (!shouldSlice) { return vec4(-1.0); }
  float dist = 1.0;
  bool flip = false;
  vec2 center = vec2(0.5, 0.5);
  if (similar3(f, d, db) && !similar3(f, d, b) && !similar(uf, db)) {
    if (!(similar(c, df) && higher(c, f))) {
      if (higher(c, f)) { flip = true; }
      if (similar(u, f) && !similar(c, df) && !higher(c, u)) { flip = true; }
    }
    if (flip) {
      dist = lw - distToLine(point, center + vec2(1.5, -1.0) * pointDir, center + vec2(-0.5, 0.0) * pointDir, -pointDir);
    } else {
      dist = distToLine(point, center + vec2(1.5, 0.0) * pointDir, center + vec2(-0.5, 1.0) * pointDir, pointDir);
    }
    if (!flip && similar(c, uf) && !(similar3(c, uf, uff) && !similar3(c, uf, ff) && !similar(d, uff))) {
      float dist2 = distToLine(point, center + vec2(2.0, -1.0) * pointDir, center + vec2(-0.0, 1.0) * pointDir, pointDir);
      dist = min(dist, dist2);
    }
    dist -= (lw / 2.0);
    if (dist <= 0.0) {
      if (cd(c, f) <= cd(c, d)) { return f; }
      return d;
    }
    return vec4(-1.0);
  } else if (similar3(uf, f, d) && !similar3(u, f, d) && !similar(uf, db)) {
    if (!(similar(c, df) && higher(c, d))) {
      if (higher(c, d)) { flip = true; }
      if (similar(b, d) && !similar(c, df) && !higher(c, d)) { flip = true; }
    }
    if (flip) {
      dist = lw - distToLine(point, center + vec2(0.0, -0.5) * pointDir, center + vec2(-1.0, 1.5) * pointDir, -pointDir);
    } else {
      dist = distToLine(point, center + vec2(1.0, -0.5) * pointDir, center + vec2(0.0, 1.5) * pointDir, pointDir);
    }
    if (!flip && similar(c, db) && !(similar3(c, db, ddb) && !similar3(c, db, dd) && !similar(f, ddb))) {
      float dist2 = distToLine(point, center + vec2(1.0, 0.0) * pointDir, center + vec2(-1.0, 2.0) * pointDir, pointDir);
      dist = min(dist, dist2);
    }
    dist -= (lw / 2.0);
    if (dist <= 0.0) {
      if (cd(c, f) <= cd(c, d)) { return f; }
      return d;
    }
    return vec4(-1.0);
  } else if (similar(f, d)) {
    if (similar(c, df) && higher(c, f)) {
      if (!similar(c, dd) && !similar(c, ff)) { flip = true; }
    } else {
      if (higher(c, f)) { flip = true; }
      if (!similar(c, b) && similar4(b, f, d, u)) { flip = true; }
    }
    if (((similar(f, db) && similar3(u, f, df)) || (similar(uf, d) && similar3(b, d, df))) && !similar(c, df)) { flip = true; }
    if (flip) {
      dist = lw - distToLine(point, center + vec2(1.0, -1.0) * pointDir, center + vec2(-1.0, 1.0) * pointDir, -pointDir);
    } else {
      dist = distToLine(point, center + vec2(1.0, 0.0) * pointDir, center + vec2(0.0, 1.0) * pointDir, pointDir);
    }
    if (!flip && similar3(c, uf, uff) && !similar3(c, uf, ff) && !similar(d, uff)) {
      float dist2 = distToLine(point, center + vec2(1.5, 0.0) * pointDir, center + vec2(-0.5, 1.0) * pointDir, pointDir);
      dist = max(dist, dist2);
    }
    if (!flip && similar3(ddb, db, c) && !similar3(dd, db, c) && !similar(ddb, f)) {
      float dist3 = distToLine(point, center + vec2(1.0, -0.5) * pointDir, center + vec2(0.0, 1.5) * pointDir, pointDir);
      dist = max(dist, dist3);
    }
    dist -= (lw / 2.0);
    if (dist <= 0.0) {
      if (cd(c, f) <= cd(c, d)) { return f; }
      return d;
    }
    return vec4(-1.0);
  } else if (similar3(ff, df, d) && !similar3(ff, df, c) && !similar(uff, d)) {
    if (!(similar(f, dff) && higher(f, ff))) {
      if (higher(f, ff)) { flip = true; }
      if (similar(uf, ff) && !similar(f, dff) && !higher(f, uf)) { flip = true; }
    }
    if (flip) {
      dist = lw - distToLine(point, center + vec2(1.5 + 1.0, -1.0) * pointDir, center + vec2(-0.5 + 1.0, 0.0) * pointDir, -pointDir);
    } else {
      dist = distToLine(point, center + vec2(1.5 + 1.0, 0.0) * pointDir, center + vec2(-0.5 + 1.0, 1.0) * pointDir, pointDir);
    }
    dist -= (lw / 2.0);
    if (dist <= 0.0) {
      if (cd(f, ff) <= cd(f, df)) { return ff; }
      return df;
    }
    return vec4(-1.0);
  } else if (similar3(f, df, dd) && !similar3(c, df, dd) && !similar(f, ddb)) {
    if (!(similar(d, ddf) && higher(d, dd))) {
      if (higher(d, dd)) { flip = true; }
      if (similar(db, dd) && !similar(d, ddf) && !higher(d, dd)) { flip = true; }
    }
    if (flip) {
      dist = lw - distToLine(point, center + vec2(0.0, -0.5 + 1.0) * pointDir, center + vec2(-1.0, 1.5 + 1.0) * pointDir, -pointDir);
    } else {
      dist = distToLine(point, center + vec2(1.0, -0.5 + 1.0) * pointDir, center + vec2(0.0, 1.5 + 1.0) * pointDir, pointDir);
    }
    dist -= (lw / 2.0);
    if (dist <= 0.0) {
      if (cd(d, df) <= cd(d, dd)) { return df; }
      return dd;
    }
    return vec4(-1.0);
  }
  return vec4(-1.0);
}

vec4 scale(float sx, float sy) {
  vec2 pd = vec2(-1.0, -1.0);
  vec2 loc = (vec2(sx, sy) + 0.5) / K;
  if (2.0 * sx + 1.0 >= K) { pd.x = 1.0; }
  if (2.0 * sy + 1.0 >= K) { pd.y = 1.0; }
  vec4 uub = CN(-1.0, -2.0, pd);
  vec4 uu = CN(0.0, -2.0, pd);
  vec4 uuf = CN(1.0, -2.0, pd);
  vec4 ubb = CN(-2.0, -1.0, pd);
  vec4 ub = CN(-1.0, -1.0, pd);
  vec4 u = CN(0.0, -1.0, pd);
  vec4 uf = CN(1.0, -1.0, pd);
  vec4 uff = CN(2.0, -1.0, pd);
  vec4 bb = CN(-2.0, 0.0, pd);
  vec4 b = CN(-1.0, 0.0, pd);
  vec4 c = CN(0.0, 0.0, pd);
  vec4 f = CN(1.0, 0.0, pd);
  vec4 ff = CN(2.0, 0.0, pd);
  vec4 dbb = CN(-2.0, 1.0, pd);
  vec4 db = CN(-1.0, 1.0, pd);
  vec4 d = CN(0.0, 1.0, pd);
  vec4 df = CN(1.0, 1.0, pd);
  vec4 dff = CN(2.0, 1.0, pd);
  vec4 ddb = CN(-1.0, 2.0, pd);
  vec4 dd = CN(0.0, 2.0, pd);
  vec4 ddf = CN(1.0, 2.0, pd);
  vec4 col = c;
  vec4 c_col = sliceDist(loc, vec2(1.0, 1.0), pd, ub, u, uf, uff, b, c, f, ff, db, d, df, dff, ddb, dd, ddf);
  vec4 b_col = sliceDist(loc, vec2(-1.0, 1.0), pd, uf, u, ub, ubb, f, c, b, bb, df, d, db, dbb, ddf, dd, ddb);
  vec4 u_col = sliceDist(loc, vec2(1.0, -1.0), pd, db, d, df, dff, b, c, f, ff, ub, u, uf, uff, uub, uu, uuf);
  if (c_col.r >= 0.0) { col = c_col; }
  if (b_col.r >= 0.0) { col = b_col; }
  if (u_col.r >= 0.0) { col = u_col; }
  return col * 255.0;
}
`;


// xBRZ (Zenju) in the form of the "xbrz-freescale" shader of libretro's common-shaders, which is the 4xBRZ shader of the DeSmuME team (GPL 2 or
// later) with Hyllian's texel mapping (MIT), here for a result of K times the picture (2 for the tests): the result pixel (sx, sy) of its picture pixel is
// at ((sx, sy) + 0.5) / K - 0.5 of it from the middle (+-0.25 for 2x) and the scale of the blend is K.  Colours
// are 0..1; the alpha channel goes into the distances and the comparisons (the original has only rgb), which makes no difference for an opaque
// picture and lets the edge of the information bar count.  The colour distance is rounded to 1/65536: the decisions compare sums of five distances
// that are exact ties in many places (dithering, mirrored neighbours), and the cards round the floats of such a sum differently (without the rounding
// WebGL and WebGPU differed in 2% to 8% of the pixels of a busy game picture, by up to 41 levels); a rounded distance is a multiple of 2^-16, so
// every sum of five of them is exact in a float and a tie is a tie on every card (now at most 8 of 256,000 pixels differ, by 1).
SCALERS.xbrz = `
float dist(vec4 a, vec4 b) {
  vec3 w = vec3(0.2627, 0.6780, 0.0593);
  float scaleB = 0.5 / (1.0 - w.z);
  float scaleR = 0.5 / (1.0 - w.x);
  vec3 diff = a.rgb - b.rgb;
  float Y = dot(diff, w);
  float Cb = scaleB * (diff.z - Y);
  float Cr = scaleR * (diff.x - Y);
  float da = a.a - b.a;
  return floor(sqrt(Y * Y + Cb * Cb + Cr * Cr + da * da) * 65536.0 + 0.5) / 65536.0;
}
bool same(vec4 a, vec4 b) { return dist(a, b) < 0.1176470588235294; }
float leftRatio(vec2 center, vec2 origin, vec2 direction, vec2 sc) {
  vec2 P0 = center - origin;
  vec2 proj = direction * (dot(P0, direction) / dot(direction, direction));
  vec2 distv = P0 - proj;
  vec2 orth = vec2(-direction.y, direction.x);
  float side = sign(dot(P0, orth));
  float v = side * length(distv * sc);
  return smoothstep(-0.7071067811865476, 0.7071067811865476, v);
}
vec4 Q(float dx, float dy) { return P(dx, dy) / 255.0; }

vec4 scale(float sx, float sy) {
  vec2 pos = (vec2(sx, sy) + 0.5) / K - 0.5;
  vec2 sc = vec2(K, K);
  vec4 A = Q(-1.0, -1.0);
  vec4 B = Q(0.0, -1.0);
  vec4 C = Q(1.0, -1.0);
  vec4 D = Q(-1.0, 0.0);
  vec4 E = Q(0.0, 0.0);
  vec4 F = Q(1.0, 0.0);
  vec4 G = Q(-1.0, 1.0);
  vec4 H = Q(0.0, 1.0);
  vec4 I = Q(1.0, 1.0);
  // how each corner of the pixel blends: x upper left, y upper right, w lower left, z lower right; 0 none, 1 normal, 2 dominant
  float bx = 0.0;
  float by = 0.0;
  float bz = 0.0;
  float bw = 0.0;
  if (!((eq(E, F) && eq(H, I)) || (eq(E, H) && eq(F, I)))) {
    float distHF = dist(G, E) + dist(E, C) + dist(Q(0.0, 2.0), I) + dist(I, Q(2.0, 0.0)) + (4.0 * dist(H, F));
    float distEI = dist(D, H) + dist(H, Q(1.0, 2.0)) + dist(B, F) + dist(F, Q(2.0, 1.0)) + (4.0 * dist(E, I));
    bool dominantGradient = (3.6 * distHF) < distEI;
    if ((distHF < distEI) && ne(E, F) && ne(E, H)) {
      if (dominantGradient) { bz = 2.0; } else { bz = 1.0; }
    }
  }
  if (!((eq(D, E) && eq(G, H)) || (eq(D, G) && eq(E, H)))) {
    float distGE = dist(Q(-2.0, 1.0), D) + dist(D, B) + dist(Q(-1.0, 2.0), H) + dist(H, F) + (4.0 * dist(G, E));
    float distDH = dist(Q(-2.0, 0.0), G) + dist(G, Q(0.0, 2.0)) + dist(A, E) + dist(E, I) + (4.0 * dist(D, H));
    bool dominantGradient = (3.6 * distDH) < distGE;
    if ((distGE > distDH) && ne(E, D) && ne(E, H)) {
      if (dominantGradient) { bw = 2.0; } else { bw = 1.0; }
    }
  }
  if (!((eq(B, C) && eq(E, F)) || (eq(B, E) && eq(C, F)))) {
    float distEC = dist(D, B) + dist(B, Q(1.0, -2.0)) + dist(H, F) + dist(F, Q(2.0, -1.0)) + (4.0 * dist(E, C));
    float distBF = dist(A, E) + dist(E, I) + dist(Q(0.0, -2.0), C) + dist(C, Q(2.0, 0.0)) + (4.0 * dist(B, F));
    bool dominantGradient = (3.6 * distBF) < distEC;
    if ((distEC > distBF) && ne(E, B) && ne(E, F)) {
      if (dominantGradient) { by = 2.0; } else { by = 1.0; }
    }
  }
  if (!((eq(A, B) && eq(D, E)) || (eq(A, D) && eq(B, E)))) {
    float distDB = dist(Q(-2.0, 0.0), A) + dist(A, Q(0.0, -2.0)) + dist(G, E) + dist(E, C) + (4.0 * dist(D, B));
    float distAE = dist(Q(-2.0, -1.0), D) + dist(D, H) + dist(Q(-1.0, -2.0), B) + dist(B, F) + (4.0 * dist(A, E));
    bool dominantGradient = (3.6 * distDB) < distAE;
    if ((distDB < distAE) && ne(E, D) && ne(E, B)) {
      if (dominantGradient) { bx = 2.0; } else { bx = 1.0; }
    }
  }

  vec4 res = E;

  if (bz > 0.5) {
    float distFG = dist(F, G);
    float distHC = dist(H, C);
    bool doLineBlend = (bz > 1.5) ||
      !((by > 0.5 && !same(E, G)) || (bw > 0.5 && !same(E, C)) ||
        (same(G, H) && same(H, I) && same(I, F) && same(F, C) && !same(E, I)));
    vec2 origin = vec2(0.0, 0.7071067811865476);
    vec2 direction = vec2(1.0, -1.0);
    if (doLineBlend) {
      bool haveShallowLine = (2.2 * distFG <= distHC) && ne(E, G) && ne(D, G);
      bool haveSteepLine = (2.2 * distHC <= distFG) && ne(E, C) && ne(B, C);
      origin = vec2(0.0, 0.5);
      if (haveShallowLine) { origin = vec2(0.0, 0.25); direction.x += 1.0; }
      if (haveSteepLine) { direction.y -= 1.0; }
    }
    vec4 blendPix = mix(H, F, step(dist(E, F), dist(E, H)));
    res = mix(res, blendPix, leftRatio(pos, origin, direction, sc));
  }
  if (bw > 0.5) {
    float distHA = dist(H, A);
    float distDI = dist(D, I);
    bool doLineBlend = (bw > 1.5) ||
      !((bz > 0.5 && !same(E, A)) || (bx > 0.5 && !same(E, I)) ||
        (same(A, D) && same(D, G) && same(G, H) && same(H, I) && !same(E, G)));
    vec2 origin = vec2(-0.7071067811865476, 0.0);
    vec2 direction = vec2(1.0, 1.0);
    if (doLineBlend) {
      bool haveShallowLine = (2.2 * distHA <= distDI) && ne(E, A) && ne(B, A);
      bool haveSteepLine = (2.2 * distDI <= distHA) && ne(E, I) && ne(F, I);
      origin = vec2(-0.5, 0.0);
      if (haveShallowLine) { origin = vec2(-0.25, 0.0); direction.y += 1.0; }
      if (haveSteepLine) { direction.x += 1.0; }
    }
    vec4 blendPix = mix(H, D, step(dist(E, D), dist(E, H)));
    res = mix(res, blendPix, leftRatio(pos, origin, direction, sc));
  }
  if (by > 0.5) {
    float distBI = dist(B, I);
    float distFA = dist(F, A);
    bool doLineBlend = (by > 1.5) ||
      !((bx > 0.5 && !same(E, I)) || (bz > 0.5 && !same(E, A)) ||
        (same(I, F) && same(F, C) && same(C, B) && same(B, A) && !same(E, C)));
    vec2 origin = vec2(0.7071067811865476, 0.0);
    vec2 direction = vec2(-1.0, -1.0);
    if (doLineBlend) {
      bool haveShallowLine = (2.2 * distBI <= distFA) && ne(E, I) && ne(H, I);
      bool haveSteepLine = (2.2 * distFA <= distBI) && ne(E, A) && ne(D, A);
      origin = vec2(0.5, 0.0);
      if (haveShallowLine) { origin = vec2(0.25, 0.0); direction.y -= 1.0; }
      if (haveSteepLine) { direction.x -= 1.0; }
    }
    vec4 blendPix = mix(F, B, step(dist(E, B), dist(E, F)));
    res = mix(res, blendPix, leftRatio(pos, origin, direction, sc));
  }
  if (bx > 0.5) {
    float distDC = dist(D, C);
    float distBG = dist(B, G);
    bool doLineBlend = (bx > 1.5) ||
      !((bw > 0.5 && !same(E, C)) || (by > 0.5 && !same(E, G)) ||
        (same(C, B) && same(B, A) && same(A, D) && same(D, G) && !same(E, A)));
    vec2 origin = vec2(0.0, -0.7071067811865476);
    vec2 direction = vec2(-1.0, 1.0);
    if (doLineBlend) {
      bool haveShallowLine = (2.2 * distDC <= distBG) && ne(E, C) && ne(F, C);
      bool haveSteepLine = (2.2 * distBG <= distDC) && ne(E, G) && ne(H, G);
      origin = vec2(0.0, -0.5);
      if (haveShallowLine) { origin = vec2(0.0, -0.25); direction.x -= 1.0; }
      if (haveSteepLine) { direction.y += 1.0; }
    }
    vec4 blendPix = mix(D, B, step(dist(E, B), dist(E, D)));
    res = mix(res, blendPix, leftRatio(pos, origin, direction, sc));
  }
  return res * 255.0;
}
`;

// The helpers of the scalers of SameBoy: the colours as SameBoy's wrapper (MasterShader.fsh) reads them, to the power of 2.2 and premultiplied (SameBoy has no alpha); lin and
// unlin go there and back; differs is the "is different" of its HQ2x and OmniScale (the thresholds are those of that space), with alpha: two fully transparent pixels are the same
// and a difference of alpha is a difference.
const SB_LIGHT = `
float b2f(bool b) {
  if (b) { return 1.0; }
  return 0.0;
}
vec4 lin(vec4 c) {
  float a = c.a / 255.0;
  return vec4(pow(c.rgb / 255.0, vec3(2.2)) * a, a);
}
vec4 unlin(vec4 c) {
  if (c.a >= 0.998) {
    return vec4(pow(max(c.rgb, vec3(0.0)), vec3(0.45454545454545453)) * 255.0, 255.0);
  }
  if (c.a <= 0.0) { return vec4(0.0); }
  return vec4(pow(max(c.rgb / c.a, vec3(0.0)), vec3(0.45454545454545453)) * 255.0, c.a * 255.0);
}
vec3 hqSpace(vec4 c) {
  return vec3(0.250 * c.r + 0.250 * c.g + 0.250 * c.b, 0.250 * c.r - 0.000 * c.g - 0.250 * c.b, -0.125 * c.r + 0.250 * c.g - 0.125 * c.b);
}
bool differs(vec4 a, vec4 b) {
  if (a.a == 0.0 && b.a == 0.0) { return false; }
  if (a.a != b.a) { return true; }
  vec3 d = abs(hqSpace(a) - hqSpace(b));
  return d.x > 0.018 || d.y > 0.002 || d.z > 0.005;
}
`;

// OmniScale by Lior Halphon, from SameBoy (https://github.com/LIJI32/SameBoy, Shaders/OmniScale.fsh, 2016 on; the Expat licence, which is MIT, Copyright (c)
// 2015-2026 Lior Halphon), for a result of K times the picture.  SameBoy's shader is a function of the place of the pixel it makes in its picture pixel, which
// is why it can make any size: (sx + 0.5) / K here.  Its own wrapper (MasterShader.fsh) reads the picture in linear light (every colour to the power of 2.2) and
// writes the result with the power of 1 / 2.2; this does the same, so the mixes are made in linear light and the thresholds of "different" are those of that
// space.  The shader always works on the top left quarter of the pixel, and mirrors what it sees for the other three (ox, oy).  Of the eight neighbours,
// d0 to d7 say which differ from the centre, in reading order (the centre left out); omniTest(mask, value) is the original's P(mask, value): the bits of the
// mask must be those of the value.  Alpha, which SameBoy has not: colours are premultiplied, so that a mix does not take the colour of a transparent pixel; two
// fully transparent pixels are the same and a difference of alpha is a difference.  For a picture without transparency the result is the original's.
const omniTest = (mask, value) => `(${[0, 1, 2, 3, 4, 5, 6, 7].filter((k) => mask & (1 << k)).map((k) => (value & (1 << k) ? `d${k}` : `!d${k}`)).join(' && ')})`;
const omniAny = (...tests) => `(${tests.map(([mask, value]) => omniTest(mask, value)).join(' || ')})`;
SCALERS.omniscale = `${SB_LIGHT}
// the colour of the top left quarter when the pattern leaves it open (the same four times in the original)
vec4 corner(vec4 w0, vec4 w1, vec4 w3, float px, float py) {
  if (differs(w0, w1) || differs(w0, w3)) { return mix(w1, w3, py - px + 0.5); }
  return mix(mix(w1 * 0.375 + w0 * 0.25 + w3 * 0.375, w3, py * 2.0), w1, px * 2.0);
}

vec4 omni(float sx, float sy) {
  float px = (sx + 0.5) / K;
  float py = (sy + 0.5) / K;
  float ox = 1.0;
  float oy = 1.0;
  // the quarter of the pixel this result pixel is in; for an odd K the middle of the pixel is exactly at 0.5, where SameBoy's shader goes by the rounding of
  // the card: here it is always the first quarter, on every card (2 sx + 1 against K is a comparison of whole numbers; (sx + 0.5) / K is not exact everywhere)
  if (2.0 * sx + 1.0 > K) {
    ox = -1.0;
    px = 1.0 - px;
  }
  if (2.0 * sy + 1.0 > K) {
    oy = -1.0;
    py = 1.0 - py;
  }
  vec4 w0 = lin(P(-ox, -oy));
  vec4 w1 = lin(P(0.0, -oy));
  vec4 w2 = lin(P(ox, -oy));
  vec4 w3 = lin(P(-ox, 0.0));
  vec4 w4 = lin(P(0.0, 0.0));
  vec4 w5 = lin(P(ox, 0.0));
  vec4 w6 = lin(P(-ox, oy));
  vec4 w7 = lin(P(0.0, oy));
  vec4 w8 = lin(P(ox, oy));
  bool d0 = differs(w0, w4);
  bool d1 = differs(w1, w4);
  bool d2 = differs(w2, w4);
  bool d3 = differs(w3, w4);
  bool d4 = differs(w5, w4);
  bool d5 = differs(w6, w4);
  bool d6 = differs(w7, w4);
  bool d7 = differs(w8, w4);
  float pixelSize = length(vec2(1.0 / K));
  float slant = pixelSize * sqrt(5.0);

  if (${omniAny([0xBF, 0x37], [0xDB, 0x13])} && differs(w1, w5)) { return mix(w4, w3, 0.5 - px); }
  if (${omniAny([0xDB, 0x49], [0xEF, 0x6D])} && differs(w7, w3)) { return mix(w4, w1, 0.5 - py); }
  if (${omniAny([0x0B, 0x0B], [0xFE, 0x4A], [0xFE, 0x1A])} && differs(w3, w1)) { return w4; }
  if (${omniAny([0x6F, 0x2A], [0x5B, 0x0A], [0xBF, 0x3A], [0xDF, 0x5A], [0x9F, 0x8A], [0xCF, 0x8A], [0xEF, 0x4E], [0x3F, 0x0E], [0xFB, 0x5A], [0xBB, 0x8A], [0x7F, 0x5A], [0xAF, 0x8A], [0xEB, 0x8A])} && differs(w3, w1)) {
    return mix(w4, mix(w4, w0, 0.5 - px), 0.5 - py);
  }
  if (${omniTest(0x0B, 0x08)}) {
    return mix(mix(w0 * 0.375 + w1 * 0.25 + w4 * 0.375, w4 * 0.5 + w1 * 0.5, px * 2.0), w4, py * 2.0);
  }
  if (${omniTest(0x0B, 0x02)}) {
    return mix(mix(w0 * 0.375 + w3 * 0.25 + w4 * 0.375, w4 * 0.5 + w3 * 0.5, py * 2.0), w4, px * 2.0);
  }
  if (${omniTest(0x2F, 0x2F)}) {
    float dist = length(vec2(px - 0.5, py - 0.5));
    if (dist < 0.5 - pixelSize / 2.0) { return w4; }
    vec4 r = corner(w0, w1, w3, px, py);
    if (dist > 0.5 + pixelSize / 2.0) { return r; }
    return mix(w4, r, (dist - 0.5 + pixelSize / 2.0) / pixelSize);
  }
  if (${omniAny([0xBF, 0x37], [0xDB, 0x13])}) {
    float dist = px - 2.0 * py;
    if (dist > slant / 2.0) { return w1; }
    vec4 r = mix(w3, w4, px + 0.5);
    if (dist < -slant / 2.0) { return r; }
    return mix(r, w1, (dist + slant / 2.0) / slant);
  }
  if (${omniAny([0xDB, 0x49], [0xEF, 0x6D])}) {
    float dist = py - 2.0 * px;
    if (py - 2.0 * px > slant / 2.0) { return w3; }
    vec4 r = mix(w1, w4, px + 0.5);
    if (dist < -slant / 2.0) { return r; }
    return mix(r, w3, (dist + slant / 2.0) / slant);
  }
  if (${omniAny([0xBF, 0x8F], [0x7E, 0x0E])}) {
    float dist = px + 2.0 * py;
    if (dist > 1.0 + slant / 2.0) { return w4; }
    vec4 r = corner(w0, w1, w3, px, py);
    if (dist < 1.0 - slant / 2.0) { return r; }
    return mix(r, w4, (dist + slant / 2.0 - 1.0) / slant);
  }
  if (${omniAny([0x7E, 0x2A], [0xEF, 0xAB])}) {
    float dist = py + 2.0 * px;
    if (py + 2.0 * px > 1.0 + slant / 2.0) { return w4; }
    vec4 r = corner(w0, w1, w3, px, py);
    if (dist < 1.0 - slant / 2.0) { return r; }
    return mix(r, w4, (dist + slant / 2.0 - 1.0) / slant);
  }
  if (${omniAny([0x1B, 0x03], [0x4F, 0x43], [0x8B, 0x83], [0x6B, 0x43])}) { return mix(w4, w3, 0.5 - px); }
  if (${omniAny([0x4B, 0x09], [0x8B, 0x89], [0x1F, 0x19], [0x3B, 0x19])}) { return mix(w4, w1, 0.5 - py); }
  if (${omniAny([0xFB, 0x6A], [0x6F, 0x6E], [0x3F, 0x3E], [0xFB, 0xFA], [0xDF, 0xDE], [0xDF, 0x1E])}) { return mix(w4, w0, (1.0 - px - py) / 2.0); }
  if (${omniAny([0x4F, 0x4B], [0x9F, 0x1B], [0x2F, 0x0B], [0xBE, 0x0A], [0xEE, 0x0A], [0x7E, 0x0A], [0xEB, 0x4B], [0x3B, 0x1B])}) {
    float dist = px + py;
    if (dist > 0.5 + pixelSize / 2.0) { return w4; }
    vec4 r = corner(w0, w1, w3, px, py);
    if (dist < 0.5 - pixelSize / 2.0) { return r; }
    return mix(r, w4, (dist + pixelSize / 2.0 - 0.5) / pixelSize);
  }
  if (${omniTest(0x0B, 0x01)}) {
    return mix(mix(w4, w3, 0.5 - px), mix(w1, (w1 + w3) / 2.0, 0.5 - px), 0.5 - py);
  }
  if (${omniTest(0x0B, 0x00)}) {
    return mix(mix(w4, w3, 0.5 - px), mix(w1, w0, 0.5 - px), 0.5 - py);
  }

  float dist = px + py;
  if (dist > 0.5 + pixelSize / 2.0) { return w4; }
  // a diagonal the pattern cannot settle: look at seven more pixels, two away, and count the pixels that differ
  vec4 x0 = lin(P(-2.0 * ox, -2.0 * oy));
  vec4 x1 = lin(P(-ox, -2.0 * oy));
  vec4 x2 = lin(P(0.0, -2.0 * oy));
  vec4 x3 = lin(P(ox, -2.0 * oy));
  vec4 x4 = lin(P(-2.0 * ox, -oy));
  vec4 x5 = lin(P(-2.0 * ox, 0.0));
  vec4 x6 = lin(P(-2.0 * ox, oy));
  float bias = b2f(d0) + b2f(d1) + b2f(d2) + b2f(d3) + b2f(d4) + b2f(d5) + b2f(d6) + b2f(d7) + b2f(differs(x0, w4)) + b2f(differs(x1, w4)) + b2f(differs(x2, w4)) + b2f(differs(x3, w4)) + b2f(differs(x4, w4)) + b2f(differs(x5, w4)) + b2f(differs(x6, w4)) - 7.0;
  if (bias <= 0.0) {
    vec4 r = mix(w1, w3, py - px + 0.5);
    if (dist < 0.5 - pixelSize / 2.0) { return r; }
    return mix(r, w4, (dist + pixelSize / 2.0 - 0.5) / pixelSize);
  }
  return w4;
}

vec4 scale(float sx, float sy) {
  return unlin(omni(sx, sy));
}
`;

// SameBoy's other scalers.  SameBoy has twelve scaling shaders in Shaders/ (https://github.com/LIJI32/SameBoy, the Expat licence): NearestNeighbor is the browser filter
// Pixelated here; Scale2x and Scale4x are EPX here (tools/scaler-gpu-check.js finds them the same, pixel for pixel, at 2x and 4x); OmniScale is above; the other
// eight are these, each a function of the place of the pixel it makes in its picture pixel (so any scale), ported from the shaders in tools/sameboy/ with the same
// wrapper as OmniScale (linear light, premultiplied alpha; SameBoy has none).
//   Bilinear, SmoothBilinear, Pixelated   the four pixels around the centre of the result pixel, mixed with the fraction, with its smoothstep, or with a steep
//                                         ramp one result pixel wide (what the "sharp bilinear" scalers do)
//   AAScale2x, AAScale4x                  Scale2x (Scale4x) mixed half and half with the plain pixel (with the Scale2x result at 2x)
//   OmniScaleLegacy, AAOmniScaleLegacy    the first OmniScale (2016): the nearest of the four pixels around, with diagonals; the second takes four samples of it in the
//                                         result pixel
//   HQ2x                                  SameBoy's own HQ2x: Clement Boesch's extraction of hqx for FFmpeg ("Butchering hqx scaling filters", 21 June 2014) in a handful of
//                                         tests, with one weight changed: for the pattern 0x2F SameBoy mixes 4:1:1 (1.04:1:1 in its first version of 2016) where hqx and the
//                                         article mix 14:1:1.  With that weight put back it gives the pixels of hqx (EmuShell's hq2x) on all 6561 arrangements of three colours
//                                         around a pixel, and as it is it differs from them on 1312 of the 6561; its colour test and its linear light are SameBoy's own too

// Bilinear (mode 0), SmoothBilinear (1) and Pixelated (2): the four pixels at floor and ceil of the place minus half a pixel, mixed
const SB_LINEAR = `
vec4 sbLinear(float sx, float sy, float mode) {
  vec2 pos = vec2((sx + 0.5) / K, (sy + 0.5) / K);
  vec2 pixel = pos - 0.5;
  vec2 lo = floor(pixel);
  vec2 hi = ceil(pixel);
  vec2 t = pixel - lo;
  vec4 q11 = lin(P(lo.x, lo.y));
  vec4 q12 = lin(P(lo.x, hi.y));
  vec4 q21 = lin(P(hi.x, lo.y));
  vec4 q22 = lin(P(hi.x, hi.y));
  vec2 w = t;
  if (mode > 0.5 && mode < 1.5) {
    w = smoothstep(vec2(0.0), vec2(1.0), t);
  }
  if (mode > 1.5) {
    w = clamp((t - 0.5) * K + 0.5, vec2(0.0), vec2(1.0));
  }
  vec4 r1 = mix(q11, q21, w.x);
  vec4 r2 = mix(q12, q22, w.x);
  return mix(r1, r2, w.y);
}
`;
SCALERS.sbbilinear = `${SB_LIGHT}${SB_LINEAR}
vec4 scale(float sx, float sy) {
  return unlin(sbLinear(sx, sy, 0.0));
}
`;
SCALERS.sbsmooth = `${SB_LIGHT}${SB_LINEAR}
vec4 scale(float sx, float sy) {
  return unlin(sbLinear(sx, sy, 1.0));
}
`;
SCALERS.sbsharp = `${SB_LIGHT}${SB_LINEAR}
vec4 scale(float sx, float sy) {
  return unlin(sbLinear(sx, sy, 2.0));
}
`;

// Scale2x on the neighbours B (below), D, E, F, H (above) of a pixel for one quarter of it: the right one, the lower one (the middle of the pixel is the left, upper one)
const SB_QUAD = `
vec4 sbQuad(vec4 B, vec4 D, vec4 E, vec4 F, vec4 H, bool right, bool low) {
  if (right) {
    if (low) {
      if (eq(B, F) && ne(B, D) && ne(F, H)) { return F; }
      return E;
    }
    if (eq(H, F) && ne(D, H) && ne(B, F)) { return F; }
    return E;
  }
  if (low) {
    if (eq(D, B) && ne(B, F) && ne(D, H)) { return D; }
    return E;
  }
  if (eq(D, H) && ne(D, B) && ne(H, F)) { return D; }
  return E;
}
// SameBoy's scale2x() for the quarter (right, low) of the picture pixel (tx, ty), counted from the pixel that is made
vec4 sb2xQ(float tx, float ty, bool right, bool low) {
  return sbQuad(P(tx, ty + 1.0), P(tx - 1.0, ty), P(tx, ty), P(tx + 1.0, ty), P(tx, ty - 1.0), right, low);
}
// the same for the cell (cx, cy) of the 2x grid, counted from the pixel that is made: its pixel is half of it rounded down, and it is the right (lower) quarter of it when odd
vec4 sb2xCell(float cx, float cy) {
  float tx = floor(cx / 2.0);
  float ty = floor(cy / 2.0);
  return sb2xQ(tx, ty, cx - 2.0 * tx > 0.5, cy - 2.0 * ty > 0.5);
}
`;
// the place of a result pixel in its picture pixel is (2 sx + 1) / (2 K): in the right (lower) half when 2 sx + 1 is more than K, and that is compared as whole numbers
SCALERS.sbaa2x = `${SB_LIGHT}${SB_QUAD}
vec4 scale(float sx, float sy) {
  return unlin(mix(lin(P(0.0, 0.0)), lin(sb2xQ(0.0, 0.0, 2.0 * sx + 1.0 > K, 2.0 * sy + 1.0 > K)), 0.5));
}
`;
SCALERS.sbaa4x = `${SB_LIGHT}${SB_QUAD}
vec4 scale(float sx, float sy) {
  float nx = 2.0 * sx + 1.0;
  float ny = 2.0 * sy + 1.0;
  float cx = step(K, nx);
  float cy = step(K, ny);
  vec4 E = sb2xCell(cx, cy);
  vec4 R = sbQuad(sb2xCell(cx, cy + 1.0), sb2xCell(cx - 1.0, cy), E, sb2xCell(cx + 1.0, cy), sb2xCell(cx, cy - 1.0), 2.0 * (nx - cx * K) > K, 2.0 * (ny - cy * K) > K);
  return unlin(mix(lin(R), lin(E), 0.5));
}
`;

// OmniScaleLegacy: the colour at a place of the picture (as pixels from the one that is made); \`sbLegacy\` of the second scaler takes four of them
const sbLegacyBias = [-1, 0, 1, 2].flatMap((y) => [-1, 0, 1, 2].map((x) => `  c = P(lo.x ${x < 0 ? '-' : '+'} ${Math.abs(x).toFixed(1)}, lo.y ${y < 0 ? '-' : '+'} ${Math.abs(y).toFixed(1)});
  if (eq(c, r11)) { bias += 1.0; }
  if (eq(c, r12)) { bias -= 1.0; }`)).join('\n');
const SB_LEGACY = `
float quickDistance(vec4 a, vec4 b) {
  return abs(a.x - b.x) + abs(a.y - b.y) + abs(a.z - b.z) + abs(a.w - b.w);
}
vec4 sbLegacy(vec2 a) {
  vec2 u = a - K;
  vec2 lo = vec2(0.0);
  vec2 hi = vec2(0.0);
  if (u.x < 0.0) { lo.x = -1.0; }
  if (u.y < 0.0) { lo.y = -1.0; }
  if (u.x > 0.0) { hi.x = 1.0; }
  if (u.y > 0.0) { hi.y = 1.0; }
  vec2 w = u - lo * (2.0 * K);
  vec2 t = w / (2.0 * K);
  vec4 r11 = P(lo.x, lo.y);
  vec4 r12 = P(lo.x, hi.y);
  vec4 r21 = P(hi.x, lo.y);
  vec4 r22 = P(hi.x, hi.y);
  vec4 q11 = lin(r11);
  vec4 q12 = lin(r12);
  vec4 q21 = lin(r21);
  vec4 q22 = lin(r22);
  bool hasDown = false;
  bool hasUp = false;
  if (eq(r12, r21) && ne(r11, r22)) {
    hasUp = true;
  } else if (ne(r12, r21) && eq(r11, r22)) {
    hasDown = true;
  } else if (eq(r12, r21) && eq(r11, r22)) {
    if (eq(r11, r12)) { return q11; }
    float bias = 0.0;
    vec4 c = vec4(0.0);
${sbLegacyBias}
    if (bias <= 0.0) { hasDown = true; }
    if (bias >= 0.0) { hasUp = true; }
  }
  if (hasUp || hasDown) {
    vec4 down = q11;
    vec4 up = q11;
    if (hasUp) {
      float d = w.x + w.y;
      up = q12;
      if (d < K) { up = q11; }
      if (d > 3.0 * K) { up = q22; }
    }
    if (hasDown) {
      float d = 2.0 * K - w.x + w.y;
      down = q11;
      if (d < K) { down = q21; }
      if (d > 3.0 * K) { down = q12; }
    }
    if (!hasUp) { return down; }
    if (!hasDown) { return up; }
    return mix(down, up, 0.5);
  }
  vec4 r1 = mix(q11, q21, t.x);
  vec4 r2 = mix(q12, q22, t.x);
  vec4 smoothed = mix(r1, r2, t.y);
  float d11 = quickDistance(smoothed, q11);
  float d21 = quickDistance(smoothed, q21);
  float d12 = quickDistance(smoothed, q12);
  float d22 = quickDistance(smoothed, q22);
  float best = min(d11, min(d21, min(d12, d22)));
  if (d11 == best) { return q11; }
  if (d21 == best) { return q21; }
  if (d12 == best) { return q12; }
  return q22;
}
`;
SCALERS.sblegacy = `${SB_LIGHT}${SB_LEGACY}
vec4 scale(float sx, float sy) {
  return unlin(sbLegacy(vec2(2.0 * sx + 1.0, 2.0 * sy + 1.0)));
}
`;
SCALERS.sbaalegacy = `${SB_LIGHT}${SB_LEGACY}
vec4 scale(float sx, float sy) {
  vec2 a = vec2(2.0 * sx + 1.0, 2.0 * sy + 1.0);
  vec4 s = sbLegacy(a + vec2(-0.5, -0.5)) + sbLegacy(a + vec2(0.5, -0.5)) + sbLegacy(a + vec2(-0.5, 0.5)) + sbLegacy(a + vec2(0.5, 0.5));
  return unlin(s / 4.0);
}
`;

// HQ2x of SameBoy: hq2x.fsh in the dialect.  Like OmniScale it works on the top left quarter of the pixel and mirrors what it sees for the other three.
SCALERS.sbhq2x = `${SB_LIGHT}
vec4 interp2(vec4 c1, float w1, vec4 c2, float w2) {
  return (c1 * w1 + c2 * w2) / (w1 + w2);
}
vec4 interp3(vec4 c1, float w1, vec4 c2, float w2, vec4 c3, float w3) {
  return (c1 * w1 + c2 * w2 + c3 * w3) / (w1 + w2 + w3);
}
vec4 sbhq(float sx, float sy) {
  float ox = 1.0;
  float oy = 1.0;
  if (2.0 * sx + 1.0 > K) { ox = -1.0; }
  if (2.0 * sy + 1.0 > K) { oy = -1.0; }
  vec4 w0 = lin(P(-ox, -oy));
  vec4 w1 = lin(P(0.0, -oy));
  vec4 w2 = lin(P(ox, -oy));
  vec4 w3 = lin(P(-ox, 0.0));
  vec4 w4 = lin(P(0.0, 0.0));
  vec4 w5 = lin(P(ox, 0.0));
  vec4 w6 = lin(P(-ox, oy));
  vec4 w7 = lin(P(0.0, oy));
  vec4 w8 = lin(P(ox, oy));
  bool d0 = differs(w0, w4);
  bool d1 = differs(w1, w4);
  bool d2 = differs(w2, w4);
  bool d3 = differs(w3, w4);
  bool d4 = differs(w5, w4);
  bool d5 = differs(w6, w4);
  bool d6 = differs(w7, w4);
  bool d7 = differs(w8, w4);
  if (${omniAny([0xBF, 0x37], [0xDB, 0x13])} && differs(w1, w5)) { return interp2(w4, 3.0, w3, 1.0); }
  if (${omniAny([0xDB, 0x49], [0xEF, 0x6D])} && differs(w7, w3)) { return interp2(w4, 3.0, w1, 1.0); }
  if (${omniAny([0x0B, 0x0B], [0xFE, 0x4A], [0xFE, 0x1A])} && differs(w3, w1)) { return w4; }
  if (${omniAny([0x6F, 0x2A], [0x5B, 0x0A], [0xBF, 0x3A], [0xDF, 0x5A], [0x9F, 0x8A], [0xCF, 0x8A], [0xEF, 0x4E], [0x3F, 0x0E], [0xFB, 0x5A], [0xBB, 0x8A], [0x7F, 0x5A], [0xAF, 0x8A], [0xEB, 0x8A])} && differs(w3, w1)) {
    return interp2(w4, 3.0, w0, 1.0);
  }
  if (${omniTest(0x0B, 0x08)}) { return interp3(w4, 2.0, w0, 1.0, w1, 1.0); }
  if (${omniTest(0x0B, 0x02)}) { return interp3(w4, 2.0, w0, 1.0, w3, 1.0); }
  if (${omniTest(0x2F, 0x2F)}) { return interp3(w4, 4.0, w3, 1.0, w1, 1.0); }
  if (${omniAny([0xBF, 0x37], [0xDB, 0x13])}) { return interp3(w4, 5.0, w1, 2.0, w3, 1.0); }
  if (${omniAny([0xDB, 0x49], [0xEF, 0x6D])}) { return interp3(w4, 5.0, w3, 2.0, w1, 1.0); }
  if (${omniAny([0x1B, 0x03], [0x4F, 0x43], [0x8B, 0x83], [0x6B, 0x43])}) { return interp2(w4, 3.0, w3, 1.0); }
  if (${omniAny([0x4B, 0x09], [0x8B, 0x89], [0x1F, 0x19], [0x3B, 0x19])}) { return interp2(w4, 3.0, w1, 1.0); }
  if (${omniAny([0x7E, 0x2A], [0xEF, 0xAB], [0xBF, 0x8F], [0x7E, 0x0E])}) { return interp3(w4, 2.0, w3, 3.0, w1, 3.0); }
  if (${omniAny([0xFB, 0x6A], [0x6F, 0x6E], [0x3F, 0x3E], [0xFB, 0xFA], [0xDF, 0xDE], [0xDF, 0x1E])}) { return interp2(w4, 3.0, w0, 1.0); }
  if (${omniAny([0x0A, 0x00], [0x4F, 0x4B], [0x9F, 0x1B], [0x2F, 0x0B], [0xBE, 0x0A], [0xEE, 0x0A], [0x7E, 0x0A], [0xEB, 0x4B], [0x3B, 0x1B])}) { return interp3(w4, 2.0, w3, 1.0, w1, 1.0); }
  return interp3(w4, 6.0, w3, 1.0, w1, 1.0);
}
vec4 scale(float sx, float sy) {
  return unlin(sbhq(sx, sy));
}
`;


// ---- the two languages --------------------------------------------------------------------------------------------------------

/** The dialect source of a scaler, by name (a key of SCALER_IDS). */
export function dialectSource(name) {
  if (!SCALERS[name]) throw new Error(`no scaler ${name}`);
  return BASE + SCALERS[name];
}

/** A complete fragment shader in GLSL for WebGL (es3 false: GLSL ES 1.00) or WebGL2 (es3 true: GLSL ES 3.00).  It makes a result K times as large as the
 * picture it reads (the uniform uSize is the size of that picture, which is 320x200 or what an earlier run of a scaler made of it); K is 2 for all
 * but the scalers of ANY_SCALE. */
export function glslFragment(name, es3, K = 2) {
  const head = es3
    ? '#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nout vec4 fragColor;\n#define texture2D texture\n'
    : 'precision highp float;\n';
  return `${head}uniform sampler2D uTex;
uniform sampler2D uHq;
uniform vec2 uSize;
const float K = ${K.toFixed(1)};
vec2 ip;
vec4 P(float dx, float dy) { return floor(texture2D(uTex, (ip + vec2(dx, dy) + 0.5) / uSize) * 255.0 + 0.5); }
vec4 HQ(float pattern, float row) { return floor(texture2D(uHq, vec2((pattern + 0.5) / 256.0, (row + 0.5) / ${(HQ_ROWS[name] || 8).toFixed(1)})) * 255.0 + 0.5); }
bool eq(vec4 a, vec4 b) { return all(equal(a, b)); }
${dialectSource(name)}
void main() {
  vec2 o = floor(gl_FragCoord.xy);
  ip = floor((o + 0.5) / K);
  vec4 c = scale(o.x - K * ip.x, o.y - K * ip.y) / 255.0;
  ${es3 ? 'fragColor = c;' : 'gl_FragColor = c;'}
}
`;
}

const wt = (t) => (t === 'float' ? 'f32' : t === 'int' ? 'i32' : t);

/** The dialect as WGSL: types, declarations, loops, arrays and function headers rewritten. */
export function toWGSL(src) {
  let s = src.replace(/\bvec([234])\b(?!<)/g, 'vec$1<f32>');
  s = s.replace(/\bfloat\(/g, 'f32(').replace(/\bint\(/g, 'i32(');                         // casts
  s = s.replace(/^(float|int|bool|vec[234]<f32>)\s+(\w+)\s*\(([^)]*)\)\s*\{/gm, (m, ret, name, args) => {
    const params = args.split(',').map((a) => a.trim()).filter(Boolean).map((a) => {
      const [t, n] = a.split(/\s+/);
      return `${n}: ${wt(t)}`;
    });
    return `fn ${name}(${params.join(', ')}) -> ${wt(ret)} {`;
  });
  s = s.replace(/^const\s+(float|int)\s+(\w+)\s*=/gm, (m, t, n) => `const ${n}: ${wt(t)} =`);
  s = s.replace(/^(\s*)(float|int|bool)\s+(\w+)\[(\d+)\]\s*;/gm, (m, ind, t, n, c) => `${ind}var ${n}: array<${wt(t)}, ${c}>;`);
  s = s.replace(/\bfor \((int|float) (\w+) =/g, (m, t, n) => `for (var ${n}: ${wt(t)} =`);
  s = s.replace(/^(\s*)(float|int|bool|vec[234]<f32>)\s+(\w+)\s*=/gm, (m, ind, t, n) => `${ind}var ${n}: ${wt(t)} =`);
  s = s.replace(/^(\s*)(float|int|bool|vec[234]<f32>)\s+(\w+)\s*;/gm, (m, ind, t, n) => `${ind}var ${n}: ${wt(t)};`);
  return s;
}

/** A complete WGSL module (vertex and fragment entry points) for a scaler that makes a result K times as large as its picture (see glslFragment).
 * Bindings: 0 the picture (rgba8unorm, textureLoad; its size is that of the texture), 1 the table of the cases of hq2x, hq3x or hq4x. */
export function wgslModule(name, K = 2) {
  const usesHq = name in HQ_ROWS;
  return `@group(0) @binding(0) var tex: texture_2d<f32>;
${usesHq ? '@group(0) @binding(1) var hqtab: texture_2d<f32>;' : ''}
const K: f32 = ${K.toFixed(1)};
var<private> ip: vec2<f32>;
fn P(dx: f32, dy: f32) -> vec4<f32> {
  let c = clamp(vec2<i32>(ip) + vec2<i32>(i32(dx), i32(dy)), vec2<i32>(0, 0), vec2<i32>(textureDimensions(tex)) - vec2<i32>(1, 1));
  return floor(textureLoad(tex, c, 0) * 255.0 + 0.5);
}
${usesHq ? `fn HQ(pattern: f32, row: f32) -> vec4<f32> {
  return floor(textureLoad(hqtab, vec2<i32>(i32(pattern), i32(row)), 0) * 255.0 + 0.5);
}` : ''}
fn eq(a: vec4<f32>, b: vec4<f32>) -> bool { return all(a == b); }
${toWGSL(dialectSource(name))}
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  return vec4<f32>(p[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let o = floor(pos.xy);
  ip = floor((o + 0.5) / K);
  return scale(o.x - K * ip.x, o.y - K * ip.y) / 255.0;
}
`;
}

export const SCALER_NAMES = Object.keys(SCALER_IDS);
export const scalerName = (id) => SCALER_NAMES.find((n) => SCALER_IDS[n] === id);
