// What Raptor gives the Emupedia Shell (EmuShell, shell/, see its README): the game's own controls and wording, its rows and views of the settings panel, the keys it
// can remap, its saved data for Export and Import, and the buttons of the touch controls.  raptorShell(game) returns the options of createShell; `game` is what
// host.js knows about the running game.

import * as ini from './shell/ini.js';

const shareware = () => document.body.dataset.edition === 'shareware';
const sel = (id) => document.getElementById(id);

// the game's own controls of the settings model (host.js keeps them)
const MODEL = `<label class="pick" title="What plays the music: General MIDI with a SoundFont, or an emulation of an OPL (AdLib / Sound Blaster) chip. It can be changed while a song plays, to compare them: notes that are sounding at that moment restart from their attack, and everything else carries on.">
  <span>Music device</span>
  <select id="chip" aria-label="Music device: the chip or synthesiser that plays the music">
    <option value="4" data-help="General MIDI: a SoundFont (.sf2) played by TinySoundFont. Opens the list of SoundFonts: TimGM6mb, which comes with the page, and your own, which you load there. The default, with TimGM6mb.">General MIDI (TimGM6mb)</option>
    <option value="1" data-help="Nuked OPL3: a model of the YMF262 (Sound Blaster 16) chip in its OPL2-compatible mode; upstream's current code.">Nuked OPL3 (YMF262)</option>
    <option value="0" data-help="Nuked OPL2 Lite: a model of the Yamaha YM3812 (AdLib, Sound Blaster) chip the game's music was written for, mono, with the chip's lossy output.">Nuked OPL2 Lite (YM3812)</option>
    <option value="2" data-help="OPL2 Extra Lite: this page's own model of the Yamaha YM3812, the chip Nuked OPL2 Lite models, written from the chip's documentation in floating point. Lighter to run, less faithful; its first synthesiser, kept for comparison.">OPL2 Extra Lite (YM3812)</option>
  </select>
</label>
<input id="sfxvol" type="range" min="0" max="100" step="1" value="60" aria-label="Sound FX volume" title="How loud the sound effects are, under the master volume: the same setting as Sound FX Volume in the game's Options. Double-click the slider to go back to 60%. Kept in this browser, and in Export data.">
<input id="musicvol" type="range" min="0" max="100" step="1" value="80" aria-label="Music volume" title="How loud the music is, under the master volume: the same setting as Music Volume in the game's Options. Double-click the slider to go back to 80%. Kept in this browser, and in Export data.">
<select id="soundfont" aria-label="General MIDI">
  <option value="none" data-help="No SoundFont: the music plays through the FM chip chosen before (Nuked OPL2 Lite at first).">None</option>
  <option value="timgm6mb" data-help="TimGM6mb, by Tim Brechbill and David Bolton: a small General MIDI set (5.7 MB, GPL-2) that comes with the page. Fetched when first chosen.">TimGM6mb</option>
  <option value="own" disabled hidden data-help="The SoundFont you loaded with Load SoundFont… below. It is kept in this browser; nothing is uploaded.">Your SoundFont</option>
</select>
<button id="b-detail" class="btn" aria-pressed="true" title="On: the ships' shadows, in the air and on the ground, and the flames of the enemy ships' engines are drawn. Off: they are left out. The same setting as High / Low Detail in the game's Options. Kept in this browser, and in Export data.">High detail</button>
<button id="b-quick" class="btn" aria-pressed="true" title="The original fades the palette in up to 128 steps, one per screen refresh, so a fade can take almost 2 seconds. On: fades take about half a second at most. Off: the original timing exactly.">Quick fades</button>
<button id="b-msmooth" class="btn" aria-pressed="true" title="How the ship follows the mouse in a mission. On, as in the original: it glides after the pointer, an eighth of the way at each step. Off: it goes straight for the pointer, as fast as the ship can fly. Works at once. Kept in this browser, and in Export data.">Mouse smoothing</button>
<label class="btn" title="A General MIDI SoundFont (.sf2) for the General MIDI choice.It is kept in this browser; nothing is uploaded.">Load SoundFont…<input id="pick-sf" type="file" accept=".sf2" hidden></label>
<button id="b-own" class="btn" title="Play the full game with your own game files instead" data-only="shareware">Use my own game files</button>`;

