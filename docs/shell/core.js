// What the parts of the shell share: the elements of the stage, the choices kept in the browser, the console log, the toast and the state of the game
// (its module, and whether it is running).

import { createPrefs } from './prefs.js';

export function createCore({ id }) {
  const $ = (sel) => document.querySelector(sel);
  const el = {
    stage: $('#stage'), frame: $('#frame'), canvas: $('#screen'), backdrop: $('#backdrop'), scanmask: $('#scanmask'),
    toast: $('#toast'), stats: $('#stats'), fps: $('#fps'),
    overlay: $('#overlay'), overlayTitle: $('#overlay-title'), overlayText: $('#overlay-text'), restart: $('#restart'),
    barPanel: $('#bar-panel'), full: $('#b-full'), capture: $('#b-capture'), aspect: $('#b-aspect'), wide: $('#b-wide'), sound: $('#b-sound'), volume: $('#volume'),
    shape: $('#shape'), scaling: $('#scaling'), scale: $('#scale'), smooth: $('#smooth'), scan: $('#scan'), renderer: $('#renderer'), fpsShow: $('#fpsshow'),
    brightness: $('#brightness'), subpixel: $('#b-subpixel'), autocapture: $('#b-autocapture'), forget: $('#b-forget'),
    control: $('#control'), touchMode: $('#touchmode'), osk: $('#osk'), stickSens: $('#sticksens'),
  };

  // Everything the page and the game say (the game's own output too) goes to the browser's console, with [<id>] in front.
  function log(text, isErr = false) {
    (isErr ? console.warn : console.log)(`[${id}]`, text);
  }

  // A line over the picture for a moment (what the shortcut keys just did)
  let toastTimer = 0;
  function toast(text, ms = 1600) {
    el.toast.textContent = text;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('show'), ms);
  }

  const toggle = (btn, on) => { btn.setAttribute('aria-pressed', String(on)); return on; };
  // The name of a button of the bar: what its bubble says and what a screen reader reads.
  function setLabel(btn, text) {
    btn.setAttribute('aria-label', text);
    const dyn = btn.querySelector('.tip-dyn');
    if (dyn) dyn.textContent = text;
  }

  return {
    id, el, prefs: createPrefs(id), log, toast, toggle, setLabel,
    module: null,                  // the game's wasm module, once it is loaded (shell.attach)
    running: false,                // whether the game runs: the picture is drawn and the input goes to it
  };
}
