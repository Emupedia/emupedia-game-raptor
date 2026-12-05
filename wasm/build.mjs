#!/usr/bin/env node
// Raptor WASM port (Phase 0 spike) - build script.
//
// Mirrors SOURCE/MAKEFILE and GFX/MAKEFILE (include paths, forced version
// headers, -D version macros) but targets wasm32 via Emscripten instead of
// Watcom C + TASM.  Requires an activated-or-installed emsdk (EMSDK env var,
// default C:\emsdk).
//
//   node wasm/build.mjs [--version=RAP12R] [--release] [--ubsan] [--force] [-j8]
//                       [--target=node|web] [--yield=asyncify|jspi] [--layout=12|orig]
//
// Output: wasm/build/<tag>/raptor.js + raptor.wasm, where <tag> is
//   <version>[-rel][-ubsan][-web[-jspi]]
// --target=node (default) is the headless test harness (wasm/run.mjs);
// --target=web is the browser build (wasm/web/, wasm/serve.mjs).  The browser
// build needs a way to suspend the C stack at the game's busy-wait loops:
// Asyncify works everywhere, JSPI (Chrome 137+) is smaller and faster.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { patches } from './patches.mjs';
import { emcc, env } from './emsdk.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const a = args.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};
const version = opt('version', 'RAP12R').toUpperCase();
const force = args.includes('--force');
const extraFlags = (process.env.RAPTOR_CFLAGS || '').split(' ').filter(Boolean);   // e.g. RAPTOR_CFLAGS=-g
const release = args.includes('--release');   // -O2, no debug info, no assertions
const ubsan = args.includes('--ubsan');       // -fsanitize=undefined (finds latent UB in the 1994 code)
const target = opt('target', 'node');
const yieldMode = opt('yield', 'asyncify');
if (!['node', 'web'].includes(target) || !['asyncify', 'jspi'].includes(yieldMode)) {
  console.error('--target must be node|web and --yield must be asyncify|jspi');
  process.exit(2);
}
const web = target === 'web';
const tag = version + (release ? '-rel' : '') + (ubsan ? '-ubsan' : '') + (web ? '-web' + (yieldMode === 'jspi' ? '-jspi' : '') : '');
const jobs = Number((args.find((x) => /^-j\d+$/.test(x)) || `-j${Math.min(8, os.cpus().length)}`).slice(2));

// Same mapping the original makefiles use (GFXVER / INCDEFINES).
const VERSIONS = {
  RAP10S: { lib: 'GFXRAP10', defs: 'DEFRAP10' },
  RAP10R: { lib: 'GFXRAP10', defs: 'DEFRAP10' },
  RAP11S: { lib: 'GFXRAP11', defs: 'DEFRAP10' },
  RAP11R: { lib: 'GFXRAP11', defs: 'DEFRAP10' },
  RAP12S: { lib: 'GFXRAP12', defs: 'DEFRAP12' },
  RAP12R: { lib: 'GFXRAP12', defs: 'DEFRAP12' },
};
const ver = { ...VERSIONS[version] };
if (!VERSIONS[version]) {
  console.error(`unknown version ${version}; expected one of ${Object.keys(VERSIONS).join(', ')}`);
  process.exit(2);
}
// The numbers of the items of the game's archives (SOURCE/DEFRAPnn/FILE0000.INC and FILE0001.INC) are compile-time constants, and version 1.2's archives carry four items that
// 1.0 and 1.1 do not (LASTSCR3_TXT, RAPLOG2_PIC, TAIWARN_PIC, TAIPAL_DAT), so the later items have other numbers.  By default every version is built with the numbers of 1.2, the data
// that exists everywhere (Steam, GOG, Apogee's shareware package): 1.0's and 1.1's code then runs on it, and the page (web/glb.js) puts the four items into older archives so that
// they fit as well.  --layout=orig builds with the numbers of the original makefile instead (1.0 and 1.1 against their own archives, as the DOS programs were).
const layout = opt('layout', '12');
if (!['12', 'orig'].includes(layout)) {
  console.error('--layout must be 12 or orig');
  process.exit(2);
}
if (layout === '12') ver.defs = 'DEFRAP12';

