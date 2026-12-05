// The bar over an edge of the picture (the bottom one unless Bar position says otherwise), and its settings panel.
//
// The bar is in index.html: icon buttons for what is used all the time (capture the mouse, widescreen filler, shape, sub-pixel scroll, sound and volume,
// fullscreen) and a gear that opens the settings panel.  This file does the two things the markup cannot:
//
//   * it shows and hides the bar: it comes when the pointer is near its edge of the picture (or a finger touches it, or a button of
//     it has the keyboard focus) and goes a few seconds after the pointer leaves it, unless the panel is open, the pointer is on the bar or
//     "Keep game bar visible" is on (the default; the choice is kept in this browser).  While the mouse is captured it stays away.
//   * it builds the settings panel from the page's own controls: the dropdowns of #settings-model (Scaler, Scale, Renderer, Scanlines,
//     Frame rate, Controls, Music) stay what they are, real <select>s that host.js reads and sets, and the panel lists them: a row
//     for each, the choice it holds on the right, a click opens the list of its choices (greyed ones stay greyed, as in the dropdown) and a
//     click on a choice sets the select and sends it a change event.  The buttons of the model (Quick fades, SoundFont, own game files,
//     Forget data) are rows too and are clicked for you; About opens the text of #help-about and How to play draws the keys and the buttons as they are now (the page has no
//     title or notes of its own: the picture has the window), and a warning about a browser that keeps nothing shows at the top.  The panel is rebuilt when what it shows changes (the numpad shortcuts and the
//     page itself change the selects), so it is always what the selects say.
//   * it sizes the whole of it: the UI Scale slider of the settings (75 to 400 %, kept in the browser) sets --ui on the frame, which style.css multiplies every size by.
//   * it remaps the keyboard and the mouse: Redefine keyboard keys and Redefine mouse buttons are views of the panel that change the keys of SETUP.INI that the game reads
//     (setup-ini.js) when it starts; a key is chosen by pressing it, a button's action from a list; the game restarts to use them.

import { SCANCODES, browserOnlyKey } from './keymap.js';
import * as setup from './setup-ini.js';
import { makeZip, readZip } from './zip.js';

const $ = (sel) => document.querySelector(sel);
const frame = $('#frame'), bar = $('#bar'), panel = $('#bar-panel'), gear = $('#b-settings'), stage = $('#stage'), canvas = $('#screen');

const SHOW_MS = 3000;                                  // how long the bar stays after the pointer left it
const PIN_KEY = 'raptor.bar';                          // Keep game bar visible: 'auto' = turned off; nothing kept (the default) or 'pin' = on

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* the browser keeps nothing: the choice lasts until the page closes */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* the same */ } },
};
let pinned = store.get(PIN_KEY) !== 'auto';

// The UI Scale of the bar, its bubbles and the settings panel, in percent (the slider of the settings, before Keep game bar visible).  style.css measures them
// all in --u, one pixel times the --ui of the frame, which is this number / 100: so the sizes really change, and what the page measures of them stays true.  A choice is
// kept in this browser under raptor.ui, so Export data has it with the other settings.  While none is made, the size follows the window (autoUi): 100% at 640x400, in
// proportion to the smaller of the two sides (so 1280x800 gives 200%, 1920x1080 250%), in quarters, never under 75% nor over 300%; it changes with the window, in
// fullscreen too.  A double-click on the slider forgets the choice and goes back to that.
const UI_KEY = 'raptor.ui', UI_MIN = 75, UI_MAX = 400, UI_STEP = 1, UI_KEY_STEP = 5;
// The slider takes any whole percent, but sticks to a quarter (100, 125, 150 ...) when it is dragged to within a few percent of one.  The keyboard's arrows move it by 5 and do
// not stick, or they could never leave a quarter.
const UI_SNAP = 25, UI_SNAP_NEAR = 4;
const snapUi = (v) => { const q = Math.round(v / UI_SNAP) * UI_SNAP; return Math.abs(v - q) <= UI_SNAP_NEAR && q >= UI_MIN && q <= UI_MAX ? q : v; };
const UI_AUTO_W = 640, UI_AUTO_H = 400, UI_AUTO_STEP = 25, UI_AUTO_MAX = 300;
const clampUi = (v) => {
  const n = Math.round(Number(v) / UI_STEP) * UI_STEP;
  return Number.isFinite(n) ? Math.min(UI_MAX, Math.max(UI_MIN, n)) : 100;
};
const autoUi = () => {
  const quarters = Math.floor(Math.min(innerWidth / UI_AUTO_W, innerHeight / UI_AUTO_H) * 100 / UI_AUTO_STEP + 1e-9);
  return clampUi(Math.min(UI_AUTO_MAX, quarters * UI_AUTO_STEP));
};
let uiChosen = Number(store.get(UI_KEY)) > 0;                     // (no choice kept, or one that cannot be read: the window decides)
let uiPct = uiChosen ? clampUi(store.get(UI_KEY)) : autoUi();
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
  const side = bar.dataset.pos === 'left' || bar.dataset.pos === 'right';        // a column: it is the height that has to fit
  const lastEnd = () => { const b = $('#b-full').getBoundingClientRect(); return side ? b.bottom : b.right; };
  const over = () => lastEnd() > (side ? frame.getBoundingClientRect().bottom : frame.getBoundingClientRect().right) - 1;
  uiEff = uiNow();
  frame.style.setProperty('--ui', String(uiEff));
  bar.classList.remove('bar-tight');
  if (over()) bar.classList.add('bar-tight');
  for (let i = 0; i < 4 && over() && uiEff > 0.4; i++) {        // (the sizes are not all exactly in proportion: a few steps)
    const need = lastEnd() - (side ? fr.top : fr.left) + 8 * uiEff;               // the length the bar needs: to the last button and its padding
    uiEff = Math.max(0.4, Math.floor(100 * Math.min(uiEff * 0.99, uiEff * (side ? fr.height : fr.width) / need)) / 100);
    frame.style.setProperty('--ui', String(uiEff));
  }
  if (panelOpen()) fitPanel();
}
new ResizeObserver(fitBar).observe(frame);
new MutationObserver(fitBar).observe(frame, { attributes: true, attributeFilter: ['data-fps'] });
new MutationObserver(fitBar).observe($('#stats'), { childList: true, characterData: true, subtree: true });
function useUi(pct) {
  uiPct = pct;
  applyUi();
  fitBar();
  hideTip();                                                    // the bubble would be where the row was
  if (panelOpen()) fitPanel();                                  // the panel is as high as the picture lets it be
}
function setUi(pct) {                                           // a choice made: kept
  uiChosen = true;
  useUi(clampUi(pct));
  store.set(UI_KEY, String(uiPct));
}
function resetUi() {                                            // back to the window's own size
  uiChosen = false;
  store.del(UI_KEY);
  useUi(autoUi());
}
addEventListener('resize', () => {                              // (fullscreen too)
  if (uiChosen || autoUi() === uiPct) return;
  useUi(autoUi());
  render(true);                                                 // the rows that show the number, the slider too (its value alone does not make a redraw)
});

// A range input (the volume of the bar, the UI Scale of the settings) is drawn by the stylesheet, so that its track and thumb follow the UI Scale; the filled part of the
// track is --p, the share of it in percent, which this keeps: when the slider is dragged or moved with the keys (input events) and when the page sets its value
// (host.js does for the volume), by wrapping the value property of that one input.
const rangeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
function syncRange(r) {
  if (r.id === 'volume') $('#b-sound').toggleAttribute('data-zero', Number(r.value) === 0);      // a volume of 0 is silence: the sound button shows the muted speaker (style.css)
  const span = Number(r.max) - Number(r.min);
  r.style.setProperty('--p', `${span > 0 ? (100 * (Number(r.value) - Number(r.min))) / span : 0}%`);
}
function watchRange(r) {
  Object.defineProperty(r, 'value', { configurable: true, get() { return rangeValue.get.call(this); }, set(v) { rangeValue.set.call(this, v); syncRange(this); } });
  r.addEventListener('input', () => syncRange(r));
  syncRange(r);
}
watchRange($('#volume'));

// ---- the Emupedia link: the site that is showing this page (the top window's domain, when it is one of Emupedia's), else emupedia.net ------------------------------------------
const EMU_DOMAINS = ['emupedia.net', 'emupedia.org', 'emupedia.games', 'emuos.net', 'emuos.org', 'emuos.games'];
function emupediaSite() {
  let host = '';
  try { host = window.top.location.hostname; } catch {                // a page in a frame of another site may not read it: the chain of its parents gives the top one
    try { host = new URL(location.ancestorOrigins[location.ancestorOrigins.length - 1]).hostname; } catch { host = ''; }
  }
  host = host.toLowerCase().replace(/^www\./, '');
  const domain = EMU_DOMAINS.includes(host) ? host : EMU_DOMAINS[0];
  return { domain, url: `https://${domain}/beta/emuos/` };
}
{
  const logo = $('#b-logo');                                          // the logo at the left end of the bar opens it
  if (logo) {
    const site = emupediaSite();
    logo.href = site.url;
    logo.querySelector('.tip-help').textContent = `Opens ${site.domain}`;
  }
}

// ---- the volume slider of the bar: vertical (it stands on the sound button, the default; it hangs under it with the bar at the top) or horizontal (beside the button) -------------
const VOL_KEY = 'raptor.volvert';
let volVertical = store.get(VOL_KEY) !== '0';
const volGroup = document.querySelector('.vol-group');
const applyVolDirection = () => { volGroup.dataset.vol = volVertical ? 'v' : 'h'; };
applyVolDirection();

// ---- showing and hiding the bar ------------------------------------------------------------------------------------------
let timer = 0, locked = false, dragging = false, overBar = false;
const panelOpen = () => !panel.hidden && !panel.classList.contains('closing');       // (a panel that is fading out is closed)

