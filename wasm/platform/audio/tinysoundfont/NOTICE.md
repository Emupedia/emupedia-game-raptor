# TinySoundFont

`tsf.h` is Bernhard Schelling's [TinySoundFont](https://github.com/schellingb/TinySoundFont)
(v0.9, "SoundFont2 synthesizer", MIT license, see `LICENSE`), copied unmodified.

| | |
|---|---|
| Source | `include/TinySoundFont/tsf.h` and `LICENSE` of a local checkout of skynettx/raptor (`HEAD` `746c35a`), which uses it the same way |
| Blobs | `tsf.h` `c94ba0de0613401d3d5043ade59e4ef5a503fcca`, `LICENSE` `714dae68540c7c1573ef23d98ab4f67b805152ea` (git blob hashes) |

It is the fifth choice of the **Music chip** dropdown: a General MIDI synthesiser instead of an OPL
chip. `tsf_synth.c` defines the implementation and drives it with the MUS events the way
skynettx/raptor's `mputsf.cpp` does (the channel mapping and the controller map are theirs; the
pitch wheel is scaled to 14 bits, where theirs passes the 8-bit MUS value straight through).

**No SoundFont is included.** skynettx/raptor does not ship one either: its README asks for a
GM-compatible `.sf2` such as FluidR3_GM. Here the page takes one from the "SoundFont..." button
(kept in the browser's storage, nothing is uploaded), or, from the local dev server, from a
`SoundFont.sf2` next to the game data in `wasm/gamedata/` (which git ignores). Until one is
loaded the SoundFont choice stays greyed out.

`tsf_synth.c` renders in fixed blocks of 64 frames, so the samples do not depend on how the host
chunks its requests, and `tsfs_reset` lets the fade-out TinySoundFont starts on `tsf_reset` run to
its end unheard, so one song's tail cannot leak into the next.
