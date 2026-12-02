#!/usr/bin/env node
// Checks wasm/web/delta.js against the add-on it is a port of (raptor-reclawed's Delta Sector installer, install_delta_sector.py): the nine maps and
// the ship computer window must be the same bytes, and the archive must be one the game can read.
//
//   node wasm/tools/delta-check.mjs [game-folder] [--reclawed=<checkout of raptor-reclawed>]
//
// The game folder defaults to wasm/gamedata (the registered v1.2 files), the checkout to ../raptor-reclawed.git next to this repository.  Without
// the checkout only the checks on the archive itself are made.  Needs Python 3.10+ for the comparison.  Read-only: nothing of the game is changed.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const args = process.argv.slice(2);
const opt = (name) => { const a = args.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const folder = path.resolve(args.find((a) => !a.startsWith('--')) || path.join(root, 'wasm', 'gamedata'));
const reclawed = path.resolve(opt('reclawed') || path.join(root, '..', 'raptor-reclawed.git'));

const { buildDeltaArchive, deltaSignature, archiveSignature, ENDING } = await import(pathToFileURL(path.join(root, 'wasm', 'web', 'delta.js')).href);
const { parseGlb } = await import(pathToFileURL(path.join(root, 'wasm', 'web', 'glb.js')).href);

let failed = 0;
const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failed++; };

const files = new Map();
for (const n of fs.readdirSync(folder)) if (/^FILE\d{4}\.GLB$/i.test(n)) files.set(n.toUpperCase(), new Uint8Array(fs.readFileSync(path.join(folder, n))));
const t0 = performance.now();
const archive = buildDeltaArchive(files);
console.log(`built FILE0005.GLB: ${archive.length} bytes in ${(performance.now() - t0).toFixed(0)} ms`);

const glb = parseGlb(archive);
const names = glb.items.map((i) => i.name);
const expected = [...Array.from({ length: 9 }, (_, i) => `MAP${i + 1}G4_MAP`), 'END4_TXT', 'SHIPCMP4_SWD', 'DELTASIG_TXT'];
const installerItems = expected.filter((n) => n !== 'DELTASIG_TXT');      // (the signature is not the add-on's)
ok(JSON.stringify(names) === JSON.stringify(expected), `items: ${names.join(' ')}`);
const item = (name) => glb.read(glb.items.find((i) => i.name === name));

// what the engine requires of a level (SOURCE/MAP.H and ENEMY.C): the sizes agree, and the enemy groups come in falling order of y, none below row 139
const dv = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
for (let w = 1; w <= 9; w++) {
  const m = item(`MAP${w}G4_MAP`), d = dv(m);
  const num = d.getInt32(8, true);
  let sane = d.getInt32(0, true) === m.length && d.getInt32(4, true) === 12 + 150 * 9 * 4 && m.length === 12 + 150 * 9 * 4 + num * 24;
  let lastHead = Infinity, startOfGroup = true;
  for (let i = 0; i < num; i++) {
    const o = 12 + 150 * 9 * 4 + i * 24, link = d.getInt32(o, true), x = d.getInt32(o + 8, true), y = d.getInt32(o + 12, true);
    if (x < 0 || x > 8 || y < 0 || y > 139) sane = false;
    if (startOfGroup) { if (y > lastHead) sane = false; lastHead = y; }
    startOfGroup = link === 1 || link === -1;
  }
  ok(sane, `MAP${w}G4_MAP: ${m.length} bytes, ${num} enemy records, in order`);
}
const end = item('END4_TXT');
ok(end[end.length - 1] === 0x1a && String.fromCharCode(...end) === ENDING, `END4_TXT ends like the game's own texts (${end.length} bytes)`);
const comp = dv(item('SHIPCMP4_SWD'));
ok(comp.getInt32(96, true) === 13, 'SHIPCMP4_SWD has 13 fields');

// the signature that lets the page keep the archive: the archive carries the one of the files it was made from, and other game files give another one
const signature = deltaSignature(files);
ok(archiveSignature(archive) === signature, `the archive carries the signature of its game files (${signature})`);
const changed = new Map(files);
changed.set('FILE0003.GLB', files.get('FILE0003.GLB').slice(0, -1));
ok(deltaSignature(changed) !== signature, 'a game file of another size has another signature');
const other = new Map(files);
const f4 = files.get('FILE0004.GLB').slice(); f4[100] ^= 1; other.set('FILE0004.GLB', f4);
ok(deltaSignature(other) !== signature, 'a changed table of items has another signature');
ok(archiveSignature(new Uint8Array([1, 2, 3])) === null, 'bytes that are not an archive have no signature');

// the same, by the installer of the add-on
const installer = path.join(reclawed, 'pkg', 'release', 'DeltaSector-optional');
if (!fs.existsSync(path.join(installer, 'install_delta_sector.py'))) {
  console.log(`(no raptor-reclawed checkout at ${reclawed}: pass --reclawed=<folder> to compare with the installer)`);
} else {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'delta-ref-'));
  const script = path.join(out, 'ref.py');
  fs.writeFileSync(script, [
    'import sys',
    'from pathlib import Path',
    'sys.path.insert(0, sys.argv[1])',
    'import install_delta_sector as ins',
    'from raptor_glb import GlbSet',
    'glbs = GlbSet(sys.argv[2])',
    'out = Path(sys.argv[3])',
    'for w in range(1, 10):',
    '    (out / f"MAP{w}G4_MAP").write_bytes(ins.make_wave(glbs, w))',
    'ins.patch_shipcomp(glbs.files[1])',
    '(out / "SHIPCMP4_SWD").write_bytes(glbs.by_name("SHIPCOMP_SWD").data)',
    '(out / "END4_TXT").write_bytes(ins.DELTA_END_TXT)',
  ].join('\n'));
  const r = spawnSync('python', ['-I', script, installer, folder, out], { encoding: 'utf8' });
  if (r.status !== 0) { console.log(`FAIL the installer could not be run: ${r.stderr || r.error}`); failed++; }
  else {
    for (const name of installerItems) {
      const ref = new Uint8Array(fs.readFileSync(path.join(out, name)));
      const mine = item(name);
      // the installer's ending has no ^Z at its end: the game's own texts do, and so does this one
      const mineCmp = name === 'END4_TXT' ? mine.subarray(0, mine.length - 1) : mine;
      ok(ref.length === mineCmp.length && ref.every((b, i) => b === mineCmp[i]), `${name} is the installer's, byte for byte (${ref.length} bytes)`);
    }
  }
  fs.rmSync(out, { recursive: true, force: true });
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
process.exit(failed ? 1 : 0);
