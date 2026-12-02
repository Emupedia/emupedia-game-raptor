# Raptor → WebAssembly

The reconstructed Raptor sources running as WebAssembly **without rewriting the
game**: the unmodified C is compiled with clang (via Emscripten) and the DOS
hardware underneath it is emulated at port level. Two front ends share that
core:

* **Browser** (`wasm/web/`): canvas, keyboard, mouse. Playable, with sound. It
  comes with the shareware episode (Apogee's package, see below); the full game
  uses your own files, kept in the browser.
* **Headless** (`wasm/run.mjs`): runs under Node on virtual time and dumps frames
  as PNGs. Used for regression checks.

## Quick start: browser

Requires Node and an Emscripten SDK (`EMSDK`, default `C:\emsdk`).

```powershell
node wasm/build.mjs --version=RAP12R --release --target=web                # Asyncify build (any browser)
node wasm/build.mjs --version=RAP12R --release --target=web --yield=jspi    # JSPI build (Chrome/Edge 137+, smaller)
node wasm/build.mjs --version=RAP12S --release --target=web                # the same two for the shareware game
node wasm/build.mjs --version=RAP12S --release --target=web --yield=jspi

node wasm/serve.mjs                                                         # then open http://127.0.0.1:8123/ (see below for the game files)
```

The page picks JSPI when the browser has it and falls back to Asyncify
(`?build=jspi|asyncify` forces one). **Play shareware** needs nothing else: the
shareware package is in `wasm/web/shareware/` and the page runs it with the
shareware build of the game (`/?shareware` starts it without the click). For the
full game, drop your Raptor folder on the page (or use "Choose folder"); the game
files are copied into the browser's IndexedDB so this happens once. The two games
are separate modules, so a page runs one of them; "Use my own game files" in the
shareware game reloads into the loader. The page needs `FILE0000.GLB` to `FILE0004.GLB` and
`FILE_ID.DIZ` (the game compares that file with a copy inside `FILE0000.GLB` at
start-up and quits with "Critical file FILE_ID.DIZ missing or modified" without
it); `SETUP.INI` and `CHAR*.FIL` are used if present. If something is missing the
page says which file, keeps what you picked, and a second pick adds to it. When
the game quits with an error, the overlay shows what it printed.

For local testing you can skip the picking. The dev server exposes a game folder
read-only on `127.0.0.1` (`--game=<folder>`, or `RAPTOR_GAME_DIR`, or, without either,
the copy in `wasm/gamedata/`), and a page that has no game data of its own loads it
from there without asking (`/?manual` shows the file picker instead):

```powershell
# one-off: copy what the page needs (git ignores wasm/gamedata/)
$g = "D:\...\Raptor - Call of the Shadows"; New-Item -ItemType Directory -Force wasm/gamedata | Out-Null
"FILE0000.GLB","FILE0001.GLB","FILE0002.GLB","FILE0003.GLB","FILE0004.GLB","FILE_ID.DIZ","SETUP.INI" | % { Copy-Item "$g\$_" wasm/gamedata/ }
node wasm/serve.mjs
```

A `SoundFont.sf2` in the same folder (optional) is offered to the page for its SoundFont music
choice. The server is a development tool; the registered game's data is not ours to
distribute, so `wasm/gamedata/` stays out of git and out of `pack-web.mjs`'s
`wasm/dist/`.

To deploy, `node wasm/pack-web.mjs` writes a static `wasm/dist/` (the page, the
shareware package and the builds of both games, but no registered data): any static
host works, no special headers needed.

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
fires, `Alt` is the special weapon and `Space` switches weapon (rebindable in `SETUP.INI`). The
**Controls** choice on the page rewrites that line and restarts the game. "Capture mouse" locks
the pointer so the cursor is driven by relative motion like the DOS mouse driver; without it the
cursor follows the pointer, also when it leaves the picture (it keeps steering at the edge). The
game draws the menu cursor from a timer service it starts at 15 calls a second, so the cursor
hopped 15 times a second however fast the mouse moved (the SDL ports of the game redraw it at every
refresh instead); `patches.mjs` starts it at 140, the game's own timer rate, and a menu now repaints
at the speed of the mouse (about 127 pictures a second against 14.5 measured before). F11
and F12 stay with the browser and never reach the game (any key press skips a cutscene), keys are
released when the tab loses focus or is hidden, and in fullscreen (Chromium) Esc reaches the
game's "Abort Mission?" instead of leaving fullscreen: hold it to leave.

## Quick start: headless

```powershell
node wasm/build.mjs --version=RAP12R --release   # -> wasm/build/RAP12R-rel/  (add --ubsan for a UBSan build)

$env:RAPTOR_GAME_DIR = "D:\...\Raptor - Call of the Shadows"   # retail data, read-only
node wasm/run.mjs --version=RAP12R --release --every=100 --max-presents=2000
```

All six versions (`RAP10S/R`, `RAP11S/R`, `RAP12S/R`) build. Only 1.2 can run
with the v1.2 retail data: the 1.0/1.1 sources use different GLB item IDs.

`run.mjs` copies the data it needs into `wasm/run/<tag>/` (the retail install
is never written to) and writes frames to `wasm/run/<tag>/out/`.
Options: `--dump=1,30,90` (present numbers), `--every=N`, `--dump-vsec=N`,
`--keys="ms:scancode,..."` (negative scancode = release),
`--mouse="ms:x:y:buttons,..."`, `--max-presents`, `--max-vsec`, `--timeout`.

## How it works

| Piece | What it does |
|---|---|
| `build.mjs` | Mirrors `SOURCE/` and `GFX/` into `wasm/build/<tag>/src` (stripping DOS `^Z` EOF bytes, applying `patches.mjs`) and compiles with the same include paths and `-D` version macros as the original makefiles. `--target=node` (default) or `--target=web`. |
| `patches.mjs` | Build-time patches applied only to the mirror, each with a reason. The reconstruction sources stay byte-identical so DOS builds are unaffected. |
| `compat/` | Shim headers for Watcom (`dos.h`, `conio.h`, `io.h`, `dpmiapi.h`, `dmx.h`) and the force-included `watcom_compat.h`. |
| `platform/asm_port.c` | C ports of the four assembly modules (971 lines), quirks preserved. |
| `platform/platform.c` | Emulated hardware: VGA DAC and a 70 Hz retrace bit, keyboard controller + IRQ1 vector, INT 10h/33h (mouse driver position and callback), DPMI memory, and the timer-service scheduler. |
| `platform/web_host.c` | Browser glue: real-time clock, the yield, paced input queues, exports the page reads. |
| `platform/scalers/` | The pixel-art scalers of the Scaling dropdown: EPX, MMPX, xBR, HQ2x and bilinear (C ports of the JavaScript in quadplay's `tools/scalepix.html`), Eagle, 2xSaI, Super 2xSaI and Super Eagle (from DOSBox's `render_templates_sai.h`), and Depixelizing Pixel Art (`depixel.c`, a port of depixel-js); `NOTICE.md` has the authors and licenses. `wasm/tools/scaler-test.mjs` compares each with its original, `wasm/tools/gen-hq2x.mjs` writes `hq2x_cases.inc`, `wasm/tools/sai-ref.c` is the DOSBox harness of the test. |
| `platform/interp.c`, `compat/interp.h` | Frame interpolation (see Video): records a mission tick's drawing calls, matches objects with the previous tick and redraws pictures in between. The hooks it needs are put into the mirrored sources by `patches.mjs`. |
| `platform/dmx_stub.c` | Headless build: silent DMX/Apogee API that reports every card as present and counts calls. |
| `platform/dmx_audio.c` | Browser build: the DMX API (`SFX_*`, `MUS_*`, `WAV_PlayMode`, card detects) on the audio engine. |
| `platform/audio/` | `audio_engine.c` (MUS sequencer, GENMIDI voice driver, 8-channel sample mixer), `audio_exports.c` (entry points for JS), and the five music synthesisers (see Sound below): `nuked-opl2-lite/` (Nuked OPL2 Lite, YM3812), `nuked-opl3/` (Nuked OPL3, YMF262) and `skynettx-opl3/` (skynettx/raptor's older copy of it, behind a renaming wrapper), all third-party, unmodified and LGPL-2.1+; `tinysoundfont/` (TinySoundFont, MIT, plus the driver that feeds it the MUS events); and `own-opl2/` (the floating-point OPL2 model written for this port). Each folder has a `NOTICE.md` with its provenance. |
| `web/audio.js`, `web/audio-worklet.js` | AudioContext and AudioWorklet that pull samples from the engine; GENMIDI is read out of the player's own GLB. |
| `tools/glb.mjs`, `tools/audio-test.mjs` | GLB reader (list/extract items) and the offline audio test bench. |
| `web/` | `index.html`, `host.js` (boot, video, input, saves), `keymap.js`, `store.js` (IndexedDB), `style.css`, and `shareware/` (Apogee's package, see above). |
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

* **Video**: the page scans the emulated VGA aperture and DAC out to a 320x200
  canvas on every animation frame (a CRT scans out continuously). A cheap hash
  of the VGA contents skips the conversion and upload when nothing changed, which
  matters on a 144 Hz display showing a 23 fps game. "Shape" cycles 4:3 (the
  original; the game draws 320x200 for a 4:3 monitor), 16:10 square pixels (the default
  of a new browser), and stretch-to-fill; the stage uses the whole window, so a 2560x1080 screen gets a
  picture as large as its height allows (fullscreen: 1440x1080 for 4:3).
* **Scaling** (a dropdown, remembered per browser) is how the 320x200 picture is enlarged:
  *Pixelated* shows the canvas with nearest pixels (hard edges, uneven pixel sizes at
  non-integer sizes); *Smooth scaling* lets the browser enlarge it bilinearly straight
  from 320x200; *Sharp scaling* is skynettx/raptor's method (`i_video.cpp`, from Chocolate
  Doom): the picture is first drawn with nearest pixels onto a canvas that is the next whole
  multiple of 320x200 above the size it has on the screen in device pixels (per direction, so
  1016x634 shown makes 1280x800; capped at 12x and 20x), and the browser then smooths that
  down to fit, which keeps pixels crisp without the shimmer of pixelated at odd sizes. The
  canvas follows the window, shape and fullscreen changes.
  - **Pixel-art scalers** (the second group of the dropdown) start from Sharp scaling: the
    320x200 picture is first enlarged 2x by one of the algorithms of quadplay's `scalepix`,
    which rounds corners and diagonals instead of copying pixels, and the 640x400 result is
    then drawn with nearest pixels onto a canvas that is a whole multiple of it (an even
    multiple of 320x200) and smoothed down by the browser. *MMPX* (Morgan McGuire and Mara
    Gagiu, JCGT 2021: keeps square corners and handles 2:1 slopes, built for small sprites and
    fonts) and *EPX / Scale2x* (Eric Johnston, Andrea Mazzoleni) only use colours of the
    picture; *xBR* (Hyllian) too, or with blended edges (*xBR, blended edges*: the
    antialias switch of scalepix); *HQ2x* (Maxim Stepin) and the two *bilinear 2x* versions
    (scalepix's, shifted half a pixel, and the unbiased one that is averaged with the
    picture) make new colours. scalepix's "nearest" is Sharp scaling itself, and its half-size
    scalers shrink and have no use here.
  - **More classic scalers** (the same group): *Eagle* (Dirk Stevens: a corner takes the colour of
    the three pixels around it when they agree, so it only uses colours of the picture) and the
    three of Derek Liauw Kie Fa ("Kreed"), *2xSaI*, *Super 2xSaI* and *Super Eagle*, which look
    along the diagonals and blend (they make new colours). They are translations of DOSBox's `render_templates_sai.h` and give the same pixels
    as it on opaque pictures; with transparency (the information bar) the blends weigh a colour
    by its alpha, which DOSBox's code, made for opaque screens, has no rule for.
  - **Depixelizing Pixel Art** (its own group, *2x* and *4x*): Kopf and Lischinski's
    algorithm (SIGGRAPH 2011) does not look at a pixel's neighbours for a rule but turns the
    whole picture into smooth shapes: it links pixels of similar colour (including the diagonals,
    removing the ones that cross by the heuristics of the paper: curves, islands, sparse pixels),
    draws the borders between the regions as splines whose points are moved to make them as
    smooth as possible, and renders the regions with a Gaussian weighting at the size asked for.
    `platform/scalers/depixel.c` follows Jimb Esser's JavaScript, depixel-js (itself Felix Kreuzer's
    GPU version of the paper's algorithm), and gave the same pixels as it on 46 pictures at 2x and 9
    each at 1x, 3x and 4x. The 4x choice is the same algorithm drawn four times as large per side:
    smoother curves, for twice the work. **It is slow**: about 90 to 160 ms for a 320x200 picture at 2x
    and 235 to 330 ms at 4x in Node (rasterizing is 85% of it), against 1 to 12 ms for the others.
    There is no incremental path as for the others, because where it joins pixels depends on curves of any
    length: a changed place cannot be redone alone, so a picture is made as a whole or, when it is the
    same as the last one, not at all. Menus and other still screens cost nothing after the first
    picture. In a mission the page makes a few pictures a second (the game's demo mission in Chromium under
    test automation: 3 a second at 2x, 1 to 2 at 4x, with the game at 7 and 2 to 5 steps a second instead of 23), and the game itself slows down with it because it runs on the same thread:
    this is for looking at the art, not for playing. A worker would free the game (not done).
  - The scalers are C in the module (`platform/scalers/scalers.c`), not JavaScript, because
    they run for every picture at the display rate. Each is meant to give the very same
    pixels as the JavaScript it comes from, and `node wasm/tools/scaler-test.mjs` checks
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
    runs on the same thread), so a slow scaler means fewer pictures, not a slower game (up to depixelizing,
    whose single picture takes longer than that rule can make up for). In
    Node, outside the incremental path, a picture costs 0.6 / 3 / 11 / 5 ms (EPX / MMPX / xBR /
    HQ2x).
  - What is not here: xBR's 3x and 4x, which the same JavaScript has but scalepix does not use,
    the vectorized (SVG-like) output of the depixelizing paper, and any GPU path. The references
    (scalepix, DOSBox's header, depixel-js) are read from your own checkouts when the test is run
    (`--scalepix=`, `--dosbox-sai=`, `--depixel-js=`); they are not copied into this repository,
    but the code ported from them is (see `NOTICE.md`; HQ2x is LGPL 3 or later, 2xSaI and its
    relatives GPL 2 or later, the others MIT).
* **Scanlines** (a dropdown, remembered per browser, off by default; the old on/off button's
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
    screen by design. The browser's smoothing is turned on for the CRT lines whatever the Scaling
    choice, or the lines would come out uneven.
  - *Fake scanlines 50 / 75 / 100 %* make every other row of your screen black, at that
    strength, as a mask over whatever is shown. *Aperture grille 50 / 75 / 100 %* are the same
    scanlines plus the vertical red, green and blue stripes of a Trinitron-type tube at the same
    strength: three columns that let their own colour through and darken the other two to
    (1 - strength) of it, so at 100 % each column shows one primary only and the picture is a
    third as bright. These two kinds are not drawn into the picture. They are an overlay canvas
    over it, with one pixel for each pixel of your screen (its size is the picture's size
    in device pixels, rounded down; it follows the window, fullscreen, Shape and Widescreen),
    filled with a repeating 1x2 or 3x2 pixel tile and blended by multiplication (CSS
    `mix-blend-mode`), so a row is exactly one pixel at any zoom, nothing is scaled or smoothed,
    it costs nothing per frame and the mouse goes through it. The thread that suggested them
    (petrockblock's "scanlines fullscreen without border", about RetroArch overlays) makes the
    same point: an overlay has to be made for the screen's own resolution, or the lines
    come out uneven. It says nothing about the pattern itself, only that the samples were
    made at 100, 75 and 50 % opacity, so the stripes' colours here are this port's own reading.
  - Checked in a browser: the overlay's pixels are the tile's (rows 255 / 128 / 64 / 0 for the
    three strengths, columns 255/128/128, 128/255/128, 128/128/255 for the 50 % grille), it
    stays within one pixel of the picture through Widescreen, every Shape and window sizes from
    800 to 1500 px wide, and a mission runs at the same 144 pictures a second with it on. The
    pixel density of a high-DPI screen (device pixel ratio above 1) and fullscreen were not
    tried: the code takes both into account, and no test here had either.
* **Widescreen** (a button, remembered per browser) makes the stage 16:9: the picture keeps
  its own shape (4:3 or 16:10) in the middle and a blurred, darkened copy of it fills the
  sides, the way raptor-web presents the game. The copy is a 64x40 canvas the page draws
  from the picture each time it changes and the browser blurs; fullscreen uses the whole
  screen whatever its shape. "Stretch to fill" shows no sides, by definition. (Fullscreen
  with Widescreen once showed only the blurred copy over the whole screen: out of fullscreen the
  picture is absolutely positioned and so paints over the also positioned backdrop, in fullscreen
  it sits in the grid and the backdrop painted over it; `style.css` now positions it there too.
  Headless Chromium refuses fullscreen, so this was reproduced and checked with the
  `:fullscreen` rules copied to a class, not in a real fullscreen.)
* **Frame rate** (a dropdown, remembered per browser, *Smooth (display rate)* by default) draws
  more than the game's 23.3 pictures a second during a mission: *Smooth 60 fps*, *120 fps*
  or *display rate*; *Original (23 fps)* shows only what the game presents. The game logic is untouched and presents when it always did; this is the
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
  - **Sub-pixel scroll** (a button, on by default, remembered per browser; it needs a Smooth
    frame rate): the ground moves one whole game pixel per tick, which would still show as
    steps while everything else moves smoothly, and the original picture has no finer grid.
    So, as raptor-web does, the module draws the playfield (every recorded call that is not
    the information bar) at whole pixels, `shift` = (pixels the ground moves per tick,
    counted from the tiles that matched, 0 to 2) x alpha, at most 1, higher than it should be,
    and the page draws the playfield part of the picture (columns 16 to 303) again on a canvas
    that is a whole multiple of 320x200, lower by `shift` of a game pixel (to a quarter or
    finer, the canvas is at least 4 rows per game row high); every object comes out at
    its interpolated place plus the fraction, ground and sprites alike. The information bar
    is built as a layer of its own (the calls between `INTERP_Overlay(1)` and `(0)` in `RAP.C`,
    drawn over 0 and over 255 on the module's side, the pixels that came out the same are the
    bar's) and the page puts it over the shifted playfield, so it does not move with the
    ground. While the screen shakes the picture is made whole, without the layers. With
    Smooth *scaling* the browser enlarges the canvas bilinearly, with the others by nearest
    pixels; the first row of the playfield shows the unmoved picture's row while the rest is
    lower.
  - Check of the layers: `RAPTOR_INTERP_CHECK=1` also puts the layered picture together the
    way the page does at alpha = 1 and compares it with the game's picture: over 5,400 mission
    ticks no pixel differs, except where air shadows (`SHADOW_Draw` projects them in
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
  - **The fps figure** beside the buttons counts the game's own frames. It used to count
    every picture put through `TILE_DisplayScreen`, the redraws included, and read about 167 with
    the frame rate on Smooth; interpolated pictures no longer count (`wasm_present_quiet`).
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
  - Music: MUS songs through an OPL chip emulation, sequenced at the tick rate the game
    gives `DMX_Init` (70 per second; Doom's 140 would play every song twice as fast, and
    the first version of this port did: BOSS4_MUS is 1400 ticks, exactly 20 s at 70, and
    skynettx/raptor and raptor-web also run their music at 70), with the instrument
    bank (`GENMIDI_OP2`) read from FILE0000.GLB and voices allocated the way DMX did for
    AdLib/Sound Blaster cards. Whichever card SETUP.INI names, music is played this
    way (the General MIDI hardware path has no software equivalent here).
  - Five synthesisers can play it, chosen with the **Music chip** dropdown (remembered per
    browser) so they can be compared by ear: Nuked OPL2 Lite (a YM3812 model, mono, with
    the chip's lossy output DAC; the default), Nuked OPL3 (a YMF262 model in its
    OPL2-compatible mode; upstream's current code), skynettx/raptor's older copy of Nuked
    OPL3 (the same register stream gives different samples, see its `NOTICE.md`), the
    port's own floating-point OPL2 model (`own-opl2/`, the first synthesiser of this port,
    kept for the comparison) and a General MIDI SoundFont synth (TinySoundFont, driven with
    the MUS events the way skynettx/raptor plays its music). The four OPL ones get the
    same register writes and agree on loudness within 0.25 dB on the songs checked.
  - Switching works while a song plays. The engine keeps a copy of every register write (the
    chips cannot be read back), resets the new chip and replays them, key-on bits last, so
    notes that were sounding restart from their attack and everything else carries on; the
    OPL voice driver keeps running whichever chip is chosen. The SoundFont synth is given
    the song's programs, controllers and sounding notes instead.
  - The SoundFont choice needs a `.sf2` file, and none is included: skynettx/raptor does not
    ship one either (its README suggests FluidR3_GM). The **SoundFont...** button takes one
    (kept in the browser's storage, nothing is uploaded; picking it switches to it), and the
    dev server offers a `SoundFont.sf2` from `wasm/gamedata/`. Until one is loaded the choice
    is greyed out. A General MIDI font is a different instrument set, so the level differs
    from song to song, roughly -13 to +9 dB against OPL2 Lite with the font used in the bench
    (TimGM6mb); the engine's trim for it centres the median of the 16 songs.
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

Seven small guarded hunks (`#ifdef RAPTOR_WASM`, no-ops for DOS builds) in
`GFXAPI.H`, `GFXAPI.C`, `RAP.C`, `KBDAPI.C`: the `FRAME_COUNT` hook and the
literal DOS addresses `0xA0000`, `0xB8000` and the BIOS-data poke `0x41C`, which
would otherwise alias wasm linear memory.

## Not done yet

* **Audio fidelity**: nobody has listened to the five music choices against DOS output.
  The Nuked chips are proven emulators (the own model is not). The driver around them
  follows DMX as the other ports reverse-engineered it, after a review against them found
  and fixed an octave error, unscaled volumes, volume changes that missed sounding notes,
  voice stealing and a loop gap (the tempo, found earlier, ran at twice the speed); where
  they are the only evidence, that is their choice, not proof of DMX. One difference is
  deliberate: in skynettx/raptor the percussion channel ignores its own volume once the
  master volume or fader moves, which looks like a quirk and is not copied (Chocolate
  Doom's driver clamps every channel against its own volume, as here). The levels (music
  2.0x, effects 0.55x in `audio_engine.c`) match skynettx/raptor's mix; the balance of a
  real Sound Blaster is not known. There are no PC-speaker or AdLib-effect formats; the
  General MIDI path is the SoundFont choice, which needs your own `.sf2`. Effects reach the
  speakers about 24 ms after the game asks for them on average (measured in a mission: 24 ms
  queued in the worklet with the adaptive buffer, 47 ms with a pinned 50 ms one; the first
  version kept about 58 ms; the audio device's own latency comes on top; on a slower machine
  the buffer grows by itself). Not changed, and not obviously wrong: effects are interpolated
  linearly from their 11025 Hz samples, which is smoother than the reference's
  sample-and-hold.
* **Joystick/gamepad**: port 0x201 reports no joystick.
* **Pointer lock** (Capture mouse) is still untested against a real lock: the embedded browser
  pane refuses it ("root document not valid for pointer lock") and so does headless Chromium. A
  user found that with it on no click fired: the pointer-down handler called `setPointerCapture`
  first, which throws `InvalidStateError` while the pointer is locked (pointer lock takes priority;
  [Chromium's code review](https://codereview.chromium.org/2807433003), the Pointer Events spec),
  so the button press was never passed on. It is now passed on first and the capture is
  skipped while locked or wrapped in `try`. Checked only with the lock faked (the lock element
  reported, `setPointerCapture` made to throw): press and release reach the game.
* **Touch**: a finger acts as a left-button mouse; there are no on-screen keys.
* `rand()` parity with Watcom's CRT (demo playback), golden-frame regression
  tests, a Safari/Firefox pass (Asyncify path), modules for the 1.0 and 1.1 versions
  in the page (v1.2 shareware and registered are there; the older ones need their
  own data, whose GLB item ids differ).
* **Shareware**: driven through the intro, menus, pilot creation and the hangar in a
  Chromium browser (JSPI) and booted under Asyncify; the headless build reaches
  mission frames. A mission has not been played by hand in the browser, and a saved
  pilot file has not been round-tripped through the `sw/` store.
