// The bar over the bottom of the picture, and its settings panel.
//
// The bar is in index.html: icon buttons for what is used all the time (capture the mouse, widescreen filler, shape, sub-pixel scroll, sound and volume,
// fullscreen) and a gear that opens the settings panel.  This file does the two things the markup cannot:
//
//   * it shows and hides the bar: it comes when the pointer is near the bottom edge of the picture (or a finger touches it, or a button of
//     it has the keyboard focus) and goes a few seconds after the pointer leaves it, unless the panel is open, the pointer is on the bar or
//     "Keep game bar visible" is on (the choice is kept in this browser).  While the mouse is captured it stays away.
//   * it builds the settings panel from the page's own controls: the dropdowns of #settings-model (Scaler, Scale, Renderer, Scanlines,
//     Frame rate, Controls, Music chip) stay what they are, real <select>s that host.js reads and sets, and the panel lists them: a row
//     for each, the choice it holds on the right, a click opens the list of its choices (greyed ones stay greyed, as in the dropdown) and a
//     click on a choice sets the select and sends it a change event.  The buttons of the model (Quick fades, SoundFont, own game files,
//     Forget data) are rows too and are clicked for you; About opens the text of #help-about and How to play draws the keys and the buttons as they are now (the page has no
//     title or notes of its own: the picture has the window), and a warning about a browser that keeps nothing shows at the top.  The panel is rebuilt when what it shows changes (the numpad shortcuts and the
//     page itself change the selects), so it is always what the selects say.
//   * it sizes the whole of it: the UI Scale slider of the settings (75 to 400 %, kept in the browser) sets --ui on the frame, which style.css multiplies every size by.
//   * it remaps the keyboard and the mouse: Keyboard keys and Mouse buttons are views of the panel that change the keys of SETUP.INI that the game reads
//     (setup-ini.js) when it starts; a key is chosen by pressing it, a button's action from a list; the game restarts to use them.

import { SCANCODES, browserOnlyKey } from './keymap.js';
import * as setup from './setup-ini.js';
import { makeZip, readZip } from './zip.js';

const $ = (sel) => document.querySelector(sel);
const frame = $('#frame'), bar = $('#bar'), panel = $('#bar-panel'), gear = $('#b-settings'), stage = $('#stage'), canvas = $('#screen');

const SHOW_MS = 3000;                                  // how long the bar stays after the pointer left it
const PIN_KEY = 'raptor.bar';                          // 'pin' = always visible

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* the browser keeps nothing: the choice lasts until the page closes */ } },
};
let pinned = store.get(PIN_KEY) === 'pin';

// The UI Scale of the bar, its bubbles and the settings panel, in percent (the slider of the settings, before Keep game bar visible).  style.css measures them
// all in --u, one pixel times the --ui of the frame, which is this number / 100: so the sizes really change, and what the page measures of them stays true.  Kept in
// this browser under raptor.ui, so Export data has it with the other settings.
const UI_KEY = 'raptor.ui', UI_MIN = 75, UI_MAX = 400, UI_STEP = 5, UI_DEFAULT = 100;
const clampUi = (v) => {
  const n = Math.round(Number(v) / UI_STEP) * UI_STEP;
  return Number.isFinite(n) ? Math.min(UI_MAX, Math.max(UI_MIN, n)) : UI_DEFAULT;
};
let uiPct = clampUi(store.get(UI_KEY) || UI_DEFAULT);
const uiNow = () => uiPct / 100;
let uiEff = uiNow();                                            // the size in use: the one chosen, or less when the bar would not fit the window (fitBar)
let uiTimer = 0;                                                // (the slider applies its value a moment after it is let go of)
const applyUi = () => frame.style.setProperty('--ui', String(uiNow()));
applyUi();
// The bar has to fit the picture, or the buttons at its right end (Settings, and with it this very slider) cannot be reached.  So, in steps: the frame rate readout
// of the bar (the FPS counter's In the game bar) leaves when the last button would be past the picture's edge (the class bar-tight, style.css); if the buttons
// still do not fit, the whole UI is made smaller than the size chosen, just enough (the slider keeps showing the choice, and the size comes back when the window
// grows).  Measured with the real layout after each step; looked at again when the picture changes size, when the readout's text changes (it is empty at
// first and its width is that of the number) and when the FPS counter's choice or the UI Scale changes.
function fitBar() {
  const fr = frame.getBoundingClientRect();
  if (!fr.width) return;                                        // (the picture is not on the page yet)
  const over = () => $('#b-full').getBoundingClientRect().right > frame.getBoundingClientRect().right - 1;
  uiEff = uiNow();
  frame.style.setProperty('--ui', String(uiEff));
  bar.classList.remove('bar-tight');
  if (over()) bar.classList.add('bar-tight');
  for (let i = 0; i < 4 && over() && uiEff > 0.4; i++) {        // (the sizes are not all exactly in proportion: a few steps)
    const need = $('#b-full').getBoundingClientRect().right - fr.left + 8 * uiEff;     // the width the bar needs: to the last button and its padding
    uiEff = Math.max(0.4, Math.floor(100 * Math.min(uiEff * 0.99, uiEff * fr.width / need)) / 100);
    frame.style.setProperty('--ui', String(uiEff));
  }
  if (panelOpen()) fitPanel();
}
new ResizeObserver(fitBar).observe(frame);
new MutationObserver(fitBar).observe(frame, { attributes: true, attributeFilter: ['data-fps'] });
new MutationObserver(fitBar).observe($('#stats'), { childList: true, characterData: true, subtree: true });
function setUi(pct) {
  uiPct = clampUi(pct);
  store.set(UI_KEY, String(uiPct));
  applyUi();
  fitBar();
  hideTip();                                                    // the bubble would be where the row was
  if (panelOpen()) fitPanel();                                  // the panel is as high as the picture lets it be
}

// A range input (the volume of the bar, the UI Scale of the settings) is drawn by the stylesheet, so that its track and thumb follow the UI Scale; the filled part of the
// track is --p, the share of it in percent, which this keeps: when the slider is dragged or moved with the keys (input events) and when the page sets its value
// (host.js does for the volume), by wrapping the value property of that one input.
const rangeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
function syncRange(r) {
  const span = Number(r.max) - Number(r.min);
  r.style.setProperty('--p', `${span > 0 ? (100 * (Number(r.value) - Number(r.min))) / span : 0}%`);
}
function watchRange(r) {
  Object.defineProperty(r, 'value', { configurable: true, get() { return rangeValue.get.call(this); }, set(v) { rangeValue.set.call(this, v); syncRange(this); } });
  r.addEventListener('input', () => syncRange(r));
  syncRange(r);
}
watchRange($('#volume'));

// ---- showing and hiding the bar ------------------------------------------------------------------------------------------
let timer = 0, locked = false, dragging = false, overBar = false;
const panelOpen = () => !panel.hidden;

// The pointer is on the bar (anywhere in its rectangle, the gaps between the buttons too, which take no mouse events): the mouse cursor, which the
// game's picture hides because the game draws its own, is shown there (the class bar-cursor of the frame, see style.css), and the bar stays while it is.
function setOverBar(on) {
  if (on === overBar) return;
  overBar = on;
  frame.classList.toggle('bar-cursor', on);
}

function hide() {
  // (the pointer on a button of the bar, the panel or the keyboard in them keep it; :hover is on the bar while it is on one of them, though the bar
  // itself takes no mouse events; a look again in half a second, as nothing tells us when it leaves)
  if (pinned) return;
  if (dragging || overBar || panelOpen() || bar.matches(':focus-within') || bar.matches(':hover')) { clearTimeout(timer); timer = setTimeout(hide, 500); return; }
  bar.classList.add('bar-hidden');
}
function show(ms = SHOW_MS) {
  clearTimeout(timer);
  bar.classList.remove('bar-hidden');
  timer = setTimeout(hide, ms);
}
function applyPin() {
  if (pinned) { clearTimeout(timer); bar.classList.remove('bar-hidden'); } else show();
}

