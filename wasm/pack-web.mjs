#!/usr/bin/env node
// Assembles the static site of the browser build, by default into docs/ at the root of the repository: the folder GitHub Pages serves (Settings, Pages, Deploy from a branch,
// the branch, the /docs folder), so what this writes is what is published.
//
//   node wasm/pack-web.mjs [--versions=1.0,1.1,1.2] [--out=docs] [--keep-root-pages] [--web=<the page's sources, for a test>] [--builds=<the engine builds, for a test>]
//
// Needs the builds of both games first, in each version (RAP10, RAP11, RAP12) and each of the two yield flavours:
//   node wasm/build.mjs --version=RAP12R --release --target=web
//   node wasm/build.mjs --version=RAP12R --release --target=web --yield=jspi
//   node wasm/build.mjs --version=RAP12S --release --target=web
//   node wasm/build.mjs --version=RAP12S --release --target=web --yield=jspi
//   (and the same with RAP11R, RAP11S, RAP10R and RAP10S)
//   node wasm/shell/tools/build-depixel.mjs --out=wasm/build/depixel  # the depixelizing worker's module
//
// Result: index.html, 404.html, the icons and shareware/ and soundfonts/ at the top; the page's own scripts, raptor.css, the shell (wasm/shell/web, a git submodule) and the depixelizer
// in shell/ in one folder v-<hash of its files>/ (wasm/page-version.mjs: index.html and 404.html are the only files that name it, and the folder of the publish before is kept, nothing older);
// the engine in raptor/e-<hash of its files>/ (wasm/engine-version.mjs: the page's folder names it, and the one that the kept page folder names is kept), with
// <edition>/<version>/jspi/ and <edition>/<version>/asyncify/ below, for the registered and the shareware game in each version.  The page
// picks JSPI when the browser has it and falls back to Asyncify, and the version the player chose (Game, Version).
// Every address in the page is relative, so it works from the root of a site and from a sub-path such as
// https://<owner>.github.io/<repository>/.  No special headers are needed (no SharedArrayBuffer).
//
// Besides the page, four small files are written for the host and for git:
//   404.html        what GitHub Pages sends for an address that does not exist (the game, rather than an error page): index.html with a few lines in its head that find the site's root again
//                   and put its address in the address bar (wasm/not-found.mjs), because Pages serves this file at the address that was asked for, whatever its depth, and the page's relative
//                   addresses would start in the wrong folder.  A copy and not a symbolic link: a link needs a privilege on Windows, git on Windows may check it out as a text file, and Pages'
//                   packaging of the folder may not follow it
//   .nojekyll       GitHub Pages runs Jekyll on a folder unless this is there, which would ignore names that start with an underscore and rewrite nothing else we need
//   .gitattributes  the shareware package (see below) and the engine (its folder is named after a hash of its files) must stay byte for byte: no line-ending conversion or diffing
//   CNAME           only kept if the folder had one (Pages writes it when a custom domain is set): the packer replaces the folder's contents and would otherwise delete it
// and raptor/version.json, {"engine": ..., "site": ...}: short hashes of the engine (its folder is raptor/e-<engine>/) and of everything published.  It also names the page's folder ("page")
// and the one that is kept ("kept"): the packer reads them from the folder it is about to empty.  The page does not ask for it.
//
// --keep-root-pages is for the one publish that introduces the folder: it keeps the scripts, raptor.css and shell/ at the root as they were (an index.html that a browser or the CDN kept still
// names them there); the next publish is made without it and they go.
//
// Game data: shareware/ is Apogee's shareware package, unmodified, which its VENDOR.DOC allows to be
// passed around online as long as every file of it is included and unchanged (it is copied byte for
// byte).  There is no registered data: each visitor supplies their own copy of the full game, which
// stays in their browser.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { notFoundPage } from './not-found.mjs';
import { versions, engineFolder, writeEngineBuild, keptEngine, VERSION_FILE, ENGINE_BUILD_FILE } from './engine-version.mjs';
import { ROOT_FILES, ROOT_FOLDERS, pageSources, pageFolder, rewriteIndex, readPrior, keptFolder } from './page-version.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const opt = (name, dflt) => {
  const a = process.argv.slice(2).find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};
