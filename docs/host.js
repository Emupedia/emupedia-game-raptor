// Raptor WASM port - browser host.
//
// The wasm module is the unmodified game plus an emulated DOS PC (wasm/platform).
// This page supplies what a PC would: a screen (the page scans the emulated VGA
// memory out onto a canvas on every animation frame), a keyboard and mouse
// (events are queued into the module), and a file system (the player's own
// game files, kept in IndexedDB).  The game's busy-wait loops are suspended by
// Asyncify/JSPI inside the module, which is what lets this page keep running.

import { SCANCODES, browserKeepsKey, browserOnlyKey } from './keymap.js';
import * as setupIni from './setup-ini.js';
import { createTouch } from './touch.js';
import * as store from './store.js';
import { Sound } from './audio.js';
import { createGLRenderer } from './gl-renderer.js';
import { SCALER_IDS, SCALER_OUT } from './scaler-shaders.js';
import { packDepixelGraph } from './depixel-graph.js';
import { passDefinition, scalesOf, SCALE_CHOICES } from './scaler-passes.js';
import { buildDeltaArchive, deltaSignature, archiveSignature } from './delta.js';
import { adaptLayout } from './glb.js';

const W = 320, H = 200;
const GAME_FILE = /^(FILE\d{4}\.GLB|SETUP\.INI|FILE_ID\.DIZ|CHAR\d{4}\.FIL)$/i;
const SAVE_FILE = /^(SETUP\.INI|CHAR\d{4}\.FIL)$/;
// What the registered v1.2 data consists of.  FILE_ID.DIZ counts as required although it looks
// like a leftover: the game compares it with a copy inside FILE0000.GLB at start-up and quits with
// "Critical file FILE_ID.DIZ missing or modified" (exit code 1) when it is not there.
const REQUIRED_FILES = ['FILE0000.GLB', 'FILE0001.GLB', 'FILE0002.GLB', 'FILE0003.GLB', 'FILE0004.GLB', 'FILE_ID.DIZ'];
const missingFiles = (files) => REQUIRED_FILES.filter((n) => !files.has(n));
// The shareware package that ships next to this page (Apogee's unmodified release, episode 1).  It is
// a different game build from the registered one (the shareware EXE, the same sources built with their
// shareware switches), so each edition has its own module.  The saves of the two are kept apart.
const SHAREWARE_DIR = 'shareware/';
const SHAREWARE_FILES = ['FILE0000.GLB', 'FILE0001.GLB'];
const SHAREWARE_SAVE_PREFIX = 'sw/';
// A General MIDI SoundFont the player gave the page, for the "General MIDI" music choice, and the name of its file, which the choice shows (kept in the same store).
const SOUNDFONT_KEY = 'app/soundfont.sf2';
const SOUNDFONT_NAME_KEY = 'app/soundfont.name';
// The Delta Sector archive made from the game files (delta.js), kept in the same store so that it is made once.  Not a game file, not a save: it is not exported.
const DELTA_KEY = 'app/delta.glb';
let deltaStored = null;            // from the store, read at start; the one kept now
let soundfontBytes = null;           // from the store, read at start; the one kept now
let soundfontName = '';              // its file's name; '' when not known (one kept before the names were)
async function keepSoundFont(bytes, name) {
  await store.put(SOUNDFONT_KEY, bytes);
  await store.put(SOUNDFONT_NAME_KEY, new TextEncoder().encode(name));
  soundfontBytes = bytes;
  soundfontName = name;
}
let edition = 'registered';           // or 'shareware'; decided before the module is loaded
// Each module comes in two builds that differ only in how the game's busy-wait
// loops are suspended: JSPI (smaller, faster; Chrome/Edge 137+) and Asyncify
// (works everywhere).  ?build=jspi|asyncify forces one.
const requested = new URLSearchParams(location.search).get('build');
const VARIANT = /^[\w.-]+$/.test(requested || '') ? requested
  : typeof WebAssembly.Suspending === 'function' ? 'jspi' : 'asyncify';
// The game version to run: 1.0, 1.1 or 1.2 (the last), each its own module because the three differ in code (SOURCE has the three, told apart
// by APPVER_RAPREV).  The Version row of the Game settings chooses it (kept as raptor.version, read before the module is loaded, so a change reloads the page); ?version=1.0 forces
// one without keeping it.  The data are those of 1.2 (the only ones there are on most machines) or of 1.0 and 1.1: see adaptLayout in glb.js.
const GAME_VERSIONS = ['1.0', '1.1', '1.2'];
const askedVersion = new URLSearchParams(location.search).get('version');
const gameVersion = GAME_VERSIONS.includes(askedVersion) ? askedVersion : (() => { try { const v = localStorage.getItem('raptor.version'); return GAME_VERSIONS.includes(v) ? v : '1.2'; } catch { return '1.2'; } })();
let dataLayout = 'full';              // 'full' (the archives of 1.2), 'older' (those of 1.0 and 1.1, which got the four items they lack), or 'unknown'
const moduleDir = () => `raptor/${edition}/${gameVersion}/${VARIANT}/`;

// Same defaults the retail SETUP program writes (Control=1 is the mouse; 0 would be the keyboard, 2 a joystick); the game
// refuses to start without a SETUP.INI.
const DEFAULT_SETUP = `[Setup]
Detail=1
Control=1

[Music]
Volume=85
CardType=8
MidiPort=330

[SoundFX]
Volume=85
CardType=5
BasePort=220
Irq=7
Dma=1
Channels=8

[Keyboard]
MoveUp=72
MoveDn=80
MoveLeft=75
MoveRight=77
Fire=29
FireSp=56
ChangeSp=57
MegaFire=54

[Mouse]
Fire=0
FireSp=1
ChangeSp=2

[JoyStick]
Fire=0
FireSp=1
ChangeSp=2
MegaFire=3
`;

const $ = (sel) => document.querySelector(sel);
const el = {
  loader: $('#loader'), drop: $('#drop'), status: $('#loader-status'),
  pickDir: $('#pick-dir'), pickFiles: $('#pick-files'), devLoad: $('#dev-load'),
  shareware: $('#shareware'), playShareware: $('#play-shareware'), ownFiles: $('#b-own'),
  stage: $('#stage'), frame: $('#frame'), canvas: $('#screen'),
  overlay: $('#overlay'), overlayTitle: $('#overlay-title'), overlayText: $('#overlay-text'), restart: $('#restart'),
  full: $('#b-full'), capture: $('#b-capture'), aspect: $('#b-aspect'), shape: $('#shape'), scaling: $('#scaling'), scale: $('#scale'), smooth: $('#smooth'), wide: $('#b-wide'), scan: $('#scan'), scanmask: $('#scanmask'), subpixel: $('#b-subpixel'), backdrop: $('#backdrop'), quick: $('#b-quick'), detail: $('#b-detail'), forget: $('#b-forget'), autocapture: $('#b-autocapture'), barPanel: $('#bar-panel'),
  sound: $('#b-sound'), volume: $('#volume'), sfxVol: $('#sfxvol'), brightness: $('#brightness'), musicVol: $('#musicvol'), chip: $('#chip'), soundfont: $('#soundfont'), pickSf: $('#pick-sf'), control: $('#control'), touchMode: $('#touchmode'), osk: $('#osk'), stickSens: $('#sticksens'),
  renderer: $('#renderer'), toast: $('#toast'), stats: $('#stats'), fps: $('#fps'), fpsShow: $('#fpsshow'),
};

// ---- preferences (per browser; the page works without them) ---------------------
const prefs = {
  get(key, dflt) { try { const v = localStorage.getItem(`raptor.${key}`); return v === null ? dflt : v; } catch { return dflt; } },
  set(key, value) { try { localStorage.setItem(`raptor.${key}`, value); } catch { /* private mode etc. */ } },
};

// The Easter eggs section of the settings (bar.js): [the number wasm_set_egg knows it by, what the game does without a choice].  bday: -1 the birthday of the date,
// -2 none, 0 to 5 a developer; the others 0 or 1.  Kept here, given to the game as it starts and, but for the Taiwan edition, whenever they change.
const EGGS = { bday: [0, -1], secret: [1, 0], taiwan: [2, 0] };
const DEATH_RAY_ID = 3;                             // the same call, for the Backspace cheat of the Cheats section (raptor.deathray, on unless turned off)
const eggGet = (key) => {
  const n = Number(prefs.get(`egg.${key}`, String(EGGS[key][1])));
  const ok = Number.isInteger(n) && (key === 'bday' ? n >= -2 && n <= 5 : n === 0 || n === 1);
  return ok ? n : EGGS[key][1];
};
let eggTaiwanRunning = false;                       // whether this run of the game started as the Taiwan edition
// The Taiwan edition is made of what version 1.2 has (the code of INTRO_Taiwan, and the notice, its palette and the other logo, the four items of 1.2's archives): it is offered when
// the game that runs is 1.2 and its archives are 1.2's.
const taiwanOk = () => gameVersion === '1.2' && dataLayout === 'full';
const taiwanReason = () => (gameVersion !== '1.2' ? `Only version 1.2 has the Taiwan edition, and this is version ${gameVersion}.` : 'The Taiwan edition needs its notice and logo from the game files of version 1.2, and these are older ones.');

// ---- log ---------------------------------------------------------------------
// Everything the page and the game say (the game's own output too) goes to the browser's console, with [raptor] in front.
function log(text, isErr = false) {
  (isErr ? console.warn : console.log)('[raptor]', text);
}
function setStatus(text, isError = false) {
  el.status.textContent = text;
  el.status.classList.toggle('error', isError);
}
// The page starts with the loader showing only what it is doing (class loading, style.css), so that its choices do not flash past when a game starts by itself.
function showLoader() {
  el.loader.classList.remove('loading');
  if (el.status.textContent === 'Loading…') setStatus('');
}

// ---- game data ------------------------------------------------------------------
let known = new Map();        // files already kept in this browser: a later pick adds to them

async function filesFromFileList(list) {
  const out = new Map();
  for (const f of list) {
    const name = f.name.toUpperCase();
    if (!GAME_FILE.test(name)) continue;
    setStatus(`Reading ${name}…`);
    out.set(name, new Uint8Array(await f.arrayBuffer()));
  }
  return out;
}

// Directories dropped onto the page: walk them (a few levels) for the game files.
async function filesFromDrop(dt) {
  const found = [];
  const walk = async (entry, depth) => {
    if (entry.isFile) {
      if (GAME_FILE.test(entry.name)) found.push(await new Promise((res, rej) => entry.file(res, rej)));
    } else if (entry.isDirectory && depth < 3) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const e of batch) await walk(e, depth + 1);
      }
    }
  };
  // DataTransfer items are only valid synchronously: grab the entries first.
  const entries = [...dt.items].map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  if (entries.length) for (const e of entries) await walk(e, 0);
  else found.push(...dt.files);
  return filesFromFileList(found);
}

// Tell the player what is missing instead of starting a game that quits a moment later.
function incompleteMessage(missing) {
  return `Still missing ${missing.join(', ')}. Pick the folder that holds the game files (the one with FILE0000.GLB), `
    + 'or choose just the missing ones; what you picked before is kept.';
}

async function acceptFiles(files) {
  if (!files.size) {
    setStatus('None of the selected files are Raptor game files (FILE0000.GLB to FILE0004.GLB, FILE_ID.DIZ, SETUP.INI). Pick the folder that contains them.', true);
    return;
  }
  setStatus(`Saving ${files.size} files in this browser…`);
  try {
    for (const [name, bytes] of files) await store.put(name, bytes);
  } catch (e) {
    storageProblem(e);                  // private mode, no quota: play with what is in memory
  }
  known = new Map([...known, ...files]);
  const missing = missingFiles(known);
  if (missing.length) {
    setStatus(incompleteMessage(missing), true);
    return;
  }
  await boot(known);
}

// Development convenience: wasm/serve.mjs can expose a local game folder at game/.  Only asked on this machine: on a public host (GitHub Pages) there is no such folder, and the
// request would be a 404 in every visitor's console.
const onThisMachine = () => ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
async function probeDevServer() {
  if (!onThisMachine()) return null;
  try {
    const r = await fetch('game/index.json', { cache: 'no-store' });
    if (!r.ok) return null;
    const names = await r.json();
    return Array.isArray(names) && names.length ? names : null;
  } catch { return null; }
}
async function loadFromDevServer(names) {
  const files = new Map();
  for (const n of names) {
    setStatus(`Fetching ${n}…`);
    const r = await fetch(`game/${n}`, { cache: 'no-store' });
    if (r.ok) files.set(n.toUpperCase(), new Uint8Array(await r.arrayBuffer()));
  }
  return files;
}

// ---- running the game -----------------------------------------------------------------
let M = null;                 // the wasm module
let sound = null;             // audio output (audio.js)
let running = false;
let fbPtr = 0, palPtr = 0, textPtr = 0;
const img = new ImageData(W, H);
const px = new Uint32Array(img.data.buffer);
const pal32 = new Uint32Array(256);
const ctx = el.canvas.getContext('2d', { alpha: false });

