// Touch controls for phones and tablets.  In a mission: a joystick that appears under a thumb anywhere on the screen (nipplejs, vendor/) moves the ship, and buttons at the
// right fire, switch the special weapon and drop the mega bomb; Esc and Pause beside them.  Outside a mission a tap on the picture is a mouse click (host.js),
// and there are only Esc and Keyboard, for the pilot's name and callsign: the device's own keyboard, or the small one drawn here (On-screen keyboard).
//
// The buttons press the keys SETUP.INI gives the game's actions, so a remapped game still answers.  The joystick is not keys: the game takes its direction and
// strength as the ship's movement (wasm/platform/platform.c, wasm_touch_stick).  The module also says when a mission is being flown (wasm_touch_playing).

import nipplejs from './vendor/nipplejs.js';
import * as setup from './setup-ini.js';

// the game's actions: the key of SETUP.INI, [Keyboard], and the game's default (a set 1 scancode).  FireSp is the key that selects the next special weapon,
// and ChangeSp the one that drops the mega bomb, whatever their names say (SOURCE/RAP.C, BUT_2 and BUT_3).
const ACTIONS = { fire: ['Fire', 29], weapon: ['FireSp', 56], bomb: ['ChangeSp', 57] };
const ESC = 0x01, P = 0x19, BACKSPACE = 0x0e, ENTER = 0x1c, SHIFT = 0x2a;
const DEAD = 0.12, MAX_X = 10, MAX_Y = 8;         // the stick's dead middle, and the ship's top speed in pixels a frame (what the keys reach)

// a character typed on the device's keyboard: [the key, with Shift]
const PLAIN = { ' ': 'Space', '-': 'Minus', '=': 'Equal', ',': 'Comma', '.': 'Period', '/': 'Slash', ';': 'Semicolon', "'": 'Quote', '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash', '`': 'Backquote' };
const SHIFTED = { '!': 'Digit1', '@': 'Digit2', '#': 'Digit3', $: 'Digit4', '%': 'Digit5', '^': 'Digit6', '&': 'Digit7', '*': 'Digit8', '(': 'Digit9', ')': 'Digit0', _: 'Minus', '+': 'Equal', ':': 'Semicolon', '"': 'Quote', '<': 'Comma', '>': 'Period', '?': 'Slash' };
function keyFor(ch) {
  if (/^[a-z]$/i.test(ch)) return [`Key${ch.toUpperCase()}`, ch !== ch.toLowerCase()];
  if (/^[0-9]$/.test(ch)) return [`Digit${ch}`, false];
  if (PLAIN[ch]) return [PLAIN[ch], false];
  return SHIFTED[ch] ? [SHIFTED[ch], true] : null;
}
const PAD = '        ';           // what the hidden text box starts with, so that a delete is seen even before anything is typed

// the page's own keyboard, row by row: a character is its own key; the others are [what it shows, what it does, its name]
const BOARD = [
  [...'1234567890', ['\u232b', 'back', 'Delete']],
  [...'qwertyuiop', '-'],
  [...'asdfghjkl', "'", ['\u23ce', 'enter', 'Enter']],
  [['\u25bc', 'hide', 'Put the keyboard away'], ...'zxcvbnm.', ['Space', 'space', 'Space']],
];
function boardHtml() {
  const attr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const button = (k) => (typeof k === 'string'
    ? `<button type="button" class="tc-key" data-char="${attr(k)}">${k.toUpperCase()}</button>`
    : `<button type="button" class="tc-key" data-do="${k[1]}" aria-label="${k[2]}">${k[0]}</button>`);
  return `<div class="tc-osk" role="group" aria-label="Keyboard" hidden>${BOARD.map((row) => `<div class="tc-row">${row.map(button).join('')}</div>`).join('')}</div>`;
}

/**
 * @param {{frame: HTMLElement, canvas: Element, key: (scancode: number, down: boolean) => void, scancodes: Object<string, number>,
 *          stick: (x: number, y: number, on: boolean) => void, running: () => boolean, playing: () => boolean, text: () => boolean,
 *          mode: () => string, board: () => string, sensitivity: () => number, steer: () => string, changed: () => void, relayout: () => void}} io
 *   `mode` is the Touch controls setting: 'auto' (shown on a touch screen), 'on' or 'off'; `board` the On-screen keyboard setting: 'device' or 'page';
 *   `sensitivity` the Joystick sensitivity, 1 for 100%; `steer` how a mission is flown by touch ('joystick', 'touch': the finger on the picture, or
 *   'none': Steer with is Keyboard or Mouse); `changed` is told when the controls come or go;
 *   `relayout` puts the picture's other layers back over it.
 */
