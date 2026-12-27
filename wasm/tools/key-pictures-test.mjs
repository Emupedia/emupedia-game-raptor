#!/usr/bin/env node
// Checks that every key picture of the shell is in the site (docs/<the page's folder>/shell/keys) under exactly the name the shell asks for, and that there is no other.
//
//   node wasm/tools/key-pictures-test.mjs [--ref=<a git ref, to check what that commit has instead of what the index has>]
//
// The key pictures of How to play are asked for by name (keys/ctrl.svg), and GitHub Pages tells a name from the same name in another case, which Windows does not: on Windows git keeps the case
// that a file first had in the index (core.ignorecase), so a picture renamed in its case only (CTRL.svg to ctrl.svg, when the set of the shell changed its names) is committed under the old
// name and is a 404 on the site: Ctrl, Alt, the letters and the function keys of How to play were broken pictures that way. The fix is `git rm -r --cached <the folder>` and
// `git add <the folder>` (the index then takes the names the files have). Exit code 1 on a failure.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const shellKeys = path.join(root, 'wasm', 'shell', 'web', 'keys');
const ref = process.argv.slice(2).find((a) => a.startsWith('--ref='))?.slice(6);

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
const names = (text) => text.split('\n').filter(Boolean).map((p) => path.posix.basename(p));

const wanted = fs.readdirSync(shellKeys).filter((f) => f.endsWith('.svg')).sort();
// the page's scripts and the shell are in a folder of their own (wasm/page-version.mjs): raptor/version.json says which; a site from before that has the shell at the root
const published = JSON.parse(ref ? git('show', `${ref}:docs/raptor/version.json`) : fs.readFileSync(path.join(root, 'docs', 'raptor', 'version.json'), 'utf8'));
const keysFolder = published.page ? `docs/${published.page}/shell/keys` : 'docs/shell/keys';
const tracked = names(ref ? git('ls-tree', '-r', '--name-only', ref, keysFolder) : git('ls-files', keysFolder));
const missing = wanted.filter((name) => !tracked.includes(name));
const extra = tracked.filter((name) => !wanted.includes(name));

console.log(`${ref ? `the tree of ${ref}` : 'the index'}: ${tracked.length} key pictures; the shell has ${wanted.length}`);
if (missing.length) console.log(`FAIL  not there under the name the shell asks for (${missing.length}): ${missing.join(', ')}\n      git rm -r --cached ${keysFolder}; git add ${keysFolder}`);
if (extra.length) console.log(`FAIL  not a picture of the shell (${extra.length}): ${extra.join(', ')}`);
if (!missing.length && !extra.length) console.log('ok    every key picture of the shell is in the site under its own name');
process.exit(missing.length || extra.length ? 1 : 0);
