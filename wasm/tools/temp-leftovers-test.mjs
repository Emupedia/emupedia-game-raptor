// A Chrome that a check starts must leave nothing in the Temp folder: a Chrome with a profile that is new unpacks the extensions that are registered for the Windows user there, and a
// check that kills it after a few seconds leaves 20 to 50 MB behind for every run.  --disable-extensions, --disable-component-update and --disable-background-networking stop it.
// This test reads the scripts of wasm/ (this folder and the one above it):
//   - a script that starts Chrome by itself (chrome.exe, --remote-debugging-port, --user-data-dir) has the three switches;
//   - a script that starts it with Playwright keeps the defaults of Playwright, which have them (ignoreDefaultArgs would drop them);
//   - a script that uses launchChrome of the shell gets them from the shell: the pinned shell (wasm/shell) must have them in lib/chrome.mjs (NO_TEMP_LEFTOVERS).
// The Chrome of the shell itself is run by the shell's tools/chrome-temp-test.mjs, which also looks at the Temp folder.   node wasm/tools/temp-leftovers-test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const self = fileURLToPath(import.meta.url);
const wasm = path.resolve(path.dirname(self), '..');
const SWITCHES = ['--disable-extensions', '--disable-component-update', '--disable-background-networking'];

let failed = false;
const check = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'ok   ' : 'FAIL '} ${name}${detail ? `  (${detail})` : ''}`); };

const scripts = [wasm, path.join(wasm, 'tools'), path.join(wasm, 'test')].filter((d) => fs.existsSync(d))
  .flatMap((d) => fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isFile() && /\.(mjs|js|cjs|ps1|cmd|bat)$/.test(e.name)).map((e) => path.join(d, e.name)))
  .filter((f) => f !== self);
const rel = (f) => path.relative(wasm, f).replace(/\\/g, '/');

let direct = 0, playwright = 0, shared = 0;
for (const f of scripts) {
  const text = fs.readFileSync(f, 'utf8');
  if (/chromium\.launch\(|launchPersistentContext/.test(text)) { playwright++; check(`${rel(f)} starts Chrome with Playwright and keeps its default switches`, !/ignoreDefaultArgs/.test(text)); }
  if (/chrome\.exe|--remote-debugging-port|--user-data-dir/.test(text)) { direct++; check(`${rel(f)} starts Chrome by itself and has the three switches`, SWITCHES.every((s) => text.includes(s))); }
  if (/launchChrome\(/.test(text)) shared++;
}
if (shared) {
  const lib = path.join(wasm, 'shell', 'tools', 'lib', 'chrome.mjs');
  const text = fs.existsSync(lib) ? fs.readFileSync(lib, 'utf8') : '';
  check(`${shared} script(s) use launchChrome of the shell, and the pinned shell has the three switches in it`, SWITCHES.every((s) => text.includes(s)) && /\.\.\.NO_TEMP_LEFTOVERS/.test(text));
}
if (!direct && !playwright && !shared) check('no script of wasm/ starts Chrome', true);
process.exit(failed ? 1 : 0);
