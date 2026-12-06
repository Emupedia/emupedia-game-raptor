// The stage of the page: the picture with everything over it (toast, frame rate counter, end-of-game message, the game bar) and the settings model, the
// hidden real controls that the bar's settings panel is made from.  buildStage() appends it to the page; a game adds its own controls to the model and
// changes the texts that should speak of the game (see applyTexts).

const asset = (name) => new URL(name, import.meta.url).href;

const STAGE = `<div id="frame" class="frame">
  <canvas id="backdrop" width="64" height="40" aria-hidden="true"></canvas>
  <canvas id="screen" width="320" height="200" tabindex="0" aria-label="Game screen"></canvas>
  <canvas id="scanmask" aria-hidden="true"></canvas>
  <div id="toast" class="toast" role="status" aria-live="polite"></div>
  <div id="fps" class="fps" aria-hidden="true"></div>
  <div id="overlay" class="overlay" hidden>
    <h2 id="overlay-title">Game ended</h2>
    <pre id="overlay-text"></pre>
    <button id="restart" class="btn primary">Restart</button>
  </div>
  <!-- The minimal game bar (web/bar.js): this icon instead of the bar, in the corner chosen; a click opens the bar. -->
  <button id="b-mini" type="button" class="bb mini mini-hidden" data-corner="bl" aria-label="Open the Emupedia Game Bar" hidden><img class="bar-logo" src="${asset('emupedia-logo.png')}" width="22" height="22" alt="" draggable="false"><span class="tip"><b class="tip-label">Emupedia Game Bar</b><span class="tip-help">Opens the whole bar; it hides again when you leave it.</span></span></button>
  <!-- The bar over the picture (web/bar.js shows it when the pointer is near its edge and hides it a few seconds later; Bar position chooses the edge). -->
  <div id="bar" class="bar bar-hidden" role="toolbar" aria-label="Game controls">
    <a id="b-logo" class="bb logo" href="https://emupedia.net/beta/emuos/" target="_blank" rel="noopener" aria-label="Emupedia Shell (EmuShell) 1.0"><img class="bar-logo" src="${asset('emupedia-logo.png')}" width="22" height="22" alt="" draggable="false"><span class="tip"><b class="tip-label">Emupedia Shell (EmuShell) 1.0</b><span class="tip-help">Opens emupedia.net</span></span></a>
    <button id="b-capture" type="button" class="bb" aria-pressed="false" aria-label="Capture mouse"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="6" y="2.5" width="12" height="19" rx="6"/><path d="M12 2.5v7.5M6 10h12"/></svg><span class="tip"><b class="tip-label">Capture mouse</b><span class="tip-help">Lock the pointer to the game; Esc releases it</span></span></button>
    <button id="b-wide" type="button" class="bb" aria-pressed="false" aria-label="Widescreen filler"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="2" y="5.5" width="20" height="13" rx="2"/><path d="M6.5 12h11M9 9.5L6.5 12 9 14.5M15 9.5l2.5 2.5-2.5 2.5"/></svg><span class="tip"><b class="tip-label">Widescreen filler</b><span class="tip-help">A 16:9 stage. The picture keeps its own shape in the middle and a blurred copy of it fills the sides.</span></span></button>
    <button id="b-aspect" type="button" class="bb" aria-label="Shape"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3.5" y="5" width="17" height="14" rx="1.5"/><path d="M7.5 9H11M7.5 9v3.5M16.5 15H13M16.5 15v-3.5"/></svg><span class="tip"><b class="tip-label"><span class="tip-dyn">Shape: 16:10 (square pixels)</span></b><span class="tip-help">Original monitors showed 320x200 at 4:3 (tall pixels). Click to cycle: 4:3, 16:10 square pixels, stretch to fill the window.</span></span></button>
    <span class="bar-spacer"></span>
    <span id="stats" class="stats" title="The true frame rate of this page: the frames it produces each second, up to your screen's refresh rate, fewer when the Frame rate setting limits it or the scaler or renderer is too slow for it.">&nbsp;</span>
    <div class="vol-group">
      <button id="b-sound" type="button" class="bb plain" aria-pressed="true" aria-label="Sound: on"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 9.5v5h4l5 4v-13l-5 4H4z"/><g class="ic-on"><path d="M16.5 9a4.2 4.2 0 0 1 0 6M19 6.2a8 8 0 0 1 0 11.6"/></g><g class="ic-off"><path d="M16.5 9.5l5 5M21.5 9.5l-5 5"/></g></svg><span class="tip"><b class="tip-label"><span class="tip-dyn">Sound: on</span></b><span class="tip-help">Mute or unmute the game's music and effects</span></span></button>
      <input id="volume" class="vol" type="range" min="0" max="100" value="80" aria-label="Volume" title="Volume">
    </div>
    <button id="b-settings" type="button" class="bb" aria-haspopup="menu" aria-expanded="false" aria-controls="bar-panel" aria-label="Settings"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M10.27 4.50 L10.61 2.10 L13.39 2.10 L13.73 4.50 L16.08 5.47 L18.02 4.01 L19.99 5.98 L18.53 7.92 L19.50 10.27 L21.90 10.61 L21.90 13.39 L19.50 13.73 L18.53 16.08 L19.99 18.02 L18.02 19.99 L16.08 18.53 L13.73 19.50 L13.39 21.90 L10.61 21.90 L10.27 19.50 L7.92 18.53 L5.98 19.99 L4.01 18.02 L5.47 16.08 L4.50 13.73 L2.10 13.39 L2.10 10.61 L4.50 10.27 L5.47 7.92 L4.01 5.98 L5.98 4.01 L7.92 5.47 Z" stroke-linejoin="round"/><circle cx="12" cy="12" r="3.1"/></svg><span class="tip"><b class="tip-label">Settings</b><span class="tip-help">Game, video, sound, controls and interface options, How to play and About.</span></span></button>
    <button id="b-full" type="button" class="bb" aria-label="Fullscreen"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><g class="ic-enter"><path d="M4 9.5V4h5.5M20 9.5V4h-5.5M4 14.5V20h5.5M20 14.5V20h-5.5"/></g><g class="ic-exit"><path d="M9.5 4v5.5H4M14.5 4v5.5H20M9.5 20v-5.5H4M14.5 20v-5.5H20"/></g></svg><span class="tip"><b class="tip-label">Fullscreen</b><span class="tip-help">Shows the game over the whole screen, with this bar. In Chromium Esc then goes to the game: hold it to leave fullscreen.</span></span></button>
    <div id="bar-panel" class="pop" role="menu" aria-label="Settings" hidden></div>
  </div>
</div>
`;