const ABOUT = `<section class="about-block" data-about="game">
  <img class="about-logo" src="raptor-icon.png" width="88" height="88" alt="Raptor: Call of the Shadows">
  <h3>Raptor: Call of the Shadows</h3>
  <p>A vertically scrolling shoot 'em up for MS-DOS, made by Cygnus Studios and published by Apogee in 1994. You fly a mercenary pilot's fighter from mission to mission and spend what you earn on new weapons and equipment before the next one.</p>
  <p>This page runs the reconstructed DOS sources of the game (version <span data-game-version>1.2</span>), compiled to WebAssembly. Your game data and your settings stay in this browser.</p>
  <p data-only="shareware">Shareware, episode 1: Raptor: Call of the Shadows is an Apogee game. The full game has more episodes and needs your own copy.</p>
</section>`;

// the wording of the shell's own settings that speaks of the game
const TEXTS = {
    stats: {"title":"The true frame rate of this page: the frames it produces each second, up to your screen's refresh rate, fewer when the Frame rate setting limits it or the scaler or renderer is too slow for it. Not the game's own 23.3 steps a second in a mission."},
    'b-full': {"help":"Shows the game over the whole screen, with this bar. In Chromium Esc then goes to the game (it asks whether to abort a mission): hold it to leave fullscreen."},
    scan: {"title":"Scanlines over the picture. CRT scanlines: a dark gap in the lower part of every row of the game's picture, drawn into the picture at a finer grid (it stays still while the ground scrolls). Fake scanlines: every other row of your screen is made black as a mask on top of whatever is shown, at 50, 75 or 100% strength. With aperture grille: the same, plus vertical red, green and blue stripes as on a Trinitron tube, at the same strength.","optionHelp":{"crt":"CRT scanlines (soft): a dark gap in the lower part of every row of the game's picture, drawn into the picture on a finer grid. The lines move with the scrolling ground."}},
    smooth: {"title":"How often the picture is drawn during a mission. The game's logic always runs at its own 23.3 steps a second; Smooth draws the pictures in between, with every ship, shot and explosion at a place between its old and new position. It needs a little more processing and shows each step as it is presented.","optionText":{"0":"Original (23.3 fps)"},"optionHelp":{"0":"Only the pictures the game itself presents: 23.3 a second in a mission, as on the DOS machine.","60":"Pictures between the game's steps, 60 a second at most: every ship, shot and explosion at a place between its old and its new position."}},
    osk: {"title":"Which keyboard comes up on a touch screen for the pilot's name and callsign: Virtual, drawn by this page, or Native, the phone's or tablet's own. Needs the touch controls. Kept in this browser, and in Export data."},
    control: {"title":"How the ship is steered: with the mouse or the keyboard, as in the DOS game's setup program, and on a touch screen also by your finger (Touch) or the Virtual Joystick. A change is made at once, also in a mission.","optionHelp":{"0":"The keyboard steers: the arrows move the ship (or the keys set under Redefine keyboard keys).","1":"The mouse steers: the ship follows the pointer, and the mouse buttons fire, as set under Redefine mouse buttons. The movement keys steer too.","touch":"Your finger on the picture steers, the way it moves the pointer in the menus: the ship flies to it. Fire and the other buttons stay at the side. (The game steers by mouse then.)","joystick":"A joystick appears under your thumb wherever you touch the screen. The default on a touch screen."}},
    touchmode: {"title":"When the touch controls show: the joystick (or your finger on the picture, as Steer with says), Fire, Auto, Weapon, Bomb, Esc, Pause and the keyboard. Kept in this browser, and in Export data."},
    sticksens: {"title":"How little you have to drag the joystick for the ship to go fast. At 100% the ship reaches its top speed at the rim; higher, it gets there sooner; lower, it stays slower, for fine moves (at 50%, half speed at the rim). Double-click the slider to go back to 100%. Kept in this browser, and in Export data."},
    'b-subpixel': {"title":"Sub-pixel scroll: the ground moves one game pixel per step, which would show as a jerk even at 60 fps. On: the ground, and what rides on it, is also shifted by the fraction of a pixel between two steps (the picture is drawn on a finer grid); your ship, whatever else moves on its own and the information bar are left on whole pixels. Needs a Smooth frame rate. Num Lock switches it."},
    'b-forget': {"title":"Delete the game files and saves stored in this browser"},
};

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
// ---- remapping: how the game's keys are named --------------------------------------------------------------------------------------------------------------