// Where the bar is (User Interface, Bar position, raptor.barpos): along the bottom (the default) or the top of the picture, or a column of the same buttons down its left or
// right side.  What the bar opens (the bubbles, the volume slider, the settings) opens toward the picture (style.css, the data-pos of the bar).
const POS_KEY = 'raptor.barpos', POSITIONS = ['bottom', 'top', 'left', 'right'];
const posSelect = $('#barpos');
let barPos = POSITIONS.includes(store.get(POS_KEY)) ? store.get(POS_KEY) : 'bottom';
posSelect.value = barPos;
bar.dataset.pos = barPos;
frame.dataset.barpos = barPos;                          // (the FPS counter and the toast keep clear of the bar: style.css)
const sideBar = () => barPos === 'left' || barPos === 'right';

// The minimal game bar (User Interface): instead of the bar, a single icon (the Emupedia logo, #b-mini) in one of the corners of the picture (Minimal bar corner,
// raptor.barcorner), which appears only when the pointer comes near it (not anywhere along an edge, which playing reaches all the time).  A click on it opens the bar where
// Bar position puts it; the bar hides when the pointer has left it, as it always does, and the icon is there again.
const MINI_KEY = 'raptor.barmin';
let barMini = store.get(MINI_KEY) === '1';
let barOpen = false;                                    // minimal, and the bar is open
const closedMini = () => barMini && !barOpen;
const OPEN_MS = 5000;                                   // after the icon opens the bar, which may be across the picture: time to get to it
const mini = $('#b-mini'), miniHelp = mini.querySelector('.tip-help');
const MINI_HELP = miniHelp.textContent;
const CORNER_KEY = 'raptor.barcorner', CORNERS = ['bl', 'br', 'tl', 'tr'];
let barCorner = CORNERS.includes(store.get(CORNER_KEY)) ? store.get(CORNER_KEY) : 'bl';
const cornerSelect = $('#barcorner');
cornerSelect.value = barCorner;
let miniTimer = 0;
function showMini(ms = SHOW_MS) {
  if (locked) return;
  clearTimeout(miniTimer);
  mini.classList.remove('mini-hidden');
  miniTimer = setTimeout(hideMini, ms);
}
function hideMini() {
  if (!closedMini()) { mini.classList.add('mini-hidden'); return; }
  if (pinned) return;
  if (hinting() || mini.matches(':hover') || mini.matches(':focus-visible')) { clearTimeout(miniTimer); miniTimer = setTimeout(hideMini, 500); return; }
  mini.classList.add('mini-hidden');
}
function applyMini() {                                  // after a change of the mode, the corner or the state of the bar
  mini.hidden = !barMini;
  mini.dataset.corner = barCorner;
  frame.dataset.mini = barMini ? barCorner : '';        // (the same for the icon's corner)
  cornerSelect.disabled = !barMini;                     // greyed in the settings while the bar is not minimal
  if (closedMini() && !stage.hidden && !locked) {
    bar.classList.add('bar-hidden');
    setOverBar(false);
    if (pinned) { clearTimeout(miniTimer); mini.classList.remove('mini-hidden'); }
  } else {
    clearTimeout(miniTimer);
    mini.classList.add('mini-hidden');
  }
}
function openBar() {
  barOpen = true;
  applyMini();
  fitBar();
  show(OPEN_MS);
}
// A little first-time lesson: when the game starts with the minimal bar, the icon shows with its bubble saying what a click does, for some moments; every start until the icon
// has been clicked once (raptor.barhint).  The icon stays while it shows, and the bubble shows on a touch screen too, which has no other bubbles.
const HINT_KEY = 'raptor.barhint', HINT_MS = 7000;
let hintTimer = 0;
const hinting = () => mini.classList.contains('show-tip');
function startHint() {
  if (!closedMini() || store.get(HINT_KEY) === '1' || locked) return;
  mini.classList.add('show-tip');
  miniHelp.textContent = 'Click or tap here for the settings and more options.';
  showMini();
  requestAnimationFrame(() => placeBarTip(mini));
  hintTimer = setTimeout(endHint, HINT_MS);
}
function endHint() {
  if (!hinting()) return;
  clearTimeout(hintTimer);
  mini.classList.remove('show-tip');
  miniHelp.textContent = MINI_HELP;
}
mini.addEventListener('click', (e) => {
  store.set(HINT_KEY, '1');                             // they know now: no more first-time hint
  endHint();
  openBar();
  if (e.detail) canvas.focus({ preventScroll: true });  // a click: the game keeps the keys
  else $('#b-settings').focus();                        // the keyboard: on into the bar
});
mini.addEventListener('pointerover', () => placeBarTip(mini));
mini.addEventListener('focus', () => { showMini(); placeBarTip(mini); });
posSelect.addEventListener('change', () => {
  if (!POSITIONS.includes(posSelect.value)) return;
  barPos = posSelect.value;
  store.set(POS_KEY, barPos);
  bar.dataset.pos = barPos;
  frame.dataset.barpos = barPos;
  setOverBar(false);
  fitBar();
  if (panelOpen()) fitPanel();
  show();
});
cornerSelect.addEventListener('change', () => {
  if (!CORNERS.includes(cornerSelect.value)) return;
  barCorner = cornerSelect.value;
  store.set(CORNER_KEY, barCorner);
  applyMini();
});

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
  if (pinned && !(barMini && barOpen)) return;          // a bar kept visible stays; a minimal one that was opened closes again, leaving the icon
  if (dragging || overBar || panelOpen() || bar.matches(':focus-within') || bar.matches(':hover')) { clearTimeout(timer); timer = setTimeout(hide, 500); return; }
  bar.classList.add('bar-hidden');
  if (barMini && barOpen) { barOpen = false; applyMini(); }
}
function show(ms = SHOW_MS) {
  if (locked) return;                                   // captured: it stays away, also when F11 or fullscreen changes meanwhile (a bar kept visible would stay over the game)
  if (closedMini()) { showMini(ms); return; }           // minimal and closed: what shows is the icon
  clearTimeout(timer);
  bar.classList.remove('bar-hidden');
  timer = setTimeout(hide, ms);
}
function applyPin() {
  if (closedMini()) { if (pinned) applyMini(); else showMini(); return; }
  if (pinned) { clearTimeout(timer); bar.classList.remove('bar-hidden'); } else show();
}

bar.addEventListener('focusin', () => { if (closedMini()) openBar(); else show(); });     // (the keyboard came to a button of the bar)
bar.addEventListener('focusout', (e) => { if (!bar.contains(e.relatedTarget)) show(); });
$('#volume').addEventListener('pointerdown', () => { dragging = true; });
addEventListener('pointerup', () => { if (dragging) { dragging = false; show(); } }, true);

// the pointer near the edge of the picture the bar is on (or, minimal and closed, near the icon's corner); a finger or a pen anywhere on it
addEventListener('pointermove', (e) => {
  if (locked || stage.hidden) { setOverBar(false); return; }
  if (e.target instanceof Element && e.target.closest('#touch')) return;
  const r = frame.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) { setOverBar(false); return; }
  const x = e.clientX - r.left, y = e.clientY - r.top;
  if (closedMini()) {                                   // (offsets: they are not moved by the fading of the icon)
    setOverBar(false);
    const w = mini.offsetWidth, h = mini.offsetHeight;
    if (x >= mini.offsetLeft - w && x <= mini.offsetLeft + 2 * w && y >= mini.offsetTop - h && y <= mini.offsetTop + 2 * h) showMini();
    return;
  }
  const away = barPos === 'top' ? y : barPos === 'left' ? x : barPos === 'right' ? r.width - x : r.height - y;      // from the edge the bar is on
  const thick = sideBar() ? bar.offsetWidth : bar.offsetHeight;
  setOverBar(away <= thick);
  if (away <= thick + 4) show();
}, { passive: true });
frame.addEventListener('pointerleave', () => setOverBar(false));
const onTouchControls = (e) => e.target instanceof Element && !!e.target.closest('#touch');      // (touch.js: using them does not call the bar)
frame.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse' && !locked && !onTouchControls(e)) show(); }, { passive: true });

document.addEventListener('pointerlockchange', () => {
  locked = !!document.pointerLockElement;
  if (locked) { setOverBar(false); closePanel(false); endHint(); clearTimeout(timer); barOpen = false; bar.classList.add('bar-hidden'); applyMini(); } else { applyMini(); show(); }
});
// Fullscreen comes two ways: the page's own (the button below, the Fullscreen API) and the browser's (F11, or its menu), which makes the window the whole screen without telling
// that API.  The browser's one shows in the media query display-mode: fullscreen, and the frame gets the class browser-full, which style.css treats as it does :fullscreen.  (Not
// in a frame of another page: there the query speaks of the window the page is part of.)
const displayFull = matchMedia('(display-mode: fullscreen)');
function syncBrowserFull() {
  frame.classList.toggle('browser-full', window === window.top && displayFull.matches && !document.fullscreenElement);
  syncFullscreenTip();
}
// the bubble of the fullscreen button says what a click does now
function syncFullscreenTip() {
  const btn = $('#b-full'), browser = frame.classList.contains('browser-full'), on = browser || !!document.fullscreenElement;
  const label = on ? 'Exit fullscreen' : 'Fullscreen';
  btn.setAttribute('aria-label', label);
  btn.querySelector('.tip-label').textContent = label;
  btn.querySelector('.tip-help').textContent = browser
    ? 'The browser itself is fullscreen, and only it can end that: press F11 (Control+Command+F on a Mac).'
    : on ? 'Back to the page. In Chromium Esc goes to the game, so hold it to leave fullscreen too.'
      : 'Shows the game over the whole screen, with this bar. In Chromium Esc then goes to the game (it asks whether to abort a mission): hold it to leave fullscreen.';
}
const fullscreenChanged = () => { syncBrowserFull(); show(); if (panelOpen()) fitPanel(); };
document.addEventListener('fullscreenchange', fullscreenChanged);
displayFull.addEventListener('change', fullscreenChanged);
syncBrowserFull();                                          // (the page may open in a window that is fullscreen already)
let started = false;
const onGameShown = () => { applyMini(); show(); if (!started) { started = true; startHint(); } };
new MutationObserver(() => { if (!stage.hidden) onGameShown(); }).observe(stage, { attributes: true, attributeFilter: ['hidden'] });
bar.classList.toggle('bar-hidden', barMini || (!pinned && stage.hidden));
applyMini();
if (!stage.hidden) onGameShown();