// How the picture is enlarged (the Scaling choice).  'pixel': the 320x200 canvas shown with nearest pixels.  'smooth': the
// browser enlarges it bilinearly.  'sharp': the picture is drawn with nearest pixels onto a canvas that is a whole multiple
// of 320x200, and the browser smooths that down to the window: skynettx/raptor's method (i_video.cpp, from Chocolate Doom).
//
// The pixel-art scalers (wasm/platform/scalers/scalers.c: the algorithms of quadplay's scalepix, DOSBox's 2xSaI family, Eagle and
// Depixelizing Pixel Art) are 'sharp' with an enlargement by their own rules in front: the picture goes through the scaler, and
// the result (640x400 for the default Scale of 2x, up to 2560x1600 for 8x) is drawn with nearest pixels onto the canvas, which is a whole
// multiple of that size.  The numbers are those of the scalers' enum.
const SCALERS = {
  epx: 1, mmpx: 2, xbr: 3, xbra: 4, hq2x: 5, bilinear: 6, ubilinear: 7,
  eagle: 8, sai2x: 9, supersai: 10, supereagle: 11, depixel: 12,
  depixelmain: 12,                                                // the same, made on the page's own thread instead of in the worker
  cleanedge: 14, hq3x: 15, hq4x: 16,
  superxbr: 17, superxbr3: 18, xbrz: 19, scalefx: 20, scalefxhybrid: 21,   // only as shaders (the GPU renderers): the 2D canvas shows the plain picture for them
  scale3x: 22,                                                    // in the module and as a shader
};
const inModule = (id) => id <= 16 || id === 22;                   // the scalers with these numbers exist in the module (the 2D canvas); the others only as shaders
const C_FACTOR = { hq3x: 3, hq4x: 4, scale3x: 3 };                            // how many times as large the result of a scaler of the module is (2 for the others, but the depixelizer)
// What a new browser gets: ScaleFX at 3x with fake scanlines at 100%.  A renderer that cannot run ScaleFX (it needs float textures) gets xBRZ instead, and
// the 2D canvas, which has neither, the plain pixels (see applyRenderer); the choices are only kept once made.  A phone or a tablet that was found not to keep up
// (judgeSpeed, below) gets EPX at 2x and 60 pictures a second from then on instead.
const mobile = matchMedia('(pointer: coarse)').matches;           // (a finger is its main pointer)
let lowPower = mobile && prefs.get('lowpower', '') === '1';
const DEFAULT_SCALING = lowPower ? 'epx' : 'scalefx', DEFAULT_SCALE = lowPower ? 2 : 3, DEFAULT_SCAN = 'fake100';
const FALLBACK_SCALING = ['xbrz', 'pixel'];
let defaultScaling = prefs.get('scaling', '') === '';
let scaling = prefs.get('scaling', DEFAULT_SCALING);
// the Scale dropdown: how many times as large as the picture the scaler makes its result (2x, 3x, 4x, 6x, 8x).  What the choice before it called
// 'Depixelizing Pixel Art, 4x' is now that scaler with a Scale of 4x.
let scalePick = Number(prefs.get('scale', String(DEFAULT_SCALE)));
if (!SCALE_CHOICES.includes(scalePick)) scalePick = DEFAULT_SCALE;
if (scaling === 'depixel4' || scaling === 'depixel4main') {
  scalePick = 4;
  scaling = scaling === 'depixel4' ? 'depixel' : 'depixelmain';
  prefs.set('scaling', scaling);
  prefs.set('scale', String(scalePick));
}
if (!['pixel', 'smooth', 'sharp', ...Object.keys(SCALERS)].includes(scaling)) scaling = DEFAULT_SCALING;
const srcCanvas = document.createElement('canvas');     // the plain 320x200 picture, for 'sharp'
srcCanvas.width = W; srcCanvas.height = H;
const srcCtx = srcCanvas.getContext('2d', { alpha: false });
const scaledCanvas = document.createElement('canvas');  // the picture after a pixel-art scaler, 640x400 (resized by scaleInto)
scaledCanvas.width = W * 2; scaledCanvas.height = H * 2;
const scaledCtx = scaledCanvas.getContext('2d', { alpha: false });
const hudScaledCanvas = document.createElement('canvas');   // the same for the information bar, with transparency
hudScaledCanvas.width = W * 2; hudScaledCanvas.height = H * 2;
const hudScaledCtx = hudScaledCanvas.getContext('2d');

// Depixelizing Pixel Art takes 100 to 300 ms a picture, which on this thread would stall the game, so it is made in a worker
// (depixel-worker.js, built by wasm/build-depixel.mjs) beside it.  The page then does not make its own pictures (the frame rate
// and the sub-pixel scroll have no effect): whenever the worker is free it is given the newest picture of the game, and what
// comes back is shown, a few pictures a second and a little behind the game.  If the worker cannot start, the page falls back to
// making them here, as the other scalers do ('failed').  'depixelmain' is the same scaler made here on purpose (to compare: the game
// and the page then wait for every picture).
const WORKER_SCALERS = new Set(['depixel']);
let dpWorker = null;
let dpState = 'none';                                   // 'none', 'loading', 'ready' or 'failed'
let dpBusy = false;                                     // a picture is on its way through the worker
let dpSeq = 0, dpSentSeq = 0, dpSentScale = 0;          // the number of the newest picture, and of the one (and its scale) given to the worker last
let dpSentGraph = false;                                // ... and whether it was asked for the graph only (the GPU renderers draw the rest)
let dpInflight = null;                                  // the picture the worker's graph is of, kept for the card to draw it from
let dpMainPic = null, dpMainK = 0;                      // the picture the GPU renderer last depixelized on the page's own thread (depixelmain)
let dpHave = false;                                     // scaledCanvas holds a result of the worker
const viaWorker = () => WORKER_SCALERS.has(scaling) && dpState !== 'failed' && typeof Worker === 'function';
let dpK = 2;                                            // the scale of the worker's last result

// Which scales (times as large as the picture) the scaler `name` can make with the renderer in use, and the one in use: the Scale choice when it
// can be made, else the nearest one that can (the smaller when two are as near).  The 2D canvas has the C scalers, which make 2x (and the depixelizer
// 2x to 4x in the worker, 2x and 4x on this thread); the GPU renderers have the shaders (scalesOf in scaler-passes.js) and make the depixelizer's
// picture at any size from its graph, when the card has float textures.
const WORKER_SCALES = [2, 3, 4], CPU_SCALES = [2, 4];
const isShaderScaler = (name) => !!(SCALER_IDS[name] || passDefinition(name));
function scalesFor(name) {
  const id = SCALERS[name];
  if (!id) return [];
  if (id === 12) {
    if (rend && rend.depixel) return SCALE_CHOICES;
    return WORKER_SCALERS.has(name) ? WORKER_SCALES : CPU_SCALES;
  }
  if (rend) return isShaderScaler(name) && rend.supports(name) ? scalesOf(name) : [];
  if (!inModule(id)) return [];
  // the 2D canvas: what the module makes (2x, 3x for hq3x and Scale3x, 4x for hq4x), and for those of 3x or more twice that too: the result is the same pixels,
  // each drawn twice as large (the canvas of the sharp step is then a multiple of 6 or 8 times the picture, see updateScaling), as the GPU renderers do with `double2`
  return SCALER_OUT[name] >= 3 ? scalesOf(name) : [C_FACTOR[name] || 2];
}
function effScale() {
  const have = scalesFor(scaling);
  let best = have[0] || scalePick;
  for (const s of have) if (Math.abs(s - scalePick) < Math.abs(best - scalePick)) best = s;
  return best;
}
const cpuId = (id, scale) => (id === 12 && scale === 4 ? 13 : id);      // the C scaler for the depixelizer at 2x / 4x

// The renderer (a dropdown): 'canvas2d' draws with the 2D canvas (the code in paintIndexed); 'webgl', 'webgl2' and 'webgpu' draw on a canvas
// of their own over it (gl-renderer.js, gpu-renderer.js), do the pixel-art scalers in shaders (scaler-shaders.js) and make the frame
// from a list of draws that paintGpu builds.  `rend` is the active one (null for the 2D canvas); `renderers` keeps the ones made.
const RENDERERS = ['canvas2d', 'webgl', 'webgl2', 'webgpu'];
const RENDER_CHAIN = ['webgpu', 'webgl2', 'webgl', 'canvas2d'];   // the best first; what a renderer that cannot start falls back to, in this order
let rendPick = prefs.get('renderer.pick', '');                  // what the player chose ('' = nothing yet: then it is the best the browser has)
let rendName = RENDERERS.includes(rendPick) ? rendPick : RENDER_CHAIN[0];
let rend = null;
const renderers = new Map();
let lastGpuFrame = null;                                // what paintGpu drew last (a result of the depixelizer's worker redraws it)

// Scanlines (a dropdown).  'off'.  'crt': a dark gap in the lower part of every row of the game's picture, drawn over the canvas
// (which is a whole multiple of 200 rows, so the rows line up) after everything else.  'fakeNN': every other row of the screen
// black at NN % as a mask over whatever is shown, and 'grilleNN': the same with the red, green and blue stripes of an aperture
// grille as well; both are an overlay at the resolution of the screen (updateScanMask), nothing is drawn into the picture.
const SCAN_MODES = ['off', 'crt', 'fake50', 'fake75', 'fake100', 'grille50', 'grille75', 'grille100'];
let scanMode = prefs.get('scanlines', DEFAULT_SCAN);
if (scanMode === '1') scanMode = 'crt';                  // the old on/off button
if (!SCAN_MODES.includes(scanMode)) scanMode = DEFAULT_SCAN;
const scanPatterns = new Map();                         // rows of canvas per row of the picture -> a pattern for fillStyle
const maskPatterns = new Map();                         // 'fake50', ... -> the repeating tile of the screen-resolution overlay
let maskDrawn = '';                                     // which mode and size the overlay shows (it is only drawn when that changes)

// Frame rate: 0 draws what the game presents (23.3 fps in a mission); otherwise the pictures in between are drawn too, with
// every object at a place between its old and its new position (wasm/platform/interp.c), at most this many a second.
// The FPS counter: 'off', 'bar' (in the game bar) or the corner of the picture (tl, tr, bl, br); in the bar until the player chooses.
let fpsCorner = prefs.get('fpscorner', 'bar');
if (!['off', 'bar', 'tl', 'tr', 'bl', 'br'].includes(fpsCorner)) fpsCorner = 'bar';
let smoothFps = Number(prefs.get('smooth', lowPower ? '60' : '1000'));
if (![0, 60, 120, 1000].includes(smoothFps)) smoothFps = 1000;
let nextDraw = 0, drawn = 0;               // nextDraw: when the next smooth picture is due (frameLoop); drawn: pictures drawn since the last statistics update (the depixelizer worker's, for the frame rate readout)
// Sub-pixel scroll: the ground moves a whole game pixel per step, so the playfield is also moved by the fraction in between, which
// needs a canvas finer than 320x200 (a whole multiple of it).  The information bar, and whatever does not move down with the ground
// (the player's ship above all, which would jiggle), are a layer of their own that stays where it is (platform/interp.c).
let subpixel = prefs.get('subpixel', '1') === '1';
const MAP_LEFT = 16, MAP_WIDTH = 288;      // the playfield's columns (RAP.H, TILE.H)
const hudCanvas = document.createElement('canvas');     // that layer of the last picture, transparent where nothing was drawn
hudCanvas.width = W; hudCanvas.height = H;
const hudCtx = hudCanvas.getContext('2d');
const hudImg = new ImageData(W, H);
const hud32 = new Uint32Array(hudImg.data.buffer);
let hudKey = '';                            // which state of the layer and which palette hudCanvas shows
const barCanvas = document.createElement('canvas');     // the layer with the CRT scanlines in it, as big as the canvas (see paintIndexed)
const barCtx = barCanvas.getContext('2d');
let barKey = '';                            // what barCanvas shows

// Widescreen (a checkbox-style button): a 16:9 stage with the picture in the middle and a blurred copy of it behind, as in raptor-web.
let wide = prefs.get('wide', '0') === '1';
const backdropCtx = el.backdrop.getContext('2d', { alpha: false });

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`could not load ${src} (has the web target been built?)`));
    document.head.append(s);
  });
}

// Does this page come with the shareware package?  Not every host has it (a build made without it, a
// server that does not serve it); then the loader just keeps its other options.
async function hasShareware() {
  try {
    const r = await fetch(`${SHAREWARE_DIR}${SHAREWARE_FILES[0]}`, { method: 'HEAD', cache: 'no-store' });
    return r.ok;
  } catch { return false; }
}
async function loadShareware() {
  const files = new Map();
  for (const n of SHAREWARE_FILES) {
    setStatus(`Fetching ${n}…`);
    const r = await fetch(`${SHAREWARE_DIR}${n}`);
    if (!r.ok) throw new Error(`${SHAREWARE_DIR}${n}: HTTP ${r.status}`);
    files.set(n, new Uint8Array(await r.arrayBuffer()));
  }
  // saves of an earlier shareware session, kept under their own names
  try {
    for (const [key, bytes] of await store.loadAll()) {
      if (key.startsWith(SHAREWARE_SAVE_PREFIX)) files.set(key.slice(SHAREWARE_SAVE_PREFIX.length), bytes);
    }
  } catch (e) { log(`storage unavailable: ${e}`, true); }
  return files;
}
async function playShareware() {
  try {
    await boot(await loadShareware(), 'shareware');
  } catch (e) {
    setStatus(`Could not load the shareware files: ${e.message || e}`, true);
  }
}

// Where the player's saves go in IndexedDB: the registered game's under their own names, the
// shareware game's under a prefix so the two never overwrite or read each other.
const saveKey = (name) => (edition === 'shareware' ? SHAREWARE_SAVE_PREFIX : '') + name;

// Delta Sector, the community fourth campaign (delta.js): made from the player's own game files and put into the game's folder as FILE0005.GLB, which the
// game finds because it looks for six archives.  It is the registered game's only (the shareware game has one episode) and it can be turned off in the settings
// (raptor.delta, read when the game starts).  The archive is made once and kept in the browser's storage (DELTA_KEY): a kept one is used when the signature it
// carries is the one of the game files in hand, and it is made again, and kept, only when there is none or the game files are others.  `delta` is what the
// settings panel shows of it: 'on', 'off' or 'unavailable' (with the reason).
let delta = { state: 'off' };
async function addDelta(FS, files) {
  if (edition !== 'registered') return { state: 'unavailable', reason: 'Delta Sector needs the registered game.' };
  if (gameVersion !== '1.2') return { state: 'unavailable', reason: `Delta Sector is made for version 1.2 of the game, and this is version ${gameVersion}. Choose version 1.2 under Game, Version.` };
  if (dataLayout !== 'full') return { state: 'unavailable', reason: 'Delta Sector is made from the game files of version 1.2, and these are older ones.' };
  if (prefs.get('delta', '1') !== '1') return { state: 'off' };
  if (files.has('FILE0005.GLB')) return { state: 'unavailable', reason: 'Your game files already include a FILE0005.GLB.' };
  try {
    const t0 = performance.now();
    const signature = deltaSignature(files);                      // throws when a registered file is missing
    let how = 'the archive kept in this browser';
    if (!deltaStored || archiveSignature(deltaStored) !== signature) {
      deltaStored = buildDeltaArchive(files, signature);
      how = `made from the game files in ${Math.round(performance.now() - t0)} ms`;
      try { await store.put(DELTA_KEY, deltaStored); how += ' and kept in this browser'; } catch (e) { storageProblem(e); }
    }
    FS.writeFile('/game/FILE0005.GLB', deltaStored);
    log(`Delta Sector: ${how}`);
    return { state: 'on' };
  } catch (e) {
    log(`Delta Sector is not available: ${(e && e.message) || e}`, true);
    return { state: 'unavailable', reason: String((e && e.message) || e) };
  }
}

