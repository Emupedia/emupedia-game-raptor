#!/usr/bin/env node
// Assembles a deployable static copy of the browser build.
//
//   node wasm/pack-web.mjs [--base=RAP12R-rel] [--out=wasm/dist]
//
// Needs both builds first:
//   node wasm/build.mjs --version=RAP12R --release --target=web
//   node wasm/build.mjs --version=RAP12R --release --target=web --yield=jspi
//
// Result: index.html, host.js, ... at the top, raptor/jspi/ and raptor/asyncify/
// below.  The page picks JSPI when the browser has it and falls back to
// Asyncify.  The folder contains no game data: each visitor supplies their own
// copy of Raptor, which stays in their browser.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const opt = (name, dflt) => {
  const a = process.argv.slice(2).find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};
const base = opt('base', 'RAP12R-rel');
const out = path.resolve(opt('out', path.join(here, 'dist')));

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

for (const f of fs.readdirSync(path.join(here, 'web'))) fs.copyFileSync(path.join(here, 'web', f), path.join(out, f));

for (const [variant, tag] of [['asyncify', `${base}-web`], ['jspi', `${base}-web-jspi`]]) {
  const dir = path.join(here, 'build', tag);
  fs.mkdirSync(path.join(out, 'raptor', variant), { recursive: true });
  for (const f of ['raptor.js', 'raptor.wasm']) {
    if (!fs.existsSync(path.join(dir, f))) {
      console.error(`missing ${path.join(dir, f)}: build it first (see the header of this script)`);
      process.exit(1);
    }
    fs.copyFileSync(path.join(dir, f), path.join(out, 'raptor', variant, f));
  }
}
console.log(`wrote ${out}`);
