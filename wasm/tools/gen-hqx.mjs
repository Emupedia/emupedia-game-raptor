#!/usr/bin/env node
// Writes the cases of hq3x and hq4x: wasm/platform/scalers/hq3x_cases.inc and hq4x_cases.inc (the 256-way switches the C versions run) and
// wasm/web/hqx-table.js (the same cases as tables of bytes that the GPU versions of the scalers look up), taken from js-hqx, the JavaScript
// port of Maxim Stepin's hqx by Dominic Szablewski (a checkout of github.com/phoboslab/js-hqx; its hqx.js), a direct translation of the C code
// of hqx (LGPL 2.1 or later).  hq2x is not made here: its cases came from another JavaScript port (gen-hq2x.mjs, gen-hq2x-table.mjs).
//
//   node wasm/tools/gen-hqx.mjs [path to js-hqx's hqx.js]
//
// In hqx.js every case is a block of statements, one for each pixel of the n x n result of the source pixel (n = 3 or 4), of three forms:
//   InterpK(dp + offset, w[a], w[b] [, w[c]]);   a weighted mix of one to three of the nine pixels w[1] .. w[9] (w[5] is the pixel itself)
//   dest[dp + offset] = w[a];                    the pixel as it is
//   if (Diff(w[a], w[b])) { statements } else { statements }      the same, one or the other, by whether two neighbours differ
// The result here is the same cases with the pixels counted from 0 (the C code and the shaders do) and the mixes under the names of the
// mixing functions of scalers.c (Interp1 is Mix3To1 and so on, see MIXES).  An output pixel is described by two expressions and a test:
// the one to use when the test is true, the one when it is not (the same when there is no test), and which pair of pixels the test compares.
//
// Layout of the table of an n: 2 n^2 rows of 256 columns (the case) of 4 bytes.  Rows 0 .. n^2-1 are the output pixels in raster order
// (row y * n + x), bytes A0 A1 B0 B1, where A is the expression for a true test and B for a false one; an expression is two bytes:
// byte 0 = kind | a << 4, byte 1 = b | c << 4 (kinds: 0 w[a], then the numbers of MIXES; a mix of two pixels has c = b).  Rows n^2 .. 2 n^2-1
// are the same pixels again: byte 0 = which test (an index into the list of pairs, HQX_TESTS in the result).
// The results are committed; run this only to regenerate them.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = process.argv[2] || 'E:/RepositoriesWork/Emulation/js-hqx.git/hqx.js';
const js = fs.readFileSync(src, 'utf8');

// InterpK of hqx.js -> [kind (the number in the tables), the name of the mixing function in scalers.c, the number of colours it mixes]
const MIXES = {
  1: [1, 'Mix3To1', 2],        // (3 c1 + c2) / 4
  2: [2, 'Mix2To1To1', 3],     // (2 c1 + c2 + c3) / 4
  3: [3, 'Mix7To1', 2],        // (7 c1 + c2) / 8
  4: [4, 'Mix2To7To7', 3],     // (2 c1 + 7 c2 + 7 c3) / 16
  5: [5, 'Mix1To1', 2],        // (c1 + c2) / 2
  6: [6, 'Mix4To2To1', 3],     // (5 c1 + 2 c2 + c3) / 8: the port of scalers.c calls it Mix4To2To1
  7: [7, 'Mix6To1To1', 3],     // (6 c1 + c2 + c3) / 8
  8: [8, 'Mix5To3', 2],        // (5 c1 + 3 c2) / 8
  9: [9, 'Mix2To3To3', 3],     // (2 c1 + 3 c2 + 3 c3) / 8
  10: [10, 'Mix14To1To1', 3],  // (14 c1 + c2 + c3) / 16
};

// ---- reading the cases of one function ---------------------------------------------------------------------------------------------------
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

function matching(s, open) {                                 // the index of the brace that closes the one at s[open]
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '{') depth++;
    else if (s[i] === '}' && --depth === 0) return i;
  }
  throw new Error('unbalanced braces');
}

// the offset of an output pixel: "dp", "dp+1", "dp+dpL+2", "dp+(dpL << 1)+1", "dp+(dpL * 3)" -> [x, y]
function offset(text) {
  const parts = text.replace(/\s+/g, '').split(/\+(?![^(]*\))/);
  if (parts[0] !== 'dp') throw new Error(`offset ${text}`);
  let x = 0, y = 0;
  for (const p of parts.slice(1)) {
    let m;
    if (/^\d+$/.test(p)) x += +p;
    else if (p === 'dpL') y += 1;
    else if ((m = /^\(dpL<<(\d)\)$/.exec(p))) y += 1 << +m[1];
    else if ((m = /^\(dpL\*(\d)\)$/.exec(p))) y += +m[1];
    else throw new Error(`offset term ${p} of ${text}`);
  }
  return [x, y];
}