async function boot(files, which = 'registered') {
  edition = which;
  document.body.dataset.edition = which;
  el.loader.hidden = true;
  el.stage.hidden = false;
  try {
    const dir = moduleDir();
    if (typeof createRaptor === 'undefined') await loadScript(`${dir}raptor.js`);
    M = await createRaptor({
      print: (t) => { noteOutput(t); log(t); },
      printErr: (t) => { noteOutput(t); log(t, true); },
      locateFile: (p) => `${dir}${p}`,
      onExit: (code) => onGameExit(code),
    });
  } catch (e) {
    showFailure(e);
    return;
  }

  // the game is built with the item numbers of the 1.2 archives: an older archive gets the four items it lacks (in this copy of the bytes, never in the browser's storage)
  dataLayout = adaptLayout(files);
  document.body.dataset.version = gameVersion;
  log(`Game version ${gameVersion}, ${edition} edition${dataLayout === 'older' ? ', on game files of an older version (FILE0000 and FILE0001 given the four items that 1.2 added)' : ''}`);

  const FS = M.FS;
  FS.mkdir('/game');
  FS.chdir('/game');
  for (const [name, bytes] of files) FS.writeFile(`/game/${name}`, bytes);
  if (!files.has('SETUP.INI')) FS.writeFile('/game/SETUP.INI', DEFAULT_SETUP);
  delta = await addDelta(FS, files);

  makeCaseInsensitive(FS, FS.lookupPath('/game').node);
  updateControlUi();
  // the menus of the bar change the keys and the mouse buttons in SETUP.INI (setup-ini.js); the game reads them when it starts
  setupIni.attach({
    text: setupText,
    write: async (text) => {
      const bytes = new TextEncoder().encode(text);
      M.FS.writeFile('/game/SETUP.INI', bytes);
      try { await store.put(saveKey('SETUP.INI'), bytes); } catch (e) { storageProblem(e); }
    },
    reload: () => location.reload(),
    delta: () => ({ ...delta, wanted: prefs.get('delta', '1') === '1' }),
    setDelta: (on) => prefs.set('delta', on ? '1' : '0'),
    god: () => prefs.get('god', '0') === '1',
    setGod: (on) => { prefs.set('god', on ? '1' : '0'); if (M) M._wasm_set_godmode(on ? 1 : 0); },       // at once, also in the middle of a mission
    eggs: () => ({ bday: eggGet('bday'), secret: eggGet('secret') === 1, taiwan: taiwanOk() && eggGet('taiwan') === 1, taiwanRunning: eggTaiwanRunning, taiwanWhy: taiwanOk() ? '' : taiwanReason() }),
    version: () => ({ version: gameVersion, versions: GAME_VERSIONS, data: dataLayout, forced: !!askedVersion }),
    setVersion: (v) => { if (GAME_VERSIONS.includes(v)) { prefs.set('version', v); location.reload(); } },
    deathRay: () => prefs.get('deathray', '1') === '1',
    setDeathRay: (on) => { prefs.set('deathray', on ? '1' : '0'); if (M) M._wasm_set_egg(DEATH_RAY_ID, on ? 1 : 0); },       // at once, also in the middle of a mission
    setEgg: (key, value) => {
      if (!EGGS[key]) return;
      const n = typeof value === 'boolean' ? (value ? 1 : 0) : value;
      prefs.set(`egg.${key}`, String(n));
      if (M) M._wasm_set_egg(EGGS[key][0], n);                                                         // at once, but for the Taiwan edition (read as the game starts)
    },
    saveNames: () => M.FS.readdir('/game').filter((n) => /^CHAR\d{4}\.FIL$/.test(n)).sort(),
    saveBytes: (name) => M.FS.readFile(`/game/${name}`),
    soundfont: () => soundfontBytes,
    soundfontName: () => soundfontName,
    // an import (bar.js, Saved Data): kept in the browser's storage under the names the edition uses, which the game reads from when it starts again
    importFiles: async ({ ini, saves = [], soundfont }) => {
      try {
        if (ini) await store.put(saveKey('SETUP.INI'), ini);
        for (const { name, bytes } of saves) await store.put(saveKey(name), bytes);
        if (soundfont) { await keepSoundFont(soundfont.bytes, soundfont.name); prefs.set('soundfont', 'own'); }       // (an imported settings file then has its say)
      } catch (e) { storageProblem(e); throw e; }
    },
  });

  fbPtr = M._wasm_get_fb();
  M._wasm_interp_enable(smoothFps ? 1 : 0);
  M._wasm_interp_subpixel(subpixel ? 1 : 0);
  M._wasm_interp_follow(scanMode === 'crt' ? 1 : 0);
  palPtr = M._wasm_get_pal();
  textPtr = M._wasm_get_text();
  M._wasm_set_option(0, quickFades ? 1 : 0);
  M._wasm_set_godmode(prefs.get('god', '0') === '1' ? 1 : 0);      // the Cheats section: read by the game as it starts
  for (const key of Object.keys(EGGS)) M._wasm_set_egg(EGGS[key][0], key === 'taiwan' && !taiwanOk() ? 0 : eggGet(key));      // the Easter eggs section: the same
  M._wasm_set_egg(DEATH_RAY_ID, prefs.get('deathray', '1') === '1' ? 1 : 0);
  eggTaiwanRunning = taiwanOk() && eggGet('taiwan') === 1;

  sound = new Sound(M, { volume, muted, log });
  await sound.start(files.get('FILE0000.GLB'));
  applyMix();
  handDetail();
  fontLoaded = '';                      // (a new synth has no SoundFont)
  applyChip();                          // the remembered choice, before the game starts its sound system (General MIDI's font may take a moment more)
  updateSoundUi();

  watchSaves(files);
  attachInput();
  attachTouch();
  running = true;
  requestAnimationFrame(frameLoop);
  el.canvas.focus();

  try {
    // Asyncify: returns at the first suspension.  JSPI: a promise that settles when the game exits.
    Promise.resolve(M.callMain([])).catch((e) => { if (running) showFailure(e); });
  } catch (e) {
    if (!(e && e.name === 'ExitStatus')) showFailure(e);
  }
}

// DOS file names are case-insensitive and the game mixes cases freely: it tests
// access("FILE0001.GLB") but opens "FILE0001.glb", and v1.2 reads "setup.ini".
// The wasm file system is case-sensitive, so a failed lookup inside the game
// directory is retried against the existing names ignoring case.  Files the
// game creates keep the case it asked for.
function makeCaseInsensitive(FS, gameDir) {
  const lookup = FS.lookupNode;
  FS.lookupNode = function (parent, name) {
    try {
      return lookup.call(FS, parent, name);
    } catch (err) {
      if (parent === gameDir && parent.contents) {
        const wanted = name.toLowerCase();
        const real = Object.keys(parent.contents).find((n) => n.toLowerCase() === wanted);
        if (real) return lookup.call(FS, parent, real);
      }
      throw err;
    }
  };
}

function showFailure(e) {
  running = false;
  log(String((e && e.stack) || e), true);
  el.overlayTitle.textContent = 'The game stopped unexpectedly';
  el.overlayText.textContent = String((e && e.message) || e);
  el.overlay.hidden = false;
}

// What the game printed (the DOS program's printf output, split into lines).  Its error messages
// go here, not onto the 80x25 text screen, so a failed start is explained from this.
const gameOutput = [];
function noteOutput(text) {
  if (/^\[(wasm|audio)\]/.test(text)) return;                   // the port's own messages, not the game's
  // DOS text items end in ^Z; the game prints them as C strings and so runs on into whatever
  // follows in memory (shown as one line of garbage).  ^Z is where the text ends.
  for (const line of String(text).split('\x1a')[0].split(/[\r\n]+/)) {
    const clean = line.replace(/[^\x20-\x7e]/g, '').trimEnd();
    if (clean) gameOutput.push(clean);
  }
  if (gameOutput.length > 200) gameOutput.splice(0, gameOutput.length - 200);
}
const outputTail = (n) => gameOutput.slice(-n).join('\n');

function onGameExit(code) {
  running = false;
  if (document.pointerLockElement) document.exitPointerLock();
  if (sound) sound.stop();
  drawFrame(true);
  el.overlayTitle.textContent = code === 0 ? 'Game ended' : `Game ended (exit code ${code})`;
  // A normal exit leaves the credits on the text screen; a failure explains itself in the game's output.
  el.overlayText.textContent = (code !== 0 && outputTail(10)) || readTextScreen();
  el.overlayText.hidden = !el.overlayText.textContent.trim();
  el.overlay.hidden = false;
  saveNow();
}

// What the game left on the 80x25 text screen when it quit (credits, error messages).
function readTextScreen() {
  if (!M || !textPtr) return '';
  const mem = M.HEAPU8;
  const lines = [];
  for (let row = 0; row < 25; row++) {
    let s = '';
    for (let col = 0; col < 80; col++) {
      const c = mem[textPtr + (row * 80 + col) * 2];
      s += c >= 32 && c < 127 ? String.fromCharCode(c) : ' ';
    }
    lines.push(s.trimEnd());
  }
  return lines.join('\n').trimEnd();
}

// ---- video: scan the emulated VGA memory out on every animation frame ----------------------
// The game produces a new picture a few dozen times a second but the display
// refreshes at 60-240 Hz, so most animation frames find the same VGA contents:
// those are detected with a cheap hash and not converted and uploaded again.
let lastHash = -1;
function screenHash(mem) {
  let h = 2166136261;
  if ((fbPtr & 3) === 0) {
    const words = new Uint32Array(mem.buffer, fbPtr, W * H / 4);
    for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words[i], 16777619);
  } else {
    for (let i = 0; i < W * H; i += 3) h = Math.imul(h ^ mem[fbPtr + i], 16777619);
  }
  for (let i = 0; i < 768; i++) h = Math.imul(h ^ mem[palPtr + i], 16777619);
  return h >>> 0;
}

function drawFrame(force = false) {
  const mem = M.HEAPU8;                       // re-read: memory growth replaces the buffer
  const hash = screenHash(mem);
  if (!force && hash === lastHash) return;
  lastHash = hash;
  paintIndexed(fbPtr);
}