// ---- toolchain (wasm/emsdk.mjs) ---------------------------------------------
// ---- inputs ----------------------------------------------------------------
// Object lists copied from GFX/OBJDEF.MIF and SOURCE/OBJDEF.MIF, minus what is
// replaced by wasm/platform: dpmiapi, tsmapi (shimmed) and the four .ASM files
// (ported to C in asm_port.c).
const gfxSrc = ['VMEMAPI.C', 'PREFAPI.C', 'PTRAPI.C', 'GFXAPI.C', 'exitapi.c', 'GLBAPI.C', 'IMSAPI.C', 'KBDAPI.C', 'swdapi.c']
  .map((f) => `wasm/build/${tag}/src/GFX/${f}`);
const gameSrc = ['RAP', 'TILE', 'SHOTS', 'ESHOT', 'SHADOWS', 'ENEMY', 'FLAME', 'OBJECTS', 'BONUS', 'FX', 'INPUT',
  'ANIMS', 'MOVIE', 'STORE', 'INTRO', 'LOADSAVE', 'HELP', 'WINDOWS'].map((f) => `wasm/build/${tag}/src/SOURCE/${f}.C`);

const S = `wasm/build/${tag}/src`;
const common = [...(release ? ['-O2'] : ['-O1', '-g']), ...(ubsan ? ['-fsanitize=undefined', '-fno-sanitize=alignment'] : []), ...extraFlags, '-fno-strict-aliasing', '-Wno-everything', '-DRAPTOR_WASM', ...(web ? ['-DRAPTOR_WEB'] : []),
  // indirect calls through a mismatched function type trap in wasm: always report these
  '-Wincompatible-function-pointer-types', '-Wno-error=incompatible-function-pointer-types'];
// Game code is 1994-era C: implicit declarations, // comments, unsigned char
// (Watcom's default; the makefile has no -j).  Two flags neutralise classes of
// latent undefined behaviour the code relies on:
//   -fno-delete-null-pointer-checks  the code dereferences possibly-NULL
//       pointers (harmless on DOS, where address 0 is readable) before or
//       without testing them; without this flag clang -O2 infers "non-NULL"
//       and deletes later checks (this broke SWD_PutField, see patches.mjs)
//   -fwrapv  signed overflow wraps like on x86
const legacy = ['-std=gnu89', '-funsigned-char', '-fno-delete-null-pointer-checks', '-fwrapv',
  '-include', 'wasm/compat/watcom_compat.h'];

const groups = {
  gfx: [...common, ...legacy, '-include', 'libver.h', `-DLIBVER_LIBDEF=${ver.lib}`,
    '-Iwasm/compat', `-I${S}/GFX/APODMX_F`, `-I${S}/GFX`],
  game: [...common, ...legacy, '-include', 'gamever.h', `-DAPPVER_EXEDEF=${version}`,
    '-Iwasm/compat', `-I${S}/SOURCE/${ver.defs}`, `-I${S}/SOURCE`, `-I${S}/GFX/APODMX_F`, `-I${S}/GFX`],
  platform: [...common, '-Iwasm/compat'],
};

const units = [
  ...gfxSrc.map((s) => ({ src: s, group: 'gfx' })),
  { src: 'wasm/platform/asm_port.c', group: 'gfx' },
  ...gameSrc.map((s) => ({ src: s, group: 'game' })),
  // headless: a silent stub that counts calls; browser: the real DMX API on the audio engine
  { src: web ? 'wasm/platform/dmx_audio.c' : 'wasm/platform/dmx_stub.c', group: 'game' },
  // Delta Sector: what the game needs besides the data the page makes (the places that use it are patched in wasm/patches.mjs)
  { src: 'wasm/platform/delta.c', group: 'game' },
  { src: 'wasm/platform/platform.c', group: 'platform' },
  { src: 'wasm/platform/interp.c', group: 'platform' },
  ...(web ? [
    { src: 'wasm/platform/web_host.c', group: 'platform' },
    { src: 'wasm/shell/native/scalers/scalers.c', group: 'platform' },       // the shell's (a git submodule): the page's CPU scalers
    { src: 'wasm/shell/native/scalers/depixel.c', group: 'platform' },
    { src: 'wasm/platform/audio/nuked-opl2-lite/opl2.c', group: 'platform' },
    { src: 'wasm/platform/audio/nuked-opl3/opl3.c', group: 'platform' },
    { src: 'wasm/platform/audio/own-opl2/own_opl2.c', group: 'platform' },
    { src: 'wasm/platform/audio/tinysoundfont/tsf_synth.c', group: 'platform' },
    { src: 'wasm/platform/audio/audio_engine.c', group: 'platform' },
    { src: 'wasm/platform/audio/audio_exports.c', group: 'platform' },
  ] : []),
];

