// Locates the Emscripten SDK (EMSDK env var, default C:\emsdk) and prepares the
// environment its compiler needs.  Shared by build.mjs and the audio tools.

import fs from 'node:fs';
import path from 'node:path';

export const emsdk = process.env.EMSDK || 'C:/emsdk';

const sub = (d) => (fs.existsSync(d) ? fs.readdirSync(d).map((n) => path.join(d, n)) : []);
const extraPath = [
  emsdk,
  path.join(emsdk, 'upstream/emscripten'),
  path.join(emsdk, 'upstream/bin'),
  ...sub(path.join(emsdk, 'node')).map((d) => path.join(d, 'bin')),
  ...sub(path.join(emsdk, 'python')),
];

export const env = {
  ...process.env,
  EM_CONFIG: process.env.EM_CONFIG || path.join(emsdk, '.emscripten'),
  PATH: [...extraPath, process.env.PATH].join(path.delimiter),
};

export const emcc = path.join(emsdk, 'upstream/emscripten', process.platform === 'win32' ? 'emcc.exe' : 'emcc');

if (!fs.existsSync(emcc)) {
  console.error(`emcc not found at ${emcc} (set EMSDK)`);
  process.exit(2);
}
