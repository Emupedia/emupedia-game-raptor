// The engine's files are asked for under the version of the build, so that a deploy cannot pair an old script with a new .wasm (the site's CDN keeps a .js file for ten minutes and a .wasm file not
// at all).  web/engine-files.js reads raptor/version.json when a game starts and asks for the script and for every file the engine asks for under that version; wasm/pack-web.mjs writes it.
// This test looks at the module (with a made-up fetch and script tag), at the page (no script of the engine in its head: it would be fetched before the version is known) and at the published
// site (docs/): its version.json is that of its files.   node wasm/tools/engine-version-test.mjs      (the requests of a real page: wasm/tools/engine-requests-test.mjs)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const { engineVersion, siteVersion, VERSION_FILE } = await import(pathToFileURL(path.join(here, '..', 'engine-version.mjs')).href);
const { loadEngine } = await import(pathToFileURL(path.join(here, '..', 'web', 'engine-files.js')).href);

let bad = 0;
const check = (ok, text, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}${detail && !ok ? `  (${detail})` : ''}`); if (!ok) bad++; };

const page = (answer, have = { defined: false }) => {
  const asked = [], scripts = [];
  return { asked, scripts, options: { fetchFile: async (url, how) => { asked.push([url, how]); return answer(); }, addScript: async (src) => { scripts.push(src); have.defined = true; }, defined: () => have.defined } };
};
const DIR = 'raptor/shareware/1.2/jspi/';

{
  const p = page(() => ({ ok: true, json: async () => ({ engine: 'a1b2c3d4e5f6', site: '0' }) }));
  const locateFile = await loadEngine(DIR, p.options);
  check(JSON.stringify(p.asked) === JSON.stringify([['raptor/version.json', { cache: 'no-store' }]]), 'the version is asked for past every cache');
  check(JSON.stringify(p.scripts) === JSON.stringify([`${DIR}raptor.js?v=a1b2c3d4e5f6`]), 'the script is loaded under it', p.scripts.join());
  check(locateFile('raptor.wasm') === `${DIR}raptor.wasm?v=a1b2c3d4e5f6`, 'the .wasm is asked for under it', locateFile('raptor.wasm'));
}
{
  const have = { defined: false }, p = page(() => ({ ok: true, json: async () => ({ engine: 'aaaaaaaaaaaa' }) }), have);
  await loadEngine(DIR, p.options);
  await loadEngine(DIR, p.options);
  check(p.scripts.length === 1, 'a second game of the same folder and version does not load the script again');
  const next = page(() => ({ ok: true, json: async () => ({ engine: 'bbbbbbbbbbbb' }) }), have);
  await loadEngine(DIR, next.options);
  check(next.scripts.length === 1 && next.scripts[0].endsWith('?v=bbbbbbbbbbbb'), 'a page that stays open across a deploy gets the script of the new version for its next game (not the old script with the new .wasm)');
  await loadEngine('raptor/registered/1.0/asyncify/', next.options);
  check(next.scripts.length === 2 && next.scripts[1].startsWith('raptor/registered/1.0/asyncify/'), 'the script of another folder is loaded for it');
}
for (const [what, answer] of [['an answer that is not ok', () => ({ ok: false, json: async () => ({}) })], ['no network', () => { throw new Error('offline'); }], ['an answer that is not JSON', () => ({ ok: true, json: async () => { throw new SyntaxError('not JSON'); } })], ['no engine in it', () => ({ ok: true, json: async () => ({}) })]]) {
  const p = page(answer);
  const locateFile = await loadEngine(DIR, p.options);
  check(p.scripts[0] === `${DIR}raptor.js` && locateFile('raptor.wasm') === `${DIR}raptor.wasm`, `where no version can be read (${what}) the files are asked for by their names and the game still starts`);
}
try {
  await loadEngine(DIR, { fetchFile: async () => ({ ok: false }), addScript: async () => { throw new Error('did not load'); }, defined: () => false });
  check(false, 'a script that does not load is an error for the page to show');
} catch (e) { check(/did not load/.test(e.message), 'a script that does not load is an error for the page to show'); }

for (const file of ['wasm/web/index.html', 'docs/index.html', 'docs/404.html']) {
  check(!/<script[^>]+src=["']?(\.\/)?raptor\//.test(fs.readFileSync(path.join(root, file), 'utf8')), `${file} does not name the engine's script`);
}
check(!/loadScript\(/.test(fs.readFileSync(path.join(root, 'wasm', 'web', 'host.js'), 'utf8')), 'host.js loads the engine only through engine-files.js');

// the published site
const site = path.join(root, 'docs');
const published = JSON.parse(fs.readFileSync(path.join(site, VERSION_FILE), 'utf8'));
check(/^[0-9a-f]{12}$/.test(published.engine) && /^[0-9a-f]{12}$/.test(published.site), `docs/${VERSION_FILE} has an engine and a site version (${published.engine}, ${published.site})`);
check(published.engine === engineVersion(site), `the engine version is that of docs/raptor (if not: node wasm/pack-web.mjs)`, engineVersion(site));
check(published.site === siteVersion(site), 'the site version is that of everything published but version.json (if not: node wasm/pack-web.mjs)', siteVersion(site));

// another engine has another version, and the site's version follows the engine's
const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'raptor-version-'));
try {
  fs.cpSync(path.join(site, 'raptor'), path.join(copy, 'raptor'), { recursive: true });
  check(engineVersion(copy) === published.engine, 'a copy of the engine has the same version');
  const wasm = path.join(copy, 'raptor', 'shareware', '1.2', 'jspi', 'raptor.wasm');
  const first = engineVersion(copy);
  fs.appendFileSync(wasm, Buffer.from([0]));
  check(engineVersion(copy) !== first, 'a .wasm of another size has another version');
  fs.appendFileSync(path.join(copy, 'raptor', 'shareware', '1.2', 'jspi', 'raptor.js'), ' ');
  const second = engineVersion(copy);
  check(second !== first, 'a script of another size has another version');
  fs.writeFileSync(path.join(copy, VERSION_FILE), '{"engine":"changed"}');
  check(engineVersion(copy) === second, 'version.json is not part of the version it holds');
} finally {
  fs.rmSync(copy, { recursive: true, force: true });
}
process.exit(bad ? 1 : 0);