// The shell's own settings (index of the choices the bar lists).  bar.js reads the labels, titles and data-help from here.
const MODEL = `<label class="pick" title="How the 320x200 picture is enlarged (numpad + and - go to the next and the previous choice). Pixelated: nearest pixels, hard edges. Smooth scaling: the browser enlarges it bilinearly, soft. Sharp scaling: drawn first with nearest pixels at a whole multiple of 320x200, then smoothed down to the window, so pixels stay crisp without shimmering. The pixel-art scalers (Scale2x, MMPX, xBR, HQ2x, bilinear; Eagle, 2xSaI, Super 2xSaI and Super Eagle from the 1990s emulators; cleanEdge, made for rotating sprites; xBRZ, OmniScale, Super-xBR, ScaleFX and ScaleFX-Hybrid, and the group of SameBoy's other scalers, which need the WebGL, WebGL 2 or WebGPU renderer; ScaleFX, edge interpolation for pixel art, fills 3x3 pixels for each pixel with copies of the pixel itself or of a neighbour, so it only uses colours of the picture and needs float textures) first enlarge the picture by their own rules (as many times as the Scale choice says), rounding corners and diagonals instead of copying pixels, and then go through the same sharp step. Scale2x, MMPX, Eagle and cleanEdge only use colours of the picture; xBR can blend edges; HQ2x, the SaI scalers and the bilinear ones make new colours. Depixelizing Pixel Art turns the pixels into smooth vector regions and draws those at the Scale you choose: the most faithful of all to the shapes in the sprites, but it takes 100 to 300 ms a picture, so the (worker) choice makes it in a background worker: the game keeps its speed and the picture is updated a few times a second (8 to 9 at 2x, 3 to 4 at 4x on the CPU), a little behind the game. The frame rate and sub-pixel scroll settings do not apply to it. Good for the menus and a look at the art, not for fast play. With the WebGL, WebGL 2 or WebGPU renderer the last stage (85% of the work) is done by the graphics card and it is several times faster (about 23 pictures a second at 2x, 16 at 4x, on a 2013 laptop card). The (page thread) choice makes the same pictures on the page's own thread instead, which holds the game up for every picture (they are there to compare).">
  <span>Scaler</span>
  <select id="scaling" aria-label="Scaler">
    <optgroup label="Native" data-family data-help="The browser's own ways of enlarging the 320x200 picture, with no pixel-art scaler: Pixelated (nearest pixels, hard edges), Smooth scaling (the browser's bilinear filter) and Sharp scaling (nearest pixels onto a canvas that is a whole multiple of 320x200, which the browser smooths down to the window).">
      <option value="pixel" data-help="Nearest pixels: every game pixel becomes a hard-edged block. At window sizes that are not a whole multiple of the picture the blocks come out in uneven sizes.">Pixelated (nearest)</option>
      <option value="smooth" data-help="The browser enlarges the 320x200 picture bilinearly, straight from its own size: soft, blurry edges.">Smooth scaling</option>
      <option value="sharp" data-help="The picture is drawn with nearest pixels onto a canvas that is a whole multiple of 320x200, and the browser smooths that down to the window: crisp pixels without the shimmer of Pixelated.">Sharp scaling</option>
    </optgroup>
    <optgroup label="ScaleFX" data-family data-heading="Pixel-art scalers, by family (then sharp)" data-help="The Scale family and ScaleFX: a corner of a pixel takes the colour of a neighbour when two neighbours agree (Scale2x, also called EPX, and its 3x version, and SameBoy's anti-aliased Scale2x and Scale4x: fast, sharp, mostly only the colours of the picture), then ScaleFX of Sp00kyFox, an improvement on Scale3x, which finds corners and edges, slopes of up to six pixels included, over several passes and fills 3x3 sub-pixels for each pixel, with or without reverse anti-aliasing; and last MMPX, which rounds corners and diagonals with a few simple rules of its own.">
      <option value="epx" data-help="Scale2x, also called EPX: a corner of a pixel takes the colour of the two neighbours beside it when they agree. Fast, sharp, only the picture's own colours. The two names are one algorithm: Eric Johnston's EPX (1992) and Andrea Mazzoleni's Scale2x (2001) give the same pixels.">Scale2x (EPX)</option>
      <option value="scale3x" data-help="Scale3x, also called AdvMAME3x: the 3x version of Scale2x. Each pixel becomes 3x3: its corners and the middles of its sides take the colour of a neighbour where two neighbours make an edge and the pixel does not continue it. Fast, sharp, only the picture's own colours. It makes 3x, and 6x by doubling every pixel of that.">Scale3x (AdvMAME3x)</option>
      <option value="sbaa2x" data-gpu data-help="AAScale2x from SameBoy: the result of Scale2x (EPX) mixed half and half with the plain pixel, which softens its steps. Any Scale. Needs a GPU renderer.">Anti-aliased Scale2x (GPU renderers)</option>
      <option value="sbaa4x" data-gpu data-help="AAScale4x from SameBoy: Scale2x run twice (Scale4x), mixed half and half with the result of the first run. Any Scale. Needs a GPU renderer.">Anti-aliased Scale4x (GPU renderers)</option>
      <option value="scalefx" data-gpu data-help="ScaleFX: finds corners and edges, slopes of up to six pixels included, and fills 3x3 sub-pixels with colours of the picture, so long slopes come out clean. 3x or 6x. Needs a GPU renderer with float textures. The default.">ScaleFX (GPU renderers)</option>
      <option value="scalefxhybrid" data-gpu data-help="ScaleFX-Hybrid: ScaleFX where it finds an edge, and reverse antialiasing everywhere else: a sub-pixel that ScaleFX leaves alone is interpolated from the neighbouring pixels instead of repeating the pixel, so gradients and curves stay smooth while slopes keep the clean steps of ScaleFX. 3x or 6x. Needs a GPU renderer with float textures.">ScaleFX-Hybrid (GPU renderers)</option>
      <option value="mmpx" data-help="MMPX: rounds the corners and diagonals of pixel art with a few simple rules. Only the colours of the picture, nothing blended.">MMPX</option>
    </optgroup>
    <optgroup label="Eagle and 2xSaI" data-family data-help="The scalers of the emulators of the 1990s: Eagle, and the 2xSaI family of Kreed (2xSaI, Super 2xSaI, Super Eagle), which mix colours along the diagonals.">
      <option value="eagle" data-help="Eagle: a corner takes the colour of the three pixels around it when they agree. One of the oldest 2x scalers.">Eagle</option>
      <option value="sai2x" data-help="2xSaI: looks at the diagonals of a 4x4 neighbourhood and interpolates along them. Smooth, with a hand-painted look.">2xSaI</option>
      <option value="supersai" data-help="Super 2xSaI: the idea of 2xSaI with more care at the edges. Smoother.">Super 2xSaI</option>
      <option value="supereagle" data-help="Super Eagle: the idea of Eagle with the interpolation of 2xSaI. Soft and rounded.">Super Eagle</option>
    </optgroup>
    <optgroup label="hqx and OmniScale" data-family data-help="Compare each pixel with its eight neighbours and take, for the pattern they make, how to mix the pixels it becomes: HQ2x, HQ3x and HQ4x of Maxim Stepin (2003), and OmniScale, which draws such patterns as smooth lines at any size, with SameBoy's earlier OmniScale Legacy.">
      <option value="hq2x" data-help="HQ2x: compares each pixel with its 8 neighbours (in YUV) and takes one of 256 patterns of mixed colours for the 2x2 pixels it makes. Soft, anti-aliased edges. It makes 2x only: HQ3x and HQ4x make the larger scales.">HQ2x</option>
      <option value="hq3x" data-help="HQ3x: the method of HQ2x for 3x3 pixels per pixel: smoother curves and diagonals. It makes 3x, and 6x by doubling every pixel of that.">HQ3x</option>
      <option value="hq4x" data-help="HQ4x: the method of HQ2x for 4x4 pixels per pixel, the finest of the HQ family. It makes 4x, and 8x by doubling every pixel of that.">HQ4x</option>
      <option value="omniscale" data-gpu data-help="OmniScale: made for SameBoy. Like HQ it recognises the pattern of the neighbours of a pixel, but it knows more of them, and it draws the edges as smooth, anti-aliased lines at any size. Colours are mixed in linear light. Any Scale. Needs a GPU renderer.">OmniScale (GPU renderers)</option>
      <option value="sblegacy" data-gpu data-help="OmniScale Legacy from SameBoy, the first OmniScale (2016): every pixel of the result takes the colour of the nearest of the four pixels around it, and diagonals are cut straight. Only the colours of the picture. Any Scale. Needs a GPU renderer.">OmniScale Legacy (GPU renderers)</option>
      <option value="sbaalegacy" data-gpu data-help="AAOmniScaleLegacy from SameBoy: OmniScale Legacy with four samples in every pixel of the result, which smooths its edges. Any Scale. Needs a GPU renderer.">Anti-aliased OmniScale Legacy (GPU renderers)</option>
    </optgroup>
    <optgroup label="xBR" data-family data-help="Hyllian's scale-by-rules family: it looks for edges and diagonals in a 5x5 neighbourhood. xBR, xBR with blended edges, Zenju's xBRZ and Super-xBR.">
      <option value="xbr" data-help="xBR: looks at a 5x5 neighbourhood for edges and diagonals and redraws them as clean lines, using only the colours of the picture.">xBR</option>
      <option value="xbra" data-help="xBR with blended edges: the same edge finding, but the pixels along an edge are mixed from both sides, which smooths the stairs.">xBR, blended edges</option>
      <option value="xbrz" data-gpu data-help="xBRZ: xBR with antialiased weighting of the neighbours: smooth diagonals and slopes of other angles. Any Scale. Needs a GPU renderer.">xBRZ (GPU renderers)</option>
      <option value="superxbr" data-gpu data-help="Super-xBR: two passes that find the colour between pixels along the direction of the edges; sharp and smooth together. Needs a GPU renderer.">Super-xBR (GPU renderers)</option>
      <option value="superxbr3" data-gpu data-help="Super-xBR with a third pass that filters its result again: smoother. Needs a GPU renderer.">Super-xBR, smoother (GPU renderers)</option>
    </optgroup>
    <optgroup label="Bilinear" data-family data-help="Averages of the nearest pixels, with no edge finding: the two bilinear 2x scalers, and SameBoy's three (in linear light, eased, and sharp).">
      <option value="bilinear" data-help="Bilinear 2x: every pixel of the result is blended from the four nearest pixels of the picture, shifted half a pixel down and right. Soft.">Bilinear 2x</option>
      <option value="ubilinear" data-help="Unbiased bilinear 2x: bilinear without the half-pixel shift, averaged with the picture. Soft, but not shifted.">Unbiased bilinear 2x</option>
      <option value="sbbilinear" data-gpu data-help="Bilinear from SameBoy: every pixel of the result is mixed from the four nearest pixels of the picture, with the colours mixed in linear light. Soft. Any Scale. Needs a GPU renderer.">Bilinear, linear light (GPU renderers)</option>
      <option value="sbsmooth" data-gpu data-help="Smooth bilinear from SameBoy: bilinear with the mix eased at both ends, so each pixel stays flat a little longer in its middle and the edges are soft. Any Scale. Needs a GPU renderer.">Smooth bilinear (GPU renderers)</option>
      <option value="sbsharp" data-gpu data-help="Pixelated from SameBoy: nearest pixels with a blend one result pixel wide between them, so the picture is sharp and the edges between pixels are not jagged at sizes that are not a whole multiple. Any Scale. Needs a GPU renderer.">Sharp bilinear (GPU renderers)</option>
    </optgroup>
    <option value="cleanedge" data-help="cleanEdge: finds the straight lines in the picture, gentle 2:1 slopes included, and redraws their stairs as clean straight edges, with a hard cut between the two colours. Corners stay sharp. Made by torcado for rotating sprites, and good as a plain scaler. Only the colours of the picture, nothing blended. Any Scale.">cleanEdge</option>
    <optgroup label="Vector" data-family data-help="Depixelizing Pixel Art (Kopf and Lischinski, 2011): turns the pixels into smooth vector curves and fills the shapes with colour. Slow, a few pictures a second: made in a worker beside the game, which keeps its speed, or on the page's own thread, which holds the game up for every picture (to compare).">
      <option value="depixel" data-help="Depixelizing Pixel Art: turns the pixels into smooth curves and fills the shapes with colour. Any Scale. A few pictures a second, made in a worker beside the game, which keeps its speed.">Depixelizing Pixel Art (worker)</option>
      <option value="depixelmain" data-help="The same Depixelizing algorithm made on the page's own thread, for comparison: the game waits for every picture, so it runs slowly.">Depixelizing Pixel Art (page thread)</option>
    </optgroup>
  </select>
</label>
<label class="pick" title="How many times as large as the 320x200 picture the scaler makes its result (2x is 640x400, 8x is 2560x1600; numpad * and / go larger and smaller), before the sharp step shows it on the canvas: the larger, the finer the corners and curves the scaler can draw, and the more work for the graphics card. Scale2x, MMPX, xBR, HQ2x, Eagle, the SaI scalers, bilinear and Super-xBR make 2x and are run again on their own result for 4x and 8x (3x and 6x are greyed out for them). xBRZ, OmniScale, SameBoy's other scalers, cleanEdge and Depixelizing Pixel Art make any of the sizes at once (the last one only from the graphics card, which needs float textures; on the CPU it makes 2x to 4x). Scale3x, HQ3x, ScaleFX and ScaleFX-Hybrid make 3x, and 6x by doubling every pixel of that. The 2D canvas has the scalers of the game's own wasm, which make 2x (Scale3x and HQ3x 3x and 6x, HQ4x 4x and 8x, Depixelizing 2x to 4x): the other sizes need the WebGL, WebGL 2 or WebGPU renderer. Not used by the browser filters (Pixelated, Smooth, Sharp).">
  <span>Scale</span>
  <select id="scale" aria-label="Scale">
    <option value="2" data-help="The scaler makes a picture 2 times as large as the game's 320x200 (640x400) before the sharp step shows it. What every scaler made until now.">2x</option>
    <option value="3" data-help="3 times as large (960x600). Only the scalers that make 3x can: xBRZ, OmniScale, SameBoy's other scalers, cleanEdge, Depixelizing, HQ3x, ScaleFX. The others are greyed out. The default.">3x</option>
    <option value="4" data-help="4 times as large (1280x800). The 2x scalers (but HQ2x) get it by running again on their own 2x result; HQ4x, xBRZ, OmniScale, SameBoy's other scalers, cleanEdge and Depixelizing make it directly.">4x</option>
    <option value="6" data-help="6 times as large (1920x1200). Only xBRZ, OmniScale, SameBoy's other scalers, cleanEdge, Depixelizing, HQ3x and ScaleFX (their 3x with every pixel doubled).">6x</option>
    <option value="8" data-help="8 times as large (2560x1600). The 2x scalers (but HQ2x) run three times for it, HQ4x doubles its 4x; Depixelizing at 8x takes a fifth of a second a picture.">8x</option>
  </select>
</label>
<label class="pick" title="The shape of the picture. Original monitors showed 320x200 at 4:3, which makes the pixels taller than wide; 16:10 shows square pixels; stretch to fill takes the whole window. The Shape button of the bar cycles through the three.">
  <span>Shape</span>
  <select id="shape" aria-label="Shape">
    <option value="4:3" data-help="The original shape: the game draws 320x200 for a 4:3 monitor, so its pixels are taller than wide.">4:3 (original)</option>
    <option value="16:10" data-help="Square pixels: the picture as 320x200 really is, 16:10. The default.">16:10 (square pixels)</option>
    <option value="fill" data-help="The picture takes the whole window whatever its shape: an ultrawide screen gets a very wide picture.">Stretch to fill</option>
  </select>
</label>
<label class="pick" title="What draws the picture (numpad 0, 1, 2, 3 choose Canvas 2D, WebGL, WebGL 2, WebGPU; the first of WebGPU, WebGL 2, WebGL and the 2D canvas that the browser has is used until you choose). Canvas 2D: the page's 2D canvas, with the pixel-art scalers made by the game's own wasm on the CPU. WebGL, WebGL 2 and WebGPU: the picture goes to the graphics card as a texture, the pixel-art scalers run there as shaders (Depixelizing makes its graph on the CPU and is drawn by the card), and the frame is drawn on a canvas of its own. They should look the same; the point is to compare how fast they are. A renderer your browser does not have is greyed out.">
  <span>Renderer</span>
  <select id="renderer" aria-label="Renderer">
    <option value="canvas2d" data-help="The page's 2D canvas, with the scalers of the game's own WebAssembly module (2x; HQ3x and HQ4x make 3x and 4x). No shaders: the scalers that exist only as shaders are greyed out.">Canvas 2D</option>
    <option value="webgl" data-help="WebGL: the picture and the scalers run on the graphics card as shaders (GLSL ES 1.00).">WebGL</option>
    <option value="webgl2" data-help="WebGL 2: the same on the graphics card (GLSL ES 3.00), with float textures for ScaleFX and Depixelizing in most browsers.">WebGL 2</option>
    <option value="webgpu" data-help="WebGPU: the modern graphics API, the same shaders in WGSL. What the page uses first when the browser has it.">WebGPU</option>
  </select>
</label>
<label class="pick" title="Scanlines over the picture. CRT scanlines: a dark gap in the lower part of every row of the game's picture, drawn into the picture at a finer grid (with sub-pixel scroll it moves with the picture). Fake scanlines: every other row of your screen is made black as a mask on top of whatever is shown, at 50, 75 or 100% strength. With aperture grille: the same, plus vertical red, green and blue stripes as on a Trinitron tube, at the same strength.">
  <span>Scanlines</span>
  <select id="scan" aria-label="Scanlines">
    <option value="off" data-help="No scanlines.">Off</option>
    <option value="crt" data-help="CRT scanlines (soft): a dark gap in the lower part of every row of the game's picture, drawn into the picture on a finer grid. The lines move with the scrolling picture.">CRT scanlines (soft)</option>
    <optgroup label="Fake scanlines (every other row black)">
      <option value="fake50" data-help="Fake scanlines: every other row of your screen darkened by 50%, as an overlay at the resolution of the screen.">Fake scanlines 50%</option>
      <option value="fake75" data-help="Fake scanlines: every other row of your screen darkened by 75%.">Fake scanlines 75%</option>
      <option value="fake100" data-help="Fake scanlines: every other row of your screen black. The default.">Fake scanlines 100%</option>
    </optgroup>
    <optgroup label="Scanlines with aperture grille">
      <option value="grille50" data-help="The fake scanlines with the red, green and blue stripes of an aperture grille CRT, 50% strength.">Aperture grille 50%</option>
      <option value="grille75" data-help="The fake scanlines with the stripes of an aperture grille, 75% strength.">Aperture grille 75%</option>
      <option value="grille100" data-help="The fake scanlines with the stripes of an aperture grille, 100% strength.">Aperture grille 100%</option>
    </optgroup>
  </select>
</label>
<label class="pick" title="Screen effects of SameBoy, which draw the screen one pixel of it at a time: CRT (curved), Flat CRT, LCD and Monochrome LCD. They are drawn on top of the Scaler and the Scanlines: the effect looks at what the scaler made (every pixel of it is a cell of the effect), and the scanlines you chose are still drawn over it. With Pixelated as the Scaler and no Scanlines it sees the plain 320x200 picture, which is how SameBoy has them. They need the WebGL, WebGL 2 or WebGPU renderer; the Brightness setting still applies.">
  <span>Screen effect</span>
  <select id="effect" aria-label="Screen effect">
    <option value="off" data-help="No effect.">Off</option>
    <option value="crt" data-gpu data-help="CRT: a curved tube with rounded corners, a shadow mask with the red, green and blue sub-pixels of every pixel, scanlines and a soft vertical blur. Drawn on top of the Scaler and the Scanlines: the effect looks at what the scaler made (every pixel of it is a cell of the effect), and the scanlines you chose are still drawn over it. With Pixelated as the Scaler it sees the plain 320x200 picture, as in SameBoy. Needs a GPU renderer.">CRT (GPU renderers)</option>
    <option value="flatcrt" data-gpu data-help="Flat CRT: the CRT on a flat screen, with no curve and no rounded corners. Drawn on top of the Scaler and the Scanlines: the effect looks at what the scaler made (every pixel of it is a cell of the effect), and the scanlines you chose are still drawn over it. With Pixelated as the Scaler it sees the plain 320x200 picture, as in SameBoy. Needs a GPU renderer.">Flat CRT (GPU renderers)</option>
    <option value="lcd" data-gpu data-help="LCD: the red, green and blue sub-pixels of an LCD and the dark gaps between its rows. Drawn on top of the Scaler and the Scanlines: the effect looks at what the scaler made (every pixel of it is a cell of the effect), and the scanlines you chose are still drawn over it. With Pixelated as the Scaler it sees the plain 320x200 picture, as in SameBoy. Needs a GPU renderer.">LCD (GPU renderers)</option>
    <option value="monolcd" data-gpu data-help="Monochrome LCD: smooth between pixels, with a dark border to every cell and a faint shadow, like the screen of an old handheld. Drawn on top of the Scaler and the Scanlines: the effect looks at what the scaler made (every pixel of it is a cell of the effect), and the scanlines you chose are still drawn over it. With Pixelated as the Scaler it sees the plain 320x200 picture, as in SameBoy. Needs a GPU renderer.">Monochrome LCD (GPU renderers)</option>
  </select>
</label>
<label class="pick" title="How often the picture is drawn. The game's logic keeps its own speed; Smooth draws the pictures in between, with what moves at a place between its old and new position. It needs a little more processing and shows each step as it is presented.">
  <span>Frame rate</span>
  <select id="smooth" aria-label="Frame rate">
    <option value="0" data-help="Only the pictures the game itself presents.">Original</option>
    <option value="60" data-help="Pictures between the game's steps, 60 a second at most.">Smooth 60 fps</option>
    <option value="120" data-help="The same, 120 a second at most.">Smooth 120 fps</option>
    <option value="1000" data-help="The same with a picture on every refresh of your screen. The page measures the rate of your screen and says it in the name.">Smooth (display rate)</option>
  </select>
</label>
<label class="pick" title="A frames-per-second counter: over the picture in the corner you choose, or only in the game bar at its right end, or not at all (Off). It shows the true frame rate of the page.">
  <span>FPS counter</span>
  <select id="fpsshow" aria-label="FPS counter">
    <option value="off" data-help="No frame rate counter anywhere: not over the picture and not in the game bar.">Off</option>
    <option value="bar" data-help="The number only in the game bar, at its right end, while the bar is showing (a bar too narrow for it, in a small window at a large UI Scale, leaves it out). Nothing over the picture. The default.">In the game bar</option>
    <option value="tl" data-help="The counter in the top left corner of the picture.">Top left</option>
    <option value="tr" data-help="The counter in the top right corner of the picture.">Top right</option>
    <option value="bl" data-help="The counter in the bottom left corner of the picture, just above where the bar comes.">Bottom left</option>
    <option value="br" data-help="The counter in the bottom right corner of the picture, just above where the bar comes.">Bottom right</option>
  </select>
</label>
<label class="pick" title="The edge of the picture the game bar is on: along the bottom or the top, or as a column of the same buttons down the left or the right side. The bubbles, the volume slider and the settings open toward the picture.">
  <span>Bar position</span>
  <select id="barpos" aria-label="Bar position">
    <option value="bottom" data-help="Along the bottom of the picture. The default.">Bottom</option>
    <option value="top" data-help="Along the top of the picture; what it opens goes downwards.">Top</option>
    <option value="left" data-help="A column of buttons down the left side; what it opens goes to the right of it.">Left side</option>
    <option value="right" data-help="A column of buttons down the right side; what it opens goes to the left of it.">Right side</option>
  </select>
</label>
<label class="pick" title="The corner of the picture where the single icon of the minimal game bar is. Where the bar opens when it is clicked is chosen by Bar position.">
  <span>Minimal bar corner</span>
  <select id="barcorner" aria-label="Minimal bar corner">
    <option value="bl" data-help="The icon at the bottom left. The default.">Bottom left</option>
    <option value="br" data-help="The icon at the bottom right.">Bottom right</option>
    <option value="tl" data-help="The icon at the top left.">Top left</option>
    <option value="tr" data-help="The icon at the top right.">Top right</option>
  </select>
</label>
<label class="pick" title="Which keyboard comes up on a touch screen when the game takes text: Virtual, drawn by this page, or Native, the phone's or tablet's own. Needs the touch controls. Kept in this browser, and in Export data.">
  <span>On-screen keyboard</span>
  <select id="osk" aria-label="On-screen keyboard">
    <option value="page" data-help="A small keyboard drawn by this page, along the bottom: letters, digits, delete, Enter. It opens by itself on every device. The default.">Virtual</option>
    <option value="device" data-help="The phone's or tablet's own keyboard. A browser may want a tap on the picture to open it.">Native</option>
  </select>
</label>
<label class="pick" title="How the game is steered: with the mouse or the keyboard, and on a touch screen also by your finger (Touch) or the Virtual Joystick. A change is made at once.">
  <span>Steer with</span>
  <select id="control" aria-label="Steer with">
    <option value="0" data-help="The keyboard steers: the arrows (or the keys set under Redefine keyboard keys).">Keyboard</option>
    <option value="1" data-help="The mouse steers, and its buttons do what is set under Redefine mouse buttons.">Mouse</option>
    <option value="touch" hidden data-help="Your finger on the picture steers, the way it moves the pointer in the menus. The buttons stay at the side. (The game steers by mouse then.)">Touch</option>
    <option value="joystick" hidden data-help="A joystick appears under your thumb wherever you touch the screen. The default on a touch screen.">Virtual Joystick</option>
  </select>
</label>
<label class="pick" title="When the touch controls show: the joystick (or your finger on the picture, as Steer with says), the buttons and the keyboard. Kept in this browser, and in Export data.">
  <span>Show controls</span>
  <select id="touchmode" aria-label="Show controls">
    <option value="auto" data-help="Shown when you touch the screen (and on a device whose main pointer is a finger), hidden again when a mouse is used. The default.">Automatic</option>
    <option value="on" data-help="Always shown, also with a mouse.">On</option>
    <option value="off" data-help="Never shown: a finger on the picture is the mouse.">Off</option>
  </select>
</label>
<input id="sticksens" type="range" min="50" max="250" step="5" value="100" aria-label="Joystick sensitivity" title="How little you have to drag the joystick to move fast. At 100% the top speed is reached at the rim; higher, it gets there sooner; lower, it stays slower, for fine moves (at 50%, half speed at the rim). Double-click the slider to go back to 100%. Kept in this browser, and in Export data.">
<input id="brightness" type="range" min="50" max="200" step="5" value="115" aria-label="Brightness" title="How bright the picture is. Raise it to make up for the scanlines, which darken it: they are laid over the picture and stay as they are. Very bright colours cannot go brighter than white. Double-click the slider to go back to 115%. Kept in this browser, and in Export data.">
<button id="b-autocapture" class="btn" aria-pressed="true" title="On: a click on the game with the mouse captures it, as the Capture mouse button of the bar does; Esc frees it, and the next click on the game captures it again. Off: only that button captures it. A finger or a pen never does. Kept in this browser, and in Export data.">Capture mouse on click</button>
<button id="b-subpixel" class="btn" aria-pressed="true" title="Sub-pixel scroll: a background that moves one game pixel per step would show as a jerk even at 60 fps. On: it, and what rides on it, is also shifted by the fraction of a pixel between two steps (the picture is drawn on a finer grid); what moves on its own and what stays put are left on whole pixels. Needs a Smooth frame rate. Num Lock switches it.">Sub-pixel scroll</button>
<input id="pick-import" type="file" accept=".zip,.json" multiple hidden>
<button id="b-forget" class="btn danger" title="Delete everything this browser stores for the game">Forget data</button>
`;