const EDITIONS = { registered: 'R', shareware: 'S' };
const VERSIONS = opt('versions', '1.0,1.1,1.2').split(',').filter(Boolean);
const out = path.resolve(opt('out', path.join(root, 'docs')));
const web = path.resolve(opt('web', path.join(here, 'web')));       // (the page's sources: another folder only for a test that publishes twice)
const builds = path.resolve(opt('builds', path.join(here, 'build'))); // (the engine builds: the same)
const keepRootPages = process.argv.includes('--keep-root-pages');

// The folder is emptied before it is written, so it must be one this script may empty: not the repository, not the folder of the sources, not a parent of them.
const inside = (a, b) => { const r = path.relative(a, b); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
if (inside(out, root) || inside(out, here) || inside(out, path.join(here, 'web')) || inside(out, web) || inside(out, builds) || path.dirname(out) === out) {
  console.error(`refusing to empty ${out}: it is, or holds, the sources`);
  process.exit(2);
}

// everything that goes in, found (and checked) before anything is deleted
const modules = [];
for (const [edition, letter] of Object.entries(EDITIONS)) {
  for (const version of VERSIONS) {
    const base = `RAP${version.replace('.', '')}${letter}-rel`;
    for (const [variant, tag] of [['asyncify', `${base}-web`], ['jspi', `${base}-web-jspi`]]) {
      for (const f of ['raptor.js', 'raptor.wasm']) {
        const from = path.join(builds, tag, f);
        if (!fs.existsSync(from)) {
          console.error(`missing ${from}: build it first (see the header of this script)`);
          process.exit(1);
        }
        modules.push([from, `${edition}/${version}/${variant}/${f}`]);          // (below the engine's folder, raptor/e-<hash>/)
      }
    }
  }
}
const depixel = path.join(here, 'build', 'depixel', 'depixel.js');
if (!fs.existsSync(depixel)) {
  console.error(`missing ${depixel}: node wasm/shell/tools/build-depixel.mjs --out=wasm/build/depixel`);
  process.exit(1);
}
const shell = path.join(here, 'shell', 'web');
if (!fs.existsSync(path.join(shell, 'shell.js'))) {
  console.error(`missing ${shell}: get the submodule with  git submodule update --init`);
  process.exit(1);
}

const cname = path.join(out, 'CNAME');
const keepCname = fs.existsSync(cname) ? fs.readFileSync(cname) : null;

// The engine's folder (wasm/engine-version.mjs) is named after its files, and the page's folder names it, in engine-build.js.
const engine = engineFolder(modules.map(([from, name]) => [name, from]));

// The page's folder (wasm/page-version.mjs): everything the page runs, under a name that is a hash of it.  The publish before keeps its folder, nothing older does.
const sources = pageSources(web, shell, depixel);
const written = new Map([[ENGINE_BUILD_FILE, writeEngineBuild(fs.readFileSync(sources.get(ENGINE_BUILD_FILE), 'utf8'), engine)]]);
const page = pageFolder(sources, written);
const prior = readPrior(out);
const wantKept = keptFolder(prior, page);
let kept;
// what has to outlive the emptying of the folder is put aside first (and thrown away at the end, whatever happens)
const aside = fs.mkdtempSync(path.join(os.tmpdir(), 'raptor-pack-'));
try {
  for (const name of new Set([prior?.page, prior?.kept].filter(Boolean))) if (fs.existsSync(path.join(out, name))) fs.cpSync(path.join(out, name), path.join(aside, name), { recursive: true });
  // and the engine that the kept page folder asks for, when it is not the current one
  const otherEngine = wantKept && wantKept !== page && fs.existsSync(path.join(aside, wantKept)) ? keptEngine(aside, wantKept, engine) : [];
  for (const name of otherEngine) {
    const from = path.join(out, 'raptor', name);
    if (fs.existsSync(from)) fs.cpSync(from, path.join(aside, 'engine', name), { recursive: true });
    else console.error(`note: raptor/${name} of the publish before is not there to keep`);
  }
  // --keep-root-pages: the publish that introduces the folders keeps the scripts, the style sheet and the shell where the layout before this one had them (at the root), as they were, so that an
  // index.html that a browser or the CDN kept still finds them; the publish after it is made without the flag and they go
  if (keepRootPages && fs.existsSync(out)) {
    for (const e of fs.readdirSync(out, { withFileTypes: true })) {
      if ((e.isFile() && /\.(js|css)$/.test(e.name)) || (e.isDirectory() && e.name === 'shell')) fs.cpSync(path.join(out, e.name), path.join(aside, 'root', e.name), { recursive: true });
    }
  }
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });

  for (const name of ROOT_FILES.filter((n) => n !== 'index.html')) fs.copyFileSync(path.join(web, name), path.join(out, name));
  for (const name of ROOT_FOLDERS) fs.cpSync(path.join(web, name), path.join(out, name), { recursive: true });
  for (const [name, from] of sources) {
    const to = path.join(out, page, name);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (written.has(name)) fs.writeFileSync(to, written.get(name)); else fs.copyFileSync(from, to);
  }
  if (wantKept && wantKept !== page && fs.existsSync(path.join(aside, wantKept))) {
    fs.cpSync(path.join(aside, wantKept), path.join(out, wantKept), { recursive: true });
    kept = wantKept;
  } else if (wantKept) {
    console.error(`note: the folder ${wantKept} of the publish before is not there to keep`);
  }
  if (fs.existsSync(path.join(aside, 'root'))) fs.cpSync(path.join(aside, 'root'), out, { recursive: true });
  if (fs.existsSync(path.join(aside, 'engine'))) fs.cpSync(path.join(aside, 'engine'), path.join(out, 'raptor'), { recursive: true });
} finally {
  fs.rmSync(aside, { recursive: true, force: true });
}
for (const [from, name] of modules) {
  const to = path.join(out, 'raptor', engine, name);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

// index.html names the folder (the three addresses that moved into it), and 404.html is index.html with the lines that find the site's root put first in its head (wasm/not-found.mjs): they walk
// up from the address that was asked for until a folder answers for favicon.ico, which stays at the root of the site
const index = rewriteIndex(fs.readFileSync(path.join(web, 'index.html'), 'utf8'), page);
fs.writeFileSync(path.join(out, 'index.html'), index);
fs.writeFileSync(path.join(out, '404.html'), notFoundPage(index, 'favicon.ico'));

fs.writeFileSync(path.join(out, '.nojekyll'), '');
fs.writeFileSync(path.join(out, '.gitattributes'), [
  '# Byte-exact: Apogee requires the shareware package to be distributed without modification',
  '# (VENDOR.DOC, 3.A.1), so no line-ending conversion or diffing of these files.',
  'shareware/** -text -diff',
  '# Generated by Emscripten (wasm/pack-web.mjs copies them from wasm/build/): not for reading as a diff.  Byte-exact too: the engine\'s folder is named after a hash of its files',
  '# (wasm/engine-version.mjs), and the build writes a few CRLF line ends that git would otherwise store as LF.',
  'raptor/** -text -diff',
  '',
].join('\n'));
if (keepCname) fs.writeFileSync(cname, keepCname);

// raptor/version.json: the version of the engine and of the whole site (see wasm/engine-version.mjs), and the folder of the page and the one that is kept (wasm/page-version.mjs).
// Written last: the site's version is that of everything else.
fs.writeFileSync(path.join(out, VERSION_FILE), `${JSON.stringify({ ...versions(out, engine), page, ...(kept ? { kept } : {}) })}\n`);

let files = 0, bytes = 0;
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else { files++; bytes += fs.statSync(p).size; } } };
walk(out);
console.log(`wrote ${out}: ${files} files, ${(bytes / 1048576).toFixed(1)} MiB, ${modules.length / 2} modules in raptor/${engine}; the page is in ${page}${kept ? `, ${kept} is kept` : `, nothing is kept`}${keepRootPages ? ', the pages at the root are kept' : ''}`);
