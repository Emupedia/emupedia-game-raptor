// Raptor WASM port - browser host.
//
// The wasm module is the unmodified game plus an emulated DOS PC (wasm/platform).
// This page supplies what a PC would: a screen (the page scans the emulated VGA
// memory out onto a canvas on every animation frame), a keyboard and mouse
// (events are queued into the module), and a file system (the player's own
// game files, kept in IndexedDB).  The game's busy-wait loops are suspended by
// Asyncify/JSPI inside the module, which is what lets this page keep running.

import { SCANCODES, browserKeepsKey, browserOnlyKey } from './keymap.js';
import * as store from './store.js';
import { Sound } from './audio.js';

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
// A General MIDI SoundFont the player gave the page, for the "SoundFont" music choice (kept in the same store).
const SOUNDFONT_KEY = 'app/soundfont.sf2';
let soundfontBytes = null;           // from the store, read at start
let edition = 'registered';           // or 'shareware'; decided before the module is loaded
// Each module comes in two builds that differ only in how the game's busy-wait
// loops are suspended: JSPI (smaller, faster; Chrome/Edge 137+) and Asyncify
// (works everywhere).  ?build=jspi|asyncify forces one.
const requested = new URLSearchParams(location.search).get('build');
const VARIANT = /^[\w.-]+$/.test(requested || '') ? requested
  : typeof WebAssembly.Suspending === 'function' ? 'jspi' : 'asyncify';
const moduleDir = () => `raptor/${edition}/${VARIANT}/`;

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
  full: $('#b-full'), capture: $('#b-capture'), aspect: $('#b-aspect'), scaling: $('#scaling'), smooth: $('#smooth'), wide: $('#b-wide'), backdrop: $('#backdrop'), quick: $('#b-quick'), forget: $('#b-forget'),
  sound: $('#b-sound'), volume: $('#volume'), chip: $('#chip'), pickSf: $('#pick-sf'), control: $('#control'), storageNote: $('#storage-note'), soundHint: $('#sound-hint'),
  stats: $('#stats'), log: $('#log'), logbox: $('#logbox'),
};

// ---- preferences (per browser; the page works without them) ---------------------
const prefs = {
  get(key, dflt) { try { const v = localStorage.getItem(`raptor.${key}`); return v === null ? dflt : v; } catch { return dflt; } },
  set(key, value) { try { localStorage.setItem(`raptor.${key}`, value); } catch { /* private mode etc. */ } },
};

