Modified "Raptor: Call of the Shadows" sources with reconstructed DOS versions
==============================================================================

> [!IMPORTANT]
> ## 🤖 Slopcoded with AI, from start to finish
>
> **The browser port in [`wasm/`](wasm/) (Raptor compiled to WebAssembly, with its web page, renderers, pixel-art scalers, audio, tools, tests and documentation) was made with AI
> from the first line to the last.** It was written by an AI (Claude, through Claude Code), with a human giving the directions and trying out the results: it is *slopcoded*, not
> written by hand, and has not had a human code review. See [`wasm/README.md`](wasm/README.md). The game's own sources (`SOURCE/`, `GFX/`) described below are the
> reconstructed Raptor sources and are **not** AI work.

This source tree covers a modification of the open-source release
of Raptor: Call of the Shadows for DOS, with the main goal being
a reconstruction of sources matching multiple released binaries.

The original open-source release was made possible thanks to Scott Host of
Mountain King Studios. As a part of it, Nuke.YKT was reconstructing sources so
they'd match v1.2 as close as possible, while NY00123 was assisting with these
efforts. The modified source tree found here additionally covers reconstructed
sources for versions 1.0-1.1, mostly being worked on by Nuke.YKT again.

Technically speaking, there's the Raptor code under the SOURCE directory
and a support library found under the GFX directory. Another library
is required for sound output and other purposes.

In case you try making binaries from this codebase, the usual caveat is
that even with what appear to be the right tools, you might not get an exact
binary as it was released back in the days, for multiple technical reasons.

See orig-doc/README.md for the original open source release's notes as
written by skynettx, including description of license.

What is *not* included
----------------------

As in the case of the original open-source release, you won't find files from
the DMX library. They're still required for making the EXEs in such a way
that their layouts will be as close to the originals' as possible.

Alternatively, to make a functioning EXE consisting of GPL-compatible code
for the purpose of having a test playthrough, you can use a replacement.
One which may currently be used is the Apogee Sound System backed DMX wrapper,
i.e., APODMX. As expected, it'll sound different, especially the music.

List of covered versions
------------------------

With a few exceptions, using the right tools, this codebase can be used
for accurately recreating executables from shareware and registered
DOS versions 1.0, 1.1 and 1.2 of Raptor: Call of the Shadows.

List of releases by output directory names
------------------------------------------

These are the names used from the covered Raptor SOURCE tree:

- RAP10S: "Raptor: Call of the Shadows" Shareware v1.0.
- RAP10R: "Raptor: Call of the Shadows" Registered v1.0.
- RAP11S: "Raptor: Call of the Shadows" Shareware v1.1.
- RAP11R: "Raptor: Call of the Shadows" Registered v1.1.
- RAP12S: "Raptor: Call of the Shadows" Shareware v1.2.
- RAP12R: "Raptor: Call of the Shadows" Registered v1.2.

The included GFX tree uses these names: GFXRAP10, GFXRAP11 and GFXRAP12.

Technical details of the original EXEs (rather than any recreated one)
----------------------------------------------------------------------

|        Version        |  Bytes |               MD5                |  CRC-32  |
|-----------------------|--------|----------------------------------|----------|
|     Shareware 1.0     | 411441 | ee27ae538d34d5e68d76bc746aa2ea1e | b39d6e28 |
|    Registered 1.0     | 411445 | 8de63a2c2f396eaf53e9328488ec7f7d | 57c984a2 |
|     Shareware 1.1     | 437053 | 69a84ad0dbbae0683499dfb4a2f95996 | 0c212e59 |
|    Registered 1.1     | 437057 | e76369cbdd4eb2ad4284c80c2a38c356 | 8f4b620f |
|     Shareware 1.2     | 474343 | 3167a6c4b0f32d779319dd1639bb8702 | bad4de17 |
|    Registered 1.2     | 474359 | 0ade982eacb28ea4ea80c355b95dbbc5 | 7686d1c0 |

Prerequisites for building each EXE
-----------------------------------

Required tools:

- For versions of Raptor preceding 1.2 and the GFX library:
Watcom C 9.5b and no other version in the 9.5 series.
- For Raptor v1.2 (excluding GFX): Watcom C 10.0 and no other version.
- For all versions of Raptor and the GFX library: Turbo Assembler 3.1.

Additionally:

- As hinted earlier, GFX and Raptor originally made use of variations of DMX;
GFX itself (originally) bundled its own revision of a few DMX sources.
- Alternatively, if you want to get an EXE with entirely GPL-compatible
code, you can use the APODMX wrapper. In such a case,
the Apogee Sound System v1.09 will also be used.

Notes before trying to build anything:

- The EXEs will surely have great differences in layouts
without access to matching DMX files.
- Even with access to the correct versions of DMX, Watcom C and
Turbo Assembler, this may depend on luck. In fact, the compiler
may generate the contents of a function body a bit differently
if an additional environment variable is defined, or alternatively,
if a macro definition is added.
- Even if there are no such issues, certain versions of Watcom C
are known to insert data between C string literals, which appears to depend
on the environment, and/or the contents of the processed source codes.
This seems to be related to Watcom C 10.0b and earlier versions,
and less to 10.5, 10.6 or 11.0.
- The created RAP.EXE file will require an external DOS4GW.EXE file
or compatible. You may optionally use DOS/4GW Professional to bind
its loader to the EXE, but inspection of the EXE layout wasn't done.

Building any of the Raptor EXEs
-------------------------------

1. Make sure Watcom C 9.5b is appropriately set up,
and change to the GFX directory.
2. Use DOBUILD.BAT, selecting the GFX version matching the version of Raptor
that you're interested in building. In case you want to use the DMX wrapper,
enter "DOBUILD.BAT USE_APODMX".
3. If you want to build a Raptor v1.2 executable, start a new session
of DOS (or compatible), with Watcom C 10.0 being set up instead of 9.5b.
For earlier versions of Raptor, you may continue using the existing session.
4. Change to the SOURCE directory and use its own DOBUILD.BAT file to select
a version of Raptor to build. Enter "DOBUILD.BAT USE_APODMX" if you want
to use the DMX wrapper.
5. Hopefully you should get an EXE essentially behaving like the original,
with the possible exception of the DMX code.
