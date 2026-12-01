#!/usr/bin/env node
// Raptor WASM port (Phase 0 spike) - headless runner.
//
//   node wasm/run.mjs [--version=RAP12R] [--game=<dir>] [--dump=1,30,90]
//                     [--every=N] [--dump-vsec=N] [--keys="ms:scancode,..."] [--mouse="ms:x:y:b,..."]
//                     [--max-presents=N] [--max-vsec=N] [--timeout=SEC]
//
// Stages a scratch working directory (wasm/run/<version>) containing COPIES of
// the retail game data - the original install is never written to - then runs
// the wasm build under Node with that directory as cwd, so the game finds
// SETUP.INI / FILE000n.GLB exactly as it does under DOS.  Frame dumps land in
// wasm/run/<version>/out/.
//
// Retail data location: --game, or $RAPTOR_GAME_DIR.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const a = args.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};

const version = opt('version', 'RAP12R').toUpperCase();
const release = args.includes('--release');
const gameDir = opt('game', process.env.RAPTOR_GAME_DIR || '');
const timeoutSec = Number(opt('timeout', '180'));

const tag = version + (release ? '-rel' : '') + (args.includes('--ubsan') ? '-ubsan' : '');
const buildDir = path.join(root, 'wasm/build', tag);
const runDir = path.join(root, 'wasm/run', tag);
const outDir = path.join(runDir, 'out');
const entry = path.join(buildDir, 'raptor.js');

if (!fs.existsSync(entry)) {
  console.error(`missing ${entry}; run: node wasm/build.mjs --version=${version}`);
  process.exit(2);
}
if (!gameDir || !fs.existsSync(gameDir)) {
  console.error('retail game directory not found; pass --game=<dir> or set RAPTOR_GAME_DIR');
  process.exit(2);
}

fs.mkdirSync(outDir, { recursive: true });
for (const f of fs.readdirSync(outDir)) if (f.endsWith('.png')) fs.rmSync(path.join(outDir, f));

// Copy only what the game reads at startup; saved games etc. are written to
// the scratch directory, not the retail install.
const wanted = /^(FILE\d{4}\.GLB|SETUP\.INI|FILE_ID\.DIZ|CHAR\d{4}\.FIL)$/i;
for (const name of fs.readdirSync(gameDir)) {
  if (!wanted.test(name)) continue;
  const src = path.join(gameDir, name), dst = path.join(runDir, name);
  const st = fs.statSync(src);
  if (!fs.existsSync(dst) || fs.statSync(dst).size !== st.size) fs.copyFileSync(src, dst);
}

const env = {
  ...process.env,
  RAPTOR_OUT: outDir.replace(/\\/g, '/'),
  RAPTOR_DUMP: opt('dump', '1'),
  RAPTOR_DUMP_EVERY: opt('every', '0'),
  RAPTOR_DUMP_VSEC: opt('dump-vsec', '0'),
  RAPTOR_MAX_PRESENTS: opt('max-presents', '600'),
  RAPTOR_MAX_VSEC: opt('max-vsec', '120'),
};
const keys = opt('keys', '');
if (keys) env.RAPTOR_KEYS = keys;
const mouse = opt('mouse', '');
if (mouse) env.RAPTOR_MOUSE = mouse;

console.log(`run ${version}  cwd=${path.relative(root, runDir)}  timeout=${timeoutSec}s`);
const child = spawn(process.execPath, [entry], { cwd: runDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
const t0 = Date.now();
child.stdout.on('data', (d) => process.stdout.write(d));
child.stderr.on('data', (d) => process.stderr.write(d));
const killer = setTimeout(() => {
  console.error(`\n[run] TIMEOUT after ${timeoutSec}s - killing (likely a spin loop that never pumps)`);
  child.kill('SIGKILL');
}, timeoutSec * 1000);
child.on('close', (code, sig) => {
  clearTimeout(killer);
  const frames = fs.readdirSync(outDir).filter((f) => f.endsWith('.png'));
  console.log(`\n[run] exit code=${code} signal=${sig} wall=${((Date.now() - t0) / 1000).toFixed(1)}s frames=${frames.length}`);
  for (const f of frames) console.log(`  ${path.join(path.relative(root, outDir), f)}`);
  process.exit(code ?? 1);
});