// Puts a 320x200 picture of palette indexes (at `ptr` in the module's memory) on the screen with the current palette.
//
// `layer` (from the frame interpolation, with sub-pixel scroll on) makes it a picture in layers: the playfield part of the
// picture is moved down by `layer.shift` of a game pixel and the layer that stays (the information bar and what does not move with
// the ground: `layer.hud`, where `layer.mask` is set, indexes into the same palette) is put over it, unmoved.
function paintIndexed(ptr, layer = null) {
  const mem = M.HEAPU8;
  const remote = viaWorker();                                       // depixelizing in the worker: the page only hands it the pictures
  const scale = effScale();                                         // times as large as the picture the scaler's result is
  const gpuScaler = rend && isShaderScaler(scaling) && SCALERS[scaling] !== 12 && rend.supports(scaling) ? scaling : '';   // a pixel-art scaler that the GPU renderer does in a shader
  const extAlgo = rend && !remote && SCALERS[scaling] === 12 ? cpuId(12, scale) : 0;   // the depixelizer on this thread, for the GPU renderer
  const algo = (!rend && !remote && M._wasm_scale_run && cpuId(SCALERS[scaling], scale)) || 0;     // the pixel-art scaler in use on this thread, if any
  let sig = 0;
  for (let i = 0; i < 256; i++) {
    const o = palPtr + i * 3;
    const r = mem[o] & 63, g = mem[o + 1] & 63, b = mem[o + 2] & 63;
    pal32[i] = 0xff000000 | (((b << 2) | (b >> 4)) << 16) | (((g << 2) | (g >> 4)) << 8) | ((r << 2) | (r >> 4));
    sig = Math.imul(sig ^ pal32[i], 16777619);
  }
  for (let i = 0; i < W * H; i++) px[i] = pal32[mem[ptr + i]];
  if (remote) {
    layer = null;                                                   // (frameLoop makes no layered pictures for the worker)
    dpSeq++;                                                        // px is the newest picture
    startDepixelWorker();
    submitDepixel();
  } else {
    dpHave = false;
    if (dpWorker) stopDepixelWorker();
  }
  const big = el.canvas.width !== W || el.canvas.height !== H;       // a whole multiple of 320x200 (see updateScaling)
  if (layer) {
    const key = `${layer.serial}:${sig}:${algo}:${rend ? rend.kind + extAlgo : ''}:${scale}`;
    if (big && key !== hudKey) {                                    // converted (and scaled) only when it has changed
      for (let i = 0; i < W * H; i++) hud32[i] = mem[layer.mask + i] ? pal32[mem[layer.hud + i]] : 0;
      hudCtx.putImageData(hudImg, 0, 0);
      if (algo) scaleInto(hud32, 1, algo, hudScaledCtx);
      if (rend) {
        rend.setHud(hud32);
        if (extAlgo) {                                              // the depixelizer on this thread, for the GPU renderer
          const k = scale, ptr = M._wasm_scale_input(1);
          new Uint32Array(M.HEAPU8.buffer, ptr, W * H).set(hud32);
          const g = rend.depixel && M._sc_depixel_graph ? packDepixelGraph(M, ptr) : null;
          if (g) {                                                  // the graph here, the card draws the bar
            rend.depixelRender(hud32, g, k, 'extHud');
          } else {                                                  // the whole of it here, and the result goes to the card as a picture
            const out = M._wasm_scale_run(1, extAlgo);
            if (out) rend.setExternalHud(new Uint8Array(M.HEAPU8.buffer, out, W * k * H * k * 4), k);
          }
        }
      }
      hudKey = key;
    } else if (!big) {                                              // cannot move the playfield by a fraction: the bar goes into the picture
      for (let i = 0; i < W * H; i++) if (mem[layer.mask + i]) px[i] = pal32[mem[layer.hud + i]];
    }
  }
  if (rend) {
    if (big || wide) srcCtx.putImageData(img, 0, 0);
    paintGpu(big, layer, gpuScaler, remote, extAlgo, scale);
    if (wide) {                                                     // the blurred sides
      backdropCtx.drawImage(srcCanvas, 0, 0, el.backdrop.width, el.backdrop.height);
      if (layer && big) backdropCtx.drawImage(hudCanvas, 0, 0, el.backdrop.width, el.backdrop.height);
    }
    return;
  }
  if (big || wide) srcCtx.putImageData(img, 0, 0);
  if (big) {
    const cw = el.canvas.width, ch = el.canvas.height, kx = cw / W, ky = ch / H;
    let top = srcCanvas, bar = hudCanvas;                           // what is drawn: the picture and the bar, scaled or not
    if (algo && scaleInto(px, 0, algo, scaledCtx)) { top = scaledCanvas; bar = hudScaledCanvas; }
    else if (remote && dpHave) top = scaledCanvas;                  // the last picture of the worker (the plain one until the first comes)
    const k = top.width / W;                                        // pixels of `top` for a pixel of the game's picture
    ctx.imageSmoothingEnabled = scaling === 'smooth';             // 'smooth' enlarges bilinearly, the others with nearest pixels
    ctx.drawImage(top, 0, 0, cw, ch);
    if (layer) {
      // the playfield again, lower by the fraction (the first rows keep the picture drawn above; the last ones fall off)
      const off = Math.round(layer.shift * ky), px0 = MAP_LEFT * kx, pw = MAP_WIDTH * kx;
      if (off > 0) ctx.drawImage(top, MAP_LEFT * k, 0, MAP_WIDTH * k, H * k, px0, off, pw, ch);
      if (scanMode === 'crt') {
        // The CRT scanlines move down with the ground: the eye follows scrolling ground, and lines fixed to the screen then
        // slide over the retina and are averaged away (they were "lost"), while lines that go with the ground stay put on it.
        // With the sub-pixel scroll the ground itself moves by the fraction `off` and they move with it, so every row of the game's
        // picture keeps its own gap, as on the monitor the game was made for.  Without it the ground steps by whole rows and
        // the lines glide with its average movement (`phase`), a little out of step with the rows in between.  The sides, the
        // rows the moved lines leave at the top and the information bar keep lines that stay where they are.
        const moff = Math.round(layer.phase * ky);
        ctx.fillStyle = scanPattern(ky);
        ctx.fillRect(0, 0, px0, ch);
        ctx.fillRect(px0 + pw, 0, cw - px0 - pw, ch);
        if (moff > 0) ctx.fillRect(px0, 0, pw, moff);
        ctx.save();
        ctx.translate(0, moff);                                     // the pattern moves with the origin
        ctx.fillRect(px0, 0, pw, ch - moff);
        ctx.restore();
        const bk = `${hudKey}:${cw}x${ch}:${scaling}`;              // given its lines only when it has changed
        if (bk !== barKey) {
          if (barCanvas.width !== cw || barCanvas.height !== ch) { barCanvas.width = cw; barCanvas.height = ch; }
          barCtx.clearRect(0, 0, cw, ch);
          barCtx.imageSmoothingEnabled = scaling === 'smooth';
          barCtx.drawImage(bar, 0, 0, cw, ch);
          barCtx.globalCompositeOperation = 'source-atop';           // only where the bar has something
          barCtx.fillStyle = scanPattern(ky);
          barCtx.fillRect(0, 0, cw, ch);
          barCtx.globalCompositeOperation = 'source-over';
          barKey = bk;
        }
        ctx.drawImage(barCanvas, 0, 0);
      } else {
        ctx.drawImage(bar, 0, 0, cw, ch);
      }
    } else if (scanMode === 'crt') {
      ctx.fillStyle = scanPattern(ky);
      ctx.fillRect(0, 0, cw, ch);
    }
  } else {
    ctx.putImageData(img, 0, 0);
  }
  if (wide) {                                                       // the blurred sides
    backdropCtx.drawImage(srcCanvas, 0, 0, el.backdrop.width, el.backdrop.height);
    if (layer && big) backdropCtx.drawImage(hudCanvas, 0, 0, el.backdrop.width, el.backdrop.height);
  }
}

// Enlarges the 320x200 `pixels` (0xAABBGGRR) with the pixel-art scaler `algo` in the module (slot 0 for the picture, 1 for the bar,
// which keeps its result until the next call) and puts the result (2x, or 4x for the 4x depixelizer) on the canvas behind `cctx`.
function scaleInto(pixels, slot, algo, cctx) {
  const buf = M.HEAPU8.buffer;                                      // re-read: memory growth replaces it
  new Uint32Array(buf, M._wasm_scale_input(slot), W * H).set(pixels);
  const out = M._wasm_scale_run(slot, algo);
  if (!out) return false;
  const k = M._wasm_scale_factor ? M._wasm_scale_factor(algo) : 2, cv = cctx.canvas;
  if (cv.width !== W * k || cv.height !== H * k) { cv.width = W * k; cv.height = H * k; }
  cctx.putImageData(new ImageData(new Uint8ClampedArray(buf, out, W * k * H * k * 4), W * k, H * k), 0, 0);
  return true;
}

// The frame for the GPU renderer: the same pictures as the 2D code above puts together, as a list of draws (rectangles in pixels of the
// canvas, parts of a texture in 0..1) that the renderer carries out: the picture, the playfield again lower by the sub-pixel scroll, the
// CRT scanlines (black with the alpha of the row, the playfield's own moving with it) and the information bar.
function paintGpu(big, layer, gpuScaler, remote, extAlgo, scale) {
  const cw = el.canvas.width, ch = el.canvas.height;
  let top = 'src';
  if (!(remote && dpHave)) rend.setPicture(px);                      // (the worker's result is what is shown, once there is one)
  if (!gpuScaler) {
    if (remote && dpHave) {
      top = 'ext';
    } else if (extAlgo && rend.depixel && M._sc_depixel_graph) {
      // the depixelizer on this thread, the card drawing the result: the graph stages here (and only for a picture it has not drawn yet)
      const k = scale;
      let same = dpMainPic && dpMainK === k;
      for (let i = 0; same && i < px.length; i++) if (px[i] !== dpMainPic[i]) same = false;
      if (!same) {
        const ptr = M._wasm_scale_input(0);
        new Uint32Array(M.HEAPU8.buffer, ptr, W * H).set(px);
        const g = packDepixelGraph(M, ptr);
        if (g && rend.depixelRender(px, g, k)) { dpMainPic = px.slice(); dpMainK = k; }
      }
      if (dpMainPic) top = 'ext';
    } else if (extAlgo) {
      new Uint32Array(M.HEAPU8.buffer, M._wasm_scale_input(0), W * H).set(px);
      const out = M._wasm_scale_run(0, extAlgo), k = scale;
      if (out) {
        rend.setExternal(new Uint8Array(M.HEAPU8.buffer, out, W * k * H * k * 4), k);
        top = 'ext';
      }
    }
  }
  const draws = [];
  const full = [0, 0, cw, ch], all = [0, 0, 1, 1];
  draws.push({ mode: 0, tex: 'pic', dst: full, src: all });
  if (big) {
    const kx = cw / W, ky = ch / H;
    if (layer) {
      const off = Math.round(layer.shift * ky), px0 = MAP_LEFT * kx, pw = MAP_WIDTH * kx;
      if (off > 0) {
        draws.push({ mode: 0, tex: 'pic', dst: [px0, off, px0 + pw, off + ch], src: [MAP_LEFT / W, 0, (MAP_LEFT + MAP_WIDTH) / W, 1], scissor: [px0, off, pw, ch - off] });
      }
      if (scanMode === 'crt') {
        const moff = Math.round(layer.phase * ky);                  // see the 2D code for why the lines move with the ground
        const lines = (rect, origin) => draws.push({ mode: 2, tex: 'pic', dst: full, src: all, scissor: rect, crt: { origin, ky } });
        lines([0, 0, px0, ch], 0);
        lines([px0 + pw, 0, cw - px0 - pw, ch], 0);
        if (moff > 0) lines([px0, 0, pw, moff], 0);
        lines([px0, moff, pw, ch - moff], moff);
        draws.push({ mode: 1, tex: 'bar', dst: full, src: all, crt: { origin: 0, ky } });
      } else {
        draws.push({ mode: 1, tex: 'bar', dst: full, src: all });
      }
    } else if (scanMode === 'crt') {
      draws.push({ mode: 2, tex: 'pic', dst: full, src: all, crt: { origin: 0, ky } });
    }
  }
  lastGpuFrame = { cw, ch, algo: gpuScaler, scale, top, smooth: scaling === 'smooth', draws };
  rend.draw(lastGpuFrame);
}

// ---- the depixelizing worker -----------------------------------------------------------------------------------------------
function startDepixelWorker() {
  if (dpWorker || dpState === 'failed') return;
  try {
    dpWorker = new Worker('depixel-worker.js');
  } catch (e) {
    failDepixelWorker(e);
    return;
  }
  dpState = 'loading';
  dpWorker.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'ready') { dpState = 'ready'; submitDepixel(); return; }
    if (m.type === 'graph') {                                       // the graph stages are done: the card draws the picture from it
      dpBusy = false;
      if (viaWorker() && rend && rend.depixel && dpInflight && dpInflight.seq === m.seq) {
        const g = { sim: new Uint8Array(m.sim), nodeA: new Float32Array(m.nodeA), nodeB: new Float32Array(m.nodeB) };
        if (rend.depixelRender(dpInflight.pic, g, m.scale)) {
          dpHave = true;
          dpK = m.scale;
          drawn++;
          if (lastGpuFrame) { lastGpuFrame.top = 'ext'; lastGpuFrame.algo = ''; rend.draw(lastGpuFrame); }
        }
      }
      submitDepixel();
      return;
    }
    dpBusy = false;
    if (m.type === 'error') { failDepixelWorker(m.message); return; }
    if (viaWorker()) {                                              // (not if the choice was changed while it worked)
      const k = m.scale;
      dpHave = true;
      dpK = k;
      drawn++;
      if (rend) {                                                   // the GPU renderer takes it as a texture and draws the frame again
        rend.setExternal(new Uint8Array(m.out), k);
        if (lastGpuFrame) { lastGpuFrame.top = 'ext'; lastGpuFrame.algo = ''; rend.draw(lastGpuFrame); }
      } else {
        if (scaledCanvas.width !== W * k || scaledCanvas.height !== H * k) { scaledCanvas.width = W * k; scaledCanvas.height = H * k; }
        scaledCtx.putImageData(new ImageData(new Uint8ClampedArray(m.out), W * k, H * k), 0, 0);
        presentScaled();
      }
    }
    submitDepixel();                                                // the game has gone on meanwhile: the newest picture now
  };
  dpWorker.onerror = (e) => failDepixelWorker((e && e.message) || 'the worker did not start');
}

function stopDepixelWorker() {
  if (dpWorker) dpWorker.terminate();
  dpWorker = null;
  if (dpState !== 'failed') dpState = 'none';
  dpBusy = false;
  dpSentSeq = dpSentScale = 0;
  dpSentGraph = false;
  dpInflight = null;
}

function failDepixelWorker(why) {
  stopDepixelWorker();
  dpState = 'failed';
  log(`depixelizing in a worker is not available (${why}): it is made on the page's own thread, which slows the game down`, true);
  if (M && fbPtr) updateScaling(true);                              // draw again, now the way the other scalers do
}

// Gives the worker the newest picture (the one in `px`) when it is free and has not had it yet.
function submitDepixel() {
  if (dpBusy || dpState !== 'ready' || !dpSeq || !viaWorker()) return;
  const scale = effScale(), graph = !!(rend && rend.depixel);        // with a GPU renderer only the graph is made here, the card draws the rest
  if (dpSentSeq === dpSeq && dpSentScale === scale && dpSentGraph === graph) return;   // it has this one (or its result has been shown)
  const copy = px.slice().buffer;
  dpInflight = graph ? { seq: dpSeq, pic: px.slice() } : null;
  dpSentSeq = dpSeq;
  dpSentScale = scale;
  dpSentGraph = graph;
  dpBusy = true;
  dpWorker.postMessage({ seq: dpSeq, scale, pixels: copy, graph }, [copy]);
}

// Shows the worker's latest result at once (it came between two pictures of the game).
function presentScaled() {
  const cw = el.canvas.width, ch = el.canvas.height;
  if (cw === W && ch === H) return;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(scaledCanvas, 0, 0, cw, ch);
  if (scanMode === 'crt') {
    ctx.fillStyle = scanPattern(ch / H);
    ctx.fillRect(0, 0, cw, ch);
  }
}

// A pattern one pixel wide and `ky` rows high that darkens the lower part of a row of the picture: nothing in the upper
// half, then more and more towards the gap between two rows.
function scanPattern(ky) {
  let pat = scanPatterns.get(ky);
  if (!pat) {
    const c = document.createElement('canvas');
    c.width = 1; c.height = ky;
    const cc = c.getContext('2d');
    for (let r = 0; r < ky; r++) {
      const x = Math.min(1, Math.max(0, ((r + 0.5) / ky - 0.35) / 0.65));
      cc.fillStyle = `rgba(0,0,0,${(0.6 * x * x * (3 - 2 * x)).toFixed(3)})`;
      cc.fillRect(0, r, 1, 1);
    }
    pat = ctx.createPattern(c, 'repeat');
    scanPatterns.set(ky, pat);
  }
  return pat;
}

// Does the canvas have to be a whole multiple of 320x200?  For 'sharp' scaling and the pixel-art scalers, for scanlines, and to
// move the playfield by fractions of a pixel.
const wantsBig = () => scaling === 'sharp' || !!SCALERS[scaling] || scanMode === 'crt' || (smoothFps > 0 && subpixel);

