// The versions that wasm/pack-web.mjs writes to raptor/version.json: {"engine": ..., "site": ...}, each a short hash of the bytes (and the names) of the files it is of.
//   engine  every file below raptor/ (the script and the .wasm of each of the twelve modules), except version.json itself: the page asks for all of them under it (web/engine-files.js)
//   site    everything that is published, except version.json: a check of the live site can wait until the published one is the one it has built
// Why: the site is behind a CDN that keeps a .js file for ten minutes and a .wasm file not at all (and the browser keeps both for ten minutes).  After a deploy that changes a module,
// a visitor can get the script of the build before with the .wasm of the new one, and that pair does not start.  A file that is asked for under the version of its build cannot be
// the other one's: the server ignores the query, the CDN and the browser do not.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const VERSION_FILE = 'raptor/version.json';

/** Every file below a folder, as names with / and in a fixed order. */
export function filesUnder(folder, prefix = '') {
  const found = [];
  for (const entry of fs.readdirSync(path.join(folder, prefix), { withFileTypes: true })) {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) found.push(...filesUnder(folder, name)); else found.push(name);
  }
  return found.sort();
}

/** One short name for the names and the bytes of the files: it changes when any of them does. */
export const together = (folder, files) => files.reduce((hash, file) => hash.update(`${file}\0`).update(fs.readFileSync(path.join(folder, file))), crypto.createHash('sha256')).digest('hex').slice(0, 12);

/** The version of the engine of a published site (the folder that holds raptor/). */
export const engineVersion = (site) => {
  const folder = path.join(site, 'raptor');
  return together(folder, filesUnder(folder).filter((file) => file !== 'version.json'));
};

/** The version of everything that a published site holds. */
export const siteVersion = (site) => together(site, filesUnder(site).filter((file) => file !== VERSION_FILE));

export const versions = (site) => ({ engine: engineVersion(site), site: siteVersion(site) });
