# Plan: the page's own scripts under a version of their own

Status: built (see wasm/README.md, wasm/page-version.mjs).  Decided: one older folder is kept (Retention).  What differs from the plan below: the 404 page's marker is `favicon.ico` and not `raptor/version.json` (the marker has to be a plain file name, and wasm/not-found.mjs is a copy that the other games share, so it stays as it is); `pack-web.mjs` has `--web=<folder>` for the test that publishes three times; and `--keep-root-pages` keeps the root copies of the previous layout (the scripts, `raptor.css`, `shell/`).  Follows `wasm/engine-version.mjs` (the engine's files are asked for under `?v=<engine>`), which leaves the page's own scripts as they were.  Since then the engine has a folder of its own too, `raptor/e-<hash>/`, which the page's folder names (`engine-build.js`, see wasm/engine-version.mjs): the `?v=` of the engine's files that is spoken of below is gone.

## The problem

The site is behind a CDN that keeps a `.js` file for ten minutes, and the browser keeps every file (HTML too) for ten minutes (`Cache-Control: max-age=600`).  `host.js` imports nine modules (six of
its own, three of the shell's), and the shell is 58 `.js` files in `shell/`, some of them imported only when a setting is used (`display.js`, `scaler-runner.js`, `gpu-renderer.js`, the depixel worker).  All of them are asked for by their
names.  After a deploy that changes `host.js` and a module it imports (a shell update does this most days), a visitor can get the new `host.js` with the old module, or the other way round, for up to ten
minutes.  A `?v=` on the entry script does not help: an `import './x.js'` is resolved against the address of the module that holds it, and the browser does not carry the query over.

## The idea

Put everything the page runs under one folder whose name is a hash of its contents, `docs/v-<hash>/`, and let only the page (`index.html`, `404.html`) name that folder.  The scripts import each other by
relative paths, so inside the folder they find each other whatever the folder is called; a file of another build cannot be in it.  `index.html` is the one file that is asked for by a name that stays, and it
is the one the browser and the CDN keep for the shortest time that matters (the CDN does not keep HTML; the browser, ten minutes).  The folder of the publish before stays, so that an `index.html` a browser
kept for ten minutes, or a tab left open, still finds its scripts.

```
docs/
  index.html  404.html  favicon.ico  raptor-icon.png          the page and what it names that never changes address
  raptor/version.json                                        {"engine", "site", "page": "v-<hash>", "kept": "v-<older>"}
  raptor/<edition>/<version>/<flavour>/raptor.js|.wasm       the engine, asked for under ?v=<engine> (as now)
  shareware/  soundfonts/                                    data, asked for from the page's own address (as now)
  v-<hash>/   host.js audio.js audio-worklet.js delta.js engine-files.js gamepad.js glb.js shell-config.js raptor.css  shell/...     (about 2.4 MB)
  v-<older>/  the folder of the publish before (only that one: see Retention)
```

What I checked in the sources (docs/ as published today):

* Everything the scripts load from each other is module-relative: static and dynamic `import`, `new URL(name, import.meta.url)` (the shell's `bar.js`, `dom.js`, `video.js`) and `importScripts('depixel.js')` in
  the depixel worker, which sits next to it.  Moving the whole of it into a folder moves all of these together.  The shell has no runtime URL relative to the page (the only addresses in it that are
  not module-relative are links to emupedia.net), so **the shell, a submodule shared with other games, needs no change.**
* What is relative to the page, and stays at the root because it is data or an address that never changes: `shareware/`, `soundfonts/`, `raptor/` (the engine, and `raptor/version.json`), `game/` (the dev
  server only), `favicon.ico`, `raptor-icon.png`.
* **One address is page-relative and must move with the scripts:** `audio.js` does `audioWorklet.addModule('audio-worklet.js')`, which resolves against the page.  It becomes
  `new URL('audio-worklet.js', import.meta.url).href` (works in the dev server too).
* `index.html` names `shell/style.css`, `raptor.css` and `host.js`: the packer rewrites these three to `v-<hash>/...`.  The source `wasm/web/index.html` keeps the plain names, so `serve.mjs` is unchanged.
* The 404 page finds the site's root by asking for a marker file (`host.js` today, `wasm/not-found.mjs`).  `host.js` is no longer at the root, so the marker becomes `raptor/version.json`, which is only there at
  the root and has a name that does not change.

## Steps

1. **`audio.js`**: the worklet address as above (source, `wasm/web/`).
2. **`wasm/page-version.mjs`** (new, like `engine-version.mjs`): which files make the page (`wasm/web/*` but `index.html`, the icons and the data folders, plus the shell), the hash of them (12 hex digits,
   names and bytes), the rewrite of the three addresses in `index.html`, and the rule for which older folder is kept.
3. **`pack-web.mjs`**: write `v-<hash>/`; rewrite `index.html` and make `404.html` from the rewritten one with the new marker; read `raptor/version.json` of the folder that is about to be emptied
   and carry its `page` over as `kept` (the `kept` of that file is dropped: its folder is deleted); write `page` and `kept` into the new `raptor/version.json`.  A publish whose page files did not change makes the same folder (no new one, `kept` as it was).
4. **Retention (decided: one)**: the folder of the current publish and the folder of the publish before it, nothing older (about 2.4 MB more on the site).  That covers an `index.html` that a browser keeps for ten minutes and a tab that is still open after one deploy; a tab that stays open across two deploys and then uses a setting that is loaded late (a scaler, an effect, the depixelizer) fails to load it until it is reloaded.  Three would cover more of those at about 10 MB, and was not chosen.
5. **The deploy that introduces it keeps the pages as they are at the root** (`--keep-root-pages`, used for that one publish): an `index.html` that a browser kept names `host.js`, `shell/style.css` and
   `raptor.css` at the root, and these must still answer.  The publish after it is made without the flag and they go.  (The new `index.html` names `v-<hash>/host.js`, an address no cache has seen, so a new page
   cannot meet an old cached entry script: the hazard of a first deploy that removes something that script still expects does not arise.)
6. **Tests**
   * `wasm/tools/page-version-test.mjs` (static, on `docs/`): `index.html` and `404.html` name only `v-<current>/...` for the script and the two style sheets; `raptor/version.json` names that folder and
     the kept one, which exists; the folder's name is the hash of its contents; every import, `new URL(..., import.meta.url)` and `importScripts` in it lands on a file inside it; nothing in it
     names a page-relative address that is not on the list above; the packer's rule for what is kept (unit-tested with made-up folders: unchanged page, changed page, a third publish drops the oldest folder).
   * `wasm/tools/mixed-deploy-test.mjs` (a real page, muted, on another desktop): pack twice into a temporary folder with a one-byte change in a script between them, put the **first** `index.html` next to the
     **second** publish and start the shareware game from it: it must run from the folder of the first, with no 404 and no error.  This is the property the whole change is for.
   * `engine-requests-test.mjs`: every script, style sheet and worker the page asks for is under `v-<current>/`, the engine under `?v=` (as now).
   * `not-found-test.mjs`: the new marker.
   * `engine-version-test.mjs`: it reads `docs/host.js`; it reads the folder instead.
7. **Docs**: the README paragraph about `raptor/version.json`, the header of `pack-web.mjs`.
8. **Run**: build is not needed (the engine does not change); `node wasm/pack-web.mjs --keep-root-pages`, all the tests above and the existing ones (`gamepad-test`, `quit-test`, `key-pictures-test`, `not-found-test`),
   then the same on the live site after the deploy (network log: every script under `v-<hash>/`).
9. **The publish after that** (no flag) removes the root copies; one more check on the live site.

## Risks and what is not solved

* A tab left open across more than one deploy loses the files that are imported late.  A reload fixes it; the page could say so (a toast when such an import fails).  Not part of this plan.
* `docs/` grows by one folder per publish that changes a script; git stores a file that did not change once, so the history grows by the changed files only.  The Pages artifact is about 2.4 MB larger.
* Another game that copies this scheme must keep its own data folders at the root in the same way; the shell is unchanged, so they can.
* Another Emupedia port already publishes this way (`docs/v-<hash>/`, the folder of the publish before kept); its packer is the reference for step 3 and is to be read, not copied.
* It does not change what the engine's `?v=` does, and it does not make the HTML itself immune to the browser's ten minutes: that is what keeping the older folder is for.

## Size of the work

One session: the packer and two small source changes (about 150 lines), three new tests and two edited, a transition publish and a second one to remove the root copies.