// ---- the settings panel --------------------------------------------------------------------------------------------------
const SELECTS = ['#game', '#video', '#sound', '#controls', '#interface'];   // the sections of the first list (Game: Delta Sector, with Cheats, Easter eggs and Saved Data inside; Video: the scaler and what goes with it; Sound; Controls; User Interface); How to play and About follow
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
// A choice that loses the mission asks for a second click in the panel itself: a dialog (confirm) may be blocked, in a preview pane or a frame, and then nothing would happen.
let armed = '', armTimer = 0;
function arm(key) {
  armed = key;
  clearTimeout(armTimer);
  armTimer = setTimeout(() => { armed = ''; render(); }, 6000);
  render();
}
function restartRow(d, help) {
  const on = armed === 'restart';
  d.push({
    kind: 'action', icon: 'reset', danger: on, label: on ? 'Click again to restart: the mission is lost' : 'Restart the game', help,
    act: () => { if (armed === 'restart') { armed = ''; setup.restart(); } else arm('restart'); },
  });
}
// the lines that say the game has to restart, at the top of a view of the remapping
function restartRows(d) {
  if (!restartNote) return;
  d.push({ kind: 'note', label: 'Saved in SETUP.INI. The game reads it when it starts, so restart it to use the change.' });
  restartRow(d, 'Restarts the game now, which reads the new keys and buttons. Progress in the current mission is lost.');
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
  const bright = sel('brightness');                    // (host.js keeps it)
  if (bright) {
    d.push({
      kind: 'range', label: 'Brightness', min: Number(bright.min), max: Number(bright.max), step: Number(bright.step), dflt: 115, live: true, help: bright.title,
      get: () => Number(bright.value), set: (v) => { bright.value = String(v); bright.dispatchEvent(new Event('input', { bubbles: true })); },
    });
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
  const sf = setup.soundfont(), sfName = setup.soundfontName();                 // under its own name, so that an import gets the name back
  if (sf) files.push({ name: /\.sf2$/i.test(sfName) ? sfName : 'SoundFont.sf2', bytes: sf });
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
    await setup.importFiles({ ini: got.ini && got.ini.bytes, saves: got.saves.map(({ name, bytes }) => ({ name, bytes })), soundfont: got.soundfont });
  } catch (e) { alert(`This browser would not keep the data: ${e.message || e}`); return; }
  if (got.settings) applySettings(got.settings);
  setup.restart();
}
if (importInput) importInput.addEventListener('change', importPicked);

