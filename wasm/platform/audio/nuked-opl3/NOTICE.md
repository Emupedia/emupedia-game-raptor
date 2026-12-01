# Nuked OPL3

`opl3.c` and `opl3.h` are Nuke.YKT's Nuked OPL3 (a YMF262 emulator), copied unmodified.

| | |
|---|---|
| Source | <https://github.com/nukeykt/Nuked-OPL3>, from a local checkout of that repository |
| Revision | `765ec96` ("remove NEW bit checks for 4-op channels"), the checkout's `HEAD`; the header still says "version: 1.8" |
| Blobs | `opl3.c` `4847022d53d5905702a45bef188102197601b7d9`, `opl3.h` `4abc29fc6e0ce6733efac346929c78de01c7deb1`, `LICENSE` `8000a6faacf471c537530805ab29523c7732e11a` (git blob hashes, identical to the checkout's) |
| License | GNU Lesser General Public License 2.1 or later (`LICENSE`; the header says the same) |

It is one of three OPL emulations the port can play the music with; the page has a dropdown
for switching while a song plays (`wasm/platform/audio/audio_engine.c`). This one runs in its
OPL2-compatible mode (register 0x105 is never written), which is what a Sound Blaster Pro 2 or
16 card was.

Things worth knowing when comparing it with the other two:

* The same register stream gives bit-identical output from this revision and from the
  "Nuked-OPL3-fast" copy that Chocolate Doom ships, and a different output from the older
  `opl3.cpp` in skynettx/raptor (also labelled 1.8, from before upstream's later envelope
  fixes). Checked once, during development, on three pseudo-random register streams with a
  throwaway program that is not part of the repository.
* The audio engine resets the chip before it is first used: a never-reset chip has a
  resampling ratio of 0 and `OPL3_GenerateResampled` would never return.
