// SameBoy's screen effects (CRT, Flat CRT, LCD, Monochrome LCD) as fragment shaders for the WebGL, WebGL 2 and WebGPU renderers.
//
// SameBoy (https://github.com/LIJI32/SameBoy, the Expat licence, Copyright (c) 2015-2026 Lior Halphon) has four shaders in Shaders/ that are looks, not scalers:
// CRT.fsh, FlatCRT.fsh, LCD.fsh and MonoLCD.fsh (the unchanged files are in tools/sameboy/).  They draw the screen itself, one pixel of the screen at a time: a
// function of the place on the screen (0..1), the size of the picture they look at (its pixels are the cells of the LCD grid and the rows of the scanlines) and
// the size of the screen (the CRT's edges are anti-aliased to a pixel of it).  Like the scalers they are written once here, in the dialect of scaler-shaders.js
// (see its first lines), and turned into GLSL ES 1.00, GLSL ES 3.00 and WGSL; the preludes below give them what SameBoy's wrapper (MasterShader.fsh) gives its
// filters: the picture read in linear light (to the power of 2.2), the result written with the power of 1 / 2.2.
//
// What they look at is the frame as the renderer has drawn it into a texture of its own (the picture, the playfield moved by the sub-pixel scroll, the information
// bar, the CRT scanlines of the Scanlines choice when they are on): `uLogical` says how many of its pixels make a pixel of the picture to the effect: 320x200 for
// a browser filter as the Scaler (what SameBoy's own effects see), and the scaler's result (320x200 times the Scale) for a pixel-art scaler.  A cell of it is read at its middle, so a texture that
// is a whole multiple of it, drawn with nearest pixels, gives the colour of the cell.
//
//   rel(position, dx, dy)  the colour of the cell (floor(position * uLogical) + (dx, dy)), the edge cell for what is outside: SameBoy's texture_relative
//   cellAt(position)         the colour of the cell the position is in: SameBoy's texture() of a picture with nearest pixels
//   fetch(cell)            the colour of a cell
// and the effect is `vec4 effect(vec2 position)`, position 0..1 from the top left of the screen, returning the colour in linear light.

import { toWGSL } from './scaler-shaders.js';

export const EFFECT_NAMES = ['crt', 'flatcrt', 'lcd', 'monolcd'];
/** The effects that need the derivatives of the card (fwidth): WebGL 1 has them only with an extension. */
export const EFFECT_DERIVATIVES = new Set(['crt']);

const EFFECTS = {};

// The six-part pattern of the red, green and blue sub-pixels of an LCD or CRT across a cell, as SameBoy has it: for the part of the cell the position is in, a mix of
// two colours of the three neighbours' (left, centre, right) light.  The same in CRT, Flat CRT and LCD.
const SUBPIXELS = `
  vec4 midleft = mix(left, center, 0.5);
  vec4 midright = mix(right, center, 0.5);
  vec4 ret;
  if (sub_pos.x < 1.0) {
    ret = mix(vec4(COLOR_HIGH * center.r, COLOR_LOW * center.g, COLOR_HIGH * left.b, 1.0),
              vec4(COLOR_HIGH * center.r, COLOR_LOW * center.g, COLOR_LOW * left.b, 1.0),
              sub_pos.x);
  } else if (sub_pos.x < 2.0) {
    ret = mix(vec4(COLOR_HIGH * center.r, COLOR_LOW * center.g, COLOR_LOW * left.b, 1.0),
              vec4(COLOR_HIGH * center.r, COLOR_HIGH * center.g, COLOR_LOW * midleft.b, 1.0),
              sub_pos.x - 1.0);
  } else if (sub_pos.x < 3.0) {
    ret = mix(vec4(COLOR_HIGH * center.r, COLOR_HIGH * center.g, COLOR_LOW * midleft.b, 1.0),
              vec4(COLOR_LOW * midright.r, COLOR_HIGH * center.g, COLOR_LOW * center.b, 1.0),
              sub_pos.x - 2.0);
  } else if (sub_pos.x < 4.0) {
    ret = mix(vec4(COLOR_LOW * midright.r, COLOR_HIGH * center.g, COLOR_LOW * center.b, 1.0),
              vec4(COLOR_LOW * right.r, COLOR_HIGH * center.g, COLOR_HIGH * center.b, 1.0),
              sub_pos.x - 3.0);
  } else if (sub_pos.x < 5.0) {
    ret = mix(vec4(COLOR_LOW * right.r, COLOR_HIGH * center.g, COLOR_HIGH * center.b, 1.0),
              vec4(COLOR_LOW * right.r, COLOR_LOW * midright.g, COLOR_HIGH * center.b, 1.0),
              sub_pos.x - 4.0);
  } else {
    ret = mix(vec4(COLOR_LOW * right.r, COLOR_LOW * midright.g, COLOR_HIGH * center.b, 1.0),
              vec4(COLOR_HIGH * right.r, COLOR_LOW * right.g, COLOR_HIGH * center.b, 1.0),
              sub_pos.x - 5.0);
  }
`;