export function createTouch(io) {
  const layer = document.createElement('div');
  layer.id = 'touch';
  layer.className = 'touch';
  layer.hidden = true;
  layer.innerHTML = '<div class="tc-zone"></div>'
    + '<div class="tc-keys" role="group" aria-label="Weapons">'
    + '<button type="button" class="tc-b tc-auto" aria-pressed="false" aria-label="Auto fire">Auto</button>'
    + '<button type="button" class="tc-b tc-bomb" aria-label="Mega bomb">Bomb</button>'
    + '<button type="button" class="tc-b tc-weapon" aria-label="Next special weapon">Weapon</button>'
    + '<button type="button" class="tc-b tc-fire">Fire</button></div>'
    + '<div class="tc-util" role="group" aria-label="Game keys">'
    + '<button type="button" class="tc-b tc-esc">Esc</button>'
    + '<button type="button" class="tc-b tc-pause">Pause</button>'
    + '<button type="button" class="tc-b tc-keyboard">Keyboard</button></div>'
    + '<input class="tc-type" type="text" aria-label="Type into the game" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="enter" virtualkeyboardpolicy="manual" tabindex="-1">'
    + boardHtml();
  io.frame.appendChild(layer);                                  // inside the frame, so that it comes along into fullscreen
  const part = (name) => layer.querySelector(`.tc-${name}`);

  const scancode = (action) => setup.readNumber('Keyboard', ACTIONS[action][0], ACTIONS[action][1]);
  const tap = (sc) => { io.key(sc, true); io.key(sc, false); };           // (the module holds a key long enough to be seen)

  let shown = false, mission = false;

  // ---- the guns: held by a finger on Fire, or all the time with Auto --------------------------------
  let fingers = 0, auto = false, firing = 0;                              // firing: the scancode that is down, 0 = none
  try { auto = localStorage.getItem('raptor.autofire') === '1'; } catch { /* private mode etc. */ }
  function guns() {
    const want = mission && (auto || fingers > 0) ? scancode('fire') : 0;
    if (want === firing) return;
    if (firing) io.key(firing, false);
    if (want) io.key(want, true);
    firing = want;
    part('fire').classList.toggle('down', !!want);
  }
  part('auto').setAttribute('aria-pressed', String(auto));
  part('auto').addEventListener('click', () => {
    auto = !auto;
    part('auto').setAttribute('aria-pressed', String(auto));
    try { localStorage.setItem('raptor.autofire', auto ? '1' : '0'); } catch { /* private mode etc. */ }
    guns();
  });

  // ---- buttons held while a finger is on them -------------------------------------------------------
  const releases = new Set();                                             // what to let go of when the controls go away
  function hold(button, down, up) {
    let pointer = null;
    const end = () => {
      if (pointer === null) return;
      pointer = null;
      button.classList.remove('down');
      releases.delete(end);
      up();
    };
    button.addEventListener('pointerdown', (e) => {
      if (pointer !== null) return;
      pointer = e.pointerId;
      try { button.setPointerCapture(e.pointerId); } catch { /* released already */ }
      button.classList.add('down');
      releases.add(end);
      down();
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, (e) => { if (e.pointerId === pointer) end(); });
  }
  const holdKey = (button, code) => {
    let sc = 0;
    hold(button, () => { sc = code(); io.key(sc, true); }, () => io.key(sc, false));
  };
  hold(part('fire'), () => { fingers++; guns(); }, () => { fingers = Math.max(0, fingers - 1); guns(); });
  holdKey(part('weapon'), () => scancode('weapon'));
  holdKey(part('bomb'), () => scancode('bomb'));
  holdKey(part('esc'), () => ESC);
  holdKey(part('pause'), () => P);

  // ---- the joystick ---------------------------------------------------------------------------------
  const joystick = nipplejs.create({ zone: part('zone'), mode: 'dynamic', size: 120, color: { back: 'rgba(255, 255, 255, .22)', front: 'rgba(255, 255, 255, .8)' }, fadeTime: 100 });
  joystick.on('start', () => io.stick(0, 0, true));
  joystick.on('move', ({ data }) => {
    const { x, y } = data.vector, far = Math.hypot(x, y);                 // x to the right, y up; 0 to 1 from the middle to the rim
    if (far <= DEAD) { io.stick(0, 0, true); return; }                    // held in the middle: the ship stays where it is
    const k = Math.min(1, ((far - DEAD) / (1 - DEAD)) * io.sensitivity()) / far;      // (Joystick sensitivity: how soon the top speed comes)
    io.stick(Math.round(x * k * MAX_X), Math.round(-y * k * MAX_Y), true);
  });
  joystick.on('end', () => io.stick(0, 0, false));

  // ---- the keyboard: the device's, or the page's own -----------------------------------------------
  const box = part('type'), board = part('osk');
  let typed = PAD;
  let tall = innerHeight;                                                 // the window's height with no keyboard over it
  const keyboardUp = () => !board.hidden || io.frame.classList.contains('typing');
  const type = (ch) => {
    const k = keyFor(ch);
    if (!k || !io.scancodes[k[0]]) return;
    if (k[1]) io.key(SHIFT, true);
    tap(io.scancodes[k[0]]);
    if (k[1]) io.key(SHIFT, false);
  };
  // Opens the keyboard chosen.  The page's own is only shown.  Chromium opens the device's by being asked, once the page has been touched (the box is
  // virtualkeyboardpolicy="manual"); other browsers open it for a focus() that a tap made, and a box focused before that has to be left first.
  function openKeyboard() {
    if (keyboardUp()) return;
    if (io.board() === 'page') { board.hidden = false; fit(); return; }
    if (document.activeElement === box) box.blur();
    tall = innerHeight;
    if (navigator.virtualKeyboard) navigator.virtualKeyboard.overlaysContent = true;      // (Chromium: it then says how tall the keyboard is, in fullscreen too)
    box.value = typed = PAD;
    box.focus({ preventScroll: true });
    box.setSelectionRange(PAD.length, PAD.length);
    navigator.virtualKeyboard?.show();
  }
  function closeKeyboard() {
    if (!board.hidden) { board.hidden = true; fit(); }
    if (document.activeElement !== box) return;
    navigator.virtualKeyboard?.hide();
    box.blur();
  }
  // a key of the page's keyboard types as it is pressed; the one that puts it away waits for the whole click, which would otherwise land on what is under it
  board.addEventListener('pointerdown', (e) => {
    const key = e.target.closest('.tc-key');
    if (!key) return;
    if (key.dataset.char) type(key.dataset.char);
    else if (key.dataset.do === 'space') type(' ');
    else if (key.dataset.do === 'back') tap(BACKSPACE);
    else if (key.dataset.do === 'enter') tap(ENTER);        // (after the name the game moves on to the callsign; update() closes it when no field takes text)
  });
  board.addEventListener('click', (e) => { if (e.target.closest('[data-do="hide"]')) closeKeyboard(); });
  part('keyboard').addEventListener('click', () => { if (keyboardUp()) closeKeyboard(); else openKeyboard(); });
  // The game's active field takes text (the pilot's name, the callsign): the keyboard comes by itself, and leaves with the field.  Where the browser wants a
  // tap for it, a tap on the picture is that tap.
  let text = false;                                                       // the field takes text, and the controls are used with a finger
  io.canvas.addEventListener('click', () => { if (text) openKeyboard(); });
  // A keyboard lies over the page: while one is up, the picture is made to fit above it (--room in style.css), and goes back when it leaves.  The device's
  // is as high as Chromium reports, or as much as the visible part of the window has lost (Safari, and browsers without the former).
  function fit() {
    let height = 0, from = tall;
    if (!board.hidden) {
      height = board.offsetHeight;
      from = innerHeight;
    } else if (document.activeElement === box) {
      const seen = Math.min(innerHeight, window.visualViewport?.height ?? innerHeight);
      height = Math.max(navigator.virtualKeyboard?.boundingRect.height || 0, tall - seen);
    }
    const room = height > 80 ? `${Math.round(from - height)}px` : '';     // (less is a browser's own toolbar coming or going)
    if (room === io.frame.style.getPropertyValue('--room')) return;
    if (room) io.frame.style.setProperty('--room', room); else io.frame.style.removeProperty('--room');
    io.frame.classList.toggle('typing', !!room);
    requestAnimationFrame(() => { io.relayout(); place(); });
  }
  window.visualViewport?.addEventListener('resize', fit);
  navigator.virtualKeyboard?.addEventListener('geometrychange', fit);
  addEventListener('resize', fit);
  addEventListener('orientationchange', () => box.blur());                // (the keyboard and the window both change: start again)
  box.addEventListener('focus', fit);
  box.addEventListener('blur', () => {
    if (navigator.virtualKeyboard) navigator.virtualKeyboard.overlaysContent = false;
    fit();
  });
  box.addEventListener('input', () => {                                   // what changed in the box is typed into the game
    const now = box.value;
    let same = 0;
    while (same < now.length && same < typed.length && now[same] === typed[same]) same++;
    for (let i = typed.length; i > same; i--) tap(BACKSPACE);
    for (const ch of now.slice(same)) type(ch);
    typed = now;
  });
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    tap(e.key === 'Enter' ? ENTER : ESC);
    // after the name the game moves on to the callsign: the keyboard stays while a field takes text; otherwise the key ends the typing
    if (e.key === 'Enter' && text) navigator.virtualKeyboard?.show(); else closeKeyboard();
  });

  // a touch on the controls stays theirs: no focus is taken from the text box, and a long press opens no menu
  layer.addEventListener('pointerdown', (e) => e.preventDefault());
  layer.addEventListener('contextmenu', (e) => e.preventDefault());

  // ---- when they show -------------------------------------------------------------------------------
  const coarse = matchMedia('(pointer: coarse)');
  let lastPointer = '';                                                   // the kind of pointer that last pressed
  addEventListener('pointerdown', (e) => { lastPointer = e.pointerType; }, true);
  const finger = () => (lastPointer ? lastPointer !== 'mouse' : coarse.matches);
  const wanted = () => {
    const mode = io.mode();
    return mode === 'on' || (mode !== 'off' && finger());
  };

  // where the picture ends, for the keys under it on a tall screen
  const place = () => layer.style.setProperty('--picture-end', `${Math.round(io.canvas.getBoundingClientRect().bottom)}px`);
  addEventListener('resize', place);
  new ResizeObserver(place).observe(io.canvas);
  document.addEventListener('fullscreenchange', () => requestAnimationFrame(() => { place(); joystick.reposition?.(); }));

  function letGo() {
    for (const end of [...releases]) end();
    fingers = 0;
    io.stick(0, 0, false);
    guns();
  }
  let kind = io.board();
  function update() {
    io.frame.classList.toggle('by-finger', finger());                 // (style.css: no Capture mouse button then)
    const show = io.running() && wanted();
    const fly = show && io.playing();
    if (show !== shown) {
      shown = show;
      layer.hidden = !show;
      if (show) place(); else closeKeyboard();
      io.changed();
    }
    const stick = io.steer() === 'joystick';
    if (stick !== layer.classList.contains('stick')) {
      layer.classList.toggle('stick', stick);
      if (!stick) io.stick(0, 0, false);
    }
    if (fly !== mission) {
      mission = fly;
      layer.classList.toggle('playing', fly);
      if (fly) { closeKeyboard(); place(); guns(); } else letGo();
    }
    // (not with a mouse and a real keyboard, where the hidden box would only take the keys away from the game)
    const asks = show && finger() && io.text();
    if (asks !== text || io.board() !== kind) {
      if (io.board() !== kind) closeKeyboard();                           // (the other keyboard was chosen)
      kind = io.board();
      text = asks;
      if (asks) openKeyboard(); else closeKeyboard();
    }
  }
  (function watch() {
    update();
    requestAnimationFrame(watch);
  }());
  addEventListener('blur', letGo);
  document.addEventListener('visibilitychange', () => { if (document.hidden) letGo(); });

  return {
    /** The controls are showing. */
    get shown() { return shown; },
    /** A mission is being flown with the touch controls: a finger on the picture is not the mouse's button then. */
    get flying() { return mission; },
    /** The game's field takes text, from a finger: a tap on the picture must not take the focus from the hidden box (it would close the keyboard). */
    get typing() { return text; },
    /** Whether the event is on the touch controls. */
    owns: (e) => e.target instanceof Node && layer.contains(e.target),
  };
}
