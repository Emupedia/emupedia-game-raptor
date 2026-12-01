# Nuked OPL2 Lite (third-party)

`opl2.c`, `opl2.h` and `LICENSE` here are **unmodified** copies of "Nuked OPL2 Lite", a
Yamaha YM3812 (OPL2) emulator by Nuke.YKT, written from the chip's die shots and ROM
dumps. It models the chip's output DAC as well, which loses the low bits of loud samples
the way the hardware does. Its own header calls it version 0.9 beta.

* Source: https://github.com/nukeykt/Nuked-OPL2-Lite
* Revision: `f3209b087da9117a5cd0e6db2fb8bea4df4e181a` (2026-08-26, "Extra few warning and whitespace fixes")
* Git blob ids (`git hash-object`): `opl2.c` f1067c40e43a126b8670337832866fc403a34135,
  `opl2.h` ecfa78f6fb6dedd60a09f1b7601feb9ebe26f7a4, `LICENSE` 8000a6faacf471c537530805ab29523c7732e11a
* Copyright (C) 2026 Nuke.YKT
* License: GNU Lesser General Public License, version 2.1 or (at your option) any later
  version (`LICENSE`). The rest of this repository is GPLv2; the LGPL allows linking the
  library into a GPL program. Keep this notice and `LICENSE` with the files when
  redistributing builds or sources.

It is used through `OPL2_Reset`, `OPL2_WriteReg` and `OPL2_GenerateResampled` (see
`../audio_engine.c`); the rest of the API is unused. Nothing in these files was edited:
to update, replace all three with a newer revision and rerun `node wasm/tools/audio-test.mjs`.

Two behaviours of the emulator the engine has to respect:

* **Waveform select is gated.** Like the YM3812, operators ignore their waveform
  register (`0xE0`..) until register `0x01` bit 5 is set, so the engine makes DMX's
  start-up writes (`0x01` = `0x20`, `0x08` = `0x40`) after every reset.
* **A zeroed chip hangs `OPL2_GenerateResampled`.** Its resampling ratio is set only by
  `OPL2_Reset` and is 0 before that, which makes the generator loop forever. The engine
  resets the chip lazily before first use (and the bench has a regression test for it).