// The vertical blur between rows, the scanlines, and the separators of a shadow mask that CRT and Flat CRT share (everything up to the sub-pixels)
const CRT_BODY = `
  vec2 pos = fract(position * uLogical);
  vec2 sub_pos = pos * 6.0;
  vec4 center = rel(position, 0.0, 0.0);
  vec4 left = rel(position, -1.0, 0.0);
  vec4 right = rel(position, 1.0, 0.0);

  // vertical blurring
  if (sub_pos.y < 1.0) {
    center = mix(center, rel(position, 0.0, -1.0), 0.5 - sub_pos.y / 2.0);
    left = mix(left, rel(position, -1.0, -1.0), 0.5 - sub_pos.y / 2.0);
    right = mix(right, rel(position, 1.0, -1.0), 0.5 - sub_pos.y / 2.0);
  } else if (sub_pos.y > 5.0) {
    center = mix(center, rel(position, 0.0, 1.0), (sub_pos.y - 5.0) / 2.0);
    left = mix(left, rel(position, -1.0, 1.0), (sub_pos.y - 5.0) / 2.0);
    right = mix(right, rel(position, 1.0, 1.0), (sub_pos.y - 5.0) / 2.0);
  }

  // scanlines
  float scanline_multiplier = ((1.0 - pos.y) * 2.0) * SCANLINE_DEPTH + (1.0 - SCANLINE_DEPTH);
  if (pos.y < 0.5) {
    scanline_multiplier = (pos.y * 2.0) * SCANLINE_DEPTH + (1.0 - SCANLINE_DEPTH);
  }
  center *= scanline_multiplier;
  left *= scanline_multiplier;
  right *= scanline_multiplier;

  // vertical separator for shadow masks: every other column is half a row lower
  float column = floor(position.x * uLogical.x);
  if (column - 2.0 * floor(column / 2.0) > 0.5) {
    pos.y = fract(pos.y + 0.5);
  }
  if (pos.y < 1.0 / 3.0) {
    float gradient_position = pos.y * 3.0;
    center *= gradient_position * VERTICAL_BORDER_DEPTH + (1.0 - VERTICAL_BORDER_DEPTH);
    left *= gradient_position * VERTICAL_BORDER_DEPTH + (1.0 - VERTICAL_BORDER_DEPTH);
    right *= gradient_position * VERTICAL_BORDER_DEPTH + (1.0 - VERTICAL_BORDER_DEPTH);
  } else if (pos.y > 2.0 / 3.0) {
    float gradient_position = (1.0 - pos.y) * 3.0;
    center *= gradient_position * VERTICAL_BORDER_DEPTH + (1.0 - VERTICAL_BORDER_DEPTH);
    left *= gradient_position * VERTICAL_BORDER_DEPTH + (1.0 - VERTICAL_BORDER_DEPTH);
    right *= gradient_position * VERTICAL_BORDER_DEPTH + (1.0 - VERTICAL_BORDER_DEPTH);
  }

  // blur the edges of the separators of adjacent columns
  if (sub_pos.x < 1.0 || sub_pos.x > 5.0) {
    pos.y = fract(pos.y + 0.5);
    if (pos.y < 1.0 / 3.0) {
      float gradient_position = pos.y * 3.0;
      if (pos.x < 0.5) {
        gradient_position = 1.0 - (1.0 - gradient_position) * (1.0 - pos.x * 6.0);
      } else {
        gradient_position = 1.0 - (1.0 - gradient_position) * (1.0 - (1.0 - pos.x) * 6.0);
      }
      center *= gradient_position * VERTICAL_BORDER_DEPTH + (1.0 - VERTICAL_BORDER_DEPTH);
      left *= gradient_position * VERTICAL_BORDER_DEPTH + (1.0 - VERTICAL_BORDER_DEPTH);
      right *= gradient_position * VERTICAL_BORDER_DEPTH + (1.0 - VERTICAL_BORDER_DEPTH);
    } else if (pos.y > 2.0 / 3.0) {
      float gradient_position = (1.0 - pos.y) * 3.0;
      if (pos.x < 0.5) {
        gradient_position = 1.0 - (1.0 - gradient_position) * (1.0 - pos.x * 6.0);
      } else {
        gradient_position = 1.0 - (1.0 - gradient_position) * (1.0 - (1.0 - pos.x) * 6.0);
      }
      center *= gradient_position * VERTICAL_BORDER_DEPTH + (1.0 - VERTICAL_BORDER_DEPTH);
      left *= gradient_position * VERTICAL_BORDER_DEPTH + (1.0 - VERTICAL_BORDER_DEPTH);
      right *= gradient_position * VERTICAL_BORDER_DEPTH + (1.0 - VERTICAL_BORDER_DEPTH);
    }
  }
${SUBPIXELS}
  // anti-alias the edge of the screen
  vec2 pixel_position = position * uOut;
  if (pixel_position.x < 1.0) {
    ret *= pixel_position.x;
  } else if (pixel_position.x > uOut.x - 1.0) {
    ret *= uOut.x - pixel_position.x;
  }
  if (pixel_position.y < 1.0) {
    ret *= pixel_position.y;
  } else if (pixel_position.y > uOut.y - 1.0) {
    ret *= uOut.y - pixel_position.y;
  }
`;

