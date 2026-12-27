// docs/404.html (wasm/not-found.mjs): the page of the game with the lines that find the site's root first in its head.  No browser: the lines are run against a made-up address and a made-up
// server, as a browser would run them, and the base they make is what is checked.  And the file in docs/ is what pack-web.mjs would write from the index.html next to it.
//
//   node wasm/tools/not-found-test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { notFoundPage } from '../not-found.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const MARKER = 'favicon.ico';          // (a file that stays at the root of the site: the page's scripts are in a folder of their own)
const PAGE = '<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <title>A game</title>\n  <link rel="stylesheet" href="shell/style.css">\n</head>\n<body></body>\n</html>\n';
const SCRIPT = (html) => /<script>([\s\S]*?)<\/script>/.exec(html)[1];

// the base the lines make when the page was asked for at `pathname` and the site's root is at `site` (a folder that answers 200 for the marker; anything else is a 404)
const baseAt = (html, pathname, site, { search = '', hash = '', refuse = false } = {}) => {
  const written = [], asked = [], replaced = [];
  class Request { open(method, url) { this.url = url; asked.push(`${method} ${url}`); } send() { this.status = this.url === `${site}${MARKER}` ? 200 : 404; } }
  const history = { replaceState: (...args) => { if (refuse) throw new Error('SecurityError'); replaced.push(args); } };
  vm.runInNewContext(SCRIPT(html), { location: { pathname, search, hash }, history, XMLHttpRequest: Request, document: { write: (text) => written.push(text) } });
  assert.equal(written.length, 1, `one <base> expected, got ${JSON.stringify(written)}`);
  return { base: /href="([^"]*)"/.exec(written[0])[1], asked, replaced };
};

let bad = 0;
const check = (name, fn) => { try { fn(); console.log(`ok    ${name}`); } catch (error) { bad++; console.log(`FAIL  ${name}\n      ${error.message}`); } };

const page = notFoundPage(PAGE, MARKER);
check('the page is the same page, with the lines right after the charset and nothing else changed', () => {
  assert.ok(page.startsWith('<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <script>\n'));
  assert.equal(page.replace(/  <script>[\s\S]*?<\/script>\n/, ''), PAGE);
  assert.equal([...page.matchAll(/<script>/g)].length, 1);
});
check('at the site\'s own folder, one level, three levels and a file name below it, the base is the site\'s root', () => {
  for (const [site, pathname] of [
    ['/emupedia-game-raptor/', '/emupedia-game-raptor/'], ['/emupedia-game-raptor/', '/emupedia-game-raptor/old-page'], ['/emupedia-game-raptor/', '/emupedia-game-raptor/a/'],
    ['/emupedia-game-raptor/', '/emupedia-game-raptor/a/b/c/'], ['/emupedia-game-raptor/', '/emupedia-game-raptor/a/b/page.html'], ['/emupedia-game-raptor/', '/emupedia-game-raptor/shell/nothing.js'],
  ]) assert.equal(baseAt(page, pathname, site).base, site, pathname);
});
check('a site at the root of a host is found too, and the walk goes up one folder at a time', () => {
  assert.equal(baseAt(page, '/a/b/', '/').base, '/');
  assert.deepEqual(baseAt(page, '/g/a/b/', '/g/').asked, ['HEAD /g/a/b/favicon.ico', 'HEAD /g/a/favicon.ico', 'HEAD /g/favicon.ico']);
});
check('a site that nobody answers for ends at the root of the host and does not walk for ever', () => {
  assert.equal(baseAt(page, '/a/b/c/', '/nowhere/').base, '/');
});
check('the address in the bar becomes the address of the site, with its query and hash, and stays when the root is not found or the browser refuses', () => {
  assert.deepEqual(baseAt(page, '/emupedia-game-raptor/a/b/c/', '/emupedia-game-raptor/', { search: '?x=1', hash: '#top' }).replaced, [[null, '', '/emupedia-game-raptor/?x=1#top']]);
  assert.deepEqual(baseAt(page, '/a/b/c/', '/nowhere/').replaced, []);
  assert.equal(baseAt(page, '/g/a/', '/g/', { refuse: true }).base, '/g/');
});
check('a marker that is not a file name is refused, and so is a page with no charset to put the lines after', () => {
  assert.throws(() => notFoundPage(PAGE, "host.js'+alert(1)+'"), /name of a file/);
  assert.throws(() => notFoundPage('<html><head></head></html>', MARKER), /no <meta charset/);
});
check('a page indented with tabs gets lines indented with tabs', () => {
  const tabs = notFoundPage('<head>\n\t<meta charset="utf-8">\n\t<title>x</title>\n</head>\n', MARKER);
  assert.match(tabs, /\n\t<script>\n\t\t\/\/ 404\.html/);
  assert.ok(!/\n {2}/.test(tabs));
});
check('docs/404.html is what the packer writes from docs/index.html', () => {
  const docs = path.resolve(here, '../../docs');
  assert.equal(fs.readFileSync(path.join(docs, '404.html'), 'utf8'), notFoundPage(fs.readFileSync(path.join(docs, 'index.html'), 'utf8'), MARKER));
});

console.log(bad ? `${bad} failed` : 'all passed');
process.exit(bad ? 1 : 0);
