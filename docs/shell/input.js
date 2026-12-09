// Keyboard, mouse and touch, handed to the game's module the way a DOS PC would give them: wasm_key_event(scancode, down) with set 1 scancodes and
// wasm_pointer_event(relative, x, y, buttons) with a pointer of 640x200, as the DOS mouse driver has it in mode 13h.  With it the pointer lock (Capture
// mouse), the Steer with choice and the touch controls (touch.js), whose module exports are optional: wasm_touch_stick(x, y, on), wasm_touch_playing(),
// wasm_touch_text().

import { SCANCODES, browserKeepsKey, browserOnlyKey } from './keymap.js';
import { requestRawPointerLock } from './pointer.js';
import { createTouch } from './touch.js';

/**
 * game.steering (optional): { current(): the game's own choice, '0' keyboard or '1' mouse (anything else is shown as neither); set(value): a promise of
 *   whether the running game changed at once (false: the page reloads to use it) }.
 * game.touch (optional): the buttons of the touch controls, see touch.js.
 */
export function createInput(core, video, game, onGesture) {
  const { el, prefs, log, toggle } = core;
  let M = null;

  // The joystick and the buttons of a touch screen (touch.js); Touch controls in the Controls section: automatic, on or off.
  let touch = null;
  let touchMode = ['auto', 'on', 'off'].includes(prefs.get('touch', 'auto')) ? prefs.get('touch', 'auto') : 'auto';
  el.touchMode.value = touchMode;
  el.touchMode.addEventListener('change', () => {
    touchMode = el.touchMode.value;
    prefs.set('touch', touchMode);
  });
  // Joystick sensitivity (Controls), in percent: 100 is the top speed with the stick at its rim.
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
      ...game.touch,
      prefs,
      frame: el.frame,
      canvas: el.canvas,
      scancodes: SCANCODES,
      key: (sc, down) => { if (M && core.running) M._wasm_key_event(sc, down ? 1 : 0); },
      stick: (x, y, on) => { if (M && core.running) M._wasm_touch_stick?.(x, y, on ? 1 : 0); },
      running: () => core.running && el.overlay.hidden,
      playing: () => M?._wasm_touch_playing?.() === 1,
      text: () => M?._wasm_touch_text?.() === 1,
      mode: () => touchMode,
      board: () => oskKind,
      sensitivity: () => stickSens / 100,
      steer: () => touchSteering(),
      changed: () => updateControlUi(),
      relayout: () => video.relayout(),
    });
  }

  // Steer with: the game's own choice is keyboard ('0') or mouse ('1').  On a touch screen it has two more, Touch (the finger on the picture) and Virtual
  // Joystick (the default there).  They are the page's own (<id>.steer: 'joystick', 'touch', or 'device' once Keyboard or Mouse was picked there); the
  // game's choice stays Keyboard or Mouse.
  let shownControl = '0';
  const steerPick = () => { const kept = prefs.get('steer', 'joystick'); return ['joystick', 'touch', 'device'].includes(kept) ? kept : 'joystick'; };
  // how touch flies: 'joystick', 'touch' (which needs the game steering by mouse) or 'none'
  function touchSteering() {
    const pick = steerPick();
    return pick === 'touch' ? (shownControl === '1' ? 'touch' : 'none') : pick === 'joystick' ? 'joystick' : 'none';
  }
  function updateControlUi() {
    if (!M || !game.steering) return;
    shownControl = game.steering.current();
    const onTouch = !!touch?.shown;
    for (const o of el.control.options) if (o.value === 'touch' || o.value === 'joystick') o.hidden = !onTouch;
    el.control.dataset.game = shownControl;                                       // (bar.js asks before a choice that restarts the game)
    const how = onTouch ? touchSteering() : 'none';
    el.control.value = how !== 'none' ? how : ['0', '1'].includes(shownControl) ? shownControl : '';     // (a game's other choice, such as a DOS joystick, is not offered)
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
    if (!(await game.steering.set(control))) { core.reload(); return; }          // (not at once, also in a mission: the game reads it when it starts)
    updateControlUi();
    el.canvas.focus();
  });

  let inputAttached = false;
  const keysDown = new Set();
  let captureWanted = false, locked = false;
  // A click on the game with the mouse captures it (Controls, Capture mouse on click, <id>.autocapture: on unless turned off), as the Capture mouse button does.
  let autoCapture = prefs.get('autocapture', '1') === '1';
  // Controls, Mouse controls, Raw input (<id>.rawinput: on unless turned off): the lock asks for the mouse's own movement (pointer.js) or, off, for what the system makes of it; the bar lists it (core.rawInput)
  let rawInput = prefs.get('rawinput', '1') === '1';
  core.rawInput = { get: () => rawInput, set(on) { rawInput = !!on; prefs.set('rawinput', rawInput ? '1' : '0'); } };
  let remX = 0, remY = 0;
  let buttons = 0;

  function attachInput() {
    if (inputAttached) return;
    inputAttached = true;

    // Browsers only start audio after a click or key press.
    addEventListener('keydown', onGesture, true);
    addEventListener('pointerdown', onGesture, true);

    // the bar and its panel have the keyboard for themselves (Enter, Space and the arrows work them; they must not reach the game)
    const inBar = (e) => e.target instanceof Element && !!e.target.closest('#bar, #b-mini');                        // (the bar and the minimal icon: their keys are not the game's)
    const gameHasKeyboard = (e) => core.running && el.overlay.hidden && !(e.target instanceof HTMLInputElement) && !inBar(e);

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
      if (!sc || !core.running || browserOnlyKey(e) || inBar(e)) return;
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
    // (not the touch controls' own fingers, nor, while the game is flown with them, a finger on the picture: that would be the mouse steering and firing.
    // With Steer with: Touch, that finger does steer, as it moves the pointer in the menus, but presses no button: Fire is its own.  The first finger steers.)
    const flyingFinger = (e) => !!touch && touch.flying && e.pointerType !== 'mouse';
    const forTouch = (e) => !!touch && (touch.owns(e) || (flyingFinger(e) && touchSteering() !== 'touch'));
    let steerer = null;                                   // the pointer of the finger that flies
    const otherFinger = (e) => flyingFinger(e) && e.pointerId !== steerer;
    addEventListener('pointermove', (e) => {
      if (!core.running || forTouch(e) || otherFinger(e)) return;
      if (flyingFinger(e)) buttons = 0;
      (locked ? sendRel : sendAbs)(e);
    });
    el.canvas.addEventListener('pointerdown', (e) => {
      if (!core.running) return;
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
      if (!core.running || forTouch(e) || (flyingFinger(e) && !flew)) return;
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
      await requestRawPointerLock(el.canvas, undefined, rawInput);    // the raw mouse where the browser has it and Raw input is on (pointer.js); older browsers return nothing and report via pointerlockerror
    } catch (e) {
      captureFailed(e?.message ?? String(e));
    }
  }
  function captureFailed(why) {
    captureWanted = false;
    el.capture.setAttribute('aria-pressed', 'false');
    log(`mouse capture unavailable: ${why}`, true);
  }

  function releaseAll() {
    if (!M || !core.running) return;
    for (const code of keysDown) M._wasm_key_event(SCANCODES[code], 0);
    keysDown.clear();
    if (buttons) { buttons = 0; M._wasm_pointer_event(1, 0, 0, 0); }
  }

  el.autocapture.setAttribute('aria-pressed', String(autoCapture));
  el.autocapture.addEventListener('click', () => {
    autoCapture = toggle(el.autocapture, !autoCapture);
    prefs.set('autocapture', autoCapture ? '1' : '0');
    el.canvas.focus();
  });
  el.capture.addEventListener('click', () => {
    captureWanted = !captureWanted;
    toggle(el.capture, captureWanted);
    if (captureWanted) capturePointer(); else if (document.pointerLockElement) document.exitPointerLock();
    el.canvas.focus();
  });

  return {
    /** The game's module, once loaded. */
    attach(module) { M = module; updateControlUi(); },
    /** Sends the keyboard, the mouse and the touch controls to the game from now on. */
    start() { attachInput(); attachTouch(); },
    /** Steer with was changed outside the bar: show the game's choice again. */
    updateControls: () => updateControlUi(),
  };
}