// The size of the canvas follows the scaling choice: 320x200, or (for 'sharp', the pixel-art scalers, scanlines and the sub-pixel
// scroll) the next whole multiple of 320x200 above the size the picture has on the screen, in device pixels (each direction on
// its own, as skynettx/raptor does; a multiple of the scaler's Scale: 2, 3, 4, 6 or 8, up to 12 times 320 wide and 20 times 200 high or the
// nearest multiple of the Scale below that).  The sub-pixel scroll and the scanlines need at least 4 rows of canvas for each row of the picture.
function updateScaling(force = false) {
  let w = W, h = H;
  if (wantsBig()) {
    const r = el.canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const s = scalesFor(scaling).length ? effScale() : 1;        // a pixel-art scaler's result must fit a whole number of times
    const quarter = scanMode === 'crt' || (smoothFps > 0 && subpixel) ? 4 : 1;   // at least quarters of a row for the scroll and the scanlines
    const minKy = Math.ceil(quarter / s) * s;
    const capX = Math.floor(12 / s) * s || s, capY = Math.floor(20 / s) * s || s;
    const kx = Math.min(capX, Math.max(s, Math.ceil((r.width * dpr) / W / s - 1e-6) * s));
    const ky = Math.min(capY, Math.max(minKy, Math.ceil((r.height * dpr) / H / s - 1e-6) * s));
    w = W * kx;
    h = H * ky;
  }
  if (force || el.canvas.width !== w || el.canvas.height !== h) {
    el.canvas.width = w;                                // resizing clears the canvas: draw again at once
    el.canvas.height = h;
    lastHash = -1;
    if (M && fbPtr) drawFrame(true);
  }
}

let statT = 0, frames = 0;                                 // the start of the second being counted, and the frames of the page in it
// The rate of the screen, from the gaps between the timestamps of the animation frames (the 10th percentile of the last 120, the best of the last
// eight readings: a page that is busy for a while only makes frames late), said in the name of the display-rate choice of the Frame rate
// dropdown, as the other choices say theirs.  Below 25 a second it is not believed.
const refreshGaps = [], hzSeen = [];
let lastRafT = 0, gapCount = 0, shownHz = 0;
// the timestamps wobble a little (147 for a 144 Hz screen): a reading within 3% of a rate that screens have is that rate
const COMMON_HZ = [24, 25, 30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 180, 240, 360];
const snapHz = (hz) => {
  const c = COMMON_HZ.reduce((best, r) => (Math.abs(r - hz) < Math.abs(best - hz) ? r : best));
  return Math.abs(c - hz) / c <= 0.03 ? c : hz;
};
function noteRefresh(t) {
  const gap = t - lastRafT;
  lastRafT = t;
  if (!(gap > 0 && gap < 100)) return;
  refreshGaps.push(gap);
  if (refreshGaps.length > 120) refreshGaps.shift();
  if (++gapCount % 60 || refreshGaps.length < 60) return;
  const sorted = [...refreshGaps].sort((a, b) => a - b);
  hzSeen.push(Math.round(1000 / sorted[sorted.length / 10 | 0]));       // the 10th percentile: a frame can come late, never before the screen's own beat
  if (hzSeen.length > 8) hzSeen.shift();
  const hz = snapHz(Math.max(...hzSeen));                               // and the best of the last few readings: a busy page only reads low
  if (hz < 25 || hz === shownHz) return;
  shownHz = hz;
  const opt = [...el.smooth.options].find((o) => o.value === '1000');
  if (opt) opt.textContent = `Smooth (display rate, ${hz} fps)`;
}
// A phone or a tablet that cannot keep the display's rate falls back to lighter settings: EPX at 2x and 60 pictures a second, for whichever of the three the
// player has not chosen themselves.  Only a mission says how fast the device is (elsewhere there is little to draw): a second counts when the game took steps in
// it.  The first two of a mission are let pass (loading, shaders), then four in a row under 85% of the screen's rate (60 at least) are enough.  Kept.
let lastStep = 0, missionSeconds = 0, slowSeconds = 0;
function judgeSpeed(seconds) {
  if (!mobile || lowPower || smoothFps !== 1000 || document.hidden || viaWorker()) return;
  const step = M._wasm_interp_info(0), flying = step !== lastStep;           // (the steps recorded: missions only, and not while a dialog is up)
  lastStep = step;
  if (!flying) { missionSeconds = slowSeconds = 0; return; }
  if (++missionSeconds <= 2) return;
  slowSeconds = frames / seconds < Math.max(shownHz, 60) * 0.85 ? slowSeconds + 1 : 0;
  if (slowSeconds >= 4) fallBack();
}
function fallBack() {
  const open = (key) => prefs.get(key, '') === '';        // (not chosen by the player)
  if (!open('scaling') && !open('scale') && !open('smooth')) return;
  lowPower = true;
  prefs.set('lowpower', '1');
  if (open('scaling')) scaling = 'epx';
  if (open('scale')) scalePick = 2;
  if (open('smooth')) smoothFps = 60;
  el.smooth.value = String(smoothFps);
  applyScaling();
  applySubpixel();
  showToast('This device could not keep up: lighter picture settings are on (Settings, Video)', 6000);
}
let paintMs = 0;                                          // how long a smooth picture takes to make and show (smoothed)
let interpFailed = 0;                                      // redraws that trapped (see frameLoop)
function frameLoop(t) {
  if (!M) return;
  const t0 = performance.now();
  if (running) requestAnimationFrame(frameLoop);
  noteRefresh(t);
  if (smoothFps && !viaWorker()) {
    // in a mission: a picture between the last two steps of the game, at most smoothFps a second; elsewhere the screen as it is.
    // The limit is kept as an average: every frame that goes on uses up one interval (1000 / smoothFps ms) of a budget, nextDraw, and a frame
    // that comes before it is due is skipped.  On a 144 Hz screen 60 a second is therefore frames of two and of three refreshes in turn
    // (60 on average, never more); a single "wait this long since the last one" gave 72, every second refresh.  One millisecond of slack,
    // because the timestamps of the animation frames wobble by about that.  And not so often that making the pictures takes more than
    // two thirds of the page's time (the game runs on it as well): a slow pixel-art scaler gives fewer pictures a second instead of a slower
    // game; that is the second line below.
    if (t < nextDraw - 1) return;
    nextDraw = Math.max(nextDraw + 1000 / smoothFps, t);       // (never behind by more than the frame itself: after a stall there is no burst to catch up)
    let p = 0;
    const sp = M.stackSave ? M.stackSave() : 0;
    try {
      p = M._wasm_interp_render(performance.now());
      if (p) {
        const hud = M._wasm_interp_hud();                   // set when the picture is in layers (sub-pixel scroll)
        paintIndexed(p, hud ? { hud, mask: M._wasm_interp_mask(), shift: M._wasm_interp_shift(), phase: M._wasm_interp_phase(), serial: M._wasm_interp_layer() } : null);
        paintMs += (performance.now() - t0 - paintMs) * 0.2;
        lastHash = -1; drawn++;
        nextDraw = Math.max(nextDraw, t + paintMs * 1.5);
      }
    } catch (e) {
      // A trap in the redraw must not leave the game drawing into the redraw's buffers (it would stay black): give them back
      // and go on with the screen as the game has it.
      if (M.stackRestore) M.stackRestore(sp);
      M._wasm_interp_recover();
      p = 0; lastHash = -1;
      if (!interpFailed++) log(`frame interpolation stopped a picture: ${(e && e.message) || e}`, true);
    }
    if (!p) drawFrame();
  } else {
    drawFrame();
  }
  frames++;
  if (t - statT >= 1000) {
    const dt = (t - statT) / 1000;
    // The true frame rate: the frames this page produced in the last second, not the game's own steps (23.3 a second in a mission).  Every animation
    // frame that was not skipped above counts, a still menu too (the screen is shown again each time), so it is the display's rate when the page keeps
    // up, the limit of the Frame rate dropdown when that is lower, and less when the scaler or the renderer takes too long.  The depixelizer's worker
    // makes the pictures itself, a few a second whatever the page's frames are: there it is the pictures that came back.
    if (statT) el.stats.textContent = el.fps.textContent = `${Math.round((viaWorker() ? drawn : frames) / dt)} fps`;
    if (statT) judgeSpeed(dt);
    frames = 0;
    drawn = 0;
    statT = t;
  }
}

// The browser would not keep something (private window, no quota): say so where the player can see it, in a toast, and in the settings panel
// (web/bar.js shows the text of #help-storage there while body.dataset.storage is 'problem').
function storageProblem(e) {
  log(`could not keep data in this browser: ${(e && e.message) || e}`, true);
  if (document.body.dataset.storage !== 'problem') {
    document.body.dataset.storage = 'problem';
    showToast(document.getElementById('help-storage').textContent, 8000);
  }
}

// ---- saves: SETUP.INI and CHARxxxx.FIL are copied to IndexedDB when they change ------------------
const savedSig = new Map();
let saveTimer = 0;
function watchSaves(initial) {
  for (const name of initial.keys()) if (SAVE_FILE.test(name)) savedSig.set(name, sigOf(name));
  saveTimer = setInterval(saveNow, 2000);
  addEventListener('pagehide', saveNow);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
}
function sigOf(name) {
  try {
    const st = M.FS.stat(`/game/${name}`);
    return `${st.mtime.getTime()}:${st.size}`;
  } catch { return null; }
}
function saveNow() {
  if (!M) return;
  const present = new Set(M.FS.readdir('/game').filter((n) => SAVE_FILE.test(n)));
  for (const name of present) {
    const sig = sigOf(name);
    if (sig && savedSig.get(name) !== sig) {
      savedSig.set(name, sig);
      store.put(saveKey(name), M.FS.readFile(`/game/${name}`)).catch(storageProblem);
    }
  }
  for (const name of [...savedSig.keys()]) {
    if (!present.has(name)) { savedSig.delete(name); store.remove(saveKey(name)).catch(() => {}); }
  }
}

// ---- input ----------------------------------------------------------------------------------------
// The joystick and the buttons of a touch screen (touch.js); Touch controls in the Controls section: automatic, on or off.
let touch = null;
let touchMode = ['auto', 'on', 'off'].includes(prefs.get('touch', 'auto')) ? prefs.get('touch', 'auto') : 'auto';
el.touchMode.value = touchMode;
el.touchMode.addEventListener('change', () => {
  touchMode = el.touchMode.value;
  prefs.set('touch', touchMode);
});
// Joystick sensitivity (Controls), in percent: 100 is the ship's top speed with the stick at its rim.
let stickSens = Math.min(250, Math.max(50, Number(prefs.get('stick', '100')) || 100));
el.stickSens.value = String(stickSens);
el.stickSens.addEventListener('input', () => {
  stickSens = Number(el.stickSens.value);
  prefs.set('stick', String(stickSens));
});
// On-screen keyboard (User Interface): the one touch.js draws (the default), or the device's own.
let oskKind = prefs.get('osk', 'page') === 'device' ? 'device' : 'page';
el.osk.value = oskKind;
el.osk.addEventListener('change', () => {
  oskKind = el.osk.value;
  prefs.set('osk', oskKind);
});
function attachTouch() {
  if (touch) return;
  touch = createTouch({
    frame: el.frame,
    canvas: el.canvas,
    scancodes: SCANCODES,
    key: (sc, down) => { if (M && running) M._wasm_key_event(sc, down ? 1 : 0); },
    stick: (x, y, on) => { if (M && running) M._wasm_touch_stick?.(x, y, on ? 1 : 0); },
    running: () => running && el.overlay.hidden,
    playing: () => M?._wasm_touch_playing?.() === 1,
    text: () => M?._wasm_touch_text?.() === 1,
    mode: () => touchMode,
    board: () => oskKind,
    sensitivity: () => stickSens / 100,
    steer: () => touchSteering(),
    changed: () => updateControlUi(),
    relayout: () => { if (wantsBig()) updateScaling(); updateScanMask(); },
  });
}

let inputAttached = false;
const keysDown = new Set();
let captureWanted = false, locked = false;
// A click on the game with the mouse captures it (Controls, Capture mouse on click, raptor.autocapture: on unless turned off), as the Capture mouse button does.
let autoCapture = prefs.get('autocapture', '1') === '1';
let remX = 0, remY = 0;
let buttons = 0;

