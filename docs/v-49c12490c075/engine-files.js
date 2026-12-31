// The engine's files (the script and the .wasm of each of the twelve modules) are published in a folder named after their build, raptor/<build>/<edition>/<version>/<flavour>/, and the page's
// own folder says which build is its own (engine-build.js).  So a page runs with the engine it was published with, also after a deploy (an index.html that a browser kept, a tab that is
// open: the publish before is kept), and the script and the .wasm are of one build: what a CDN or a browser kept of one build cannot be handed out for another, which has another address.

import { ENGINE_BUILD } from './engine-build.js';

const scriptTag = (src) => new Promise((resolve, reject) => {
  const script = Object.assign(document.createElement('script'), { src, onload: () => resolve(), onerror: () => reject(new Error(`could not load ${src}`)) });
  document.head.append(script);
});

let loaded = null;                 // the folder of the script that is in the page

/**
 * Loads the script of the module in raptor/<build>/<dir> (it defines createRaptor) and answers the locateFile to start it with.  The script is loaded again when the page has one of another
 * folder.  On the dev server there is no build and the folder is raptor/<dir>.
 */
export async function loadEngine(dir, { build = ENGINE_BUILD, addScript = scriptTag, defined = () => typeof globalThis.createRaptor === 'function' } = {}) {
  const folder = `raptor/${build ? `${build}/` : ''}${dir}`;
  if (!defined() || loaded !== folder) {
    try {
      await addScript(`${folder}raptor.js`);
    } catch {
      // (a published folder is gone only when the site has been published twice since this page was opened)
      throw new Error(`could not load ${folder}raptor.js (${build ? 'the site may have been updated since this page was opened: reload the page' : 'has the web target been built?'})`);
    }
    loaded = folder;
  }
  return (file) => `${folder}${file}`;
}
