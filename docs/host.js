// Raptor WASM port - browser host.
//
// The wasm module is the unmodified game plus an emulated DOS PC (wasm/platform).  This page supplies what a PC would: a screen, a keyboard and mouse and a
// file system (the player's own game files, kept in IndexedDB).  The screen, the input, the game bar and its settings are the Emupedia Shell's (EmuShell, shell/,
// a git submodule, wasm/shell): this file is what is Raptor's own - which game files, which module, SETUP.INI, saves, the music, Delta Sector, the cheats.
// The game's busy-wait loops are suspended by Asyncify/JSPI inside the module, which is what lets this page keep running.

import { createShell } from './shell/shell.js';
import * as ini from './shell/ini.js';
import { SCANCODES } from './shell/keymap.js';
import { raptorShell } from './shell-config.js';
import { createGamepad } from './gamepad.js';
import { Sound } from './audio.js';
import { buildDeltaArchive, deltaSignature, archiveSignature } from './delta.js';
import { adaptLayout } from './glb.js';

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

// ---- what the shell asks the game (shell-config.js) -------------------------------------------------------------------------------
let M = null;                 // the wasm module
let ready = false;            // the module has the game's files: SETUP.INI and the saves can be read and written
const setupText = () => new TextDecoder().decode(M.FS.readFile('/game/SETUP.INI'));
async function writeSetup(text) {
  const bytes = new TextEncoder().encode(text);
  M.FS.writeFile('/game/SETUP.INI', bytes);
  try { await store.put(saveKey('SETUP.INI'), bytes); } catch (e) { storageProblem(e); }
}
let gamepad = null;           // made once the shell is (it keeps the gamepad's settings)
const game = {
  gamepadRows: (d, ui) => (gamepad ? gamepad.rows(d, ui) : d),
  available: () => ready,
  setupText,
  writeSetup,
  delta: () => (ready ? { ...delta, wanted: prefs.get('delta', '1') === '1' } : null),
  setDelta: (on) => prefs.set('delta', on ? '1' : '0'),
  god: () => ready && prefs.get('god', '0') === '1',
  setGod: (on) => { prefs.set('god', on ? '1' : '0'); if (M) M._wasm_set_godmode(on ? 1 : 0); },       // at once, also in the middle of a mission
  eggs: () => (ready ? { bday: eggGet('bday'), secret: eggGet('secret') === 1, taiwan: taiwanOk() && eggGet('taiwan') === 1, taiwanRunning: eggTaiwanRunning, taiwanWhy: taiwanOk() ? '' : taiwanReason() } : null),
  version: () => (ready ? { version: gameVersion, versions: GAME_VERSIONS, data: dataLayout, forced: !!askedVersion } : null),
  setVersion: (v) => { if (GAME_VERSIONS.includes(v)) { prefs.set('version', v); shell.core.reload(); } },
  deathRay: () => !ready || prefs.get('deathray', '1') === '1',
  setDeathRay: (on) => { prefs.set('deathray', on ? '1' : '0'); if (M) M._wasm_set_egg(DEATH_RAY_ID, on ? 1 : 0); },       // at once, also in the middle of a mission
  setEgg: (key, value) => {
    if (!EGGS[key]) return;
    const n = typeof value === 'boolean' ? (value ? 1 : 0) : value;
    prefs.set(`egg.${key}`, String(n));
    if (M) M._wasm_set_egg(EGGS[key][0], n);                                                         // at once, but for the Taiwan edition (read as the game starts)
  },
  saveNames: () => (ready ? M.FS.readdir('/game').filter((n) => /^CHAR\d{4}\.FIL$/.test(n)).sort() : []),
  saveBytes: (name) => M.FS.readFile(`/game/${name}`),
  soundfont: () => soundfontBytes,
  soundfontName: () => soundfontName,
  // an import (the shell's Saved Data): kept in the browser's storage under the names the edition uses, which the game reads from when it starts again
  importFiles: async ({ ini: setup, saves = [], soundfont }) => {
    if (!ready) throw new Error('the game has not started');
    try {
      if (setup) await store.put(saveKey('SETUP.INI'), setup);
      for (const { name, bytes } of saves) await store.put(saveKey(name), bytes);
      if (soundfont) { await keepSoundFont(soundfont.bytes, soundfont.name); prefs.set('soundfont', 'own'); }       // (an imported settings file then has its say)
    } catch (e) { storageProblem(e); throw e; }
  },
};