bar.addEventListener('focusin', () => show());
bar.addEventListener('focusout', (e) => { if (!bar.contains(e.relatedTarget)) show(); });
$('#volume').addEventListener('pointerdown', () => { dragging = true; });
addEventListener('pointerup', () => { if (dragging) { dragging = false; show(); } }, true);

// the pointer near the bottom edge of the picture; a finger or a pen anywhere on it
addEventListener('pointermove', (e) => {
  if (locked || stage.hidden) { setOverBar(false); return; }
  const r = frame.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) { setOverBar(false); return; }
  setOverBar(r.bottom - e.clientY <= bar.offsetHeight);
  if (r.bottom - e.clientY <= bar.offsetHeight + 4) show();
}, { passive: true });
frame.addEventListener('pointerleave', () => setOverBar(false));
frame.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse' && !locked) show(); }, { passive: true });

document.addEventListener('pointerlockchange', () => {
  locked = !!document.pointerLockElement;
  if (locked) { setOverBar(false); closePanel(false); clearTimeout(timer); bar.classList.add('bar-hidden'); } else show();
});
document.addEventListener('fullscreenchange', () => { show(); syncFullscreenTip(); if (panelOpen()) fitPanel(); });
// the bubble of the fullscreen button says what a click does now
function syncFullscreenTip() {
  const btn = $('#b-full'), on = !!document.fullscreenElement;
  const label = on ? 'Exit fullscreen' : 'Fullscreen';
  btn.setAttribute('aria-label', label);
  btn.querySelector('.tip-label').textContent = label;
  btn.querySelector('.tip-help').textContent = on
    ? 'Back to the page. In Chromium Esc goes to the game, so hold it to leave fullscreen too.'
    : 'Shows the game over the whole screen, with this bar. In Chromium Esc then goes to the game (it asks whether to abort a mission): hold it to leave fullscreen.';
}
new MutationObserver(() => { if (!stage.hidden) show(); }).observe(stage, { attributes: true, attributeFilter: ['hidden'] });
if (!stage.hidden) show();
bar.classList.toggle('bar-hidden', !pinned && stage.hidden);

// ---- the settings panel --------------------------------------------------------------------------------------------------
const SELECTS = ['#video', '#sound', '#controls', '#interface', '#saved'];   // the sections of the first list (Video: the scaler and what goes with it; Sound; Controls; Saved Data); the rest of the list follows
const sel = (id) => document.getElementById(id);
const labelOf = (select) => {
  const span = select.closest('label') && select.closest('label').querySelector('span');
  return span ? span.textContent.trim() : select.getAttribute('aria-label') || select.id;
};
// The text of the bubble of a setting: the start of the long description the page keeps for it (whole sentences until it has 120 characters, 300 at the
// most); each choice of the setting has its own bubble for the rest.
const helpOf = (select) => {
  const full = (select.closest('label') && select.closest('label').title) || '';
  let out = '';
  for (const sentence of full.split(/(?<=[.!?])\s+(?=[A-Z])/)) {
    out = out ? `${out} ${sentence}` : sentence;
    if (out.length >= 120) break;
  }
  if (out.length <= 300) return out;
  const cut = out.lastIndexOf(' ', 297);
  return `${out.slice(0, cut > 0 ? cut : 297)}…`;
};
const textOf = (opt) => opt.textContent.replace(/\s+/g, ' ').trim();
const chosen = (select) => { const o = select.options[select.selectedIndex]; return o ? textOf(o) : ''; };
const shareware = () => document.body.dataset.edition === 'shareware';

// null: the list of settings; else what is open: { label, select } (the choices of a dropdown) or { label, html } (a text: How to play, About)
let view = null;
let lastSig = '';
let poll = 0;

// ---- remapping: the keys and the mouse buttons of SETUP.INI -----------------------------------------------------------------------------------
// [Keyboard] key = [the name of the key, what it does, the game's default (a set 1 scancode)]
const KEY_ACTIONS = [
  ['MoveUp', 'Move up', 72, 'Moves the ship up (the keys only move it when Steer with, in Controls, is Keyboard; the mouse moves it otherwise).'],
  ['MoveDn', 'Move down', 80, 'Moves the ship down.'],
  ['MoveLeft', 'Move left', 75, 'Moves the ship to the left.'],
  ['MoveRight', 'Move right', 77, 'Moves the ship to the right.'],
  ['Fire', 'Fire guns', 29, 'Fires the guns: hold it. Works with Steer with Mouse too.'],
  ['FireSp', 'Fire special weapon', 56, 'Fires the special weapon that is selected: missiles, mines, the energy grid and so on.'],
  ['ChangeSp', 'Change special weapon', 57, 'Selects the next special weapon you have.'],
  ['MegaFire', 'Mega bomb', 54, 'Drops the mega bomb, when you have one.'],
];
// [Mouse] key = [the key, which button it is, the game button it presses by default]
const MOUSE_BUTTONS = [['Fire', 'Left button', 0], ['FireSp', 'Right button', 1], ['ChangeSp', 'Middle button', 2]];
const MOUSE_ACTIONS = [
  [0, 'Fire guns', 'Fires the guns: hold it.'],
  [1, 'Fire special weapon', 'Fires the special weapon that is selected.'],
  [2, 'Change special weapon', 'Selects the next special weapon you have.'],
  [3, 'Mega bomb', 'Drops the mega bomb, when you have one.'],
];
const KEY_NAMES = {
  0x01: 'Esc', 0x0e: 'Backspace', 0x0f: 'Tab', 0x1c: 'Enter', 0x1d: 'Ctrl', 0x2a: 'Left Shift', 0x36: 'Right Shift', 0x37: 'Numpad *', 0x38: 'Alt',
  0x39: 'Space', 0x3a: 'Caps Lock', 0x45: 'Num Lock', 0x46: 'Scroll Lock', 0x47: 'Home', 0x48: 'Up arrow', 0x49: 'Page Up', 0x4a: 'Numpad -',
  0x4b: 'Left arrow', 0x4d: 'Right arrow', 0x4e: 'Numpad +', 0x4f: 'End', 0x50: 'Down arrow', 0x51: 'Page Down', 0x52: 'Insert', 0x53: 'Delete',
};
const PUNCTUATION = { Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Backquote: '`', Backslash: '\\', Comma: ',', Period: '.', Slash: '/', IntlBackslash: '\\ (ISO)' };
// the name of a key by its scancode (the keys that share one, like the arrows and the keypad, are one key to the game)
function keyLabel(sc) {
  if (KEY_NAMES[sc]) return KEY_NAMES[sc];
  for (const [code, v] of Object.entries(SCANCODES)) {
    if (v !== sc) continue;
    let m = /^(?:Key|Digit)(.)$/.exec(code);
    if (m) return m[1];
    m = /^Numpad(\d)$/.exec(code);
    if (m) return `Numpad ${m[1]}`;
    if (/^F\d+$/.test(code)) return code;
    if (PUNCTUATION[code]) return PUNCTUATION[code];
  }
  return `key ${sc}`;
}
const keyOf = (key, def) => setup.readNumber('Keyboard', key, def);

let capturing = null;                                  // { key } while the panel waits for the key to give an action
let captureNote = '';
let restartNote = false;                               // something was changed: the game has to restart to use it

