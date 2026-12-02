# Pixel-art scalers

`scalers.c` holds C ports of the pixel-art scaling algorithms of quadplay's `tools/scalepix.html`
(the checkout at `quadplay.git/tools/scalepix.html`, <https://github.com/factory797/quadplay>), so that
the page can enlarge the 320x200 picture 2x every frame. The page then draws the result with its "Sharp
scaling" step (nearest pixels up to a whole multiple, then smoothed down by the browser).

`wasm/tools/scaler-test.mjs` runs the JavaScript of `scalepix.html` and these ports on the same pictures
and compares every output pixel.

| Algorithm | Design | Implementation ported | License |
|---|---|---|---|
| EPX / Scale2x | Eric Johnston, Andrea Mazzoleni | scalepix `runEPX`, Copyright 2020 Morgan McGuire | MIT |
| MMPX | Morgan McGuire, Mara Gagiu, "Pixel Art Scaling: MMPX", JCGT 2021 (<https://casual-effects.com/research/McGuire2021PixelArt/>) | scalepix `runMMPX2X`, Copyright 2020 Morgan McGuire | MIT |
| Bilinear, unbiased bilinear | well known | scalepix `runBilinear2X`, `runUnbiasedBilinear2X`, Copyright 2020 Morgan McGuire | MIT |
| xBR 2x | Hyllian | xBRjs <https://github.com/joseprio/xBRjs>, Copyright 2020 Josep del Rio (the copy in scalepix) | MIT |
| hq2x | Maxim Stepin | javascript-hqx <https://github.com/Eliastik/javascript-hqx> (the minified copy in scalepix), Copyright 2003 Maxim Stepin, 2010 Cameron Zemek, 2011 Tamme Schichler, 2012 A. Eduardo Garcia, 2013 Kevin Kwok | LGPL 3 or later |

The pieces under the MIT license:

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
and stays under the GNU Lesser General Public License, version 3 or (at your option) any later version
(`COPYING.LGPLv3`, which says it adds permissions to the GNU General Public License version 3,
<https://www.gnu.org/licenses/gpl-3.0.html>). The hqx sources say:

> hqx-java is free software: you can redistribute it and/or modify it under the terms of the GNU Lesser General
> Public License as published by the Free Software Foundation, either version 3 of the License, or (at your
> option) any later version. hqx-java is distributed in the hope that it will be useful, but WITHOUT ANY
> WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.

The repository is "GPL version 2 or newer" (`orig-doc/README.md`), so the combination can be conveyed
under version 3 of the GPL; a build for a place that needs GPL 2 only has to leave `hq2x` out.

The text `COPYING.LGPLv3` is the copy that `SurrealEngine.git/SurrealVideo/COPYING.LGPLv3` carries (7651 bytes,
"Version 3, 29 June 2007").

What differs from the JavaScript, on purpose: reads outside the picture come from a padded copy (clamping to
the edge, which is what the JavaScript does), and the code is C with 32-bit unsigned pixels. Where the JavaScript
leans on its number types (the signed shifts of the alpha byte in the hq2x mixers, `Math.round`, truncating
doubles with `<<`), the ports do the same, so that the output is identical.
