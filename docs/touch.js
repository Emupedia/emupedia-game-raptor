// Touch controls for phones and tablets.  In a mission: a joystick that appears under the left thumb (nipplejs, vendor/) moves the ship, and buttons at the
// right fire, switch the special weapon and drop the mega bomb; Esc and Pause beside them.  Outside a mission a tap on the picture is a mouse click (host.js),
// and there are only Esc and Keyboard (the device's own keyboard, for the pilot's name and callsign).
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

/**
 * @param {{frame: Element, canvas: Element, key: (scancode: number, down: boolean) => void, scancodes: Object<string, number>,
 *          stick: (x: number, y: number, on: boolean) => void, running: () => boolean, playing: () => boolean, mode: () => string}} io
 *   `mode` is the Touch controls setting: 'auto' (shown on a touch screen), 'on' or 'off'.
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
    + '<input class="tc-type" type="text" aria-label="Type into the game" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" tabindex="-1">';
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
    const k = Math.min(1, (far - DEAD) / (1 - DEAD)) / far;
    io.stick(Math.round(x * k * MAX_X), Math.round(-y * k * MAX_Y), true);
  });
  joystick.on('end', () => io.stick(0, 0, false));

  // ---- the device's keyboard ------------------------------------------------------------------------
  const box = part('type');
  let typed = PAD;
  part('keyboard').addEventListener('click', () => {
    if (document.activeElement === box) { box.blur(); return; }
    box.value = typed = PAD;
    box.focus({ preventScroll: true });
    box.setSelectionRange(PAD.length, PAD.length);
  });
  box.addEventListener('input', () => {                                   // what changed in the box is typed into the game
    const now = box.value;
    let same = 0;
    while (same < now.length && same < typed.length && now[same] === typed[same]) same++;
    for (let i = typed.length; i > same; i--) tap(BACKSPACE);
    for (const ch of now.slice(same)) {
      const k = keyFor(ch);
      if (!k || !io.scancodes[k[0]]) continue;
      if (k[1]) io.key(SHIFT, true);
      tap(io.scancodes[k[0]]);
      if (k[1]) io.key(SHIFT, false);
    }
    typed = now;
  });
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    tap(ENTER);
    box.blur();
  });

  // a touch on the controls stays theirs: no focus is taken from the text box, and a long press opens no menu
  layer.addEventListener('pointerdown', (e) => e.preventDefault());
  layer.addEventListener('contextmenu', (e) => e.preventDefault());

  // ---- when they show -------------------------------------------------------------------------------
  const coarse = matchMedia('(pointer: coarse)');
  let lastPointer = '';                                                   // the kind of pointer that last pressed
  addEventListener('pointerdown', (e) => { lastPointer = e.pointerType; }, true);
  const wanted = () => {
    const mode = io.mode();
    return mode === 'on' || (mode !== 'off' && (lastPointer ? lastPointer !== 'mouse' : coarse.matches));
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
  function update() {
    const show = io.running() && wanted();
    const fly = show && io.playing();
    if (show !== shown) {
      shown = show;
      layer.hidden = !show;
      if (show) place(); else box.blur();
    }
    if (fly !== mission) {
      mission = fly;
      layer.classList.toggle('playing', fly);
      if (fly) { box.blur(); place(); guns(); } else letGo();
    }
  }
  (function watch() {
    update();
    requestAnimationFrame(watch);
  }());
  addEventListener('blur', letGo);
  document.addEventListener('visibilitychange', () => { if (document.hidden) letGo(); });

  return {
    /** A mission is being flown with the touch controls: a finger on the picture is not the mouse then. */
    get flying() { return mission; },
    /** Whether the event is on the touch controls. */
    owns: (e) => e.target instanceof Node && layer.contains(e.target),
  };
}