// ---- the shell: the stage, the bar and its settings, the picture and the input ---------------------------------------------------------
const shell = createShell({
  ...raptorShell(game),
  steering: {
    current: () => readControl(setupText()),
    // the choice rewrites SETUP.INI's line and sets it in the running game (wasm_control_set); a game that started with the DOS joystick reads it again
    async set(value) {
      const live = M._wasm_control_set(Number(value));                                                             // at once, also in a mission
      await writeSetup(withControl(setupText(), value));
      return !!live;
    },
  },
  forget: { confirm: 'Delete the game files, saved games and SoundFont stored in this browser?', clear: () => store.clear() },
});
const { store, prefs, log, toast, storageProblem } = shell;
// the browser's gamepads play the game (gamepad.js)
gamepad = createGamepad({
  running: () => !!M && ready && shell.running,
  flying: () => M._wasm_touch_playing() === 1,
  press: (sc, down) => { if (M && shell.running) M._wasm_key_event(sc, down ? 1 : 0); },
  stick: (x, y, on) => M._wasm_touch_stick(x, y, on ? 1 : 0),
  key: (name, def) => (ready ? ini.readNumber(setupText(), 'Keyboard', name, def) : def),
}, prefs);

const $ = (sel) => document.querySelector(sel);
const el = {
  loader: $('#loader'), drop: $('#drop'), status: $('#loader-status'),
  pickDir: $('#pick-dir'), pickFiles: $('#pick-files'), devLoad: $('#dev-load'),
  shareware: $('#shareware'), playShareware: $('#play-shareware'), ownFiles: $('#b-own'),
  canvas: shell.el.canvas, quick: $('#b-quick'), detail: $('#b-detail'), smooth: $('#b-msmooth'),
  sfxVol: $('#sfxvol'), musicVol: $('#musicvol'), chip: $('#chip'), soundfont: $('#soundfont'), pickSf: $('#pick-sf'),
};