// About Emupedia (the game gives its own block, which comes first).
const ABOUT_EMUPEDIA = `<section class="about-block" data-about="emupedia">
  <img class="about-logo" src="${asset('emupedia-logo.png')}" width="72" height="72" alt="Emupedia">
  <h3>Emupedia</h3>
  <p>Emupedia (the Emulation Encyclopedia) is a nonprofit meta-resource hub and community for people interested in video game preservation and computer history. It collects, archives and preserves games and software, and makes them available online through a user-friendly interface that simulates several retro operating systems (EmuOS), for educational purposes.</p>
  <p><a href="https://emupedia.net" target="_blank" rel="noopener">emupedia.net</a></p>
</section>
`;

/** Changes texts of the stage, by element id: { title } (of a select: of its row), { help } (of a button of the bar), { text }, and for a select
 * { optionText: { value: text }, optionHelp: { value: help } }. */
export function applyTexts(stage, texts = {}) {
  for (const [id, t] of Object.entries(texts)) {
    const e = stage.querySelector(`#${id}`);
    if (!e) continue;
    if (t.title !== undefined) ((e.tagName === 'SELECT' && e.closest('label')) || e).title = t.title;
    if (t.help !== undefined) e.querySelector('.tip-help').textContent = t.help;
    if (t.text !== undefined) e.textContent = t.text;
    for (const o of e.options || []) {
      if (t.optionText && o.value in t.optionText) o.textContent = t.optionText[o.value];
      if (t.optionHelp && o.value in t.optionHelp) o.dataset.help = t.optionHelp[o.value];
    }
  }
}

/**
 * Appends the stage (hidden until the game starts) to `mount`.
 * label: what a screen reader calls the picture.  model: the game's own controls (HTML).  about: the game's About block (HTML, a
 * <section class="about-block" data-about="game">).  soundHint, storageHint: the toasts about sound waiting for a click and a browser that keeps
 * nothing.  texts: see applyTexts.
 */
export function buildStage(mount, { label, model = '', about = '', soundHint, storageHint, texts } = {}) {
  const section = document.createElement('section');
  section.id = 'stage';
  section.hidden = true;
  section.innerHTML = `${STAGE}<div id="settings-model" hidden>
${MODEL}${model}
<div id="help-about">
${about}
${ABOUT_EMUPEDIA}</div>
<div id="help-sound">${soundHint || 'Sound starts after your first click or key press.'}</div>
<div id="help-storage">${storageHint || "This browser would not keep the game's files or saved games, so they are lost when the tab closes."}</div>
</div>`;
  mount.appendChild(section);
  if (label) section.querySelector('#screen').setAttribute('aria-label', label);
  applyTexts(section, texts);
  return section;
}