function expression(stmt) {                                  // "Interp2(dp+1, w[5], w[4], w[2])" or "dest[dp+1] = w[5]" -> [x, y, { kind, a, b, c }]
  let m = /^dest\[(.+)\]\s*=\s*w\[(\d)\]$/.exec(stmt);
  if (m) {
    const [x, y] = offset(m[1]);
    return [x, y, { kind: 0, a: +m[2] - 1, b: 0, c: 0 }];
  }
  m = /^Interp(\d+)\((.+)\)$/.exec(stmt);
  if (!m || !MIXES[m[1]]) throw new Error(`statement ${stmt}`);
  const args = m[2].split(/,(?![^\[]*\])/).map((s) => s.trim());          // offset, then the w[..] (the offset has no comma)
  const [x, y] = offset(args[0]);
  const ws = args.slice(1).map((a) => {
    const w = /^w\[(\d)\]$/.exec(a);
    if (!w) throw new Error(`argument ${a} of ${stmt}`);
    return +w[1] - 1;
  });
  const [kind, , count] = MIXES[m[1]];
  if (ws.length !== count) throw new Error(`${stmt}: ${ws.length} colours, ${count} expected`);
  return [x, y, { kind, a: ws[0], b: ws[1], c: count === 3 ? ws[2] : ws[1] }];
}

// the statements of a block -> { outputs: Map "x,y" -> { a, b, test: [i, j] | null } }
function parseBlock(body, n, label) {
  const outs = new Map();
  let rest = body.trim();
  const set = (key, entry) => { if (outs.has(key)) throw new Error(`${label}: output ${key} twice`); outs.set(key, entry); };
  while (rest) {
    let m = /^if\s*\(Diff\(w\[(\d)\],\s*w\[(\d)\]\)\)\s*\{/.exec(rest);
    if (m) {
      const t1 = rest.indexOf('{', m.index);
      const c1 = matching(rest, t1);
      const after = rest.slice(c1 + 1).trimStart();
      if (!/^else\s*\{/.test(after)) throw new Error(`${label}: if without else`);
      const e1 = rest.length - after.length + after.indexOf('{');
      const c2 = matching(rest, e1);
      const thens = parseBlock(rest.slice(t1 + 1, c1), n, label).outs;
      const elses = parseBlock(rest.slice(e1 + 1, c2), n, label).outs;
      if (thens.size !== elses.size) throw new Error(`${label}: the two branches make different pixels`);
      const test = [+m[1] - 1, +m[2] - 1];
      for (const [key, t] of thens) {
        const e = elses.get(key);
        if (!e || t.test || e.test) throw new Error(`${label}: output ${key} in one branch only or nested`);
        set(key, { a: t.a, b: e.a, test });
      }
      rest = rest.slice(c2 + 1).trimStart();
      continue;
    }
    const semi = rest.indexOf(';');
    if (semi < 0) throw new Error(`${label}: no ; in ${rest.slice(0, 40)}`);
    const stmt = rest.slice(0, semi).trim();
    rest = rest.slice(semi + 1).trimStart();
    if (stmt === 'break') continue;
    const [x, y, e] = expression(stmt);
    set(`${x},${y}`, { a: e, b: e, test: null });
  }
  return { outs };
}

function cases(fnName, n) {
  const start = js.indexOf(`var ${fnName} = function`);
  if (start < 0) throw new Error(`${fnName} not found`);
  const sw = js.indexOf('switch (pattern)', start);
  const open = js.indexOf('{', sw);
  const close = matching(js, open);
  let body = stripComments(js.slice(open + 1, close));
  const found = [];                                          // [{ labels, outs }]
  while (body.trim()) {
    const m = /^\s*((?:case\s+\d+\s*:\s*)+)\{/.exec(body);
    if (!m) throw new Error(`${fnName}: unexpected ${body.trim().slice(0, 60)}`);
    const labels = [...m[1].matchAll(/case\s+(\d+)/g)].map((x) => +x[1]);
    const o = body.indexOf('{', m.index);
    const c = matching(body, o);
    const { outs } = parseBlock(body.slice(o + 1, c), n, `${fnName} case ${labels[0]}`);
    if (outs.size !== n * n) throw new Error(`${fnName} case ${labels[0]}: ${outs.size} outputs`);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!outs.has(`${x},${y}`)) throw new Error(`${fnName} case ${labels[0]}: no pixel ${x},${y}`);
    found.push({ labels, outs });
    body = body.slice(c + 1);
  }
  const seen = new Set();
  for (const f of found) for (const l of f.labels) { if (seen.has(l)) throw new Error(`${fnName}: case ${l} twice`); seen.add(l); }
  if (seen.size !== 256) throw new Error(`${fnName}: ${seen.size} of 256 cases`);
  return found;
}

// ---- writing --------------------------------------------------------------------------------------------------------------------------------
const HEADER = (n) => `/* Generated by wasm/tools/gen-hqx.mjs from the hq${n}x function of js-hqx (github.com/phoboslab/js-hqx), a JavaScript port of the C code
 * of hqx.  hqx: Copyright (C) 2003 Maxim Stepin, 2010 Cameron Zemek, 2010 Dominic Szablewski.  GNU Lesser General Public License,
 * version 2.1 or later (see NOTICE.md).  Included into the switch of run_hq${n}x in scalers.c; the pixels of w are counted from 0. */`;

const wname = (i) => `w[${i}]`;
function cExpr(e) {
  if (e.kind === 0) return wname(e.a);
  const [, name, count] = Object.values(MIXES).find((m) => m[0] === e.kind);
  return `${name}(${[e.a, e.b, e.c].slice(0, count).map(wname).join(', ')})`;
}

const tests = {};
const tables = {};
for (const n of [3, 4]) {
  const found = cases(`hq${n}x`, n);
  const list = [];                                           // the pairs the tests compare (smaller first)
  const testId = (pair) => {
    const key = [...pair].sort((a, b) => a - b).join(',');
    let i = list.indexOf(key);
    if (i < 0) { list.push(key); i = list.length - 1; }
    return i;
  };
  const table = new Uint8Array(2 * n * n * 256 * 4);
  const lines = [HEADER(n)];
  for (const { labels, outs } of found) {
    const dp = (x, y) => `dp[dpIdx + ${y} * dpL + ${x}]`;
    const stmts = [];
    const byTest = new Map();
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const o = outs.get(`${x},${y}`);
        if (!o.test) { stmts.push(`${dp(x, y)} = ${cExpr(o.a)};`); continue; }
        const key = o.test.join(',');
        if (!byTest.has(key)) byTest.set(key, { test: o.test, thens: [], elses: [] });
        byTest.get(key).thens.push(`${dp(x, y)} = ${cExpr(o.a)};`);
        byTest.get(key).elses.push(`${dp(x, y)} = ${cExpr(o.b)};`);
      }
    }
    for (const g of byTest.values()) {
      stmts.push(`if (diff(w[${g.test[0]}], w[${g.test[1]}], trY, trU, trV, trA)) {`, ...g.thens.map((s) => '    ' + s), '} else {', ...g.elses.map((s) => '    ' + s), '}');
    }
    lines.push(`            ${labels.map((l) => `case ${l}:`).join(' ')}`, '            {', ...stmts.map((s) => '                ' + s), '                break;', '            }');
    for (const pat of labels) {
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          const o = outs.get(`${x},${y}`), row = y * n + x;
          const pack = (e) => [e.kind | (e.a << 4), e.b | (e.c << 4)];
          table.set([...pack(o.a), ...pack(o.b)], (row * 256 + pat) * 4);
          table[((n * n + row) * 256 + pat) * 4] = o.test ? testId(o.test) : 0;
        }
      }
    }
  }
  lines.push('');
  const dest = path.join(root, `wasm/platform/scalers/hq${n}x_cases.inc`);
  fs.writeFileSync(dest, lines.join('\n'));
  console.log(`wrote ${path.relative(root, dest)} (${found.length} case groups, ${list.length} tests: ${list.join(' | ')})`);
  tests[n] = list.map((k) => k.split(',').map(Number));
  tables[n] = table;
}