EFFECTS.flatcrt = `
const float COLOR_LOW = 0.45;
const float COLOR_HIGH = 1.0;
const float VERTICAL_BORDER_DEPTH = 0.6;
const float SCANLINE_DEPTH = 0.55;

vec4 effect(vec2 position) {${CRT_BODY}
  return ret;
}
`;

// CRT: the same, on a screen that bulges (the picture is bent by a cosine, and the corners are rounded by a superellipse, both anti-aliased with the derivatives of
// the place on the screen), and black outside.  The derivatives are taken first, where every pixel of the screen takes the same way.
EFFECTS.crt = `
const float COLOR_LOW = 0.45;
const float COLOR_HIGH = 1.0;
const float VERTICAL_BORDER_DEPTH = 0.6;
const float SCANLINE_DEPTH = 0.55;
const float CURVENESS = 0.3;

vec4 effect(vec2 curved) {
  vec2 position = curved;
  float y_curve = cos(position.x - 0.5) * CURVENESS + (1.0 - CURVENESS);
  float y_multiplier = 1.0 / y_curve;
  position.y *= y_multiplier;
  position.y -= (y_multiplier - 1.0) / 2.0;

  float x_curve = cos(position.y - 0.5) * CURVENESS + (1.0 - CURVENESS);
  float x_multiplier = 1.0 / x_curve;
  position.x *= x_multiplier;
  position.x -= (x_multiplier - 1.0) / 2.0;

  float aa_x = max(fwidth(position.x), 0.00001);
  float aa_y = max(fwidth(position.y), 0.00001);
  float edge_mask = smoothstep(-aa_x, aa_x, position.x) * smoothstep(-aa_x, aa_x, 1.0 - position.x) * smoothstep(-aa_y, aa_y, position.y) * smoothstep(-aa_y, aa_y, 1.0 - position.y);
  float superellipse = pow(abs(position.x * 2.0 - 1.0), 16.0) + pow(abs(position.y * 2.0 - 1.0), 16.0);
  float edge_aa = max(fwidth(superellipse), 0.00001);
  float corner_mask = 1.0 - smoothstep(1.0 - edge_aa, 1.0 + edge_aa, superellipse);
  float total_mask = edge_mask * corner_mask;
  if (total_mask <= 0.0) {
    return vec4(0.0, 0.0, 0.0, 1.0);
  }
  position = clamp(position, vec2(0.0), vec2(1.0));
${CRT_BODY}
  return mix(vec4(0.0, 0.0, 0.0, 1.0), ret, corner_mask);
}
`;

