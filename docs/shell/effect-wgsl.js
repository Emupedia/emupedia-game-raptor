// The WGSL of the screen effects (effect-shaders.js) for the WebGPU renderer.  It is a file of its own because it needs toWGSL of scaler-shaders.js, and the effects
// themselves (the GLSL, effectSource) are loaded by a game that draws its own canvas (display.js) with none of the scaler code.

import { effectSource } from './effect-shaders.js';
import { toWGSL } from './scaler-shaders.js';

/** A complete WGSL module for an effect (vertex and fragment entry points).  Bindings: 0 the uniforms (uOut, then uLogical), 1 the frame (a texture drawn by the
 * renderer, its top row first), 2 a sampler. */
export function wgslEffect(name) {
  return `struct U { screen: vec2<f32>, logical: vec2<f32>, avg: f32 };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var tex: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
var<private> uOut: vec2<f32>;
var<private> uLogical: vec2<f32>;
var<private> uAvg: f32;
// (see sampleCell in glslEffect)
fn sampleCell(c: vec2<f32>, gamma: f32) -> vec4<f32> {
  let uv = (c + 0.5) / uLogical;
  var s = vec3<f32>(0.0, 0.0, 0.0);
  for (var j: i32 = 0; j < 4; j = j + 1) {
    var dy = 0.0;
    if (uAvg > 0.5) { dy = ((f32(j) + 0.5) / 4.0 - 0.5) / uLogical.y; }
    let t = textureSampleLevel(tex, smp, vec2<f32>(uv.x, uv.y + dy), 0.0).rgb;
    if (gamma > 0.5) { s = s + pow(t, vec3<f32>(2.2, 2.2, 2.2)); } else { s = s + t; }
    if (uAvg < 0.5) { s = s * 4.0; break; }
  }
  return vec4<f32>(s / 4.0, 1.0);
}
fn fetch(cell: vec2<f32>) -> vec4<f32> { return sampleCell(clamp(cell, vec2<f32>(0.0, 0.0), uLogical - vec2<f32>(1.0, 1.0)), 1.0); }
fn rel(position: vec2<f32>, dx: f32, dy: f32) -> vec4<f32> { return fetch(floor(position * uLogical) + vec2<f32>(dx, dy)); }
fn cellAt(position: vec2<f32>) -> vec4<f32> { return fetch(floor(position * uLogical)); }
fn fetchG(cell: vec2<f32>) -> vec4<f32> { return sampleCell(clamp(cell, vec2<f32>(0.0, 0.0), uLogical - vec2<f32>(1.0, 1.0)), 0.0); }
fn cellAtG(position: vec2<f32>) -> vec4<f32> { return fetchG(floor(position * uLogical)); }
${toWGSL(effectSource(name))}
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  return vec4<f32>(p[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  uOut = u.screen;
  uLogical = u.logical;
  uAvg = u.avg;
  let c = effect(pos.xy / uOut);
  return vec4<f32>(pow(max(c.rgb, vec3<f32>(0.0, 0.0, 0.0)), vec3<f32>(1.0 / 2.2, 1.0 / 2.2, 1.0 / 2.2)), 1.0);
}
`;
}
