#!/usr/bin/env node
// Local development server for the browser build.
//
//   node wasm/serve.mjs [--port=8123] [--base=RAP12R-rel] [--game=<folder with FILE0000.GLB>]
//
// Serves wasm/web/ at /, the wasm builds (build.mjs --target=web, with and
// without --yield=jspi) at /raptor/jspi/ and /raptor/asyncify/, and, if there is a game
// folder (--game, RAPTOR_GAME_DIR, or a copy in wasm/gamedata/), your own game files
// read-only at /game/, which the page loads by itself when the browser holds no
// game data yet (add ?manual to get the file picker instead).  It only listens on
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
const base = opt('base', 'RAP12R-rel');       // build tag without the -web suffix
const VARIANTS = { asyncify: `${base}-web`, jspi: `${base}-web-jspi` };
// Game files: --game=, else RAPTOR_GAME_DIR, else wasm/gamedata/ (a gitignored copy for local testing)
const localCopy = path.join(here, 'gamedata');
const gameDir = opt('game', process.env.RAPTOR_GAME_DIR
  || (fs.existsSync(path.join(localCopy, 'FILE0000.GLB')) ? localCopy : ''));
const webDir = path.join(here, 'web');

const GAME_FILE = /^(FILE\d{4}\.GLB|SETUP\.INI|FILE_ID\.DIZ|CHAR\d{4}\.FIL)$/i;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml',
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
  if ((m = /^\/game\/([^/\\]+)$/.exec(p)) && GAME_FILE.test(m[1]) && gameDir) return sendFile(res, path.join(gameDir, m[1]));
  // /raptor/<variant>/raptor.js|wasm: jspi and asyncify map to the two builds of --base; any other
  // name is read as a build tag under wasm/build/ (?build=<tag> on the page)
  if ((m = /^\/raptor\/([\w.-]+)\/(raptor\.js|raptor\.wasm)$/.exec(p))) {
    const tag = VARIANTS[m[1]] || m[1];
    return sendFile(res, path.join(here, 'build', tag, m[2]));
  }

  // static page files: a flat directory, no traversal possible
  const name = p === '/' ? 'index.html' : p.slice(1);
  if (/^[\w.-]+$/.test(name) && fs.existsSync(path.join(webDir, name))) return sendFile(res, path.join(webDir, name));
  send(res, 404, 'not found');
}).listen(port, '127.0.0.1', () => {
  console.log(`Raptor web builds ${Object.values(VARIANTS).join(', ')} at http://127.0.0.1:${port}/`);
  console.log(gameDir ? `game data: ${gameDir} (served read-only at /game/)` : 'no game folder given: the page will ask for one');
});