function attachInput() {
  if (inputAttached) return;
  inputAttached = true;

  // Browsers only start audio after a click or key press.
  addEventListener('keydown', () => sound && sound.unlock(), true);
  addEventListener('pointerdown', () => sound && sound.unlock(), true);

  // the bar and its panel have the keyboard for themselves (Enter, Space and the arrows work them; they must not reach the game)
  const inBar = (e) => e.target instanceof Element && !!e.target.closest('#bar, #b-mini');                        // (the bar and the minimal icon: their keys are not the game's)
  const gameHasKeyboard = (e) => running && el.overlay.hidden && !(e.target instanceof HTMLInputElement) && !inBar(e);

  addEventListener('keydown', (e) => {
    if (!gameHasKeyboard(e) || browserOnlyKey(e)) return;
    const sc = SCANCODES[e.code];
    if (!sc) return;
    if (!browserKeepsKey(e)) e.preventDefault();
    keysDown.add(e.code);
    M._wasm_key_event(sc, 1);               // auto-repeat is forwarded: the real keyboard repeats too
  }, true);

  addEventListener('keyup', (e) => {
    const sc = SCANCODES[e.code];
    if (!sc || !running || browserOnlyKey(e) || inBar(e)) return;
    if (!browserKeepsKey(e)) e.preventDefault();
    keysDown.delete(e.code);
    M._wasm_key_event(sc, 0);
  }, true);

  // Losing focus must not leave keys or buttons "held" inside the game.
  addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });

  const rect = () => el.canvas.getBoundingClientRect();
  const sendAbs = (e) => {
    const r = rect();
    const x = Math.min(639, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * 640)));
    const y = Math.min(199, Math.max(0, Math.floor(((e.clientY - r.top) / r.height) * 200)));
    M._wasm_pointer_event(0, x, y, buttons);
  };
  const sendRel = (e) => {
    const r = rect();
    remX += e.movementX * (640 / r.width);
    remY += e.movementY * (200 / r.height);
    const dx = Math.trunc(remX), dy = Math.trunc(remY);
    remX -= dx; remY -= dy;
    M._wasm_pointer_event(1, dx, dy, buttons);
  };

  // on the window, not the canvas: a pointer that leaves the picture keeps steering at its edge instead of freezing
  // (not the touch controls' own fingers, nor, while a mission is flown with them, a finger on the picture: that would be the mouse flying the ship and firing.
  // With Steer with: Touch, that finger does fly the ship, as it moves the pointer in the menus, but presses no button: Fire is its own.  The first finger steers.)
  const flyingFinger = (e) => !!touch && touch.flying && e.pointerType !== 'mouse';
  const forTouch = (e) => !!touch && (touch.owns(e) || (flyingFinger(e) && touchSteering() !== 'touch'));
  let steerer = null;                                   // the pointer of the finger that flies
  const otherFinger = (e) => flyingFinger(e) && e.pointerId !== steerer;
  addEventListener('pointermove', (e) => {
    if (!running || forTouch(e) || otherFinger(e)) return;
    if (flyingFinger(e)) buttons = 0;
    (locked ? sendRel : sendAbs)(e);
  });
  el.canvas.addEventListener('pointerdown', (e) => {
    if (!running) return;
    if (forTouch(e)) { e.preventDefault(); return; }
    if (!(touch?.typing && e.pointerType !== 'mouse')) el.canvas.focus();        // (a tap leaves the phone's keyboard up)
    // (not a finger or a pen, and not the click that only closes the settings: bar.js closes them after this)
    if (!locked && e.pointerType === 'mouse' && (captureWanted || (autoCapture && e.button === 0 && el.barPanel.hidden))) capturePointer();
    if (flyingFinger(e)) {
      if (steerer !== null) return;                     // another finger already steers
      steerer = e.pointerId;
      buttons = 0;
    } else buttons = e.buttons & 7;
    (locked ? sendRel : sendAbs)(e);
    // Not while the pointer is locked: then setPointerCapture throws InvalidStateError (pointer lock takes priority), and
    // a handler that threw before here lost every click of a captured mouse.
    if (!locked) { try { el.canvas.setPointerCapture(e.pointerId); } catch { /* the pointer was released already */ } }
    e.preventDefault();
  });
  const up = (e) => {
    const flew = e.pointerId === steerer;
    if (flew) steerer = null;
    if (!running || forTouch(e) || (flyingFinger(e) && !flew)) return;
    buttons = flew ? 0 : e.buttons & 7;
    (locked ? sendRel : sendAbs)(e);
  };
  el.canvas.addEventListener('pointerup', up);
  el.canvas.addEventListener('pointercancel', up);
  el.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  document.addEventListener('pointerlockchange', () => {
    locked = document.pointerLockElement === el.canvas;
    el.frame.classList.toggle('capture', locked);
    captureWanted = locked;                           // (the button of the bar shows it, however it was captured)
    el.capture.setAttribute('aria-pressed', String(locked));
  });
  document.addEventListener('pointerlockerror', () => captureFailed('the browser refused'));
  // a finger has no use for a captured mouse, and while the pointer is locked a touch can be reported at the wrong place (the joystick came up in a corner)
  addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse' && document.pointerLockElement) document.exitPointerLock(); }, true);
}

// Pointer lock turns the mouse into relative motion, like the DOS mouse driver
// the game was written for.  Without it the pointer is absolute and the game's
// cursor simply follows the pointer over the canvas.
async function capturePointer() {
  try {
    await el.canvas.requestPointerLock();      // older browsers return nothing and report via pointerlockerror
  } catch (e) {
    captureFailed(e.message);
  }
}
function captureFailed(why) {
  captureWanted = false;
  el.capture.setAttribute('aria-pressed', 'false');
  log(`mouse capture unavailable: ${why}`, true);
}

function releaseAll() {
  if (!M || !running) return;
  for (const code of keysDown) M._wasm_key_event(SCANCODES[code], 0);
  keysDown.clear();
  if (buttons) { buttons = 0; M._wasm_pointer_event(1, 0, 0, 0); }
}

// ---- toolbar ---------------------------------------------------------------------------------------
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) navigator.keyboard?.unlock?.(); });
function toggle(btn, on) { btn.setAttribute('aria-pressed', String(on)); return on; }
// The name of a button of the bar (index.html): what its bubble says and what a screen reader reads.
function setLabel(btn, text) {
  btn.setAttribute('aria-label', text);
  const dyn = btn.querySelector('.tip-dyn');
  if (dyn) dyn.textContent = text;
}

el.autocapture.setAttribute('aria-pressed', String(autoCapture));
el.autocapture.addEventListener('click', () => {
  autoCapture = toggle(el.autocapture, !autoCapture);
  prefs.set('autocapture', autoCapture ? '1' : '0');
  el.canvas.focus();
});
el.full.addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else if (el.frame.classList.contains('browser-full')) showToast('The browser is fullscreen: press F11 to leave it', 3000);      // (a page cannot end the browser's fullscreen)
  else el.frame.requestFullscreen?.()
    .then(() => navigator.keyboard?.lock?.(['Escape']))     // Chromium: Esc reaches the game ("Abort Mission?") instead of leaving fullscreen; hold it to leave
    .catch((e) => log(`fullscreen: ${e.message}`, true));
  el.canvas.focus();
});
el.capture.addEventListener('click', () => {
  captureWanted = !captureWanted;
  toggle(el.capture, captureWanted);
  if (captureWanted) capturePointer(); else if (document.pointerLockElement) document.exitPointerLock();
  el.canvas.focus();
});
// Shape of the picture.  The game draws 320x200 for a 4:3 monitor (tall pixels);
// 16:10 shows square pixels; "fill" stretches to the whole window (an ultrawide
// screen gets a very wide picture).
const ASPECTS = [
  { id: '4:3', label: 'Shape: 4:3 (original)', cls: '' },
  { id: '16:10', label: 'Shape: 16:10 (square pixels)', cls: 'square' },
  { id: 'fill', label: 'Shape: stretch to fill', cls: 'fill' },
];
let aspectIndex = Math.max(0, ASPECTS.findIndex((a) => a.id === prefs.get('aspect', '16:10')));
function applyAspect() {
  const a = ASPECTS[aspectIndex];
  el.frame.classList.remove('square', 'fill');
  if (a.cls) el.frame.classList.add(a.cls);
  setLabel(el.aspect, a.label);
  el.shape.value = a.id;                                      // the dropdown of the settings says the same as the button of the bar
  prefs.set('aspect', a.id);
  if (typeof updateScanMask === 'function') updateScanMask();   // (called once before the mask code has run)
}
applyAspect();
el.aspect.addEventListener('click', () => {
  aspectIndex = (aspectIndex + 1) % ASPECTS.length;
  applyAspect();
  el.canvas.focus();
});
el.shape.addEventListener('change', () => {
  aspectIndex = Math.max(0, ASPECTS.findIndex((a) => a.id === el.shape.value));
  applyAspect();
  el.canvas.focus();
});

// Sound: mute switch and volume, remembered per browser.
let volume = Math.min(1, Math.max(0, Number(prefs.get('volume', '80')) / 100));
let muted = prefs.get('muted', '0') === '1';
el.volume.value = String(Math.round(volume * 100));
let soundHinted = false;
function updateSoundUi() {
  el.sound.setAttribute('aria-pressed', String(!muted));
  setLabel(el.sound, muted ? 'Sound: off' : 'Sound: on');
  // Browsers only start audio after a click or key press: say so (once, in a toast) instead of leaving silence unexplained.
  if (!soundHinted && running && !muted && sound && sound.ctx && sound.ctx.state !== 'running') {
    soundHinted = true;
    showToast(document.getElementById('help-sound').textContent, 4000);
  }
}
el.sound.addEventListener('click', () => {
  muted = !muted;
  prefs.set('muted', muted ? '1' : '0');
  if (sound) { sound.setMuted(muted); sound.unlock(); }
  updateSoundUi();
  el.canvas.focus();
});
el.volume.addEventListener('input', () => {
  volume = Number(el.volume.value) / 100;
  prefs.set('volume', String(el.volume.value));
  if (sound) { sound.setVolume(volume); sound.unlock(); }
});
el.volume.addEventListener('change', () => el.canvas.focus());
// Music and Sound FX (the Sound section), under the master volume above: the same two volumes as the sliders of the game's Options window.  The page keeps them
// (percent), hands them to the game and follows its sliders.  The module's mix of each part is scaled by the same share too, so that, with the game's own
// level as one half of it, the taper is the master's (a square).  (The effects start at 60%, under the music's 80%, as the master starts at 80%.)
const part = (key, dflt) => { const n = Number(prefs.get(key, String(dflt))); return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : dflt; };
const mix = { sfx: part('sfxvol', 60), music: part('musicvol', 80) };
const MIX = [{ name: 'music', key: 'musicvol', input: el.musicVol }, { name: 'sfx', key: 'sfxvol', input: el.sfxVol }];   // (in the module's order: 0 music, 1 effects)
const gameLevel = (percent) => Math.round(percent * 127 / 100);
const gameHas = [-1, -1];                                       // the game's two levels as last handed over or read
const mixLevels = () => M._wasm_audio_set_levels(mix.music, mix.sfx);
function handMix(which) {
  if (!M) return;
  gameHas[which] = gameLevel(mix[MIX[which].name]);
  M._wasm_volume_set(which, gameHas[which]);
  mixLevels();
}
function applyMix() { handMix(0); handMix(1); }
// High detail (the Game section): the same setting as HIGH DETAIL / LOW DETAIL of the game's Options window.  Until it is changed, here or there, the game goes
// by its SETUP.INI.
let detail = { 0: false, 1: true }[prefs.get('detail', '')] ?? null;
let gameDetail = -1;                                            // the game's setting as last handed over or read
const showDetail = (high) => el.detail.setAttribute('aria-pressed', String(high));
const keepDetail = (high) => { detail = high; prefs.set('detail', high ? '1' : '0'); };
function handDetail() {
  if (!M || detail === null) return;
  gameDetail = detail ? 1 : 0;
  M._wasm_detail_set(gameDetail);
}
showDetail(detail ?? true);
el.detail.addEventListener('click', () => {
  keepDetail(el.detail.getAttribute('aria-pressed') !== 'true');
  showDetail(detail);
  handDetail();
  el.canvas.focus();
});
function followDetail() {
  const v = M._wasm_detail_get();
  if (v < 0 || v === gameDetail) return;
  if (gameDetail >= 0) keepDetail(!!v);                         // (the first reading is only what the game starts with)
  gameDetail = v;
  showDetail(!!v);
  el.detail.dispatchEvent(new Event('refresh'));                // (bar.js: an open Game list shows it)
}
function followGame() {
  if (!M || !running) return;
  followDetail();
  MIX.forEach(({ name, key, input }, which) => {
    const v = M._wasm_volume_get(which);
    if (v < 0 || v === gameHas[which]) return;
    gameHas[which] = v;
    mix[name] = Math.round(v * 100 / 127);
    prefs.set(key, String(mix[name]));
    input.value = String(mix[name]);
    mixLevels();
    input.dispatchEvent(new Event('refresh'));                    // (bar.js: an open Sound list shows it)
  });
}
setInterval(followGame, 200);
MIX.forEach(({ name, key, input }, which) => {
  input.value = String(mix[name]);
  input.addEventListener('input', () => {
    mix[name] = Number(input.value);
    prefs.set(key, String(mix[name]));
    handMix(which);
    if (sound) sound.unlock();
  });
});
setInterval(updateSoundUi, 500);

// Controls: the game reads `Control=` of SETUP.INI when it starts (0 keyboard, 1 mouse) and has no switch of its own.  The
// choice rewrites that line and also sets it in the running game (wasm_control_set).  The retail files and the installer's
// default say 1, the mouse; with it the movement keys steer too (patches.mjs).
const setupText = () => new TextDecoder().decode(M.FS.readFile('/game/SETUP.INI'));
function readControl(text) {
  let section = '';
  for (const line of text.split(/\r?\n/)) {
    const h = /^\s*\[(.+?)\]/.exec(line);
    if (h) section = h[1].toLowerCase();
    const m = /^\s*control\s*=\s*(\d)/i.exec(line);
    if (m && section === 'setup') return m[1];
  }
  return '0';                           // what the game assumes without the line
}
function withControl(text, value) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  let section = '', done = false;
  const out = text.split(/\r?\n/).map((line) => {
    const h = /^\s*\[(.+?)\]/.exec(line);
    if (h) section = h[1].toLowerCase();
    if (section === 'setup' && /^\s*control\s*=/i.test(line)) { done = true; return `Control=${value}`; }
    return line;
  });
  if (!done) {
    const i = out.findIndex((l) => /^\s*\[setup\]/i.test(l));
    if (i >= 0) out.splice(i + 1, 0, `Control=${value}`); else out.unshift('[Setup]', `Control=${value}`);
  }
  return out.join(eol);
}
let shownControl = '0';
// On a touch screen Steer with has two more choices, Touch (the finger on the picture) and Virtual Joystick (the default there).  They are the page's own
// (raptor.steer: 'joystick', 'touch', or 'device' once Keyboard or Mouse was picked there); the game's Control= stays Keyboard or Mouse.
const steerPick = () => { const kept = prefs.get('steer', 'joystick'); return ['joystick', 'touch', 'device'].includes(kept) ? kept : 'joystick'; };
// how touch flies a mission: 'joystick', 'touch' (which needs the game steering by mouse) or 'none'
function touchSteering() {
  const pick = steerPick();
  return pick === 'touch' ? (shownControl === '1' ? 'touch' : 'none') : pick === 'joystick' ? 'joystick' : 'none';
}
function updateControlUi() {
  if (!M) return;
  shownControl = readControl(setupText());
  const onTouch = !!touch?.shown;
  for (const o of el.control.options) if (o.value === 'touch' || o.value === 'joystick') o.hidden = !onTouch;
  el.control.dataset.game = shownControl;                                       // (bar.js asks before a choice that restarts the game)
  const how = onTouch ? touchSteering() : 'none';
  el.control.value = how !== 'none' ? how : ['0', '1'].includes(shownControl) ? shownControl : '';     // 2 (the DOS joystick) is not offered
}
el.control.addEventListener('change', async () => {
  const want = el.control.value;
  if (!M) {                                          // (the settings panel has asked already: the game restarts to steer the other way)
    el.control.value = shownControl;
    return;
  }
  const control = want === 'touch' ? '1' : want;
  if (want === 'joystick') prefs.set('steer', 'joystick');
  else if (touch?.shown) prefs.set('steer', want === 'touch' ? 'touch' : 'device');
  if (want === 'joystick' || control === shownControl) { updateControlUi(); el.canvas.focus(); return; }       // the game's own choice stays
  const live = M._wasm_control_set(Number(control));                                                             // at once, also in a mission
  const bytes = new TextEncoder().encode(withControl(setupText(), control));
  M.FS.writeFile('/game/SETUP.INI', bytes);
  try { await store.put(saveKey('SETUP.INI'), bytes); } catch (e) { storageProblem(e); }
  if (!live) { location.reload(); return; }                      // (a game that started with the DOS joystick)
  updateControlUi();
  el.canvas.focus();
});

