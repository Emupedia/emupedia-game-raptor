// The page's own scripts are published in a folder of their own, v-<hash of its files>/, and only index.html and 404.html name it (wasm/page-version.mjs), so that a visitor cannot get two builds
// of the page's scripts from a CDN that keeps a .js file for ten minutes.  This test looks at the rules (with made-up folders) and at the published site (docs/):
//   - which folder the publish keeps: the one before it, nothing older;
//   - index.html and 404.html name the folder for the three addresses that moved, and for nothing else of the page;
//   - raptor/version.json names the folder and the kept one, both are there, and no other v-* folder is;
//   - the folder's name is the hash of its files, and the files are the files of the sources;
//   - every address that the scripts of the folder build from their own place (import, new URL(..., import.meta.url), importScripts) lands on a file of the folder;
//   - what is asked for from the page's address (the data folders, the icons, raptor/version.json) is at the root.
//   node wasm/tools/page-version-test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const { keptFolder, rewriteIndex, readPrior, pageSources, pageFolder, filesBelow, MOVED, PAGE_FOLDER, ROOT_FILES, ROOT_FOLDERS } = await import(pathToFileURL(path.join(here, '..', 'page-version.mjs')).href);
const { writeEngineBuild, ENGINE_BUILD_FILE } = await import(pathToFileURL(path.join(here, '..', 'engine-version.mjs')).href);

let bad = 0;
const check = (ok, text, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}${detail && !ok ? `  (${detail})` : ''}`); if (!ok) bad++; };
const A = 'v-aaaaaaaaaaaa', B = 'v-bbbbbbbbbbbb', C = 'v-cccccccccccc';

// ---- the rules ----
check(keptFolder(null, A) === undefined, 'the first publish with a folder keeps nothing');
check(keptFolder({ page: A }, B) === A, 'a publish with another page keeps the folder of the one before');
check(keptFolder({ page: B, kept: A }, C) === B, 'and not the one before that: a third publish drops the oldest folder');
check(keptFolder({ page: B, kept: A }, B) === A, 'a publish whose page did not change keeps what was kept (the folder is the same)');
check(keptFolder({ page: A }, A) === undefined, 'a page that did not change and had nothing kept keeps nothing');

const INDEX = '<link rel="stylesheet" href="shell/style.css">\n<link rel="stylesheet" href="raptor.css">\n<script type="module" src="host.js"></script>\n';
const moved = rewriteIndex(INDEX, A);
check(moved === `<link rel="stylesheet" href="${A}/shell/style.css">\n<link rel="stylesheet" href="${A}/raptor.css">\n<script type="module" src="${A}/host.js"></script>\n`, 'index.html gets the folder in front of the three addresses that moved');
for (const address of MOVED) {
  let threw = false;
  try { rewriteIndex(INDEX.replace(address, ''), A); } catch { threw = true; }
  check(threw, `an index.html without ${address} is an error (the packer would publish a page without its script)`);
  threw = false;
  try { rewriteIndex(INDEX + address, A); } catch { threw = true; }
  check(threw, `and so is one that has it twice`);
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'raptor-page-'));
try {
  const web = path.join(scratch, 'web'), shell = path.join(scratch, 'shell');
  fs.mkdirSync(path.join(web, 'shareware'), { recursive: true });
  fs.mkdirSync(path.join(shell, 'sub'), { recursive: true });
  for (const [file, text] of [[path.join(web, 'index.html'), 'x'], [path.join(web, 'favicon.ico'), 'x'], [path.join(web, 'host.js'), 'host'], [path.join(web, 'raptor.css'), 'css'], [path.join(shell, 'a.js'), 'a'], [path.join(shell, 'sub', 'b.js'), 'b'], [path.join(scratch, 'depixel.js'), 'd']]) fs.writeFileSync(file, text);
  const sources = pageSources(web, shell, path.join(scratch, 'depixel.js'));
  check(JSON.stringify([...sources.keys()]) === JSON.stringify(['host.js', 'raptor.css', 'shell/a.js', 'shell/depixel.js', 'shell/sub/b.js']), 'the page is the web folder but what stays at the root, and the shell below shell/', [...sources.keys()].join(' '));
  const one = pageFolder(sources);
  check(PAGE_FOLDER.test(one) && pageFolder(pageSources(web, shell, path.join(scratch, 'depixel.js'))) === one, `the folder's name is a hash of the files, the same every time (${one})`);
  fs.appendFileSync(path.join(shell, 'sub', 'b.js'), ' ');
  check(pageFolder(pageSources(web, shell, path.join(scratch, 'depixel.js'))) !== one, 'another byte in any file, the shell\'s too, is another name');
  const now = pageSources(web, shell, path.join(scratch, 'depixel.js'));
  check(pageFolder(now, new Map([['host.js', 'written by the packer']])) !== pageFolder(now), 'a file that the packer writes itself counts with what is written (another engine is another page folder)');
  fs.mkdirSync(path.join(web, 'unknown'));
  let threw = false;
  try { pageSources(web, shell, path.join(scratch, 'depixel.js')); } catch (e) { threw = /neither at the root/.test(e.message); }
  check(threw, 'a new folder in the web folder is an error until it is said where it goes');
  const site = path.join(scratch, 'site');
  fs.mkdirSync(path.join(site, 'raptor'), { recursive: true });
  fs.writeFileSync(path.join(site, 'raptor', 'version.json'), JSON.stringify({ engine: 'x', page: A, kept: B }));
  check(JSON.stringify(readPrior(site)) === JSON.stringify({ page: A, kept: B }), 'raptor/version.json of a published site tells the page and the kept folder');
  fs.writeFileSync(path.join(site, 'raptor', 'version.json'), JSON.stringify({ engine: 'x', site: 'y' }));
  check(readPrior(site) === null && readPrior(path.join(scratch, 'nothing')) === null, 'a site from before the folders, or none, has no page');
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}

