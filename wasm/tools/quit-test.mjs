// Quitting cleans up: the game's page says "Game ended" with no text of its own, a mouse that the page had captured is let go of (so that Restart can be clicked), the sound output ends for good
// (a click, a key or the tab being shown again must not start it, and the game's mixer is not asked for sound any more), and Restart starts the game again with sound.  The shareware game, both
// builds, on the packed site (docs/) in a visible, muted Chromium: run it on a desktop of its own so that its window never takes the focus, through a wrapper script.  The pointer lock is a
// model here (it is held by an element until exitPointerLock): a real one would hold the mouse of the person who runs the test.
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../docs');
const npx = path.join(process.env.LOCALAPPDATA, 'npm-cache', '_npx');
const have = path.join(process.env.LOCALAPPDATA, 'ms-playwright');
const home = fs.readdirSync(npx).map((d) => path.join(npx, d, 'node_modules')).find((d) => {
  const list = path.join(d, 'playwright-core', 'browsers.json');
  if (!fs.existsSync(path.join(d, 'playwright')) || !fs.existsSync(list)) return false;
  const c = JSON.parse(fs.readFileSync(list, 'utf8')).browsers.find((b) => b.name === 'chromium');
  return !!c && fs.existsSync(path.join(have, `chromium-${c.revision}`));
});
const { chromium } = createRequire(path.join(home, 'x.js'))('playwright');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain', '.sf2': 'application/octet-stream' };
const server = http.createServer((req, res) => {
  let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.join(root, rel);
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://localhost:${server.address().port}/`;

const browser = await chromium.launch({ headless: false, args: ['--mute-audio', '--raptor-other-desktop', '--window-size=1000,800', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion'] });
let bad = 0;
const say = (ok, text) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`); if (!ok) bad++; };
try {
  const context = await browser.newContext({ viewport: { width: 960, height: 720 } });
  await context.addInitScript(() => {
    try { localStorage.setItem('raptor.muted', '1'); } catch {}
    let lockEl = null;
    window.__lock = { requests: 0, exits: 0 };
    Object.defineProperty(document, 'pointerLockElement', { get: () => lockEl, configurable: true });
    Element.prototype.requestPointerLock = function () { window.__lock.requests++; lockEl = this; document.dispatchEvent(new Event('pointerlockchange')); return Promise.resolve(); };
    document.exitPointerLock = function () { window.__lock.exits++; if (lockEl) { lockEl = null; document.dispatchEvent(new Event('pointerlockchange')); } };
  });
  for (const build of ['jspi', 'asyncify']) {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) errors.push(m.text()); });
    const wait = (ms) => page.waitForTimeout(ms);
    const key = async (code, after = 900) => { await page.keyboard.down(code); await wait(100); await page.keyboard.up(code); await wait(after); };
    const state = () => page.evaluate(() => {
      const r = window.__raptor, a = r.audio, text = document.getElementById('overlay-text');
      return {
        running: r.running, locked: !!document.pointerLockElement, marked: document.getElementById('frame').classList.contains('capture'), exits: window.__lock.exits,
        overlay: !document.getElementById('overlay').hidden, title: document.getElementById('overlay-title').textContent, text: text.hidden ? '' : text.textContent.trim(),
        sound: a && a.ctx && a.ctx.state, pulls: a && a.pulls, renders: window.__renders,
      };
    });

    await page.goto(`${base}?shareware&build=${build}`);
    await page.waitForFunction(() => window.__raptor && window.__raptor.running, null, { timeout: 90000 });
    await wait(5000);
    // the mouse is captured with the bar's button, and the calls that render sound are counted from here
    await page.evaluate(() => {
      document.getElementById('b-capture').click();
      const M = window.__raptor.module, real = M._wasm_audio_render;
      window.__renders = 0;
      M._wasm_audio_render = (n) => { window.__renders++; return real(n); };
    });
    await wait(800);
    const playing = await state();
    say(playing.running && playing.locked && playing.marked && playing.sound === 'running', `${build}: the mouse is captured and the sound plays while the game runs (${JSON.stringify({ locked: playing.locked, marked: playing.marked, sound: playing.sound })})`);

    await key('Escape', 2900); await key('Escape', 2900); await key('Enter', 3400);        // the opening screens, to the main menu
    for (let i = 0; i < 6; i++) await key('ArrowDown', 700);                              // QUIT
    await key('Enter', 1500);                                                            // "Exit to DOS", with Yes chosen
    await key('Enter', 4000);
    await page.waitForFunction(() => !window.__raptor.running, null, { timeout: 15000 }).catch(() => {});
    await wait(1000);
    const quit = await state();
    say(!quit.running && quit.overlay && quit.title === 'Game ended' && quit.text === '', `${build}: Quit ends the game and the page says so, with no text of its own (${JSON.stringify({ running: quit.running, overlay: quit.overlay, title: quit.title, text: quit.text })})`);
    say(!quit.locked && !quit.marked && quit.exits >= 1, `${build}: the page lets go of the mouse when the game quits (${JSON.stringify({ locked: quit.locked, marked: quit.marked, exits: quit.exits })})`);
    say(quit.sound !== 'running', `${build}: the sound output is off when the game has quit (${quit.sound})`);

    // a click, a key and the tab being shown again are what start the sound output (they are what lets a page make sound at all): nothing may start it, and nothing asks the mixer for sound
    await page.mouse.click(30, 30);
    await key('Space', 300);
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { get: () => false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await wait(1500);
    const later = await state();
    say(later.sound !== 'running' && later.pulls === quit.pulls, `${build}: a click, a key and the tab coming back do not start the sound again (${later.sound}, ${quit.pulls} -> ${later.pulls} buffers)`);
    say(later.renders === quit.renders, `${build}: the game's mixer is not asked for sound any more (${quit.renders} -> ${later.renders} calls)`);

    // Restart gives a game that runs again, with its sound
    await page.locator('#restart').click();
    await page.waitForFunction(() => window.__raptor && window.__raptor.running, null, { timeout: 90000 });
    await wait(3000);
    await key('Space', 500);
    const again = await page.evaluate(() => ({ running: window.__raptor.running, sound: window.__raptor.audio.ctx.state, pulls: window.__raptor.audio.pulls }));
    say(again.running && again.sound === 'running' && again.pulls > 0, `${build}: Restart starts the game again, with sound (${JSON.stringify(again)})`);
    say(errors.length === 0, `${build}: no page errors${errors.length ? ': ' + [...new Set(errors)].join(' | ').slice(0, 600) : ''}`);
    await page.close();
  }
} finally { await browser.close(); server.close(); }
console.log(bad ? `${bad} FAILED` : 'ALL OK');
process.exit(bad ? 1 : 0);
