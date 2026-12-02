#!/usr/bin/env node
// Assembles a deployable static copy of the browser build.
//
//   node wasm/pack-web.mjs [--base=RAP12R-rel] [--shareware-base=RAP12S-rel] [--out=wasm/dist]
//
// Needs the builds of both games first (each in its two yield flavours):
//   node wasm/build.mjs --version=RAP12R --release --target=web
//   node wasm/build.mjs --version=RAP12R --release --target=web --yield=jspi
//   node wasm/build.mjs --version=RAP12S --release --target=web
//   node wasm/build.mjs --version=RAP12S --release --target=web --yield=jspi
//   node wasm/build-depixel.mjs                                       # the depixelizing worker's module
//
// Result: index.html, host.js, ..., depixel.js and shareware/ at the top, raptor/<edition>/jspi/ and
// raptor/<edition>/asyncify/ below, for the registered and the shareware game.  The page picks JSPI
// when the browser has it and falls back to Asyncify.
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
const EDITIONS = { registered: opt('base', 'RAP12R-rel'), shareware: opt('shareware-base', 'RAP12S-rel') };
const out = path.resolve(opt('out', path.join(here, 'dist')));

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

fs.cpSync(path.join(here, 'web'), out, { recursive: true });

for (const [edition, base] of Object.entries(EDITIONS)) {
  for (const [variant, tag] of [['asyncify', `${base}-web`], ['jspi', `${base}-web-jspi`]]) {
    const dir = path.join(here, 'build', tag);
    fs.mkdirSync(path.join(out, 'raptor', edition, variant), { recursive: true });
    for (const f of ['raptor.js', 'raptor.wasm']) {
      if (!fs.existsSync(path.join(dir, f))) {
        console.error(`missing ${path.join(dir, f)}: build it first (see the header of this script)`);
        process.exit(1);
      }
      fs.copyFileSync(path.join(dir, f), path.join(out, 'raptor', edition, variant, f));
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
