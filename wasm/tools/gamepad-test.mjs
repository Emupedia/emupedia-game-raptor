// A gamepad in Raptor (web/gamepad.js): its menus, a mission of the shareware game, Controls, Gamepad controls, and quitting, which shows no text.  On the packed
// site (docs/) in a visible, muted Chromium (run on a desktop of its own, as the pointer must stay free).  The gamepad is a made-up one that the browser's own
// events and navigator.getGamepads give.  Pictures go to wasm/build/gamepad-test/ for a look.
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../docs');
const shots = path.resolve(here, '../build/gamepad-test');
fs.mkdirSync(shots, { recursive: true });
const npx = path.join(process.env.LOCALAPPDATA, 'npm-cache', '_npx');
const have = path.join(process.env.LOCALAPPDATA, 'ms-playwright');
const home = fs.readdirSync(npx).map((d) => path.join(npx, d, 'node_modules')).find((d) => {
  const list = path.join(d, 'playwright-core', 'browsers.json');
  if (!fs.existsSync(path.join(d, 'playwright')) || !fs.existsSync(list)) return false;
  const c = JSON.parse(fs.readFileSync(list, 'utf8')).browsers.find((b) => b.name === 'chromium');
  return !!c && fs.existsSync(path.join(have, `chromium-${c.revision}`));
});
const { chromium } = createRequire(path.join(home, 'x.js'))('playwright');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.join(root, rel);
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const browser = await chromium.launch({ headless: false, args: ['--mute-audio', '--raptor-other-desktop', '--window-size=1000,800', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion'] });
let bad = 0;
const say = (ok, text) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`); if (!ok) bad++; };
try {
  const context = await browser.newContext({ viewport: { width: 960, height: 720 } });
  await context.addInitScript(() => {
    try { localStorage.setItem('raptor.muted', '1'); } catch {}
    Element.prototype.requestPointerLock = function () { return Promise.resolve(); };
    const pad = { id: 'Test Pad (STANDARD GAMEPAD Vendor: 045e Product: 028e)', index: 0, mapping: 'standard', connected: true, timestamp: 1, axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) };
    let plugged = false;
    navigator.getGamepads = () => (plugged ? [pad, null, null, null] : [null, null, null, null]);
    const tell = (name) => { const e = new Event(name); Object.defineProperty(e, 'gamepad', { value: pad }); dispatchEvent(e); };
    window.__pad = {
      plug(on) { plugged = on; pad.connected = on; tell(on ? 'gamepadconnected' : 'gamepaddisconnected'); },
      button(i, down) { pad.buttons[i] = { pressed: down, touched: down, value: down ? 1 : 0 }; pad.timestamp++; },
      axis(i, value) { pad.axes[i] = value; pad.timestamp++; },
    };
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) errors.push(m.text()); });
  const wait = (ms) => page.waitForTimeout(ms);
  const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) });
  const plug = async (on) => { await page.evaluate((v) => window.__pad.plug(v), on); await wait(600); };
  const press = (i, down) => page.evaluate(([n, v]) => window.__pad.button(n, v), [i, down]);
  const tap = async (i, after = 900) => { await press(i, true); await wait(120); await press(i, false); await wait(after); };
  const stick = (x, y) => page.evaluate(([a, b]) => { window.__pad.axis(0, a); window.__pad.axis(1, b); }, [x, y]);
  const key = async (code, after = 900) => { await page.keyboard.down(code); await wait(100); await page.keyboard.up(code); await wait(after); };
  // the keys the game is given from here on, and where its pointer is (kept on the ship while the stick flies it)
  const watch = () => page.evaluate(() => { const M = window.__raptor.module, real = M._wasm_key_event; window.__keys = []; M._wasm_key_event = (sc, down) => { window.__keys.push(`${sc}${down ? '+' : '-'}`); real(sc, down); }; });
  const keys = async () => page.evaluate(() => window.__keys.splice(0).join(' '));
  const state = () => page.evaluate(() => { const M = window.__raptor.module; return { flying: M._wasm_touch_playing(), x: M._wasm_stat(7) & 0xffff, y: M._wasm_stat(7) >>> 16 }; });
  const ready = async () => {
    await page.waitForFunction(() => window.__raptor && window.__raptor.running, null, { timeout: 90000 });
    await wait(3000);
    await watch();
  };
  const url = `http://localhost:${server.address().port}/?shareware`;
  const panel = page.locator('#bar-panel');
  const text = async () => (await panel.innerText()).replace(/\s*\n\s*/g, ' | ');
  const open = async () => {
    await page.mouse.move(950, 5);
    if (!(await panel.isHidden())) await page.locator('#b-settings').click();
    await page.locator('#b-settings').click();
    for (const label of ['Controls', 'Gamepad controls']) { await wait(600); await panel.getByText(label, { exact: true }).first().click(); }
    await wait(600);
  };
  const close = async () => { if (!(await panel.isHidden())) await page.locator('#b-settings').click(); await wait(400); };
  const row = (label) => panel.locator('.prow').filter({ has: page.getByText(label, { exact: true }) }).first();
  const value = async (label) => (await row(label).locator('.rv').innerText()).trim();

  await page.goto(url);
  await ready();
  await open();
  say(/No gamepad yet/.test(await text()), 'without a gamepad the list says so');
  await plug(true);
  let t = await text();
  say(/Fire guns \| A, RT \| Next special weapon \| X, RB \| Mega bomb \| B, LT \| Esc \| Start \| Pause \| Back/.test(t), `plugged in, the list fills: ${t}`);
  await shot('01-gamepad-controls');
  await close();
  await page.goto(url);
  await ready();
  await plug(true);

  // to a mission: the pad in the menus, the keyboard for the pilot's names
  await tap(0, 2000);
  await tap(0, 2000);                                                    // (the opening screens)
  await keys();
  await tap(0, 2500);                                                    // New Mission
  say(/28\+ 28-/.test(await keys()), 'A is Enter in the menus');
  await tap(0, 2000);
  await key('KeyA');
  await key('Enter');
  await key('KeyB');
  await key('Enter');
  await tap(0, 3000);                                                    // difficulty: the hangar
  await keys();
  await tap(15, 900);                                                    // D-pad right
  say(/77\+ 77-/.test(await keys()), 'the D-pad moves through the menus');
  await tap(0, 2500);                                                    // the ship computer
  await tap(0, 5000);                                                    // auto pilot
  await page.waitForFunction(() => window.__raptor.module._wasm_touch_playing() === 1, null, { timeout: 20000, polling: 100 }).catch(() => {});
  let s = await state();
  say(s.flying === 1, 'a mission is flown');
  await keys();

  await stick(-1, 0);
  await wait(600);
  await stick(0, 0);
  const left = (await state()).x;
  await stick(1, 0);
  await wait(600);
  await stick(0, 0);
  const right = (await state()).x;
  say(right > left + 100, `the stick flies the ship: pointer at ${left} after left, ${right} after right`);
  await press(14, true);
  await wait(600);
  await press(14, false);
  s = await state();
  say(s.x < right - 100, `the D-pad too (${right} -> ${s.x})`);
  await shot('02-mission');

  await keys();
  await press(0, true);
  await wait(500);
  const held = await keys();
  await press(0, false);
  await wait(200);
  say(held === '29+' && (await keys()) === '29-', `Fire is held as long as A is (${held})`);
  await tap(2, 400);
  await tap(1, 400);
  const others = await keys();
  say(/56\+.*56-.*57\+.*57-/.test(others), `X is the next weapon and B the mega bomb (${others})`);

  // Start while Fire is held: "Abort Mission ?" must not be answered by the held button
  await press(0, true);
  await wait(300);
  await keys();
  await tap(9, 1500);
  const asked = await keys();
  say((await state()).flying === 0 && !/28\+/.test(asked) && /1\+/.test(asked), `Start asks to abort, and the held A does not answer (${asked})`);
  await shot('03-abort');
  await press(0, false);
  await wait(300);
  await tap(1, 1500);                                                    // B: no
  say((await state()).flying === 1, 'B goes back to the mission');
  await tap(8, 900);                                                     // Back: pause
  say((await state()).flying === 0, 'Back pauses');
  await tap(0, 1200);
  say((await state()).flying === 1, 'A goes on');

  // the buttons, given from the bar
  await open();
  await row('Fire guns').click();
  await wait(300);
  await keys();
  await tap(7, 700);                                                     // RT, which it has: taken away
  say(await value('Fire guns') === 'A' && !/29\+/.test(await keys()), `one that is there is taken away, and nothing is fired: ${await value('Fire guns')}`);
  await row('Fire guns').click();
  await wait(300);
  await tap(3, 700);                                                     // Y
  say(await value('Fire guns') === 'A, Y', `a new one is added: ${await value('Fire guns')}`);
  await panel.locator('input[type=range]').nth(1).fill('35');
  await wait(300);
  await shot('04-given');
  await close();
  await wait(1500);
  await page.goto(url);
  await ready();
  await plug(true);
  await open();
  t = await text();
  say(/Fire guns \| A, Y/.test(t) && /Dead zone \| 35%/.test(t), `kept after a reload: ${t.slice(0, 160)}`);
  await row('Reset the gamepad').click();
  await wait(500);
  say(await value('Fire guns') === 'A, RT' && /Dead zone \| 20%/.test(await text()), 'Reset gives the first settings back');
  await close();

  // quitting: no text on the end screen (on a fresh page: the bar's button would keep the keys)
  await page.goto(url);
  await ready();
  await plug(true);
  await key('Escape', 2900);
  await key('Escape', 2900);
  await key('Enter', 3400);                                              // the opening screens, to the main menu
  for (let i = 0; i < 6; i++) await key('ArrowDown');                    // QUIT
  await key('Enter', 1500);
  await shot('05-exit-asked');                                           // "Exit to DOS", with Yes chosen
  await tap(0, 3000);
  await page.waitForFunction(() => !window.__raptor.running, null, { timeout: 15000 }).catch(() => {});
  await wait(1000);
  await shot('06-ended');
  const end = await page.evaluate(() => ({ running: window.__raptor.running, words: document.body.innerText.replace(/\s*\n\s*/g, ' | ') }));
  say(!end.running && /Game ended/.test(end.words) && !/RAPTOR|Apogee|order|SHAREWARE VERSION/i.test(end.words), `the game ends with no text of its own: ${end.words.slice(0, 160)}`);

  say(errors.length === 0, `no page errors${errors.length ? ': ' + [...new Set(errors)].join(' | ').slice(0, 600) : ''}`);
} finally { await browser.close(); server.close(); }
console.log(bad ? `${bad} FAILED` : 'ALL OK');
process.exit(bad ? 1 : 0);