// The Easter eggs section of the settings (shell-config.js): [the number wasm_set_egg knows it by, what the game does without a choice].  bday: -1 the birthday of the date,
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
// Everything the page and the game say (the game's own output too) goes to the browser's console, with [raptor] in front (the shell's log).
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
let sound = null;             // audio output (audio.js)
let textPtr = 0;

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
  shell.show();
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
  ready = true;                       // the menus of the bar change the keys and the mouse buttons in SETUP.INI; the game reads them when it starts
  shell.attach(M);
  textPtr = M._wasm_get_text();
  M._wasm_set_option(0, quickFades ? 1 : 0);
  M._wasm_set_option(1, mouseSmooth ? 1 : 0);
  M._wasm_set_godmode(prefs.get('god', '0') === '1' ? 1 : 0);      // the Cheats section: read by the game as it starts
  for (const key of Object.keys(EGGS)) M._wasm_set_egg(EGGS[key][0], key === 'taiwan' && !taiwanOk() ? 0 : eggGet(key));      // the Easter eggs section: the same
  M._wasm_set_egg(DEATH_RAY_ID, prefs.get('deathray', '1') === '1' ? 1 : 0);
  eggTaiwanRunning = taiwanOk() && eggGet('taiwan') === 1;

  sound = new Sound(M, { volume: shell.sound.volume, muted: shell.sound.muted, log });
  await sound.start(files.get('FILE0000.GLB'));
  applyMix();
  handDetail();
  fontLoaded = '';                      // (a new synth has no SoundFont)
  applyChip();                          // the remembered choice, before the game starts its sound system (General MIDI's font may take a moment more)
  shell.sound.attach(sound);

  watchSaves(files);
  shell.start();

  try {
    // Asyncify: returns at the first suspension.  JSPI: a promise that settles when the game exits.
    Promise.resolve(M.callMain([])).catch((e) => { if (shell.running) showFailure(e); });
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
  shell.stop();
  if (document.pointerLockElement) document.exitPointerLock();
  if (sound) sound.stop();
  log(String((e && e.stack) || e), true);
  shell.showEnd('The game stopped unexpectedly', String((e && e.message) || e));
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
  shell.stop();
  if (document.pointerLockElement) document.exitPointerLock();
  if (sound) sound.stop();
  shell.video.draw(true);
  // Quitting says nothing: the DOS program's goodbye (the order screen of the shareware, the credits) stays on its text screen, unshown.  A failure explains
  // itself in the game's output.
  shell.showEnd(code === 0 ? 'Game ended' : `Game ended (exit code ${code})`, code === 0 ? '' : outputTail(10) || readTextScreen());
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
  el.detail.dispatchEvent(new Event('refresh'));                // (the shell: an open Game list shows it)
}
function followGame() {
  if (!M || !shell.running) return;
  followDetail();
  MIX.forEach(({ name, key, input }, which) => {
    const v = M._wasm_volume_get(which);
    if (v < 0 || v === gameHas[which]) return;
    gameHas[which] = v;
    mix[name] = Math.round(v * 100 / 127);
    prefs.set(key, String(mix[name]));
    input.value = String(mix[name]);
    mixLevels();
    input.dispatchEvent(new Event('refresh'));                    // (the shell: an open Sound list shows it)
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

// Controls: the game reads `Control=` of SETUP.INI when it starts (0 keyboard, 1 mouse) and has no switch of its own.  Steer with (the shell's) writes the
// line; the retail files and the installer's default say 1, the mouse; with it the movement keys steer too (patches.mjs).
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
  el.soundfont.dispatchEvent(new Event('refresh'));                     // (the shell: an open list shows it)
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
    if (fontLoaded !== id && !(await useFont(id))) { toast(`${fontName(id)} could not be loaded`, 3000); updateChipUi(); return; }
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

// Mouse smoothing (Controls, Mouse controls): on, the ship glides after the pointer as in the original; off, it makes for it at its top speed (see patches.mjs).
let mouseSmooth = prefs.get('mouseSmooth', '1') === '1';
el.smooth.setAttribute('aria-pressed', String(mouseSmooth));
el.smooth.addEventListener('click', () => {
  mouseSmooth = !mouseSmooth;
  el.smooth.setAttribute('aria-pressed', String(mouseSmooth));
  prefs.set('mouseSmooth', mouseSmooth ? '1' : '0');
  if (M) M._wasm_set_option(1, mouseSmooth ? 1 : 0);                 // at once, also in a mission
  el.canvas.focus();
});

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
    get module() { return M; }, get running() { return shell.running; },
    stat: (i) => M && M._wasm_stat(i),
    key: (code, down) => M._wasm_key_event(SCANCODES[code], down ? 1 : 0),
    text: readTextScreen,
    get audio() { return sound; },
    frame: (t) => shell.video.frame(t),             // one step of the paint loop (tests: a hidden page gets no animation frames)
    redraw: () => shell.video.redraw(),
    paint: () => shell.video.paint(),                 // tests and benchmarks: paint the game's VGA memory as it is, once
    makeRenderer: (name) => shell.video.makeRenderer(name),   // tests: a renderer by name without switching to it
    get renderer() { return shell.video.renderer; },
    get depixelState() { return shell.video.depixelState; },
    get scales() { return shell.video.scales; },
  };

  const query = new URLSearchParams(location.search);
  const shareware = await hasShareware();
  el.shareware.hidden = !shareware;
  el.playShareware.addEventListener('click', playShareware);
  // ?shareware starts the bundled shareware game at once (no click: handy for tests; sound then waits for
  // the first key press, as always).
  if (shareware && query.has('shareware')) { await playShareware(); if (shell.el.stage.hidden) showLoader(); return; }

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
    if (!shell.el.stage.hidden) return;                       // the game is running (or says why it stopped)
  }
  showLoader();
})().catch((e) => { setStatus(`Could not start: ${(e && e.message) || e}`, true); showLoader(); });