// Music chip: which synthesiser plays the songs (4 General MIDI, the default: the SoundFont synth, with one of the SoundFonts below, TimGM6mb unless another
// is picked; 0 Nuked OPL2 Lite, 1 Nuked OPL3, 2 OPL2 Extra Lite, the port's own YM3812 model).  Remembered per browser; switching while a song plays is how they are compared.  3 was an older copy of Nuked OPL3, since removed:
// a browser that kept it gets Nuked OPL3.
let chip = Number(prefs.get('chip', '4'));
if (chip === 3) chip = 1;
if (![0, 1, 2, 4].includes(chip)) chip = 4;
// The SoundFonts of General MIDI: the ones that come with the page (web/soundfonts/, each with its licence beside it), fetched when first chosen, and 'own',
// the player's (Load SoundFont…).
const FONTS = { timgm6mb: { name: 'TimGM6mb', url: 'soundfonts/TimGM6mb.sf2' } };
let fontLoaded = '';                 // which one the synth has: a key of FONTS, 'own' or '' (none yet)
const badFonts = new Set();          // the ones that could not be fetched or used: greyed in the list
// The list also has None: no SoundFont, the music on the FM chip chosen before (raptor.opl).  Its choice is the one that is loaded and playing.
const lastOpl = () => { const n = Number(prefs.get('opl', '0')); return [0, 1, 2].includes(n) ? n : 0; };
if (chip !== 4) prefs.set('opl', String(chip));
const ownFont = () => soundfontBytes;
const fontChoice = () => {
  const kept = prefs.get('soundfont', '');
  if (FONTS[kept] || (kept === 'own' && ownFont())) return kept;
  return soundfontBytes ? 'own' : Object.keys(FONTS)[0];            // (a SoundFont loaded before there was a choice stays the one)
};
const fontName = (id) => (FONTS[id] ? FONTS[id].name : soundfontName || 'your SoundFont');
function updateChipUi() {
  [...el.chip.options].find((o) => o.value === '4').textContent = `General MIDI (${fontName(fontChoice())})`;
  el.chip.value = String(chip);
  for (const o of el.soundfont.options) {
    if (o.value === 'none') continue;
    o.hidden = o.value === 'own' && !ownFont();                        // (no row for a SoundFont of your own until one is loaded)
    o.disabled = (o.value === 'own' && !ownFont()) || badFonts.has(o.value);
    if (o.value === 'own') o.textContent = ownFont() ? fontName('own') : 'Your SoundFont';
  }
  el.soundfont.value = chip === 4 && fontLoaded === fontChoice() ? fontLoaded : 'none';
  el.soundfont.dispatchEvent(new Event('refresh'));                     // (bar.js: an open list shows it)
}
async function useFont(id) {
  let bytes = id === 'own' ? ownFont() : null;
  if (FONTS[id]) {
    try {
      const r = await fetch(FONTS[id].url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      bytes = new Uint8Array(await r.arrayBuffer());
    } catch (e) { log(`${FONTS[id].name} could not be fetched: ${e.message || e}`, true); badFonts.add(id); return false; }
  }
  if (!bytes || !sound.loadSoundFont(bytes)) { log(`${fontName(id)} could not be used: not a SoundFont (.sf2) file`, true); badFonts.add(id); return false; }
  badFonts.delete(id);
  fontLoaded = id;
  log(`SoundFont ${fontName(id)} loaded (${(bytes.length / 1048576).toFixed(1)} MB)`);
  return true;
}
// Starts the chosen chip in the module.  General MIDI first needs its SoundFont in the synth: while one is on its way, what played goes on (at the start of a
// game, the default chip).
let chipTurn = 0;
async function applyChip() {
  const turn = ++chipTurn;
  updateChipUi();
  if (!sound) return;
  if (chip === 4) {
    const id = fontChoice();
    if (fontLoaded !== id && !(await useFont(id))) { showToast(`${fontName(id)} could not be loaded`, 3000); updateChipUi(); return; }
    if (turn !== chipTurn) return;                                      // chosen again while it came
  }
  sound.setChip(chip);
  updateChipUi();
}
updateChipUi();
el.chip.addEventListener('change', () => {
  chip = Number(el.chip.value);
  prefs.set('chip', String(chip));
  if (chip !== 4) prefs.set('opl', String(chip));
  applyChip().then(() => log(`music chip: ${el.chip.selectedOptions[0].textContent}`));
  el.canvas.focus();
});
// a SoundFont picked from the General MIDI list: General MIDI, with that one.  None: back to the FM chip.
el.soundfont.addEventListener('change', () => {
  const picked = el.soundfont.value;
  if (picked !== 'none') prefs.set('soundfont', picked);
  chip = picked === 'none' ? lastOpl() : 4;
  prefs.set('chip', String(chip));
  applyChip();
  el.canvas.focus();
});
el.pickSf.addEventListener('change', async () => {
  const file = el.pickSf.files[0];
  el.pickSf.value = '';
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!sound) {                     // no game running yet: keep it for the next start
    await keepSoundFont(bytes, file.name);
    prefs.set('soundfont', 'own');
    updateChipUi();
    log(`SoundFont ${file.name} kept; it loads when a game starts`);
    return;
  }
  if (!sound.loadSoundFont(bytes)) { log(`${file.name} is not a usable SoundFont (.sf2) file`, true); return; }
  await keepSoundFont(bytes, file.name);
  badFonts.delete('own');
  fontLoaded = 'own';
  prefs.set('soundfont', 'own');
  chip = 4;                         // they picked it to hear it
  prefs.set('chip', '4');
  await applyChip();
  log(`SoundFont ${file.name} loaded (${(bytes.length / 1048576).toFixed(1)} MB); music now plays through it`);
  el.canvas.focus();
});

// Quick fades: skip palette loads that change nothing on screen (see patches.mjs).
let quickFades = prefs.get('quickFades', '1') === '1';
el.quick.setAttribute('aria-pressed', String(quickFades));
el.quick.addEventListener('click', () => {
  quickFades = !quickFades;
  el.quick.setAttribute('aria-pressed', String(quickFades));
  prefs.set('quickFades', quickFades ? '1' : '0');
  if (M) M._wasm_set_option(0, quickFades ? 1 : 0);
  el.canvas.focus();
});
el.smooth.value = String(smoothFps);
el.smooth.addEventListener('change', () => {
  smoothFps = Number(el.smooth.value);
  prefs.set('smooth', String(smoothFps));
  if (M) M._wasm_interp_enable(smoothFps ? 1 : 0);
  lastHash = -1;                                        // show the screen as it is when switching back
  applySubpixel();
  el.canvas.focus();
});

function applySubpixel() {
  el.subpixel.disabled = smoothFps === 0;               // the scroll in between needs the pictures in between
  toggle(el.subpixel, subpixel);
  if (M) M._wasm_interp_subpixel(subpixel ? 1 : 0);
  updateScaling(true);                                  // the canvas gets (or loses) the finer grid
}
el.subpixel.addEventListener('click', () => {
  subpixel = !subpixel;
  prefs.set('subpixel', subpixel ? '1' : '0');
  applySubpixel();
  el.canvas.focus();
});

function applyWide() {
  el.frame.classList.toggle('wide', wide);
  toggle(el.wide, wide);
  prefs.set('wide', wide ? '1' : '0');
  if (typeof updateScanMask === 'function') updateScanMask();
  lastHash = -1;                                        // the backdrop needs the current picture at once
  if (M && fbPtr) drawFrame(true);
}
applyWide();
el.wide.addEventListener('click', () => {
  wide = !wide;
  applyWide();
  el.canvas.focus();
});

// The Scale dropdown shows the scale in use and greys out the ones the scaler cannot make with this renderer (all of them for the browser filters)
function syncScaleOptions() {
  const have = scalesFor(scaling), now = effScale();
  for (const o of el.scale.options) o.disabled = !have.includes(Number(o.value));
  el.scale.disabled = !have.length;
  el.scale.value = String(now);
}
function applyScaling() {
  el.scaling.value = scaling;
  syncScaleOptions();
  // the CSS then lets the browser filter (bilinear) instead of showing nearest pixels; the CRT scanlines need that to come out even
  el.frame.classList.toggle('smooth', scaling !== 'pixel' || scanMode === 'crt');
  el.scan.value = scanMode;
  if (M) M._wasm_interp_follow(scanMode === 'crt' ? 1 : 0);   // the CRT lines go with the ground: the pictures come in layers
  updateScaling(true);
  updateScanMask();
}
applySubpixel();
applyScaling();
el.scan.addEventListener('change', () => {
  scanMode = el.scan.value;
  prefs.set('scanlines', scanMode);
  applyScaling();
  el.canvas.focus();
});

// The overlay of the 'fake' and 'grille' scanlines: a canvas with one pixel for each pixel of the screen, over the picture and
// multiplied with it (CSS mix-blend-mode), so it is the same at any window size and never scaled or smoothed, which is what
// makes a one pixel row come out even.  Its pattern is a tile that repeats: two rows (the second one darkened to 1 - strength),
// and for the grille three columns, one for each of red, green and blue, which let their own colour through and darken the
// other two to 1 - strength.  Nothing changes from frame to frame, so it is only drawn when its size or mode changes.
function maskPattern(kind, strength) {
  const id = kind + strength;
  let pat = maskPatterns.get(id);
  if (!pat) {
    const cols = kind === 'grille' ? 3 : 1, tile = new ImageData(cols, 2), d = tile.data, dark = 1 - strength;
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < cols; x++) {
        const row = y ? dark : 1, o = (y * cols + x) * 4;
        d[o] = Math.round(255 * row * (cols === 3 && x !== 0 ? dark : 1));
        d[o + 1] = Math.round(255 * row * (cols === 3 && x !== 1 ? dark : 1));
        d[o + 2] = Math.round(255 * row * (cols === 3 && x !== 2 ? dark : 1));
        d[o + 3] = 255;
      }
    }
    const t = document.createElement('canvas');
    t.width = cols; t.height = 2;
    t.getContext('2d').putImageData(tile, 0, 0);
    pat = el.scanmask.getContext('2d').createPattern(t, 'repeat');
    maskPatterns.set(id, pat);
  }
  return pat;
}
function updateScanMask() {
  layoutGl();
  const m = /^(fake|grille)(\d+)$/.exec(scanMode), r = el.canvas.getBoundingClientRect(), s = el.scanmask;
  if (!m || r.width < 2 || r.height < 2) { s.style.display = 'none'; return; }
  const dpr = window.devicePixelRatio || 1, f = el.frame, fr = f.getBoundingClientRect();
  // whole pixels of the screen, so that the mask is not scaled (the last fraction of a pixel of the picture goes without)
  const w = Math.max(1, Math.floor(r.width * dpr)), h = Math.max(1, Math.floor(r.height * dpr));
  s.style.display = 'block';
  s.style.left = `${r.left - fr.left - f.clientLeft}px`;
  s.style.top = `${r.top - fr.top - f.clientTop}px`;
  s.style.width = `${w / dpr}px`;
  s.style.height = `${h / dpr}px`;
  const key = `${scanMode}:${w}x${h}`;
  if (key === maskDrawn) return;
  if (s.width !== w || s.height !== h) { s.width = w; s.height = h; }
  const c = s.getContext('2d');
  c.fillStyle = maskPattern(m[1], Number(m[2]) / 100);
  c.fillRect(0, 0, w, h);
  maskDrawn = key;
}
new ResizeObserver(updateScanMask).observe(el.frame);
document.addEventListener('fullscreenchange', updateScanMask);
el.scaling.addEventListener('change', () => {
  scaling = el.scaling.value;
  prefs.set('scaling', scaling);
  applyScaling();
  el.canvas.focus();
});
el.scale.addEventListener('change', () => {
  scalePick = Number(el.scale.value);
  prefs.set('scale', String(scalePick));
  applyScaling();
  el.canvas.focus();
});

// Brightness (the Video section): of the picture alone, whatever draws it, in percent; the scanlines over it are not brightened, so it makes up for the dark they add.
let brightness = Math.min(200, Math.max(50, Number(prefs.get('brightness', '115')) || 115));
function applyBrightness() {
  el.frame.classList.toggle('bright', brightness !== 100);        // (at 100% no filter at all: nothing more for the browser to do)
  el.frame.style.setProperty('--bright', String(brightness / 100));
}
el.brightness.value = String(brightness);
applyBrightness();
el.brightness.addEventListener('input', () => {
  brightness = Number(el.brightness.value);
  prefs.set('brightness', String(brightness));
  applyBrightness();
});

