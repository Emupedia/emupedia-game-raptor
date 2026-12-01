# Nuked OPL3, skynettx/raptor's copy

`opl3.c` and `opl3.h` are the Nuked OPL3 (a YMF262 emulator by Nuke.YKT) that
[skynettx/raptor](https://github.com/skynettx/raptor) compiles for its OPL music, copied unmodified.

| | |
|---|---|
| Source | `src/opl3.cpp` and `src/opl3.h` of a local checkout of skynettx/raptor, `HEAD` `746c35a` (2026-09-28) |
| Change | none; `opl3.cpp` is stored as `opl3.c` (it compiles as C unchanged) |
| Blobs | `opl3.c` `56dcce58589d32aad86cc497ea92f56248d8ff1d`, `opl3.h` `d2fac312ab55eef5c4a9c4614d2b0864c085f203` (git blob hashes) |
| License | GNU Lesser General Public License 2.1 or later (the headers say so; `LICENSE` is that license text) |

It is kept next to the current upstream copy in `../nuked-opl3/` because the two are not the same
code: both headers say "version: 1.8", but on the same register stream this copy and upstream's
`765ec96` give different samples (about one sample in eight on random streams; the loudness of
real songs is the same). Upstream's history after 1.8 includes envelope-generator fixes, which is
the likely reason, but that was not traced. This is the OPL3 that skynettx/raptor itself plays
its music with, so the dropdown on the page lets the two be heard against each other.

`sk_opl3.c` includes `opl3.c` after renaming its public functions (`OPL3_Reset` to `SKOPL3_Reset`
and so on), so that both copies can live in one module, and gives it a small API of its own
(`sk_opl3.h`). The chip is run in its OPL2-compatible mode, like the upstream copy.
