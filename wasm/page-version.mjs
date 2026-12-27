// The page's own scripts under a version of their own (the plan is wasm/docs/plan-versioned-page.md).
//
// The site is behind a CDN that keeps a .js file for ten minutes, and the browser keeps every file (HTML too) for ten minutes.  host.js imports nine modules, the shell is 58 more, some of them
// loaded only when a setting is used: after a deploy that changes two of them, a visitor can get the new one of one with the old one of the other.  A ?v= on the entry script does not reach the
// modules that it imports (an import is resolved against the address of the module that holds it).
//
// So everything the page runs is published in one folder, v-<hash of its files>/, and only index.html and 404.html name that folder.  The scripts find each other by relative paths, so inside
// the folder they cannot be of two builds.  The folder of the publish before stays (an index.html that a browser kept for ten minutes, or a tab that is open, still finds its scripts), and
// nothing older.  raptor/version.json says which is which: {"engine", "site", "page": "v-...", "kept": "v-..."}.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** What stays at the root of the site, where the page and its data are asked for by a name that does not change. */
export const ROOT_FILES = ['index.html', 'favicon.ico', 'raptor-icon.png'];
export const ROOT_FOLDERS = ['shareware', 'soundfonts'];

/** The addresses in index.html that move into the page's folder (each must be there once), as [what index.html says, what it says instead with the folder in front]. */
export const MOVED = ['href="shell/style.css"', 'href="raptor.css"', 'src="host.js"'];

export const PAGE_FOLDER = /^v-[0-9a-f]{12}$/;

/** Every file under a folder as [name with /, path on disk], in a fixed order. */
export function filesBelow(folder, prefix = '') {
  const found = [];
  for (const entry of fs.readdirSync(path.join(folder, prefix), { withFileTypes: true })) {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) found.push(...filesBelow(folder, name)); else found.push([name, path.join(folder, name)]);
  }
  return found.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/**
 * The files of the page: name in the page's folder -> path on disk.  Every file of the web folder but those that stay at the root, the shell below shell/, and the depixelizer's module
 * next to its worker.  A folder of the web folder that is neither one that stays at the root nor listed here is an error: where it goes has to be decided.
 */
export function pageSources(webDir, shellDir, depixel) {
  const sources = new Map();
  for (const entry of fs.readdirSync(webDir, { withFileTypes: true })) {
    if (ROOT_FILES.includes(entry.name) || ROOT_FOLDERS.includes(entry.name)) continue;
    if (entry.isDirectory()) throw new Error(`${path.join(webDir, entry.name)} is a folder that is neither at the root of the site (${ROOT_FOLDERS.join(', ')}) nor a file of the page: say where it goes in wasm/page-version.mjs`);
    sources.set(entry.name, path.join(webDir, entry.name));
  }
  for (const [name, file] of filesBelow(shellDir)) sources.set(`shell/${name}`, file);
  sources.set('shell/depixel.js', depixel);
  return new Map([...sources].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));
}

/**
 * The name of the page's folder: v- and a short hash of the names and the bytes of its files, which changes when any of them does.  A file that the packer writes itself (written: name ->
 * text; engine-build.js, so that another engine is another folder) counts with what is written.
 */
export function pageFolder(sources, written = new Map()) {
  const hash = crypto.createHash('sha256');
  for (const [name, file] of sources) hash.update(`${name}\0`).update(written.get(name) ?? fs.readFileSync(file));
  return `v-${hash.digest('hex').slice(0, 12)}`;
}

/** index.html with the moved addresses under the page's folder. */
export function rewriteIndex(html, folder) {
  let text = html;
  for (const address of MOVED) {
    const parts = text.split(address);
    if (parts.length !== 2) throw new Error(`index.html has ${parts.length - 1} of ${address}, and the packer needs one`);
    text = parts.join(address.replace('"', `"${folder}/`));
  }
  return text;
}

/** What raptor/version.json of a published site says about the page: { page, kept } (kept may be missing), or null for a site that has none (the layout before this one, or no site). */
export function readPrior(site) {
  try {
    const { page, kept } = JSON.parse(fs.readFileSync(path.join(site, 'raptor', 'version.json'), 'utf8'));
    if (!PAGE_FOLDER.test(page ?? '')) return null;
    return { page, kept: PAGE_FOLDER.test(kept ?? '') ? kept : undefined };
  } catch {
    return null;
  }
}

/**
 * Which folder the publish keeps besides its own: the one of the publish before, when that was another; when the page did not change, the one that was kept (the page's folder is the
 * same, and so is the folder before it); nothing older, ever.
 */
export function keptFolder(prior, page) {
  if (!prior) return undefined;
  return prior.page === page ? prior.kept : prior.page;
}
