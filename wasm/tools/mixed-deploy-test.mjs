// The property that the page's folders are for (wasm/page-version.mjs): after a deploy, an index.html that a browser kept (or a tab that is open) still gets the scripts of the build it names, and the
// new index.html gets the new ones, from a site that has both.  The packer publishes three times into a temporary folder, with a byte more in a script of the page each time (a copy of wasm/web
// is changed, never wasm/web), and a real page is started from the first index.html against the second publish: it must run from the folder of the first, with no 404 and no error.  The third
// publish must drop the folder of the first.  In a visible, muted Chromium (run on a desktop of its own, as the pointer must stay free), with the shareware game.
//   node wasm/tools/mixed-deploy-test.mjs        (it needs the builds that pack-web.mjs needs)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const npx = path.join(process.env.LOCALAPPDATA, 'npm-cache', '_npx');
const have = path.join(process.env.LOCALAPPDATA, 'ms-playwright');
const home = fs.readdirSync(npx).map((d) => path.join(npx, d, 'node_modules')).find((d) => {
  const list = path.join(d, 'playwright-core', 'browsers.json');
  if (!fs.existsSync(path.join(d, 'playwright')) || !fs.existsSync(list)) return false;
  const c = JSON.parse(fs.readFileSync(list, 'utf8')).browsers.find((b) => b.name === 'chromium');
  return !!c && fs.existsSync(path.join(have, `chromium-${c.revision}`));
});
const { chromium } = createRequire(path.join(home, 'x.js'))('playwright');

let bad = 0;
const say = (ok, text, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}${detail && !ok ? `  (${detail})` : ''}`); if (!ok) bad++; };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'raptor-mixed-'));
const site = path.join(scratch, 'site');
let browser = null, server = null;
try {
  const pack = (webDir) => {
    const run = spawnSync(process.execPath, [path.join(root, 'wasm', 'pack-web.mjs'), `--out=${site}`, ...(webDir ? [`--web=${webDir}`] : [])], { encoding: 'utf8' });
    if (run.status !== 0) throw new Error(`pack-web.mjs failed: ${(run.stderr || run.stdout).slice(0, 400)}`);
    return { index: fs.readFileSync(path.join(site, 'index.html'), 'utf8'), version: JSON.parse(fs.readFileSync(path.join(site, 'raptor', 'version.json'), 'utf8')) };
  };
  // a copy of the page's sources with one more byte in a script that host.js imports
  const changed = (n) => {
    const web = path.join(scratch, `web${n}`);
    fs.cpSync(path.join(root, 'wasm', 'web'), web, { recursive: true });
    fs.appendFileSync(path.join(web, 'delta.js'), `\n// publish ${n}\n`);
    return web;
  };
  const first = pack();
  const second = pack(changed(2));
  const folders = () => fs.readdirSync(site, { withFileTypes: true }).filter((e) => e.isDirectory() && /^v-/.test(e.name)).map((e) => e.name).sort();
  say(first.version.page !== second.version.page, `a script of another size is another folder (${first.version.page}, then ${second.version.page})`);
  say(second.version.kept === first.version.page && JSON.stringify(folders()) === JSON.stringify([first.version.page, second.version.page].sort()), 'the second publish has its own folder and keeps the first one');
  say(first.version.engine === second.version.engine, 'the engine did not change between them');

  // the site as the second publish left it, and the index.html that a browser kept from the first
  let served = first.index;
  server = http.createServer((req, res) => {
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (rel === '/') { res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }); return res.end(served); }
    const file = path.join(site, rel);
    if (!file.startsWith(site + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(fs.readFileSync(file));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  browser = await chromium.launch({ headless: false, args: ['--mute-audio', '--raptor-other-desktop', '--window-size=1000,800', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion'] });

  const start = async (label, folder) => {
    const context = await browser.newContext({ viewport: { width: 960, height: 720 } });
    await context.addInitScript(() => { try { localStorage.setItem('raptor.muted', '1'); } catch {} Element.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
    const page = await context.newPage();
    const errors = [], pageFiles = [], notFound = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('request', (r) => { const u = new URL(r.url()); if (/\.(js|css)$/.test(u.pathname) && !u.pathname.startsWith('/raptor/')) pageFiles.push(u.pathname); });
    page.on('response', (r) => { if (r.status() === 404) notFound.push(new URL(r.url()).pathname); });
    await page.goto(`http://localhost:${server.address().port}/?shareware`);
    await page.waitForFunction(() => window.__raptor && window.__raptor.running, null, { timeout: 90000 });
    await page.waitForTimeout(1200);
    say(pageFiles.length > 5 && pageFiles.every((p) => p.startsWith(`/${folder}/`)), `${label}: the ${pageFiles.length} scripts and style sheets of the page all come from ${folder}`, pageFiles.filter((p) => !p.startsWith(`/${folder}/`)).slice(0, 4).join(' '));
    say(await page.evaluate(() => window.__raptor.running === true), `${label}: the game is running`);
    say(!errors.length && !notFound.length, `${label}: no error and no 404 (${errors.length}, ${notFound.length})`, [...errors, ...notFound].slice(0, 4).join(' | '));
    await context.close();
  };
  await start('the index.html of the first publish, on the second', first.version.page);
  served = second.index;
  await start('the index.html of the second publish', second.version.page);

  // a third publish: the first folder goes, the second stays
  const third = pack(changed(3));
  say(third.version.kept === second.version.page && JSON.stringify(folders()) === JSON.stringify([second.version.page, third.version.page].sort()), 'the third publish keeps the second folder and drops the first', folders().join(' '));
} catch (e) {
  say(false, `the test could not run: ${e && e.message}`);
} finally {
  if (browser) await browser.close();
  if (server) server.close();
  fs.rmSync(scratch, { recursive: true, force: true });
}
process.exit(bad ? 1 : 0);