// ---- log ---------------------------------------------------------------------
const logLines = [];
let logDirty = false;
function log(text, isErr = false) {
  logLines.push({ text, isErr });
  if (logLines.length > 400) logLines.shift();
  if (!logDirty) { logDirty = true; requestAnimationFrame(flushLog); }
  (isErr ? console.warn : console.log)('[raptor]', text);
}
function flushLog() {
  logDirty = false;
  el.log.replaceChildren(...logLines.map((l) => {
    const d = document.createElement('div');
    d.textContent = l.text;
    if (l.isErr) d.className = 'err';
    return d;
  }));
  el.log.scrollTop = el.log.scrollHeight;
}
function setStatus(text, isError = false) {
  el.status.textContent = text;
  el.status.classList.toggle('error', isError);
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

// Development convenience: wasm/serve.mjs can expose a local game folder at game/.
async function probeDevServer() {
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
let scaling = prefs.get('scaling', 'pixel');
if (!['pixel', 'smooth', 'sharp'].includes(scaling)) scaling = 'pixel';
const srcCanvas = document.createElement('canvas');     // the plain 320x200 picture, for 'sharp'
srcCanvas.width = W; srcCanvas.height = H;
const srcCtx = srcCanvas.getContext('2d', { alpha: false });

// Frame rate: 0 draws what the game presents (23.3 fps in a mission); otherwise the pictures in between are drawn too, with
// every object at a place between its old and its new position (wasm/platform/interp.c), at most this many a second.
let smoothFps = Number(prefs.get('smooth', '0'));
if (![0, 60, 120, 1000].includes(smoothFps)) smoothFps = 0;
let lastSmooth = 0, drawn = 0;             // drawn: interpolated pictures since the last statistics update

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

  const FS = M.FS;
  FS.mkdir('/game');
  FS.chdir('/game');
  for (const [name, bytes] of files) FS.writeFile(`/game/${name}`, bytes);
  if (!files.has('SETUP.INI')) FS.writeFile('/game/SETUP.INI', DEFAULT_SETUP);

  makeCaseInsensitive(FS, FS.lookupPath('/game').node);
  updateControlUi();

  fbPtr = M._wasm_get_fb();
  M._wasm_interp_enable(smoothFps ? 1 : 0);
  palPtr = M._wasm_get_pal();
  textPtr = M._wasm_get_text();
  M._wasm_set_option(0, quickFades ? 1 : 0);

  sound = new Sound(M, { volume, muted, log });
  await sound.start(files.get('FILE0000.GLB'));
  await prepareSoundFont();             // a stored or dev-server SoundFont enables the SoundFont choice
  applyChip();                          // the remembered choice, before the game starts its sound system
  updateSoundUi();

  watchSaves(files);
  attachInput();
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
function paintIndexed(ptr) {
  const mem = M.HEAPU8;
  for (let i = 0; i < 256; i++) {
    const o = palPtr + i * 3;
    const r = mem[o] & 63, g = mem[o + 1] & 63, b = mem[o + 2] & 63;
    pal32[i] = 0xff000000 | (((b << 2) | (b >> 4)) << 16) | (((g << 2) | (g >> 4)) << 8) | ((r << 2) | (r >> 4));
  }
  for (let i = 0; i < W * H; i++) px[i] = pal32[mem[ptr + i]];
  if (scaling === 'sharp' || wide) srcCtx.putImageData(img, 0, 0);
  if (scaling === 'sharp') {
    ctx.imageSmoothingEnabled = false;                  // nearest, up to the whole multiple; the browser smooths it from there
    ctx.drawImage(srcCanvas, 0, 0, el.canvas.width, el.canvas.height);
  } else {
    ctx.putImageData(img, 0, 0);
  }
  if (wide) backdropCtx.drawImage(srcCanvas, 0, 0, el.backdrop.width, el.backdrop.height);   // the blurred sides
}

// The size of the canvas follows the scaling choice: 320x200, or for 'sharp' the next whole multiple of 320x200 above the
// size the picture has on the screen, in device pixels (each direction on its own, as skynettx/raptor does).
function updateScaling(force = false) {
  let w = W, h = H;
  if (scaling === 'sharp') {
    const r = el.canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const kx = Math.min(12, Math.max(1, Math.ceil((r.width * dpr) / W - 1e-6)));
    const ky = Math.min(20, Math.max(1, Math.ceil((r.height * dpr) / H - 1e-6)));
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

let statT = 0, statPresents = 0;
function frameLoop(t) {
  if (!M) return;
  if (running) requestAnimationFrame(frameLoop);
  if (smoothFps) {
    // in a mission: a picture between the last two steps of the game, at most smoothFps a second; elsewhere the screen as it is
    if (t - lastSmooth < 1000 / smoothFps - 3) return;
    const p = M._wasm_interp_render(performance.now());
    if (p) { paintIndexed(p); lastHash = -1; lastSmooth = t; drawn++; }
    else drawFrame();
  } else {
    drawFrame();
  }
  if (t - statT >= 1000) {
    const presents = M._wasm_stat(1);
    const dt = (t - statT) / 1000;
    if (statT) {
      const fps = Math.round((presents - statPresents) / dt);
      el.stats.textContent = fps > 0 ? `${fps} fps${smoothFps && drawn ? ` (${Math.round(drawn / dt)} drawn)` : ''}` : 'static screen';
    }
    drawn = 0;
    statT = t; statPresents = presents;
  }
}

// The browser would not keep something (private window, no quota): say so where the player can see it.
function storageProblem(e) {
  log(`could not keep data in this browser: ${(e && e.message) || e}`, true);
  el.storageNote.hidden = false;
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
let inputAttached = false;
const keysDown = new Set();
let captureWanted = false, locked = false;
let remX = 0, remY = 0;
let buttons = 0;

function attachInput() {
  if (inputAttached) return;
  inputAttached = true;

  // Browsers only start audio after a click or key press.
  addEventListener('keydown', () => sound && sound.unlock(), true);
  addEventListener('pointerdown', () => sound && sound.unlock(), true);

  const gameHasKeyboard = (e) => running && el.overlay.hidden && !(e.target instanceof HTMLInputElement);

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
    if (!sc || !running || browserOnlyKey(e)) return;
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
  addEventListener('pointermove', (e) => {
    if (!running) return;
    (locked ? sendRel : sendAbs)(e);
  });
  el.canvas.addEventListener('pointerdown', (e) => {
    if (!running) return;
    el.canvas.focus();
    if (captureWanted && !locked) capturePointer();
    el.canvas.setPointerCapture(e.pointerId);
    buttons = e.buttons & 7;
    (locked ? sendRel : sendAbs)(e);
    e.preventDefault();
  });
  const up = (e) => {
    if (!running) return;
    buttons = e.buttons & 7;
    (locked ? sendRel : sendAbs)(e);
  };
  el.canvas.addEventListener('pointerup', up);
  el.canvas.addEventListener('pointercancel', up);
  el.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  document.addEventListener('pointerlockchange', () => {
    locked = document.pointerLockElement === el.canvas;
    el.frame.classList.toggle('capture', locked);
    if (!locked) { captureWanted = false; el.capture.setAttribute('aria-pressed', 'false'); }
  });
  document.addEventListener('pointerlockerror', () => captureFailed('the browser refused'));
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

el.full.addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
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
let aspectIndex = Math.max(0, ASPECTS.findIndex((a) => a.id === prefs.get('aspect', '4:3')));
function applyAspect() {
  const a = ASPECTS[aspectIndex];
  el.frame.classList.remove('square', 'fill');
  if (a.cls) el.frame.classList.add(a.cls);
  el.aspect.textContent = a.label;
  prefs.set('aspect', a.id);
}
applyAspect();
el.aspect.addEventListener('click', () => {
  aspectIndex = (aspectIndex + 1) % ASPECTS.length;
  applyAspect();
  el.canvas.focus();
});

// Sound: mute switch and volume, remembered per browser.
let volume = Math.min(1, Math.max(0, Number(prefs.get('volume', '80')) / 100));
let muted = prefs.get('muted', '0') === '1';
el.volume.value = String(Math.round(volume * 100));
function updateSoundUi() {
  el.sound.setAttribute('aria-pressed', String(!muted));
  el.sound.textContent = muted ? 'Sound: off' : 'Sound: on';
  // Browsers only start audio after a click or key press: say so instead of leaving silence unexplained.
  el.soundHint.hidden = muted || !sound || !sound.ctx || sound.ctx.state === 'running';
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
setInterval(updateSoundUi, 500);

// Controls: the game reads `Control=` of SETUP.INI when it starts (0 keyboard, 1 mouse) and has no switch of its own, so
// the choice rewrites that line and restarts the game.  The retail files and the installer's default say 1, the mouse.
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
function updateControlUi() {
  shownControl = readControl(setupText());
  el.control.value = ['0', '1'].includes(shownControl) ? shownControl : '';     // 2 (joystick) is not offered
}
el.control.addEventListener('change', async () => {
  const want = el.control.value;
  if (!M || !confirm(`Restart the game to steer with ${want === '1' ? 'the mouse' : 'the keyboard'}? Progress in the current mission is lost.`)) {
    el.control.value = shownControl;
    return;
  }
  const bytes = new TextEncoder().encode(withControl(setupText(), want));
  M.FS.writeFile('/game/SETUP.INI', bytes);
  try { await store.put(saveKey('SETUP.INI'), bytes); } catch (e) { storageProblem(e); }
  location.reload();
});

// Music chip: which OPL emulation plays the songs (0 Nuked OPL2 Lite, 1 Nuked OPL3, 2 the port's own model).
// Remembered per browser; switching while a song plays is how the three are compared.
// 3 is skynettx's older copy of Nuked OPL3, 4 the SoundFont synth (needs a .sf2, see prepareSoundFont).
let chip = Number(prefs.get('chip', '0'));
if (![0, 1, 2, 3, 4].includes(chip)) chip = 0;
let soundfontLabel = '';             // where the loaded SoundFont came from, '' = none
const CHIP_SF_NONE = 'SoundFont (TinySoundFont): choose a .sf2 first';
function updateChipUi() {
  const opt = [...el.chip.options].find((o) => o.value === '4');
  opt.disabled = !soundfontLabel;
  opt.textContent = soundfontLabel ? `SoundFont (TinySoundFont, ${soundfontLabel})` : CHIP_SF_NONE;
  el.chip.value = String(chip === 4 && !soundfontLabel ? 0 : chip);
}
// Starts the chosen chip in the module.  A remembered SoundFont choice waits for a SoundFont.
function applyChip() {
  const want = chip === 4 && !soundfontLabel ? 0 : chip;
  if (sound) sound.setChip(want);
  updateChipUi();
}
// A SoundFont kept in this browser, or (on a developer's machine) the one the dev server offers.
async function devSoundFont() {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return null;
  try {
    const r = await fetch('game/SoundFont.sf2', { cache: 'no-store' });
    return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  } catch { return null; }
}
async function prepareSoundFont() {
  let bytes = soundfontBytes, from = 'kept in this browser';
  if (!bytes) { bytes = await devSoundFont(); from = 'from the dev server'; }
  if (!bytes) return;
  if (sound.loadSoundFont(bytes)) {
    soundfontLabel = from;
    log(`SoundFont loaded (${(bytes.length / 1048576).toFixed(1)} MB, ${from})`);
  } else {
    log('the SoundFont could not be used: not a SoundFont (.sf2) file', true);
  }
}
updateChipUi();
el.chip.addEventListener('change', () => {
  const wanted = Number(el.chip.value);
  if (sound && !sound.setChip(wanted)) { updateChipUi(); return; }          // refused: keep what plays
  chip = wanted;
  prefs.set('chip', String(chip));
  log(`music chip: ${el.chip.selectedOptions[0].textContent}`);
  el.canvas.focus();
});
el.pickSf.addEventListener('change', async () => {
  const file = el.pickSf.files[0];
  el.pickSf.value = '';
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!sound) {                     // no game running yet: keep it for the next start
    await store.put(SOUNDFONT_KEY, bytes);
    soundfontBytes = bytes;
    log(`SoundFont ${file.name} kept; it loads when a game starts`);
    return;
  }
  if (!sound.loadSoundFont(bytes)) { log(`${file.name} is not a usable SoundFont (.sf2) file`, true); return; }
  await store.put(SOUNDFONT_KEY, bytes);
  soundfontLabel = file.name;
  chip = 4;                         // they picked it to hear it
  prefs.set('chip', '4');
  sound.setChip(4);
  updateChipUi();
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
  el.canvas.focus();
});

function applyWide() {
  el.frame.classList.toggle('wide', wide);
  toggle(el.wide, wide);
  prefs.set('wide', wide ? '1' : '0');
  lastHash = -1;                                        // the backdrop needs the current picture at once
  if (M && fbPtr) drawFrame(true);
}
applyWide();
el.wide.addEventListener('click', () => {
  wide = !wide;
  applyWide();
  el.canvas.focus();
});

function applyScaling() {
  el.scaling.value = scaling;
  el.frame.classList.toggle('smooth', scaling !== 'pixel');     // the CSS then lets the browser filter (bilinear) instead of showing nearest pixels
  updateScaling(true);
}
applyScaling();
el.scaling.addEventListener('change', () => {
  scaling = el.scaling.value;
  prefs.set('scaling', scaling);
  applyScaling();
  el.canvas.focus();
});
// The 'sharp' size depends on how big the picture is on the screen.
new ResizeObserver(() => { if (scaling === 'sharp') updateScaling(); }).observe(el.canvas);
addEventListener('resize', () => { if (scaling === 'sharp') updateScaling(); });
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
  stored.delete(SOUNDFONT_KEY);

  window.__raptor = {   // debugging / automated tests
    get module() { return M; }, get running() { return running; },
    stat: (i) => M && M._wasm_stat(i),
    key: (code, down) => M._wasm_key_event(SCANCODES[code], down ? 1 : 0),
    text: readTextScreen,
    get audio() { return sound; },
    frame: (t) => frameLoop(t),             // one step of the paint loop (tests: a hidden page gets no animation frames)
  };

  const query = new URLSearchParams(location.search);
  const shareware = await hasShareware();
  el.shareware.hidden = !shareware;
  el.playShareware.addEventListener('click', playShareware);
  // ?shareware starts the bundled shareware game at once (no click: handy for tests; sound then waits for
  // the first key press, as always).
  if (shareware && query.has('shareware')) { await playShareware(); return; }

  known = stored;
  const missing = missingFiles(stored);
  if (!missing.length) { await boot(stored); return; }
  // Data kept by an earlier visit that is not complete (for instance only the .GLB files were picked):
  // say what to add rather than starting a game that quits at once.
  if ([...stored.keys()].some((n) => n.endsWith('.GLB'))) setStatus(incompleteMessage(missing), true);

  const devNames = await probeDevServer();
  if (devNames) {
    el.devLoad.hidden = false;
    el.devLoad.addEventListener('click', async () => acceptFiles(await loadFromDevServer(devNames)));
    // The dev server only exists on a developer's machine, and it only offers files when it has been given a
    // game folder: start from them without asking, unless the picker is wanted (?manual).
    if (!query.has('manual')) acceptFiles(await loadFromDevServer(devNames));
  }
})();