EFFECTS.lcd = `
const float COLOR_LOW = 0.6;
const float COLOR_HIGH = 1.0;
const float SCANLINE_DEPTH = 0.2;

vec4 effect(vec2 position) {
  vec2 pos = fract(position * uLogical);
  vec2 sub_pos = pos * 6.0;
  vec4 center = rel(position, 0.0, 0.0);
  vec4 left = rel(position, -1.0, 0.0);
  vec4 right = rel(position, 1.0, 0.0);
  if (sub_pos.y < 1.0) {
    center = mix(center, rel(position, 0.0, -1.0), 0.5 - sub_pos.y / 2.0);
    left = mix(left, rel(position, -1.0, -1.0), 0.5 - sub_pos.y / 2.0);
    right = mix(right, rel(position, 1.0, -1.0), 0.5 - sub_pos.y / 2.0);
    center *= sub_pos.y * SCANLINE_DEPTH + (1.0 - SCANLINE_DEPTH);
    left *= sub_pos.y * SCANLINE_DEPTH + (1.0 - SCANLINE_DEPTH);
    right *= sub_pos.y * SCANLINE_DEPTH + (1.0 - SCANLINE_DEPTH);
  } else if (sub_pos.y > 5.0) {
    center = mix(center, rel(position, 0.0, 1.0), (sub_pos.y - 5.0) / 2.0);
    left = mix(left, rel(position, -1.0, 1.0), (sub_pos.y - 5.0) / 2.0);
    right = mix(right, rel(position, 1.0, 1.0), (sub_pos.y - 5.0) / 2.0);
    center *= (6.0 - sub_pos.y) * SCANLINE_DEPTH + (1.0 - SCANLINE_DEPTH);
    left *= (6.0 - sub_pos.y) * SCANLINE_DEPTH + (1.0 - SCANLINE_DEPTH);
    right *= (6.0 - sub_pos.y) * SCANLINE_DEPTH + (1.0 - SCANLINE_DEPTH);
  }
${SUBPIXELS}
  return ret;
}
`;

// Monochrome LCD: no sub-pixels; the picture's own colours, smoothed between cells (a smoothstep of the bilinear mix), bloomed a little, with dark borders to the cells
// and a shadow cast down and to the right
EFFECTS.monolcd = `
const float SCANLINE_DEPTH = 0.25;
const float BLOOM = 0.4;

vec4 effect(vec2 position) {
  vec2 pixel = position * uLogical - vec2(0.5, 0.5);
  vec4 q11 = fetch(floor(pixel));
  vec4 q12 = fetch(vec2(floor(pixel.x), ceil(pixel.y)));
  vec4 q21 = fetch(vec2(ceil(pixel.x), floor(pixel.y)));
  vec4 q22 = fetch(ceil(pixel));
  vec2 s = smoothstep(vec2(0.0), vec2(1.0), fract(pixel));
  vec4 r1 = mix(q11, q21, s.x);
  vec4 r2 = mix(q12, q22, s.x);

  vec2 pos = fract(position * uLogical);
  vec2 sub_pos = pos * 6.0;
  float multiplier = 1.0;
  if (sub_pos.y < 1.0) {
    multiplier *= sub_pos.y * SCANLINE_DEPTH + (1.0 - SCANLINE_DEPTH);
  } else if (sub_pos.y > 5.0) {
    multiplier *= (6.0 - sub_pos.y) * SCANLINE_DEPTH + (1.0 - SCANLINE_DEPTH);
  }
  if (sub_pos.x < 1.0) {
    multiplier *= sub_pos.x * SCANLINE_DEPTH + (1.0 - SCANLINE_DEPTH);
  } else if (sub_pos.x > 5.0) {
    multiplier *= (6.0 - sub_pos.x) * SCANLINE_DEPTH + (1.0 - SCANLINE_DEPTH);
  }
  vec4 pre_shadow = mix(cellAt(position) * multiplier, mix(r1, r2, s.y), BLOOM);
  pre_shadow.a = 1.0;

  vec2 shifted = pixel + vec2(-0.6, -0.8);
  q11 = fetch(floor(shifted));
  q12 = fetch(vec2(floor(shifted.x), ceil(shifted.y)));
  q21 = fetch(vec2(ceil(shifted.x), floor(shifted.y)));
  q22 = fetch(ceil(shifted));
  r1 = mix(q11, q21, fract(shifted.x));
  r2 = mix(q12, q22, fract(shifted.x));
  vec4 shadow = mix(r1, r2, fract(shifted.y));
  return mix(min(shadow, pre_shadow), pre_shadow, 0.75);
}
`;

