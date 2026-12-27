// The engine's files (raptor/<edition>/<version>/<flavour>/: the script and its .wasm) are asked for under the version of the build, so that they are all of one build.  The site is behind a CDN
// that keeps a .js file for ten minutes and a .wasm file not at all, and the browser keeps both for ten minutes: asked for by their names, after a deploy the script of the build before could come
// with the .wasm of the new one, and that pair does not start.  The version is read from raptor/version.json (written by pack-web.mjs; the CDN does not keep a .json file) when a game starts and
// not when the page loads, so that a page left open across a deploy gets one build.  The server ignores the query: it only stops the CDN and the browser from handing out an old copy.

export const VERSION_URL = 'raptor/version.json';

const scriptTag = (src) => new Promise((resolve, reject) => {
  const script = Object.assign(document.createElement('script'), { src, onload: () => resolve(), onerror: () => reject(new Error(`could not load ${src} (has the web target been built?)`)) });
  document.head.append(script);
});

let loaded = null;                 // the folder and the version of the script that is in the page

/**
 * Loads the script of the module in `dir` (it defines createRaptor) and answers the locateFile to start it with.  The script is loaded again when the page has one of another folder or
 * version (a page that stays open across a deploy and starts a second game gets the engine of one build, not the script of the first and the .wasm of the second).
 */
export async function loadEngine(dir, { fetchFile = (...request) => fetch(...request), addScript = scriptTag, defined = () => typeof globalThis.createRaptor === 'function' } = {}) {
  let version = '';
  try {
    const answer = await fetchFile(VERSION_URL, { cache: 'no-store' });
    if (answer.ok) version = (await answer.json()).engine ?? '';
  } catch { /* no version to be had: the files are asked for by their names */ }
  const address = (url) => (version ? `${url}?v=${version}` : url);
  const which = `${dir}@${version}`;
  if (!defined() || loaded !== which) {
    await addScript(address(`${dir}raptor.js`));
    loaded = which;
  }
  return (file) => address(`${dir}${file}`);
}