export function raptorShell(game) {

// the Saved Data section: the games saved in this browser, and the buttons that export, import and forget them (the shell's)
function describeSaved(d, ui) {
  d.push({ kind: 'grp', label: 'Game saves' });
  const names = game.saveNames();
  if (!game.available()) d.push({ kind: 'note', info: true, label: 'The game has not started yet.' });
  else if (!names.length) d.push({ kind: 'note', info: true, label: 'No saved games yet: the game saves your pilots as you play.' });
  for (const name of names) {
    const bytes = game.saveBytes(name), pilot = parseSave(bytes);
    d.push({
      kind: 'info', label: pilot ? (pilot.callsign && pilot.callsign !== pilot.name ? `${pilot.name} (${pilot.callsign})` : pilot.name) : name,
      value: pilot ? `$${pilot.money.toLocaleString('en-US')}` : 'unreadable',
      help: `${name}, ${bytes.length} bytes: a pilot the game saved, with the money the pilot has. The game keeps up to ten.`,
    });
  }
  return ui.dataRows(d);
}

// ---- the Game section ------------------------------------------------------------------------------------------------------------------------------------------
// the Game section: High detail, Delta Sector, the fourth campaign (delta.js makes it from the game files, once, and host.js keeps it; the game reads it as it starts, so a change is used after a restart)
function describeGame(d, ui) {
  const ver = game.version();
  if (ver) {
    d.push({
      kind: 'go', label: 'Version', value: ver.version,
      help: 'Which version of the game runs: 1.0, 1.1 or 1.2, the three the Raptor sources have. The game files are the same (those of 1.2, or older ones: the page fits them); the program is what differs. Changing it restarts the game.',
      act: () => ui.open({ label: 'Version', bind: 'version' }),
    });
  }
  const detail = ui.sel('b-detail');                   // (host.js keeps it: the game's own High / Low detail)
  if (detail) d.push(ui.toggleRow(detail, 'High detail'));
  const st = game.delta();
  const usable = !!st && st.state !== 'unavailable';
  const wanted = usable && st.wanted;                    // (a game that cannot have it shows it off)
  d.push({
    kind: 'toggle', label: 'Delta Sector', value: wanted ? 'On' : 'Off', disabled: !usable,
    help: usable ? 'A fourth campaign of nine waves by the Raptor community, with new levels woven from the three sectors. Nothing is downloaded: the waves are cut from your own game files (once, kept in this browser), so it needs the registered game. Choose DELTA SECTOR in the ship computer, or press D there; it follows Outer Regions, and a pilot\'s progress in it is saved with the pilot. Turning it on or off takes a restart.'
      : (st && st.reason) || 'Delta Sector is not available here.',
    act: () => { game.setDelta(!wanted); ui.render(); },
  });
  if (st && st.state === 'unavailable') d.push({ kind: 'note', label: st.reason });
  else if (st && wanted !== (st.state === 'on')) {
    d.push({ kind: 'note', label: 'Delta Sector is read when the game starts, so restart the game to use the change.' });
    ui.restartRow(d, 'Restarts the game now. Progress in the current mission is lost.');
  }
  d.push({ kind: 'sep' });
  const sub = (label, bind, value, help) => d.push(ui.goRow(label, bind, value, help));
  const cheats = [game.god() && 'God mode', deathRayOn() && 'Death Ray'].filter(Boolean);
  sub('Cheats', 'cheats', cheats.length ? `${cheats.join(' + ')} on` : 'all off', 'God mode (a ship that takes no damage, and the shortcuts of the game for choosing a sector and a wave) and the Death Ray of the Backspace key.');
  const changed = eggsChanged(eggState());
  sub('Easter eggs', 'eggs', changed ? `${changed} changed` : 'default', 'The hidden things the game has, to turn on or off: the developers\' birthdays, the secret enemies and the Taiwan edition.');
  // Saved Data stands apart, below a separator, as it does in the Game section of every game of the shell (Half-Life's too)
  d.push({ kind: 'sep' });
  const n = game.saveNames().length;
  sub('Saved Data', 'saved', n ? `${n} saved ${n === 1 ? 'game' : 'games'}` : 'no saved games', 'The games saved in this browser (the pilots), exporting and importing them together with all your settings, and deleting everything the browser keeps: the game files, the saves and the SoundFont.');
  return d;
}
// ---- the version of the game (Game, Version): 1.0, 1.1 or 1.2 ----
// What each version has that the one before it does not, as the sources say (the places that ask `APPVER_RAPREV` in SOURCE/: RAP.C, FX.C, INPUT.C, INTRO.C, OBJECTS.C, FLAME.C, WINDOWS.C)
const VERSION_HELP = {
  '1.2': 'Over 1.1 it adds the AWE32 choice of music card, reads SETUP.INI from the folder named by APOGEECD, and has the code of the Taiwan edition (its notice in Chinese and its second logo).',
  '1.1': 'The second version. Over 1.0 it has the joystick calibrated at three points, other priorities for the sound effects, an Apogee screen that waits for its jingle, a "ship full" warning in the shop when you buy a sixth super shield, the hidden hangar code of three lights on, and Bobby P. instead of Tim N. among the developers\' birthdays.',
  '1.0': 'The first version, as it first came out: the joystick with one fixed dead zone, the first priorities of the sound effects, an Apogee screen of a fixed time, a shop that stops listing the super shield once you own five, the hidden hangar code of lights on, off, on, and Tim N. among the developers\' birthdays where the later versions have Bobby P.',
};
function describeVersion(d, ui) {
  const v = game.version();
  if (!v) { d.push({ kind: 'note', info: true, label: 'The game has not started yet.' }); return d; }
  const waiting = ui.armed();
  if (waiting.startsWith('version:')) d.push({ kind: 'note', label: `Click ${waiting.slice(8)} again to restart the game as version ${waiting.slice(8)}. Progress in the current mission is lost.` });
  for (const name of v.versions.slice().reverse()) {
    d.push({
      kind: 'opt', label: name, checked: name === v.version, help: VERSION_HELP[name] || '',
      act: () => {
        if (name === v.version) return;
        if (ui.armed() !== `version:${name}`) { ui.arm(`version:${name}`); return; }                     // (the game restarts: ask first)
        ui.disarm();
        game.setVersion(name);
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
const birthdays = () => { const v = game.version(); return v && v.version === '1.0' ? BIRTHDAYS_10 : BIRTHDAYS_12; };
const eggState = () => game.eggs() || { bday: -1, secret: false, taiwan: false, taiwanRunning: false };
// how many of the eggs are not as the game has them: a birthday other than the date's, the secret enemies or the Taiwan edition on
const eggsChanged = (e) => (e.bday !== -1 ? 1 : 0) + (e.secret ? 1 : 0) + (e.taiwan ? 1 : 0);
// the Death Ray cheat of the Backspace key: the registered game has it and it is on, as in the original, until it is turned off in Cheats
const deathRayOn = () => !shareware() && game.deathRay();
const bdayName = (e) => (e.bday === -1 ? 'By the calendar' : e.bday === -2 ? 'Never' : birthdays()[e.bday] ? birthdays()[e.bday][0] : '—');
function describeEggs(d, ui) {
  if (!game.available()) { d.push({ kind: 'note', info: true, label: 'The game has not started yet.' }); return d; }
  const e = eggState();
  d.push({
    kind: 'go', label: 'Developer birthday', value: bdayName(e),
    help: 'Which developer\'s birthday the game celebrates: by the calendar (the game reads the date of your computer), never, or one of the six whatever the date is. The Apogee screen plays a theme sample, leaving the game ends with a scream, and Scott Host\'s also opens the secret enemies. The scream and the secret enemies change at once; the theme sample plays when the game starts.',
    act: () => ui.open({ label: 'Developer birthday', bind: 'bday' }),
  });
  d.push({
    kind: 'toggle', label: 'Secret enemies', value: e.secret ? 'On' : 'Off',
    help: `Opens the secret enemies of the missions (apes that throw coconuts, dinosaurs, cows and others), the way Scott Host's birthday does. In the game you click the small switch at the bottom of the ship computer, then the three buttons under its lights until ${(game.version() || {}).version === '1.0' ? 'they read on, off, on' : 'all are lit'}; this switch does it for you, at once.`,
    act: () => { game.setEgg('secret', !e.secret); ui.render(); },
  });
  d.push({
    kind: 'toggle', label: 'Taiwan edition', value: e.taiwan ? 'On' : 'Off', disabled: !!e.taiwanWhy,
    help: e.taiwanWhy || 'The Taiwan edition of version 1.2: a legal notice in Chinese before the credits and another logo on the main menu. The game has both, but nothing turns them on. Read when the game starts: restart it to use the change.',
    act: () => { game.setEgg('taiwan', !e.taiwan); ui.render(); },
  });
  if (e.taiwanWhy) d.push({ kind: 'note', label: e.taiwanWhy });
  if (e.taiwan !== e.taiwanRunning) {
    d.push({ kind: 'note', label: 'The Taiwan edition is read when the game starts, so restart the game to use the change.' });
    ui.restartRow(d, 'Restarts the game now. Progress in the current mission is lost.');
  }
  return d;
}
function describeBday(d, ui) {
  const e = eggState();
  const pick = (value) => () => { game.setEgg('bday', value); ui.render(); };
  d.push({ kind: 'opt', label: 'By the calendar', checked: e.bday === -1, help: 'What the game does itself: it looks at the date of your computer, and celebrates a developer on his birthday (from the year the game was made).', act: pick(-1) });
  d.push({ kind: 'opt', label: 'Never', checked: e.bday === -2, help: 'No birthday, not even on the day itself: no theme sample at the Apogee screen, no scream when you leave, and no secret enemies from Scott Host\'s.', act: pick(-2) });
  d.push({ kind: 'grp', label: 'Always' });
  birthdays().forEach(([name, date, help], i) => d.push({ kind: 'opt', label: `${name} · ${date}`, checked: e.bday === i, help, act: pick(i) }));
  return d;
}
// the Cheats section: God mode, the game's own (it turns it on from the environment of the DOS program; here the page sets it, at once), and the Death Ray of the Backspace key
function describeCheats(d, ui) {
  const on = game.god();
  d.push({
    kind: 'toggle', label: 'God mode', value: on ? 'On' : 'Off',
    help: 'The game\'s own god mode, set by an environment variable in DOS. Works at once, in a mission too. The ship takes no damage and the low shield warning stays silent. In the ship computer Z, X and C choose Bravo Sector, Tango Sector or Outer Regions and Q W E R T Y U I O choose wave 1 to 9; in a mission Esc wins the wave when "Abort Mission ?" is answered No; F8 shows a debug display. A new pilot starts with extra credits and every weapon, and the credits screens are skipped.',
    act: () => { game.setGod(!on); ui.render(); },
  });
  const ray = deathRayOn();
  d.push({
    kind: 'toggle', label: 'Death Ray', value: ray ? 'On' : 'Off', disabled: shareware(),
    help: shareware() ? 'The shareware game does not have this cheat: it is in the registered game.'
      : 'A cheat the registered game has built in: hold Backspace in a mission and the ship gets a Death Ray and three shield energies at every frame, and the score (your money) goes back to zero. On, as in the original; turn it off so that a stray Backspace does not set it off. Works at once.',
    act: () => { game.setDeathRay(!ray); ui.render(); },
  });
  return d;
}

// ---- Export data and Import data: the saved pilots, SETUP.INI and the SoundFont ----------------------------------------------------------------------------------
const data = {
  accept: '.zip,.fil,.ini,.json,.sf2',
  edition: () => (shareware() ? 'shareware' : 'registered'),
  available: () => game.available(),
  // the game's own files, so unpacked into the folder of a DOS or Steam copy of Raptor they are used there; and the SoundFont, under its own name, so that
  // an import gets the name back
  files() {
    if (!game.available()) return [];
    const files = [{ name: 'SETUP.INI', bytes: new TextEncoder().encode(game.setupText()) }, ...game.saveNames().map((name) => ({ name, bytes: new Uint8Array(game.saveBytes(name)) }))];
    const sf = game.soundfont(), sfName = game.soundfontName();
    if (sf) files.push({ name: /\.sf2$/i.test(sfName) ? sfName : 'SoundFont.sf2', bytes: sf });
    return files;
  },
  importable: (name) => /^(SETUP\.INI|CHAR\d{4}\.FIL)$/i.test(name) || /\.sf2$/i.test(name),
  read(entries) {
    const got = { ini: null, saves: [], soundfont: null, unusable: [] };
    for (const { name, bytes } of entries) {
      if (/^SETUP\.INI$/i.test(name)) {
        if (bytes.length <= 65536 && /^\s*\[/m.test(new TextDecoder().decode(bytes))) got.ini = { name: 'SETUP.INI', bytes }; else got.unusable.push(name);
      } else if (/^CHAR\d{4}\.FIL$/i.test(name)) {
        const pilot = bytes.length <= 65536 ? parseSave(bytes) : null;
        if (pilot) got.saves.push({ name: name.toUpperCase(), bytes, pilot }); else got.unusable.push(name);
      } else if (/\.sf2$/i.test(name)) {
        const riff = new TextDecoder('latin1').decode(bytes.subarray(0, 12));
        if (riff.startsWith('RIFF') && riff.endsWith('sfbk')) got.soundfont = { name, bytes }; else got.unusable.push(name);
      }
    }
    const lines = [];
    if (got.saves.length) {
      const names = got.saves.map((s) => (s.pilot.callsign && s.pilot.callsign !== s.pilot.name ? `${s.pilot.name} (${s.pilot.callsign})` : s.pilot.name));
      lines.push(`• ${got.saves.length} saved ${got.saves.length === 1 ? 'game' : 'games'}: ${names.join(', ')} (a saved game with the same number is replaced)`);
    }
    const later = [];                        // (after the line about the settings of the page)
    if (got.ini) later.push('• SETUP.INI: the keys, the mouse buttons and the game\'s own choices');
    if (got.soundfont) later.push(`• a SoundFont: ${got.soundfont.name} (${(got.soundfont.bytes.length / 1048576).toFixed(1)} MB)`);
    return { lines, later, unusable: got.unusable, parts: { ini: got.ini && got.ini.bytes, saves: got.saves.map(({ name, bytes }) => ({ name, bytes })), soundfont: got.soundfont } };
  },
  apply: (parts) => game.importFiles(parts),
};

// ---- the menu ----------------------------------------------------------------------------------------------------------------------------------------------------
const menu = {
  icons: {
    'Use my own game files': 'folder', 'Quick fades': 'ffwd', 'Sound FX': 'sparkles', 'Music': 'note', 'Music device': 'note', 'General MIDI': 'note', 'Load SoundFont…': 'upload',
    'Move up': 'up', 'Move down': 'down', 'Move left': 'left', 'Move right': 'right', 'Fire guns': 'target', 'Fire special weapon': 'rocket', 'Change special weapon': 'repeat', 'Mega bomb': 'bomb',
    'Version': 'tag', 'High detail': 'layers', 'Delta Sector': 'delta', 'Cheats': 'sparkles', 'God mode': 'shield', 'Death Ray': 'bolt', 'Easter eggs': 'egg', 'Developer birthday': 'cake',
    'Secret enemies': 'ghost', 'Taiwan edition': 'globe', 'About Raptor: Call of the Shadows': 'jet', 'Mouse smoothing': 'gauge',
  },
  // Controls, Gamepad controls (gamepad.js)
  gamepad: {
    help: 'How a gamepad plays the game: how the stick flies the ship, and which buttons fire, change the special weapon, drop a mega bomb and pause.',
    rows: (d, ui) => game.gamepadRows(d, ui),
  },
  // Controls, Mouse controls: what the game itself does with the mouse
  mouse: {
    rows(d, ui) {
      const smooth = ui.sel('b-msmooth');
      if (smooth) d.push(ui.toggleRow(smooth, 'Mouse smoothing'));
    },
  },
  game: {
    value() {
      const st = game.delta();
      return st && st.state === 'unavailable' ? '—' : st && st.wanted ? 'Delta Sector on' : 'Delta Sector off';
    },
    help: 'Delta Sector, a fourth campaign of nine waves that is made from your own game files.',
    rows: describeGame,
  },
  views: { saved: describeSaved, version: describeVersion, cheats: describeCheats, eggs: describeEggs, bday: describeBday },
  video(d, ui) {
    const quick = ui.sel('b-quick');
    if (quick) d.push(ui.toggleRow(quick, 'Quick fades'));
  },
  master: { help: 'How loud everything is, effects and music together, from 0 to 100% (double-click the slider to go back to 80%). At 0 the speaker is crossed out, and a click on the speaker switches the sound off and on (the sound button of the bar does the same). Kept in this browser, and in Export data.' },
  // under the master volume: the music and the effects (the game's own two volumes), and which chip or synthesiser plays the music
  sound(d, ui) {
    for (const [id, label, dflt] of [['musicvol', 'Music', 80], ['sfxvol', 'Sound FX', 60]]) {
      const part = ui.sel(id);
      if (part) d.push(ui.sliderRow(part, label, dflt, { cls: 'mix', aria: `${label} volume` }));
    }
    d.push({ kind: 'sep' });
    const chip = ui.sel('chip');
    if (chip) d.push(ui.selectRow(chip));
  },
  soundValue: (ui) => (ui.sel('chip') ? ui.chosen(ui.sel('chip')) : ''),
  // General MIDI is a list of its own: which SoundFont
  option(select, opt, ui) {
    const fonts = sel('soundfont');
    if (select.id !== 'chip' || opt.value !== '4' || !fonts) return null;
    return {
      kind: 'opt', sub: true, label: 'General MIDI', value: ui.chosen(fonts), checked: fonts.value !== 'none', disabled: opt.disabled, help: opt.dataset.help || '',
      act: () => { ui.disarm(); ui.open({ label: 'General MIDI', select: fonts }); },
    };
  },
  after(select, d, ui) {
    const pick = sel('pick-sf');
    if (select !== sel('soundfont') || !pick) return;      // under the SoundFonts: one of your own
    d.push({ kind: 'sep' });
    d.push({ kind: 'action', label: 'Load SoundFont…', help: pick.closest('label').title, act: () => { ui.closePanel(false); pick.click(); } });
  },
  top(d) {
    const own = sel('b-own');
    if (own && shareware()) { d.push({ kind: 'sep' }); d.push({ kind: 'action', label: own.textContent.trim(), help: own.title, act: () => own.click() }); }
  },
  howTo: {
    keyboard(kit) {
      const [up, dn, lf, rt] = [['MoveUp', 72], ['MoveDn', 80], ['MoveLeft', 75], ['MoveRight', 77]].map(([k, def]) => kit.key(k, def));
      return kit.row(`<span class="caps arrows"><span></span>${kit.cap(up)}<span></span>${kit.cap(lf)}${kit.cap(dn)}${kit.cap(rt)}</span>`, 'Move the ship')
        + `${kit.row(kit.cap(kit.key('Fire', 29)), 'Fire guns', 0)}${kit.row(kit.cap(kit.key('FireSp', 56)), 'Fire special weapon', 1)}`
        + `${kit.row(kit.cap(kit.key('ChangeSp', 57)), 'Change special weapon', 2)}${kit.row(kit.cap(kit.key('MegaFire', 54)), 'Mega bomb', 3)}`;
    },
    middle({ capCode, row: keyRow }) {
      const specials = [['Digit1', '1'], ['Digit2', '2'], ['Digit3', '3'], ['Digit4', '4'], ['Digit5', '5'], ['Digit6', '6'], ['Digit7', '7'], ['Digit8', '8'], ['Digit9', '9'], ['Digit0', '0'], ['Minus', '-']];
      const weaponSec = '<section class="how-sec"><h3>Special weapons</h3>'
        + `<div class="caps six">${specials.map(([c, n]) => capCode(c, n)).join('')}</div>`
        + '<p class="how-note">Press the number of a special weapon you have to select it, instead of stepping through them.</p></section>';
      const playSec = '<section class="how-sec"><h3>While you play</h3><ul class="how-keys">'
        + keyRow(capCode('KeyP', 'P'), 'Pause') + keyRow(capCode('F1', 'F1'), 'The game\'s help') + keyRow(capCode('Escape', 'Esc'), 'Abort the mission (it asks first)')
        + (deathRayOn() ? keyRow(capCode('Backspace', 'Backspace'), 'Death Ray, a cheat: a Death Ray and three shield energies, and the money back to zero (switch it off in Settings, Game, Cheats)') : '')
        + '</ul></section>';
    return weaponSec + playSec;
    },
    more({ capCode, row: keyRow }) {
      const deltaSt = game.delta();
      const shipSec = deltaSt && deltaSt.state === 'on'
        ? '<section class="how-sec"><h3>Ship computer</h3><ul class="how-keys">' + keyRow(capCode('KeyD', 'D'), 'Choose Delta Sector, the fourth campaign') + '</ul>'
          + '<p class="how-note">The ship computer is the screen before each mission: click a sector, or press D for Delta Sector.</p></section>' : '';
      const padSec = '<section class="how-sec"><h3>Gamepad</h3><p class="how-note">Press a button on it once for the browser to show it to the page. In a mission the left stick or the D-pad flies the ship, '
        + 'A (or the right trigger) fires, X (or the right bumper) selects the next special weapon, B (or the left trigger) drops a mega bomb, Start is Esc and Back pauses. '
        + 'In the menus the stick and the D-pad move, A chooses and B goes back. Controls, Gamepad controls changes it.</p></section>';
      return padSec + shipSec;
    },
  },
};

return {
  id: 'raptor',
  stage: {
    label: 'Raptor game screen',
    model: MODEL,
    about: ABOUT,
    storageHint: 'This browser would not keep the game\'s files or saved games, so pilots and settings are lost when the tab closes.',
    texts: TEXTS,
  },
  picture: { field: [16, 288] },                 // the playfield's columns (RAP.H, TILE.H): what the sub-pixel scroll moves
  bar: {
    menu,
    about: {
      label: 'About Raptor: Call of the Shadows',
      help: 'The game: what it is, who made it, and what this page runs.',
      prepare(block) {
        if (!shareware()) block.querySelectorAll('[data-only="shareware"]').forEach((n) => n.remove());
        const running = game.version();
        if (running) block.querySelectorAll('[data-game-version]').forEach((n) => { n.textContent = running.version; });       // (the version that runs, which Game, Version chooses)
      },
    },
    remap: {
      keys: KEY_ACTIONS,
      mouse: { buttons: MOUSE_BUTTONS, actions: MOUSE_ACTIONS },
      keysHelp: 'Choose the key of each action: move, fire, special weapon, change weapon, mega bomb. Written to SETUP.INI, which the game reads when it starts.',
      mouseHelp: 'Choose what the left, right and middle button of the mouse do. Written to SETUP.INI, which the game reads when it starts.',
    },
    ini: { available: () => game.available(), text: () => game.setupText(), write: (text) => game.writeSetup(text) },
    data,
    texts: {
      video: 'How the picture is made and shown: the scaler and its scale, the renderer, scanlines, the frame rate, quick fades and the sub-pixel scroll.',
      sound: 'The volumes (master, music, Sound FX) and what plays the music.',
      controls: 'How the ship is steered, and which keys and mouse buttons do what.',
      howto: 'The keys and the mouse buttons as they are set now, the special weapons, what P, F1 and Esc do, and the shortcut keys of the page.',
      restartArmed: 'Click again to restart: the mission is lost',
      restartNote: 'Saved in SETUP.INI. The game reads it when it starts, so restart it to use the change.',
      restartKeys: 'Restarts the game now, which reads the new keys and buttons. Progress in the current mission is lost.',
      steerArmed: (name) => `Click ${name} again to restart the game and steer that way. Progress in the current mission is lost.`,
      resetKeys: 'Gives every action the key the game has by default: arrows, Ctrl, Alt, Space and Right Shift.',
      resetMouse: 'Left fires the guns, right fires the special weapon, middle changes it: what the game has by default.',
      exportData: 'Downloads a ZIP file with everything this browser keeps for the game: the saved games (CHAR0000.FIL and so on), SETUP.INI (the keys, the mouse buttons and the game\'s own choices), '
        + 'the settings of this page (scaler, scale, renderer, scanlines, frame rate, sound, the bar and the rest) and the SoundFont, if you loaded one. Import data puts it all back, here or in another browser. '
        + 'The saved games and SETUP.INI are the game\'s own files: unpacked into the folder of the DOS or Steam game they are used there.',
      importData: 'Brings back what Export data made: pick its ZIP file (loose CHAR0000.FIL, SETUP.INI, raptor-web-settings.json and .sf2 files work too). Saved games with the same number are replaced, '
        + 'the settings and SETUP.INI become the ones in the file, and the game restarts to use them.',
      nothingToImport: 'There is nothing in the chosen file that this game can use.\n\nChoose a ZIP file made by Export data, or its files: CHAR0000.FIL (and so on), SETUP.INI, raptor-web-settings.json or a .sf2 SoundFont.',
      importConfirm: 'The game restarts to use it: progress in the current mission is lost.',
      mouseSteers: 'The ship follows the pointer, and the movement keys steer it too. The keys for the guns, the special weapon and the mega bomb work with the mouse as well.',
      mouseUnused: 'Used when Steer with is Mouse: the ship then follows the pointer.',
      howtoTouch: '<section class="how-sec"><h3>Touch screen</h3>'
        + '<p class="how-note">Steer with, in Controls, chooses how to fly. Virtual Joystick: drag anywhere on the screen (Joystick sensitivity, in Touch controls, sets how far for full speed). Touch: the ship follows your finger on the picture. At the right, hold Fire (or switch Auto on); Weapon selects the next special weapon and Bomb drops a mega bomb. Esc and Pause are beside them. '
        + 'In the menus a tap is a click. The keyboard opens by itself for the pilot\'s name and callsign; if it does not, tap the picture or Keyboard. '
        + 'On-screen keyboard, in Touch controls, chooses Virtual (the page\'s own) or Native (the device\'s).</p></section>',
    },
  },
  touch: {
    // the keys SETUP.INI gives the actions, so a remapped game still answers.  FireSp is the key that selects the next special weapon, and ChangeSp the one
    // that drops the mega bomb, whatever their names say (SOURCE/RAP.C, BUT_2 and BUT_3).
    fire: () => key('Fire', 29),
    label: 'Weapons',
    buttons: [
      { name: 'bomb', label: 'Bomb', aria: 'Mega bomb', key: () => key('ChangeSp', 57) },
      { name: 'weapon', label: 'Weapon', aria: 'Next special weapon', key: () => key('FireSp', 56) },
    ],
    top: [10, 8],                // the ship's top speed in pixels a frame (what the keys reach)
  },
};

function key(name, def) { return game.available() ? ini.readNumber(game.setupText(), 'Keyboard', name, def) : def; }
}