/** The dialect source of an effect (EFFECT_NAMES). */
export function effectSource(name) {
  if (!EFFECTS[name]) throw new Error(`no effect ${name}`);
  return EFFECTS[name];
}

/** A complete fragment shader in GLSL for WebGL (es3 false: GLSL ES 1.00, which needs OES_standard_derivatives for fwidth) or WebGL2 (es3 true: GLSL ES 3.00).  It reads
 * the frame in the texture uTex (the frame the renderer has drawn: its top row is the last row of the texture) and writes the screen, uOut pixels, of which the effect
 * sees the frame as uLogical cells. */
export function glslEffect(name, es3) {
  const head = es3
    ? '#version 300 es\nprecision highp float;\nprecision highp sampler2D;\nout vec4 fragColor;\n#define texture2D texture\n'
    : '#extension GL_OES_standard_derivatives : enable\nprecision highp float;\n';
  return `${head}uniform sampler2D uTex;
uniform vec2 uOut;
uniform vec2 uLogical;
vec4 fetch(vec2 cell) {
  vec2 c = clamp(cell, vec2(0.0), uLogical - vec2(1.0));
  vec2 uv = (c + 0.5) / uLogical;
  vec4 t = texture2D(uTex, vec2(uv.x, 1.0 - uv.y));
  return vec4(pow(t.rgb, vec3(2.2)), 1.0);
}
vec4 rel(vec2 position, float dx, float dy) { return fetch(floor(position * uLogical) + vec2(dx, dy)); }
vec4 cellAt(vec2 position) { return fetch(floor(position * uLogical)); }
${effectSource(name)}
void main() {
  vec4 c = effect(vec2(gl_FragCoord.x, uOut.y - gl_FragCoord.y) / uOut);
  vec4 o = vec4(pow(max(c.rgb, vec3(0.0)), vec3(1.0 / 2.2)), 1.0);
  ${es3 ? 'fragColor = o;' : 'gl_FragColor = o;'}
}
`;
}

/** A complete WGSL module for an effect (vertex and fragment entry points).  Bindings: 0 the uniforms (uOut, then uLogical), 1 the frame (a texture drawn by the
 * renderer, its top row first), 2 a sampler. */
export function wgslEffect(name) {
  return `struct U { screen: vec2<f32>, logical: vec2<f32> };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var tex: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
var<private> uOut: vec2<f32>;
var<private> uLogical: vec2<f32>;
fn fetch(cell: vec2<f32>) -> vec4<f32> {
  let c = clamp(cell, vec2<f32>(0.0, 0.0), uLogical - vec2<f32>(1.0, 1.0));
  let t = textureSampleLevel(tex, smp, (c + 0.5) / uLogical, 0.0);
  return vec4<f32>(pow(t.rgb, vec3<f32>(2.2, 2.2, 2.2)), 1.0);
}
fn rel(position: vec2<f32>, dx: f32, dy: f32) -> vec4<f32> { return fetch(floor(position * uLogical) + vec2<f32>(dx, dy)); }
fn cellAt(position: vec2<f32>) -> vec4<f32> { return fetch(floor(position * uLogical)); }
${toWGSL(effectSource(name))}
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  return vec4<f32>(p[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  uOut = u.screen;
  uLogical = u.logical;
  let c = effect(pos.xy / uOut);
  return vec4<f32>(pow(max(c.rgb, vec3<f32>(0.0, 0.0, 0.0)), vec3<f32>(1.0 / 2.2, 1.0 / 2.2, 1.0 / 2.2)), 1.0);
}
`;
}
