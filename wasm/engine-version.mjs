// The versions that wasm/pack-web.mjs writes to raptor/version.json: {"engine": ..., "site": ...}, each a short hash of the bytes (and the names) of the files it is of.
//   engine  the script and the .wasm of each of the twelve modules: they are published in a folder named after it, raptor/e-<engine>/
//   site    everything that is published, except version.json: a check of the live site can wait until the published one is the one it has built
//
// Why the folder: the site is behind a CDN that keeps a .js file for ten minutes and a .wasm file not at all (and the browser keeps both for ten minutes).  Asked for by names that stay, a
// visitor could get the script of one build with the .wasm of another, a pair that does not start; and a page that a browser kept, or a tab that is open, would run its old scripts with the
// new engine.  So the page's own folder (wasm/page-version.mjs) names the engine's folder that it was published with (engine-build.js in it), and a publish keeps the engine that the kept
// page folder names, as it keeps that folder.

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

/** The file of the page's folder that names the engine's folder, and what such a folder is called. */
export const ENGINE_BUILD_FILE = 'engine-build.js';
export const ENGINE_FOLDER = /^e-[0-9a-f]{12}$/;

/** What a page from before the engine had a folder asks for, below raptor/. */
export const FLAT_ENGINE = ['registered', 'shareware'];

// one short name for the names and the bytes of files, given as [name, path on disk]: it changes when any of them does
const hashOf = (entries) => entries.reduce((hash, [name, file]) => hash.update(`${name}\0`).update(fs.readFileSync(file)), crypto.createHash('sha256')).digest('hex').slice(0, 12);

export const together = (folder, files) => hashOf(files.map((file) => [file, path.join(folder, file)]));

/** The version of the engine in a folder, from all of its files. */
export const engineVersion = (folder) => together(folder, filesUnder(folder));

/** The name of the folder that a build is published in, from its files as [name below that folder, path on disk]. */
export const engineFolder = (entries) => `e-${hashOf([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))}`;

/** The version of everything that a published site holds. */
export const siteVersion = (site) => together(site, filesUnder(site).filter((file) => file !== VERSION_FILE));

export const versions = (site, folder) => ({ engine: folder.slice('e-'.length), site: siteVersion(site) });

/** engine-build.js as it is published: the source with the engine's folder in it. */
export function writeEngineBuild(source, folder) {
  const parts = source.split("ENGINE_BUILD = ''");
  if (parts.length !== 2) throw new Error(`${ENGINE_BUILD_FILE} has ${parts.length - 1} of ENGINE_BUILD = '', and the packer needs one`);
  return parts.join(`ENGINE_BUILD = '${folder}'`);
}

/** The engine's folder that a published page folder names, or '' for one from before the engine had a folder. */
export function readEngineBuild(pageDir) {
  const file = path.join(pageDir, ENGINE_BUILD_FILE);
  if (!fs.existsSync(file)) return '';
  const name = /ENGINE_BUILD = '([^']*)'/.exec(fs.readFileSync(file, 'utf8'))?.[1] ?? '';
  return ENGINE_FOLDER.test(name) ? name : '';
}

/** What of raptor/ of the site before must stay, besides the current engine: what the kept page folder asks for. */
export function keptEngine(site, kept, current) {
  if (!kept) return [];
  const build = readEngineBuild(path.join(site, kept));
  if (!build) return FLAT_ENGINE;
  return build === current ? [] : [build];
}
