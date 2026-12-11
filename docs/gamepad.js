// A gamepad for Raptor, which knew only the joystick of the DOS game port: the page reads the browser's gamepads and plays the game with them.  In a mission the
// left stick and the D-pad move the ship the way the touch joystick does (wasm_touch_stick), and the buttons press the keys SETUP.INI gives the actions; elsewhere
// the stick and the D-pad are the arrow keys, A is Enter and B is Esc.  Controls, Gamepad controls in the game bar sets it up; the settings are kept in this
// browser (raptor.gamepad) and go into Export data with the others.

const ENTER = 28, ESC = 1, KEY_P = 25;
const ARROWS = [['up', 72, 'a1-', 'b12'], ['down', 80, 'a1+', 'b13'], ['left', 75, 'a0-', 'b14'], ['right', 77, 'a0+', 'b15']];
const TOP = [10, 8];                        // the ship's top speed in pixels a frame, across and down (what the keys reach)

// [what it is kept as, its row, the icon, what it does, the key: of SETUP.INI [name, default] or a scancode, the buttons it starts with].  In RAP.C the second
// key (FireSp) selects the next special weapon and the third (ChangeSp) drops the mega bomb, whatever SETUP.INI calls them.
export const ACTIONS = [
  ['fire', 'Fire guns', 'target', 'Fires the guns and the selected special weapon: hold it. In the menus A chooses.', ['Fire', 29], ['b0', 'b7']],
  ['weapon', 'Next special weapon', 'repeat', 'Selects the next special weapon you have.', ['FireSp', 56], ['b2', 'b5']],
  ['bomb', 'Mega bomb', 'bomb', 'Drops the mega bomb, when you have one.', ['ChangeSp', 57], ['b1', 'b6']],
  ['menu', 'Esc', 'list', 'In a mission it asks whether to abort; in the menus it goes back.', ESC, ['b9']],
  ['pause', 'Pause', 'stopwatch', 'Pauses a mission, and goes on again.', KEY_P, ['b8']],
];

// the names of a gamepad whose layout the browser knows (the "standard" one)
const BUTTONS = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'L-stick press', 'R-stick press', 'D-pad ↑', 'D-pad ↓', 'D-pad ←', 'D-pad →', 'Home'];
const AXES = [['Stick ←', 'Stick →'], ['Stick ↑', 'Stick ↓'], ['R-stick ←', 'R-stick →'], ['R-stick ↑', 'R-stick ↓']];
const CODE = /^(?:b\d{1,2}|a\d[+-])$/;       // a button, or an axis pushed one way

export function describeButtons(codes, standard) {
  return codes.map((code) => {
    const n = parseInt(code.slice(1), 10);
    if (code[0] === 'b') return (standard && BUTTONS[n]) || `Button ${n + 1}`;
    return (standard && AXES[n]?.[code.endsWith('+') ? 1 : 0]) || `Axis ${n + 1}${code.slice(-1)}`;
  }).join(', ');
}

const defaults = () => ({ sensitivity: 100, deadzone: 20, buttons: Object.fromEntries(ACTIONS.map(([id, , , , , start]) => [id, [...start]])) });
function readSettings(text) {
  const out = defaults();
  try {
    const kept = JSON.parse(text);
    if (Number.isFinite(kept.sensitivity)) out.sensitivity = Math.min(200, Math.max(50, kept.sensitivity));
    if (Number.isFinite(kept.deadzone)) out.deadzone = Math.min(50, Math.max(0, kept.deadzone));
    for (const [id] of ACTIONS) if (Array.isArray(kept.buttons?.[id])) out.buttons[id] = kept.buttons[id].filter((c) => CODE.test(c)).slice(0, 2);
  } catch { /* nothing kept, or not ours: the defaults */ }
  return out;
}

