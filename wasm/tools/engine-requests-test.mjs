// What a real page asks for when a game starts: raptor/version.json past every cache, then the script and the .wasm of the engine, every one under that version (?v=), so that a deploy cannot give
// a visitor the script of one build and the .wasm of another (wasm/web/engine-files.js); and that every script and style sheet of the page itself comes from the page's folder (wasm/page-version.mjs).  On the packed site (docs/) in a visible, muted Chromium (run on a desktop of its own, as the pointer
// must stay free), with the shareware game.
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
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.join(root, rel);
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const PREFIX = process.env.RAPTOR_TEST_PREFIX || '/';         // (the path of the site on the host: '/' for the local server)
const published = JSON.parse(fs.readFileSync(path.join(root, 'raptor', 'version.json'), 'utf8'));
const browser = await chromium.launch({ headless: false, args: ['--mute-audio', '--raptor-other-desktop', '--window-size=1000,800', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion'] });
let bad = 0;
const say = (ok, text) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`); if (!ok) bad++; };
try {
  const context = await browser.newContext({ viewport: { width: 960, height: 720 } });
  await context.addInitScript(() => {
    try { localStorage.setItem('raptor.muted', '1'); } catch {}
    Element.prototype.requestPointerLock = function () { return Promise.resolve(); };
  });
  const page = await context.newPage();
  const errors = [], asked = [], pageFiles = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) errors.push(m.text()); });
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.includes('/raptor/')) asked.push({ path: u.pathname, query: u.search, headers: r.headers() });
    else if (/\.(js|css)$/.test(u.pathname)) pageFiles.push(u.pathname);
  });
  await page.goto(`http://localhost:${server.address().port}/?shareware`);
  await page.waitForFunction(() => window.__raptor && window.__raptor.running, null, { timeout: 90000 });
  await page.waitForTimeout(1500);

  const version = asked.filter((r) => r.path.endsWith('/raptor/version.json'));
  say(version.length === 1, `raptor/version.json was asked for once (${version.length})`);
  const engine = asked.filter((r) => !r.path.endsWith('/raptor/version.json'));
  say(engine.some((r) => r.path.endsWith('/raptor.js')) && engine.some((r) => r.path.endsWith('/raptor.wasm')), `the script and the .wasm were asked for: ${engine.map((r) => path.posix.basename(r.path)).join(', ')}`);
  say(engine.length > 0 && engine.every((r) => r.query === `?v=${published.engine}`), `every file of the engine was asked for under ?v=${published.engine}`, engine.filter((r) => r.query !== `?v=${published.engine}`).map((r) => r.path + r.query));
  const prefix = published.page ? `${PREFIX}${published.page}/` : null;
  say(!!prefix && pageFiles.length > 5 && pageFiles.every((p) => p.startsWith(prefix)), `the ${pageFiles.length} scripts and style sheets of the page all come from ${published.page}`, pageFiles.filter((p) => !prefix || !p.startsWith(prefix)).slice(0, 4).join(' '));
  say(await page.evaluate(() => window.__raptor.running === true), 'the game is running on them');
  say(errors.length === 0, `no errors in the page (${errors.length})`);
  if (errors.length) console.log(errors.slice(0, 5).join('\n'));
} finally {
  await browser.close();
  server.close();
}
process.exit(bad ? 1 : 0);
