#!/usr/bin/env node
// Writes wasm/web/hq2x-table.js: the 256 cases of hq2x as a table of bytes that the GPU versions of the scaler (WebGL, WebGPU) look up,
// taken from wasm/platform/scalers/hq2x_cases.inc (the switch the C version runs).  Each case gives the four pixels of the output
// (J K / L M); each of them is one expression of the form  w[a]  or  MixXToYToZ(w[a], w[b], w[c])  and some of them are a choice
// between two expressions made by diff() of a pair of neighbours (in a few cases one test decides two pixels at once).
//
//   node wasm/tools/gen-hq2x-table.mjs
//
// Layout of the result: 8 rows, 256 columns (the case), 4 bytes each.  Rows 0..3 (the output pixel J K L M): A0 A1 B0 B1, where A is
// the expression to use when the test of that pixel is true and B when it is not (the same when there is no test); an expression is
// two bytes: byte 0 = kind | a << 4, byte 1 = b | c << 4.  Kinds: 0 w[a], 1 Mix3To1(a, b), 2 Mix2To1To1, 3 Mix4To2To1, 4 Mix6To1To1,
// 5 Mix2To3To3, 6 Mix14To1To1.  Rows 4..7 (the same pixels): byte 0 = the test to use: 0 diff(3,1), 1 diff(1,5), 2 diff(7,3), 3 diff(5,7).
// The result is committed; run this only to regenerate it.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const inc = fs.readFileSync(path.join(root, 'wasm/platform/scalers/hq2x_cases.inc'), 'utf8');

const KINDS = { Mix3To1: 1, Mix2To1To1: 2, Mix4To2To1: 3, Mix6To1To1: 4, Mix2To3To3: 5, Mix14To1To1: 6 };
const TESTS = ['3,1', '1,5', '7,3', '5,7'];

function expr(s) {
  s = s.trim();
  let m = /^w\[(\d)\]$/.exec(s);
  if (m) return [0, +m[1], 0, 0];
  m = /^(Mix\w+)\(w\[(\d)\],w\[(\d)\](?:,w\[(\d)\])?\)$/.exec(s);
  if (!m || !(m[1] in KINDS)) throw new Error(`cannot read expression ${s}`);
  return [KINDS[m[1]], +m[2], +m[3], m[4] === undefined ? m[3] : +m[4]];
}
const pack = (e) => [e[0] | (e[1] << 4), e[2] | (e[3] << 4)];

// splits at the commas that are not inside parentheses or brackets
function splitTop(s) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of s) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}
// the matching parenthesis of the one at s[i]
function closing(s, i) {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '(') depth++;
    if (s[j] === ')' && --depth === 0) return j;
  }
  throw new Error(`unbalanced: ${s}`);
}
const DIFF = /^diff\(w\[(\d)\],w\[(\d)\],trY,trU,trV,trA\)\?/;
function assignment(s) {                                       // "dp[dpIdx+dpL]=EXPR" -> [output, EXPR]
  const m = /^dp\[dpIdx(\+dpL)?(\+1)?\]=(.*)$/s.exec(s.trim());
  if (!m) throw new Error(`cannot read assignment ${s}`);
  return [(m[1] ? 2 : 0) + (m[2] ? 1 : 0), m[3]];
}
const testId = (a, b) => {
  const t = TESTS.indexOf(`${a},${b}`);
  if (t < 0) throw new Error(`unknown test diff(${a},${b})`);
  return t;
};

const table = new Uint8Array(8 * 256 * 4);
const seen = new Set();
for (const chunk of inc.split('break;')) {
  const found = [...chunk.matchAll(/case (\d+):/g)];
  if (!found.length) continue;
  const labels = found.map((m) => +m[1]);
  const last = found[found.length - 1];
  const body = chunk.slice(last.index + last[0].length).replace(/;\s*$/, '');
  const outs = [];                                           // per output: { a, b, test }
  for (const stmt of splitTop(body)) {
    const c = DIFF.exec(stmt);
    if (c) {                                                 // diff(..)?(asg, asg):(asg, asg)
      const rest = stmt.slice(c[0].length);
      if (rest[0] !== '(') throw new Error(`case ${labels[0]}: unexpected ${stmt}`);
      const e1 = closing(rest, 0);
      const thenPart = rest.slice(1, e1);
      const elseRest = rest.slice(e1 + 1);
      if (elseRest[0] !== ':' || elseRest[1] !== '(') throw new Error(`case ${labels[0]}: unexpected ${stmt}`);
      const elsePart = elseRest.slice(2, closing(elseRest, 1));
      const t = testId(c[1], c[2]);
      const thens = splitTop(thenPart).map(assignment), elses = splitTop(elsePart).map(assignment);
      if (thens.length !== elses.length) throw new Error(`case ${labels[0]}: branches differ`);
      for (const [o, e] of thens) {
        const other = elses.find((x) => x[0] === o);
        if (!other) throw new Error(`case ${labels[0]}: output ${o} only in one branch`);
        outs[o] = { a: expr(e), b: expr(other[1]), test: t };
      }
    } else {
      const [o, rhs] = assignment(stmt);
      const q = DIFF.exec(rhs);
      if (q) {
        const rest = rhs.slice(q[0].length), cut = rest.lastIndexOf(':');
        outs[o] = { a: expr(rest.slice(0, cut)), b: expr(rest.slice(cut + 1)), test: testId(q[1], q[2]) };
      } else {
        const e = expr(rhs);
        outs[o] = { a: e, b: e, test: o };
      }
    }
  }
  if (outs.length !== 4 || outs.some((x) => !x)) throw new Error(`case ${labels[0]}: ${outs.filter(Boolean).length} outputs`);
  for (const pat of labels) {
    if (seen.has(pat)) throw new Error(`case ${pat} twice`);
    seen.add(pat);
    for (let o = 0; o < 4; o++) {
      table.set([...pack(outs[o].a), ...pack(outs[o].b)], (o * 256 + pat) * 4);
      table[((4 + o) * 256 + pat) * 4] = outs[o].test;
    }
  }
}
if (seen.size !== 256) throw new Error(`${seen.size} of 256 cases found`);

const b64 = Buffer.from(table).toString('base64');
const lines = b64.match(/.{1,120}/g).map((l) => `  '${l}'`).join(' +\n');
const out = `// Generated by wasm/tools/gen-hq2x-table.mjs from wasm/platform/scalers/hq2x_cases.inc (hqx: Copyright 2003 Maxim Stepin, 2010 Cameron
// Zemek, 2011 Tamme Schichler, 2012 A. Eduardo Garcia, 2013 Kevin Kwok; GNU Lesser General Public License, version 3 or later, see
// wasm/platform/scalers/NOTICE.md).  The 256 cases of hq2x as 8 rows x 256 columns x 4 bytes; the layout is described in the generator.

const B64 =
${lines};

export const HQ2X_TABLE = Uint8Array.from(atob(B64), (c) => c.charCodeAt(0));
`;
fs.writeFileSync(path.join(root, 'wasm/web/hq2x-table.js'), out);
console.log(`wrote wasm/web/hq2x-table.js (${table.length} bytes, 256 cases)`);
