#!/usr/bin/env node
// Assembles a deployable static copy of the browser build.
//
//   node wasm/pack-web.mjs [--versions=1.0,1.1,1.2] [--out=wasm/dist]
//
// Needs the builds of both games first, in each version (RAP10, RAP11, RAP12) and each of the two yield flavours:
//   node wasm/build.mjs --version=RAP12R --release --target=web
//   node wasm/build.mjs --version=RAP12R --release --target=web --yield=jspi
//   node wasm/build.mjs --version=RAP12S --release --target=web
//   node wasm/build.mjs --version=RAP12S --release --target=web --yield=jspi
//   (and the same with RAP11R, RAP11S, RAP10R and RAP10S)
//   node wasm/build-depixel.mjs                                       # the depixelizing worker's module
//
// Result: index.html, host.js, ..., depixel.js and shareware/ at the top, raptor/<edition>/<version>/jspi/ and
// raptor/<edition>/<version>/asyncify/ below, for the registered and the shareware game in each version.  The page
// picks JSPI when the browser has it and falls back to Asyncify, and the version the player chose (Game, Version).
//
// Game data: shareware/ is Apogee's shareware package, unmodified, which its VENDOR.DOC allows to be
// passed around online as long as every file of it is included and unchanged (it is copied byte for
// byte).  There is no registered data: each visitor supplies their own copy of the full game, which
// stays in their browser.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const opt = (name, dflt) => {
  const a = process.argv.slice(2).find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};
const EDITIONS = { registered: 'R', shareware: 'S' };
const VERSIONS = opt('versions', '1.0,1.1,1.2').split(',').filter(Boolean);
const out = path.resolve(opt('out', path.join(here, 'dist')));

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

fs.cpSync(path.join(here, 'web'), out, { recursive: true });

for (const [edition, letter] of Object.entries(EDITIONS)) {
  for (const version of VERSIONS) {
    const base = `RAP${version.replace('.', '')}${letter}-rel`;
    for (const [variant, tag] of [['asyncify', `${base}-web`], ['jspi', `${base}-web-jspi`]]) {
      const dir = path.join(here, 'build', tag);
      fs.mkdirSync(path.join(out, 'raptor', edition, version, variant), { recursive: true });
      for (const f of ['raptor.js', 'raptor.wasm']) {
        if (!fs.existsSync(path.join(dir, f))) {
          console.error(`missing ${path.join(dir, f)}: build it first (see the header of this script)`);
          process.exit(1);
        }
        fs.copyFileSync(path.join(dir, f), path.join(out, 'raptor', edition, version, variant, f));
      }
    }
  }
}
const depixel = path.join(here, 'build', 'depixel', 'depixel.js');
if (!fs.existsSync(depixel)) {
  console.error(`missing ${depixel}: node wasm/build-depixel.mjs`);
  process.exit(1);
}
fs.copyFileSync(depixel, path.join(out, 'depixel.js'));
console.log(`wrote ${out}`);
