// A lost WebGL context (a driver reset, a GPU process that crashed, sleep and wake, too many contexts on the page) must not leave a black or frozen picture while the game runs on, and must
// not change a saved setting or a save.  The shell draws the picture, so it recovers; this checks what a player of Raptor sees.  It forces the loss with WEBGL_lose_context on the canvas of the
// renderer in use (WebGL 2, then WebGL), then gives the contexts back, and then crashes the browser's GPU process.  The shareware game from the sources (wasm/serve.mjs: web/, shell/ and the builds), in a visible, muted Chromium: run it
// on a desktop of its own so that its window never takes the focus, through a wrapper script.
//   node wasm/tools/context-loss-test.mjs        (it needs RAP12S-rel-web-jspi and the depixelizer under wasm/build/)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const npx = path.join(process.env.LOCALAPPDATA, 'npm-cache', '_npx');
const have = path.join(process.env.LOCALAPPDATA, 'ms-playwright');
const home = fs.readdirSync(npx).map((d) => path.join(npx, d, 'node_modules')).find((d) => {
  const list = path.join(d, 'playwright-core', 'browsers.json');
  if (!fs.existsSync(path.join(d, 'playwright')) || !fs.existsSync(list)) return false;
  const c = JSON.parse(fs.readFileSync(list, 'utf8')).browsers.find((b) => b.name === 'chromium');
  return !!c && fs.existsSync(path.join(have, `chromium-${c.revision}`));
});
const { chromium } = createRequire(path.join(home, 'x.js'))('playwright');

