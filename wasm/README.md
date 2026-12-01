# Raptor → WebAssembly

The reconstructed Raptor sources running as WebAssembly **without rewriting the
game**: the unmodified C is compiled with clang (via Emscripten) and the DOS
hardware underneath it is emulated at port level. Two front ends share that
core:

* **Browser** (`wasm/web/`): canvas, keyboard, mouse, your own game files kept in
  the browser. Playable, with sound.
* **Headless** (`wasm/run.mjs`): runs under Node on virtual time and dumps frames
  as PNGs. Used for regression checks.

## Quick start: browser

Requires Node and an Emscripten SDK (`EMSDK`, default `C:\emsdk`).

```powershell
node wasm/build.mjs --version=RAP12R --release --target=web                # Asyncify build (any browser)
node wasm/build.mjs --version=RAP12R --release --target=web --yield=jspi    # JSPI build (Chrome/Edge 137+, smaller)

node wasm/serve.mjs                                                         # then open http://127.0.0.1:8123/ (see below for the game files)
```

The page picks JSPI when the browser has it and falls back to Asyncify
(`?build=jspi|asyncify` forces one). Drop your Raptor folder on the page (or use
"Choose folder"); the game files are copied into the browser's IndexedDB so
this happens once. The page needs `FILE0000.GLB` to `FILE0004.GLB` and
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

The server is a development tool; the game data is not ours to distribute, so
`wasm/gamedata/` stays out of git and out of `pack-web.mjs`'s `wasm/dist/`.

To deploy, `node wasm/pack-web.mjs` writes a static `wasm/dist/` (page + both
builds, no game data): any static host works, no special headers needed.

Controls: the game's own. Arrows move, `Ctrl` fires, `Alt` special weapon,
`Space` switches weapon (all rebindable in `SETUP.INI`), or steer with the mouse.
"Capture mouse" locks the pointer so the cursor is driven by relative motion like
the DOS mouse driver; without it the cursor follows the pointer over the canvas.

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
| `platform/dmx_stub.c` | Headless build: silent DMX/Apogee API that reports every card as present and counts calls. |
| `platform/dmx_audio.c` | Browser build: the DMX API (`SFX_*`, `MUS_*`, `WAV_PlayMode`, card detects) on the audio engine. |
| `platform/audio/` | `audio_engine.c` (MUS sequencer, GENMIDI voice driver, 8-channel sample mixer), `audio_exports.c` (entry points for JS), and `nuked-opl2-lite/`: the third-party Nuked OPL2 Lite (YM3812) emulator, unmodified (LGPL-2.1+, see its `NOTICE.md`). |
| `web/audio.js`, `web/audio-worklet.js` | AudioContext and AudioWorklet that pull samples from the engine; GENMIDI is read out of the player's own GLB. |
| `tools/glb.mjs`, `tools/audio-test.mjs` | GLB reader (list/extract items) and the offline audio test bench. |
| `web/` | `index.html`, `host.js` (boot, video, input, saves), `keymap.js`, `store.js` (IndexedDB), `style.css`. |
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
  original; the game draws 320x200 for a 4:3 monitor), 16:10 square pixels, and
  stretch-to-fill; the stage uses the whole window, so a 2560x1080 screen gets a
  picture as large as its height allows (fullscreen: 1440x1080 for 4:3).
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
  - Music: MUS songs (140 ticks/s) through the Nuked OPL2 Lite emulator, a model of
    the YM3812 itself (mono, with the chip's lossy output DAC), with the instrument bank
    (`GENMIDI_OP2`) read from FILE0000.GLB and voices allocated the way DMX did for
    AdLib/Sound Blaster cards. Whichever card SETUP.INI names, music is played this
    way (the General MIDI hardware path has no software equivalent here).
  - The worklet asks for samples when its ~50 ms buffer runs low, so the engine's
    music clock is the audio device's clock. The game waits for songs and fades to
    finish (`while ( MUS_QrySongPlaying ( id ) );`), so if the browser is not
    consuming audio (the context cannot start before a first click or key press) the
    page advances the engine by wall time and discards the samples.
  - AudioWorklet needs HTTPS (or localhost).
  - The chip must be reset before it is asked for samples: a never-reset Nuked chip
    has a resampling ratio of 0 and `OPL2_GenerateResampled` never returns. The page
    can ask for audio before the game calls `DMX_Init`, so the engine resets the chip
    lazily (a regression test covers it).
  - After every reset the engine makes DMX's start-up writes (register 0x01 = 0x20,
    0x08 = 0x40). The first matters: the YM3812 and this emulator ignore the operators'
    waveform registers until waveform select is enabled, so without it every
    instrument is a sine.
  - `node wasm/tools/audio-test.mjs` renders the songs and effects offline and checks
    the chip as driven here (pitch, multiplier, level, envelope, FM), that rendering
    before any init does not hang, pan and pitch of effects, and seamless chunked
    rendering; `--wav` writes WAV files and spectrograms to `wasm/run/audio/`.
* **Files**: game data and saves live in IndexedDB and are copied into the
  module's in-memory file system at boot. DOS file names are case-insensitive and
  the game mixes cases (`FILE0001.GLB` vs `FILE0001.glb`, `setup.ini`), so lookups
  inside the game directory fall back to a case-insensitive match. `SETUP.INI` and
  `CHARxxxx.FIL` are written back to IndexedDB when they change.

### Edits to the original sources

Seven small guarded hunks (`#ifdef RAPTOR_WASM`, no-ops for DOS builds) in
`GFXAPI.H`, `GFXAPI.C`, `RAP.C`, `KBDAPI.C`: the `FRAME_COUNT` hook and the
literal DOS addresses `0xA0000`, `0xB8000` and the BIOS-data poke `0x41C`, which
would otherwise alias wasm linear memory.

## Not done yet

* **Audio fidelity**: the chip itself is a proven emulator, but the driver around it
  (voice allocation, volume mapping, MUS handling) is written from DMX's documented
  behaviour and has not been compared against DOS output by ear; the levels (music
  1.8x, effects 0.55x in `audio_engine.c`) were set by measurement. There are no
  PC-speaker or AdLib-effect formats and no General MIDI synth.
* **Joystick/gamepad**: port 0x201 reports no joystick.
* **Pointer lock** is implemented but untested: the embedded browser pane used for
  development refuses it ("root document not valid for pointer lock").
* **Touch**: a finger acts as a left-button mouse; there are no on-screen keys.
* `rand()` parity with Watcom's CRT (demo playback), golden-frame regression
  tests, a Safari/Firefox pass (Asyncify path), per-version modules in the page.
