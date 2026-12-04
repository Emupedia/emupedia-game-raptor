// The page's access to the game's SETUP.INI (the file the game reads its choices from when it starts: IPT_LoadPrefs in SOURCE/INPUT.C reads the
// keys [Keyboard] MoveUp, MoveDn, MoveLeft, MoveRight, Fire, FireSp, ChangeSp, MegaFire (set 1 scancodes, decimal) and [Mouse] Fire, FireSp, ChangeSp
// (which game button the left, right and middle button of the mouse press: 0 fire, 1 special weapon, 2 change special weapon, 3 mega bomb)).
//
// host.js attaches the file (it lives in the module's file system, and is kept in the browser's storage) when the game has been loaded; bar.js, which
// has the menus that change the keys and the buttons, reads and writes it here.  The game reads the file only when it starts, so a change is used after
// a restart (restart()).  The game's own reader splits a line at "=" and compares the key as it is, so every line is written as Key=value.

let io = null;

/** host.js: `impl` has text() (the file as a string), write(text) (a promise: the file is changed and kept), reload() (restarts the game),
 * saveNames() (the names of the saved pilots in the game's folder, CHAR0000.FIL ...), saveBytes(name) (one of them), soundfont() (the SoundFont file the
 * browser keeps, or null), soundfontName() (its file's name, '' when not known) and importFiles({ini, saves, soundfont}) (a promise: keeps what an import
 * brought, to be read when the game starts again). */
export function attach(impl) { io = impl; }
export const available = () => !!io;

const sectionOf = (line) => {
  const h = /^\s*\[(.+?)\]/.exec(line);
  return h ? h[1].toLowerCase() : null;
};

/** The value of `key` in `section` as a string, or `dflt`. */
export function read(section, key, dflt = '') {
  if (!io) return dflt;
  let sec = '';
  for (const line of io.text().split(/\r?\n/)) {
    const s = sectionOf(line);
    if (s !== null) { sec = s; continue; }
    const m = /^\s*([^=;\s][^=]*?)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && sec === section.toLowerCase() && m[1].toLowerCase() === key.toLowerCase()) return m[2];
  }
  return dflt;
}

/** The same as a whole number (what the game's atol makes of it), or `dflt`. */
export function readNumber(section, key, dflt) {
  const v = Number.parseInt(read(section, key, ''), 10);
  return Number.isFinite(v) ? v : dflt;
}

function withValue(text, section, key, value) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  let sec = '', start = -1, done = false;
  for (let i = 0; i < lines.length && !done; i++) {
    const s = sectionOf(lines[i]);
    if (s !== null) { sec = s; if (s === section.toLowerCase() && start < 0) start = i; continue; }
    const m = /^\s*([^=;\s][^=]*?)\s*=/.exec(lines[i]);
    if (sec === section.toLowerCase() && m && m[1].toLowerCase() === key.toLowerCase()) { lines[i] = `${key}=${value}`; done = true; }
  }
  if (!done) {
    if (start >= 0) lines.splice(start + 1, 0, `${key}=${value}`);           // the section has no such key: first in it
    else {                                                                   // no such section: a new one at the end
      while (lines.length && lines[lines.length - 1] === '') lines.pop();
      lines.push('', `[${section}]`, `${key}=${value}`, '');
    }
  }
  return lines.join(eol);
}

/** Sets `entries` ([[section, key, value], ...]) in the file and keeps it. */
export async function write(entries) {
  if (!io) throw new Error('the game has not started');
  let text = io.text();
  for (const [section, key, value] of entries) text = withValue(text, section, key, value);
  await io.write(text);
}

/** Restarts the game (it reads SETUP.INI again). */
export function restart() { if (io) io.reload(); }

/** Delta Sector, the fourth campaign made from the game files when the game starts (delta.js): { state: 'on' | 'off' | 'unavailable', reason, wanted } where
 * `state` is what this run of the game has, `reason` says why it cannot, and `wanted` is the choice of the settings (used from the next start); or null. */
export const delta = () => (io && io.delta ? io.delta() : null);
/** Turns Delta Sector on or off for the next start of the game. */
export function setDelta(on) { if (io && io.setDelta) io.setDelta(on); }

/** God mode of the game (the Cheats section): is it on? It is kept in this browser and used as the game starts. */
export const god = () => !!(io && io.god && io.god());
/** Turns God mode on or off; the game changes at once (it is the game's own flag, which the page sets). */
export function setGod(on) { if (io && io.setGod) io.setGod(on); }

/** The game version that runs: { version: '1.0' | '1.1' | '1.2', versions: [...all], data: 'full' | 'older' | 'unknown', forced }, where `data` says whether the game files are those of
 * 1.2 or older ones (glb.js, adaptLayout) and `forced` that the page address chose the version (?version=); or null before the game has started. */
export const version = () => (io && io.version ? io.version() : null);
/** Chooses the version for the next start of the game: kept in this browser, and the page reloads at once (every version is a module of its own). */
export function setVersion(v) { if (io && io.setVersion) io.setVersion(v); }

/** The Easter eggs of the game (the Easter eggs section) as chosen: { bday, secret, taiwan, taiwanRunning, taiwanWhy }.  bday is -1 for the birthday of the date (the
 * game's own), -2 for none, 0 to 5 for a developer; taiwanRunning is what this run of the game started with (the Taiwan edition is read as the game starts); taiwanWhy is
 * empty, or says why this game cannot have the Taiwan edition; or null. */
export const eggs = () => (io && io.eggs ? io.eggs() : null);
/** Changes one of them ('bday', 'secret' or 'taiwan'): kept in this browser, and given to the game at once (the Taiwan edition when it starts). */
export function setEgg(key, value) { if (io && io.setEgg) io.setEgg(key, value); }
/** The Death Ray cheat of the Backspace key (the Cheats section): is it on?  The registered game has it, and it is on until turned off here. */
export const deathRay = () => !(io && io.deathRay) || io.deathRay();
/** Turns it on or off; the game changes at once. */
export function setDeathRay(on) { if (io && io.setDeathRay) io.setDeathRay(on); }

/** The names of the saved pilots the game has (CHAR0000.FIL to CHAR0009.FIL), in order; none before the game has started. */
export const saveNames = () => (io ? io.saveNames() : []);
/** The bytes of one of them. */
export const saveBytes = (name) => io.saveBytes(name);

/** The SoundFont file (.sf2) the browser keeps for the General MIDI music choice, as bytes, or null when there is none. */
export const soundfont = () => (io ? io.soundfont() : null);
/** The name of that file, or '' when it is not known. */
export const soundfontName = () => (io ? io.soundfontName() : '');

/** Keeps what an import brought, for the game that starts next: `ini` the bytes of SETUP.INI, `saves` the saved pilots as {name, bytes} (CHAR0000.FIL ...:
 * the ones with the same name are replaced, the others stay) and `soundfont` a .sf2 file as {name, bytes}.  Rejects when the browser would not keep them. */
export async function importFiles(parts) {
  if (!io) throw new Error('the game has not started');
  await io.importFiles(parts);
}

/** What the Saved Data section exports: SETUP.INI (the keys, the buttons and the other choices of the game) and every saved pilot, as {name, bytes}.  They are
 * the game's own files, so unpacked into the folder of a DOS or Steam copy of Raptor they are used there. */
export function exportFiles() {
  if (!io) return [];
  return [{ name: 'SETUP.INI', bytes: new TextEncoder().encode(io.text()) }, ...saveNames().map((name) => ({ name, bytes: new Uint8Array(io.saveBytes(name)) }))];
}