if (web && !fs.existsSync(path.join(root, 'wasm/shell/native/scalers/scalers.c'))) {
  console.error('wasm/shell is empty: get the submodule with  git submodule update --init');
  process.exit(2);
}

const outDir = path.join(root, 'wasm/build', tag);
const objDir = path.join(outDir, 'obj');
const srcDir = path.join(outDir, 'src');       // mirror of SOURCE/ and GFX/ without DOS ^Z (0x1A) EOF markers
fs.mkdirSync(objDir, { recursive: true });

// The DOS-era sources end with a Ctrl-Z byte that clang rejects, and a few
// declarations need build-time fixes (wasm/patches.mjs).  Mirror the trees into
// the build dir with both applied; the repository files stay untouched.
// Files are normalised to LF.  A file is only rewritten when its content
// changes so that object-file timestamps stay meaningful.
// Debug aid: RAPTOR_NO_PATCH=<text> skips every patch whose 'why' contains <text>
// (bisecting which patches are actually needed).
const activePatches = patches.filter((p) => !process.env.RAPTOR_NO_PATCH || !p.why.includes(process.env.RAPTOR_NO_PATCH));
const patchesByFile = new Map();
for (const p of activePatches) {
  if (!patchesByFile.has(p.file)) patchesByFile.set(p.file, []);
  patchesByFile.get(p.file).push(p);
}
const applied = new Set();
function mirror(sub) {
  const from = path.join(root, sub), to = path.join(srcDir, sub);
  const walk = (d, t, rel) => {
    fs.mkdirSync(t, { recursive: true });
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const sp = path.join(d, e.name), tp = path.join(t, e.name), rp = rel + '/' + e.name;
      if (e.isDirectory()) { walk(sp, tp, rp); continue; }
      if (!/\.(c|h|inc|mif)$/i.test(e.name)) continue;
      let text = fs.readFileSync(sp, 'latin1').replace(/\r\n/g, '\n').replace(/[\x1a\s]+$/, '') + '\n';
      for (const p of patchesByFile.get(rp) || []) {
        const want = p.expect ?? 1;
        const n = typeof p.find === 'string' ? text.split(p.find).length - 1 : (text.match(p.find) || []).length;
        if (n !== want) throw new Error('patch for ' + rp + ' matched ' + n + ' times, expected ' + want + ' (' + p.why + ')');
        text = typeof p.find === 'string' ? text.split(p.find).join(p.replace) : text.replace(p.find, p.replace);
        applied.add(p);
      }
      const buf = Buffer.from(text, 'latin1');
      if (fs.existsSync(tp) && Buffer.compare(fs.readFileSync(tp), buf) === 0) continue;
      fs.writeFileSync(tp, buf);
    }
  };
  walk(from, to, sub);
}
mirror('SOURCE');
mirror('GFX');
for (const p of activePatches) if (!applied.has(p)) throw new Error('patch target not found: ' + p.file);

// Newest header/include mtime: any header change rebuilds everything.
function newestHeader() {
  let newest = 0;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'build' && e.name !== 'run') walk(p); }
      else if (/\.(h|inc|mif)$/i.test(e.name)) newest = Math.max(newest, fs.statSync(p).mtimeMs);
    }
  };
  for (const d of ['SOURCE', 'GFX', 'wasm/compat']) walk(path.join(root, d));
  return newest;
}
const hdrTime = newestHeader();