// The FPS counter: off, in the bar (bar) or over the picture in a corner is data-fps of the frame, which the stylesheet turns into where the number shows.
function applyFpsCorner() {
  el.frame.dataset.fps = fpsCorner;
  el.fpsShow.value = fpsCorner;
}
applyFpsCorner();
el.fpsShow.addEventListener('change', () => {
  fpsCorner = el.fpsShow.value;
  prefs.set('fpscorner', fpsCorner);
  applyFpsCorner();
  el.canvas.focus();
});

// ---- the renderer dropdown ---------------------------------------------------------------------------------------------------
// A canvas can have only one kind of context, so each GPU renderer has a canvas of its own, put over the game's 2D canvas (which stays
// where the mouse, the keyboard focus and the pointer lock are, drawn with nothing and made invisible while a GPU renderer is on).
const GL_VERSION = { webgl: 1, webgl2: 2 };
function glCanvasFor(name) {
  let c = el.frame.querySelector(`canvas.gl-screen[data-renderer="${name}"]`);
  if (!c) {
    c = document.createElement('canvas');
    c.className = 'gl-screen';
    c.dataset.renderer = name;
    c.setAttribute('aria-hidden', 'true');
    c.style.display = 'none';
    el.canvas.after(c);                                               // under the scanline mask, over the game's canvas
  }
  return c;
}
// the canvas of the GPU renderer in the place of the 2D canvas (the same box on the page: the 2D canvas is laid out by the CSS, this one follows it)
function layoutGl() {
  if (!rend) return;
  const r = el.canvas.getBoundingClientRect(), f = el.frame, fr = f.getBoundingClientRect(), s = rend.canvas.style;
  s.left = `${r.left - fr.left - f.clientLeft}px`;
  s.top = `${r.top - fr.top - f.clientTop}px`;
  s.width = `${r.width}px`;
  s.height = `${r.height}px`;
}
async function makeRenderer(name) {
  const cached = renderers.get(name);
  if (cached && !cached.lost) return cached;
  let r = null;
  if (name === 'webgpu') {
    const mod = await import('./gpu-renderer.js');
    r = await mod.createGPURenderer(glCanvasFor(name), { onLost: () => rendererLost(name) });
  } else {
    r = createGLRenderer(glCanvasFor(name), GL_VERSION[name], { onLost: () => rendererLost(name) });
  }
  if (r) renderers.set(name, r);
  return r;
}
function rendererLost(name) {
  const next = RENDER_CHAIN[RENDER_CHAIN.indexOf(name) + 1] || 'canvas2d';
  log(`the ${name} renderer lost its device: using ${next}`, true);
  renderers.delete(name);
  if (rendName === name) { rendName = next; applyRenderer(); }
}
let rendToken = 0;
// Starts the renderer in rendName, or the next best that the browser has (WebGPU, WebGL 2, WebGL, the 2D canvas).  `explicit`: the player chose it
// (the dropdown, the numpad): only then is it kept for the next visit; the automatic choice follows what the browser has.
async function applyRenderer(explicit = false) {
  const token = ++rendToken;
  const want = rendName;
  let next = null, used = 'canvas2d';
  if (explicit) { rendPick = want; prefs.set('renderer.pick', want); }
  for (const name of RENDER_CHAIN.slice(RENDER_CHAIN.indexOf(want))) {
    if (name === 'canvas2d') break;
    try {
      next = await makeRenderer(name);
    } catch (e) {
      log(`${name} did not start: ${(e && e.message) || e}`, explicit);
      next = null;
    }
    if (token !== rendToken) return;                                  // the choice changed while it started
    if (next) { used = name; break; }
  }
  if (used !== want) log(`${want} is not available here: using ${used}`, explicit);
  rendName = used;
  rend = next;
  el.renderer.value = rendName;
  syncGpuOnly();
  if (defaultScaling) {                                               // nothing chosen yet: the default, unless this renderer cannot do it
    defaultScaling = false;
    if (scaling === DEFAULT_SCALING && !scalesFor(scaling).length) { scaling = FALLBACK_SCALING.find((s) => s === 'pixel' || scalesFor(s).length); applyScaling(); }
  }
  syncScaleOptions();
  el.canvas.classList.toggle('gpu', !!rend);
  for (const c of el.frame.querySelectorAll('canvas.gl-screen')) c.style.display = rend && c === rend.canvas ? 'block' : 'none';
  if (rend) log(`renderer: ${rend.kind}, ${rend.info()}`);
  lastGpuFrame = null;
  dpMainPic = null;
  lastHash = -1;
  layoutGl();
  updateScaling();                                                    // (the scale in use can differ between the renderers: the size of the canvas follows)
  if (M && fbPtr) drawFrame(true);
}
{
  const has = { webgl: !!document.createElement('canvas').getContext('webgl'), webgl2: !!document.createElement('canvas').getContext('webgl2'), webgpu: 'gpu' in navigator };
  for (const o of el.renderer.options) {
    if (has[o.value] === false) { o.disabled = true; o.textContent += ' (not available)'; }
  }
}
// The scalers that exist only as shaders (no C version for the 2D canvas) are for the GPU renderers: greyed out without one
function syncGpuOnly() {
  for (const o of el.scaling.options) if ('gpu' in o.dataset) o.disabled = !rend || !rend.supports(o.value);
}
function chooseRenderer(name) {
  const opt = [...el.renderer.options].find((o) => o.value === name);
  if (!opt || opt.disabled) { showToast(`${opt ? opt.textContent.replace(' (not available)', '') : name} is not available here`); return; }
  rendName = name;
  el.renderer.value = name;
  applyRenderer(true).then(() => showToast(`Renderer: ${[...el.renderer.options].find((o) => o.value === rendName).textContent}`));
}
el.renderer.addEventListener('change', () => {
  chooseRenderer(el.renderer.value);
  el.canvas.focus();
});
el.renderer.value = rendName;
syncGpuOnly();
applyRenderer();

// A line over the picture for a moment (what the shortcut keys just did)
let toastTimer = 0;
function showToast(text, ms = 1600) {
  el.toast.textContent = text;
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('show'), ms);
}
// Shortcut keys of the page, taken before the game sees them (the game has these numpad keys too): numpad + and - go to the next and the previous choice
// of the Scaler dropdown (the ones greyed out are skipped), numpad * and / make the Scale larger and smaller, numpad 0 1 2 3 choose the renderer: Canvas 2D,
// WebGL, WebGL 2, WebGPU.  Num Lock switches Sub-pixel scroll (the keyboard's own Num Lock changes with it: a page cannot stop that).
const NUMPAD_RENDERER = { Numpad0: 'canvas2d', Numpad1: 'webgl', Numpad2: 'webgl2', Numpad3: 'webgpu' };
const NUMPAD_SCALE = { NumpadMultiply: 1, NumpadDivide: -1 };
const isShortcutKey = (e) => e.code in NUMPAD_RENDERER || e.code in NUMPAD_SCALE || e.code === 'NumpadAdd' || e.code === 'NumpadSubtract' || e.code === 'NumLock';
// the next Scale up or down among those the scaler can make; it stops at the ends
function stepScale(dir) {
  const have = [...el.scale.options].filter((o) => !o.disabled);
  if (el.scale.disabled || !have.length) { showToast('Scale: not used by this scaler'); return; }
  const now = Number(el.scale.value);
  const next = dir > 0 ? have.find((o) => Number(o.value) > now) : have.filter((o) => Number(o.value) < now).pop();
  if (!next) { showToast(`Scale: ${now}x, the ${dir > 0 ? 'largest' : 'smallest'}`); return; }
  el.scale.value = next.value;
  el.scale.dispatchEvent(new Event('change'));
  showToast(`Scale: ${effScale()}x`);
}
function toggleSubpixel() {
  if (el.subpixel.disabled) { showToast('Sub-pixel scroll needs a Smooth frame rate'); return; }
  el.subpixel.click();
  showToast(`Sub-pixel scroll: ${subpixel ? 'on' : 'off'}`);
}
function stepScaling(dir) {
  const opts = [...el.scaling.options].filter((o) => !o.disabled);
  if (!opts.length) return;
  const at = Math.max(0, opts.findIndex((o) => o.value === el.scaling.value));
  const next = opts[(at + dir + opts.length) % opts.length];
  el.scaling.value = next.value;
  el.scaling.dispatchEvent(new Event('change'));
  showToast(`Scaler: ${next.textContent}${scalesFor(scaling).length ? ` (${effScale()}x)` : ''}`);
}
addEventListener('keydown', (e) => {
  if (!isShortcutKey(e) || e.ctrlKey || e.altKey || e.metaKey || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.repeat) return;
  if (e.code === 'NumpadAdd') stepScaling(1);
  else if (e.code === 'NumpadSubtract') stepScaling(-1);
  else if (e.code in NUMPAD_SCALE) stepScale(NUMPAD_SCALE[e.code]);
  else if (e.code === 'NumLock') toggleSubpixel();
  else chooseRenderer(NUMPAD_RENDERER[e.code]);
}, true);
addEventListener('keyup', (e) => {
  if (isShortcutKey(e) && !e.ctrlKey && !e.altKey && !e.metaKey && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);
// The 'sharp' size depends on how big the picture is on the screen.
new ResizeObserver(() => { if (wantsBig()) updateScaling(); updateScanMask(); }).observe(el.canvas);
addEventListener('resize', () => { if (wantsBig()) updateScaling(); updateScanMask(); });
el.forget.addEventListener('click', async () => {
  if (!confirm('Delete the game files, saved games and SoundFont stored in this browser?')) return;
  await store.clear();
  location.reload();
});
el.restart.addEventListener('click', () => location.reload());
// From the shareware game back to the loader, to hand the page the full game's files.  A reload, because
// each edition is its own module and one page loads only one of them.
el.ownFiles.addEventListener('click', () => { location.search = '?manual'; });

// ---- loader UI ---------------------------------------------------------------------------------------
el.pickDir.addEventListener('change', async () => acceptFiles(await filesFromFileList(el.pickDir.files)));
el.pickFiles.addEventListener('change', async () => acceptFiles(await filesFromFileList(el.pickFiles.files)));
for (const ev of ['dragenter', 'dragover']) el.drop.addEventListener(ev, (e) => { e.preventDefault(); el.drop.classList.add('over'); });
for (const ev of ['dragleave', 'drop']) el.drop.addEventListener(ev, () => el.drop.classList.remove('over'));
el.drop.addEventListener('drop', async (e) => {
  e.preventDefault();
  acceptFiles(await filesFromDrop(e.dataTransfer));
});
addEventListener('dragover', (e) => e.preventDefault());     // a missed drop must not navigate away
addEventListener('drop', (e) => e.preventDefault());

// ---- start ----------------------------------------------------------------------------------------------
(async function main() {
  let stored = new Map();
  try { stored = await store.loadAll(); } catch (e) { log(`storage unavailable: ${e}`, true); }
  // the shareware game's saves are not part of the registered game's files (loadShareware reads them itself)
  for (const key of [...stored.keys()]) if (key.startsWith(SHAREWARE_SAVE_PREFIX)) stored.delete(key);
  soundfontBytes = stored.get(SOUNDFONT_KEY) || null;     // not a game file either
  soundfontName = new TextDecoder().decode(stored.get(SOUNDFONT_NAME_KEY));      // ('' when there is none)
  updateChipUi();                                         // (a kept one has its row from the start)
  stored.delete(SOUNDFONT_KEY);
  stored.delete(SOUNDFONT_NAME_KEY);
  deltaStored = stored.get(DELTA_KEY) || null;            // nor is the Delta Sector archive (addDelta)
  stored.delete(DELTA_KEY);

  window.__raptor = {   // debugging / automated tests
    get module() { return M; }, get running() { return running; },
    stat: (i) => M && M._wasm_stat(i),
    key: (code, down) => M._wasm_key_event(SCANCODES[code], down ? 1 : 0),
    text: readTextScreen,
    get audio() { return sound; },
    frame: (t) => frameLoop(t),             // one step of the paint loop (tests: a hidden page gets no animation frames)
    redraw: () => { lastHash = -1; drawFrame(true); },
    paint: () => paintIndexed(fbPtr),                 // tests and benchmarks: paint the game's VGA memory as it is, once
   // tests: draw the current picture again, now
    makeRenderer: (name) => makeRenderer(name),   // tests: a renderer by name without switching to it
    get renderer() { return rend; },
    get depixelState() { return { state: dpState, have: dpHave, viaWorker: viaWorker(), k: dpK, busy: dpBusy, sentGraph: dpSentGraph, scaling, scale: effScale(), rend: rend && rend.kind }; },
    get scales() { return scalesFor(scaling); },
  };

  const query = new URLSearchParams(location.search);
  const shareware = await hasShareware();
  el.shareware.hidden = !shareware;
  el.playShareware.addEventListener('click', playShareware);
  // ?shareware starts the bundled shareware game at once (no click: handy for tests; sound then waits for
  // the first key press, as always).
  if (shareware && query.has('shareware')) { await playShareware(); if (el.stage.hidden) showLoader(); return; }

  known = stored;
  const missing = missingFiles(stored);
  if (!missing.length) { await boot(stored); return; }
  // Data kept by an earlier visit that is not complete (for instance only the .GLB files were picked):
  // say what to add rather than starting a game that quits at once.
  const partial = [...stored.keys()].some((n) => n.endsWith('.GLB'));
  if (partial) setStatus(incompleteMessage(missing), true);

  // Nothing of the player's own: whatever game there is starts by itself, and the loader (the choices and the file picker) only appears when there is none to start, when files
  // picked before are not complete, or when it is asked for (?manual, which Use my own game files reloads to).
  const manual = query.has('manual');
  const devNames = await probeDevServer();
  if (devNames) {
    el.devLoad.hidden = false;
    el.devLoad.addEventListener('click', async () => acceptFiles(await loadFromDevServer(devNames)));
  }
  if (!manual && !partial) {
    // the dev server only exists on a developer's machine, and only offers files when it has been given a game folder; else the shareware game that comes with the page
    if (devNames) await acceptFiles(await loadFromDevServer(devNames));
    else if (shareware) await playShareware();
    if (!el.stage.hidden) return;                       // the game is running (or says why it stopped)
  }
  showLoader();
})().catch((e) => { setStatus(`Could not start: ${(e && e.message) || e}`, true); showLoader(); });