const b64 = (t) => Buffer.from(t).toString('base64').match(/.{1,120}/g).map((l) => `  '${l}'`).join(' +\n');
const out = `// Generated by wasm/tools/gen-hqx.mjs from the cases of js-hqx (hqx: Copyright (C) 2003 Maxim Stepin, 2010 Cameron Zemek, 2010 Dominic
// Szablewski; GNU Lesser General Public License, version 2.1 or later, see wasm/platform/scalers/NOTICE.md).  The 256 cases of hq3x and
// hq4x as 18 and 32 rows of 256 columns x 4 bytes; the layout is described in the generator.  HQX_TESTS[n] lists the pairs of pixels
// (counted from 0) that the tests of the cases compare.
const B3 =
${b64(tables[3])};
const B4 =
${b64(tables[4])};
export const HQ3X_TABLE = Uint8Array.from(atob(B3), (c) => c.charCodeAt(0));
export const HQ4X_TABLE = Uint8Array.from(atob(B4), (c) => c.charCodeAt(0));
export const HQX_TESTS = { 3: ${JSON.stringify(tests[3])}, 4: ${JSON.stringify(tests[4])} };
`;
fs.writeFileSync(path.join(root, 'wasm/web/hqx-table.js'), out);
console.log(`wrote wasm/web/hqx-table.js (${tables[3].length} + ${tables[4].length} bytes)`);