function startCapture(key) {
  capturing = { key };
  captureNote = '';
  render();
}
function stopCapture() {
  capturing = null;
  captureNote = '';
}
// while a key is waited for, every key goes here, before anything else on the page (the numpad shortcuts included): this file is loaded before host.js
addEventListener('keydown', (e) => {
  if (!capturing) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.repeat) return;
  if (e.code === 'Escape') { stopCapture(); render(); return; }
  const sc = SCANCODES[e.code];
  if (!sc || browserOnlyKey(e)) { captureNote = `${e.key.length === 1 ? e.key.toUpperCase() : e.code} cannot be used for the game.`; render(); return; }
  bindKey(capturing.key, sc);
}, true);
addEventListener('keyup', (e) => {
  if (!capturing) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);

async function bindKey(key, sc) {
  stopCapture();
  const entries = [['Keyboard', key, sc]];
  const mine = KEY_ACTIONS.find((a) => a[0] === key);
  for (const [k, , def] of KEY_ACTIONS) {                      // another action that has this key takes the one this action had: no key is bound twice
    if (k !== key && keyOf(k, def) === sc) entries.push(['Keyboard', k, keyOf(key, mine[2])]);
  }
  await setup.write(entries);
  restartNote = true;
  render();
}
async function resetKeys() {
  await setup.write(KEY_ACTIONS.map(([k, , def]) => ['Keyboard', k, def]));
  restartNote = true;
  render();
}
async function resetMouse() {
  await setup.write(MOUSE_BUTTONS.map(([k, , def]) => ['Mouse', k, def]));
  restartNote = true;
  render();
}
async function setMouse(key, action) {
  await setup.write([['Mouse', key, action]]);
  restartNote = true;
  view = view.parent;
  render(true);
}
function restartNow() {
  if (confirm('Restart the game to use the new keys and buttons? Progress in the current mission is lost.')) setup.restart();
}
// the lines that say the game has to restart, at the top of a view of the remapping
function restartRows(d) {
  if (!restartNote) return;
  d.push({ kind: 'note', label: 'Saved in SETUP.INI. The game reads it when it starts, so restart it to use the change.' });
  d.push({ kind: 'action', label: 'Restart the game', help: 'Restarts the game now, which reads the new keys and buttons. Progress in the current mission is lost.', act: restartNow });
}
// a row that opens the list of the choices of a dropdown of the page (from whichever view it is in: the back button comes back to that view)
function selectRow(select) {
  const off = select.disabled || [...select.options].every((o) => o.disabled);
  return { kind: 'go', label: labelOf(select), value: off ? '—' : chosen(select), disabled: off, help: helpOf(select), act: () => { view = { label: labelOf(select), select, parent: view }; render(true); } };
}
// the Video section: the scaler and its scale, the renderer, the scanlines, the frame rate, and the two switches that go with them
function describeVideo(d) {
  for (const id of ['renderer', 'smooth', 'shape', 'scale', 'scaling', 'scan']) {
    const select = sel(id);
    if (select) d.push(selectRow(select));
  }
  d.push({ kind: 'sep' });
  const quick = sel('b-quick');
  if (quick) d.push({ kind: 'toggle', label: 'Quick fades', value: quick.getAttribute('aria-pressed') === 'true' ? 'On' : 'Off', help: quick.title, act: () => { quick.click(); render(); } });
  const subpixel = sel('b-subpixel');                   // greyed while the frame rate is Original (the scroll in between needs the pictures in between)
  if (subpixel) d.push({ kind: 'toggle', label: 'Sub-pixel scroll', value: subpixel.getAttribute('aria-pressed') === 'true' ? 'On' : 'Off', disabled: subpixel.disabled, help: subpixel.title, act: () => { subpixel.click(); render(); } });
  return d;
}
// The saved pilots (the game's CHAR0000.FIL ...): each file is a PLAYEROBJ (SOURCE/PUBLIC.H) that the game encrypts with GLB_EnCrypt (GFX/GLBAPI.C), a chain
// cipher with the key "CASTLE" (gdmodestr in RAP.C) and the seed 25; the first bytes are the pilot's name (20), callsign (12), picture (int), money (DWORD).
const SAVE_KEY = 'CASTLE', SAVE_SEED = 25;
function parseSave(bytes) {
  if (bytes.length < 40) return null;
  const out = new Uint8Array(40);
  let k = SAVE_SEED % SAVE_KEY.length, prev = SAVE_KEY.charCodeAt(k);
  for (let i = 0; i < 40; i++) {                        // GLB_DeCrypt: the byte before it is the encrypted one
    out[i] = (bytes[i] - SAVE_KEY.charCodeAt(k) - prev) & 255;
    prev = bytes[i];
    if (++k >= SAVE_KEY.length) k = 0;
  }
  const text = (from, n) => { let t = ''; for (let i = from; i < from + n && out[i]; i++) t += String.fromCharCode(out[i]); return t; };
  const name = text(0, 20), callsign = text(20, 12);
  if (!name || /[^\x20-\x7e]/.test(name + callsign)) return null;       // not a pilot of this game
  return { name, callsign, money: new DataView(out.buffer).getUint32(36, true) };
}
// the Saved Data section: the games saved in this browser, and the button that forgets everything
function describeSaved(d) {
  d.push({ kind: 'grp', label: 'Game saves' });
  const names = setup.saveNames();
  if (!setup.available()) d.push({ kind: 'note', info: true, label: 'The game has not started yet.' });
  else if (!names.length) d.push({ kind: 'note', info: true, label: 'No saved games yet: the game saves your pilots as you play.' });
  for (const name of names) {
    const bytes = setup.saveBytes(name), pilot = parseSave(bytes);
    d.push({
      kind: 'info', label: pilot ? (pilot.callsign && pilot.callsign !== pilot.name ? `${pilot.name} (${pilot.callsign})` : pilot.name) : name,
      value: pilot ? `$${pilot.money.toLocaleString('en-US')}` : 'unreadable',
      help: `${name}, ${bytes.length} bytes: a pilot the game saved, with the money the pilot has. The game keeps up to ten.`,
    });
  }
  d.push({ kind: 'sep' });
  d.push({
    kind: 'action', label: 'Export data', disabled: !setup.available(),
    help: 'Downloads a ZIP file with everything this browser keeps for the game: the saved games (CHAR0000.FIL and so on), SETUP.INI (the keys, the mouse buttons and the game\'s own choices), '
      + 'the settings of this page (scaler, scale, renderer, scanlines, frame rate, sound, the bar and the rest) and the SoundFont, if you loaded one. Import data puts it all back, here or in another browser. '
      + 'The saved games and SETUP.INI are the game\'s own files: unpacked into the folder of the DOS or Steam game they are used there.',
    act: exportData,
  });
  d.push({
    kind: 'action', label: 'Import data…', disabled: !setup.available(),
    help: 'Brings back what Export data made: pick its ZIP file (loose CHAR0000.FIL, SETUP.INI, raptor-web-settings.json and .sf2 files work too). Saved games with the same number are replaced, '
      + 'the settings and SETUP.INI become the ones in the file, and the game restarts to use them.',
    act: () => { closePanel(false); importInput.click(); },
  });
  d.push({ kind: 'sep' });
  const forget = sel('b-forget');
  if (forget) d.push({ kind: 'action', danger: true, label: forget.textContent.trim(), help: forget.title, act: () => { closePanel(false); forget.click(); } });
  return d;
}
// The settings of the page: everything it keeps in this browser's localStorage under raptor. (the choices of the panel and of the bar: scaler, scale, shape,
// renderer, scanlines, frame rate, widescreen filler, quick fades, sub-pixel scroll, FPS counter, volume, music chip and the bar's own).  They go in the export as
// raptor-web-settings.json and an import puts them back as they were: what the file does not have returns to its default.
const SETTINGS_FILE = 'raptor-web-settings.json', SETTINGS_FORMAT = 'raptor-wasm-settings';
const SETTING_KEY = /^raptor\.[\w.]+$/;
function pageSettings() {
  const out = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (SETTING_KEY.test(k)) out[k] = localStorage.getItem(k);
    }
  } catch { /* the browser keeps nothing: there is nothing to export */ }
  return out;
}
function settingsFile() {
  const doc = { format: SETTINGS_FORMAT, version: 1, saved: new Date().toISOString(), edition: shareware() ? 'shareware' : 'registered', settings: pageSettings() };
  return { name: SETTINGS_FILE, bytes: new TextEncoder().encode(`${JSON.stringify(doc, null, 2)}\n`) };
}
// the settings in the bytes of a raptor-web-settings.json: {settings: {key: value}, edition}, or null when it is not one
function readSettings(bytes) {
  let doc;
  try { doc = JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; }
  if (!doc || doc.format !== SETTINGS_FORMAT || !doc.settings || typeof doc.settings !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(doc.settings)) if (SETTING_KEY.test(k) && typeof v === 'string' && v.length <= 200) out[k] = v;
  return { settings: out, edition: doc.edition === 'shareware' || doc.edition === 'registered' ? doc.edition : '' };
}
function applySettings(settings) {
  try {
    for (const k of Object.keys(pageSettings())) localStorage.removeItem(k);
    for (const [k, v] of Object.entries(settings)) localStorage.setItem(k, v);
  } catch { /* the browser keeps nothing: the settings stay as they were */ }
}