const port = await new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const server = spawn(process.execPath, [path.join(here, '..', 'serve.mjs'), `--port=${port}`], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((resolve, reject) => { server.stdout.once('data', resolve); server.once('exit', () => reject(new Error('serve.mjs did not start'))); });

let bad = 0;
const say = (ok, text, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}${detail && !ok ? `  (${detail})` : ''}`); if (!ok) bad++; };
let browser = null;
try {
  browser = await chromium.launch({ headless: false, args: ['--mute-audio', '--raptor-other-desktop', '--window-size=1000,800', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion'] });
  const context = await browser.newContext({ viewport: { width: 960, height: 720 } });
  await context.addInitScript(() => {
    try { localStorage.setItem('raptor.muted', '1'); if (!localStorage.getItem('raptor.renderer.pick')) localStorage.setItem('raptor.renderer.pick', 'webgl2'); } catch {}
    Element.prototype.requestPointerLock = function () { return Promise.resolve(); };
    // the extension of every context that is made, kept: a lost context answers no getExtension any more, and it is needed to give the context back
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (...args) {
      const gl = real.apply(this, args);
      if (gl && /webgl/.test(args[0]) && !this.__lose) this.__lose = gl.getExtension('WEBGL_lose_context');
      return gl;
    };
  });
  const page = await context.newPage();
  const errors = [], lines = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { lines.push(m.text()); if (m.type() === 'error' && !/status of 404|lost its device|CONTEXT_LOST/.test(m.text())) errors.push(m.text()); });
  const wait = (ms) => page.waitForTimeout(ms);
  const key = async (code, after) => { await page.keyboard.down(code); await wait(100); await page.keyboard.up(code); await wait(after); };
  await page.goto(`http://127.0.0.1:${port}/?shareware&build=jspi`);
  await page.waitForFunction(() => window.__raptor && window.__raptor.running, null, { timeout: 90000 });
  await wait(4000);
  await key('Escape', 2500); await key('Escape', 2500); await key('Enter', 3500);                       // the opening screens, to the main menu

  // what the player sees of the picture: the middle of the game's box, small, and whether it follows the pointer (the game's cursor moves in its menu)
  const look = async () => {
    const box = await page.evaluate(() => { const r = document.getElementById('frame').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; });
    const clip = { x: box.x + box.width * 0.1, y: box.y + box.height * 0.1, width: box.width * 0.8, height: box.height * 0.75 };
    const shot = async (fx, fy) => {
      await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy);
      await wait(700);
      const png = await page.screenshot({ clip });
      return page.evaluate(async (b64) => {
        const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = document.createElement('canvas'); c.width = 160; c.height = 100;
        const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(image, 0, 0, 160, 100);
        return [...x.getImageData(0, 0, 160, 100).data];
      }, png.toString('base64'));
    };
    const a = await shot(0.2, 0.25), b = await shot(0.8, 0.7);
    let lit = 0, moved = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (a[i] + a[i + 1] + a[i + 2] > 48) lit++;
      if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 48) moved++;
    }
    return { lit, moved, renderer: await page.evaluate(() => window.__raptor.renderer?.kind ?? 'canvas2d'), running: await page.evaluate(() => window.__raptor.running) };
  };
  const sees = async (label) => {
    const s = await look();
    say(s.running && s.lit > 1500 && s.moved > 10, `${label}: a picture that follows the game (${s.renderer})`, JSON.stringify(s));
    return s;
  };
  // the settings and the saves kept in this browser
  const kept = () => page.evaluate(async () => {
    const settings = Object.fromEntries(Object.entries(localStorage).filter(([k]) => k.startsWith('raptor.')).sort());
    const saves = {};
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise((res) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); });
      for (const table of db.objectStoreNames) {
        const all = (what) => new Promise((res) => { const r = db.transaction(table).objectStore(table)[what](); r.onsuccess = () => res(r.result); });
        const keys = await all('getAllKeys'), values = await all('getAll');
        keys.forEach((k, i) => { saves[`${table}/${k}`] = [...new Uint8Array(values[i].buffer ?? values[i])].reduce((h, v) => (Math.imul(h, 31) + v) >>> 0, 0); });
      }
      db.close();
    }
    return { settings, saves };
  });
  const lose = () => page.evaluate(() => { const c = [...document.querySelectorAll('#frame canvas.gl-screen')].find((x) => x.style.display !== 'none'); if (!c?.__lose) return null; c.__lose.loseContext(); return c.dataset.renderer; });
  const restore = () => page.evaluate(() => { let n = 0; for (const c of document.querySelectorAll('#frame canvas.gl-screen')) if (c.__lose && (c.getContext(c.dataset.renderer === 'webgl' ? 'webgl' : 'webgl2'))?.isContextLost()) { c.__lose.restoreContext(); n++; } return n; });

  // a save game in the game's folder, as the game would write it (the page copies it to the browser), and a scaler that only a shader has, as a choice that must be kept
  await page.evaluate(() => window.__raptor.module.FS.writeFile('/game/CHAR0000.FIL', new Uint8Array(200).map((_, i) => i)));
  const gpuOnly = await page.evaluate(() => { const s = document.querySelector('#scaling'); const o = s && [...s.options].find((x) => 'gpu' in x.dataset && !x.disabled); if (!o) return null; s.value = o.value; s.dispatchEvent(new Event('change')); return o.value; });
  await wait(2500);
  const before = await kept();
  say(Object.keys(before.saves).some((k) => k.endsWith('CHAR0000.FIL')), 'a save game is kept in the browser before the loss', JSON.stringify(Object.keys(before.saves)));
  await sees(`before any loss, with the ${gpuOnly ?? 'default'} scaler`);
  // (the check itself: with no canvas to be seen it must not find a picture)
  const hide = (on) => page.evaluate((hidden) => { for (const c of document.querySelectorAll('#frame canvas')) c.style.visibility = hidden ? 'hidden' : ''; }, on);
  await hide(true);
  const black = await look();
  say(black.lit < 1500 || black.moved <= 10, 'the check tells a picture from none', JSON.stringify(black));
  await hide(false);

  const lossLines = () => lines.filter((l) => /lost its device/.test(l)).length;
  const drawn = () => page.evaluate(() => window.__raptor.renderer?.kind ?? 'canvas2d');
  // a context that is lost and given back: the renderer that the player had is taken up again, with no help
  await lose();
  await wait(1500);
  await sees('after a loss');
  say(lossLines() === 1, 'the loss is reported once', `${lossLines()} times`);
  await restore();
  await wait(2500);
  await sees('after the context came back');
  say(await drawn() === 'webgl2', 'and WebGL 2 draws again by itself', await drawn());

  // two in a row, down to the 2D canvas
  const already = lossLines();
  for (let n = 1; n <= 2; n++) {
    const lost = await lose();
    say(!!lost, `loss ${n}: the context of the renderer in use is taken (${lost})`);
    await wait(1500);
    await sees(`after loss ${n}`);
  }
  say(lossLines() - already === 2, 'two losses are reported twice', `${lossLines() - already} times`);
  // WebGL 2 chosen again while its context is still lost
  const choose = () => page.evaluate(() => { const s = document.querySelector('#renderer'); s.value = 'webgl2'; s.dispatchEvent(new Event('change')); });
  await choose();
  await wait(2000);
  await sees('WebGL 2 chosen while its context is still lost');
  const back = await restore();
  await wait(1500);
  await sees(`after ${back} context(s) came back`);
  // and the first renderer can be chosen again
  await choose();
  await wait(2000);
  const again = await sees('WebGL 2 chosen again');
  say(again.renderer === 'webgl2', 'and it is WebGL 2 that draws', again.renderer);

  // the GPU process of this browser crashes, as after a driver reset: every context of the page goes at once, the 2D canvases' too
  const cdp = await browser.newBrowserCDPSession();
  await cdp.send('Browser.crashGpuProcess');
  await wait(4000);
  await sees('after the GPU process crashed');
  await wait(3000);
  say(await drawn() === 'webgl2', 'WebGL 2 draws again by itself after the crash', await drawn());
  await sees('a while after the crash');

  await wait(2500);
  const after = await kept();
  say(JSON.stringify(after.saves) === JSON.stringify(before.saves), 'the saves are as they were', `${JSON.stringify(before.saves)} -> ${JSON.stringify(after.saves)}`);
  say(JSON.stringify(after.settings) === JSON.stringify(before.settings), 'the settings are as they were', `${JSON.stringify(before.settings)} -> ${JSON.stringify(after.settings)}`);
  say(errors.length === 0, `no page errors (${errors.length})`, [...new Set(errors)].slice(0, 4).join(' | '));
  for (const line of lines.filter((l) => /renderer|device|context/i.test(l))) console.log(`     page: ${line.slice(0, 150)}`);
} catch (e) {
  say(false, `the test could not run: ${e && e.message}`);
} finally {
  if (browser) await browser.close();
  server.kill();
}
process.exit(bad ? 1 : 0);
