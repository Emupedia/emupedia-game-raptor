// Emupedia Shell (EmuShell): the page around a recompiled game.  A game's page calls createShell once, before it loads its module:
//
//   const shell = createShell({ id: 'mygame', stage: {...}, bar: {...}, steering: {...}, touch: {...}, forget: {...} });
//   ...load the module, put the game's files into it...
//   shell.attach(module);                       // the picture and the input are the module's from now on
//   shell.sound.attach(audioOutput);            // optional: { setVolume(0..1), setMuted(bool), unlock(), ctx }
//   shell.start();                              // draws on every animation frame, sends the keys, mouse and touch
//
// README.md describes the options and what the module exports.

import { createBar } from './bar.js';
import { createCore } from './core.js';
import { buildStage } from './dom.js';
import { createInput } from './input.js';
import { createPage } from './page.js';
import { createStore } from './store.js';
import { createVideo } from './video.js';

/**
 * options.id        the prefix of everything kept in the browser: localStorage <id>.name, IndexedDB <id>-wasm (or options.database)
 * options.mount     where the stage is appended (default: <main>)
 * options.stage     see buildStage (dom.js): label, model, about, soundHint, storageHint, texts
 * options.picture   see createVideo (video.js): field
 * options.bar       see createBar (bar.js): menu, remap, ini, restart, data, about, texts
 * options.steering  see createInput (input.js)
 * options.touch     see createTouch (touch.js): fire, buttons, top
 * options.forget    see createPage (page.js): confirm, clear
 * options.fullscreenKeys  see createPage (page.js): the keys Keyboard Lock is asked for in fullscreen (default: Escape)
 */
export function createShell(options) {
  const { id } = options;
  const store = createStore(options.database || `${id}-wasm`);
  buildStage(options.mount || document.querySelector('main'), options.stage);
  const core = createCore({ id });
  const bar = createBar(core, options.bar);                     // first: the key it waits for in Redefine keyboard keys comes to it before anything else
  const video = createVideo(core, options.picture);
  const page = createPage(core, video, { forget: options.forget, fullscreenKeys: options.fullscreenKeys });
  const input = createInput(core, video, { steering: options.steering, touch: options.touch }, () => page.sound.unlock());

  return {
    core, store, bar, video, input,
    el: core.el,
    prefs: core.prefs,
    log: core.log,
    toast: core.toast,
    sound: page.sound,
    showEnd: page.showEnd,
    storageProblem: page.storageProblem,
    get running() { return core.running; },
    /** Shows the stage (the game's loader is the game's to hide). */
    show() { core.el.stage.hidden = false; },
    /** The game's module, once it is loaded and has its files. */
    attach(module) {
      core.module = module;
      video.attach(module);
      input.attach(module);
    },
    /** The game runs from now on. */
    start() {
      input.start();
      core.running = true;
      video.start();
      core.el.canvas.focus();
    },
    /** The game does not run any more (it exited or failed): the picture stays, the input stops, and no frame rate is left standing over it. */
    stop() {
      core.running = false;
      core.el.stats.textContent = core.el.fps.textContent = '';
    },
  };
}
