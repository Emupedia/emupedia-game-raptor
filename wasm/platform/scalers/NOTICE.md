# Pixel-art scalers

`scalers.c` holds C ports of the pixel-art scaling algorithms of quadplay's `tools/scalepix.html`
(the checkout at `quadplay.git/tools/scalepix.html`, <https://github.com/factory797/quadplay>), of Eagle and
the 2xSaI family (from DOSBox's source), and `depixel.c` a port of Depixelizing Pixel Art, so that
the page can enlarge the 320x200 picture 2x (3x for hq3x, 4x for hq4x and one of the depixelizer's choices) every frame. The page then draws the result with its "Sharp
scaling" step (nearest pixels up to a whole multiple, then smoothed down by the browser).

`wasm/tools/scaler-test.mjs` runs the original of each algorithm (the JavaScript of `scalepix.html`, DOSBox's
`render_templates_sai.h` through `wasm/tools/sai-ref.c`, a definition of Eagle, depixel-js, and js-hqx for hq3x and hq4x) and these ports on the
same pictures and compares every output pixel.

| Algorithm | Design | Implementation ported | License |
|---|---|---|---|
| EPX / Scale2x | Eric Johnston, Andrea Mazzoleni | scalepix `runEPX`, Copyright 2020 Morgan McGuire | MIT |
| MMPX | Morgan McGuire, Mara Gagiu, "Pixel Art Scaling: MMPX", JCGT 2021 (<https://casual-effects.com/research/McGuire2021PixelArt/>) | scalepix `runMMPX2X`, Copyright 2020 Morgan McGuire | MIT |
| Bilinear, unbiased bilinear | well known | scalepix `runBilinear2X`, `runUnbiasedBilinear2X`, Copyright 2020 Morgan McGuire | MIT |
| xBR 2x | Hyllian | xBRjs <https://github.com/joseprio/xBRjs>, Copyright 2020 Josep del Rio (the copy in scalepix) | MIT |
| hq2x | Maxim Stepin | javascript-hqx <https://github.com/Eliastik/javascript-hqx> (the minified copy in scalepix), Copyright 2003 Maxim Stepin, 2010 Cameron Zemek, 2011 Tamme Schichler, 2012 A. Eduardo Garcia, 2013 Kevin Kwok | LGPL 3 or later |
| hq3x, hq4x | Maxim Stepin | js-hqx <https://github.com/phoboslab/js-hqx> (`hqx.js`, a direct JavaScript port of the C code of hqx), Copyright (C) 2003 Maxim Stepin, 2010 Cameron Zemek, 2010 Dominic Szablewski; the 256 cases of each (`hq3x_cases.inc`, `hq4x_cases.inc`) are written from it by `wasm/tools/gen-hqx.mjs`, and `run_hq3x`, `run_hq4x` and the four mixes only they use are in `scalers.c` | LGPL 2.1 or later |
| Scale3x (AdvMAME3x) | Andrea Mazzoleni, the Scale2x project (<http://scale2x.sourceforge.net/>), 2001 to 2004 | written from its rules in the form of the shader `scalenx/shaders/scale3x.cg` of libretro's common-shaders (<https://github.com/libretro/common-shaders>: "Copyright (C) 2001, 2002, 2003, 2004 Andrea Mazzoleni, License: GNU-GPL"), in `scalers.c` and `scaler-shaders.js`; `scaler-test.mjs` compares it with the rules as the Scale2x project publishes them | GPL 2 or later (like the rest of this port) |
| Eagle | Dirk Stevens (the Eagle engine, 1990s; the rule is a published, simple one: a corner takes the colour of the three pixels around it when they agree) | written from that definition in `scalers.c` (`run_eagle`) | the repository's |
| 2xSaI, Super 2xSaI, Super Eagle | Derek Liauw Kie Fa ("Kreed"), 1999 to 2001 | `src/gui/render_templates_sai.h` of DOSBox (the checkout at `dosbox-wasm.git/vendor/dosbox`), Copyright 2002-2010 The DOSBox Team; `run_sai` in `scalers.c` is a translation of it | GPL 2 or later (the DOSBox header says so) |
| cleanEdge | torcado, "cleanEdge, a pixel art upscaling algorithm for clean rotations" (<https://torcado.com/cleanEdge/>) | the shader of the gist <https://gist.github.com/torcado194/e2794f5a4b22049ac0a41f972d14c329> (`cleanEdge.gdshader` / `cleanEdge-shadertoy.glsl`), Copyright (c) 2022 torcado; `run_cleanedge` in `scalers.c` and the cleanEdge shader of `wasm/web/scaler-shaders.js` are translations of it; `wasm/tools/cleanedge-original.glsl` is the unchanged Shadertoy version, kept for the check of the ports | MIT |
| xBRZ | Zenju (xBRZ) | the "xbrz-freescale" shader of libretro's common-shaders (<https://github.com/libretro/common-shaders>, `xbrz/shaders/xbrz-freescale.cg`: "4xBRZ shader - Copyright (C) 2014-2016 DeSmuME team", with Hyllian's xBR vertex code and texel mapping, Copyright (C) 2011/2016 Hyllian); the shader in `wasm/web/scaler-shaders.js` is a translation of it for a result of any whole number of times the picture (the positions of the result pixels and the scale of the blend come from the factor; 2x is the original's 4xBRZ shader's rules at the scale 2; the alpha channel goes into its distances and tests, which makes no difference for an opaque picture); it exists only as a shader (WebGL, WebGL 2, WebGPU) | GPL 2 or later (the DeSmuME header), MIT for Hyllian's part |
| Super-xBR | Hyllian (sergiogdb@gmail.com), "Super-xBR", 2015 | the passes `super-xbr-pass0.cg`, `-pass1.cg` and `-pass2.cg` of libretro's common-shaders (<https://github.com/libretro/common-shaders>, `xbr/shaders/super-xbr`), "Copyright (c) 2015 Hyllian", with the default parameters of the presets `super-xbr-2p` and `super-xbr-3p-smoother` (their last pass, `custom-jinc2-sharper`, is not used: the sharp step of the page resamples); `wasm/web/scaler-passes.js` is a line by line translation of them into the dialect of the shaders (premultiplied alpha added); it exists only as a shader (WebGL, WebGL 2, WebGPU) | MIT |
| ScaleFX | Sp00kyFox (ScaleFX@web.de), "ScaleFX", 2016 | the passes `scalefx-pass0.cg` to `scalefx-pass4.cg` and the preset `scalefx.cgp` of libretro's common-shaders (<https://github.com/libretro/common-shaders>, `scalefx/shaders`), "Copyright (c) 2016 Sp00kyFox - ScaleFX@web.de" (MIT), with the default parameters of their `#pragma parameter` lines; `wasm/web/scaler-passes.js` is a line by line translation of them into the dialect of the shaders (boolean vectors as floats of 0 or 1; the metric of the first pass looks at alpha too, which changes nothing for an opaque picture); it exists only as a shader (WebGL, WebGL 2, WebGPU; it needs float render targets) | MIT |
| ScaleFX-Hybrid | Sp00kyFox (ScaleFX@web.de), "ScaleFX", 2016, with the reverse antialiasing of the `scalefx+rAA` family | the pass `scalefx-pass4-hybrid.cg` and the preset `scalefx-hybrid.cgp` of libretro's common-shaders (<https://github.com/libretro/common-shaders>, `scalefx/`), with passes 0 to 3 of ScaleFX; in `wasm/web/scaler-passes.js`, checked against the original pass by `wasm/tools/scalefx-hybrid-check.js` | MIT |
| Depixelizing Pixel Art | Johannes Kopf and Dani Lischinski, "Depixelizing Pixel Art", SIGGRAPH 2011 (<https://johanneskopf.de/publications/pixelart/>) | `depixel.c` follows function by function Jimb Esser's JavaScript port depixel-js (<https://github.com/Jimbly/depixel-js>, MIT per its README and `package.json`), which is in turn a port of Felix Kreuzer's GPU version "Depixelizing Pixel Art on GPUs", 2014 (<https://github.com/falichs/Depixelizing-Pixel-Art-on-GPUs>, MIT per depixel-js's README) | MIT |

The pieces under the MIT license (the scalepix ones, xBR, Super-xBR, ScaleFX and ScaleFX-Hybrid, cleanEdge and the depixelizer; the depixelizer is a port of code that carries the line
"Copyright (c) 2015 Felix Kreuzer ... This source is subject to the MIT License" in its source headers, and depixel-js, which
Jimb Esser says in its README and `package.json` is MIT as well, has no copyright line of its own):

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
> associated documentation files (the "Software"), to deal in the Software without restriction, including
> without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the
> following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial
> portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
> LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO
> EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
> IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
> USE OR OTHER DEALINGS IN THE SOFTWARE.

The hq2x part (`hq2x_cases.inc`, which `wasm/tools/gen-hq2x.mjs` writes from the JavaScript, and the
`Mix*`, `get_yuv` and `diff` helpers and `run_hq2x` in `scalers.c`) is a translation of LGPL code
and stays under the GNU Lesser General Public License, version 3 or (at your option) any later version.
The hq3x and hq4x part (`hq3x_cases.inc` and `hq4x_cases.inc`, which `wasm/tools/gen-hqx.mjs` writes from js-hqx, `run_hq3x` and `run_hq4x`,
and the mixes `Mix7To1`, `Mix2To7To7`, `Mix1To1` and `Mix5To3`) is a translation of LGPL code too, js-hqx, which says "either version 2.1 of the
License, or (at your option) any later version", and is conveyed with the rest of the hqx code under version 3 or later of the LGPL
(`COPYING.LGPLv3`, which says it adds permissions to the GNU General Public License version 3,
<https://www.gnu.org/licenses/gpl-3.0.html>). The hqx sources say:

> hqx-java is free software: you can redistribute it and/or modify it under the terms of the GNU Lesser General
> Public License as published by the Free Software Foundation, either version 3 of the License, or (at your
> option) any later version. hqx-java is distributed in the hope that it will be useful, but WITHOUT ANY
> WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.

The 2xSaI, Super 2xSaI and Super Eagle part (`run_sai` and its helpers in `scalers.c`) is a translation of GPL code
(the DOSBox Team's, "either version 2 of the License, or (at your option) any later version") and stays under the GNU General
Public License, version 2 or (at your option) any later version, which is what the repository is under.  `wasm/tools/sai-ref.c`,
which only the test builds, includes DOSBox's header at test time and does not copy it.

The repository is "GPL version 2 or newer" (`orig-doc/README.md`), so the combination can be conveyed
under version 3 of the GPL; a build for a place that needs GPL 2 only has to leave `hq2x`, `hq3x` and `hq4x` out.

The shader versions of the scalers (`wasm/web/scaler-shaders.js`, run by the WebGL, WebGL 2 and WebGPU renderers) are translations of the C
versions in this folder and have the licences of the C versions they come from (xBRZ, Super-xBR and ScaleFX have no C version: their rows above are their licences): EPX, MMPX, bilinear, xBR and cleanEdge MIT (the same notices apply),
HQ2x LGPL 3 or later (`wasm/web/hq2x-table.js` is generated from `hq2x_cases.inc` by `wasm/tools/gen-hq2x-table.mjs`; the mixing and the
colour test in the shader follow the JavaScript port of hqx), HQ3x and HQ4x LGPL 2.1 or later (`wasm/web/hqx-table.js` is generated from js-hqx by
`wasm/tools/gen-hqx.mjs`, with the same mixing and colour test), the 2xSaI family GPL 2 or later, Eagle as above.

The rendering stage of the GPU renderers (`wasm/web/depixel-shaders.js`) is a translation of `gauss_rasterize` and `build_cell_segments` of
`depixel.c` into GLSL and WGSL and has its licence (MIT; depixel-js by Jimb Esser after Felix Kreuzer's GPU version).  Kreuzer's checkout
(<https://github.com/falichs/Depixelizing-Pixel-Art-on-GPUs>, `shaders/GaussRasterizer/GaussRasterizer.frag`, `src/CellGraphBuilder.cpp`: "Copyright (c) 2015
Felix Kreuzer ... subject to the MIT License") was the reference for how the stages and the data between them are laid out; no code is copied from it.

What differs from depixel-js, on purpose: nothing in the output (46 pictures at 2x, and 9 each at 1x, 3x and 4x, are identical pixel for pixel).
The code is C, with static arrays instead of
allocated ones, the splines of a block of cells are collected once per block instead of once per pixel, and the pixels
that a window position reaches are listed once per row of cells; the JavaScript's border padding, similarity mask and debug output are left out.

The text `COPYING.LGPLv3` is the copy that `SurrealEngine.git/SurrealVideo/COPYING.LGPLv3` carries (7651 bytes,
"Version 3, 29 June 2007").

What differs from the JavaScript, on purpose: reads outside the picture come from a padded copy (clamping to
the edge, which is what the JavaScript does), and the code is C with 32-bit unsigned pixels. Where the JavaScript
leans on its number types (the signed shifts of the alpha byte in the hq2x mixers, `Math.round`, truncating
doubles with `<<`), the ports do the same, so that the output is identical.