// Object files are only reusable if they were built with the same flags.
const sigFile = path.join(outDir, 'flags.json');
const sig = JSON.stringify(groups);
const flagsChanged = !fs.existsSync(sigFile) || fs.readFileSync(sigFile, 'utf8') !== sig;
fs.writeFileSync(sigFile, sig);

function run(cmd, cmdArgs) {
  return new Promise((resolve) => {
    const p = spawn(cmd, cmdArgs, { cwd: root, env });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('error', (e) => resolve({ code: -1, out: String(e) }));
    p.on('close', (code) => resolve({ code, out }));
  });
}

const objOf = (u) => path.join(objDir, `${path.basename(u.src).replace(/\.c$/i, '')}.o`);
let failed = 0, compiled = 0, skipped = 0;
const diag = [];

async function compileOne(u) {
  const obj = objOf(u);
  const srcTime = fs.statSync(path.join(root, u.src)).mtimeMs;
  if (!force && !flagsChanged && fs.existsSync(obj) && fs.statSync(obj).mtimeMs > Math.max(srcTime, hdrTime)) {
    skipped++;
    return;
  }
  const r = await run(emcc, ['-c', ...groups[u.group], '-x', 'c', u.src, '-o', obj]);
  if (r.code !== 0) {
    failed++;
    console.error(`\nFAILED ${u.src}\n${r.out.split('\n').slice(0, 40).join('\n')}`);
  } else {
    compiled++;
    console.log(`cc  ${u.src}`);
    if (r.out.trim()) diag.push(`== ${u.src}
${r.out.trim()}`);
  }
}

// bounded-parallel compile
const queue = [...units];
await Promise.all(Array.from({ length: jobs }, async () => {
  while (queue.length) await compileOne(queue.shift());
}));

if (diag.length) fs.writeFileSync(path.join(outDir, 'diag.log'), diag.join('\n\n'));
console.log(`\ncompile: ${compiled} built, ${skipped} up to date, ${failed} failed`);
if (failed) process.exit(1);

// ---- link ------------------------------------------------------------------
const linkFlags = [
  ...(release ? ['-O2'] : ['-O1', '-g']), ...(ubsan ? ['-fsanitize=undefined', '-fno-sanitize=alignment'] : []), ...extraFlags,
  ...(web ? [
    '-sENVIRONMENT=web',
    '-sMODULARIZE=1', '-sEXPORT_NAME=createRaptor',
    '-sINVOKE_RUN=0',                 // the page copies the game data into the FS, then calls main
    '-sFORCE_FILESYSTEM=1',
    '-sINITIAL_MEMORY=67108864',
    '-sEXPORTED_RUNTIME_METHODS=HEAPU8,FS,callMain,stackSave,stackRestore',
    ...(yieldMode === 'jspi' ? ['-sJSPI'] : ['-sASYNCIFY=1', '-sASYNCIFY_STACK_SIZE=65536']),
  ] : [
    '-sENVIRONMENT=node',
    '-sNODERAWFS=1',            // headless harness: real host files for GLB/INI I/O
    '-sINITIAL_MEMORY=134217728',
    '-sEXPORTED_RUNTIME_METHODS=HEAPU8',
  ]),
  '-sEXIT_RUNTIME=1',
  '-sALLOW_MEMORY_GROWTH=1',
  '-sSTACK_SIZE=1048576',
  `-sASSERTIONS=${release ? 0 : 1}`,
];
const outJs = path.join(outDir, 'raptor.js');
const r = await run(emcc, [...units.map(objOf), '-o', outJs, ...linkFlags]);
if (r.code !== 0) {
  console.error(`\nLINK FAILED\n${r.out.split('\n').slice(0, 80).join('\n')}`);
  process.exit(1);
}
if (r.out.trim()) console.log(r.out.trim());
const wasmSize = fs.statSync(path.join(outDir, 'raptor.wasm')).size;
console.log(`linked ${path.relative(root, outJs)}  (wasm ${(wasmSize / 1024).toFixed(0)} KiB)`);
