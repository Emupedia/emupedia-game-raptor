// The bar over the bottom of the picture, and its settings panel.
//
// The bar is in index.html: icon buttons for what is used all the time (capture the mouse, widescreen, shape, sub-pixel scroll, sound and volume,
// fullscreen) and a gear that opens the settings panel.  This file does the two things the markup cannot:
//
//   * it shows and hides the bar: it comes when the pointer is near the bottom edge of the picture (or a finger touches it, or a button of
//     it has the keyboard focus) and goes a few seconds after the pointer leaves it, unless the panel is open, the pointer is on the bar or
//     "Keep the bar visible" is on (the choice is kept in this browser).  While the mouse is captured it stays away.
//   * it builds the settings panel from the page's own controls: the dropdowns of #settings-model (Scaler, Scale, Renderer, Scanlines,
//     Frame rate, Controls, Music chip) stay what they are, real <select>s that host.js reads and sets, and the panel lists them: a row
//     for each, the choice it holds on the right, a click opens the list of its choices (greyed ones stay greyed, as in the dropdown) and a
//     click on a choice sets the select and sends it a change event.  The buttons of the model (Quick fades, SoundFont, own game files,
//     Forget data) are rows too and are clicked for you; How to play and About open the texts of #help-play and #help-about (the page has no
//     title or notes of its own: the picture has the window), and a warning about a browser that keeps nothing shows at the top.  The panel is rebuilt when what it shows changes (the numpad shortcuts and the
//     page itself change the selects), so it is always what the selects say.
//   * it remaps the keyboard and the mouse: Keyboard keys and Mouse buttons are views of the panel that change the keys of SETUP.INI that the game reads
//     (setup-ini.js) when it starts; a key is chosen by pressing it, a button's action from a list; the game restarts to use them.

import { SCANCODES, browserOnlyKey } from './keymap.js';
import * as setup from './setup-ini.js';

const $ = (sel) => document.querySelector(sel);
const frame = $('#frame'), bar = $('#bar'), panel = $('#bar-panel'), gear = $('#b-settings'), stage = $('#stage'), canvas = $('#screen');

const SHOW_MS = 3000;                                  // how long the bar stays after the pointer left it
const PIN_KEY = 'raptor.bar';                          // 'pin' = always visible

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* the browser keeps nothing: the choice lasts until the page closes */ } },
};
let pinned = store.get(PIN_KEY) === 'pin';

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
document.addEventListener('fullscreenchange', () => { show(); if (panelOpen()) fitPanel(); });
new MutationObserver(() => { if (!stage.hidden) show(); }).observe(stage, { attributes: true, attributeFilter: ['hidden'] });
if (!stage.hidden) show();
bar.classList.toggle('bar-hidden', !pinned && stage.hidden);

// ---- the settings panel --------------------------------------------------------------------------------------------------
const SELECTS = ['scaling', 'scale', 'renderer', 'scan', 'smooth', 'fpsshow', 'control', 'chip'];
const sel = (id) => document.getElementById(id);
const labelOf = (select) => {
  const span = select.closest('label') && select.closest('label').querySelector('span');
  return span ? span.textContent.trim() : select.getAttribute('aria-label') || select.id;
};
const helpOf = (select) => (select.closest('label') && select.closest('label').title) || '';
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
  ['MoveUp', 'Move up', 72, 'Moves the ship up (arrows only move it when the Controls choice is Keyboard; the mouse moves it otherwise).'],
  ['MoveDn', 'Move down', 80, 'Moves the ship down.'],
  ['MoveLeft', 'Move left', 75, 'Moves the ship to the left.'],
  ['MoveRight', 'Move right', 77, 'Moves the ship to the right.'],
  ['Fire', 'Fire guns', 29, 'Fires the guns: hold it. Works with the Controls choice Mouse too.'],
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
      help: `What the ${name.toLowerCase()} of the mouse does in the game. Only used when the Controls choice is Mouse.`,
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

const aboutHtml = () => {                              // the text of the page's own description, with the shareware paragraph only for the shareware game
  const copy = $('#help-about').cloneNode(true);
  if (!shareware()) copy.querySelectorAll('[data-only="shareware"]').forEach((n) => n.remove());
  return copy.innerHTML;
};

