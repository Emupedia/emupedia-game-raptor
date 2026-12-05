#!/usr/bin/env node
// Assembles the static site of the browser build, by default into docs/ at the root of the repository: the folder GitHub Pages serves (Settings, Pages, Deploy from a branch,
// the branch, the /docs folder), so what this writes is what is published.
//
//   node wasm/pack-web.mjs [--versions=1.0,1.1,1.2] [--out=docs]
//
// Needs the builds of both games first, in each version (RAP10, RAP11, RAP12) and each of the two yield flavours:
//   node wasm/build.mjs --version=RAP12R --release --target=web
//   node wasm/build.mjs --version=RAP12R --release --target=web --yield=jspi
//   node wasm/build.mjs --version=RAP12S --release --target=web
//   node wasm/build.mjs --version=RAP12S --release --target=web --yield=jspi
//   (and the same with RAP11R, RAP11S, RAP10R and RAP10S)
//   node wasm/shell/tools/build-depixel.mjs --out=wasm/build/depixel  # the depixelizing worker's module
//
// Result: index.html, host.js, ... and shareware/ at the top, the shell (wasm/shell/web, a git submodule) and the depixelizer in shell/, raptor/<edition>/<version>/jspi/ and
// raptor/<edition>/<version>/asyncify/ below, for the registered and the shareware game in each version.  The page
// picks JSPI when the browser has it and falls back to Asyncify, and the version the player chose (Game, Version).
// Every address in the page is relative, so it works from the root of a site and from a sub-path such as
// https://<owner>.github.io/<repository>/.  No special headers are needed (no SharedArrayBuffer).
//
// Besides the page, four small files are written for the host and for git:
//   404.html        what GitHub Pages sends for an address that does not exist (the game, rather than an error page): index.html with a few lines in its head that find the site's root again,
//                   because Pages serves this file at the address that was asked for, whatever its depth, and the page's relative addresses would start in the wrong folder.  A copy and not
//                   a symbolic link: a link needs a privilege on Windows, git on Windows may check it out as a text file, and Pages' packaging of the folder may not follow it
//   .nojekyll       GitHub Pages runs Jekyll on a folder unless this is there, which would ignore names that start with an underscore and rewrite nothing else we need
//   .gitattributes  the shareware package must stay byte for byte (see below): no line-ending conversion or diffing; and no diffing of the generated modules
//   CNAME           only kept if the folder had one (Pages writes it when a custom domain is set): the packer replaces the folder's contents and would otherwise delete it
//
// Game data: shareware/ is Apogee's shareware package, unmodified, which its VENDOR.DOC allows to be
// passed around online as long as every file of it is included and unchanged (it is copied byte for
// byte).  There is no registered data: each visitor supplies their own copy of the full game, which
// stays in their browser.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const opt = (name, dflt) => {
  const a = process.argv.slice(2).find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};
const EDITIONS = { registered: 'R', shareware: 'S' };
const VERSIONS = opt('versions', '1.0,1.1,1.2').split(',').filter(Boolean);
const out = path.resolve(opt('out', path.join(root, 'docs')));

// The folder is emptied before it is written, so it must be one this script may empty: not the repository, not the folder of the sources, not a parent of them.
const inside = (a, b) => { const r = path.relative(a, b); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
if (inside(out, root) || inside(out, here) || inside(out, path.join(here, 'web')) || path.dirname(out) === out) {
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
        const from = path.join(here, 'build', tag, f);
        if (!fs.existsSync(from)) {
          console.error(`missing ${from}: build it first (see the header of this script)`);
          process.exit(1);
        }
        modules.push([from, path.join('raptor', edition, version, variant, f)]);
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
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

fs.cpSync(path.join(here, 'web'), out, { recursive: true });
fs.cpSync(shell, path.join(out, 'shell'), { recursive: true });
for (const [from, to] of modules) {
  fs.mkdirSync(path.dirname(path.join(out, to)), { recursive: true });
  fs.copyFileSync(from, path.join(out, to));
}
fs.copyFileSync(depixel, path.join(out, 'shell', 'depixel.js'));       // next to depixel-worker.js, which loads it

// 404.html: index.html with the lines that find the site's root put first in its head.  They walk up from the address that was asked for until a folder that holds host.js answers (a
// synchronous request on purpose: the <base> has to be there before the page's own addresses are read) and make that folder the base of every relative address.
const indexHtml = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
const charset = '<meta charset="utf-8">';
if (!indexHtml.includes(charset)) throw new Error('index.html has no <meta charset="utf-8"> to put the lines of 404.html after');
const rootFinder = `<script>
    // 404.html: the host serves this page at the address that was asked for, so find the folder of the site (the one with host.js) and start every relative address there
    (function () {
      var dir = location.pathname.slice(0, location.pathname.lastIndexOf('/') + 1);
      for (;;) {
        var found = false;
        try { var x = new XMLHttpRequest(); x.open('HEAD', dir + 'host.js', false); x.send(); found = x.status === 200; } catch (e) { /* not reachable: try the folder above */ }
        if (found || dir.length <= 1) break;
        dir = dir.slice(0, dir.lastIndexOf('/', dir.length - 2) + 1);
      }
      document.write('<base href="' + dir + '">');
    })();
  </script>`;
fs.writeFileSync(path.join(out, '404.html'), indexHtml.replace(charset, `${charset}\n  ${rootFinder}`));

fs.writeFileSync(path.join(out, '.nojekyll'), '');
fs.writeFileSync(path.join(out, '.gitattributes'), [
  '# Byte-exact: Apogee requires the shareware package to be distributed without modification',
  '# (VENDOR.DOC, 3.A.1), so no line-ending conversion or diffing of these files.',
  'shareware/** -text -diff',
  '# Generated by Emscripten (wasm/pack-web.mjs copies them from wasm/build/): not for reading as a diff.',
  'raptor/** -diff',
  '',
].join('\n'));
if (keepCname) fs.writeFileSync(cname, keepCname);

let files = 0, bytes = 0;
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else { files++; bytes += fs.statSync(p).size; } } };
walk(out);
console.log(`wrote ${out}: ${files} files, ${(bytes / 1048576).toFixed(1)} MiB, ${modules.length / 2} modules`);
