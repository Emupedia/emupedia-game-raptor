#!/usr/bin/env node
// Local development server for the browser build.
//
//   node wasm/serve.mjs [--port=8123] [--base=RAP12R-rel] [--shareware-base=RAP12S-rel] [--game=<folder with FILE0000.GLB>]
//
// Serves wasm/web/ at / (with the shareware package from web/shareware/ at /shareware/), the
// wasm builds (build.mjs --target=web, with and without --yield=jspi) of the registered and the
// shareware game at /raptor/registered|shareware/jspi|asyncify/, and, if there is a game
// folder (--game, RAPTOR_GAME_DIR, or a copy in wasm/gamedata/), your own game files
// read-only at /game/, which the page loads by itself when the browser holds no
// game data yet (add ?manual to get the file picker instead).  A SoundFont.sf2 in that
// folder is offered as well, for the page's SoundFont music choice.  It only listens on
// 127.0.0.1.  Do not use it to host the game for other people: the game data is
// not ours to distribute; a deployed page asks each visitor for their own copy.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const a = args.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};
const port = Number(opt('port', '8123'));
const base = opt('base', 'RAP12R-rel');       // build tag without the -web suffix (registered game)
const swBase = opt('shareware-base', 'RAP12S-rel');   // the same for the shareware game
const EDITIONS = { registered: base, shareware: swBase };
// raptor/<edition>/<variant>/: asyncify and jspi are the two builds of that edition; any other
// variant name is read as a build tag under wasm/build/ (?build=<tag> on the page)
const tagFor = (edition, variant) => (variant === 'asyncify' ? `${EDITIONS[edition]}-web`
  : variant === 'jspi' ? `${EDITIONS[edition]}-web-jspi` : variant);
// Game files: --game=, else RAPTOR_GAME_DIR, else wasm/gamedata/ (a gitignored copy for local testing)
const localCopy = path.join(here, 'gamedata');
const gameDir = opt('game', process.env.RAPTOR_GAME_DIR
  || (fs.existsSync(path.join(localCopy, 'FILE0000.GLB')) ? localCopy : ''));
const webDir = path.join(here, 'web');

const GAME_FILE = /^(FILE\d{4}\.GLB|SETUP\.INI|FILE_ID\.DIZ|CHAR\d{4}\.FIL)$/i;
const SOUNDFONT = /^SoundFont\.sf2$/i;     // served too, but not listed: the page asks for it by name
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
};

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

function sendFile(res, file) {
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'not found');
    send(res, 200, data, TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream');
  });
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = decodeURIComponent(url.pathname);

  if (p === '/game/index.json') {
    if (!gameDir || !fs.existsSync(gameDir)) return send(res, 404, '[]', 'application/json');
    const names = fs.readdirSync(gameDir).filter((n) => GAME_FILE.test(n));
    return send(res, 200, JSON.stringify(names), 'application/json');
  }
  let m;
  if ((m = /^\/game\/([^/\\]+)$/.exec(p)) && (GAME_FILE.test(m[1]) || SOUNDFONT.test(m[1])) && gameDir) return sendFile(res, path.join(gameDir, m[1]));
  if ((m = /^\/raptor\/(registered|shareware)\/([\w.-]+)\/(raptor\.js|raptor\.wasm)$/.exec(p))) {
    return sendFile(res, path.join(here, 'build', tagFor(m[1], m[2]), m[3]));
  }
  // the module of the depixelizing worker (web/depixel-worker.js loads it; node wasm/build-depixel.mjs makes it)
  if (p === '/depixel.js') return sendFile(res, path.join(here, 'build', 'depixel', 'depixel.js'));
  // the shareware package that ships with the page (web/shareware/, Apogee's files as released)
  if ((m = /^\/shareware\/([\w.-]+)$/.exec(p)) && fs.existsSync(path.join(webDir, 'shareware', m[1]))) {
    return sendFile(res, path.join(webDir, 'shareware', m[1]));
  }

  // the keys that How to play draws (web/keys/, the keyboard set of ssf2hd)
  if ((m = /^\/keys\/([\w-]+\.svg)$/.exec(p)) && fs.existsSync(path.join(webDir, 'keys', m[1]))) return sendFile(res, path.join(webDir, 'keys', m[1]));

  // static page files: a flat directory, no traversal possible
  const name = p === '/' ? 'index.html' : p.slice(1);
  if (/^[\w.-]+$/.test(name) && fs.existsSync(path.join(webDir, name))) return sendFile(res, path.join(webDir, name));
  send(res, 404, 'not found');
}).listen(port, '127.0.0.1', () => {
  console.log(`Raptor web builds ${Object.keys(EDITIONS).flatMap((e) => ['asyncify', 'jspi'].map((v) => tagFor(e, v))).join(', ')} at http://127.0.0.1:${port}/`);
  console.log(gameDir ? `game data: ${gameDir} (served read-only at /game/)` : 'no game folder given: the page will ask for one');
});
