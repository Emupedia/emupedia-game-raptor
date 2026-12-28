# Raptor → WebAssembly

> [!IMPORTANT]
> ## 🤖 Slopcoded with AI, from start to finish
>
> **This whole port was made with AI, from the first line to the last.** The C platform layer that runs the game as WebAssembly, the web page and its menus,
> the renderers and pixel-art scalers, the audio, the tools and tests, and every word of this documentation were written by an AI (Claude, through Claude Code),
> with a human giving the directions and trying out the results. It was **slopcoded**: it was not written by hand and has not had a human code review. It works
> in the checks it was given (they are described below), but read it with that in mind, and do not take it for the work of the people who made the game or the sources.

The reconstructed Raptor sources running as WebAssembly **without rewriting the
game**: the unmodified C is compiled with clang (via Emscripten) and the DOS
hardware underneath it is emulated at port level. Two front ends share that
core:

* **Browser** (`wasm/web/`): canvas, keyboard, mouse. Playable, with sound. It
  comes with the shareware episode (Apogee's package, see below); the full game
  uses your own files, kept in the browser.
* **Headless** (`wasm/run.mjs`): runs under Node on virtual time and dumps frames
  as PNGs. Used for regression checks.

Where this port sits among the other Raptor repositories (skynettx-raptor, raptor-web, raptor-reclawed, vaxRaptor, the DOS sources, and Raptua, a reimplementation in Lua that the page also compares with this port) and the game's commercial editions (the Windows version, the DotEmu 2010 Edition, the two Steam editions), what each one added, and what this port added:
[`docs/raptor-family.html`](docs/raptor-family.html), a page with a chart and the texts (open it in a browser). The same page lists what changed between the DOS versions 1.0, 1.1 and 1.2 (read from the sources and checked against the game's own release notes), the game's Easter eggs (the developers' birthdays, the secret enemies behind the light code of the ship computer, the Backspace cheat, god mode and the Taiwan edition, with what the levels hold), the other editions (Mountain King's Windows version, the DotEmu 2010 Edition looked at in a GOG install, the Mac and iPhone ports, the announced remix), the two Steam editions (the 1994 Classic Edition, which is the DOS game in DOSBox, and the rebuilt 2015 Edition, with their changelogs, fixes and known issues; the pilots of the 2010 and 2015 editions load in this port), the bug fixes of the other repositories that this port does not have, and the features they have that it lacks.

## Quick start: browser

Requires Node and an Emscripten SDK (`EMSDK`, default `C:\emsdk`), and the shell's submodule (below).

```powershell
git submodule update --init                                                 # wasm/shell, once after cloning
node wasm/build.mjs --version=RAP12R --release --target=web                # Asyncify build (any browser)
node wasm/build.mjs --version=RAP12R --release --target=web --yield=jspi    # JSPI build (Chrome/Edge 137+, smaller)
node wasm/build.mjs --version=RAP12S --release --target=web                # the same two for the shareware game
node wasm/build.mjs --version=RAP12S --release --target=web --yield=jspi
# the same four with RAP11R, RAP11S, RAP10R and RAP10S: the page runs 1.0 and 1.1 too (Settings, Game, Version; see "Game versions" below)
node wasm/shell/tools/build-depixel.mjs --out=wasm/build/depixel            # the module of the Depixelizing scaler's worker

node wasm/serve.mjs                                                         # then open http://127.0.0.1:8123/ (see below for the game files)
```

The page picks JSPI when the browser has it and falls back to Asyncify
(`?build=jspi|asyncify` forces one). **The game starts by itself** with whatever it has: your own full game if the browser has its files (see below), and otherwise the
shareware episode, which needs nothing else (the package is in `wasm/web/shareware/`, run by the shareware build). While it decides, the page shows only what it is doing
("Loading…", then the file it fetches), so no choices flash past. The loader with its choices (Play shareware and the file picker) appears only when there is no game to start,
when files picked before are not complete, or when it is asked for: `?manual`, which **Use my own game files** (in the shareware game's settings) reloads to. `?shareware` starts the
shareware game even when your own files are there. Sound waits for the first click or key press, as the browser requires. For the full game, drop your Raptor folder on the loader
(or use "Choose folder"); the game files are copied into the browser's IndexedDB so this happens once, and from then on the full game starts by itself. The two games
(and each of the three versions of each) are separate modules, so a page runs one of them; "Use my own game files" in the
shareware game reloads into the loader. The page needs `FILE0000.GLB` to `FILE0004.GLB` and
`FILE_ID.DIZ` (the game compares that file with a copy inside `FILE0000.GLB` at
start-up and quits with "Critical file FILE_ID.DIZ missing or modified" without
it); `SETUP.INI` and `CHAR*.FIL` are used if present. If something is missing the
page says which file, keeps what you picked, and a second pick adds to it. When
the game quits with an error, the overlay shows what it printed.

For local testing you can skip the picking. The dev server exposes a game folder
read-only on `127.0.0.1` (`--game=<folder>`, or `RAPTOR_GAME_DIR`, or, without either,
the copy in `wasm/gamedata/`), and a page that has no game data of its own loads it
from there without asking, before it would start the shareware game (`/?manual` shows the loader instead):

```powershell
# one-off: copy what the page needs (git ignores wasm/gamedata/)
$g = "<the retail game's folder>"; New-Item -ItemType Directory -Force wasm/gamedata | Out-Null
"FILE0000.GLB","FILE0001.GLB","FILE0002.GLB","FILE0003.GLB","FILE0004.GLB","FILE_ID.DIZ","SETUP.INI" | % { Copy-Item "$g\$_" wasm/gamedata/ }
node wasm/serve.mjs
```

The server is a development tool; the registered game's data is not ours to
distribute, so `wasm/gamedata/` stays out of git and out of the site that `pack-web.mjs`
writes (`docs/`, below).

### The shell: a git submodule

`wasm/shell/` is the [Emupedia Shell (EmuShell)](https://github.com/Emupedia/emupedia-shell), the page around the game, made to be used by other recompiled games too: the picture with its
scalers and renderers, the game bar and its settings, keyboard, mouse and touch input, and the C scalers that are built into the game's module. Its README describes what a game gives
it. Raptor's part is `web/host.js` (loading, files, saves, music, cheats) and `web/shell-config.js` (its menu rows, wording, keys, data and touch buttons). To change the shell, commit
in `wasm/shell` (or in a checkout of its own), push that, and then commit the new submodule commit here. **The shell's commit has to be on GitHub before this repository is pushed**:
GitHub Pages fetches the submodules when it builds the site, and fails when it cannot.

### The site: `docs/` and GitHub Pages

`node wasm/pack-web.mjs` writes the static site into **`docs/` at the root of the repository**, which is committed: it is the folder GitHub Pages serves, so the page at
`https://<owner>.github.io/<repository>/` is exactly what is in that folder. **It is deployed by `.github/workflows/pages.yml`, not from the branch** (Settings, Pages, Source: GitHub Actions; a setting, not part
of the repository, so a new fork has to set it again): a push deploys the site when it changes `docs/`, and not otherwise. Publishing from a branch deployed on every push, and a deployment gives every file a new
`Last-Modified` and `ETag`, so a visitor who came back after ten minutes downloaded again files that had not changed. A push that changes only the workflow does not deploy (run it by hand: Actions, Pages, Run
workflow), `[skip ci]` must never be on a commit that changes `docs/`, and after a very large push (a rebase, a rewritten history) look that the run happened, because GitHub's path filter can skip it in silence. It holds the page, the shareware package and the builds of
both games in the three versions (12 modules of about 0.9 to 1 MB, of which a visitor loads one; 18 MiB in all), but no registered data: each visitor drops their own folder on the page and it stays in their browser.
`--versions=1.2` packs only that version, `--out=<folder>` writes somewhere else. The modules are at `raptor/e-<hash>/<registered|shareware>/<1.0|1.1|1.2>/<jspi|asyncify>/`.

* Run it after the builds (`build.mjs`, see Quick start) and commit what changed in `docs/`: the folder is replaced as a whole, so a file that is no longer part of the page disappears. It refuses to empty
  the repository or `wasm/`, checks that every module is there before it deletes anything, and keeps a `CNAME` if the folder has one (Pages writes it when a custom domain is set).
* It also writes `docs/.nojekyll` (without it Pages runs Jekyll over the folder) and `docs/.gitattributes`: the shareware package is copied byte for byte and git must not convert its line endings
  (`VENDOR.DOC` allows passing it around only unchanged); the engine's files are kept byte for byte too, as their folder is named after a hash of them, and the generated modules are not worth diffing.
* **`docs/raptor/e-<hash>/`** (`wasm/engine-version.mjs`) holds the engine, in a folder named after the script and the `.wasm` of the twelve modules. The site is behind a CDN that keeps
  a `.js` file for ten minutes and a `.wasm` file not at all (`cf-cache-status` `EXPIRED`/`HIT` against `DYNAMIC`), and the browser keeps both for ten minutes (`Cache-Control: max-age=600`). Asked for by
  names that stay, the script of one build could come with the `.wasm` of another, a pair that does not start; and a page that a browser kept, or a tab that is open, would run its old scripts with the new
  engine. So **the page's folder names the engine that it was published with**: the packer writes it into `engine-build.js` there (`web/engine-build.js` is empty in the sources, for the dev server), and
  `web/engine-files.js` loads `raptor/e-<hash>/<edition>/<version>/<flavour>/raptor.js` and gives the module a `locateFile` for the `.wasm` beside it. Nothing is asked first and there is no `?v=`. Another
  engine is therefore also another page folder, even when no script changed. **A publish keeps the engine that the kept page folder names**, and no older one (about 12 MB more while the two differ; a
  publish that leaves the engine alone adds nothing). A page folder from before the engine had a folder names none: while it is the kept one, the packer also keeps `raptor/registered/` and
  `raptor/shareware/` as they were, and they go with it. `docs/raptor/version.json` (`{"engine", "site", "page", "kept"}`) is the packer's record of what is published, and a way to check the live site;
  the page does not ask for it. `wasm/tools/engine-version-test.mjs` checks the loader, the packer's rules and the published folders (run `pack-web.mjs` after a build or the test says so), and
  `wasm/tools/engine-requests-test.mjs` the requests of a real page. The page's own scripts are in a folder of their own too (the next point).
* **`docs/v-<hash>/`** (`wasm/page-version.mjs`, the plan is `wasm/docs/plan-versioned-page.md`) holds everything the page runs: its own scripts, `raptor.css`, and the shell with the depixelizer. The name is a hash of the files
  in it, and `index.html` and `404.html` are the only files that name it (`host.js`, `shell/style.css` and `raptor.css` become `v-<hash>/host.js` and so on). The scripts import each other by relative paths (and
  `audio.js` finds `audio-worklet.js` next to itself), so inside the folder they cannot be of two builds, which the `?v=` of the entry script alone could not give: an import is resolved against the address of the
  module that holds it, and the browser does not carry the query over. What stays at the root is data and what never changes its address: `shareware/`, `soundfonts/`, `raptor/` (the engine, in its own folder: the point above), the icons.
  **The folder of the publish before is kept, and nothing older** (`raptor/version.json` has `page` and `kept`), so that an `index.html` that a browser kept for ten minutes, or a tab that is still open after one
  deploy, finds its scripts; a tab that stays open across two deploys and then uses a setting that is loaded late (a scaler, an effect, the depixelizer) fails to load it until it is reloaded (after two publishes of the engine, starting a game says to reload). The 404 page finds the
  site's root through `favicon.ico`, which stays there. **The publish that introduced the folders was made with `node wasm/pack-web.mjs --keep-root-pages`**, which keeps the scripts, `raptor.css` and `shell/` at the
  root as they were (an `index.html` of the layout before names them there); **the next publish is made without the flag and they go.** `wasm/tools/page-version-test.mjs` checks the rules and the published folder;
  `wasm/tools/mixed-deploy-test.mjs` publishes three times into a temporary folder (with another engine, then with another script) and starts a real page from the first `index.html` against the second publish; `engine-requests-test.mjs` shows that every script of a real
  page comes from the folder.
* **`docs/404.html`** is what Pages sends for an address that does not exist, so a wrong or old link opens the game instead of an error page (the HTTP status stays 404). It is a copy of `index.html`
  and not a symbolic link (a link needs a privilege on Windows, git on Windows may check it out as a text file, and Pages' packaging of the folder may not follow it), with a few lines first in its head:
  Pages serves it at the address that was asked for, whatever the depth (`/repo/a/b/c/`), so the page's relative addresses would start in the wrong folder. The lines walk up from that address until a
  folder answers for `favicon.ico`, make it the `<base>`, and put the site's own address in the address bar (the query and the hash stay), so that a reload starts at the site. They are `wasm/not-found.mjs`,
  which `pack-web.mjs` runs over `index.html` and which the other Emupedia games have a copy of (`wasm/tools/not-found-test.mjs` runs the lines against made-up addresses, and checks that `docs/404.html` is
  what the packer writes). Checked at one, three and "page.html" levels below the site, in the static server of the next point (made to send `404.html` with a 404 for a missing
  address, as Pages does): the base came out as the site's root each time, the game loaded and played from the shareware button. The browser's console shows a few 404s there (its look-ahead asks for
  `style.css` and `host.js` at the wrong depth before the base is set, and the walk asks one level at a time); nothing breaks.
* Every address in the page is relative, so it works from the root of a site and from the sub-path of a project site; nothing needs special headers (no SharedArrayBuffer), and `.wasm` is served as
  `application/wasm` by Pages. Checked with a static server that serves `docs/` under `/emupedia-game-raptor/` and has no other route, from a host that is not this machine (so the page's development
  conveniences, which look for a local game folder, stay quiet: every request was a 200 and the console had no error), in JSPI and in Asyncify, in versions 1.2 and 1.0, playing the shareware game to its main menu.
  Not checked: GitHub Pages itself (there is no site yet), and the registered game on a public address (its files come from the visitor; the page does the same as with a local one).
* The root `docs/` is not `wasm/docs/`: that one holds the lineage page ([`docs/raptor-family.html`](docs/raptor-family.html), in this folder), which is not part of the site.

### Game versions: 1.0, 1.1 and 1.2

The sources hold three versions of the DOS game, told apart at compile time by `APPVER_RAPREV` (`SOURCE/GAMEVER.H`), and what differs between them is listed in
[`docs/raptor-family.html`](docs/raptor-family.html#versions) (the joystick calibration, the priorities of the sound effects, the Apogee screen, the super shield in the shop, the hidden hangar code, the
developers' birthdays, the AWE32 music card, the Taiwan edition). **Settings, Game, Version** chooses which one runs (1.2, the last, until a choice is made; kept as `raptor.version`, in Export data). Each
version is a module of its own, so choosing one reloads the page (the row asks for a second click, like the other changes that lose the mission); `?version=1.0` in the address forces one without keeping it.
The row's list says in a few words what each version has over the one before.

*The game files.* The numbers of the items in the archives are compile-time constants (`SOURCE/DEFRAP10/FILE0000.INC` and `FILE0001.INC` for 1.0 and 1.1, `DEFRAP12` for 1.2), and version 1.2's two archives have
four items that the older ones do not: `LASTSCR3_TXT` in `FILE0000.GLB`, `RAPLOG2_PIC`, `TAIWARN_PIC` and `TAIPAL_DAT` in `FILE0001.GLB` (the Taiwan edition's notice, palette and logo, and a credits text), which move
the numbers of every later item. So 1.0's and 1.1's own programs cannot read 1.2's files, and the other way round, and 1.2's are the only files that exist on most machines (Steam, GOG, Apogee's shareware package).
To let every version run on both, `build.mjs` builds every version with the numbers of 1.2 by default (`--layout=12`; `--layout=orig` gives 1.0 and 1.1 the numbers of the original makefile), and the page
(`adaptLayout` in `web/glb.js`) puts the four items, empty, into archives that lack them, in its own copy of the bytes (`insertItems`: the table grows, every offset moves by the growth, no item is
decrypted or changed, and nothing is written back to the browser's storage). Files of 1.2 are left alone. `node wasm/tools/layout-check.mjs` checks the premise against the sources and the real files: the
item names of `DEFRAP12` are the names in the real archives number for number (for the 274 and 96 items the INC files name), the names of `DEFRAP10` are those without the four, an archive made by taking the four out
is recognised, gets them back where they belong and then has every other item byte for byte, and an archive of 1.2 is left as it is (`--write=<folder>` writes such an archive of "older" files for trying the page).

*What depends on the version.* **Delta Sector** needs version 1.2 and the files of 1.2 (its waves are cut from them), and **the Taiwan edition** the same (its code is in 1.2 only, its notice and logo are among the four items);
the Game and Easter eggs sections show them greyed with the reason. **The developers' birthdays** are those of the version (1.0 has Scott H., Dave T., Jim M., Tim N., Rich F. and Paul R. with other first years; 1.1 and 1.2 have Bobby P. in Tim N.'s
place, the table of `RAP.C`), so the names of the list in Easter eggs follow the version, and the hidden hangar code that the *Secret enemies* switch stands for is told as on, off, on in 1.0. The saves, SETUP.INI and the other
settings are shared by the versions (a pilot file has the same layout in all three, and no code of the saves or of SETUP.INI depends on the version but for where 1.2 looks for SETUP.INI: the page's folder is the current one in all of them).

*Checked* in the page with the real 1.2 files (the registered game and the shareware package), in all three versions: they start, reach the main menu and play the demo mission, 1.0 and 1.1 print their
own `Birthday() = ` names, the version row changes the module and the choice survives a reload; and with a copy of the files made the way 1.0 and 1.1's are (`layout-check.mjs --write`) in all three versions, which
start and play the demo; headless (`run.mjs --version=RAP10R|RAP11R|RAP12R --release`) all three reach their frames. *Not checked:* the real files of 1.0 and 1.1 (there are none on the machine this was made on; their layout
is taken from the sources' own item lists, which the check above ties to the real 1.2 files), and no mission was played to its end in 1.0 or 1.1, so a difference of play that the demo does not reach is untested. The sound of 1.0 and 1.1 was not listened to.

### The shareware package

`wasm/web/shareware/` holds Apogee's shareware release of v1.2 (episode 1)
unmodified: `RAP.EXE`, `SETUP.EXE`, `RAP-HELP.EXE`, `FILE0000.GLB`, `FILE0001.GLB`,
`CATALOG.EXE`, `DEALERS.EXE`, `ORDER.FRM`, `SWCBBS.EXE` and `VENDOR.DOC`. Its
`VENDOR.DOC` lets anyone pass the program around online without written permission,
on the conditions that every file of it is included and unchanged (3.A.1), no
unauthorized changes are made to the game such as extra or different levels (3.A.3),
and any advertising says "Apogee" (the page does).
The page only reads the two `.GLB` files; the rest ships because the terms ask for
the whole package. `wasm/.gitattributes` keeps git from converting line endings in
it, and `pack-web.mjs` copies it byte for byte.

Provenance: copied from the `web/shareware/` folder of a checkout of
`arielkuzminski/raptor-web`. The five files `VENDOR.DOC` requires match its listed
sizes (the 1994-10-01 build, which is the date of this repo's RAP12S sources);
`CATALOG.EXE`, `DEALERS.EXE` and `ORDER.FRM` differ in size from the listed ones,
which `VENDOR.DOC` allows for those four files (they are updated periodically). I
have not compared any of it with Apogee's own archive. MD5: `FILE0000.GLB`
`ce147893f54c1251c8c45aff7f312738`, `FILE0001.GLB` `370dade4b5f7153838e9bc8d150bacad`.
The installer-made `SETUP.INI` and `APOGEE.BAT` are not part of the release and are
not included; the page writes the same default `SETUP.INI` it uses for the full game.
A missing `FILE_ID.DIZ` is harmless in the shareware game: it runs the same check as
the full game but ignores a failure.

Controls: the game's own. The game reads `Control=` of `SETUP.INI` when it starts (0 keyboard,
1 mouse) and has no switch of its own; the installers write 1 and so does this page's default
`SETUP.INI`, so the mouse steers and its buttons fire. With the keyboard, arrows move, `Ctrl`
fires, `Alt` is the special weapon and `Space` switches weapon (rebindable in `SETUP.INI`, and in the **Redefine keyboard keys** and **Redefine mouse buttons**
menus of the page, in its Controls section, see the settings below). The
**Steer with** choice in the page's Controls section rewrites that line and changes the running game too (the game looks
at the choice every frame: `wasm_control_set`), also in a mission; only a game that started with the DOS joystick
restarts for it. With the mouse the movement keys steer as well (`patches.mjs`): while one is held the ship flies by
them and the pointer goes with it, and moving the mouse takes over again. **Mouse smoothing**
(*Controls*, *Mouse controls*; on unless turned off, kept as `raptor.mouseSmooth`) is the original's way
of following the mouse: at each step of a mission the ship goes an eighth of the way to the pointer, at
most 10 pixels, so it glides after it. Off, it goes the whole way, still 10 pixels a step at most, so
it reacts at once and its top speed stays the original's (`patches.mjs`, `wasm_set_option(1, …)`). "Capture mouse" locks
the pointer so the cursor is driven by relative motion like the DOS mouse driver; without it the
cursor follows the pointer, also when it leaves the picture (it keeps steering at the edge). A click
on the game with the mouse captures it too (**Capture mouse on click**, in *Controls*, on unless
turned off, kept as `raptor.autocapture`): Esc frees it and the next click captures it again; a finger
or a pen never does, nor does the click that only closes the settings. While a finger is what is used
(a phone or a tablet) the bar has no Capture mouse button, and a finger lets go of a captured mouse. The
game draws the menu cursor from a timer service it starts at 15 calls a second, so the cursor
hopped 15 times a second however fast the mouse moved (the SDL ports of the game redraw it at every
refresh instead); `patches.mjs` starts it at 140, the game's own timer rate, and a menu now repaints
at the speed of the mouse (about 127 pictures a second against 14.5 measured before).
**The menus follow the pointer** (`patches.mjs`; the original looks at the mouse only while a button
is down): moving it over a button chooses that button, as the arrow keys do, so it is lit and `Enter`
and the arrows go on from it, with mouse steering too (where the original lights nothing). A cursor at
rest leaves the choice to the keys. In *Game Options* the arrow beside Detail, Music and Sound follows
the pointer over the three rows and *Exit* lights under it; the hangar already named its doors under
the pointer. F11
and F12 stay with the browser and never reach the game (any key press skips a cutscene), keys are
released when the tab loses focus or is hidden, and in fullscreen (Chromium) Esc reaches the
game's "Abort Mission?" instead of leaving fullscreen: hold it to leave. The browser's own fullscreen
(F11), which the Fullscreen API says nothing about, is seen through the media query `display-mode:
fullscreen` (not in a frame of another page): the frame gets the class `browser-full` and is laid out as
in the page's own fullscreen, and the bar's button shows *Exit fullscreen*; a click on it can only say to
press F11, as a page cannot end that fullscreen.

**Touch controls** (`shell/web/touch.js`, phones and tablets). Their settings are the list *Touch controls*
in *Controls*: *Show controls*, *Joystick sensitivity* and *On-screen keyboard*. *Show controls* is
Automatic (shown once the screen is touched, and on a device whose main pointer is a finger; hidden
again by a mouse), On or Off. While they show, *Steer with* has two more choices, the page's own
(`raptor.steer`): **Virtual Joystick**, the default there, a joystick that appears under a finger
anywhere on the screen (the buttons lie over it) and flies the ship; and **Touch**, where the finger on the picture is the
pointer, as in the menus, and the ship flies to it (no button pressed: Fire is its own; the game then
steers by mouse). In a mission at the right are *Fire* (held), *Auto* (keeps firing, remembered as
`raptor.autofire`), *Weapon* (the next special weapon) and *Bomb* (the mega bomb), with *Esc* and
*Pause* beside them. The buttons press the keys `SETUP.INI` gives those actions. The joystick presses
no key: its direction and strength are the ship's movement in pixels a frame (10 across and 8 up or
down at most, what the keys reach), whatever the game's own `Control=` says (`wasm_touch_stick`, and the patches in
`SOURCE/INPUT.C`); the game's pointer is kept on the ship meanwhile, so that mouse steering does not fly
it back when the stick is let go. *Joystick sensitivity* (50% to 250%, kept as
`raptor.stick`) multiplies how far the stick is out: at 100% the top speed is at the rim, higher it
comes sooner, at 50% the rim gives half of it. The page knows a mission is being flown because the game asks for the
stick each frame (`wasm_touch_playing`): in a dialog, the pause, a demo or a menu it does not, and
there a tap is a mouse click, with only *Esc* and *Keyboard*, which opens a keyboard, as *On-screen
keyboard* says (kept as `raptor.osk`): *Virtual*, the default, a small one the page draws
(letters, digits, delete, Enter, a key to put it away), or *Native*, the device's own. For
the pilot's name and callsign it opens by itself: the game's windows say when their field takes text
(`wasm_touch_text`, a patch in `SWD_Dialog`), and it closes when the field is left. Chromium is asked
to show it (the VirtualKeyboard API, once the page has been touched); a browser that opens it only for
a tap, as Safari does, opens it on a tap on the picture. While that keyboard is up the whole picture is made to fit above it, with the
bar put away (its height is what Chromium's VirtualKeyboard API reports, or what the visible part of
the window lost). While a mission is flown a finger on the picture does nothing, unless Steer with is Touch. The
joystick is [nipplejs](https://github.com/yoannmoinet/nipplejs) 1.0.4 (MIT), kept in `shell/web/vendor/`
with its licence, so the page loads nothing from other servers.

**Gamepad** (`web/gamepad.js`). The game knew only the joystick of the DOS game port, so the page reads the browser's gamepads and plays it with them, once a first
button press has made the browser show them. In a mission the left stick and the D-pad fly the ship through the touch joystick's way into the game
(`wasm_touch_stick`), and the buttons press the keys `SETUP.INI` gives the actions: *Fire guns* (A, right trigger), *Next special weapon* (X, right bumper), *Mega
bomb* (B, left trigger), *Esc* (Start) and *Pause* (Back). Elsewhere the stick and the D-pad are the arrow keys, A is Enter and B is Esc; a button held while a
mission starts or stops being flown does nothing until it is let go. *Controls, Gamepad controls* has the stick's sensitivity and dead zone and the buttons, kept as
`raptor.gamepad`. `wasm/tools/gamepad-test.mjs` tries it with a made-up gamepad.

Quitting the game shows *Game ended* and *Restart* and nothing else: the browser build leaves out the order screen the game shows after *Exit to DOS* (a patch in
`SOURCE/RAP.C`), and the page does not show the DOS program's goodbye text.

## Quick start: headless

```powershell
node wasm/build.mjs --version=RAP12R --release   # -> wasm/build/RAP12R-rel/  (add --ubsan for a UBSan build)

$env:RAPTOR_GAME_DIR = "<the retail game's folder>"   # retail data, read-only
node wasm/run.mjs --version=RAP12R --release --every=100 --max-presents=2000
```

All six versions (`RAP10S/R`, `RAP11S/R`, `RAP12S/R`) build, and all run with the v1.2 retail data: `build.mjs`
gives every version the item numbers of 1.2 by default (see "Game versions" above; `--layout=orig` restores the
original makefile's numbers for 1.0 and 1.1, which then need their own archives).

`run.mjs` copies the data it needs into `wasm/run/<tag>/` (the retail install
is never written to) and writes frames to `wasm/run/<tag>/out/`.
Options: `--dump=1,30,90` (present numbers), `--every=N`, `--dump-vsec=N`,
`--keys="ms:scancode,..."` (negative scancode = release),
`--mouse="ms:x:y:buttons,..."`, `--max-presents`, `--max-vsec`, `--timeout`.

## How it works

| Piece | What it does |
|---|---|
| `build.mjs` | Mirrors `SOURCE/` and `GFX/` into `wasm/build/<tag>/src` (stripping DOS `^Z` EOF bytes, applying `patches.mjs`) and compiles with the same include paths and `-D` version macros as the original makefiles. `--target=node` (default) or `--target=web`; `--layout=12` (default) or `orig`, the item numbers (see "Game versions"). |
| `patches.mjs` | Build-time patches applied only to the mirror, each with a reason. The reconstruction sources stay byte-identical so DOS builds are unaffected. |
| `compat/` | Shim headers for Watcom (`dos.h`, `conio.h`, `io.h`, `dpmiapi.h`, `dmx.h`) and the force-included `watcom_compat.h`. |
| `platform/asm_port.c` | C ports of the four assembly modules (971 lines), quirks preserved. |
| `platform/platform.c` | Emulated hardware: VGA DAC and a 70 Hz retrace bit, keyboard controller + IRQ1 vector, INT 10h/33h (mouse driver position and callback), DPMI memory, and the timer-service scheduler. |
| `platform/web_host.c` | Browser glue: real-time clock, the yield, paced input queues, exports the page reads. |
| `platform/interp.c`, `compat/interp.h` | Frame interpolation (see Video): records a mission tick's drawing calls, matches objects with the previous tick and redraws pictures in between. The hooks it needs are put into the mirrored sources by `patches.mjs`. |
| `platform/dmx_stub.c` | Headless build: silent DMX/Apogee API that reports every card as present and counts calls. |
| `platform/dmx_audio.c` | Browser build: the DMX API (`SFX_*`, `MUS_*`, `WAV_PlayMode`, card detects) on the audio engine. |
| `platform/audio/` | `audio_engine.c` (MUS sequencer, GENMIDI voice driver, 8-channel sample mixer), `audio_exports.c` (entry points for JS), and the four music synthesisers (see Sound below): `nuked-opl2-lite/` (Nuked OPL2 Lite, YM3812), `nuked-opl3/` (Nuked OPL3, YMF262), both third-party, unmodified and LGPL-2.1+; `tinysoundfont/` (TinySoundFont, MIT, plus the driver that feeds it the MUS events); and `own-opl2/` (the floating-point OPL2 model written for this port). Each folder has a `NOTICE.md` with its provenance. |
| `web/audio.js`, `web/audio-worklet.js` | AudioContext and AudioWorklet that pull samples from the engine; GENMIDI is read out of the player's own GLB. |
| `tools/glb.mjs`, `tools/audio-test.mjs` | GLB reader (list/extract items) and the offline audio test bench. |
| `tools/key-pictures-test.mjs` | Checks that every key picture of the shell is in `docs/shell/keys` under exactly the name the shell asks for, and no other (`--ref=<commit>` checks a commit instead of the index): git on Windows keeps the case a file first had after a rename in its case only, and Pages tells the cases apart, so Ctrl, Alt, the letters and the function keys of How to play were broken pictures on the site. |
| `tools/quit-test.mjs` | Quitting cleans up (shareware game, both builds, on the packed site, on a desktop of its own): the page says "Game ended" with no text of its own, a captured mouse is let go of (the pointer lock is a model in the test), the sound output is closed for good (a click, a key or the tab being shown again do not start it, and the mixer is not asked for sound), and Restart starts the game again with sound. |
| `web/glb.js`, `web/delta.js`, `platform/delta.c`, `tools/delta-check.mjs` | Delta Sector (see below): `glb.js` reads and writes GLB archives in the browser; `delta.js` makes `FILE0005.GLB` (the nine waves, the ending text and the ship computer's window with a fifth row) from the player's own `FILE0001.GLB` to `FILE0004.GLB`; `delta.c` is what the game needs besides the data (is the campaign there, the window and the text to use, and the progress kept after a pilot's data); the places in the game that use it are put in by `patches.mjs`; `delta-check.mjs` compares the result with the add-on's own installer, byte for byte. |
| `web/` | `index.html` (the loader), `host.js` (loading the game, its files and saves, the music, Delta Sector, the cheats), `shell-config.js` (what Raptor gives the shell), `raptor.css`, `raptor-icon.png` (the game's icon, copied from `beta/emuos/assets/images/icons/desktop/raptor.png` of EmuOS), `favicon.ico` (the icon of the tab: the one in the `raptor.exe` of a Windows build of the game, Raptor 0.8.2 by skynettx, which says it is licensed under the GNU GPL version 2: a pixel-art ship, all five of its images, 16, 24, 32, 48 and 256 pixels, as they are in the file; a tool that saves the icon group of an executable gives the same file), `soundfonts/`, and `shareware/` (Apogee's package, see above). |
| `shell/` | EmuShell, a git submodule (above). `shell/web/`: the stage, `bar.js` (the bar over the picture and its settings panel, with the remapping menus), `video.js`, `input.js`, `touch.js`, `page.js`, the WebGL / WebGL 2 and WebGPU renderers, the scalers as shaders with their tables, `ini.js` (reads and writes the keys of `SETUP.INI`), `zip.js`, `store.js`, `style.css`, `emupedia-logo.svg` and `emupedia-logo-xmas.svg` (the logo of the bar and of About Emupedia, and the Christmas one that `season.js` picks from December 20, December 19 in a leap year), `keys/` (the keyboard key drawings of How to play) and `vendor/`. `shell/native/scalers/`: the pixel-art scalers in C that are built into the module: EPX, MMPX, xBR, HQ2x and bilinear (C ports of the JavaScript in quadplay's `tools/scalepix.html`), Eagle, 2xSaI, Super 2xSaI and Super Eagle (from DOSBox's `render_templates_sai.h`) and Depixelizing Pixel Art (`depixel.c`, a port of depixel-js); `NOTICE.md` has the authors and licenses. `shell/tools/`: `scaler-test.mjs` (compares each scaler with its original), `scaler-gpu-check.js` and `scalefx-hybrid-check.js` (the shaders, in the running page), the generators of the hq tables, `hqx-compare.mjs` and `build-depixel.mjs`. |
| `shell/tools/build-depixel.mjs`, `shell/web/depixel-worker.js` | The Depixelizing scaler's worker: `depixel.c` built alone into `wasm/build/depixel/depixel.js`, and the worker script that loads it. |
| `serve.mjs`, `pack-web.mjs` | Local dev server; static deploy folder. |

### Time and yielding

The game busy-waits on `FRAME_COUNT`, which a timer ISR increments, and polls
ISR-updated state (`KBD_Key`, `PTR_B1`, `BUT_1`, ...) in spin loops. `FRAME_COUNT`
and every such read call `wasm_pump()`, which fires due timer services and
delivers queued input. That is the one place the game can give control back:

* **Headless**: the pump advances a *virtual* clock 250 µs per call. Spin loops
  terminate immediately and the run is deterministic.
* **Browser**: the pump reads real time. When 48 consecutive pumps find nothing
  due (the game is waiting), the game suspends until the next timer service is
  due; it also yields after 10 ms of continuous running so input and painting
  stay responsive. Asyncify or JSPI turns the C stack into something JS can
  suspend; `host_yield` in `web_host.c` is the single suspension point. While the
  tab is hidden the game stays suspended and the pause is not counted as game time.

Frame rate: a mission frame is 3 ticks of the 70 Hz clock (`RAP.C`: `while
( FRAME_COUNT - local_cnt < 3 )`), so the original runs missions at **23.3 fps**,
and so does this port (measured: 70.0 ticks/s, 23.33 presents/s, median present
interval 43.0 ms against 42.9 ideal). Menus and cutscenes draw at their own rates.

Timing precision matters more than speed here. A game frame that overshoots a tick
boundary takes an extra tick, and a fade steps one palette per vertical retrace,
a 1.4 ms window every 14.3 ms. The first browser build slept up to a whole tick at
a time and could sleep straight through that window, so fades ran 3x too slowly
(22.7 palette loads per second instead of 70). Now a poll of port 0x3DA tells the
sleep when the next retrace edge is, timers cover only the long part of a wait, and
zero-delay yields cover the last millisecond. A message-channel hop precedes each
timer sleep because Chrome stretches timers set inside timer callbacks to 4 ms.

`_disable()`/`_enable()` mask virtual interrupts so multi-variable reads stay
atomic. Port 0x3DA follows a real 70 Hz cadence, so palette fades take the time
they took on a VGA card.

### Video, input, files

* **The page is the picture**: there is no title, no notes and no log box around it (the frame takes the whole window), so what used to be written
  there is in the settings (*How to play*, *About*) or said for a moment over the picture (the hint that sound starts after the first click or key
  press, and the warning, kept in the settings panel too, that this browser keeps no game files or saves). What the page and the game print
  goes to the browser's console, each line starting with `[raptor]`.
* **The bar** is one row over the bottom of the picture (*Bar position*, below, can move it to another edge), like the one of EmulatorJS (inside the frame, so it is there in fullscreen too): the
  Emupedia logo at its left end (22 pixels, a link to the Emupedia site, with a bubble that says *Emupedia Shell (EmuShell) 1.0*; which site, see *About Emupedia* below), then icon
  buttons for *Capture mouse*, *Widescreen filler* and *Aspect ratio*, then the frame rate readout (in the bar's own font), *Sound* with a volume slider
  that opens when the pointer is on it (above the button, or, with *Vertical volume slider* off, lying down at its right, growing out of the button inside the bar, which takes room while it is open; the button shows the muted icon at volume 0), the *Settings* gear and *Fullscreen*. A switch that is on is orange with a dot under its icon; a button's
  name and explanation show in a bubble above it when the pointer rests on it (one bubble style for the buttons, the logo and the rows of the settings: `.tip` sets its own font, because inside a `<button>` it
  would otherwise take the browser's small button font, not scaled by the UI Scale, while one inside a link or the panel takes the bar's, which made them differ). The bar stays over the picture by default (*Keep game bar visible*, in the settings, on unless turned off,
  kept per browser as `raptor.bar`). With it off, the bar comes when the pointer is within about 40 pixels of the
  bottom edge of the picture, or of the edge it is on (or a finger or pen touches it, or a button has the keyboard focus), and goes about three seconds after the pointer
  left it; it stays while the pointer is on it and while the settings are open. Kept visible or not, it stays away while the mouse is
  captured (also when F11 or fullscreen changes meanwhile). Because the mouse steers the ship, a bar not kept visible will also come when you steer
  to the bottom of the picture; it is thin (37 pixels, with 26 pixel buttons) because the game has buttons of its own at the bottom of its screen
  (the F1 help), and only the buttons (the logo too), the volume slider and the panel take the mouse: a click on any empty part of the bar goes to the game under it. The picture hides the mouse cursor (the game draws its own), but over the bar, anywhere in its rectangle and so in the gaps between the buttons too, the cursor is shown, and the bar stays while the pointer is on it.
  **Bar position** (*User Interface*; *Bottom* by default, *Top*, *Left side* or *Right side*; kept as `raptor.barpos`) is the edge of the picture the bar is on. At the top its bubbles, the volume slider
  and the settings go downwards. At a side the bar is a column of the same buttons, from the logo down, with the frame rate readout on two lines in the width of a button; the bubbles and the settings open beside
  it, toward the picture, the upright volume slider still rises from the sound button (over the buttons above it) and the lying one goes beside the column. A column too long for the picture is treated like a
  row too long for it (the readout leaves, then the whole UI shrinks). In a window narrower than 560 pixels the settings sheet stays at the bottom, whichever edge the bar is on. The FPS counter over the
  picture keeps clear of the bar and of the minimal icon, and with a bar at the top the toast shows under it (`data-barpos` and `data-mini` of the frame).
  **Minimal game bar** (*User Interface*, off by default, kept as `raptor.barmin`), for playing with the mouse, which reaches the edge of the picture often: instead of the bar there is a single icon, the
  Emupedia logo, in a corner of the picture (a button of its own, `#b-mini`), and it shows only when the pointer comes near that corner (within about its own size of it), not anywhere along an edge; a finger
  or pen anywhere on the picture still shows it, and *Keep game bar visible* keeps it there. A click on it (or Enter on it) opens the whole bar where *Bar position* puts it, and the icon goes. The bar is
  there for five seconds at least, time to reach it across the picture, and while the pointer, the keyboard or the open settings are on it; then it hides and the icon is the only thing again (also with
  *Keep game bar visible*, which then keeps the icon). While the bar is closed nothing of it takes the pointer, so a click there goes to the game, and the keyboard coming to one of its buttons opens it. A
  click with the mouse leaves the keyboard with the game; Enter on the icon goes on to the settings button. Turning the option on from the settings keeps the whole bar until the settings are closed.
  **Minimal bar corner** (below it, greyed while the bar is not minimal; bottom left by default, kept as `raptor.barcorner`) puts the icon in any of the four corners of the picture. It places the icon only:
  where the bar opens is for *Bar position* to say. In the top corners the icon's bubble goes downwards.
  **A first-time hint:** when the game starts with the minimal bar, the icon shows with its bubble held open ("Emupedia Game Bar: Click or tap here for the settings and more options.", on touch screens too,
  which have no other bubbles) for seven seconds, then both go; this happens at every start until the icon has been clicked once (`raptor.barhint`).
  The **settings** (the gear) are a panel above the bar (below it when the bar is at the top, beside it when it is at a side). Its first list starts with five sections, *Game*, *Video*, *Sound*, *Controls* and *User Interface*, each showing its choice
  and opening a list of its own, with the arrow at the top going back one level: *Video* has *Renderer*, *Frame rate*, *Aspect ratio*, *Scale*,
  *Scaler*, *Effects* (a list of two, *Scanlines* and *Screen effect*; the row says what is on: *CRT + scanlines*, *Fake scanlines 100%*, *Off*), a *Brightness* slider (50% to 200% of the picture alone, under the scanlines, which it makes up for; 115% by default, kept as `raptor.brightness`), *Quick fades* and *Sub-pixel scroll* (greyed while the frame rate is Original) (what the picture is drawn with first, then how often, in what shape, how large, by which scaler, and the scanlines over it); *Sound* has three volume sliders: *Music* and *Sound FX* (0 to 100%, the same two settings as the sliders of the game's Options window, 80% and 60% by default, kept as `raptor.musicvol` and `raptor.sfxvol`; see *The two volumes* below) under *Master* (the one of the sound button of the bar, 0 to 100%, double-click for 80%; its icon is a speaker with waves, and a speaker with a cross at 0 and while muted, and a click on the icon mutes or unmutes, so there is no separate Mute switch), *Music device* (the chip or synthesiser; *General MIDI* opens the list of SoundFonts and the choice shows the one picked in parentheses) where *Load SoundFont…* says whether
  one of your own has been loaded; *Controls* has *Steer with* (keyboard or mouse), the list *Touch controls* (see above), *Redefine keyboard keys*, *Redefine mouse buttons* and *Capture mouse on click* (see above); *Game* has *Version* (1.0, 1.1 or 1.2: see "Game versions" above), the *High detail* switch (below), the *Delta Sector* switch (below) and three sections of its own, *Cheats* (the *God mode* switch, below), *Easter eggs* (below) and *Saved Data* (the list of the game saves, *Export data*, *Import data…* and, last in it, *Forget data*: see below); *User Interface* has the *FPS counter* (off, in the game bar, or the corner of the counter over the picture), *Widescreen filler* (the same switch as the button of the bar), *UI Scale* (a slider, below), *Vertical volume slider* (on, the default: the bar's volume slider stands upright, opening from the sound button; off: lying down beside it; kept as `raptor.volvert`), *Bar position*, *Minimal game bar* and *Minimal bar corner* (all three above) and *Keep game bar visible*. A row for a
  dropdown opens the list of its choices (greyed ones stay greyed, a tick marks the current one, the list stays open so scalers can be compared one
  after the other, and the arrow at the top goes back). The *Scaler* list is grouped by family, one row each (the one that has the chosen scaler in it shows its name, has the tick of a chosen option in front of it (every family row has the column of the ticks, so that the names line up) and is scrolled into view; a row opens a list of its own with the scalers of that family, and the arrow at the top goes back to the families): *Native* (the three browser filters, *Pixelated*, *Smooth scaling* and *Sharp scaling*), *Resampling* (the bilinear scalers, with *Bilinear+* and its gamma form and SameBoy's three, then *Bicubic* and *Lanczos 3*: every pixel of the result is a fixed mix of the pixels near it; then *FSR 1*, whose mix follows the edge it finds, and *FXAA*, which smooths the edges of the bilinear picture), *ScaleFX* (which has *Scale2x (EPX)*, *Scale3x*, the anti-aliased Scale2x and Scale4x, *Scale2xPlus*, *Super 2x*, *Ultra 2x* and *DES 2x*, *Scale2xSFX*, *Scale3xSFX*, the *EPX* variants B and C, *Scale2k*, *Scale3k*, *Scale4k*, *AdvInterp2x* and *AdvInterp3x*, ScaleFX and ScaleFX-Hybrid, and last *MMPX* and *MMPX Advanced*), *Eagle and 2xSaI* (with *2xPM*, *2xSaL* and the *xSoft* scalers), *hqx and OmniScale* (with the *Smart* versions of the three hqx, *LQ2x, LQ3x, LQ4x*, *2xScaleHQ* and *4xScaleHQ*), *xBR* (with *xBR 3x* and *xBR 4x*, *SABR*, *Edge 2x*, *Edge 3x*, *DDT* and *cut1* to *cut3*), *Reverse AA*, *RotSprite and cleanEdge* (the enlargements of *RotSprite*, 8x, and *Fast RotSprite*, 3x, and *cleanEdge*, with its three settings below its choices: *Slopes*, *Line width* and *Highest colour*, the ones of its page, torcado.com/cleanEdge, for the GPU renderers) and *Vector*, which has the two *Depixelizing* choices (worker and page thread); the families follow the lineage page of the shell (`docs/scaler-family.html`), and the numpad + and - still step through all the scalers, family by family. Then, between separators, *Use my own game files* (shareware only),
  *How to play* (see below) and last the *About* section, a list of two: *About Raptor: Call of the Shadows* opens the game's icon (`raptor-icon.png`, the Raptor icon of EmuOS) with the name and a short description of the game (and for the shareware game what that is), then
  *About Emupedia* the Emupedia logo with the name and the description Emupedia gives itself (a link to `https://<domain>/beta/emuos/`, the domain being that of the top window when it is emupedia.net, .org or .games or emuos.net, .org or .games, and emupedia.net otherwise; the link's text is the domain, and the logo of the bar goes to the same place), each as a view of its own (no scrollbar at a normal window size, and the arrow at the top goes back). On a window narrower than 560 pixels the panel
  is a sheet at the bottom of the window (tap outside to close it). The arrow keys, Home, End, Enter, Left and Escape work it, and the game does not
  see keys typed while the bar has the focus. Every row of the panel has a bubble like the buttons of the bar (at the left of the panel, level
  with the row: the name in bold and what it does under it), and so has every choice of every dropdown: what each scaler, scale, renderer, scanline
  mode, frame rate, way of steering and music chip does. The texts are `data-help` attributes of the `<option>`s in `index.html`; there is no browser
  tooltip on the rows. The bubbles place themselves so that all of each is inside the picture and none covers the bar: a bubble of a button of the
  bar moves left as far as it takes (the buttons at the right end) and is never wider than the picture; a bubble of a row goes at the left of the
  panel, else at its right, else (a narrow picture, the panel taking the width) narrowed to the larger side when that leaves it 120 pixels, else
  above the panel (and above the bar when the sheet is below the picture), made wider and then cut off at the picture's edge if its text is
  taller than the picture. With the bar at a side the bubble of one of its buttons is beside it, level with it; with the bar at the top it is below it, and a row's bubble that finds no room at the sides
  goes below the panel. The text of a dropdown's own row is the start of its long description (whole sentences until there are 120 characters, 300 at most), as the choices have bubbles of their own.
  How it is made: the dropdowns and the buttons that are not on the bar stay in the page as real controls (`#settings-model`, hidden), which
  the shell's other parts and `host.js` read and set (shortcuts, saved choices and the numpad keys among them), and `shell/web/bar.js` builds the panel from them,
  rebuilding it whenever one of them changes, so it always shows what they say; the icons are drawn in the page (no icon font or file).
* **UI Scale** (a slider in the *User Interface* section of the settings, before *Keep game bar visible*): how large the game bar, its bubbles and the settings are, 75% to 400% in steps
  of 5; the number shows beside the slider. **Until a size is chosen it follows the window** (`autoUi` in `bar.js`): 100% at 640x400, in proportion to the smaller of the two sides, in steps of a quarter, never under
  75% nor over 300% (800x600 125%, 1015x800 150%, 1280x720 175%, 1280x800 200%, 1920x1080 250%, 2560x1440 300%, a 390 wide phone 75%), and it moves with the window, into and out of fullscreen too. A size chosen
  with the slider is kept and stays whatever the window does; a double-click on the slider forgets it and follows the window again. (Until 2026-12-03 the default was 150% everywhere, which in a 640x400 window had the
  panel cover most of the picture. A browser that has a size kept from before keeps it: double-click to drop it.) It is real size, not a zoom or a transform: `style.css` gives the frame `--u: calc(1px * var(--ui, 1))` and every size of
  the bar, the bubbles and the panel (the buttons, icons, text, paddings, the width of the panel, the keys and the mouse of How to play) is a number of `--u`, so what the page measures
  of them (where the bubbles go, how high the panel can be, where the bar's zone at the bottom edge is) stays true at any size; hairlines (1 pixel borders) and focus rings keep their width,
  and the FPS counter over the picture follows the size too (its text, padding and margins; a corner on the edge the bar is on sits one bar height and a margin in from that edge, so it stays clear of the bar at any size), as do the
  messages over the picture (the toast of a shortcut key or of "Sound starts after your first click or key press", which wraps if it would be wider than the picture, and the screen when the game has ended, with its text and Restart). `bar.js` sets `--ui` on the frame from the choice, which is kept in this browser as `raptor.ui` (so
  Export data and Import data carry it with the other settings). The slider is a real range input: the number follows the pointer while it is dragged, and the size is applied a third of
  a second after it is let go of, because the panel is anchored at the end of the bar (the bottom right, for a bar at the bottom) and changing its size under the pointer carries the slider away from it (and so a double-click, which goes back
  to the window's size, still finds the slider where the first click left it); the left and right arrows change it by 5 and apply it as well, Up, Down, Home and End leave the slider like the rows (until 2026-12-03 Left left the view
  instead of moving a slider, the volume's too). The slider takes any whole percent, but when it is dragged to within 4 of a quarter (100, 125, 150 ...) it sticks to it (`snapUi` in `bar.js`); the arrows do not stick. The panel is not
  rebuilt while the size changes (the slider's value is not part of what decides that), so the slider keeps the pointer and the keyboard focus. **The bar always has to fit the picture**, or the Settings
  button, and with it this slider, could not be reached, so `fitBar` in `bar.js` measures the real layout in steps: when the last button would be past the picture's edge the bar's frame
  rate readout leaves (class `bar-tight`); if the buttons still do not fit the whole UI is made smaller than the size chosen, just enough (down to 40%): 400% on an 800 pixel window is
  370%, on 640 pixels 296%, on 420 pixels 194%, while 400% fits as it is from about 900 pixels. The slider keeps showing the choice, and the size comes back when the window grows; it is
  measured again when the picture changes size, when the readout's text changes (empty at first, then as wide as the number) and when the FPS counter's choice or the UI Scale changes. A
  bubble of the bar that is taller than the room above its button (the Settings bubble is long, at 400% in a small window) is made as wide as the picture and, if that is not enough,
  cut off at its top edge. Checked in a 1263 pixel window at 75%, 100%, 135%, 150%, 200%, 300% and 400% (the bubbles of the six buttons and of nine rows stay inside the picture, the corner
  counter stays above the bar), a 1920 pixel one at 400%, and for 28 pairs of 320 to 1263 pixels wide and 100% to 400%, with no button outside the picture in any.
* **Sliders and switches** follow the UI Scale too. The two range inputs, the UI Scale and the volume of the bar, are drawn by `style.css` (`appearance: none`, one rule for the
  WebKit and Blink pseudo-elements and one for Firefox's): a native range input keeps its own thin track and small thumb whatever the page is scaled to, so at 300% it was a hairline.
  The track is 6 `--u` and the thumb 16 `--u`; the filled part is `--p` of the input (the share of the track), which `bar.js` keeps up to date when the slider is dragged or
  moved with the keys and when the page sets the value (it wraps the value property of those inputs: the shell sets the volume that way). The volume slider is vertical and opens above the sound button, while the pointer or the keyboard is on the button or on it: it is the same horizontal input turned a quarter round about its
  left end (so a louder volume is higher), on a dark pill so that it can be seen over the picture; an invisible strip above the button bridges the gap, so that it stays open while the pointer
  crosses it, the sound button's own bubble goes above it, and while it is closed it takes no mouse events. (A screen with no hover opens it when the sound button is touched.) The rows that were On or Off in words (*Widescreen filler*, *Quick fades*, *Sub-pixel scroll*, *Keep
  the game bar visible*) are toggle switches (a track and a knob that slides, in the accent colour when on, dark with the accent knob on the row the pointer is on): the state is
  `aria-checked` of the row, which the stylesheet draws, so screen readers and the keyboard (Enter) work as before. The Firefox rules were written from its documentation and not run:
  only Chromium was available for the checks.
* **Saved Data** (a section of *Game* in the settings): *Game saves* lists the pilots the game has saved in this browser, one row each with the
  pilot's name (and callsign when it is another) and the money the pilot has (the row's bubble gives the file and its size), or says that there are none yet;
  below it *Export data* downloads a ZIP file (`raptor-save-data-YYYYMMDD.zip`; the shareware game keeps its own saves and exports those) with everything the browser keeps for the
  game: `SETUP.INI` (the keys, the mouse buttons and the other choices of the game) and every saved pilot, which are the game's own files, so unpacked into the folder of a DOS or Steam copy
  they are used there; `raptor-web-settings.json`, with **all the settings of the page** (everything it keeps in `localStorage` under `raptor.`: scaler, scale, shape, renderer,
  scanlines, frame rate, widescreen filler, quick fades, sub-pixel scroll, FPS counter and its corner, volume and mute, the direction of the volume slider, music chip, UI Scale and the bar's own choice); and the SoundFont, under its own file name, when
  you loaded one. *Import data…* is the way back, in this browser or in another: it takes that ZIP (or the loose files `CHAR0000.FIL`…, `SETUP.INI`, `raptor-web-settings.json`,
  a `.sf2`), sorts what is in it (a saved pilot has to read as one; a file that is not one is named as "not used", never kept), lists what it will do in a confirmation (the pilots by name,
  how many settings, SETUP.INI, the SoundFont, and which edition the file came from) and then keeps it: saved games with the same number are replaced and the others stay, SETUP.INI and the
  settings become the ones in the file (a setting the file does not have goes back to its default), and the page reloads to start the game with them. The page makes and reads the ZIP itself
  (`shell/web/zip.js`: the writer stores the files as they are with a CRC-32 for each, and checked with Python's `zipfile` finds it sound; the reader takes stored and deflated files, with the
  browser's `DecompressionStream`, from any folder inside the ZIP, and checks each CRC; checked with a deflated ZIP made by Python, a corrupt file and a file that is not a ZIP). A round trip
  (two real saves, a remapped `SETUP.INI` and eleven settings exported, everything changed, then imported) gives the saves back byte for byte, the INI and the settings as they were. Last is *Forget data* (the old button: it asks first, then deletes the game files, the saved games and the SoundFont kept in this
  browser and reloads). The game saves its pilots as `CHAR0000.FIL` to `CHAR0009.FIL` (`SOURCE/LOADSAVE.C`), each a `PLAYEROBJ` (`SOURCE/PUBLIC.H`) that
  it encrypts with `GLB_EnCrypt` (`GFX/GLBAPI.C`): a chain cipher in which every byte is the plain byte plus the key's byte plus the encrypted byte before it, with the key
  `CASTLE` (`gdmodestr` in `RAP.C`) starting at the seed 25 (`SEED`). `bar.js` undoes it for the first 40 bytes only, the name (20 bytes), the callsign (12), the
  picture (4) and the money (4, a DWORD), which is all the list needs; a file that does not read as printable text is listed by its file name as
  "unreadable". Checked on two real saves of a DOS install (names, callsign and money as the game shows them). The page reads the files from the module's file
  system (`host.js`: `saveNames`, `saveBytes`), so a pilot shows up as soon as the game has saved it.
* **Delta Sector** (the *Game* section of the settings, on by default; the registered game's only): the community fourth campaign of nine waves from
  [raptor-reclawed](https://github.com/Alexbeav/raptor-reclawed) (GPL-2.0, by Alexandros Mandravillis), which weaves the terrain of the three sectors into new levels.
  *How the data is made*: nothing is downloaded and nothing of the player's files is changed. When the game starts, `web/delta.js` cuts the nine maps from the player's own
  `FILE0001.GLB` to `FILE0004.GLB` by a recipe of nine lines (each wave is the start of one sector's wave, the middle of another's turned around left to right, and the end of a
  third's, the cuts at rows that are mostly the plain tile, and the enemy groups carried along in the order the game's forward-only spawn cursor needs) and puts them, with the ending
  text and a copy of the ship computer's window that has a fifth row, into an archive, `FILE0005.GLB` (about 120 KB, 30 to 60 ms), which is made once and kept in the browser's storage beside the game files (`app/delta.glb`; it is not a game file and not exported): the archive carries a signature of the game files it was made from (their sizes and a hash of the first 8 KB of each, which holds the table of items, and the number of the way it is made), and the page uses the kept one when the signature is the one of the files in hand and makes it again, and keeps it, only when it is missing or the files are others. *Forget data* deletes it with the rest. Checked: an empty store makes it (58 ms) and keeps it, the next start uses the kept one, a damaged one is made again, switching Delta Sector off leaves it where it is. The game looks for
  six archives (`GLB_InitSystem ( argv[0], 6, ... )`) and the retail game has five, so it finds the sixth by name like the others. The recipe and the ending text are the add-on's; the splice is
  a port of its Python installer (`install_delta_sector.py`) and of its C++ (`delta.cpp`), whose rules (plain rows, tie-breaks, the order of the groups) are kept decision for decision.
  `node wasm/tools/delta-check.mjs` builds the archive from the game files and compares each map, the ending and the window with what the installer makes: all eleven are the same bytes.
  *How the game uses it*: the sources already have room for a fourth campaign (`gameflag[4]`, `game_wave[4]`, `flatlib[4]`, `FLATSG4_ITM` and `SPRITE4_ITM` in the retail `FILE0004.GLB`, and a tile set
  number in every cell of a map, which is why a level can mix the tile sets of the others), so `patches.mjs` only adds the places that choose, play and end it: a DELTA SECTOR row in the ship computer (and
  the D key; with the window respaced to fit five rows), its name on the loading screen, its music (the add-on's table, each wave the music of the sector its middle was cut from), the ending (the third sector's film,
  then the add-on's text), the way on (after Outer Regions comes Delta Sector, after Delta Sector Bravo Sector again), and for a new pilot the level they chose also for Delta Sector. Without `FILE0005.GLB`
  (the shareware game, the switch off, or game files that already have a `FILE0005.GLB`) the game does what it did; game files that the add-on's own installer has already changed are used as they are.
  *Saves*: a pilot's progress in Delta Sector does not fit in the pilot file (three sectors' room, and the original game reads it as it is), so it is kept after the pilot's objects: twelve bytes (`DS04`, the wave,
  and whether the pilot is in Delta Sector), encrypted like the rest. The game reads only what it needs, so the file is still one the original game can load (it sees the pilot in Bravo Sector, as the
  header's sector is written as 0 when the pilot is in Delta Sector), and it is one file, so Export data, Import data and deleting a pilot take the progress along. A pilot saved while Delta Sector is switched off keeps the tail the file had (`DELTA_PeekProgress` reads it before the file is cut; checked: the file was rewritten and the tail was the same), so
  turning the switch off and on does not lose a pilot's wave. A file from raptor-reclawed
  (which keeps the wave in a side file, `.SG4`, not read here) opens at wave 1 of Delta Sector if the pilot was in it.
  *Checked*, in Chromium (WebGPU) with the data the page was built against: the ship computer shows the fifth row and the D key and the row choose it; the loading screen reads DELTA SECTOR WAVE 1; waves 1, 5 and 9 were flown
  for several seconds each (enemies spawn, the terrain is the mixed one); a pilot saved after choosing Delta Sector grew from 136 to 148 bytes with the tail `DS04`, wave 0, in-it 1 and the header's sector 0, and
  one made with a tail (wave 5) loads in the pilot list and AUTO-PILOT starts DELTA SECTOR WAVE 5; both builds of the page (Asyncify, JSPI) start with it and the shareware one says it needs the registered game. With
  God mode on (the *Cheats* section, in which Esc and then No ends a wave as won): finishing wave 9 of Delta Sector plays the third sector's
  film, shows the add-on's ending text and returns to the hangar, and the next mission is Bravo Sector wave 1; finishing wave 9 of Outer Regions leaves the next mission at DELTA SECTOR WAVE 1. *Not checked*: nobody has
  flown a whole Delta Sector wave without god mode; the music of each wave was not listened to; Firefox and Safari; and the difficulty a pilot has in Delta Sector after finishing it (the game's own code, with `plr.diff[3]`).
  The same session found a bug that was already in the port and is fixed in `patches.mjs`: loading a pilot who has no special weapon (a pilot saved before buying one) trapped with "memory access out of bounds"
  (`OBJS_IsEquip ( EMPTY )` reads `p_objs[-1]`, which DOS tolerated and wasm does not).
* **Cheats** (a section of *Game* in the settings): *God mode*, the game's own, which the DOS program turns on when its environment variable `S_HOST` is `CASTLE` (`godmode` in `RAP.C`). A browser has no such variable,
  so the page keeps the choice (`raptor.god`, in Export data with the other settings), the game reads it as it starts (`wasm_godmode_start`, put into `main` by `patches.mjs`) and the switch changes the game's
  flag at once through `wasm_set_godmode` (`web_host.c`), also in the middle of a mission. What the game does in it, read from the sources: damage never lowers the shield (`OBJS_SubEnergy`, `OBJECTS.C`), the low
  shield warning is silent (`RAP.C`), the ship computer's keys Z, X and C choose the sector and Q, W, E, R, T, Y, U, I and O the wave 1 to 9 (`WINDOWS.C`), Esc in a mission ends the wave as won once "Abort Mission ?" is
  answered No (`RAP.C`), F8 shows a small debug display (the pilot's level number and the palette's colour boxes), the order screen after quitting and the credits screens at the start are left out, and a new pilot
  made while it is on starts with 876,543 more credits, every weapon, four mega bombs and the damage detector (`WIN_Register`). The page's text says so under the switch. It was used to finish waves of
  Delta Sector without flying them (see above).
  The second switch, *Death Ray* (the registered game only; on, as in the original), is the cheat on the Backspace key (`RAP.C`): hold it in a mission and the ship gets a Death Ray and three shield energies at every frame
  and the score (the money) goes back to zero. It is kept as `raptor.deathray` (in Export data), given to the game as it starts and changed at once through `wasm_set_egg` (`web_host.c`), the same call as the Easter eggs use; turn it off
  so that a stray Backspace does not set it off.
* **Easter eggs** (a section of *Game* in the settings; the full account, with what the levels hold, is in the *Easter eggs* section of [`docs/raptor-family.html`](docs/raptor-family.html)):
  the things the DOS game keeps hidden, each switchable here. *Developer birthday* is *By the calendar* (the game's own: it looks at the date of the computer), *Never*, or one of the six developers
  (Scott Host, Dave T., Jim M., Bobby P., Rich F., Paul R.) whatever the date is; it decides the theme sample at the Apogee screen, the sound played when leaving the game and, for Scott Host, the secret enemies.
  *Secret enemies* opens the joke enemies of the missions (apes that throw coconuts, dinosaurs, cows, people, platoons, eagles and two ships: 110 placements in 20 of the 27 waves of the registered game) without
  the light code of the ship computer, the way Scott Host's birthday does; the ship computer then shows its lights 1 and 3 lit. *Taiwan edition* shows the warning screen and the second logo that version 1.2
  has and no program turns on; it is read as the game starts, so the section offers to restart.
  The choices are kept in the page (`raptor.egg.bday`, `.secret` and `.taiwan`, in Export data), given to the game as it starts and, but for the Taiwan edition, changed at once through
  `wasm_set_egg` (`web_host.c`). In the game they are five small patches in `patches.mjs` (the "Easter eggs" group) and a few lines in `platform.c`: after `RAP_Bday()` the page's choice replaces `bday_num` and
  `bday_flag`, the two `if ( bday_flag )` tests of `WIN_ShipComp` also accept the secret-enemies switch, the Backspace test reads the switch of *Death Ray* (in *Cheats*), and the Taiwan block that `#ifdef TAIWAN_VERSION` keeps out runs when asked. With nothing chosen
  every one does what it did. The headless build reads `RAPTOR_BDAY` (-1 date, -2 none, 0 to 5), `RAPTOR_EGG_SECRET`, `RAPTOR_TAIWAN` and `RAPTOR_NO_BACKSPACE`. Checked in the page: the chosen birthday reaches the game (its console
  line `Birthday() = Dave T.`), the Taiwan notice shows before the credits, and the ship computer opens with the lights lit; the exit sound was not listened to and the apes were not flown against.
* **How to play** (in the first list, before *About*): not a fixed text but a picture of the controls as the game has them **now**: it reads `SETUP.INI` each time it is drawn, so a key or mouse button
  remapped under *Controls* shows at once. The steering that is in use (*Steer with*) comes first with an *in use* mark. The mouse is drawn with its three buttons coloured by what each does
  (guns orange, special weapon blue, change weapon green, mega bomb red; the same colours are the dots by the keys), with the name of the action beside each button. The keyboard shows the move
  keys as a cluster, then the keys for the guns, the special weapon, changing it and the mega bomb, each on a drawing of a key (`shell/web/keys/*.svg`, from Kai Noack's [Free Keyboard Graphics and Key Icons for Screencasts](https://github.com/q2apro/keyboard-keys-speedflips) (speedflips, 2014, public domain), cut from
  [Computer keyboard US.svg](https://commons.wikimedia.org/wiki/File:Computer_keyboard_US.svg) on Wikimedia Commons (Incnis Mrsi, after Oona Räisänen's *Computer keyboard Danish layout*), public domain): any key the game can be given has a drawing (letters, digits, function keys, arrows, Ctrl, Alt, Shift, Space, Backspace, the keypad, as on a real pad: the set's own `keypad-0.svg` to `keypad-9.svg` with Home, End, PgUp ... under the digit and a double wide 0, `keypad-period`, `-minus`, `-asterix` and `-slash`, and the "+" as the tall key of a real pad, `keypad-plus.svg`, which `style.css` draws two keys high (its own height is 109.2 against 53.5, so it keeps its width); nothing here is drawn or generated by this port. An earlier version of this page wrongly took the set to have no keypad keys and drew its own `NUM_*` ones, then a shortened "+"; they are gone), and the two
  that are two keys tall (Enter and the keypad's Enter) are drawn as text on a key of the same look. Then the number keys that choose a special weapon directly (1 to 9, 0 and -: `RAP.C` calls
  `OBJS_MakeSpecial` on them; it only works for a weapon you have), what P (pause), F1 (the game's help) and Esc (abort the mission, with a question) do, and the shortcut keys of the page
  (numpad + and - for the scaler, numpad / and * for the Scale, Num Lock for Sub-pixel scroll, numpad 0 to 3 for the renderer, Esc to let go of a captured mouse, each on the cap of its key). With *Death Ray* on (the registered game) a row for Backspace says what it does. The four buttons (guns, special, change, mega) are read by the game for the keyboard
  whichever way the ship is steered (`IPT_GetButtons` in `INPUT.C`), so they are listed for the mouse too; the move keys only count when steering with the keyboard.
* **Remapping the keys and the mouse buttons** (the *Redefine keyboard keys* and *Redefine mouse buttons* lists of the settings' *Controls* section): the game has its own bindings, in
  `SETUP.INI` (`IPT_LoadPrefs` in `SOURCE/INPUT.C`: `[Keyboard] MoveUp, MoveDn, MoveLeft, MoveRight, Fire, FireSp, ChangeSp, MegaFire` as set 1 scancodes in
  decimal, defaults 72, 80, 75, 77, 29, 56, 57, 54; `[Mouse] Fire, FireSp, ChangeSp` as the number of the game button that the left, right and middle
  button press: 0 guns, 1 special weapon, 2 change special weapon, 3 mega bomb), so the menus edit that file (through `shell/web/ini.js`, which reads and writes
  the file that `host.js` keeps in the module's file system and in the browser's storage). *Redefine keyboard keys* lists the eight actions with their keys; a click on one waits
  for a key (Esc leaves it as it is; F11 and F12, which are the browser's, and keys the game has no scancode for are refused; the arrows and the keypad
  keys that share a scancode are one key to the game, as on a real keyboard), and a key that another action has changes places with it, so no key is
  bound twice. *Redefine mouse buttons* lists the three buttons, each opening the list of the four actions. *Reset the keys* and *Reset the buttons* write the game's
  defaults. The game reads the file only when it starts, so a change shows a note and a *Restart the game* row (a first click arms it and says that a mission in
  progress is lost, a second within six seconds restarts; the question is in the panel because a browser may block `confirm()`, and Delta Sector and the Taiwan edition ask the same way). While a key is waited for every key goes to the menu first, the numpad shortcuts included
  (the shell creates the bar before its other parts).
* **Menu animations** (the settings panel; `style.css` and `render()` in `bar.js`): the panel grows from the gear and fades out when it closes; the rows of a list come in one after the other (staggered by their number in `--i`,
  at most ten steps), from the right when a section opens, from the left when it is left and from below when the panel opens; a row's highlight fades in, a pressed row gives a little, the arrow of a section leans into it and
  the one of the back row away, a choice's tick pops in, and a switch whose state changed is drawn as it was and then given the new state a frame later so that its knob slides (the panel redraws rows
  from scratch, which would otherwise make it jump). Only a change of view animates: a list that is merely redrawn does not move. With `prefers-reduced-motion` all of it is off. Escape and the left arrow now
  go back one level, not to the first list.

* **Menu icons** (the settings panel; `ICON` and `ICON_OF` in `bar.js`, `.ico` in `style.css`): the rows of the sections, the switches and the actions have a small line icon in front
  of the label (a monitor for Video, a speaker for Sound, a gamepad for Controls, a jet for Game, a shield for God mode, a bolt for Death Ray, an egg for Easter eggs, a floppy disk for Saved Data, arrows for the move keys, and so on),
  chosen by the label of the row (a row can also name its own with `icon`); the choices of a list (they have a tick), the pilots and the texts have none. The drawings are 24 by 24 line drawings made for this page, in
  the grey of the values; they take the colour of the text when the row is lit and the accent colour while a switch is on.
* **Video**: the page scans the emulated VGA aperture and DAC out to a 320x200
  canvas on every animation frame (a CRT scans out continuously). A cheap hash
  of the VGA contents skips the conversion and upload when nothing changed, which
  matters on a 144 Hz display showing a 23 fps game. "Aspect ratio" (the button of the bar, or the *Aspect ratio* list of the Video section, which say the same) cycles 4:3 (the
  original; the game draws 320x200 for a 4:3 monitor), 16:10 square pixels (the default
  of a new browser), and stretch-to-fill; the stage uses the whole window, so a 2560x1080 screen gets a
  picture as large as its height allows (fullscreen: 1440x1080 for 4:3).
* **Scaler** (a dropdown, remembered per browser; it was called Scaling) is how the 320x200 picture is enlarged. A new browser gets **ScaleFX** (with
  a Scale of 3x and fake scanlines at 100%, see below, and the FPS counter in the game bar); one whose renderer cannot run it (no float
  textures) gets *xBRZ* instead, and the 2D canvas *Pixelated*, without that being kept, so a later visit with a better renderer starts
  with ScaleFX again:
  *Pixelated* shows the canvas with nearest pixels (hard edges, uneven pixel sizes at
  non-integer sizes); *Smooth scaling* lets the browser enlarge it bilinearly straight
  from 320x200; *Sharp scaling* is skynettx/raptor's method (`i_video.cpp`, from Chocolate
  Doom): the picture is first drawn with nearest pixels onto a canvas that is the next whole
  multiple of 320x200 above the size it has on the screen in device pixels (per direction, so
  1016x634 shown makes 1280x800; capped at 12x and 20x), and the browser then smooths that
  down to fit, which keeps pixels crisp without the shimmer of pixelated at odd sizes. The
  canvas follows the window, shape and fullscreen changes.
  - **Pixel-art scalers** (the second group of the dropdown) start from Sharp scaling: the
    320x200 picture is first enlarged by one of the algorithms of quadplay's `scalepix`
    (2x, or what the **Scale** dropdown says, see below),
    which rounds corners and diagonals instead of copying pixels, and the 640x400 result is
    then drawn with nearest pixels onto a canvas that is a whole multiple of it (an even
    multiple of 320x200 at 2x) and smoothed down by the browser. *MMPX* (Morgan McGuire and Mara
    Gagiu, JCGT 2021: keeps square corners and handles 2:1 slopes, built for small sprites and
    fonts), *EPX / Scale2x* (Eric Johnston, Andrea Mazzoleni) and *Scale3x / AdvMAME3x* (Andrea Mazzoleni: EPX's rules for 3x3 pixels, 3x and 6x) only use colours of the
    picture; *xBR* (Hyllian) too, or with blended edges (*xBR, blended edges*: the
    antialias switch of scalepix); *HQ2x*, *HQ3x* and *HQ4x* (Maxim Stepin: the same 256 patterns for 2x2, 3x3 and 4x4 pixels of result for each
    pixel) and the two *bilinear 2x* versions
    (scalepix's, shifted half a pixel, and the unbiased one that is averaged with the
    picture) make new colours. scalepix's "nearest" is Sharp scaling itself, and its half-size
    scalers shrink and have no use here.
  - **More classic scalers** (the same group): *Eagle* (Dirk Stevens: a corner takes the colour of
    the three pixels around it when they agree, so it only uses colours of the picture) and the
    three of Derek Liauw Kie Fa ("Kreed"), *2xSaI*, *Super 2xSaI* and *Super Eagle*, which look
    along the diagonals and blend (they make new colours). They are translations of DOSBox's `render_templates_sai.h` and give the same pixels
    as it on opaque pictures; with transparency (the information bar) the blends weigh a colour
    by its alpha, which DOSBox's code, made for opaque screens, has no rule for.
  - **Depixelizing on the graphics card** (with the WebGL, WebGL 2 or WebGPU renderer, either Depixelizing choice, at any Scale): the rendering stage,
    which is 85% of the time of the C code (every pixel of the result works out which of the four nearest pixels it can see past the splines
    of its cell and blends the pixels reachable from those with Gaussian weights), is a fragment shader (`shell/web/depixel-shaders.js`, in the same
    dialect as the scalers, with integers, arrays and loops added: GLSL ES 1.00, ES 3.00 and WGSL come from the one text). The stages before it
    (similarity graph, removing the crossings, the graph of the cells, moving the nodes) are still the C code, in the worker (or the game's
    module for the page-thread choices): `sc_depixel_graph` leaves the final similarity graph and the nodes with their corrected positions, flags and
    neighbours in static arrays, and `shell/web/depixel-graph.js` (the worker does the same by itself) packs them into the two float textures
    and the byte texture the shader reads. The shader is a translation of `gauss_rasterize` and `build_cell_segments` of `depixel.c`, so it has
    depixel-js's behaviour (and not the older rendering of Kreuzer's `GaussRasterizer.frag`, which has no window of reachable pixels and no
    smoothing of the blend). Kreuzer's own graph stages (a geometry shader and transform feedback) are not ported: neither WebGL nor WebGPU has
    geometry shaders, so they would have to be rewritten as compute or fragment passes; the C code's 17 ms (a game picture, packing
    included) is what is left on the CPU.
    - **Accuracy**: `shell/tools/scaler-gpu-check.js`, `__depixelCheck('webgl2')` in the running page, compares it with the whole C version on game frames, blocks, a
      picture with transparent blocks and noise: 0.02% to 0.05% of the pixels differ (about 120 to 260 of 512,000 at 2x on game frames, 650 of
      3 million at 4x), a few of them by a lot (a different decision at an exact tie of a line and a spline, with the card's floats instead of the C code's
      doubles), the same in WebGL, WebGL 2 and WebGPU.
    - **Speed** (Chrome 158, an older laptop GPU from 2013; medians of 6 mission pictures; the first number is the time until the card is done,
      including the upload of the 4 MB of graph): 2x: the whole C version 114 ms on the page's thread, the graph stages 17 ms, the card 24 ms (WebGL), 21 (WebGL 2),
      24 (WebGPU), of which the page's thread spends 0.7, 0.8 and 2 ms; 4x: the whole C version 326 ms, the card 66, 64 and 67 ms. The card, which does
      the same work in all three APIs, is now what takes the time on this old part, so a newer one should do much better.
      In the demo mission with the worker choices: the game at its 23 steps a second and **23 pictures a second at 2x (7 to 9 before) and 16 to 17 at 4x
      (3 to 4 before)**: every picture the game makes is depixelized now, up to what the card can do; with the page-thread choices the game goes at 18 to 21 steps
      and 18 to 21 pictures a second at 2x (9 steps and 3 pictures before), 20 to 22 steps and 8 pictures at 4x (8 steps and 1 before), the
      information bar being made the same way.
  - **cleanEdge** (torcado, MIT; <https://torcado.com/cleanEdge/>, made for rotating sprites and good at scaling too): for every pixel of the
    result it looks at the pixel it is in and the neighbours on its side, checks three "slices" (corner, back, up) that can reach into
    this quarter of the pixel, and where the colours make a 45 degree edge, a 2:1 slope or a corner it takes the colour of the
    side of a line that it is on; so it only uses colours of the picture, and it cleans the diagonals and slopes without blurring or
    inventing colours. This is the gist's shader for a 2x result (the result pixels at 0.25 and 0.75 of their pixel) with its
    defaults: slopes and cleanup on, white as the colour of the highest priority, a similar colour threshold of 0 (only the same
    colours are similar), a line width of 1 (none of them is a control here). The C port (`scalers.c`, in float arithmetic) is
    **identical to cleanEdge's own shader** (run unchanged in WebGL2 by `shell/tools/scaler-gpu-check.js` from the copy in
    `shell/tools/cleanedge-original.glsl`) on 6 game frames, blocks, a picture with transparent blocks, half-transparent noise and noise: 0 pixels
    differ in 2,816,000 (11 pictures). It is much the slowest of the CPU scalers: about 52 to 60 ms for a picture in Node, 66 ms in the
    browser's saturating loop, so on Canvas 2D it holds the game back (15 steps a second, 11 pictures a second in a demo mission;
    xBR, the next slowest, does not); with the WebGL, WebGL 2 or WebGPU renderer it is a shader and the game keeps its speed (see the benchmark).
  - **xBRZ** (Zenju; here the "xbrz-freescale" shader of libretro's common-shaders, which is the 4xBRZ shader of the DeSmuME team with
    Hyllian's texel mapping): the same family as xBR, but it finds a "dominant gradient" at every corner of a pixel, takes a line through the pixel
    for each blended corner and weighs the neighbours by the distance to that line (an antialiased edge instead of xBR's hard
    choice), so diagonals come out smooth and slopes of other angles (2:1, 3:2) get their own line. The shader is told the factor
    (`K`) and computes the position of every result pixel inside its source pixel and the blend width from it, so it makes **any** of the scales at
    once (3x, 6x too, not only the powers of two). It exists only as a shader (the 2D canvas has no C version): greyed out there. The alpha
    channel goes into its distances and tests (the original has rgb only), which makes no difference for an opaque picture. The colour
    distance is rounded to 1/65536, which the original does not do: its decisions compare sums of five distances that are exact ties in many
    places (dithering, mirrored neighbours), and the cards round such a sum differently, so without the rounding WebGL and WebGPU differed
    in 2% to 8% of the pixels of a busy game picture (by up to 41 levels); with it a tie is a tie on every card and the two differ in at
    most 8 of 256,000 pixels (by 1). WebGL and WebGL 2 are identical.
  - **OmniScale** (Lior Halphon, MIT; the shader of SameBoy, `Shaders/OmniScale.fsh`, from June 2016): derived from hqx's pattern design, but the
    result is drawn as a resolution-independent picture, so it makes **any** size (like xBRZ it is told the factor `K` and takes the place of
    the result pixel inside its source pixel from it); the colours of the 8 neighbours that differ from the pixel make a pattern (in hqx's colour
    space), 55 tests of that pattern (the original has the same 55) say which line, slope or corner to draw, mixed with the neighbours at the
    edge (anti-aliased as wide as one result pixel), and when the pattern does not settle a diagonal it looks at 7 more pixels, two away. SameBoy's own wrapper reads the
    picture in linear light (colours to the power of 2.2) and writes the result back with the power of 1 / 2.2, and so does this port, which
    is why its mixes are brighter at the edges than those of the other scalers. It exists only as a shader (greyed out on Canvas 2D). The
    alpha channel (which SameBoy has not) is premultiplied and counts as a difference, which makes none for an opaque picture. Checked
    against SameBoy's shader run unchanged in WebGL 2 (`shell/tools/scaler-gpu-check.js`, `__scaleCheck` with `originalOmniscale`, from the
    copy in `shell/tools/sameboy/OmniScale.fsh`) on 2 game frames, blocks and noise (5 pictures): at 2x, 4x, 6x and 8x at most 696 pixels of
    1,280,000 to 20,480,000 differ, all by one level in a channel (the card's rounding of the power); at 3x the same off the middle lines of the
    pixels, and on them (where the original goes by the rounding of the card which side of the middle it is on, and this port always takes the
    first) up to 0.7% of the pixels differ, some by a lot at an edge. All three renderers differ from the original in about the same few hundred
    pixels, by one level.
  - **SameBoy's other scalers** (Lior Halphon, MIT; the other scaling shaders of SameBoy's `Shaders/`, kept unchanged in `shell/tools/sameboy/`; the
    menu group *SameBoy's other scalers*): *Bilinear, linear light*, *Smooth bilinear*, *Sharp bilinear* (SameBoy's `Pixelated`, September 2026),
    *Anti-aliased Scale2x* and *Scale4x*, *OmniScale Legacy* and *Anti-aliased OmniScale Legacy*. Like OmniScale they
    are functions of the place of the result pixel in its source pixel, so they make **any** size, run in linear light and exist only as shaders (greyed
    out on Canvas 2D). SameBoy's `NearestNeighbor` is the Pixelated filter of the page, and its `Scale2x` and `Scale4x` are EPX (2x and 4x), which gives
    the same pixels (0 of 1.3 and of 5.1 million differ). Checked with `__sameboyCheck` (`shell/tools/scaler-gpu-check.js`) against SameBoy's shaders run
    unchanged in WebGL 2, on all three renderers: on all 6,561 arrangements of three colours around a pixel, at 2x and 4x, none of the seven differs; on
    game frames, blocks and noise at 2x to 8x, the Anti-aliased Scale2x and the Anti-aliased Scale4x make the same pixels at 2x, 4x, 6x and 8x (at 3x off the middle
    lines of the pixels), the bilinears differ by at most one level of a colour, the Legacy ones by at most 160 pixels of 16 million, and Sharp bilinear by up to 6 levels
    in a dark channel next to a bright pixel (linear light makes a float error near black into levels: SameBoy's own shader moves by up to 7 when its
    position is moved by 0.00002 of a pixel). At the exact middle of a pixel (an odd factor) or on the line a shader decides by, SameBoy's result goes by
    the rounding of the card and this one always takes the first side, the same on every card. SameBoy's `HQ2x` is not here: it is Clement Boesch's extraction of hqx for FFmpeg ("Butchering hqx scaling filters", 21 June 2014) with one weight changed (for the
    pattern 0x2F it mixes 4:1:1, 1.04:1:1 in its first version, where hqx and the article mix 14:1:1, which looks like a slip). The check found it: on all 6,561 arrangements of
    three colours around a pixel it differs from the table-driven *HQ2x* of the page (which gives the pixels of hqx) on 1,312, and with that one weight put back, on none.
    So it was added at first and then taken out; the lineage page of the shell tells the story.
  - **From PixelFilterJS and libretro** (all shaders, any size where the formula allows, GPU renderers only): *Super 2x*, *Ultra 2x* and *DES 2x* (FNES' filters as Dael's PixelFilterJS, MIT, has them: Scale2x's rule on the
    four neighbours, then a 3:1 mix with the neighbour, then sharpened, or mixed again with the next pixels), *Bilinear+* and its gamma form, *Bicubic* (Catmull-Rom) and *Lanczos 3* (centred on the picture pixels, which
    PixelFilterJS's are not), *SABR* (Joshua Street, GPL 2+; the shader of libretro's `sabr-v3.0.glsl`: PixelFilterJS's port of it has three slips) and *Reverse AA* with and without its ring (Christoph Feck, BSD 2-clause; libretro's
    `reverse-aa.glsl`). The 53 filters of PixelFilterJS were run beside EmuShell's on the same pictures (`shell/tools/pixelfilterjs-test.mjs`, and `__pfjsCheck`, `__libretroCheck` in `shell/tools/scaler-gpu-check.js`): Super 2x, Ultra 2x,
    DES 2x, Bilinear+ and its gamma form give the same pixels on all 11 pictures and all three renderers, SABR and Reverse AA are within one and two levels of libretro's own shaders run unchanged in WebGL 2, Bicubic and Lanczos 3 have the formula of
    PixelFilterJS (checked with a JavaScript version of each, exact for its mapping, within one level of the shader for ours); and of the scalers EmuShell had, EPX, Eagle and the 2xSaI family give PixelFilterJS's pixels (2xscl, FNES' "2x
    Scaling", is EPX too), hq2x, hq3x and hq4x on 9 of 11 pictures (not on near-equal colours and on transparency), xBR with blended edges within 398 of 88,508 pixels, and the rest do not (Scale3x, xBRZ, Super-xBR, OmniScale, SameBoy's own,
    CRT, LCD): the table is in the lineage page of the shell. Not taken: `advancemame` (a label for a blending EPX whose 2x never sets its fourth pixel), `flip` and `rotate` (not scalers); everything else was taken in the end, `lqnx`, `hqnxsmart`, xBR at 3x and 4x, `epxb` and `epxc` included (see the next paragraph).
  - **Taken later, one by one, each checked against its original** (all shaders, GPU renderers only; the lineage page of the shell and its `native/scalers/NOTICE.md` have the sources, licences and numbers): *LQ2x, LQ3x, LQ4x* (AdvanceMAME's cases, read from its `.dat` files into a table by `shell/tools/gen-lq.mjs`; identical to its C code and to PixelFilterJS's `lqnx`), *HQ2x Smart, HQ3x Smart, HQ4x Smart* (the cases and mixes of hqx with the Smart way of making the case: identical to PixelFilterJS's `hqnxsmart` on 9 of 11 pictures, as plain hqx is to `hqnx`; two slips of its 2x kernel found on the way), *xBR 3x and xBR 4x* (PixelFilterJS's kernels; identical on all 11 pictures once its Y, U and V are worked out in whole numbers), *Scale2xPlus*, *2xScaleHQ*, *4xScaleHQ*, *2xSaL*, *4xSoft* and *4xSoft Smart deBlur*, *DDT*, *cut1, cut2, cut3* (libretro's originals run unchanged in WebGL 2: cut1 within one level, cut2 and cut3 within one level except in the first two rows and columns of the picture and the pixels next to them, where the original's 1.00001 on the positions is too small a margin for the card), *Scale2k, Scale3k, Scale4k* (AdvanceMAME), *AdvInterp2x, AdvInterp3x* (DOSBox), and *2xPM*, *Edge 2x* and *Edge 3x* (ScummVM's `pm.cpp` and `edge.cpp`, GPL 3 or later: a build with them, and with cut, is conveyed under GPL 3), identical to the C code built with Emscripten (2xPM has only the one form in ScummVM's code: no "HQ" or "LQ" version of it was found), *MMPX Advanced* (crashGG; identical in colour, one level more in 0.044% of the pixels where the card rounds a .5 down; it takes 20 to 40 s to compile with WebGL on Windows), *Scale2xSFX, Scale3xSFX* and *EPX variants B and C* (their sources state no licence or a non-commercial one; taken all the same, as the owner of the project asked, and recorded as such), and *RotSprite* (8x) and *Fast RotSprite* (3x), which are Scale2x three times and Scale3x once, the enlargements of those two. *cleanEdge* has the settings of its page (*Slopes*, *Line width*, *Highest colour*).
  - **Super-xBR** (Hyllian, MIT, 2015; the passes of libretro's `super-xbr`, `Super-xBR` and `Super-xBR, smoother` in the dropdown): a
    multi-pass scaler (`shell/web/scaler-passes.js`): pass 0 finds the colour between four pixels from the 4x4 around them with directional
    weights and the strength of the edge, pass 1 does the same on the diamond around the remaining two pixels of every 2x2, and in
    the smoother form (the preset `super-xbr-3p-smoother`) a third pass filters the 2x result again, which also moves the picture
    half a pixel back (the 2-pass form leaves it half a pixel of the 2x result up and left, as the original preset does). The passes are
    ported line by line (default parameters of the `#pragma` lines; the last stage of the 2-pass preset, a resampler to the screen,
    is the sharp step of this page); on an opaque picture the result is the original's pixel for pixel (checked in WebGL and
    WebGL 2 on game frames and nine synthetic pictures, WebGPU is within one level in a channel on a few dozen pixels); transparency (the
    information bar) goes through premultiplied, so there is no dark fringe.
  - **HQ3x and HQ4x** (Maxim Stepin's hqx, LGPL; the cases come from `js-hqx`, a JavaScript port of hqx's own C code): the same method as HQ2x,
    with a table of 256 patterns for each size: the 8 neighbours that differ from the pixel (by the YUV test of hqx) make the pattern, and the
    pattern says how each of the 9 (or 16) pixels of the result is mixed from the 3x3 pixels around the source pixel (the pixel itself, or a weighted
    mix of two or three of them; ten weightings in all). `shell/tools/gen-hqx.mjs` reads the cases from `js-hqx` and writes both versions: the switches
    of the C code (`hq3x_cases.inc`, `hq4x_cases.inc`) and the tables of the shaders (`shell/web/hqx-table.js`, 18 and 32 rows of 256 cases, like
    `hq2x-table.js`). The mixes and the colour test are those of the HQ2x port, so a picture with transparency is treated as HQ2x treats it (the alpha
    byte goes through the same signed shifts, and a different alpha counts as a different colour); `js-hqx` itself takes the alpha of one pixel, so
    it is only compared on opaque pictures. Checked (with the red and blue of the pictures exchanged for the JavaScript, which reads them the other way round): the C versions give the same pixels as `js-hqx` on all 55 opaque test pictures (the game's
    frames, noise, drawn and gradient pictures, odd sizes down to 1x1) and an incremental run equals a full one (`shell/tools/scaler-test.mjs`, 1355 checks
    in all); the shaders give the same pixels as the C versions on game frames, blocks, a picture with transparent blocks, random half-transparent
    pixels and noise in WebGL, WebGL 2 and WebGPU, with no differing pixel except next to some grey pixels (see the end of the paragraph on hqx 1.0) (`__gpuCheck`). On the 2D canvas the C versions make the
    picture (about 5 ms for HQ3x and 7 ms for HQ4x under Node, against 5 ms for HQ2x).
    **Compared with hqx 1.0 itself** (`shell/tools/hqx-compare.mjs` with `shell/tools/hqx-ref.c`; the tool builds the library's `hq2x.c`, `hq3x.c` and `hq4x.c`, which are not in this
    repository: the DotEmu 2010 Edition of Raptor ships them as `hqx-1.0.zip` beside its `hqx.dll`): the library and these ports are the same algorithm, and since 2 December 2026
    **the same pixels**: on 51 pictures the game drew, 0 output pixels differ, for HQ2x, HQ3x and HQ4x. Until then 0.47% (HQ2x), 0.32% (HQ3x) and 0.45% (HQ4x) of them did, along the steps
    of warm gradients (explosions, terrain), where the library blends and the ports kept a hard step. The cause was the colour test: it read the red from bits 16 to 23 of a pixel, as the
    JavaScript it was ported from does (scalepix's hq2x and js-hqx both), while the page's pixels are `0xAABBGGRR`, so the test saw red as blue. `ycolor` in `scalers.c` and `hqyuv` in
    `scaler-shaders.js` now read the red from bits 0 to 7; `shell/tools/scaler-test.mjs` gives its JavaScript references the pictures with the red and blue exchanged (and exchanges their results back),
    so the C versions are still compared with them on every picture. What the library does differently and which makes no difference to these pictures:
    its table has 0 for pure white (its loop stops one colour short: a random test picture with white and near-white in it differs in 2.5% of its pixels), it truncates u and v before
    adding 128 (207 of the pictures' 242 colours get a value one apart; no output pixel changes) and its sums are made in x87 registers (no difference against double). It needs a table of
    16,777,216 entries (64 MB; 280 to 340 ms to fill in wasm), takes no alpha and runs about twice as fast per picture once it is filled (4 to 5 ms against 8 to 9 ms under Node); the ports
    need neither the table nor the start-up.
    **The shaders and the C versions on grey pixels** (`__gpuCheck` on 2 December 2026, after the fix): WebGPU gave 0 differing pixels; WebGL and WebGL 2 gave 58 to 805 differing output pixels
    (0.01 to 0.08%) in 1 to 4 of 6 frames of the intro film, and none on blocks, transparent blocks, half-transparent pixels and noise. All are next to grey pixels. The cause is in the arithmetic
    of the colour test, not in the red and blue (a grey has no difference between them): the C version works in doubles, as `js-hqx` does, and for some grey levels its y comes out one below the
    exact value (81 gives 80, 162 gives 161, 195 gives 194: the weights 0.299, 0.587 and 0.114 as doubles add up to a hair under 1), while the shaders work in whole numbers, `(299 r + 587 g + 114 b) / 1000`.
    A one is enough to change the test only when the y of two colours is 48 or 49 apart. On the 51 pictures of `hqx-compare.mjs` the two ways, and the library, give exactly the same pixels (`exact` there is the
    whole-number way); the live frames of the check found a few places where they do not. Nothing was changed for it.
    **Speed** (a one-off benchmark beside `shell/tools/hqx-compare.mjs`; best of seven rounds, one 320x200 game picture, wasm under Node): the library took 2.3, 2.5 and 3.3 ms for HQ2x, HQ3x and HQ4x and these
    ports 4.8, 5.2 and 6.1 ms (0.5 ms of that is the call itself: copying the picture into its padded copy and the like, which the library's figures do not have). The time went to two places: the colour test looked the YUV of both
    colours up again every time it was asked (up to ten times for a pixel), and half of the rest was the mixing of colours (four, nine or sixteen mixes a pixel, each with its alpha part pasted in, where the library's have none).
    Now `hq_prepare` works out the YUV of every pixel of the picture once (a run of one colour costs a comparison), the cases use it through the `diff` macro of `hq_run.inc` (which finds the place of a pixel's YUV from the
    place of the pixel in `w`), a mix of pixels with the same alpha, which is every mix of the game's pictures, takes that alpha with a comparison instead of the signed shifts (the shifts are in functions of their own that are never
    inlined: `Mix2To1To1_alpha` and the others), and HQ2x has a second copy of its runner, `hq_run.inc` included twice, for pictures with no transparency at all (the game's), whose mixes and colour test have no alpha part.
    The pixels are the same: all 1578 checks of `scaler-test.mjs` pass and `hqx-compare.mjs` finds no difference from the library. The ports now take 3.3, 4.1 and 5.5 ms (HQ2x a third less, HQ3x a fifth, HQ4x a tenth).
    **Why not more, and what it costs in size:** a runner of HQ3x or HQ4x is a switch of 256 cases that each write nine or sixteen mixed pixels as straight-line code (the case files are 141 KB and 234 KB of C), so a second
    copy of the three runners for opaque pictures, which brought all three to a third less, added 375 KB to the module (the whole scaler module 681 KB to 1056 KB; the JSPI build of the page from 750 to 1292 KiB), and it was
    given up. The version in the tree makes the scaler module 651 KB, against 498 KB before (the mixes with a branch, the second HQ2x runner, and the per-picture YUV). They need no table of colours: the library's is
    16,777,216 entries (64 MB, 300 ms to fill); here the YUV of the colours of the picture are kept in a table of 2048 places, and the rest is worked out when asked.
  - **Scale3x (AdvMAME3x)** (Andrea Mazzoleni's Scale2x project; the rules are those of libretro's `scalenx/shaders/scale3x.cg`, "License: GNU-GPL", like this port): each pixel becomes
    3x3: unless the pixels above and below it differ and the ones left and right of it differ (no edge through it), its corners and the middles of its sides take the colour of a neighbour
    where two neighbours make an edge that the pixel does not continue, so diagonals become clean steps and only colours of the picture are used. It makes **3x**, and **6x** by doubling every pixel of that
    (`double2`, as HQ3x). It is in the C scalers (`run_scale3x`, number 22 of the scaler enum: 17 to 21 belong to the shader-only scalers of `video.js`) and a shader (`SCALERS.scale3x`), so the 2D canvas
    has it too, at 3x and 6x (on the 2D canvas the 6x is the 3x result drawn twice as large, see the scales below). `shell/tools/scaler-test.mjs` compares the C version with the rules as the Scale2x project publishes them (every condition written out, not factored as the Cg does) on whole 32-bit
    pixels: 61 of 61 pictures identical, with alpha; `__gpuCheck` finds no differing pixel between the shader and the C version in WebGL, WebGL 2 and WebGPU on game frames, blocks, transparent blocks,
    half-transparent pixels and noise. About 0.8 ms a picture on the CPU under Node.
  - **ScaleFX-Hybrid** (Sp00kyFox, MIT: the preset `scalefx-hybrid.cgp` and the pass `scalefx-pass4-hybrid.cg` of libretro's common-shaders): ScaleFX with the reverse antialiasing of the
    `scalefx+rAA` family. Passes 0 to 3 are ScaleFX's, but the preset sets `SFX_SAA` to 0.0, so pass 1 drops the strengths that no pixel beside it supports; the last pass is ScaleFX's with one change:
    a sub-pixel that ScaleFX finds nothing to put into (it would be a copy of the pixel itself, a hard block) is interpolated from the pixel and the two beside it on each side (`res2x`, a filter with
    `SFX_RAA` 2.0, clamped to the range of the five pixels of the cross, so it never overshoots), unless the sub-pixel beside it was moved by ScaleFX, which keeps an edge it made sharp. Edges keep
    ScaleFX's clean slopes, and gradients and curved shading stay smooth instead of turning into blocks, so it makes new colours (ScaleFX does not). 3x, and 6x by doubling, like ScaleFX; it
    needs float render targets too. Two differences from the original: taps outside the picture are the nearest edge pixel (as everywhere in `scaler-passes.js`), and the filter only runs where all nine
    pixels it reads are opaque (beside transparency the sub-pixel shows the pixel itself, as in ScaleFX, so no translucent fringe comes of it; the game's pictures only have alpha 0 or 1).
    Checked by `shell/tools/scalefx-hybrid-check.js` (load it into the running page, call `__hybridCheck()`): it runs passes 0 to 3, then the last pass of the port and the original Cg pass translated line by
    line to GLSL ES 3.00 on the same textures: blocks, a gradient with shapes and the transparent-block picture give **identical pixels**, and game frames and noise differ in a few pixels
    (33 of 1.7 million, 0.002%, on three game frames; 287 of 576000, 0.05%, on random noise), always by one level of 255 in one channel, where the result lies exactly between two levels and the last bit of
    the float decides; the picture with transparency has no translucent pixel in the result. WebGL, WebGL 2 and WebGPU give the same pixels as each other (0 differing, at 3x and 6x, on a game frame and a gradient).
  - **ScaleFX** (Sp00kyFox, MIT, 2016; the five passes of libretro's `scalefx` preset): an edge interpolation made for pixel art. It finds the corners
    and the edges of the picture, slopes of up to six pixels included, and fills the 3x3 sub-pixels of every pixel with a copy of the pixel itself or
    of a neighbour (up, down, left or right, one or two pixels away), so the result has only the colours of the picture, as EPX and cleanEdge do, but
    follows long slopes. It makes **3x**, and **6x** by giving every pixel of that result twice the width and height (a sixth pass, nearest: ScaleFX has
    no finer grid than 3x3 sub-pixels, so 6x is the same picture and the same colours on a texture twice as large; the Scale dropdown has 3x and 6x for it).
    Its first two passes draw into float textures (`float: true` in
    `shell/web/scaler-passes.js`; the metric must not be quantized), so it needs float render targets: WebGL 2 with `EXT_color_buffer_float`, WebGL with
    `OES_texture_float` and `WEBGL_color_buffer_float`, WebGPU's `rgba32float`; a renderer that lacks them greys it out (all three have them on the
    test machine; the missing-extension path was not run). The passes are ported line by line (default parameters: SFX_CLR 0.50, SFX_SAA 1.00,
    SFX_SCN 1.0); the dialect has no boolean vectors, so those are floats of 0 or 1. Checked against the five Cg passes of the original translated to
    GLSL ES 3.00 and run in WebGL 2 (float textures for passes 0 and 1): the intermediate textures of every pass and the result are the same bit for
    bit on 24 pictures (11 frames of the game, 13 synthetic ones: lines of every slope, circles, blocks, noise, dithered gradients), in WebGL and
    WebGL 2, and the result is the same in WebGPU on all of them; on pictures of other sizes (100x60, 97x53, 640x400, 64x256) WebGPU differs
    in 10 pixels of 2 pictures (a dithered gradient and a doubled game frame, by up to 8 levels), and in a run of 40 random pictures of 48 to 197 pixels
    in 277 of 5.9 million pixels, all in dithered gradients, by up to 12 levels (WGSL evaluates a product as written and ANGLE's compiler regroups it,
    which flips an exact tie to another neighbour; WebGL and WebGL 2 had no differing pixel). Alpha: the last pass copies a pixel as it is, so nothing is blended and a
    transparent pixel stays what it is (the information bar has no fringe); only the metric of the first pass looks at alpha (the picture on
    black, and at least the difference of the alphas), which makes no difference for an opaque picture. It looks like a clean redrawing on the ships and the
    text; the dithered ground and the flames, which have nothing to follow, turn into smooth blobs.
  - **Depixelizing Pixel Art** (its own group: *(worker)* and *(page thread)*, at the Scale you choose): Kopf and Lischinski's
    algorithm (SIGGRAPH 2011) does not look at a pixel's neighbours for a rule but turns the
    whole picture into smooth shapes: it links pixels of similar colour (including the diagonals,
    removing the ones that cross by the heuristics of the paper: curves, islands, sparse pixels),
    draws the borders between the regions as splines whose points are moved to make them as
    smooth as possible, and renders the regions with a Gaussian weighting at the size asked for.
    `shell/native/scalers/depixel.c` follows Jimb Esser's JavaScript, depixel-js (itself Felix Kreuzer's
    GPU version of the paper's algorithm), and gave the same pixels as it on 46 pictures at 2x and 9
    each at 1x, 3x and 4x. A Scale of 4x is the same algorithm drawn four times as large per side:
    smoother curves, for twice the work. **It is slow**: about 90 to 160 ms for a 320x200 picture at 2x
    and 235 to 330 ms at 4x in Node (rasterizing is 85% of it), against 1 to 12 ms for the others.
    There is no incremental path as for the others, because where it joins pixels depends on curves of any
    length: a changed place cannot be redone alone, so a picture is made as a whole or, when it is the
    same as the last one, not at all.
  - **The depixelizer runs in a Web Worker** (`shell/web/depixel-worker.js`, with `depixel.c` built on its
    own into `depixel.js` by `node wasm/shell/tools/build-depixel.mjs --out=wasm/build/depixel`: one file, the wasm inside). On the page's
    own thread a picture would stall the game: in the game's demo mission in Chromium under test
    automation that gave 3 pictures a second at 2x with the game at 7 steps a second instead of 23
    (and 1 to 2, with 2 to 5 steps, at 4x). In the worker the page hands over the newest picture of
    the game whenever the worker is free, drops the ones in between, and shows what comes back: the
    game stays at its 23 steps a second and the picture is made 8 to 9 times a second at 2x and 3
    to 4 times at 4x (the same run), a little behind the game. Playing with it is like watching a
    slide show of the real picture: fine for the art, not for dodging. While it is chosen the page
    makes no pictures of its own, so the frame rate and the sub-pixel scroll have no effect; the
    CRT scanlines and Widescreen filler work as with the other scalers. The worker's picture is the same as
    the one the page makes itself (checked at 2x and 4x). If the worker cannot start (no
    `depixel.js`, a page opened from a file) the page says so in the browser console and makes the pictures on its
    own thread, slow as that is. Menus and other still screens cost nothing after the first
    picture. The *(page thread)* choice makes the pictures on the page's own thread on purpose, with the
    sub-pixel scroll and frame interpolation as usual, to compare with the worker.
  - **Benchmark, worker against page thread** (Chromium under test automation, the demo mission, 15 s each
    after 4 s of warm-up, medians of per-second readings; the page's own frame-rate counter for steps and
    pictures; "blocked" is the sum of the browser's long tasks, 50 ms or more, on the page's thread):
    | | game steps/s | depixel pictures/s | page thread blocked | worst gap between two frames |
    |---|---|---|---|---|
    | Sharp scaling (baseline) | 23 | 144 (display rate) | 0 ms | 7 ms |
    | 2x, worker | 23 | 5 to 9 | 0 ms | 7 ms |
    | 2x, page thread | 9 | 2 to 3 | 12.0 s of 15 s (44 tasks, up to 430 ms) | 313 ms |
    | 4x, worker | 23 | 3 to 4 | 0 ms | 7 ms |
    | 4x, page thread | 8 | 1 | 12.1 s of 15 s (19 tasks, up to 690 ms) | 674 ms |

    The same pictures one at a time (6 mission pictures, ms): on the page thread the call itself takes
    112 (2x) and 285 (4x), all of it with the page held; through the worker the round trip takes
    124 (2x) and 300 to 420 (4x), the page spends 0.1 to 0.2 for copying and sending the picture and 0.3 to 0.6
    for putting the result on a canvas (the first pictures are slower while the worker's wasm warms up).
    So the worker costs the picture a little latency and nothing else, and the page thread
    version spends 80% of its time on depixelizing and makes about a third of the pictures. Readings of the
    game's steps dip for a few seconds once in every two minutes or so (14, 10, 10, 5, 6 a second) in
    any mode, Sharp scaling included: that is the demo itself, not the scaler. Not measured: other
    machines, other browsers (the worker should help the same way anywhere a worker runs), a whole mission.
  - The scalers are C in the module (`shell/native/scalers/scalers.c`), not JavaScript, because
    they run for every picture at the display rate. Each is meant to give the very same
    pixels as the JavaScript it comes from, and `node wasm/shell/tools/scaler-test.mjs` checks
    that: all of them were identical on 61 pictures (random pictures of few colours at odd
    sizes, drawn ones with transparency and half-transparent pixels, and 14 frames of the
    game's own demo missions). The information bar of the sub-pixel scroll goes through the
    same scaler on its own, with transparency, once per game tick.
  - A slot of the module remembers its last picture and, when the next is mostly the same
    (the ground between two frames of a tick), works out only the 8-pixel tiles within three
    pixels of a change, which gives the same result as doing it all (the test checks that
    too). Measured in a demo mission in the browser, median per picture: EPX 0.4 ms,
    unbiased bilinear 0.5 ms, MMPX 1.1 ms (mean 1.6), HQ2x 1.3 ms (mean 2.0), xBR 5.4 ms
    (mean 11.7; 30 ms in one picture of ten, when the ground steps). With Smooth (display rate) at 144 Hz
    everything but xBR kept up (144 pictures a second; xBR about 72). The page also does not
    make pictures so often that it spends more than two thirds of its time on them (the game
    runs on the same thread), so a slow scaler means fewer pictures, not a slower game (the depixelizer, whose
    single picture takes longer than that rule can make up for, has a worker of its own: see below). In
    Node, outside the incremental path, a picture costs 0.6 / 3 / 11 / 5 ms (EPX / MMPX / xBR /
    HQ2x).
  - What is not here: xBR's 3x and 4x as such (the Scale dropdown gets 4x and 8x by running it again on its own result),
    the vectorized (SVG-like) output of the depixelizing paper, and Kreuzer's graph stages on the card
    (they need geometry shaders, which neither WebGL nor WebGPU has; only the rendering stage is on the card). The references
    (scalepix, DOSBox's header, depixel-js) are read from your own checkouts when the test is run
    (`--scalepix=`, `--dosbox-sai=`, `--depixel-js=`); they are not copied into this repository,
    but the code ported from them is (see `NOTICE.md`; HQ2x is LGPL 3 or later, 2xSaI and its
    relatives GPL 2 or later, the others MIT).
* **Scale** (a dropdown, remembered per browser, 3x until you choose: 2x, 3x, 4x, 6x, 8x) is how many times as large as the 320x200 picture the scaler makes its
  result before the sharp step shows it: 2x is 640x400 (the size every scaler made until now), 8x is 2560x1600. The canvas is a whole multiple of
  both 320x200 and the Scale (3 times the picture and 3x, up to 12 by 20 times the picture, or the largest multiple of the Scale that is
  below that), so a pixel of the result is a whole number of canvas pixels. What can be chosen depends on the scaler and the renderer; the
  rest is greyed out, and a choice a scaler cannot make is replaced by the nearest one it can (the smaller when two are as near) without
  forgetting yours, so going back to a scaler that can do it gives it back:
  - **The HQ family**: HQ2x makes 2x (and only 2x), **HQ3x makes 3x and 6x, HQ4x makes 4x and 8x**. 6x and 8x are the 3x and the 4x with every
    pixel doubled (a second shader, `double2`), the way ScaleFX gets its 6x. The 2D canvas has the C versions, which make 3x and 4x, and offers 6x and 8x too:
    the module's result is the same pixels, and the sharp step draws it onto a canvas that is a multiple of 6 or 8 times the picture, which doubles every
    pixel (the same as `double2`, without a second pass). The same goes for Scale3x. With the other scalers 4x is a 2x scaler run twice (below), which is not HQ4x: HQ4x looks at the original pixels once and
    makes 16 pixels of each.
  - EPX, MMPX, xBR, Eagle, 2xSaI, Super 2xSaI, Super Eagle, the bilinear ones and Super-xBR make 2x: **4x is the same scaler run again on
    its own 2x result and 8x a third time** (so 3x and 6x are greyed out). That is how 4x is made in the emulators too (Scale4x is EPX twice),
    and the second run sees the first run's smoothed edges, not the game's pixels, so xBR twice is not xBR at 4x.
    A run reads a texture of any size (the shader gets the size as a uniform, `uSize`, and the factor as a constant).
  - **xBRZ and cleanEdge make any of the five at once**: the shader is told the factor and puts every result pixel at its place inside the source pixel.
    cleanEdge at 3x or more is torcado's own shader at that factor: on blocks, a transparent-block picture and half-transparent pixels WebGPU
    has no pixel that differs from it, and on game frames 0.006% of the pixels (WebGL and WebGL 2: up to 0.02%) differ, where a distance is a tie of
    the floats and the card breaks it the other way.
  - **Depixelizing Pixel Art** makes any of the five with the WebGL, WebGL 2 or WebGPU renderer (the graph comes from the C code, in the worker
    or on the page's thread, and the card draws the picture from it at any size: the work grows with the number of pixels, so it takes
    several times longer at 8x than at 2x). On the 2D canvas the C code makes 2x to 4x in the worker (3x too) and 2x or 4x on the page's thread.
  - **Scale3x, ScaleFX and ScaleFX-Hybrid** make 3x and 6x (6x is the 3x result with every pixel doubled, as the entries above say): 2x and 4x are replaced by 3x, 8x by 6x.
  - On the 2D canvas the C scalers make 2x (HQ3x and Scale3x 3x and 6x, HQ4x 4x and 8x, and the depixelizer 2x to 4x as said): the other sizes need a GPU renderer.
  - The browser filters (Pixelated, Smooth, Sharp) have no scale: the dropdown is greyed out.
  - **What the scales cost** (Chrome 158, an older laptop GPU; the saturating loop of the renderer benchmark below: a new picture every frame, forced
    to finish, so the number is the time of the card for the scaler runs and the draw onto the canvas, which grows with the Scale: in the pane
    used here 1280x800 pixels at 2x and 4x, 1920x1200 at 3x and 6x, 2560x1600 at 8x; milliseconds a frame, one run of 20 to 30 pictures after
    a warm-up, EPX the median of three: the first scaler measured after switching renderer reads up to three times too slow while the card
    clocks up):

    | | WebGPU 2x | 4x | 8x | WebGL 2 2x | 8x | WebGL 2x | 8x |
    |---|---|---|---|---|---|---|---|
    | EPX | 0.5 | 0.6 | 1.8 | 0.5 | 1.9 | 0.5 | 1.9 |
    | xBR | 3.3 | 9.6 | 35.1 | 2.6 | 18.0 | 2.3 | 17.4 |
    | xBRZ | 1.1 | 2.8 | 7.0 | 1.4 | 8.9 | 1.5 | 8.9 |
    | cleanEdge | 4.1 | 10.9 | 40.8 | 6.1 | 68.6 | 6.2 | 68.3 |
    | Super-xBR | 0.8 | 2.1 | 7.8 | 0.7 | 5.0 | 0.6 | 5.0 |

    xBRZ at 3x and 6x takes 2.2 and 6.0 ms in WebGPU; ScaleFX at 3x 0.7 ms in WebGPU, 0.9 in WebGL 2 and 0.8 in WebGL (6x adds one pass that copies the result twice as large; not measured on its own). A scaler run again on its own result
    costs the work of every level (xBR at 8x is a 2x run on 320x200, one on 640x400 and one on 1280x800), a scaler that is told the factor
    (xBRZ, cleanEdge) one run on the whole size. Depixelizing's card stage (the graph, 19 ms on the CPU, is the same at every scale): 2x 16 to 19 ms,
    3x 33, 4x 55 to 58, 6x 120 to 126, 8x 210 to 222 ms (WebGPU and WebGL 2), so 8x gives about 4 pictures a second at best: fine for a still
    screen, too slow for play. Measured with the game running its menu; not measured: other cards, a mission.
  - A choice made when the Depixelizing worker is at work is shown as soon as the next picture arrives (the old size is shown until then).
  - The stored choice of the earlier *Depixelizing Pixel Art, 4x* entries is now that scaler with a Scale of 4x.
* **Renderer** (a dropdown) is what draws the picture. Until you choose one it is the best the browser has: *WebGPU*, else *WebGL 2*, else *WebGL*, else
  *Canvas 2D* (a renderer that cannot start falls back the same way, down the list; the automatic choice is not remembered, only a choice
  of yours is, in `raptor.renderer.pick`). **Numpad 0, 1, 2, 3 choose Canvas 2D, WebGL, WebGL 2, WebGPU** at any time (and numpad + and - go to the next and the
  previous choice of the Scaler dropdown, skipping the ones greyed out, with the name shown over the picture for a moment; numpad * and /
  make the Scale the next larger or smaller one the scaler can make, and stop at the ends; **Num Lock switches Sub-pixel scroll**, and the
  keyboard's own Num Lock state changes with it, which a page cannot prevent); the page takes these keys
  before the game does, which has them too:
  - *Canvas 2D* is the page's own 2D canvas, with the pixel-art scalers made by the game's wasm
    on the CPU (everything above). *WebGL*, *WebGL 2* and *WebGPU* draw on a canvas of their own that the page puts over
    the 2D one (which stays under it for the keyboard focus, the pointer and the pointer lock, drawn with nothing and
    made invisible; a renderer that the browser does not have is greyed out, and one that fails to start is
    left with a message in the console). The picture goes to the card as a 320x200 texture, the pixel-art scaler runs there as a
    shader into a texture of the size of the Scale (640x400 at 2x), and the frame is drawn onto the canvas, which is a whole multiple of 320x200, with nearest pixels
    (`gl-renderer.js` for WebGL and WebGL 2, `gpu-renderer.js` for WebGPU, loaded when chosen). They are meant to look
    the same as Canvas 2D, and they do: the frame of every renderer for Sharp scaling, EPX, HQ2x and Super 2xSaI, with
    and without CRT scanlines, is pixel for pixel the same as the 2D canvas's (the menu screen, read back and compared).
  - `video.js` works out what a frame is, as a list of draws (the picture, the playfield again lower by the sub-pixel scroll, the
    CRT scanlines as black with the alpha of the row, the information bar), the same for all three; a renderer
    only carries the list out. The palette is still turned into colours in JavaScript (about 0.2 ms a picture). The
    Frame rate, Sub-pixel scroll, Widescreen filler, Scanlines (all of them) and Shape settings work as before, and so does
    Depixelizing (its worker's, or the page thread's, result goes to the card as a texture).
  - **The scalers as shaders** (`shell/web/scaler-shaders.js`, and `shell/web/scaler-passes.js` for the ones of several passes): the twelve scalers of the C module except
    Depixelizing, and xBRZ, which has no C version, are written once in a small
    dialect of GLSL (floats, vectors and booleans, braces everywhere, no integers) and turned into GLSL ES 1.00 (WebGL), ES 3.00
    (WebGL 2) and WGSL (WebGPU) by a few rewriting rules; a shader makes one pixel of the 2x result from the neighbours it reads.
    HQ2x's 256 cases are a table (`hq2x-table.js`, which `shell/tools/gen-hq2x-table.mjs` makes from `hq2x_cases.inc`). The
    C scalers are the reference: `shell/tools/scaler-gpu-check.js` (load it into the running page, call `__gpuCheck('webgl2')`) runs both on
    game frames and on random pictures and counts the pixels that differ (`__scaleCheck('webgl2')` does it for the scales above 2x: a 4x or 8x result must be what
    the 2x shader makes of the result before it, and cleanEdge is compared with its own shader at that factor). Result on this machine (Chrome 158, an older laptop GPU; 6 game frames, blocks, a picture with transparent blocks like the information bar, random half-transparent
    pixels, noise): EPX, MMPX, HQ2x, Eagle, 2xSaI, Super 2xSaI and Super Eagle are **identical** to the C scalers on all of
    them in WebGL, WebGL 2 and WebGPU (even the half-transparent pixels the game never makes). **xBR** and *xBR, blended edges*
    differ on game frames by about 10 and 30 pixels of 256,000 a picture (0.004% and 0.012%): where two distances are equal in exact
    arithmetic the C code's doubles and the card's floats can break the tie differently (a different neighbour is taken); the same
    in all three renderers (in the menu comparison above 4 pixels of xBR differ from the 2D canvas's).
    **cleanEdge** is identical to its original shader in WebGPU on all of them, and in WebGL and WebGL 2 on all but 1 pixel of one
    game frame (a distance that the card's float arithmetic rounds the other way). **Bilinear** and **Unbiased bilinear** differ by 1 in one colour channel at some blended edge pixels of the information bar in WebGL
    and WebGL 2 (the same kind of tie: a rounding of exactly .5, 450 and 1188 pixels of 256,000 in the test picture); WebGPU gets
    bilinear exactly and has 85 such pixels with random half-transparent pixels. Random half-transparent pictures also differ in the blended
    xBR (about 4%), which the game never has. Not done on the card: Depixelizing (it stays the CPU's worker or page-thread
    version, whose result is uploaded as a texture) and the palette lookup.
  - **Benchmark, the renderers** (Chrome 158 under test automation, an older laptop GPU, a still menu screen at 1280x800 with
    a completely different picture for every frame, 150 frames after 25 of warm-up, the work forced to finish at the end;
    milliseconds per frame, the first number the time until the GPU is done, the second what the page's thread spent
    on it; 0.21 ms of each is the page converting the palette indexes):

    | scaler | Canvas 2D | WebGL | WebGL 2 | WebGPU |
    |---|---|---|---|---|
    | none (Sharp) | 0.25 / 0.18 | 0.35 / 0.21 | 0.32 / 0.20 | 0.47 / 0.40 |
    | EPX | 1.05 / 0.98 | 0.32 / 0.24 | 0.28 / 0.21 | 0.43 / 0.34 |
    | MMPX | 2.89 / 2.82 | 2.36 / 0.23 | 2.33 / 0.21 | 0.84 / 0.40 |
    | xBR | 7.70 / 7.61 | 2.16 / 0.30 | 2.19 / 0.34 | 2.52 / 0.96 |
    | xBR, blended edges | 8.65 / 8.59 | 2.31 / 0.21 | 2.28 / 0.21 | 3.13 / 1.15 |
    | HQ2x | 5.61 / 5.55 | 0.60 / 0.21 | 0.62 / 0.23 | 0.69 / 0.38 |
    | Bilinear 2x | 1.49 / 1.42 | 0.36 / 0.20 | 0.35 / 0.20 | 0.43 / 0.37 |
    | Unbiased bilinear 2x | 3.43 / 3.33 | 0.67 / 0.20 | 0.63 / 0.20 | 0.46 / 0.33 |
    | Eagle | 1.16 / 1.05 | 0.33 / 0.21 | 0.42 / 0.23 | 0.46 / 0.34 |
    | 2xSaI | 2.86 / 2.76 | 0.63 / 0.20 | 0.65 / 0.23 | 0.65 / 0.38 |
    | Super 2xSaI | 2.52 / 2.42 | 0.59 / 0.20 | 0.67 / 0.31 | 0.66 / 0.33 |
    | Super Eagle | 3.71 / 3.63 | 0.51 / 0.22 | 0.58 / 0.24 | 0.56 / 0.50 |
    | cleanEdge | 66.5 / 66.2 | 6.12 / 0.25 | 5.93 / 0.22 | 4.30 / 1.54 |

    What it says: with no scaler the 2D canvas is the cheapest (it has nothing to hand to the card); with a scaler the
    page's own thread goes from 1 to 8.6 ms to 0.2 to 0.4 ms in WebGL, WebGL 2 (about 1 ms for xBR in WebGPU, whose API takes
    more JavaScript to drive), and the time to a finished picture from up to 8.7 ms to 0.3 to 0.7 ms for most scalers. MMPX
    (about 2.3 ms in WebGL, 0.8 in WebGPU) and xBR (2.2 to 3.1 ms everywhere) are shaders with a lot of branches and take
    the card longer than the rest; xBR is still 3 to 4 times faster than the CPU's. WebGL and WebGL 2 are the same within
    the noise (they run the same shaders and the same ANGLE underneath); WebGPU is a little more work for the page and, on this
    old card, a little slower except for MMPX. In a demo mission with Smooth (display rate) at 144 Hz, Sharp scaling, MMPX, xBR and
    HQ2x (the ones tried) keep up on every renderer (144 pictures a second) except xBR on Canvas 2D (72). Measured on one machine and one
    browser; the card here is a 2013 laptop part, so a newer one should show the shader scalers cheaper still. Not
    measured: the power drawn, other browsers, high DPI.
* **Screen effect** (the second choice of the *Effects* list, after *Scanlines*; a dropdown, remembered per browser as `raptor.effect`, *Off* by default; only for the GPU renderers, greyed out on Canvas 2D): the four
  screen effects of SameBoy (Lior Halphon, MIT; `Shaders/CRT.fsh`, `FlatCRT.fsh`, `LCD.fsh` and `MonoLCD.fsh`, unchanged in `shell/tools/sameboy/`; written once in
  `shell/web/effect-shaders.js` and turned into GLSL ES 1.00, GLSL ES 3.00 and WGSL like the scalers): *CRT* (a curved tube with rounded corners, a shadow mask with the
  sub-pixels of every pixel, scanlines, a soft vertical blur), *Flat CRT*, *LCD* (sub-pixels and dark gaps between rows) and *Monochrome LCD* (smooth between pixels, dark cell
  borders, a faint shadow). They are looks, not scalers: each draws the screen one pixel of it at a time, so the renderer draws the frame as ever (the picture, the playfield
  moved by the sub-pixel scroll, the information bar, the CRT scanlines of the Scanlines choice) into a texture of its own, and an effect pass draws that texture on the
  canvas, which then has one pixel for each pixel of the screen (the box of the picture in device pixels; it is drawn again when the window changes). The effects are drawn on top of the Scaler and the Scanlines: the effect looks
  at what the scaler made (every pixel of that is a cell of the effect) and the scanlines you chose are drawn over it as well; with *Pixelated* as the Scaler and no Scanlines it
  sees the plain 320x200 picture, which is how SameBoy has them. (An early version also had every effect *instead of the scaler*, greying out the Scaler, Scale and Scanlines
  while it was on, to compare the two; only this way was kept, and a saved `raptor.effect` of *over-crt* and so on reads as *crt*.) Colours are mixed in linear light as in SameBoy's
  wrapper. Brightness still applies. Checked (`__effectCheck` of `shell/tools/scaler-gpu-check.js`) against SameBoy's shaders run unchanged in WebGL 2, on a game frame,
  blocks and noise, at five sizes of screen from 853x533 to 1920x1080 and on top of EPX at 2x and xBRZ at 3x, on all three renderers: every pixel is within one level of a
  colour (two in 142 to 679 pixels at 1920x1080, on the LCD and the Flat CRT), except where a cell's border falls exactly on the middle of a pixel of the screen (the
  Monochrome LCD at 997x691: one row and one column of the screen, 2,561 pixels, up to 87 levels: SameBoy's own result there goes by the card's rounding) and along the rounded
  edge of the CRT on WebGPU (about 650 pixels at three of the sizes, up to 14 levels, where the shader takes derivatives of the position, which WebGPU does differently).
  Every effect runs at 144 pictures a second at 1280x800 on WebGL 2 and WebGPU.
  With the *Sub-pixel scroll* on, the playfield is a fraction of a pixel lower in the frame (in quarters of a pixel at least), which an effect would not see: it reads the frame as cells at their middle, so the
  picture moved in whole cells and the quarter steps were lost (found 6 December 2026 by drawing an edge shifted by 0 to 3 quarters through the effects: the first and the second step gave the same pixels). So
  then (and when the CRT scanlines are not in the frame, which the mean would average away) a cell is the mean of four rows of the frame across it (`frame.effect.avg`; in linear light for the SameBoy effects),
  and the quarter steps show as steps of a quarter of a cell. The depixelizer in its worker has no sub-pixel scroll at all (it makes no layered pictures: see above).
  The list has seventeen more, in four families with SameBoy's: *CRT* (*zfast CRT*, *Dot mask*, *Phosphor*, *TV*, *TV (interlaced)*), *LCD and handhelds* (*Bevel*, *Retro*, *Bead*, *Dot matrix*), *Colour* (*Grey*, *Game Boy green*, *Super Game Boy*) and *Image*
  (*Neon*, *Emboss*, *Kuwahara*, *FXAA*, the anti-aliasing of the *FXAA* scaler run over what the Scaler made, and *FSR 1*, which draws that onto the screen as the *FSR 1* scaler would), from libretro's shaders (zfast CRT by Greg Hogan, the dot mask of cgwg and Lottes, Bevel and Retro by Hyllian, Neon and Phosphor by Themaister, FXAA with NVIDIA's notice) and from PixelFilterJS (credits and licences in
  `shell/native/scalers/NOTICE.md`). They work in the colours of the screen as they are, not in linear light, as those shaders do. Checked (`__pfjsEffectCheck`) on a game-sized picture: the dot mask and Retro are identical to libretro's shaders
  run unchanged, Bevel and zfast CRT within one level (zfast without the 1.0001 stretch of its own picture); TV, TV (interlaced), Dot matrix and Grey are identical to PixelFilterJS's, Game Boy green and Super Game Boy once its red and blue
  are swapped back (it has them the wrong way round, so the palettes here are the published ones), Kuwahara except the red channel (its conversion back to red has 1.042 for 1.402), Bead and Emboss within one level once its filter reads the picture
  at the middle of a pixel, not at the corner. Neon follows the original's scale of 1, and Phosphor the Cg of Themaister (PixelFilterJS's has the row and the stripes taken from the whole picture).
* **Scanlines** (the first choice of the *Effects* list; a dropdown, remembered per browser, *Fake scanlines 100%* by default; the old on/off button's
  "on" became the first choice):
  - *CRT scanlines (soft)* draw a dark gap in the lower part of every row of the game's picture
    over the finished picture, as a CRT showed it. They are drawn on the big canvas (at least
    4 canvas rows to a game row, so the lines line up with the game's rows at any size), after
    the playfield has been moved by the sub-pixel scroll. The playfield's lines move down with the
    ground (a user found that lines fixed to the screen seemed to be lost while the ground
    scrolled: measured, the mask was intact in every picture, 0.442 between the darkest and the
    brightest row of the playfield for any shift, so that was how it looked, with the ground
    cutting through the fixed lines at a new place each picture; on the monitor the game was made
    for, the ground moved a whole row at a time and its rows always had their own gap). The
    sides, the few rows the moved playfield leaves at the top and the information bar keep lines
    fixed on the picture's own grid; the bar gets its lines once per game tick in an offscreen
    canvas. The darkest row of the playfield was checked to follow the shift in all 36 pictures
    sampled. With the sub-pixel scroll off the ground steps by whole rows, and lines that stay on
    those steps are fixed on the screen, which is no different from the first version (the user
    saw the same loss there): so there the lines glide with the ground's average movement,
    `wasm_interp_phase()` (how far through one row of ground movement the picture is), while the
    ground itself still steps; they are a little out of step with the rows in between. To get
    the playfield apart from the information bar, the module makes its pictures in layers
    whenever the sub-pixel scroll is on or the page has asked for them (`wasm_interp_follow`,
    for these lines), with the playfield not moved when the scroll is off. The lines stay fixed
    when the frame rate is Original (nothing scrolls between the game's own frames) and when the
    screen shakes. The fake and aperture-grille choices below are fixed to the
    screen by design. The browser's smoothing is turned on for the CRT lines whatever the Scaler
    choice, or the lines would come out uneven.
  - *Fake scanlines 50 / 75 / 100 %* make every other row of your screen black, at that
    strength, as a mask over whatever is shown. *Aperture grille 50 / 75 / 100 %* are the same
    scanlines plus the vertical red, green and blue stripes of a Trinitron-type tube at the same
    strength: three columns that let their own colour through and darken the other two to
    (1 - strength) of it, so at 100 % each column shows one primary only and the picture is a
    third as bright. These two kinds are not drawn into the picture. They are an overlay canvas
    over it, with one pixel for each pixel of your screen (its size is the picture's size
    in device pixels, rounded down; it follows the window, fullscreen, Shape and Widescreen filler),
    filled with a repeating 1x2 or 3x2 pixel tile and blended by multiplication (CSS
    `mix-blend-mode`), so a row is exactly one pixel at any zoom, nothing is scaled or smoothed,
    it costs nothing per frame and the mouse goes through it. The thread that suggested them
    (petrockblock's "scanlines fullscreen without border", about RetroArch overlays) makes the
    same point: an overlay has to be made for the screen's own resolution, or the lines
    come out uneven. It says nothing about the pattern itself, only that the samples were
    made at 100, 75 and 50 % opacity, so the stripes' colours here are this port's own reading.
  - Checked in a browser: the overlay's pixels are the tile's (rows 255 / 128 / 64 / 0 for the
    three strengths, columns 255/128/128, 128/255/128, 128/128/255 for the 50 % grille), it
    stays within one pixel of the picture through Widescreen filler, every Shape and window sizes from
    800 to 1500 px wide, and a mission runs at the same 144 pictures a second with it on. The
    pixel density of a high-DPI screen (device pixel ratio above 1) and fullscreen were not
    tried: the code takes both into account, and no test here had either.
* **Widescreen filler** (a button, remembered per browser) makes the stage 16:9: the picture keeps
  its own shape (4:3 or 16:10) in the middle and a blurred, darkened copy of it fills the
  sides, the way raptor-web presents the game. The copy is a 64x40 canvas the page draws
  from the picture each time it changes and the browser blurs; fullscreen uses the whole
  screen whatever its shape. "Stretch to fill" shows no sides, by definition. (Fullscreen
  with Widescreen filler once showed only the blurred copy over the whole screen: out of fullscreen the
  picture is absolutely positioned and so paints over the also positioned backdrop, in fullscreen
  it sits in the grid and the backdrop painted over it; `style.css` now positions it there too.
  Headless Chromium refuses fullscreen, so this was reproduced and checked with the
  `:fullscreen` rules copied to a class, not in a real fullscreen.)
* **Frame rate** (a dropdown, remembered per browser, *Smooth (display rate)* by default) draws
  more than the game's 23.3 pictures a second during a mission: *Smooth 60 fps*, *120 fps*
  or *display rate*, which says the rate of your screen in its name (*Smooth (display rate, 144 fps)*): the page measures it from the gaps between the
  timestamps of its animation frames (the 10th percentile of the last 120 gaps, the best of the last eight readings, so a busy page only
  makes frames late and never reads high, snapped to the nearest usual rate when it is within 3%: 147 is 144); *Original (23.3 fps)* shows only what the game presents. The game logic is untouched and presents when it always did; this is the
  frame interpolation of raptor-web (`interp.cpp` there). `platform/interp.c` records, for
  every game tick, the drawing calls (sprites, shaded shapes, tiles, shadows, flames, lines,
  boxes) with the identity of the object that made each one, matches them with the previous
  tick's, and `wasm_interp_render` redraws the tick with every matched object at a place between
  its old and new position (not when it moved more than 48 pixels: that is a new object).
  The picture goes through the game's own present routines, so the sides and the screen
  shake come out as they do in the game. The game draws a tick right after thinking and
  presents it three ticks later, so interpolating from the old picture to the new one over
  that wait adds no latency: its end is exactly what the game presents. Outside a mission,
  or when the game stops ticking, the page shows the screen as it is.
  - **A phone or a tablet that cannot keep up** (a finger as its main pointer) falls back to *EPX* at
    2x and *Smooth 60 fps*: during a mission, after its first two seconds, four seconds in a row under
    85% of the screen's rate (60 at least) are enough (`judgeSpeed` in `video.js`). Only the settings the player has not chosen
    change, a message says so, and it is kept for the next visit (`raptor.lowpower`).
  - The hooks (`patches.mjs`, "frame interpolation"): the drawing routines record themselves
    and still draw, so the real picture is unchanged, twelve places tag their objects, and `RAP.C`
    marks a tick's start, its HUD, its end and the present. Nothing in the repository's
    sources is touched, and with the option off nothing is recorded.
  - Check: `RAPTOR_INTERP=1 RAPTOR_INTERP_CHECK=1 node wasm/run.mjs ...` (the headless
    runner) rebuilds every tick's playfield from its record at no interpolation and compares
    it with what the game drew; over 5,400 mission ticks there was no differing pixel.
  - A picture costs about 0.04 ms in the module; the page's colour conversion and painting
    cost more. In the browser the recording found about 100 to 170 operations a tick, 88 % of
    them matched with the previous tick.
  - **Sub-pixel scroll** (a row of the settings panel, on by default, remembered per browser; it needs a Smooth
    frame rate): the ground moves one whole game pixel per tick, which would still show as
    steps while everything else moves smoothly, and the original picture has no finer grid.
    So, as raptor-web does, the module draws the ground at whole pixels, `shift` = (pixels the
    ground moves per tick, counted from the tiles that matched, 0 to 2) x alpha, at most 1,
    higher than it should be, and the page draws the playfield part of the picture (columns 16
    to 303) again on a canvas that is a whole multiple of 320x200, lower by `shift` of a game
    pixel (to a quarter or finer, the canvas is at least 4 rows per game row high). "The ground"
    is the tiles, the ground shadows and every recorded call that moved down by as much as the
    ground since the previous tick (or is new in this one), but never an air shadow (below).
  - **What does not move with the ground stays unshifted** (a user saw the player's ship
    jiggle up and down, 2026-12-04). raptor-web shifts the whole playfield, sprites and all, but
    an object that stands still, rounded to a whole pixel and then moved by the fraction, comes
    out up to half a pixel above and below its place in turn, once a tick: measured with the ship
    idle, from -0.47 to +0.50 of a game pixel, 23 times a second. So whatever does not move as
    the ground does goes, with the information bar, into a layer that the page puts over the
    shifted playfield, unmoved: the information bar (the calls between `INTERP_Overlay(1)` and
    `(0)` in `RAP.C`) is where its pixels come out the same drawn over 0 and over 255, and so are
    the still sprites; shadows and flames, which shade what is under them, are where the whole
    picture differs from the ground alone. The layer's pixels come from the whole picture drawn
    unshifted, so what lies over what is as the game drew it. These objects step in whole game
    pixels, as with the scroll off. A pixel-art scaler sees the layer by itself, so their outlines
    are smoothed against transparency rather than against the ground, and the layer is scaled
    again whenever it changes (`wasm_interp_layer()` counts the changes). Measured in a mission
    in Chromium at 144 Hz: about 0.2 ms more in the module for each picture, and 0.5 ms (WebGPU,
    xBRZ) to 0.9 ms (2D canvas, hq2x) more work a frame in all, with no picture lost. While the
    screen shakes the picture is made whole, without the layers. With Smooth *scaling* the browser
    enlarges the canvas bilinearly, with the others by nearest pixels; the first row of the
    playfield shows the unmoved picture's row while the rest is lower.
  - What can still wobble by half a pixel: an object in its first tick (it has no movement to
    judge by yet). The ground seen through shadows, flames and see-through explosions is drawn
    unshifted.
  - **Shadows** (a user saw them blink, 2026-12-05). The game keeps them in two lists that it
    fills anew every tick, where a shadow has nothing to be known by but its place; when a ship
    ahead in a list was destroyed or flew off, every shadow behind it moved up into its
    neighbour's place. Now whoever adds a shadow says whose it is (`INTERP_ShadowOf` before the
    calls in `ENEMY.C` and `RAP.C`), and the shadow is matched under its ship's identity.
    Counted in two minutes of a mission with 10,654 air-shadow drawings: by place, 62 set out
    from another ship's shadow, 32 to 40 pixels off, and 179 found none and skipped ahead; 99
    ticks had one or the other. An air shadow also always goes with what stays unshifted:
    `SHADOW_Draw` projects it from its ship's place on the screen, so it never moves at the
    ground's pace, and going by its ship's steps, as other things do, switched it between the
    shifted and the unshifted picture (127 times in the same run).
  - Check of the layers: `RAPTOR_INTERP_CHECK=1` also puts the layered picture together the
    way the page does at alpha = 1 and compares it with the game's picture: over 5,400 mission
    ticks (and over 6,400 with the still layer) no pixel differs, except where air shadows (`SHADOW_Draw` projects them in
    perspective from the middle of the screen) and the flames (`FLAME_Up/Down` work their
    shading steps out from the height left after clipping at the top or bottom edge) landed:
    those depend on the exact row they are drawn at, so their edge pixels may differ by one
    row's worth in between ticks (they are excluded from the check). In the browser the
    ground profile of consecutive pictures at display rate moved by 2 canvas rows (half a game
    pixel) a picture, steadily, where without it 0 and 4 alternated.
  - **Sprite memory** (a bug found by a user, 2026-12-02: pressing Esc in a mission, then
    "garbled stuff and a black screen"): the recorded drawing calls point at the game's sprite
    data, and when a mission ends the game frees it and loads other graphics over it, so redrawing
    the last tick read rubbish and finally outside memory (`RuntimeError: memory access out of
    bounds` in `wasm_interp_render`). Because a trap in the middle of a redraw leaves the
    game's drawing buffers swapped for the redraw's, the game then drew into those and the
    screen stayed black for good. Three defences now: `patches.mjs` calls `INTERP_Reset()`
    when the mission loop ends and at each dialog the mission opens (help, pause, exit, abort),
    so the recorded ticks are dropped before anything is freed; every recorded picture
    keeps a fingerprint of its first 24 bytes (size and first line), compared before each
    redraw, and a picture whose memory has changed makes the redraw give up (the page shows
    the game's own screen until two new ticks are recorded); and the page catches a trap
    in the redraw, puts the game's buffers back (`wasm_interp_recover`) and restores the stack.
  - **Recording across a redraw**: the redraw used to turn recording off and leave it off,
    so a tick the game was suspended in the middle of (the retrace waits of the mega bomb's
    flash do that) was never completed and the interpolation went on showing an old tick
    while the game ran on: on screen that was a stutter for a second after a bomb, while the
    game itself kept its 23 frames a second (measured through a bomb flash with a test hook:
    22 to 25 game frames a second all the time). It now restores the state it found.
  - **The FPS counter** (a dropdown of the settings, remembered per browser) puts that figure over the picture all the time, in the corner you choose:
    top right (the default), top left, bottom left or bottom right; a corner on the edge the bar is on sits clear of where the bar comes. **Off** shows the number nowhere, not over the
    picture and not in the bar. **In the game bar** (the choice after Off) shows it only at the right end of the bar (what Off used to do), and only while the bar is
    showing; a bar too narrow for it (a small window at a large UI Scale) leaves it out, which `bar.js` finds by measuring where the last button ends (`fitBar`, the class
    `bar-tight`), so the buttons never lose their place to it. The stylesheet decides where the number shows from `data-fps` of the frame (`off`, `bar`, `tl`, `tr`, `bl`, `br`).
    An older browser that had Off chosen now shows nothing; it chooses In the game bar to get the bar's readout back.
  - **The fps figure** in the bar is the true frame rate of the page: the animation frames its loop produced in the last second. It is the display's rate
    when the page keeps up (144 on a 144 Hz screen, a still menu included: it never says "static screen" any more), what the Frame rate dropdown
    limits it to when that is lower (the same limit as the one that paces the pictures in a mission, in a menu too), and less when the scaler
    or the renderer takes too long for a frame. With the Depixelizing worker, which makes the pictures on its own a few a second, it is the pictures that came back.
    It used to be the game's own frames (about 23 in a mission, "static screen" in a menu that does not change, with the pictures drawn in
    brackets), and before that every picture put through `TILE_DisplayScreen`, the redraws included, about 167 with the frame rate on Smooth;
    interpolated pictures no longer count in the game's figure (`wasm_present_quiet`, which `wasm_stat(1)` still reports).
  - **The limit of the Frame rate dropdown is an average that is never exceeded.** `frameLoop` keeps a budget (`nextDraw`): each frame that goes
    on uses up one interval (1000 / rate ms) and a frame that comes before it is due is skipped (1 ms of slack for the wobble of the animation
    frames' timestamps; after a stall the budget starts again at the frame, so there is no burst to catch up). It used to wait `1000 / rate - 3` ms
    after the last picture, which on a 144 Hz screen let *Smooth 60 fps* through every second frame, 72 a second, and *Smooth 120 fps* every
    frame, 144, as the true fps figure showed. Now, measured on the 144 Hz test screen in a menu and in the demo mission: *display rate* 144,
    *Smooth 120 fps* 120 and *Smooth 60 fps* 60. Whatever the refresh rate is not a multiple of comes out as frames of two and of three
    refreshes in turn (60 on 144 Hz: 2, 3, 2, 3, 2 ...), the usual unevenness of a limit on a screen without a variable refresh rate. A picture that
    takes a long time still holds the next one back by 1.5 times that (`paintMs`), as before.
  - Not done: the display rate is paced by the browser's animation frames, so when the game's
    tick comes late the last picture is held for a frame (the alpha is capped at 1); nobody
    has played a whole mission this way. A test-only build hook (`RAPTOR_TEST_BOMB=1 node
    wasm/build.mjs ...`, then `module._wasm_test_set_bomb(1)` in the page) sets off the bomb's
    flash and shake without a bomb in the ship; no normal build has it.
* **Fades and "Quick fades"**: the original fades the palette in up to 128 steps,
  one per screen refresh (`INTRO.C`, `MOVIE.C`: `GFX_FadeOut(..., 100..128)`),
  i.e. up to 1.8 s, including dim pictures fading to black that look like nothing
  happens. The port reproduces that exactly. The "Quick fades" switch (on by
  default, remembered per browser) caps a fade at about 32 steps (about 0.45 s)
  and skips palette loads that change nothing, always ending on the same final
  palette; off keeps the original timing. Both are build-time patches in
  `patches.mjs` driven by `wasm_quick_fades`. When audio exists, intro sections
  timed against music will start earlier with it on.
* **Input**: events are queued and delivered through the game's own keyboard ISR
  and mouse callback. The game polls state rather than reading a queue, so
  delivery paces itself: key events are at least 12 ms apart and a key or button
  stays down at least 45 ms (about one game frame), otherwise bursts of fast
  input (automation, very quick taps) would lose keys. Nothing is dropped.
  Extended keys go out without the `0xE0` prefix, which the game's handler
  ignores anyway.
* **Sound**: effects and music are rendered by the module itself
  (`platform/audio/`) and played through an AudioWorklet.
  - Effects: DMX digital patches (format 3, 8-bit unsigned, 11025 Hz) on up to 8
    channels with DMX's pitch (128 = unchanged, 64 steps per octave), pan and
    volume rules, and priority stealing.
  - Music: MUS songs, by default through General MIDI with the TimGM6mb SoundFont (below), or
    through an OPL chip emulation, sequenced at the tick rate the game gives `DMX_Init` (70 per second; Doom's 140 would play every song twice as fast, and
    the first version of this port did: BOSS4_MUS is 1400 ticks, exactly 20 s at 70, and
    skynettx/raptor and raptor-web also run their music at 70), with the instrument
    bank (`GENMIDI_OP2`) read from FILE0000.GLB and voices allocated the way DMX did for
    AdLib/Sound Blaster cards. Whichever card SETUP.INI names, the page's **Music device** choice
    (below) decides how the songs are played; of the sound card only the FM chip is emulated.
    The General MIDI choice (a SoundFont) emulates no hardware: it stands in for the DOS setup's General MIDI
    setting, where DMX sent the notes to an outside synthesiser (what DMX sent there was not
    compared).
  - Four synthesisers can play it, chosen with the **Music device** dropdown of the *Sound* section (remembered per
    browser) so they can be compared by ear: Nuked OPL2 Lite (a YM3812 model, mono, with
    the chip's lossy output DAC), Nuked OPL3 (a YMF262 model in its
    OPL2-compatible mode; upstream's current code), the
    port's own floating-point OPL2 model, *OPL2 Extra Lite* in the menu (`own-opl2/`, the first synthesiser of this port,
    kept for the comparison) and a General MIDI SoundFont synth, the default (TinySoundFont, driven with
    the MUS events the way skynettx/raptor plays its music; a fifth choice, an older copy of Nuked OPL3 taken from
    skynettx/raptor, was removed on 2026-12-03 as it added nothing to hear but its size). The three OPL ones get the
    same register writes and agree on loudness within 0.25 dB on the songs checked.
  - Switching works while a song plays. The engine keeps a copy of every register write (the
    chips cannot be read back), resets the new chip and replays them, key-on bits last, so
    notes that were sounding restart from their attack and everything else carries on; the
    OPL voice driver keeps running whichever chip is chosen. The SoundFont synth is given
    the song's programs, controllers and sounding notes instead.
  - The General MIDI choice plays through a `.sf2` SoundFont, picked from its own list (*Music device*,
    *General MIDI*; kept as `raptor.soundfont`). The tick is on the one loaded and playing; *None*,
    ticked while an FM chip plays, goes back to the chip chosen before (`raptor.opl`), and a font that
    cannot be had is greyed out. One comes with the page, **TimGM6mb** (5.7 MB, by Tim
    Brechbill and David Bolton, GPL-2: `web/soundfonts/`, with the licence and where the file is from
    beside it), fetched when first chosen. **Load SoundFont…**, under that list, takes
    your own (kept in the browser's storage, nothing is uploaded; loading it switches to it), which then
    joins the list under its file's name (until then the list has no row for it). A General MIDI font is a different instrument set, so the level
    differs from song to song, roughly -13 to +9 dB against OPL2 Lite with TimGM6mb in the bench; the
    engine's trim for it centres the median of the 16 songs.
  - Driver details that follow DMX, as reverse-engineered in skynettx/raptor and Chocolate Doom
    (each is checked by the bench): note n sounds an octave above the standard MIDI frequency
    (DMX's table, note 60 = fnum 689 in block 4; the GENMIDI instruments allow for it with a
    carrier multiplier of 0.5, so a GM-correct pitch comes out); a channel's volume is the
    song's controller 3 as it is (default 100) held down by the master volume, the volume the
    song was started with and the fader (fade-in 0 to 127, fade-out from the heard level to 0),
    and a change reaches notes that are already sounding; with every voice busy a note takes one
    voice, a second voice that finds none is dropped; a looping song has no lost tick at the loop
    point; effect priorities are numbered as the game does (v1.0: a large number is important; v1.1
    and later: a small one is, and priority 0 is never cut); a drum that is not fixed-pitch plays
    note 60 (the key only chooses the drum); a note-on with velocity 0 is a note-off; MUS system
    event 14 ("restore volume") stops the channel's notes and sets its volume to the velocity of
    its last note, as skynettx/raptor's player does (whether DMX does just that is not known, and
    no retail song uses the event); and an effect's left and right gain come from DMX's 256-entry
    pan table (14 at the far edge, about 225 at the centre, 255 at the near edge, out of 256).
  - The worklet asks for samples when its buffer runs low (the buffer is the delay between the game starting an effect and it being heard: it starts at 30 ms, grows by 15 to 40 ms after a dropout up to 80 ms, and shrinks by 1 ms every half second without one, down to 20 ms; `?latency=<ms>` pins it; a dropout dies away and fades back in instead of clicking), so the engine's
    music clock is the audio device's clock. The game waits for songs and fades to
    finish (`while ( MUS_QrySongPlaying ( id ) );`), so if the browser is not
    consuming audio (the context cannot start before a first click or key press) the
    page advances the engine by wall time and discards the samples.
  - AudioWorklet needs HTTPS (or localhost).
  - The chip must be reset before it is asked for samples: a never-reset Nuked chip
    has a resampling ratio of 0 and `OPL2_GenerateResampled` (or `OPL3_...`) never returns. The page
    can ask for audio before the game calls `DMX_Init`, so the engine resets the chip
    lazily (a regression test covers it).
  - After every reset the engine makes DMX's start-up writes (register 0x01 = 0x20,
    0x08 = 0x40). The first matters: the YM3812 and this emulator ignore the operators'
    waveform registers until waveform select is enabled, so without it every
    instrument is a sine.
  - `node wasm/tools/audio-test.mjs` renders the songs and effects offline and checks
    each OPL chip as driven here (pitch, multiplier, level, envelope, FM), that the chips
    are about equally loud (the SoundFont synth only has to be in the same ballpark; it is
    checked when a font is given with `--soundfont=` or found at
    `wasm/gamedata/SoundFont.sf2`) and that switching between them mid-note and mid-song
    works,
    that rendering before any init does not hang, pan and pitch of effects, and seamless
    chunked rendering; `--wav` writes WAV files and spectrograms to `wasm/run/audio/`.
* **Files**: game data and saves live in IndexedDB and are copied into the
  module's in-memory file system at boot. DOS file names are case-insensitive and
  the game mixes cases (`FILE0001.GLB` vs `FILE0001.glb`, `setup.ini`), so lookups
  inside the game directory fall back to a case-insensitive match. `SETUP.INI` and
  `CHARxxxx.FIL` are written back to IndexedDB when they change. The shareware
  game keeps its own under an `sw/` key prefix, so the two games never read or
  overwrite each other's settings and pilots.

### Edits to the original sources

None to the repository's files: `build.mjs` mirrors `SOURCE/` and `GFX/` into `wasm/build/<tag>/src` and applies `patches.mjs` to the mirror, each patch with its reason, and a
patch whose text is not found exactly the expected number of times fails the build. The groups: the hooks of the frame interpolation; pump points on the reads of state that
the interrupt handlers wrote on DOS; latent bugs (`SWD_PutField` tests a pointer after using it; `OBJS_IsEquip ( EMPTY )` reads before an array); declaration clean-ups that clang rejects and
Watcom accepted; timer-callback signatures (a wasm indirect call through a mismatched type traps); the optional quick fades; Delta Sector (above); God mode (Cheats, above); the Easter eggs (above); the touch joystick (Touch controls, above); and a test-only hook that no normal build has
(`RAPTOR_TEST_BOMB`). The literal DOS addresses (`0xA0000`, `0xB8000`, the BIOS-data poke `0x41C`) are guarded hunks too.

## Not done yet

* **Audio fidelity**: nobody has listened to the four music choices against DOS output.
  The Nuked chips are proven emulators (OPL2 Extra Lite, the own model, is not). The driver around them
  follows DMX as the other ports reverse-engineered it, after a review against them found
  and fixed an octave error, unscaled volumes, volume changes that missed sounding notes,
  voice stealing and a loop gap (the tempo, found earlier, ran at twice the speed); where
  they are the only evidence, that is their choice, not proof of DMX. One difference is
  deliberate: in skynettx/raptor the percussion channel ignores its own volume once the
  master volume or fader moves, which looks like a quirk and is not copied (Chocolate
  Doom's driver clamps every channel against its own volume, as here). The levels (music
  2.0x, effects 0.55x in `audio_engine.c`) match skynettx/raptor's mix; the balance of a
  real Sound Blaster is not known. There are no PC-speaker or AdLib-effect formats; the
  General MIDI path is the choice of that name. Effects reach the
  speakers about 24 ms after the game asks for them on average (measured in a mission: 24 ms
  queued in the worklet with the adaptive buffer, 47 ms with a pinned 50 ms one; the first
  version kept about 58 ms; the audio device's own latency comes on top; on a slower machine
  the buffer grows by itself). Not changed, and not obviously wrong: effects are interpolated
  linearly from their 11025 Hz samples, which is smoother than the reference's
  sample-and-hold.
* **The two volumes**: The game's Options window has *Music Volume* and *Sound FX Volume*
  (0 to 127, kept in `SETUP.INI`), and the page's *Music* and *Sound FX* sliders are those same two,
  in percent. The page keeps them: it hands the game its levels before the game sets up its sound
  (they stand in for `SETUP.INI`'s) and again as a slider moves (an open Options window follows),
  and five times a second it reads them back, to follow the game's sliders (`wasm_volume_set`,
  `_get`, `_start`, `_moved` in `platform.c`; the calls are patched into `FX.C` and `WINDOWS.C`).
  The page also scales the module's mix of each part by the same share, so that a slider has the
  master's taper. One change to the game with it: a song also starts when the music is at 0,
  silently, so that raising the slider brings it at once and not at the next change of song.
* **High detail**: the Options window's *High Detail* / *Low Detail* draws, or leaves out, the
  shadows of the ships (in the air and on the ground) and the engine flames of the enemy ships
  (`SHADOWS.C`, `FLAME_Up` in `FLAME.C`; the player's own flames stay). The *High detail* switch of
  the *Game* section is the same setting, linked as the volumes are (`wasm_detail_set` and its
  kin); until it is changed, in either place, the game goes by `SETUP.INI`. Kept as
  `raptor.detail`.
* **Joystick/gamepad**: port 0x201 reports no joystick.
* **Pointer lock** (Capture mouse) is only partly tested: in a headed Chromium a click on the game and
  the bar's button take the lock and it is given back (the embedded browser pane refuses it, "root
  document not valid for pointer lock", and so does headless Chromium); steering with a captured mouse
  and Esc as a person presses it are not tried by a test. A
  user found that with it on no click fired: the pointer-down handler called `setPointerCapture`
  first, which throws `InvalidStateError` while the pointer is locked (pointer lock takes priority;
  [Chromium's code review](https://codereview.chromium.org/2807433003), the Pointer Events spec),
  so the button press was never passed on. It is now passed on first and the capture is
  skipped while locked or wrapped in `try`. Checked only with the lock faked (the lock element
  reported, `setPointerCapture` made to throw): press and release reach the game.
* **Touch**: the controls above were tried with emulated touches in a desktop Chromium (shareware,
  a landscape phone's size). A first try on an Android phone found its keyboard over the picture; the
  fit above it was checked with a stand-in keyboard only. Not tried in Safari.
* `rand()` parity with Watcom's CRT (demo playback), golden-frame regression
  tests, a Safari/Firefox pass (Asyncify path), modules for the 1.0 and 1.1 versions
  in the page (v1.2 shareware and registered are there; the older ones need their
  own data, whose GLB item ids differ).
* **Shareware**: driven through the intro, menus, pilot creation and the hangar in a
  Chromium browser (JSPI) and booted under Asyncify; the headless build reaches
  mission frames. A mission has not been played by hand in the browser, and a saved
  pilot file has not been round-tripped through the `sw/` store.