// ---- the published site ----
const docs = path.join(root, 'docs');
const published = JSON.parse(fs.readFileSync(path.join(docs, 'raptor', 'version.json'), 'utf8'));
check(PAGE_FOLDER.test(published.page ?? ''), `docs/raptor/version.json names the page's folder (${published.page})`);
const folders = fs.readdirSync(docs, { withFileTypes: true }).filter((e) => e.isDirectory() && PAGE_FOLDER.test(e.name)).map((e) => e.name).sort();
const expected = [published.page, published.kept].filter(Boolean).sort();
check(JSON.stringify(folders) === JSON.stringify(expected), `the folders of docs/ are the page's and the kept one and no other (${folders.join(', ')})`, `expected ${expected.join(', ')}`);

if (published.page && fs.existsSync(path.join(docs, published.page))) {
  const folder = path.join(docs, published.page);
  const files = filesBelow(folder);
  const web = path.join(root, 'wasm', 'web'), shell = path.join(root, 'wasm', 'shell', 'web'), depixel = path.join(root, 'wasm', 'build', 'depixel', 'depixel.js');
  if (fs.existsSync(shell) && fs.existsSync(depixel)) {
    const sources = pageSources(web, shell, depixel);
    const written = new Map(sources.has(ENGINE_BUILD_FILE) ? [[ENGINE_BUILD_FILE, writeEngineBuild(fs.readFileSync(sources.get(ENGINE_BUILD_FILE), 'utf8'), `e-${published.engine}`)]] : []);
    check(pageFolder(sources, written) === published.page, 'the folder is the one that the sources and the engine\'s name make (if not: node wasm/pack-web.mjs)', pageFolder(sources, written));
    check(JSON.stringify(files.map(([name]) => name)) === JSON.stringify([...sources.keys()]), 'and it holds the files of the sources and no other');
  }

  for (const name of ['index.html', '404.html']) {
    const text = fs.readFileSync(path.join(docs, name), 'utf8');
    check(MOVED.every((address) => text.includes(address.replace('"', `"${published.page}/`))), `${name} names the folder for the style sheets and the script`);
    check(!/(href|src)="(shell\/|raptor\.css|host\.js)/.test(text), `${name} names none of them at the root`);
  }

  // what the scripts build from their own place must land inside the folder
  const names = new Set(files.map(([name]) => name));
  const found = [];
  for (const [name, file] of files) {
    if (!name.endsWith('.js') || name === 'shell/depixel.js' || name.startsWith('shell/vendor/')) continue;
    const text = fs.readFileSync(file, 'utf8');
    for (const re of [/\bfrom\s*['"]([^'"]+)['"]/g, /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g, /\bimport\s*['"]([^'"]+)['"]/g, /new URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url/g, /importScripts\(\s*['"]([^'"]+)['"]/g]) {
      for (const m of text.matchAll(re)) found.push([name, m[1], re.source.startsWith('importScripts') || re.source.startsWith('new URL')]);
    }
  }
  const lost = [];
  for (const [from, target, relativeByNature] of found) {
    if (/^(https?:|data:|blob:)/.test(target)) continue;
    if (!relativeByNature && !target.startsWith('.')) continue;       // (a bare name in an import would be a package: there are none)
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(from), target));
    if (!names.has(resolved)) lost.push(`${from} -> ${target}`);
  }
  check(found.length > 20 && !lost.length, `every import, new URL(..., import.meta.url) and importScripts of the folder's scripts lands on a file of the folder (${found.length} looked at)`, lost.slice(0, 6).join('; '));

  // what stays at the root
  for (const file of [...ROOT_FILES, '404.html', 'raptor/version.json', 'shareware/VENDOR.DOC', 'soundfonts/TimGM6mb.sf2']) check(fs.existsSync(path.join(docs, file)), `docs/${file} is at the root`);
  for (const folderName of ROOT_FOLDERS) check(fs.statSync(path.join(docs, folderName)).isDirectory(), `docs/${folderName}/ is at the root`);
} else {
  check(false, `the page's folder is there (${published.page})`);
}
process.exit(bad ? 1 : 0);
