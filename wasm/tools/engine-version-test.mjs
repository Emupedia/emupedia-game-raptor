// The engine is published in a folder named after its build, raptor/e-<hash of its files>/, and the page's folder says which one is its own (engine-build.js in it), so that a page never runs
// with the engine of another publish, and a deploy cannot pair an old script with a new .wasm (the site's CDN keeps a .js file for ten minutes and a .wasm file not at all).
// This test looks at the module that loads it (with a made-up script tag), at the rules of the packer (with made-up folders), at the page (no script of the engine in its head) and at the
// published site (docs/).   node wasm/tools/engine-version-test.mjs      (the requests of a real page: wasm/tools/engine-requests-test.mjs; old page against new publish: mixed-deploy-test.mjs)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const load = (file) => import(pathToFileURL(path.join(here, '..', file)).href);
const { engineVersion, engineFolder, filesUnder, siteVersion, writeEngineBuild, readEngineBuild, keptEngine, VERSION_FILE, ENGINE_BUILD_FILE, FLAT_ENGINE } = await load('engine-version.mjs');
const { loadEngine } = await load('web/engine-files.js');

let bad = 0;
const check = (ok, text, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}${detail && !ok ? `  (${detail})` : ''}`); if (!ok) bad++; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const E1 = 'e-aaaaaaaaaaaa', E2 = 'e-bbbbbbbbbbbb';

// ---- the module that loads the engine ----
const page = (build, have = { defined: false }) => {
  const scripts = [];
  return { scripts, options: { build, addScript: async (src) => { scripts.push(src); have.defined = true; }, defined: () => have.defined } };
};
const DIR = 'shareware/1.2/jspi/';
const realFetch = globalThis.fetch;
let fetched = 0;
globalThis.fetch = async () => { fetched++; return { ok: false }; };
try {
  const p = page(E1);
  const locateFile = await loadEngine(DIR, p.options);
  check(same(p.scripts, [`raptor/${E1}/${DIR}raptor.js`]), "the script is loaded from the folder of the page's own build", p.scripts.join());
  check(locateFile('raptor.wasm') === `raptor/${E1}/${DIR}raptor.wasm`, 'and the .wasm is asked for from there', locateFile('raptor.wasm'));
  check(fetched === 0, 'nothing is asked first: the page already knows its engine', `${fetched} requests`);
  await loadEngine(DIR, p.options);
  check(p.scripts.length === 1, 'a second game of the same folder does not load the script again');
  await loadEngine('registered/1.0/asyncify/', p.options);
  check(p.scripts.length === 2 && p.scripts[1] === `raptor/${E1}/registered/1.0/asyncify/raptor.js`, 'the script of another folder is loaded for it', p.scripts.join());

  const dev = page('', { defined: false });
  const devFile = await loadEngine(DIR, dev.options);
  check(same(dev.scripts, [`raptor/${DIR}raptor.js`]) && devFile('raptor.wasm') === `raptor/${DIR}raptor.wasm`, 'without a build (the dev server) the files are at raptor/', dev.scripts.join());

  for (const [build, hint, what] of [[E2, /reload/, 'a published page is told to reload'], ['', /been built/, 'on the dev server the hint is the build']]) {
    try {
      await loadEngine(DIR, { build, addScript: async () => { throw new Error('nothing there'); }, defined: () => false });
      check(false, 'a script that does not load is an error for the page to show');
    } catch (e) { check(hint.test(e.message) && e.message.includes(`${DIR}raptor.js`), `a script that does not load is an error that names it, and ${what}`, e.message); }
  }
} finally {
  globalThis.fetch = realFetch;
}
check((await load('web/engine-build.js')).ENGINE_BUILD === '', 'the sources name no engine folder (the packer writes it into the published copy)');

for (const file of ['wasm/web/index.html', 'docs/index.html', 'docs/404.html']) {
  check(!/<script[^>]+src=["']?(\.\/)?raptor\//.test(fs.readFileSync(path.join(root, file), 'utf8')), `${file} does not name the engine's script`);
}
check(!/loadScript\(/.test(fs.readFileSync(path.join(root, 'wasm', 'web', 'host.js'), 'utf8')), 'host.js loads the engine only through engine-files.js');

// ---- the rules of the packer ----
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'raptor-version-'));
try {
  const source = "// a comment\nexport const ENGINE_BUILD = '';\n";
  check(writeEngineBuild(source, E1) === `// a comment\nexport const ENGINE_BUILD = '${E1}';\n`, "the published engine-build.js names the engine's folder");
  let threw = false;
  try { writeEngineBuild('export const OTHER = 1;\n', E1); } catch { threw = true; }
  check(threw, 'a source without the line is an error (the page would look for its engine at raptor/)');

  const folder = (name, build) => {
    fs.mkdirSync(path.join(scratch, 'site', name), { recursive: true });
    if (build !== undefined) fs.writeFileSync(path.join(scratch, 'site', name, ENGINE_BUILD_FILE), writeEngineBuild(source, build));
    return name;
  };
  const site = path.join(scratch, 'site');
  check(readEngineBuild(path.join(site, folder('v-111111111111', E1))) === E1, "a page's folder tells its engine");
  check(same(keptEngine(site, undefined, E2), []), 'nothing kept: no other engine is kept');
  check(same(keptEngine(site, 'v-111111111111', E2), [E1]), 'the engine that the kept page names is kept');
  check(same(keptEngine(site, 'v-111111111111', E1), []), 'a kept page with the same engine needs no second copy');
  check(same(keptEngine(site, folder('v-222222222222'), E2), FLAT_ENGINE), 'a kept page from before the engine had a folder keeps the files where it asks for them', keptEngine(site, 'v-222222222222', E2).join());
  check(same(FLAT_ENGINE, ['registered', 'shareware']), 'those are raptor/registered/ and raptor/shareware/');

  // ---- the published site ----
  const docs = path.join(root, 'docs');
  const published = JSON.parse(fs.readFileSync(path.join(docs, VERSION_FILE), 'utf8'));
  check(/^[0-9a-f]{12}$/.test(published.engine) && /^[0-9a-f]{12}$/.test(published.site), `docs/${VERSION_FILE} has an engine and a site version (${published.engine}, ${published.site})`);
  const current = `e-${published.engine}`, dir = path.join(docs, 'raptor', current);
  check(fs.existsSync(dir), `the engine is in docs/raptor/${current}/ (if not: node wasm/pack-web.mjs)`);
  check(published.site === siteVersion(docs), 'the site version is that of everything published but version.json (if not: node wasm/pack-web.mjs)', siteVersion(docs));
  check(readEngineBuild(path.join(docs, published.page)) === current, `the page's folder (${published.page}) names it`, readEngineBuild(path.join(docs, published.page)));
  const holds = fs.readdirSync(path.join(docs, 'raptor')).sort();
  const wanted = ['version.json', current, ...keptEngine(docs, published.kept, current)].sort();
  check(same(holds, wanted), `docs/raptor/ holds that engine, the one the kept page needs, and nothing else (${holds.join(', ')})`, `expected ${wanted.join(', ')}`);

  if (fs.existsSync(dir)) {
    check(engineVersion(dir) === published.engine, 'the folder is named after its files', engineVersion(dir));
    check(filesUnder(dir).length === 24, 'and holds the script and the .wasm of the twelve modules', `${filesUnder(dir).length} files`);
    // the name must still be that of the files after git has stored and checked them out: what git would store is what is on disk (the build writes a few CRLF line ends)
    const git = (...args) => spawnSync('git', ['-C', root, 'hash-object', ...args], { encoding: 'utf8' }).stdout.trim();
    const converted = filesUnder(dir).filter((name) => git(`--path=docs/raptor/${current}/${name}`, path.join(dir, name)) !== git('--no-filters', path.join(dir, name)));
    check(!converted.length, 'git keeps the files of the engine byte for byte', `it would change ${converted.length}: ${converted.slice(0, 2).join(' ')}`);
    check(engineFolder(filesUnder(dir).reverse().map((name) => [name, path.join(dir, name)])) === current, 'the packer names a build the same way, in whatever order it finds the files');
    const copy = path.join(scratch, 'engine');
    fs.cpSync(dir, copy, { recursive: true });
    check(engineVersion(copy) === published.engine, 'a copy of the engine has the same version');
    fs.appendFileSync(path.join(copy, 'shareware', '1.2', 'jspi', 'raptor.wasm'), Buffer.from([0]));
    const other = engineVersion(copy);
    check(other !== published.engine, 'a .wasm of another size has another version');
    fs.appendFileSync(path.join(copy, 'shareware', '1.2', 'jspi', 'raptor.js'), ' ');
    check(engineVersion(copy) !== other, 'a script of another size has another version');
  }
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
process.exit(bad ? 1 : 0);
