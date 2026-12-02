#!/usr/bin/env node
// Checks the item numbers the page relies on to run versions 1.0, 1.1 and 1.2 on the same game files (web/glb.js, adaptLayout; wasm/build.mjs, --layout), and makes a copy of the game files
// in the layout of 1.0 and 1.1 to try the page with, since there are no such files on most machines (every copy sold or given away since 1994's last update is 1.2).
//
//   node wasm/tools/layout-check.mjs [--game=<folder with the FILE0000.GLB of 1.2>] [--write=<folder for the copy in the layout of 1.0 and 1.1>]
//
// What it checks:
//   1. the item names of SOURCE/DEFRAP12/FILE0000.INC and FILE0001.INC (the numbers the game is built with) are the item names of the real 1.2 archives, number for number;
//   2. the names of SOURCE/DEFRAP10 (the numbers the original makefile gives 1.0 and 1.1) are those of DEFRAP12 without the four extra items, in the same order (so an older archive
//      is a 1.2 one without them, and nothing else moved);
//   3. an archive made that way (the real one without the four items, `older` below) is recognised by adaptLayout, gets the four empty items back where they belong, and then has the
//      names of 1.2 again and, for every other item, the very same bytes; the real archive is recognised as 'full' and left alone.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const opt = (name, dflt) => {
  const a = process.argv.slice(2).find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};
const gameDir = path.resolve(opt('game', path.join(root, 'wasm', 'gamedata')));
const writeDir = opt('write', '');
const { parseGlb, buildGlb, adaptLayout } = await import(pathToFileURL(path.join(root, 'wasm', 'web', 'glb.js')).href);

let failures = 0;
const check = (ok, text) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`); if (!ok) failures++; };

// the names of the items of an INC file, by item number
function incNames(rel) {
  const names = [];
  for (const line of fs.readFileSync(path.join(root, rel), 'latin1').split(/\r?\n/)) {
    const m = /^#define\s+(\w+)\s+0x[0-9a-fA-F]+\s+\/\/ITEM:(\d+)/.exec(line);
    if (m) names[Number(m[2])] = m[1];
  }
  return names;
}

const EXTRA = { 'FILE0000': ['LASTSCR3_TXT'], 'FILE0001': ['RAPLOG2_PIC', 'TAIWARN_PIC', 'TAIPAL_DAT'] };
const same = (a, b) => a.length === b.length && a.every((n, i) => n === b[i]);
// the INC files name only some of the items (the others, such as the sprites and sounds, are reached through the labels), so they are compared at the numbers they name
const named = (inc) => inc.reduce((n, x) => n + (x ? 1 : 0), 0);
// (one item of the real archives, SMSHIELD_PIC, has "//" after its name in the archive: a leftover of whoever made it, which the game never looks at)
const agree = (inc, names) => inc.every((n, i) => !n || (names[i] || '').replace(/\/+$/, '') === n);

const real = new Map();
for (const f of ['FILE0000', 'FILE0001']) {
  const p = path.join(gameDir, `${f}.GLB`);
  if (!fs.existsSync(p)) { console.error(`no ${p}: give the folder of the game files with --game=`); process.exit(2); }
  real.set(`${f}.GLB`, new Uint8Array(fs.readFileSync(p)));
}

const older = new Map();
for (const f of ['FILE0000', 'FILE0001']) {
  const inc12 = incNames(`SOURCE/DEFRAP12/${f}.INC`), inc10 = incNames(`SOURCE/DEFRAP10/${f}.INC`);
  const glb = parseGlb(real.get(`${f}.GLB`));
  const dataNames = glb.items.map((it) => it.name);
  check(agree(inc12, dataNames), `${f}: the ${named(inc12)} item names of DEFRAP12 are the names of the real archive, number for number (${dataNames.length} items)`);
  // the archive of 1.0 and 1.1 made from the real one
  const kept = glb.items.filter((it) => !EXTRA[f].includes(it.name));
  older.set(`${f}.GLB`, buildGlb(kept.map((it) => ({ name: it.name, data: glb.read(it), opt: it.opt }))));
  const oldNames = parseGlb(older.get(`${f}.GLB`)).items.map((it) => it.name);
  check(agree(inc10, oldNames), `${f}: the ${named(inc10)} item names of DEFRAP10 are the names of the real archive without ${EXTRA[f].join(', ')}, number for number (${oldNames.length} items)`);
  // and the numbers of the items DEFRAP12 has and DEFRAP10 has not are the places the four go to
  check(EXTRA[f].every((n) => inc12.includes(n) && !inc10.includes(n)), `${f}: ${EXTRA[f].join(', ')} are in DEFRAP12 and not in DEFRAP10`);
}

const copy = new Map(older);
check(adaptLayout(copy) === 'older', 'adaptLayout recognises the older archives');
for (const f of ['FILE0000', 'FILE0001']) {
  const a = parseGlb(real.get(`${f}.GLB`)), b = parseGlb(copy.get(`${f}.GLB`));
  const names = b.items.map((it) => it.name);
  check(same(names, a.items.map((it) => it.name)), `${f}: after adaptLayout the names are those of 1.2 again`);
  let bad = 0;
  b.items.forEach((it, i) => {
    if (EXTRA[f].includes(it.name)) { if (it.size !== 0) bad++; return; }
    const x = a.read(a.items[i]), y = b.read(it);
    if (x.length !== y.length || x.some((v, k) => v !== y[k])) bad++;
  });
  check(bad === 0, `${f}: every other item has the very same bytes, the four new ones are empty`);
}
const again = new Map(copy);
check(adaptLayout(again) === 'full', 'an adapted archive reads as full (nothing is put in twice)');
check(adaptLayout(new Map(real)) === 'full', 'the real 1.2 archives read as full and stay as they are');
check(adaptLayout(new Map()) === 'unknown', 'no archives read as unknown');

if (writeDir) {
  fs.mkdirSync(writeDir, { recursive: true });
  for (const f of fs.readdirSync(gameDir)) {
    if (/^(FILE000[2-4]\.GLB|FILE_ID\.DIZ)$/i.test(f)) fs.copyFileSync(path.join(gameDir, f), path.join(writeDir, f));
  }
  for (const [name, bytes] of older) fs.writeFileSync(path.join(writeDir, name), bytes);
  console.log(`wrote the files of 1.0 and 1.1 to ${writeDir}`);
}
console.log(failures ? `${failures} FAILED` : 'all checks passed');
process.exit(failures ? 1 : 0);
