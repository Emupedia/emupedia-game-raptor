// The page around the picture: fullscreen, the master volume and mute of the bar, the end-of-game message with Restart, Forget data, and what the page
// says when the browser keeps nothing.

/** forget: { confirm: the question, clear(): deletes everything the browser keeps for the game }. */
export function createPage(core, video, { forget } = {}) {
  const { el, prefs, log, toast, setLabel } = core;

  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) navigator.keyboard?.unlock?.(); });
  el.full.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (el.frame.classList.contains('browser-full')) toast('The browser is fullscreen: press F11 to leave it', 3000);      // (a page cannot end the browser's fullscreen)
    else el.frame.requestFullscreen?.()
      .then(() => navigator.keyboard?.lock?.(['Escape']))     // Chromium: Esc reaches the game instead of leaving fullscreen; hold it to leave
      .catch((e) => log(`fullscreen: ${e.message}`, true));
    el.canvas.focus();
  });

  // Sound: mute switch and volume, remembered per browser.  The game's audio output is attached once it exists: { setVolume(0..1), setMuted(bool),
  // unlock(), ctx: its AudioContext }.
  let sound = null;
  let volume = Math.min(1, Math.max(0, Number(prefs.get('volume', '80')) / 100));
  let muted = prefs.get('muted', '0') === '1';
  el.volume.value = String(Math.round(volume * 100));
  let soundHinted = false;
  function updateSoundUi() {
    el.sound.setAttribute('aria-pressed', String(!muted));
    setLabel(el.sound, muted ? 'Sound: off' : 'Sound: on');
    // Browsers only start audio after a click or key press: say so (once, in a toast) instead of leaving silence unexplained.
    if (!soundHinted && core.running && !muted && sound && sound.ctx && sound.ctx.state !== 'running') {
      soundHinted = true;
      toast(document.getElementById('help-sound').textContent, 4000);
    }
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

  el.forget.addEventListener('click', async () => {
    if (!forget || !confirm(forget.confirm)) return;
    await forget.clear();
    location.reload();
  });
  el.restart.addEventListener('click', () => location.reload());

  return {
    sound: {
      get volume() { return volume; },
      get muted() { return muted; },
      /** The game's audio output, once it exists. */
      attach(out) { sound = out; updateSoundUi(); },
      unlock: () => sound && sound.unlock(),
    },
    /** The message over the picture when the game has ended or stopped, with Restart. */
    showEnd(title, text) {
      el.overlayTitle.textContent = title;
      el.overlayText.textContent = text;
      el.overlayText.hidden = !String(text).trim();
      el.overlay.hidden = false;
    },
    /** The browser would not keep something (private window, no quota): say so in a toast and, in the settings panel, while body.dataset.storage is 'problem'. */
    storageProblem(e) {
      log(`could not keep data in this browser: ${(e && e.message) || e}`, true);
      if (document.body.dataset.storage !== 'problem') {
        document.body.dataset.storage = 'problem';
        toast(document.getElementById('help-storage').textContent, 8000);
      }
    },
  };
}