// the About section: About Raptor: Call of the Shadows and About Emupedia, each a list entry that opens its own text, and How to play
function describeAbout(d) {
  d.push({ kind: 'go', label: 'About Raptor: Call of the Shadows', help: 'The game: what it is, who made it, and what this page runs.', act: () => { view = { label: 'About Raptor: Call of the Shadows', bind: 'aboutblock', block: 'game', parent: view }; render(true); } });
  d.push({ kind: 'go', label: 'About Emupedia', help: 'The nonprofit project this page is part of: a hub and community for video game preservation and computer history.', act: () => { view = { label: 'About Emupedia', bind: 'aboutblock', block: 'emupedia', parent: view }; render(true); } });
  return d;
}
// the Controls section: how the ship is steered (the dropdown of the page: keyboard or mouse), then the remapping of the keys and of the mouse buttons
// the Touch controls list, inside Controls
function describeTouch(d) {
  const show = sel('touchmode');
  if (show) d.push(selectRow(show));
  const stick = sel('sticksens');                       // (host.js keeps it and touch.js uses it)
  if (stick) {
    d.push({
      kind: 'range', label: 'Joystick sensitivity', min: Number(stick.min), max: Number(stick.max), step: Number(stick.step), dflt: 100, live: true, help: stick.title,
      get: () => Number(stick.value), set: (v) => { stick.value = String(v); stick.dispatchEvent(new Event('input', { bubbles: true })); },
    });
  }
  if (sel('osk')) d.push(selectRow(sel('osk')));
  return d;
}
function describeControls(d) {
  const steer = sel('control');
  if (steer) {
    const off = steer.disabled || [...steer.options].every((o) => o.disabled);
    d.push({ kind: 'go', label: labelOf(steer), value: off ? '—' : chosen(steer), disabled: off, help: helpOf(steer), act: () => { view = { label: labelOf(steer), select: steer, parent: view }; render(true); } });
  }
  const show = sel('touchmode');
  if (show) d.push({ kind: 'go', label: 'Touch controls', value: chosen(show), help: 'The joystick and buttons for phones and tablets: when they show, how sensitive the joystick is, and which on-screen keyboard comes up.', act: () => { view = { label: 'Touch controls', bind: 'touch', parent: view }; render(true); } });
  d.push({ kind: 'go', label: 'Redefine keyboard keys', help: 'Choose the key of each action: move, fire, special weapon, change weapon, mega bomb. Written to SETUP.INI, which the game reads when it starts.', act: () => { view = { label: 'Redefine keyboard keys', bind: 'keys', parent: view }; render(true); } });
  d.push({ kind: 'go', label: 'Redefine mouse buttons', help: 'Choose what the left, right and middle button of the mouse do. Written to SETUP.INI, which the game reads when it starts.', act: () => { view = { label: 'Redefine mouse buttons', bind: 'mouse', parent: view }; render(true); } });
  const grab = sel('b-autocapture');                    // (host.js keeps it: a click on the game captures the mouse)
  if (grab) d.push({ kind: 'toggle', label: 'Capture mouse on click', value: grab.getAttribute('aria-pressed') === 'true' ? 'On' : 'Off', help: grab.title, act: () => { grab.click(); render(); } });
  return d;
}
// (host.js says when the game's Options window has changed the detail: an open Game list shows it)
document.getElementById('b-detail')?.addEventListener('refresh', () => render());
// the Game section: High detail, Delta Sector, the fourth campaign (delta.js makes it from the game files, once, and host.js keeps it; the game reads it as it starts, so a change is used after a restart)
function describeGame(d) {
  const ver = setup.version();
  if (ver) {
    d.push({
      kind: 'go', label: 'Version', value: ver.version,
      help: 'Which version of the game runs: 1.0, 1.1 or 1.2, the three the Raptor sources have. The game files are the same (those of 1.2, or older ones: the page fits them); the program is what differs. Changing it restarts the game.',
      act: () => { view = { label: 'Version', bind: 'version', parent: view }; render(true); },
    });
  }
  const detail = sel('b-detail');                      // (host.js keeps it: the game's own High / Low detail)
  if (detail) d.push({ kind: 'toggle', label: 'High detail', value: detail.getAttribute('aria-pressed') === 'true' ? 'On' : 'Off', help: detail.title, act: () => { detail.click(); render(); } });
  const st = setup.delta();
  const usable = !!st && st.state !== 'unavailable';
  const wanted = usable && st.wanted;                    // (a game that cannot have it shows it off)
  d.push({
    kind: 'toggle', label: 'Delta Sector', value: wanted ? 'On' : 'Off', disabled: !usable,
    help: usable ? 'A fourth campaign of nine waves by the Raptor community, with new levels woven from the three sectors. Nothing is downloaded: the waves are cut from your own game files (once, kept in this browser), so it needs the registered game. Choose DELTA SECTOR in the ship computer, or press D there; it follows Outer Regions, and a pilot\'s progress in it is saved with the pilot. Turning it on or off takes a restart.'
      : (st && st.reason) || 'Delta Sector is not available here.',
    act: () => { setup.setDelta(!wanted); render(); },
  });
  if (st && st.state === 'unavailable') d.push({ kind: 'note', label: st.reason });
  else if (st && wanted !== (st.state === 'on')) {
    d.push({ kind: 'note', label: 'Delta Sector is read when the game starts, so restart the game to use the change.' });
    restartRow(d, 'Restarts the game now. Progress in the current mission is lost.');
  }
  d.push({ kind: 'sep' });
  const sub = (label, bind, value, help) => d.push({ kind: 'go', label, value, help, act: () => { view = { label, bind, parent: view }; render(true); } });
  const cheats = [setup.god() && 'God mode', deathRayOn() && 'Death Ray'].filter(Boolean);
  sub('Cheats', 'cheats', cheats.length ? `${cheats.join(' + ')} on` : 'all off', 'God mode (a ship that takes no damage, and the shortcuts of the game for choosing a sector and a wave) and the Death Ray of the Backspace key.');
  const changed = eggsChanged(eggState());
  sub('Easter eggs', 'eggs', changed ? `${changed} changed` : 'default', 'The hidden things the game has, to turn on or off: the developers\' birthdays, the secret enemies and the Taiwan edition.');
  const n = setup.saveNames().length;
  sub('Saved Data', 'saved', n ? `${n} saved ${n === 1 ? 'game' : 'games'}` : 'no saved games', 'The games saved in this browser (the pilots), exporting and importing them together with all your settings, and deleting everything the browser keeps: the game files, the saves and the SoundFont.');
  return d;
}
// ---- the version of the game (Game, Version): 1.0, 1.1 or 1.2 ----
// What each version has that the one before it does not, as the sources say (the places that ask `APPVER_RAPREV` in SOURCE/: RAP.C, FX.C, INPUT.C, INTRO.C, OBJECTS.C, FLAME.C, WINDOWS.C)
const VERSION_HELP = {
  '1.2': 'The last version, the one Steam and GOG sell and the one this page has always run. Over 1.1 it adds the AWE32 choice of music card, reads SETUP.INI from the folder named by APOGEECD, and has the code of the Taiwan edition (its notice in Chinese and its second logo).',
  '1.1': 'The second version. Over 1.0 it has the joystick calibrated at three points, other priorities for the sound effects, an Apogee screen that waits for its jingle, a "ship full" warning in the shop when you buy a sixth super shield, the hidden hangar code of three lights on, and Bobby P. instead of Tim N. among the developers\' birthdays.',
  '1.0': 'The first version, as it first came out: the joystick with one fixed dead zone, the first priorities of the sound effects, an Apogee screen of a fixed time, a shop that stops listing the super shield once you own five, the hidden hangar code of lights on, off, on, and Tim N. among the developers\' birthdays where the later versions have Bobby P.',
};
function describeVersion(d) {
  const v = setup.version();
  if (!v) { d.push({ kind: 'note', info: true, label: 'The game has not started yet.' }); return d; }
  if (armed.startsWith('version:')) d.push({ kind: 'note', label: `Click ${armed.slice(8)} again to restart the game as version ${armed.slice(8)}. Progress in the current mission is lost.` });
  for (const name of v.versions.slice().reverse()) {
    d.push({
      kind: 'opt', label: name, checked: name === v.version, help: VERSION_HELP[name] || '',
      act: () => {
        if (name === v.version) return;
        if (armed !== `version:${name}`) { arm(`version:${name}`); return; }                     // (the game restarts: ask first)
        armed = '';
        setup.setVersion(name);
      },
    });
  }
  if (v.forced) d.push({ kind: 'note', label: 'The address of this page asks for this version (?version=): a choice here is kept, but the address wins until it is taken away.' });
  if (v.data === 'older') d.push({ kind: 'note', label: 'Your game files are those of an older version. Every version here runs on them; Delta Sector and the Taiwan edition need the files of 1.2.' });
  return d;
}
// ---- Easter eggs: what the game keeps hidden (SOURCE/RAP.C RAP_Bday, WINDOWS.C WIN_AskExit and WIN_ShipComp, INTRO.C; the wasm patches say how the page reaches them) ----
// The developers' birthdays (bday[] in RAP.C main): the date the game looks for (it needs the year too: the day of that year or any year after) and what it does then.  1.0 differs
// from 1.1 and 1.2 in the years, in "Scott H." and in Tim N. where the later versions have Bobby P.
const birthday = (name, date, year, effect) => [name, date, `${name}'s birthday (${date}, from ${year}): the Apogee screen plays a theme sample${effect}`];
const ONCE = ' and leaving the game ends with his scream.', TWICE = ' and leaving the game ends with his scream, twice.';
const BIRTHDAYS_10 = [
  birthday('Scott H.', 'May 16', 1994, ', leaving the game ends with his scream, and the ship computer opens all the secret enemies, as if the hidden lights were lit.'),
  birthday('Dave T.', 'February 27', 1995, ' and leaving the game plays a sound of his own.'),
  birthday('Jim M.', 'October 2', 1994, TWICE),
  birthday('Tim N.', 'October 30', 1994, ONCE),
  birthday('Rich F.', 'August 28', 1994, TWICE),
  birthday('Paul R.', 'April 24', 1995, ONCE),
];
const BIRTHDAYS_12 = [
  birthday('Scott Host', 'May 16', 1994, ', leaving the game ends with his scream, and the ship computer opens all the secret enemies, as if the hidden lights were lit.'),
  birthday('Dave T.', 'February 27', 1996, ' and leaving the game plays a sound of his own.'),
  birthday('Jim M.', 'October 2', 1995, TWICE),
  birthday('Bobby P.', 'March 12', 1995, ONCE),
  birthday('Rich F.', 'August 28', 1995, TWICE),
  birthday('Paul R.', 'April 24', 1996, ONCE),
];
const birthdays = () => { const v = setup.version(); return v && v.version === '1.0' ? BIRTHDAYS_10 : BIRTHDAYS_12; };
const eggState = () => setup.eggs() || { bday: -1, secret: false, taiwan: false, taiwanRunning: false };
// how many of the eggs are not as the game has them: a birthday other than the date's, the secret enemies or the Taiwan edition on
const eggsChanged = (e) => (e.bday !== -1 ? 1 : 0) + (e.secret ? 1 : 0) + (e.taiwan ? 1 : 0);
// the Death Ray cheat of the Backspace key: the registered game has it and it is on, as in the original, until it is turned off in Cheats
const deathRayOn = () => !shareware() && setup.deathRay();
const bdayName = (e) => (e.bday === -1 ? 'By the calendar' : e.bday === -2 ? 'Never' : birthdays()[e.bday] ? birthdays()[e.bday][0] : '—');
function describeEggs(d) {
  if (!setup.available()) { d.push({ kind: 'note', info: true, label: 'The game has not started yet.' }); return d; }
  const e = eggState();
  d.push({
    kind: 'go', label: 'Developer birthday', value: bdayName(e),
    help: 'Which developer\'s birthday the game celebrates: by the calendar (the game reads the date of your computer), never, or one of the six whatever the date is. The Apogee screen plays a theme sample, leaving the game ends with a scream, and Scott Host\'s also opens the secret enemies. The scream and the secret enemies change at once; the theme sample plays when the game starts.',
    act: () => { view = { label: 'Developer birthday', bind: 'bday', parent: view }; render(true); },
  });
  d.push({
    kind: 'toggle', label: 'Secret enemies', value: e.secret ? 'On' : 'Off',
    help: `Opens the secret enemies of the missions (apes that throw coconuts, dinosaurs, cows and others), the way Scott Host's birthday does. In the game you click the small switch at the bottom of the ship computer, then the three buttons under its lights until ${(setup.version() || {}).version === '1.0' ? 'they read on, off, on' : 'all are lit'}; this switch does it for you, at once.`,
    act: () => { setup.setEgg('secret', !e.secret); render(); },
  });
  d.push({
    kind: 'toggle', label: 'Taiwan edition', value: e.taiwan ? 'On' : 'Off', disabled: !!e.taiwanWhy,
    help: e.taiwanWhy || 'The Taiwan edition of version 1.2: a legal notice in Chinese before the credits and another logo on the main menu. The game has both, but nothing turns them on. Read when the game starts: restart it to use the change.',
    act: () => { setup.setEgg('taiwan', !e.taiwan); render(); },
  });
  if (e.taiwanWhy) d.push({ kind: 'note', label: e.taiwanWhy });
  if (e.taiwan !== e.taiwanRunning) {
    d.push({ kind: 'note', label: 'The Taiwan edition is read when the game starts, so restart the game to use the change.' });
    restartRow(d, 'Restarts the game now. Progress in the current mission is lost.');
  }
  return d;
}
function describeBday(d) {
  const e = eggState();
  const pick = (value) => () => { setup.setEgg('bday', value); render(); };
  d.push({ kind: 'opt', label: 'By the calendar', checked: e.bday === -1, help: 'What the game does itself: it looks at the date of your computer, and celebrates a developer on his birthday (from the year the game was made).', act: pick(-1) });
  d.push({ kind: 'opt', label: 'Never', checked: e.bday === -2, help: 'No birthday, not even on the day itself: no theme sample at the Apogee screen, no scream when you leave, and no secret enemies from Scott Host\'s.', act: pick(-2) });
  d.push({ kind: 'grp', label: 'Always' });
  birthdays().forEach(([name, date, help], i) => d.push({ kind: 'opt', label: `${name} · ${date}`, checked: e.bday === i, help, act: pick(i) }));
  return d;
}
// the Cheats section: God mode, the game's own (it turns it on from the environment of the DOS program; here the page sets it, at once), and the Death Ray of the Backspace key
function describeCheats(d) {
  const on = setup.god();
  d.push({
    kind: 'toggle', label: 'God mode', value: on ? 'On' : 'Off',
    help: 'The game\'s own god mode, set by an environment variable in DOS. Works at once, in a mission too. The ship takes no damage and the low shield warning stays silent. In the ship computer Z, X and C choose Bravo Sector, Tango Sector or Outer Regions and Q W E R T Y U I O choose wave 1 to 9; in a mission Esc wins the wave when "Abort Mission ?" is answered No; F8 shows a debug display. A new pilot starts with extra credits and every weapon, and the credits screens are skipped.',
    act: () => { setup.setGod(!on); render(); },
  });
  const ray = deathRayOn();
  d.push({
    kind: 'toggle', label: 'Death Ray', value: ray ? 'On' : 'Off', disabled: shareware(),
    help: shareware() ? 'The shareware game does not have this cheat: it is in the registered game.'
      : 'A cheat the registered game has built in: hold Backspace in a mission and the ship gets a Death Ray and three shield energies at every frame, and the score (your money) goes back to zero. On, as in the original; turn it off so that a stray Backspace does not set it off. Works at once.',
    act: () => { setup.setDeathRay(!ray); render(); },
  });
  return d;
}
// the User Interface section: the FPS counter, the widescreen filler, the UI Scale of the bar and the menus, and whether the game bar stays visible
function describeInterface(d) {
  const fps = sel('fpsshow');
  if (fps) d.push(selectRow(fps));
  const wide = sel('b-wide');                           // the button of the bar: its bubble has the explanation
  if (wide) d.push({ kind: 'toggle', label: 'Widescreen filler', value: wide.getAttribute('aria-pressed') === 'true' ? 'On' : 'Off', help: wide.querySelector('.tip-help').textContent, act: () => { wide.click(); render(); } });
  d.push({
    kind: 'range', label: 'UI Scale', min: UI_MIN, max: UI_MAX, step: UI_STEP, keyStep: UI_KEY_STEP, snap: snapUi, get: () => uiPct, set: setUi, reset: resetUi,
    help: 'How large the game bar, its bubbles and these menus are, from 75% to 400%; the slider sticks to the quarters (100, 125, 150 ...) when it comes near one. Until you choose, it follows the window: 100% at 640×400, more in a larger one. A size you choose is kept in this browser, and in Export data; double-click the slider to follow the window again.',
  });
  d.push({
    kind: 'toggle', label: 'Vertical volume slider', value: volVertical ? 'On' : 'Off',
    help: 'On: the volume slider of the bar stands upright, opening from the sound button (upwards; downwards with the bar at the top). Off: it opens lying down beside the button. Kept in this browser, and in Export data.',
    act: () => { volVertical = !volVertical; store.set(VOL_KEY, volVertical ? '1' : '0'); applyVolDirection(); render(); },
  });
  d.push(selectRow(posSelect));
  d.push({
    kind: 'toggle', label: 'Minimal game bar', value: barMini ? 'On' : 'Off',
    help: 'On: instead of the bar, a single icon (the Emupedia logo) shows in a corner, when the pointer comes near it; a click on it opens the bar where Bar position puts it. The bar stays while these settings are open. Kept in this browser, and in Export data.',
    act: () => { barMini = !barMini; barOpen = barMini; store.set(MINI_KEY, barMini ? '1' : '0'); applyMini(); show(); render(); },       // (open now, as the settings are on it: it closes once they are)
  });
  d.push(selectRow(cornerSelect));
  d.push({ kind: 'toggle', label: 'Keep game bar visible', value: pinned ? 'On' : 'Off', help: 'On (the default): the bar (or, minimal, its icon) stays over the picture, except while the mouse is captured. Off: it shows when the pointer is near its edge (or the icon\'s corner) and hides a few seconds later.', act: () => { pinned = !pinned; store.set(PIN_KEY, pinned ? 'pin' : 'auto'); applyPin(); render(); } });
  return d;
}
// (host.js says when a SoundFont has come or gone: an open list shows it)
if (document.getElementById('soundfont')) document.getElementById('soundfont').addEventListener('refresh', () => render());
// (host.js says when the game's Options window has moved Sound FX or Music: an open Sound list shows it, without being drawn again)
for (const id of ['sfxvol', 'musicvol']) document.getElementById(id)?.addEventListener('refresh', () => { for (const row of document.querySelectorAll('.prange')) row.sync?.(); });
// the Sound section: the volume and which chip or synthesiser plays the music (the dropdown of the page; General MIDI opens its list of SoundFonts)
function describeSound(d) {
  const vol = $('#volume'), snd = $('#b-sound');
  if (vol) {
    d.push({
      kind: 'range', cls: 'mix', label: 'Master', aria: 'Master volume', min: 0, max: 100, step: 1, dflt: 80, live: true, get: () => Number(vol.value), muted: !!snd && snd.getAttribute('aria-pressed') === 'false',
      set: (v) => { vol.value = String(v); vol.dispatchEvent(new Event('input', { bubbles: true })); },
      silent: () => !!snd && (snd.getAttribute('aria-pressed') === 'false' || Number(vol.value) === 0), onIcon: () => { if (snd) snd.click(); },
      help: 'How loud everything is, effects and music together, from 0 to 100% (double-click the slider to go back to 80%). At 0 the speaker is crossed out, and a click on the speaker switches the sound off and on (the sound button of the bar does the same). Kept in this browser, and in Export data.',
    });
  }
  for (const [id, label, dflt] of [['musicvol', 'Music', 80], ['sfxvol', 'Sound FX', 60]]) {        // (host.js keeps them: the game's own two volumes)
    const part = sel(id);
    if (!part) continue;
    d.push({
      kind: 'range', cls: 'mix', label, aria: `${label} volume`, min: 0, max: 100, step: 1, dflt, live: true, help: part.title,
      get: () => Number(part.value), set: (v) => { part.value = String(v); part.dispatchEvent(new Event('input', { bubbles: true })); },
    });
  }
  d.push({ kind: 'sep' });
  const chip = sel('chip');
  if (chip) {
    const off = chip.disabled || [...chip.options].every((o) => o.disabled);
    d.push({ kind: 'go', label: labelOf(chip), value: off ? '—' : chosen(chip), disabled: off, help: helpOf(chip), act: () => { view = { label: labelOf(chip), select: chip, parent: view }; render(true); } });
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
// the file (web/keys/NAME.svg) that shows a key, by its KeyboardEvent.code; the keys of the number pad are the set's own keypad-* ones, as on a real pad (the digit with Home, End, the arrows,
// PgUp ... under it, a double wide 0, a "+" two keys tall, style.css gives that one its height); the keys that are two keys tall on a keyboard (Enter and the keypad's Enter) have none
// and are drawn as text on a key of the same look
const CAP_FILES = {
  Escape: 'ESC', Backspace: 'BACKSPACE', Tab: 'TAB', CapsLock: 'CAPS_LOCK', ShiftLeft: 'SHIFT', ShiftRight: 'SHIFT', ControlLeft: 'CTRL', ControlRight: 'CTRL',
  AltLeft: 'ALT', AltRight: 'ALT', Space: 'SPACE', NumLock: 'num-lock', ScrollLock: 'scroll-lock', Home: 'HOME', End: 'END', PageUp: 'PAGE_UP', PageDown: 'PAGE_DOWN',
  Insert: 'INSERT', Delete: 'DELETE', ArrowUp: 'UP', ArrowDown: 'DOWN', ArrowLeft: 'LEFT', ArrowRight: 'RIGHT', Minus: 'MINUS', Equal: 'PLUS', BracketLeft: 'OPEN_BRACKET',
  BracketRight: 'CLOSED_BRACKET', Semicolon: 'SEMICOLON', Quote: 'QUOTES', Backquote: 'BACKTICK', Backslash: 'BACK_SLASH', IntlBackslash: 'BACK_SLASH', Comma: 'COMMA',
  Period: 'PERIOD', Slash: 'FORWARD_SLASH', NumpadAdd: 'keypad-plus', NumpadSubtract: 'keypad-minus', NumpadMultiply: 'keypad-asterix', NumpadDivide: 'keypad-slash', NumpadDecimal: 'keypad-period',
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
  const steering = sel('control') ? sel('control').value : '1';
  const steerWithMouse = steering === '1';
  const mouse = MOUSE_BUTTONS.map(([k, name, def]) => {
    const a = setup.readNumber('Mouse', k, def), act = MOUSE_ACTIONS.find((x) => x[0] === a);
    return { name, a, text: act ? act[1] : `Button ${a}` };
  });
  const tag = '<span class="tag">in use</span>';
  const mouseSec = `<section class="how-sec"><h3>Mouse ${steerWithMouse ? tag : ''}</h3>`
    + `<div class="how-mouse">${mouseSvg(mouse.map((m) => m.a))}<ul class="how-list">${mouse.map((m) => `<li><b>${m.name}</b><span class="what">${dot(m.a)}${m.text}</span></li>`).join('')}</ul></div>`
    + `<p class="how-note">${steerWithMouse ? 'The ship follows the pointer, and the movement keys steer it too. The keys for the guns, the special weapon and the mega bomb work with the mouse as well.' : 'Used when Steer with is Mouse: the ship then follows the pointer.'}</p></section>`;
  const [up, dn, lf, rt] = [['MoveUp', 72], ['MoveDn', 80], ['MoveLeft', 75], ['MoveRight', 77]].map(([k, def]) => key(k, def));
  const keyboardSec = `<section class="how-sec"><h3>Keyboard ${steering === '0' ? tag : ''}</h3><ul class="how-keys">`
    + keyRow(`<span class="caps arrows"><span></span>${capScan(up)}<span></span>${capScan(lf)}${capScan(dn)}${capScan(rt)}</span>`, 'Move the ship')
    + `${keyRow(capScan(key('Fire', 29)), 'Fire guns', 0)}${keyRow(capScan(key('FireSp', 56)), 'Fire special weapon', 1)}`
    + `${keyRow(capScan(key('ChangeSp', 57)), 'Change special weapon', 2)}${keyRow(capScan(key('MegaFire', 54)), 'Mega bomb', 3)}</ul></section>`;
  const specials = [['Digit1', '1'], ['Digit2', '2'], ['Digit3', '3'], ['Digit4', '4'], ['Digit5', '5'], ['Digit6', '6'], ['Digit7', '7'], ['Digit8', '8'], ['Digit9', '9'], ['Digit0', '0'], ['Minus', '-']];
  const weaponSec = '<section class="how-sec"><h3>Special weapons</h3>'
    + `<div class="caps six">${specials.map(([c, n]) => capCode(c, n)).join('')}</div>`
    + '<p class="how-note">Press the number of a special weapon you have to select it, instead of stepping through them.</p></section>';
  const playSec = '<section class="how-sec"><h3>While you play</h3><ul class="how-keys">'
    + keyRow(capCode('KeyP', 'P'), 'Pause') + keyRow(capCode('F1', 'F1'), 'The game\'s help') + keyRow(capCode('Escape', 'Esc'), 'Abort the mission (it asks first)')
    + (deathRayOn() ? keyRow(capCode('Backspace', 'Backspace'), 'Death Ray, a cheat: a Death Ray and three shield energies, and the money back to zero (switch it off in Settings, Game, Cheats)') : '')
    + '</ul></section>';
  const deltaSt = setup.delta();
  const shipSec = deltaSt && deltaSt.state === 'on'
    ? '<section class="how-sec"><h3>Ship computer</h3><ul class="how-keys">' + keyRow(capCode('KeyD', 'D'), 'Choose Delta Sector, the fourth campaign') + '</ul>'
      + '<p class="how-note">The ship computer is the screen before each mission: click a sector, or press D for Delta Sector.</p></section>' : '';
  const pageSec = '<section class="how-sec"><h3>This page</h3><ul class="how-keys compact">'
    + keyRow(`<span class="caps stack">${capCode('NumpadSubtract', 'Num −')}${capCode('NumpadAdd', 'Num +')}</span>`, 'Previous and next scaler')       // (the "-" over the tall "+", as on a number pad)
    + keyRow(capCode('NumLock', 'Num Lock'), 'Sub-pixel scroll on and off')
    + keyRow(`${capCode('NumpadDivide', 'Num /')}${capCode('NumpadMultiply', 'Num *')}`, 'Smaller and larger Scale')
    + keyRow([0, 1, 2, 3].map((n) => capCode(`Numpad${n}`, `Num ${n}`)).join(''), 'Canvas 2D, WebGL, WebGL 2 or WebGPU as the renderer')
    + `${keyRow(capCode('Escape', 'Esc'), 'Lets go of the mouse when it is captured (by a click on the game, or the Capture mouse button)')}</ul>`
    + `<p class="how-note">${barMini ? 'The Emupedia icon in its corner opens the game bar.' : pinned ? `The game bar stays along the ${barPos} edge of the picture.` : `The game bar comes when the pointer is near the ${barPos} edge of the picture.`} Keys and buttons are changed under Controls in the settings.</p></section>`;
  const touchSec = sel('touchmode') && sel('touchmode').value === 'off' ? '' : '<section class="how-sec"><h3>Touch screen</h3>'
    + '<p class="how-note">Steer with, in Controls, chooses how to fly. Virtual Joystick: drag anywhere on the left half (Joystick sensitivity, in Touch controls, sets how far for full speed). Touch: the ship follows your finger on the picture. At the right, hold Fire (or switch Auto on); Weapon selects the next special weapon and Bomb drops a mega bomb. Esc and Pause are beside them. '
    + 'In the menus a tap is a click. The keyboard opens by itself for the pilot\'s name and callsign; if it does not, tap the picture or Keyboard. '
    + 'On-screen keyboard, in Touch controls, chooses Virtual (the page\'s own) or Native (the device\'s).</p></section>';
  const onTouch = matchMedia('(pointer: coarse)').matches;                  // (a phone or a tablet reads about its own controls first)
  return `<div class="how">${onTouch ? touchSec : ''}${steerWithMouse ? mouseSec + keyboardSec : keyboardSec + mouseSec}${weaponSec}${playSec}${onTouch ? '' : touchSec}${shipSec}${pageSec}</div>`;
}

// the text of one block of #help-about (data-about: game or emupedia: the logo, the name and the description), with the shareware paragraph only for the shareware game
const aboutHtml = (block) => {
  const copy = $(`#help-about [data-about="${block}"]`).cloneNode(true);
  if (!shareware()) copy.querySelectorAll('[data-only="shareware"]').forEach((n) => n.remove());
  const running = setup.version();
  if (running) copy.querySelectorAll('[data-game-version]').forEach((n) => { n.textContent = running.version; });       // (the version that runs, which Game, Version chooses)
  const link = copy.querySelector('a[href^="https://emupedia."]');                 // the site that shows this page, as the logo of the bar opens it
  if (link) { const site = emupediaSite(); link.href = site.url; link.textContent = site.domain; }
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
    if (view.bind === 'game') return describeGame(d);
    if (view.bind === 'cheats') return describeCheats(d);
    if (view.bind === 'eggs') return describeEggs(d);
    if (view.bind === 'bday') return describeBday(d);
    if (view.bind === 'version') return describeVersion(d);
    if (view.bind === 'interface') return describeInterface(d);
    if (view.bind === 'sound') return describeSound(d);
    if (view.bind === 'touch') return describeTouch(d);
    if (view.bind === 'keys') return describeKeys(d);
    if (view.bind === 'mouse') return describeMouse(d);
    if (view.choice) return describeChoice(d);
    const select = view.select;
    if (select.id === 'control' && armed.startsWith('control:')) {
      const want = [...select.options].find((o) => o.value === armed.slice(8));
      d.push({ kind: 'note', label: `Click ${want ? textOf(want) : 'it'} again to restart the game and steer that way. Progress in the current mission is lost.` });
    }
    const fonts = sel('soundfont');                       // General MIDI is a list of its own: which SoundFont
    // (only a game that started with the DOS joystick restarts to steer another way; keyboard and mouse change as it runs)
    const restarts = (value) => select.id === 'control' && value !== 'joystick' && !['0', '1'].includes(select.dataset.game);
    const add = (opt) => opt.hidden || d.push(select.id === 'chip' && opt.value === '4' && fonts ? {
      kind: 'opt', sub: true, label: 'General MIDI', value: chosen(fonts), checked: fonts.value !== 'none', disabled: opt.disabled, help: opt.dataset.help || '',
      act: () => { armed = ''; view = { label: 'General MIDI', select: fonts, parent: view }; render(true); },
    } : {
      kind: 'opt', label: textOf(opt), checked: select.value === opt.value, disabled: opt.disabled, help: opt.dataset.help || '',
      act: () => {
        if (select.value !== opt.value && restarts(opt.value) && armed !== `control:${opt.value}`) { arm(`control:${opt.value}`); return; }     // (the game restarts: ask first)
        armed = '';
        select.value = opt.value; select.dispatchEvent(new Event('change', { bubbles: true })); render();
      },
    });
    for (const child of select.children) {
      if (child.tagName === 'OPTGROUP') {
        d.push({ kind: 'grp', label: child.label });
        for (const opt of child.children) add(opt);
      } else add(child);
    }
    const pick = sel('pick-sf');
    if (select === fonts && pick) {                       // under the SoundFonts: one of your own
      d.push({ kind: 'sep' });
      d.push({ kind: 'action', label: 'Load SoundFont…', help: pick.closest('label').title, act: () => { closePanel(false); pick.click(); } });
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
    if (id === '#game') {
      const st = setup.delta();
      const on = st && st.state !== 'unavailable' && st.wanted;
      d.push({ kind: 'go', label: 'Game', value: st && st.state === 'unavailable' ? '—' : on ? 'Delta Sector on' : 'Delta Sector off', help: 'Delta Sector, a fourth campaign of nine waves that is made from your own game files.', act: () => { view = { label: 'Game', bind: 'game' }; render(true); } });
      continue;
    }
    if (id === '#interface') {
      d.push({ kind: 'go', label: 'User Interface', value: `${uiPct}%`, help: 'How the page looks around the picture: the FPS counter, the widescreen filler, the UI Scale of the game bar and these menus, and whether the game bar stays visible.', act: () => { view = { label: 'User Interface', bind: 'interface' }; render(true); } });
      continue;
    }
    if (id === '#sound') {
      const chip = sel('chip');
      d.push({ kind: 'go', label: 'Sound', value: chip ? chosen(chip) : '', help: 'The volumes (master, music, Sound FX) and what plays the music.', act: () => { view = { label: 'Sound', bind: 'sound' }; render(true); } });
      continue;
    }
    const select = sel(id);
    if (!select) continue;
    d.push(selectRow(select));
  }
  const own = sel('b-own');
  if (own && shareware()) { d.push({ kind: 'sep' }); d.push({ kind: 'action', label: own.textContent.trim(), help: own.title, act: () => own.click() }); }
  d.push({ kind: 'sep' });
  d.push({ kind: 'go', label: 'How to play', help: 'The keys and the mouse buttons as they are set now, the special weapons, what P, F1 and Esc do, and the shortcut keys of the page.', act: () => { view = { label: 'How to play', bind: 'howto' }; render(true); } });
  d.push({ kind: 'go', label: 'About', help: 'About the game, and about Emupedia, the nonprofit project this page is part of.', act: () => { view = { label: 'About', bind: 'about' }; render(true); } });
  return d;
}

// ---- icons of the rows: line drawings on a 24 by 24 grid, drawn in the colour of the text (style.css gives them their size and weight) --------------------------------
const ICON = {
  video: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  sound: '<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
  gamepad: '<rect x="2.5" y="7" width="19" height="10" rx="5"/><path d="M7 10v4M5 12h4M16 11h.01M18 13h.01"/>',
  jet: '<path d="M12 2.5l1.8 6.5 7.2 4.5v2L13.8 13l-.5 4.5 2.2 1.7V21L12 20l-3.5 1v-1.8l2.2-1.7-.5-4.5L3 15.5v-2L10.2 9 12 2.5z"/>',
  sliders: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/>',
  sparkles: '<path d="M10 3l1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8L10 3z"/><path d="M19 15v5M16.5 17.5h5"/>',
  egg: '<path d="M12 3c-3.5 0-6 5-6 9a6 6 0 0 0 12 0c0-4-2.5-9-6-9z"/><path d="M8.5 13.5l2-1.5 2 1.5 2-1.5"/>',
  save: '<path d="M5 4h11l3 3v13H5V4z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  delta: '<path d="M12 4l9 16H3L12 4z"/>',
  layers: '<path d="M12 4l9 4.5-9 4.5-9-4.5L12 4z"/><path d="M3 12.5L12 17l9-4.5M3 16.5L12 21l9-4.5"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/>',
  bolt: '<path d="M13 2L5 14h6l-1 8 8-12h-6l1-8z"/>',
  cake: '<rect x="4" y="12" width="16" height="8" rx="1.5"/><path d="M4 16c3 2 5-2 8 0s5 2 8 0M12 12V9M12 6c-1 .8-1 1.7 0 2.5 1-.8 1-1.7 0-2.5"/>',
  ghost: '<path d="M5 20V11a7 7 0 0 1 14 0v9l-3-2-2 2-2-2-2 2-2-2-3 2z"/><path d="M9.5 11h.01M14.5 11h.01"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  note: '<path d="M9 18V6l10-2v12"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="16" r="2"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
  download: '<path d="M12 4v11M7 11l5 5 5-5M4 20h16"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
  steer: '<path d="M12 3l7 17-7-4-7 4 7-17z"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  mouse: '<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 3v7M6 10h12"/>',
  mouseL: '<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 3v7M6 10h12M6 10a6 6 0 0 1 6-7v7H6z"/>',
  mouseR: '<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 3v7M6 10h12M18 10a6 6 0 0 0-6-7v7h6z"/>',
  mouseM: '<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M6 10h12M12 5.5v3.5"/>',
  gauge: '<path d="M4 17a8 8 0 1 1 16 0"/><path d="M12 17l4-6"/>',
  wide: '<rect x="2.5" y="7" width="19" height="10" rx="1.5"/><path d="M6 12h12M8 10l-2 2 2 2M16 10l2 2-2 2"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  pin: '<path d="M9 4h6l-1 6 3 3H7l3-3-1-6zM12 13v7"/>',
  chip: '<rect x="6" y="6" width="12" height="12" rx="1.5"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
  stopwatch: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/>',
  crop: '<path d="M6 3v15h15M3 6h15v15"/>',
  zoom: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l5 5M11 8v6M8 11h6"/>',
  grid: '<rect x="4" y="4" width="6" height="6"/><rect x="14" y="4" width="6" height="6"/><rect x="4" y="14" width="6" height="6"/><rect x="14" y="14" width="6" height="6"/>',
  lines: '<path d="M3 6h18M3 10h18M3 14h18M3 18h18"/>',
  ffwd: '<path d="M4 6l8 6-8 6V6zM12 6l8 6-8 6V6z"/>',
  vmove: '<path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4"/>',
  book: '<path d="M4 5.5C6.5 4 9.5 4 12 5.5c2.5-1.5 5.5-1.5 8 0V19c-2.5-1.5-5.5-1.5-8 0-2.5-1.5-5.5-1.5-8 0V5.5z"/><path d="M12 5.5V19"/>',
  emupedia: '<path stroke-width="1.15" d="M12.0 4.7L13.5 6.3L15.7 5.7L16.2 7.8L18.3 8.4L17.7 10.5L19.3 12.0L17.7 13.5L18.3 15.6L16.2 16.2L15.7 18.3L13.5 17.7L12.0 19.3L10.5 17.7L8.4 18.3L7.8 16.2L5.7 15.6L6.3 13.5L4.7 12.0L6.3 10.5L5.7 8.3L7.8 7.8L8.3 5.7L10.5 6.3z"/><path stroke-width="1.15" d="M13.0 3.5L12.0 0.4L11.0 3.5M18.9 17.1L22.0 17.8L19.9 15.4M4.1 15.4L2.0 17.8L5.1 17.1"/><circle stroke-width="1.15" cx="12.0" cy="3.5" r="1.1"/><circle stroke-width="1.15" cx="19.4" cy="16.2" r="1.1"/><circle stroke-width="1.15" cx="4.6" cy="16.2" r="1.1"/><path d="M9.2 12.2h5.5A2.85 2.85 0 1 0 14 14.3"/>',
  volume: '<path d="M4 9.5v5h4l5 4v-13l-5 4H4z"/><path d="M16.5 9a4.2 4.2 0 0 1 0 6M19 6.2a8 8 0 0 1 0 11.6"/>',     // (the drawings of the sound button of the bar: speaker with waves, and crossed out)
  mute: '<path d="M4 9.5v5h4l5 4v-13l-5 4H4z"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  left: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  right: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  target: '<circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>',
  rocket: '<path d="M14.5 4.5c3.3-.8 5-.5 5-.5s.3 1.7-.5 5L13.5 14.5l-4-4 5-6z"/><path d="M9.5 14.5L6 18M6.5 11l-2.5 1.5M12.5 17.5L11 20"/><circle cx="15.5" cy="8.5" r="1.2"/>',
  repeat: '<path d="M17 3l4 4-4 4M21 7H8a4 4 0 0 0-4 4M7 21l-4-4 4-4M3 17h13a4 4 0 0 0 4-4"/>',
  bomb: '<circle cx="10.5" cy="14" r="6.5"/><path d="M15 9.5c1-1.2 1.3-2.5 3-3M19.5 3.5l-1 2M21 6.5l-2-.5M17 3.5l.5 2"/>',
  reset: '<path d="M4 4v6h6M4.5 13a8 8 0 1 0 2-7.5L4 10"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8L3 12z"/><circle cx="7.5" cy="8.5" r="1.2"/>',
  minibar: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><rect x="6" y="13" width="4" height="4" rx="1"/>',
  corner: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/><rect x="5.5" y="14.5" width="4" height="4" rx="1"/>',
  dock: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 15.5h18M7 18h.01M11 18h.01"/>',
  joystick: '<circle cx="12" cy="6" r="3.5"/><path d="M12 9.5V16"/><rect x="4" y="16" width="16" height="4.5" rx="2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
};
// which icon goes with which row, by its label (a row can also name its own with `icon`); the rows of a choice (a tick), the lists of pilots and the texts have none
const ICON_OF = {
  'Video': 'video', 'Sound': 'sound', 'Controls': 'gamepad', 'Game': 'jet', 'User Interface': 'sliders', 'About': 'info', 'Use my own game files': 'folder',
  'Renderer': 'chip', 'Frame rate': 'stopwatch', 'Shape': 'crop', 'Scale': 'zoom', 'Scaler': 'grid', 'Scanlines': 'lines', 'Brightness': 'sun', 'Quick fades': 'ffwd', 'Sub-pixel scroll': 'vmove',
  'Master': 'volume', 'Sound FX': 'sparkles', 'Vertical volume slider': 'vmove', 'Music': 'note', 'Music device': 'note', 'Load SoundFont…': 'upload',
  'Steer with': 'steer', 'Touch controls': 'joystick', 'Show controls': 'eye', 'Joystick sensitivity': 'gauge','Redefine keyboard keys': 'keyboard', 'Redefine mouse buttons': 'mouse', 'Left button': 'mouseL', 'Right button': 'mouseR', 'Middle button': 'mouseM',
  'Move up': 'up', 'Move down': 'down', 'Move left': 'left', 'Move right': 'right', 'Fire guns': 'target', 'Fire special weapon': 'rocket', 'Change special weapon': 'repeat', 'Mega bomb': 'bomb',
  'Reset the keys': 'reset', 'Reset the buttons': 'reset', 'Restart the game': 'reset',
  'Version': 'tag', 'High detail': 'layers', 'Delta Sector': 'delta', 'Cheats': 'sparkles', 'God mode': 'shield', 'Death Ray': 'bolt', 'Easter eggs': 'egg', 'Developer birthday': 'cake', 'Secret enemies': 'ghost', 'Taiwan edition': 'globe',
  'Saved Data': 'save', 'Export data': 'download', 'Import data…': 'upload', 'Forget data': 'trash',
  'FPS counter': 'gauge', 'Widescreen filler': 'wide', 'Capture mouse on click': 'mouseL', 'UI Scale': 'expand', 'Bar position': 'dock', 'Minimal game bar': 'minibar', 'Minimal bar corner': 'corner','Keep game bar visible': 'pin', 'On-screen keyboard': 'keyboard', 'General MIDI': 'note',
  'About Raptor: Call of the Shadows': 'jet', 'About Emupedia': 'emupedia', 'How to play': 'book',
};
function iconNode(item) {
  if (item.kind === 'opt' || item.kind === 'info') return null;
  const name = item.icon || ICON_OF[item.label];
  if (!name || !ICON[name]) return null;
  const span = document.createElement('span');
  span.className = 'ico';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg viewBox="0 0 24 24">${ICON[name]}</svg>`;
  return span;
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
    row.className = item.cls ? `prange ${item.cls}` : 'prange';
    row.setAttribute('role', 'group');
    if (item.help) { row.dataset.help = item.help; row.dataset.tip = item.label; }
    label.className = 'rl';
    label.textContent = item.label;
    value.className = 'rv';
    input.type = 'range';
    input.min = item.min; input.max = item.max; input.step = item.step;
    watchRange(input);
    input.setAttribute('aria-label', item.aria || item.label);
    const show = (v) => { input.value = v; value.textContent = `${v}%`; input.setAttribute('aria-valuetext', `${v}%`); };
    show(item.get());
    // while the slider is dragged only the number changes: the panel under the pointer would change size with every step and carry the slider away from the pointer;
    // the size is applied when it is let go of, a third of a second later (a double-click then still finds the slider where the first click left it: it goes back to the default, which for the UI Scale is the window's own size)
    let byKey = false;                                  // (a slider with snap points sticks to them under the pointer, not under the keyboard)
    input.addEventListener('keydown', (e) => {
      byKey = true;
      if (!item.keyStep || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      e.preventDefault();
      e.stopPropagation();
      input.value = Number(input.value) + (e.key === 'ArrowRight' ? item.keyStep : -item.keyStep);    // (the input keeps it between min and max)
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new Event('change'));
    });
    input.addEventListener('keyup', () => { byKey = false; });
    input.addEventListener('blur', () => { byKey = false; });
    input.addEventListener('input', () => {
      if (item.snap && !byKey) input.value = item.snap(Number(input.value));
      value.textContent = `${input.value}%`;
      hideTip();
      if (item.live) item.set(Number(input.value));     // (live: the volume, which changes nothing about the panel)
    });
    input.addEventListener('change', () => {
      if (item.live) return;
      clearTimeout(uiTimer);
      uiTimer = setTimeout(() => { item.set(Number(input.value)); show(item.get()); }, 350);
    });
    input.addEventListener('dblclick', () => { clearTimeout(uiTimer); if (item.reset) item.reset(); else item.set(item.dflt); show(item.get()); });
    const ico = iconNode(item);
    if (ico) row.append(ico);
    if (ico && item.silent) {                          // (the volume: the speaker is crossed out when the sound is off or the slider is at 0, and a click on it switches the sound)
      const setIcon = () => { const silent = item.silent(); ico.firstChild.innerHTML = ICON[silent ? 'mute' : 'volume']; ico.classList.toggle('on', silent); };
      ico.classList.add('ico-click');                 // (not "btn": that is the page's own button style)
      ico.addEventListener('click', () => { item.onIcon(); setIcon(); });
      input.addEventListener('input', setIcon);
      setIcon();
    }
    row.append(label, input, value);
    row.sync = () => show(item.get());                  // (for a value that changed outside the panel: the game's own volume sliders)
    return row;
  }
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'prow' + (item.kind === 'go' || item.sub ? ' go' : '') + (item.kind === 'back' ? ' back' : '') + (item.kind === 'opt' ? ' opt' : '') + (item.danger ? ' danger' : '') + (item.listening ? ' listen' : '');
  b.setAttribute('role', item.kind === 'opt' ? 'menuitemradio' : item.kind === 'toggle' ? 'menuitemcheckbox' : 'menuitem');
  if (item.help) { b.dataset.help = item.help; b.dataset.tip = item.label; }       // the bubble of showTip, not the browser's tooltip
  if (item.kind === 'opt') {
    b.setAttribute('aria-checked', String(!!item.checked));
    const ck = document.createElement('span'); ck.className = 'ck'; ck.textContent = item.checked ? '✓' : ''; b.appendChild(ck);
  }
  if (item.kind === 'toggle') b.setAttribute('aria-checked', String(item.value === 'On'));
  const ico = iconNode(item);
  if (ico) b.appendChild(ico);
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

// How deep the open view is (0 the list of sections, 1 a section, 2 a list inside a section): going deeper brings the rows in from the right, going back from the left,
// and a list that opens (or the same depth) rises from below.  Only a change of view animates: a row that changed its value in place does not move.
const depthOf = (v) => { let n = 0; for (; v; v = v.parent) n++; return n; };
let lastDepth = 0;
const togglePrev = new Map();                          // the state each switch had when the panel was last drawn, so that the knob can slide to the new one
const prefersReducedMotion = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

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
  const nodes = items.map(node);
  if (!force) panel.classList.remove('nav');                  // (a list that is only redrawn, a choice that was made, does not come in again)
  // a switch that was changed: it is drawn as it was and given the new state a moment later, so that the knob slides (a rebuilt row would just jump)
  const flips = [];
  items.forEach((it, i) => {
    if (it.kind !== 'toggle') return;
    const key = `${view ? view.label : ''}|${it.label}`, was = togglePrev.get(key);
    if (!force && was !== undefined && was !== it.value && !prefersReducedMotion()) { nodes[i].setAttribute('aria-checked', String(was === 'On')); flips.push([nodes[i], it.value === 'On']); }
    togglePrev.set(key, it.value);
  });
  panel.replaceChildren(...nodes);
  if (flips.length) {                                          // (a timer too: a page that is not shown gets no animation frames, and the switch must not stay as it was)
    let done = false;
    const flip = () => { if (!done) { done = true; flips.forEach(([n, on]) => n.setAttribute('aria-checked', String(on))); } };
    requestAnimationFrame(() => requestAnimationFrame(flip));
    setTimeout(flip, 120);
  }
  if (force) {
    const depth = depthOf(view);
    panel.dataset.nav = depth > lastDepth ? 'fwd' : depth < lastDepth ? 'back' : 'same';
    lastDepth = depth;
    nodes.forEach((n, i) => n.style.setProperty('--i', i));      // (the rows come one after the other: the stylesheet staggers them by this number)
    panel.classList.remove('nav');
    void panel.offsetWidth;                                       // (so that the same animation can start again)
    panel.classList.add('nav');
  }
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
  const where = btn === mini ? (barCorner[0] === 't' ? 'below' : 'above') : { bottom: 'above', top: 'below', left: 'right', right: 'left' }[barPos];
  if (btn.closest('.vol-group') && volVertical && !sideBar()) {                                    // the sound button: its bubble is at the left of the button (style.css), as wide as the room there is
    tip.style.left = ''; tip.style.top = ''; tip.style.maxHeight = ''; tip.style.overflow = '';
    tip.style.maxWidth = `${Math.max(120, Math.min(280 * uiEff, btn.getBoundingClientRect().left - fr.left - 2 * M - 10 * uiEff))}px`;
    return;
  }
  tip.style.maxHeight = ''; tip.style.overflow = ''; tip.style.left = ''; tip.style.top = '';
  if (where === 'right' || where === 'left') {                                                       // a column of buttons: beside the button, level with it, inside the picture
    const br = bar.getBoundingClientRect();
    tip.style.maxWidth = `${Math.max(120, Math.min(280 * uiEff, fr.width - br.width - 2 * M - 10 * uiEff))}px`;
    const b = btn.getBoundingClientRect(), h = tip.offsetHeight;
    // (the horizontal volume slider opens beside the sound button: its bubble goes under it)
    const wanted = btn.closest('.vol-group') && !volVertical ? b.bottom + 4 : b.top + b.height / 2 - h / 2;
    const top = Math.max(fr.top + M, Math.min(wanted, fr.bottom - h - M));
    tip.style.top = `${top - b.top}px`;
    tip.style.transformOrigin = where === 'right' ? '0 50%' : '100% 50%';
    return;
  }
  tip.style.maxWidth = `${Math.min(280 * uiEff, fr.width - 2 * M)}px`;
  tip.style.left = '0px';
  const b = btn.getBoundingClientRect();
  // a text taller than the room above the button (a long bubble at a large UI Scale in a small window): as wide as the picture, then cut off at its top edge
  const margin = parseFloat(getComputedStyle(tip)[where === 'below' ? 'marginTop' : 'marginBottom'] || '0');
  const room = where === 'below' ? fr.bottom - b.bottom - M - margin : b.top - fr.top - M - margin;
  if (tip.offsetHeight > room) tip.style.maxWidth = `${fr.width - 2 * M}px`;
  if (tip.offsetHeight > room) { tip.style.maxHeight = `${Math.max(0, room)}px`; tip.style.overflow = 'hidden'; }
  const w = tip.offsetWidth;
  const left = Math.max(fr.left + M, Math.min(b.left, fr.right - M - w));          // where its left edge goes, in the page
  tip.style.left = `${left - b.left}px`;
  tip.style.transformOrigin = `${b.left + b.width / 2 - left}px ${where === 'below' ? '0' : '100%'}`;     // it grows from the button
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
  const ceil = barPos === 'top' ? Math.max(fr.top, br.bottom) : fr.top;   // the bubbles stay clear of the bar, whichever edge of the picture it is on
  const floor = barPos === 'bottom' ? Math.min(fr.bottom, br.top) : fr.bottom;
  const leftEdge = barPos === 'left' ? Math.max(fr.left, br.right) : fr.left, rightEdge = barPos === 'right' ? Math.min(fr.right, br.left) : fr.right;
  const roomLeft = pr.left - leftEdge - M - GAP, roomRight = rightEdge - pr.right - M - GAP, availH = floor - ceil - 2 * M;
  const clampY = (y, hh) => Math.max(ceil + M, Math.min(y, floor - hh - M));
  const clampX = (x, ww) => Math.max(leftEdge + M, Math.min(x, rightEdge - ww - M));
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
    top = barPos === 'top' ? clampY(Math.max(pr.bottom, ceil) + GAP, h)    // below the panel when the bar is at the top
      : clampY(Math.min(pr.top, floor) - GAP - h, h);                     // above the panel, and above the bar when the panel is below the picture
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
  if (sideBar()) {                                      // beside the column of buttons: the room it leaves, and the picture's whole height
    panel.style.setProperty('--pop-w', `${Math.max(160, frame.clientWidth - bar.offsetWidth - 16)}px`);
    panel.style.setProperty('--pop-h', `${Math.max(120, frame.clientHeight - 16)}px`);
    return;
  }
  panel.style.removeProperty('--pop-w');
  panel.style.setProperty('--pop-h', `${Math.max(120, frame.clientHeight - bar.offsetHeight - 16)}px`);
}
let closeTimer = 0;
function openPanel(fromKeyboard) {
  view = null;
  lastSig = '';
  lastDepth = 0;
  clearTimeout(closeTimer);
  panel.classList.remove('closing');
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
  if (!panelOpen()) return;
  if (prefersReducedMotion()) panel.hidden = true;
  else {                                                         // it fades out, then goes (openPanel before that cancels it)
    panel.classList.add('closing');
    closeTimer = setTimeout(() => { panel.hidden = true; panel.classList.remove('closing'); }, 150);
  }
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
  if (document.activeElement.type === 'range' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;       // (the slider moves; without this Left left the view instead)
  if (e.key === 'ArrowDown') rows[(at + 1) % rows.length].focus();
  else if (e.key === 'ArrowUp') rows[(at - 1 + rows.length) % rows.length].focus();
  else if (e.key === 'Home') rows[0].focus();
  else if (e.key === 'End') rows[rows.length - 1].focus();
  else if ((e.key === 'ArrowLeft' || e.key === 'Escape') && view) { view = view.parent || null; render(true); const first = panel.querySelector('.prow'); if (first) first.focus(); }
  else if (e.key === 'Escape') { closePanel(false); gear.focus(); }
  else return;
  e.preventDefault();
  e.stopPropagation();
});
gear.addEventListener('keydown', (e) => { if (e.key === 'Escape' && panelOpen()) { closePanel(false); e.preventDefault(); } });