const connected = () => [...(navigator.getGamepads?.() ?? [])].filter(Boolean);
const active = (pad) => {
  const down = new Set();
  pad.buttons.forEach((b, i) => { if (b.pressed) down.add(`b${i}`); });
  pad.axes.forEach((v, i) => { if (Math.abs(v) > 0.5) down.add(`a${i}${v > 0 ? '+' : '-'}`); });
  return down;
};

/** game: { running(), flying(): a mission is being flown, press(scancode, down), stick(x, y, on), key(name, default) of SETUP.INI }; prefs: the shell's. */
export function createGamepad(game, prefs) {
  const settings = () => readSettings(prefs.get('gamepad', ''));
  const keep = (change) => { const s = settings(); change(s); prefs.set('gamepad', JSON.stringify(s)); };
  const held = new Set();                   // the keys the gamepad holds down in the game
  let stale = new Set(), wasFlying = false, moving = false, waiting = null, shown = null;
  const repeat = new Map();

  const hold = (want) => {
    for (const sc of held) if (!want.has(sc)) { game.press(sc, false); held.delete(sc); }
    for (const sc of want) if (!held.has(sc)) { game.press(sc, true); held.add(sc); }
  };
  const rest = () => { if (moving) { game.stick(0, 0, false); moving = false; } };
  const letGo = () => { if (!game.running()) return; hold(new Set()); rest(); repeat.clear(); };

  function play() {
    const pads = game.running() ? connected() : [];
    if (waiting) return;                    // a row of Gamepad controls waits for a button: the pad plays nothing meanwhile
    if (!pads.length) { if (held.size || moving) letGo(); return; }
    const flying = game.flying();
    const down = new Set(pads.flatMap((p) => [...active(p)]));
    // what is held as a mission starts or stops being flown does nothing until let go: a held Fire must not answer "Abort Mission ?"
    if (flying !== wasFlying) { stale = new Set(down); wasFlying = flying; repeat.clear(); }
    for (const code of stale) if (!down.has(code)) stale.delete(code);
    const on = (code) => down.has(code) && !stale.has(code);
    const s = settings(), want = new Set();

    if (flying) {
      // the ship: the left stick, beyond the dead zone, as far as it is pushed; the D-pad at full speed
      const dead = s.deadzone / 100, push = (v = 0) => (Math.abs(v) <= dead ? 0 : Math.sign(v) * ((Math.abs(v) - dead) / (1 - dead)) * (s.sensitivity / 100));
      let x = 0, y = 0;
      for (const p of pads) {
        x += push(p.axes[0]) + (p.buttons[15]?.pressed ? 1 : 0) - (p.buttons[14]?.pressed ? 1 : 0);
        y += push(p.axes[1]) + (p.buttons[13]?.pressed ? 1 : 0) - (p.buttons[12]?.pressed ? 1 : 0);
      }
      const px = Math.round(Math.max(-1, Math.min(1, x)) * TOP[0]), py = Math.round(Math.max(-1, Math.min(1, y)) * TOP[1]);
      if (px || py) { game.stick(px, py, true); moving = true; } else rest();
      for (const [id, , , , key] of ACTIONS) if (s.buttons[id].some(on)) want.add(Array.isArray(key) ? game.key(...key) : key);
    } else {
      rest();
      if (on('b0')) want.add(ENTER);
      if (on('b1') || s.buttons.menu.some(on)) want.add(ESC);
      if (s.buttons.pause.some(on)) want.add(KEY_P);
      const now = performance.now();        // the arrows, again and again while held
      for (const [name, sc, ...codes] of ARROWS) {
        if (!codes.some(on)) { repeat.delete(name); continue; }
        const next = repeat.get(name);
        if (next && now < next) continue;
        game.press(sc, true);
        setTimeout(() => game.press(sc, false), 60);
        repeat.set(name, now + (next ? 130 : 400));
      }
    }
    hold(want);
  }
  const frame = () => { play(); requestAnimationFrame(frame); };
  requestAnimationFrame(frame);
  addEventListener('blur', letGo);
  document.addEventListener('visibilitychange', () => { if (document.hidden) letGo(); });

  // ---- Gamepad controls ------------------------------------------------------------------------------------------------------------------------------------
  const stop = () => {
    if (!waiting) return;
    clearInterval(waiting.timer);
    removeEventListener('keydown', waiting.onKey, true);
    waiting = null;
    shown?.render();
  };

  // waits for a button, or a stick pushed most of the way, then for it to be let go
  function listen(id) {
    const again = waiting?.id === id;
    stop();
    if (again) return;
    letGo();
    const before = new Map(connected().map((p) => [p.index, active(p)]));
    const started = performance.now();
    let given = null;
    const look = () => {
      const pads = connected();
      if (given) { const p = pads.find((x) => x.index === given.index); if (!p || !active(p).has(given.code)) stop(); return; }
      if (performance.now() - started > 8000) { stop(); return; }
      for (const p of pads) {
        const was = before.get(p.index) ?? new Set(), now = active(p);
        for (const code of was) if (!now.has(code)) was.delete(code);
        const code = [...now].find((c) => !was.has(c) && CODE.test(c));
        if (!code) continue;
        given = { index: p.index, code };
        // the same one again takes it away; else it is added, and of more than two the older goes
        keep((s) => { const list = s.buttons[id]; s.buttons[id] = list.includes(code) ? list.filter((c) => c !== code) : [...list, code].slice(-2); });
        shown?.render();
        return;
      }
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stop(); } };
    addEventListener('keydown', onKey, true);
    waiting = { id, onKey, timer: setInterval(look, 30) };
    shown?.render();
  }

  for (const event of ['gamepadconnected', 'gamepaddisconnected']) addEventListener(event, () => setTimeout(() => shown?.render(), 200));

  return {
    rows(d, ui) {
      shown = ui;
      const pads = connected();
      if (!pads.length) { d.push({ kind: 'note', info: true, label: 'No gamepad yet: connect one and press a button on it.' }); return d; }
      const s = settings(), standard = pads[0].mapping === 'standard';
      d.push({ kind: 'grp', label: pads[0].id.replace(/\s*\((?:STANDARD GAMEPAD )?[^()]*Vendor:[^()]*\)\s*$/i, '') || pads[0].id });
      const range = (label, icon, name, min, max, step, dflt, help) => d.push({
        kind: 'range', label, icon, min, max, step, dflt, live: true, help, fmt: (v) => `${v}%`, get: () => settings()[name], set: (v) => keep((x) => { x[name] = v; }),
      });
      range('Sensitivity', 'gauge', 'sensitivity', 50, 200, 10, 100, 'How fast the ship goes for a push of the stick. At 100% it reaches top speed at the rim; higher, it gets there sooner.');
      range('Dead zone', 'contrast', 'deadzone', 0, 50, 5, 20, 'How far the stick has to be pushed before the ship moves: a worn stick that drifts wants more.');
      d.push({ kind: 'grp', label: 'Buttons' });
      for (const [id, label, icon, help] of ACTIONS) {
        const listening = waiting?.id === id;
        d.push({
          kind: 'action', label, icon, listening, value: listening ? 'Press…' : describeButtons(s.buttons[id], standard) || 'none',
          help: `${help} Click, then press a button or push a stick: a new one is added (two at most), one that is there already is taken away. Esc cancels.`,
          act: () => listen(id),
        });
      }
      d.push({ kind: 'note', info: true, label: 'The left stick and the D-pad fly the ship and move through the menus.' });
      d.push({ kind: 'sep' });
      d.push({ kind: 'action', label: 'Reset the gamepad', icon: 'reset', help: 'Gives these settings back as they were at first.', act: () => { stop(); prefs.set('gamepad', JSON.stringify(defaults())); ui.render(); } });
      return d;
    },
  };
}