function describe() {
  const d = [];
  if (view) {
    d.push({ kind: 'back', label: view.label, act: () => { stopCapture(); view = view.parent || null; render(true); } });
    if (view.html !== undefined) { d.push({ kind: 'text', html: view.html }); return d; }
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
    const select = sel(id);
    if (!select) continue;
    const off = select.disabled || [...select.options].every((o) => o.disabled);
    d.push({ kind: 'go', label: labelOf(select), value: off ? '—' : chosen(select), disabled: off, help: helpOf(select), act: () => { view = { label: labelOf(select), select }; render(true); } });
  }
  d.push({ kind: 'go', label: 'Keyboard keys', help: 'Choose the key of each action: move, fire, special weapon, change weapon, mega bomb. Written to SETUP.INI, which the game reads when it starts.', act: () => { view = { label: 'Keyboard keys', bind: 'keys' }; render(true); } });
  d.push({ kind: 'go', label: 'Mouse buttons', help: 'Choose what the left, right and middle button of the mouse do. Written to SETUP.INI, which the game reads when it starts.', act: () => { view = { label: 'Mouse buttons', bind: 'mouse' }; render(true); } });
  d.push({ kind: 'sep' });
  const quick = sel('b-quick');
  if (quick) d.push({ kind: 'toggle', label: 'Quick fades', value: quick.getAttribute('aria-pressed') === 'true' ? 'On' : 'Off', help: quick.title, act: () => { quick.click(); render(); } });
  const subpixel = sel('b-subpixel');                   // greyed while the frame rate is Original (the scroll in between needs the pictures in between)
  if (subpixel) d.push({ kind: 'toggle', label: 'Sub-pixel scroll', value: subpixel.getAttribute('aria-pressed') === 'true' ? 'On' : 'Off', disabled: subpixel.disabled, help: subpixel.title, act: () => { subpixel.click(); render(); } });
  d.push({ kind: 'toggle', label: 'Keep the bar visible', value: pinned ? 'On' : 'Off', help: 'On: the bar stays over the bottom of the picture. Off: it shows when the pointer is near the bottom edge and hides a few seconds later.', act: () => { pinned = !pinned; store.set(PIN_KEY, pinned ? 'pin' : 'auto'); applyPin(); render(); } });
  d.push({ kind: 'sep' });
  d.push({ kind: 'go', label: 'How to play', help: 'How the ship is steered with the mouse and with the keyboard, what Capture mouse does, and the shortcut keys of the page.', act: () => { view = { label: 'How to play', html: $('#help-play').innerHTML }; render(true); } });
  d.push({ kind: 'go', label: 'About', help: 'What this page is.', act: () => { view = { label: 'About', html: aboutHtml() }; render(true); } });
  d.push({ kind: 'sep' });
  const pick = sel('pick-sf');
  if (pick) d.push({ kind: 'action', label: 'SoundFont…', help: pick.closest('label').title, act: () => { closePanel(false); pick.click(); } });
  const own = sel('b-own');
  if (own && shareware()) d.push({ kind: 'action', label: own.textContent.trim(), help: own.title, act: () => own.click() });
  const forget = sel('b-forget');
  if (forget) d.push({ kind: 'action', danger: true, label: forget.textContent.trim(), help: forget.title, act: () => { closePanel(false); forget.click(); } });
  return d;
}

function node(item) {
  if (item.kind === 'sep') { const s = document.createElement('div'); s.className = 'sep'; s.setAttribute('role', 'separator'); return s; }
  if (item.kind === 'grp') { const g = document.createElement('div'); g.className = 'grp'; g.setAttribute('role', 'presentation'); g.textContent = item.label; return g; }
  if (item.kind === 'note') { const n = document.createElement('div'); n.className = item.info ? 'note' : 'note warn'; n.setAttribute('role', 'note'); n.textContent = item.label; return n; }
  if (item.kind === 'text') { const t = document.createElement('div'); t.className = 'ptext'; t.innerHTML = item.html; return t; }   // (the page's own markup, from index.html)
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
  if (item.value !== undefined || item.kind === 'go') {            // (a row that opens a text has an empty value: it keeps the arrow at the right edge)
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
function showTip(row) {
  clearTimeout(tipTimer);
  if (!row || !row.dataset.help) { bubble.classList.remove('on'); return; }
  tipTimer = setTimeout(() => {
    const label = document.createElement('b'), help = document.createElement('span');
    label.className = 'tip-label'; label.textContent = row.dataset.tip;
    help.className = 'tip-help'; help.textContent = row.dataset.help;
    bubble.replaceChildren(label, help);
    const br = bar.getBoundingClientRect(), fr = frame.getBoundingClientRect(), pr = panel.getBoundingClientRect(), rr = row.getBoundingClientRect();
    const w = bubble.offsetWidth, h = bubble.offsetHeight;
    let left = pr.left - br.left - w - 10;                            // at the left of the panel, as far as there is room
    if (left + br.left < fr.left + 8) left = fr.left - br.left + 8;
    let top = rr.top - br.top + rr.height / 2 - h / 2;                // level with the row, inside the picture
    top = Math.max(fr.top - br.top + 8, Math.min(top, fr.bottom - br.top - h - 8));
    bubble.style.left = `${left}px`;
    bubble.style.top = `${top}px`;
    bubble.classList.add('on');
  }, 350);
}
panel.addEventListener('pointerover', (e) => showTip(e.target.closest('.prow')));
panel.addEventListener('pointerleave', hideTip);
panel.addEventListener('focusin', (e) => showTip(e.target.closest && e.target.closest('.prow')));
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
  const rows = [...panel.querySelectorAll('.prow')].filter((r) => r.getAttribute('aria-disabled') !== 'true');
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