// Export data: the saved pilots, SETUP.INI, the settings of the page and the SoundFont, if there is one, in a ZIP file that the browser downloads (the shareware game
// keeps its own saves, and exports those)
function exportData() {
  const files = setup.exportFiles();
  if (!files.length) return;
  files.push(settingsFile());
  const sf = setup.soundfont();
  if (sf) files.push({ name: 'SoundFont.sf2', bytes: sf });
  const now = new Date(), pad = (n) => String(n).padStart(2, '0');
  const name = `raptor-save-data-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}.zip`;
  const url = URL.createObjectURL(new Blob([makeZip(files, now)], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Import data: the files the player picked (a ZIP file from Export data, or the files that are in one), sorted into what the game and the page know: SETUP.INI,
// saved pilots (the ones parseSave can read), raptor-web-settings.json and a SoundFont.  Asked about once, then kept, and the game restarts to read them.
const importInput = sel('pick-import');
const importable = (name) => /^(SETUP\.INI|CHAR\d{4}\.FIL)$/i.test(name) || name.toLowerCase() === SETTINGS_FILE || /\.sf2$/i.test(name);
async function readImport(picked) {
  const got = { ini: null, saves: [], settings: null, edition: '', soundfont: null, unusable: [] };
  const entries = [];
  for (const file of picked) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b) {                          // "PK": a ZIP file
      try { entries.push(...await readZip(bytes, importable)); } catch (e) { throw new Error(`${file.name}: ${e.message}`); }
    } else if (importable(file.name)) entries.push({ name: file.name, bytes });
    else got.unusable.push(file.name);
  }
  for (const { name, bytes } of entries) {
    if (/^SETUP\.INI$/i.test(name)) {
      if (bytes.length <= 65536 && /^\s*\[/m.test(new TextDecoder().decode(bytes))) got.ini = { name: 'SETUP.INI', bytes }; else got.unusable.push(name);
    } else if (/^CHAR\d{4}\.FIL$/i.test(name)) {
      const pilot = bytes.length <= 65536 ? parseSave(bytes) : null;
      if (pilot) got.saves.push({ name: name.toUpperCase(), bytes, pilot }); else got.unusable.push(name);
    } else if (name.toLowerCase() === SETTINGS_FILE) {
      const read = readSettings(bytes);
      if (read) { got.settings = read.settings; got.edition = read.edition; } else got.unusable.push(name);
    } else if (/\.sf2$/i.test(name)) {
      const riff = new TextDecoder('latin1').decode(bytes.subarray(0, 12));
      if (riff.startsWith('RIFF') && riff.endsWith('sfbk')) got.soundfont = { name, bytes }; else got.unusable.push(name);
    }
  }
  return got;
}
async function importPicked() {
  const picked = [...importInput.files];
  importInput.value = '';                                                   // (so that the same file can be picked again)
  if (!picked.length) return;
  let got;
  try { got = await readImport(picked); } catch (e) { alert(`Could not read the data: ${e.message || e}`); return; }
  const lines = [];
  if (got.saves.length) {
    const names = got.saves.map((s) => (s.pilot.callsign && s.pilot.callsign !== s.pilot.name ? `${s.pilot.name} (${s.pilot.callsign})` : s.pilot.name));
    lines.push(`• ${got.saves.length} saved ${got.saves.length === 1 ? 'game' : 'games'}: ${names.join(', ')} (a saved game with the same number is replaced)`);
  }
  if (got.settings) lines.push(`• the settings of this page (${Object.keys(got.settings).length} choices; the ones the file does not have return to their default)`);
  if (got.ini) lines.push('• SETUP.INI: the keys, the mouse buttons and the game\'s own choices');
  if (got.soundfont) lines.push(`• a SoundFont: ${got.soundfont.name} (${(got.soundfont.bytes.length / 1048576).toFixed(1)} MB)`);
  if (!lines.length) {
    alert('There is nothing in the chosen file that this game can use.\n\nChoose a ZIP file made by Export data, or its files: CHAR0000.FIL (and so on), SETUP.INI, raptor-web-settings.json or a .sf2 SoundFont.');
    return;
  }
  const other = got.edition && got.edition !== (shareware() ? 'shareware' : 'registered') ? `\n\n(The file was made by the ${got.edition} game; this is the ${shareware() ? 'shareware' : 'registered'} one.)` : '';
  const skipped = got.unusable.length ? `\n\nNot used: ${got.unusable.join(', ')}.` : '';
  if (!confirm(`Import this data into this browser?\n\n${lines.join('\n')}${other}${skipped}\n\nThe game restarts to use it: progress in the current mission is lost.`)) return;
  try {
    await setup.importFiles({ ini: got.ini && got.ini.bytes, saves: got.saves.map(({ name, bytes }) => ({ name, bytes })), soundfont: got.soundfont && got.soundfont.bytes });
  } catch (e) { alert(`This browser would not keep the data: ${e.message || e}`); return; }
  if (got.settings) applySettings(got.settings);
  setup.restart();
}
if (importInput) importInput.addEventListener('change', importPicked);

// the About section: About Raptor: Call of the Shadows and About Emupedia, each a list entry that opens its own text, and How to play
function describeAbout(d) {
  d.push({ kind: 'go', label: 'About Raptor: Call of the Shadows', help: 'The game: what it is, who made it, and what this page runs.', act: () => { view = { label: 'About Raptor: Call of the Shadows', bind: 'aboutblock', block: 'game', parent: view }; render(true); } });
  d.push({ kind: 'go', label: 'About Emupedia', help: 'The nonprofit project this page is part of: a hub and community for video game preservation and computer history.', act: () => { view = { label: 'About Emupedia', bind: 'aboutblock', block: 'emupedia', parent: view }; render(true); } });
  d.push({ kind: 'sep' });
  d.push({ kind: 'go', label: 'How to play', help: 'The keys and the mouse buttons as they are set now, the special weapons, what P, F1 and Esc do, and the shortcut keys of the page.', act: () => { view = { label: 'How to play', bind: 'howto', parent: view }; render(true); } });
  return d;
}
// the Controls section: how the ship is steered (the dropdown of the page: keyboard or mouse), then the remapping of the keys and of the mouse buttons
function describeControls(d) {
  const steer = sel('control');
  if (steer) {
    const off = steer.disabled || [...steer.options].every((o) => o.disabled);
    d.push({ kind: 'go', label: labelOf(steer), value: off ? '—' : chosen(steer), disabled: off, help: helpOf(steer), act: () => { view = { label: labelOf(steer), select: steer, parent: view }; render(true); } });
  }
  d.push({ kind: 'go', label: 'Keyboard keys', help: 'Choose the key of each action: move, fire, special weapon, change weapon, mega bomb. Written to SETUP.INI, which the game reads when it starts.', act: () => { view = { label: 'Keyboard keys', bind: 'keys', parent: view }; render(true); } });
  d.push({ kind: 'go', label: 'Mouse buttons', help: 'Choose what the left, right and middle button of the mouse do. Written to SETUP.INI, which the game reads when it starts.', act: () => { view = { label: 'Mouse buttons', bind: 'mouse', parent: view }; render(true); } });
  return d;
}
// the User Interface section: the FPS counter, the widescreen filler, the UI Scale of the bar and the menus, and whether the game bar stays visible
function describeInterface(d) {
  const fps = sel('fpsshow');
  if (fps) d.push(selectRow(fps));
  const wide = sel('b-wide');                           // the button of the bar: its bubble has the explanation
  if (wide) d.push({ kind: 'toggle', label: 'Widescreen filler', value: wide.getAttribute('aria-pressed') === 'true' ? 'On' : 'Off', help: wide.querySelector('.tip-help').textContent, act: () => { wide.click(); render(); } });
  d.push({
    kind: 'range', label: 'UI Scale', min: UI_MIN, max: UI_MAX, step: UI_STEP, get: () => uiPct, set: setUi,
    help: 'How large the game bar, its bubbles and these menus are, from 75% to 400% (double-click the slider to go back to 100%). Kept in this browser, and in Export data.',
  });
  d.push({ kind: 'toggle', label: 'Keep game bar visible', value: pinned ? 'On' : 'Off', help: 'On: the bar stays over the bottom of the picture. Off: it shows when the pointer is near the bottom edge and hides a few seconds later.', act: () => { pinned = !pinned; store.set(PIN_KEY, pinned ? 'pin' : 'auto'); applyPin(); render(); } });
  return d;
}
// the Sound section: which chip or synthesiser plays the music (the dropdown of the page) and the SoundFont file for the SoundFont choice
function describeSound(d) {
  const chip = sel('chip');
  if (chip) {
    const off = chip.disabled || [...chip.options].every((o) => o.disabled);
    d.push({ kind: 'go', label: labelOf(chip), value: off ? '—' : chosen(chip), disabled: off, help: helpOf(chip), act: () => { view = { label: labelOf(chip), select: chip, parent: view }; render(true); } });
  }
  const pick = sel('pick-sf');
  if (pick) {
    const sf = chip && [...chip.options].find((o) => o.value === '4');                  // the SoundFont choice is greyed until a file has been loaded
    d.push({ kind: 'action', label: 'SoundFont…', value: sf ? (sf.disabled ? 'none loaded' : 'loaded') : undefined, help: pick.closest('label').title, act: () => { closePanel(false); pick.click(); } });
  }
  return d;
}
function describeKeys(d) {
  if (!setup.available()) { d.push({ kind: 'note', info: true, label: 'The game has not started yet.' }); return d; }
  restartRows(d);
  if (capturing) d.push({ kind: 'note', info: !captureNote, label: captureNote || 'Press the key to use, or Esc to leave it as it is.' });
  for (const [key, name, def, help] of KEY_ACTIONS) {
    const listening = !!capturing && capturing.key === key;
    d.push({ kind: 'bind', label: name, value: listening ? 'Press a key…' : keyLabel(keyOf(key, def)), listening, help, act: () => startCapture(key) });
  }
  d.push({ kind: 'sep' });
  d.push({ kind: 'action', label: 'Reset the keys', help: 'Gives every action the key the game has by default: arrows, Ctrl, Alt, Space and Right Shift.', act: resetKeys });
  return d;
}
function describeMouse(d) {
  if (!setup.available()) { d.push({ kind: 'note', info: true, label: 'The game has not started yet.' }); return d; }
  restartRows(d);
  for (const [key, name, def] of MOUSE_BUTTONS) {
    const now = setup.readNumber('Mouse', key, def), action = MOUSE_ACTIONS.find((a) => a[0] === now);
    d.push({
      kind: 'go', label: name, value: action ? action[1] : `button ${now}`,
      help: `What the ${name.toLowerCase()} of the mouse does in the game. Only used when Steer with is Mouse.`,
      act: () => { view = { label: name, parent: view, choice: { key, def } }; render(true); },
    });
  }
  d.push({ kind: 'sep' });
  d.push({ kind: 'action', label: 'Reset the buttons', help: 'Left fires the guns, right fires the special weapon, middle changes it: what the game has by default.', act: resetMouse });
  return d;
}
function describeChoice(d) {
  const { key, def } = view.choice, now = setup.readNumber('Mouse', key, def);
  for (const [value, name, help] of MOUSE_ACTIONS) d.push({ kind: 'opt', label: name, checked: now === value, help, act: () => setMouse(key, value) });
  return d;
}

// ---- How to play: the keys and the mouse buttons as SETUP.INI has them now, drawn with the keys of web/keys/ (the keyboard set of ssf2hd) -------------------------
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const DIGIT_CAPS = ['ZERO', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE'];
// the file (web/keys/NAME.svg) that shows a key, by its KeyboardEvent.code; the keys that are two keys tall on a keyboard (Enter, keypad + and Enter) have none
// and are drawn as text on a key of the same look
const CAP_FILES = {
  Escape: 'ESC', Backspace: 'BACKSPACE', Tab: 'TAB', CapsLock: 'CAPS_LOCK', ShiftLeft: 'SHIFT', ShiftRight: 'SHIFT', ControlLeft: 'CTRL', ControlRight: 'CTRL',
  AltLeft: 'ALT', AltRight: 'ALT', Space: 'SPACE', NumLock: 'num-lock', ScrollLock: 'scroll-lock', Home: 'HOME', End: 'END', PageUp: 'PAGE_UP', PageDown: 'PAGE_DOWN',
  Insert: 'INSERT', Delete: 'DELETE', ArrowUp: 'UP', ArrowDown: 'DOWN', ArrowLeft: 'LEFT', ArrowRight: 'RIGHT', Minus: 'MINUS', Equal: 'PLUS', BracketLeft: 'OPEN_BRACKET',
  BracketRight: 'CLOSED_BRACKET', Semicolon: 'SEMICOLON', Quote: 'QUOTES', Backquote: 'BACKTICK', Backslash: 'BACK_SLASH', IntlBackslash: 'BACK_SLASH', Comma: 'COMMA',
  Period: 'PERIOD', Slash: 'FORWARD_SLASH', NumpadSubtract: 'keypad-minus', NumpadMultiply: 'keypad-asterix', NumpadDivide: 'keypad-slash', NumpadDecimal: 'keypad-period',
};
function capFile(code) {
  let m;
  if ((m = /^Key([A-Z])$/.exec(code))) return m[1];
  if ((m = /^Digit(\d)$/.exec(code))) return DIGIT_CAPS[Number(m[1])];
  if (/^F(?:[1-9]|1[0-2])$/.test(code)) return code;
  if ((m = /^Numpad(\d)$/.exec(code))) return `keypad-${m[1]}`;
  return CAP_FILES[code] || null;
}
// the key the game means by a scancode: the one that is not on the keypad, or on the right, when two share it (the arrows and the keypad are one key to the game)
function codeOfScan(sc) {
  const codes = Object.entries(SCANCODES).filter(([, v]) => v === sc).map(([c]) => c);
  return codes.find((c) => !/^Numpad/.test(c) && !/Right$/.test(c)) || codes.find((c) => !/^Numpad/.test(c)) || codes[0] || '';
}
const capCode = (code, name) => {
  const file = capFile(code);
  return file ? `<img class="cap" src="keys/${file}.svg" alt="${esc(name)}" title="${esc(name)}">` : `<span class="cap cap-text" title="${esc(name)}">${esc(name)}</span>`;
};
const capScan = (sc) => capCode(codeOfScan(sc), keyLabel(sc));
const capText = (name) => `<span class="cap cap-text" title="${esc(name)}">${esc(name)}</span>`;           // a key drawn as text, of the same look
// the colour of what a button does, the same for the key, the mouse button and the dot: 0 guns, 1 special weapon, 2 change weapon, 3 mega bomb
const dot = (a) => `<span class="dot a${a}" aria-hidden="true"></span>`;
const keyRow = (caps, text, a) => `<li>${caps.startsWith('<span class="caps') ? caps : `<span class="caps">${caps}</span>`}<span class="what">${a === undefined ? '' : dot(a)}${text}</span></li>`;
const mouseSvg = (acts) => `<svg class="mouse" viewBox="0 0 64 88" aria-hidden="true">`
  + '<rect class="mbody" x="4" y="4" width="56" height="80" rx="26"/>'
  + `<path class="mbtn a${acts[0]}" d="M4 30A26 26 0 0 1 30 4H31V40H4Z"/><path class="mbtn a${acts[1]}" d="M60 30A26 26 0 0 0 34 4H33V40H60Z"/>`
  + `<rect class="mbtn a${acts[2]}" x="28" y="14" width="8" height="18" rx="4"/><path class="mline" d="M4 40H60"/></svg>`;
function howToHtml() {
  const key = (name, def) => keyOf(name, def);
  const steerWithMouse = (sel('control') ? sel('control').value : '1') === '1';
  const mouse = MOUSE_BUTTONS.map(([k, name, def]) => {
    const a = setup.readNumber('Mouse', k, def), act = MOUSE_ACTIONS.find((x) => x[0] === a);
    return { name, a, text: act ? act[1] : `Button ${a}` };
  });
  const tag = '<span class="tag">in use</span>';
  const mouseSec = `<section class="how-sec"><h3>Mouse ${steerWithMouse ? tag : ''}</h3>`
    + `<div class="how-mouse">${mouseSvg(mouse.map((m) => m.a))}<ul class="how-list">${mouse.map((m) => `<li><b>${m.name}</b><span class="what">${dot(m.a)}${m.text}</span></li>`).join('')}</ul></div>`
    + `<p class="how-note">${steerWithMouse ? 'The ship follows the pointer. The keys for the guns, the special weapon and the mega bomb work with the mouse as well.' : 'Used when Steer with is Mouse: the ship then follows the pointer.'}</p></section>`;
  const [up, dn, lf, rt] = [['MoveUp', 72], ['MoveDn', 80], ['MoveLeft', 75], ['MoveRight', 77]].map(([k, def]) => key(k, def));
  const keyboardSec = `<section class="how-sec"><h3>Keyboard ${steerWithMouse ? '' : tag}</h3><ul class="how-keys">`
    + keyRow(`<span class="caps arrows"><span></span>${capScan(up)}<span></span>${capScan(lf)}${capScan(dn)}${capScan(rt)}</span>`, 'Move the ship')
    + `${keyRow(capScan(key('Fire', 29)), 'Fire guns', 0)}${keyRow(capScan(key('FireSp', 56)), 'Fire special weapon', 1)}`
    + `${keyRow(capScan(key('ChangeSp', 57)), 'Change special weapon', 2)}${keyRow(capScan(key('MegaFire', 54)), 'Mega bomb', 3)}</ul></section>`;
  const specials = [['Digit1', '1'], ['Digit2', '2'], ['Digit3', '3'], ['Digit4', '4'], ['Digit5', '5'], ['Digit6', '6'], ['Digit7', '7'], ['Digit8', '8'], ['Digit9', '9'], ['Digit0', '0'], ['Minus', '-']];
  const weaponSec = '<section class="how-sec"><h3>Special weapons</h3>'
    + `<div class="caps six">${specials.map(([c, n]) => capCode(c, n)).join('')}</div>`
    + '<p class="how-note">Press the number of a special weapon you have to select it, instead of stepping through them.</p></section>';
  const playSec = '<section class="how-sec"><h3>While you play</h3><ul class="how-keys">'
    + keyRow(capCode('KeyP', 'P'), 'Pause') + keyRow(capCode('F1', 'F1'), 'The game\'s help') + keyRow(capCode('Escape', 'Esc'), 'Abort the mission (it asks first)') + '</ul></section>';
  const pageSec = '<section class="how-sec"><h3>This page</h3><ul class="how-keys compact">'
    + keyRow(`${capText('Num +')}${capText('Num −')}`, 'Next and previous scaler')
    + keyRow(capText('Num 0–3'), 'Canvas 2D, WebGL, WebGL 2 or WebGPU as the renderer')
    + `${keyRow(capCode('Escape', 'Esc'), 'Lets go of the mouse when Capture mouse has locked it to the game')}</ul>`
    + '<p class="how-note">The bar over the bottom of the picture comes when the pointer is near the bottom edge. Keys and buttons are changed under Controls in the settings.</p></section>';
  return `<div class="how">${steerWithMouse ? mouseSec + keyboardSec : keyboardSec + mouseSec}${weaponSec}${playSec}${pageSec}</div>`;
}

// the text of one block of #help-about (data-about: game or emupedia: the logo, the name and the description), with the shareware paragraph only for the shareware game
const aboutHtml = (block) => {
  const copy = $(`#help-about [data-about="${block}"]`).cloneNode(true);
  if (!shareware()) copy.querySelectorAll('[data-only="shareware"]').forEach((n) => n.remove());
  return copy.outerHTML;                               // (with the block itself: its class styles the name and the logo)
};

function describe() {
  const d = [];
  if (view) {
    d.push({ kind: 'back', label: view.label, act: () => { stopCapture(); view = view.parent || null; render(true); } });
    if (view.html !== undefined) { d.push({ kind: 'text', html: view.html }); return d; }
    if (view.bind === 'video') return describeVideo(d);
    if (view.bind === 'about') return describeAbout(d);
    if (view.bind === 'aboutblock') { d.push({ kind: 'text', html: aboutHtml(view.block) }); return d; }
    if (view.bind === 'howto') { d.push({ kind: 'text', html: howToHtml() }); return d; }
    if (view.bind === 'saved') return describeSaved(d);
    if (view.bind === 'controls') return describeControls(d);
    if (view.bind === 'interface') return describeInterface(d);
    if (view.bind === 'sound') return describeSound(d);
    if (view.bind === 'keys') return describeKeys(d);
    if (view.bind === 'mouse') return describeMouse(d);
    if (view.choice) return describeChoice(d);
    const select = view.select;
    const add = (opt) => d.push({
      kind: 'opt', label: textOf(opt), checked: select.value === opt.value, disabled: opt.disabled, help: opt.dataset.help || '',
      act: () => { select.value = opt.value; select.dispatchEvent(new Event('change', { bubbles: true })); render(); },
    });
    for (const child of select.children) {
      if (child.tagName === 'OPTGROUP') {
        d.push({ kind: 'grp', label: child.label });
        for (const opt of child.children) add(opt);
      } else add(child);
    }
    return d;
  }
  if (document.body.dataset.storage === 'problem') d.push({ kind: 'note', label: $('#help-storage').textContent });
  for (const id of SELECTS) {
    if (id === '#video') {
      const scaler = sel('scaling');
      d.push({ kind: 'go', label: 'Video', value: scaler ? chosen(scaler) : '', help: 'How the picture is made and shown: the scaler and its scale, the renderer, scanlines, the frame rate, quick fades and the sub-pixel scroll.', act: () => { view = { label: 'Video', bind: 'video' }; render(true); } });
      continue;
    }
    if (id === '#controls') {
      const steer = sel('control');
      d.push({ kind: 'go', label: 'Controls', value: steer ? chosen(steer) : '', help: 'How the ship is steered, and which keys and mouse buttons do what.', act: () => { view = { label: 'Controls', bind: 'controls' }; render(true); } });
      continue;
    }
    if (id === '#interface') {
      d.push({ kind: 'go', label: 'User Interface', value: `${uiPct}%`, help: 'How the page looks around the picture: the FPS counter, the widescreen filler, the UI Scale of the game bar and these menus, and whether the game bar stays visible.', act: () => { view = { label: 'User Interface', bind: 'interface' }; render(true); } });
      continue;
    }
    if (id === '#saved') {
      const n = setup.saveNames().length;
      d.push({ kind: 'go', label: 'Saved Data', value: n ? `${n} saved ${n === 1 ? 'game' : 'games'}` : 'no saved games', help: 'The games saved in this browser (the pilots), exporting and importing them together with all your settings, and deleting everything the browser keeps: the game files, the saves and the SoundFont.', act: () => { view = { label: 'Saved Data', bind: 'saved' }; render(true); } });
      continue;
    }
    if (id === '#sound') {
      const chip = sel('chip');
      d.push({ kind: 'go', label: 'Sound', value: chip ? chosen(chip) : '', help: 'Which chip or synthesiser plays the music, and the SoundFont for the SoundFont choice.', act: () => { view = { label: 'Sound', bind: 'sound' }; render(true); } });
      continue;
    }
    const select = sel(id);
    if (!select) continue;
    d.push(selectRow(select));
  }
  const own = sel('b-own');
  if (own && shareware()) { d.push({ kind: 'sep' }); d.push({ kind: 'action', label: own.textContent.trim(), help: own.title, act: () => own.click() }); }
  d.push({ kind: 'sep' });
  d.push({ kind: 'go', label: 'About', help: 'About the game and about Emupedia, and How to play: the keys and the mouse buttons as they are set now, the special weapons and the shortcut keys of the page.', act: () => { view = { label: 'About', bind: 'about' }; render(true); } });
  return d;
}

function node(item) {
  if (item.kind === 'sep') { const s = document.createElement('div'); s.className = 'sep'; s.setAttribute('role', 'separator'); return s; }
  if (item.kind === 'grp') { const g = document.createElement('div'); g.className = 'grp'; g.setAttribute('role', 'presentation'); g.textContent = item.label; return g; }
  if (item.kind === 'note') { const n = document.createElement('div'); n.className = item.info ? 'note' : 'note warn'; n.setAttribute('role', 'note'); n.textContent = item.label; return n; }
  if (item.kind === 'info') {
    const r = document.createElement('div');
    r.className = 'pinfo';
    r.setAttribute('role', 'listitem');
    if (item.help) { r.dataset.help = item.help; r.dataset.tip = item.label; }
    const l = document.createElement('span'); l.className = 'rl'; l.textContent = item.label; r.appendChild(l);
    const v = document.createElement('span'); v.className = 'rv'; v.textContent = item.value || ''; r.appendChild(v);
    return r;
  }
  if (item.kind === 'text') { const t = document.createElement('div'); t.className = 'ptext'; t.innerHTML = item.html; return t; }   // (the page's own markup, from index.html)
  if (item.kind === 'range') {
    const row = document.createElement('div'), label = document.createElement('span'), value = document.createElement('span'), input = document.createElement('input');
    row.className = 'prange';
    row.setAttribute('role', 'group');
    if (item.help) { row.dataset.help = item.help; row.dataset.tip = item.label; }
    label.className = 'rl';
    label.textContent = item.label;
    value.className = 'rv';
    input.type = 'range';
    input.min = item.min; input.max = item.max; input.step = item.step;
    watchRange(input);
    input.setAttribute('aria-label', item.label);
    const show = (v) => { input.value = v; value.textContent = `${v}%`; input.setAttribute('aria-valuetext', `${v}%`); };
    show(item.get());
    // while the slider is dragged only the number changes: the panel under the pointer would change size with every step and carry the slider away from the pointer;
    // the size is applied when it is let go of, a third of a second later (a double-click then still finds the slider where the first click left it: it goes back to 100%)
    input.addEventListener('input', () => { value.textContent = `${input.value}%`; hideTip(); });
    input.addEventListener('change', () => {
      clearTimeout(uiTimer);
      uiTimer = setTimeout(() => { item.set(Number(input.value)); show(item.get()); }, 350);
    });
    input.addEventListener('dblclick', () => { clearTimeout(uiTimer); item.set(UI_DEFAULT); show(item.get()); });
    row.append(label, input, value);
    return row;
  }
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'prow' + (item.kind === 'go' ? ' go' : '') + (item.kind === 'back' ? ' back' : '') + (item.kind === 'opt' ? ' opt' : '') + (item.danger ? ' danger' : '') + (item.listening ? ' listen' : '');
  b.setAttribute('role', item.kind === 'opt' ? 'menuitemradio' : item.kind === 'toggle' ? 'menuitemcheckbox' : 'menuitem');
  if (item.help) { b.dataset.help = item.help; b.dataset.tip = item.label; }       // the bubble of showTip, not the browser's tooltip
  if (item.kind === 'opt') {
    b.setAttribute('aria-checked', String(!!item.checked));
    const ck = document.createElement('span'); ck.className = 'ck'; ck.textContent = item.checked ? '✓' : ''; b.appendChild(ck);
  }
  if (item.kind === 'toggle') b.setAttribute('aria-checked', String(item.value === 'On'));
  const l = document.createElement('span'); l.className = 'rl'; l.textContent = item.label; b.appendChild(l);
  if (item.kind === 'toggle') {                                    // a switch, not the words On and Off (the state is aria-checked of the row, which the stylesheet draws)
    const sw = document.createElement('span'); sw.className = 'sw'; sw.setAttribute('aria-hidden', 'true'); b.appendChild(sw);
  } else if (item.value !== undefined || item.kind === 'go') {      // (a row that opens a text has an empty value: it keeps the arrow at the right edge)
    const v = document.createElement('span'); v.className = 'rv'; v.textContent = item.value || ''; b.appendChild(v);
  }
  if (item.disabled) b.setAttribute('aria-disabled', 'true');
  b.addEventListener('click', () => { if (!item.disabled) item.act(); });
  return b;
}

// the panel shows what describe() lists; it is rebuilt only when that changed (the keyboard focus and the scroll position stay)
function render(force) {
  if (panel.hidden) return;
  const items = describe();
  const sigStr = (view ? view.label : '') + JSON.stringify(items.map(({ act, ...rest }) => rest));
  if (!force && sigStr === lastSig) return;
  lastSig = sigStr;
  const rows = [...panel.querySelectorAll('.prow')];
  const focused = rows.indexOf(document.activeElement);
  const top = panel.scrollTop;
  hideTip();
  panel.replaceChildren(...items.map(node));
  panel.scrollTop = force ? 0 : top;
  if (view && view.select && force) {                   // a list of choices: show the chosen one
    const on = panel.querySelector('[aria-checked="true"]');
    if (on) on.scrollIntoView({ block: 'nearest' });
  }
  if (focused >= 0) {                                   // the keyboard was in the panel: keep it on the same row (the first of a new list)
    const again = panel.querySelectorAll('.prow')[force ? 0 : focused];
    if (again) again.focus({ preventScroll: true });
  }
}

// The bubble of a button of the bar sits above it, aligned with its left edge: moved to the left as far as it takes for all of it to be inside the
// picture (the buttons at the right end), and kept to the width of the picture.  Looked at again whenever the pointer or the keyboard comes to the
// button and after a click (the name of the Sound and Shape buttons changes, and so does the width).
function placeBarTip(btn) {
  const tip = btn.querySelector('.tip');
  if (!tip) return;
  const M = 8, fr = frame.getBoundingClientRect();
  tip.style.maxHeight = ''; tip.style.overflow = '';
  tip.style.maxWidth = `${Math.min(280 * uiEff, fr.width - 2 * M)}px`;
  tip.style.left = '0px';
  const b = btn.getBoundingClientRect();
  // a text taller than the room above the button (a long bubble at a large UI Scale in a small window): as wide as the picture, then cut off at its top edge
  const room = b.top - fr.top - M - parseFloat(getComputedStyle(tip).marginBottom || '0');
  if (tip.offsetHeight > room) tip.style.maxWidth = `${fr.width - 2 * M}px`;
  if (tip.offsetHeight > room) { tip.style.maxHeight = `${Math.max(0, room)}px`; tip.style.overflow = 'hidden'; }
  const w = tip.offsetWidth;
  const left = Math.max(fr.left + M, Math.min(b.left, fr.right - M - w));          // where its left edge goes, in the page
  tip.style.left = `${left - b.left}px`;
  tip.style.transformOrigin = `${b.left + b.width / 2 - left}px 100%`;             // it grows from above the button
}
bar.addEventListener('pointerover', (e) => { const b = e.target.closest && e.target.closest('.bb'); if (b) placeBarTip(b); });
bar.addEventListener('focusin', (e) => { const b = e.target.closest && e.target.closest('.bb'); if (b) placeBarTip(b); });
bar.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('.bb'); if (b) requestAnimationFrame(() => placeBarTip(b)); });

// The bubble of a row of the panel: the same as the bubbles over the buttons of the bar (the name in bold, what it does under it), at the left of the
// panel, level with the row.  It comes when the pointer rests on a row (or the keyboard is on it) and goes when the pointer leaves it.
const bubble = document.createElement('div');
bubble.className = 'tip tip-float';
bubble.setAttribute('role', 'tooltip');
bar.appendChild(bubble);
let tipTimer = 0;
function hideTip() {
  clearTimeout(tipTimer);
  bubble.classList.remove('on');
}
// Where the bubble of a row goes, so that all of it is inside the picture: level with the row at the left of the panel when it fits there, else at the right of
// the panel, else (a narrow picture, where the panel takes the width) narrowed to the larger of the two sides when that leaves it 120 pixels, else above the
// panel; and kept inside the picture, above the bar, whatever the size.
function placeRowTip(row) {
  const M = 8, GAP = 10;                                                  // from the edge of the picture, from the panel
  const br = bar.getBoundingClientRect(), fr = frame.getBoundingClientRect(), pr = panel.getBoundingClientRect(), rr = row.getBoundingClientRect();
  bubble.style.maxWidth = ''; bubble.style.maxHeight = ''; bubble.style.overflow = '';
  let w = bubble.offsetWidth, h = bubble.offsetHeight;
  const floor = Math.min(fr.bottom, br.top);                              // the bubbles stay above the bar
  const roomLeft = pr.left - fr.left - M - GAP, roomRight = fr.right - pr.right - M - GAP, availH = floor - fr.top - 2 * M;
  const clampY = (y, hh) => Math.max(fr.top + M, Math.min(y, floor - hh - M));
  const clampX = (x, ww) => Math.max(fr.left + M, Math.min(x, fr.right - ww - M));
  const widen = (maxW) => { bubble.style.maxWidth = `${maxW}px`; w = bubble.offsetWidth; h = bubble.offsetHeight; };
  // taller than the picture (a long text in a low picture): as wide as the room there is makes it lower, and what still does not fit is cut off at the picture
  const lower = (maxW) => {
    if (h > availH && maxW > w) widen(maxW);
    if (h > availH) { bubble.style.maxHeight = `${availH}px`; bubble.style.overflow = 'hidden'; h = availH; }
  };
  let left, top;
  if (roomLeft >= w || roomRight >= w || Math.max(roomLeft, roomRight) >= 120) {
    const useLeft = roomLeft >= w || (roomRight < w && roomLeft >= roomRight);
    const room = useLeft ? roomLeft : roomRight;
    if (room < w) widen(room);                                            // narrowed to the room there is
    lower(room);
    left = useLeft ? pr.left - GAP - w : pr.right + GAP;
    top = clampY(rr.top + rr.height / 2 - h / 2, h);
  } else {                                                                // no room at the sides: above the panel
    widen(Math.max(120, fr.width - 2 * M));
    lower(fr.width - 2 * M);
    left = clampX(rr.left, w);
    top = clampY(Math.min(pr.top, floor) - GAP - h, h);                   // above the panel, and above the bar when the panel is below the picture
  }
  bubble.style.left = `${clampX(left, w) - br.left}px`;
  bubble.style.top = `${top - br.top}px`;
}

function showTip(row) {
  clearTimeout(tipTimer);
  if (!row || !row.dataset.help) { bubble.classList.remove('on'); return; }
  tipTimer = setTimeout(() => {
    const label = document.createElement('b'), help = document.createElement('span');
    label.className = 'tip-label'; label.textContent = row.dataset.tip;
    help.className = 'tip-help'; help.textContent = row.dataset.help;
    bubble.replaceChildren(label, help);
    placeRowTip(row);
    bubble.classList.add('on');
  }, 350);
}
panel.addEventListener('pointerover', (e) => showTip(e.target.closest('.prow, .pinfo, .prange')));
panel.addEventListener('pointerleave', hideTip);
panel.addEventListener('focusin', (e) => showTip(e.target.closest && e.target.closest('.prow, .prange')));
panel.addEventListener('focusout', hideTip);
panel.addEventListener('scroll', hideTip, { passive: true });

function fitPanel() {
  panel.style.setProperty('--pop-h', `${Math.max(120, frame.clientHeight - bar.offsetHeight - 16)}px`);
}
function openPanel(fromKeyboard) {
  view = null;
  lastSig = '';
  panel.hidden = false;
  gear.setAttribute('aria-expanded', 'true');
  fitPanel();
  render(true);
  show();
  clearInterval(poll);
  poll = setInterval(() => render(), 250);
  if (fromKeyboard) { const first = panel.querySelector('.prow'); if (first) first.focus(); }
}
function closePanel(focusCanvas = true) {
  if (panel.hidden) return;
  panel.hidden = true;
  stopCapture();
  hideTip();
  clearInterval(poll);
  gear.setAttribute('aria-expanded', 'false');
  view = null;
  if (focusCanvas && bar.contains(document.activeElement)) canvas.focus();
  show();
}

gear.addEventListener('click', (e) => { if (panelOpen()) closePanel(); else openPanel(e.detail === 0); });
document.addEventListener('pointerdown', (e) => {
  if (panelOpen() && !panel.contains(e.target) && !gear.contains(e.target)) closePanel(false);
}, true);
addEventListener('resize', () => { if (panelOpen()) fitPanel(); });

// the keyboard: arrows move over the rows, Left or Escape go back, Escape closes
panel.addEventListener('keydown', (e) => {
  const rows = [...panel.querySelectorAll('.prow, .prange input')].filter((r) => r.getAttribute('aria-disabled') !== 'true');    // (left and right keep their own use on the slider)
  const at = rows.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') rows[(at + 1) % rows.length].focus();
  else if (e.key === 'ArrowUp') rows[(at - 1 + rows.length) % rows.length].focus();
  else if (e.key === 'Home') rows[0].focus();
  else if (e.key === 'End') rows[rows.length - 1].focus();
  else if ((e.key === 'ArrowLeft' || e.key === 'Escape') && view) { view = null; render(true); const first = panel.querySelector('.prow'); if (first) first.focus(); }
  else if (e.key === 'Escape') { closePanel(false); gear.focus(); }
  else return;
  e.preventDefault();
  e.stopPropagation();
});
gear.addEventListener('keydown', (e) => { if (e.key === 'Escape' && panelOpen()) { closePanel(false); e.preventDefault(); } });
