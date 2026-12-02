// The worker that depixelizes pictures for the page (host.js, "Depixelizing Pixel Art" in the Scaling dropdown).
//
// One picture takes the C code (wasm/platform/scalers/depixel.c, built by wasm/build-depixel.mjs into depixel.js) 100 to 300 ms: on the
// page's own thread that would stall the game, here it runs beside it.  The page sends the newest picture whenever the worker is
// free and shows what comes back.
//
// Messages in:  { seq, scale, pixels, graph }  pixels: an ArrayBuffer of 320x200 32-bit pixels (0xAABBGGRR, that is RGBA bytes), scale: 2 or 4,
//               graph: true when the renderer draws the result on the graphics card and needs only the graph (the stages before the rendering)
// Messages out: { type: 'ready' } once, then for each picture { type: 'done', seq, scale, out } with `out` the (320*scale)x(200*scale)
//               RGBA bytes, or with graph { type: 'graph', seq, scale, sim, nodeA, nodeB } (see depixel-graph.js for what they hold);
//               { type: 'error', seq, message } if it could not be made

const W = 320, H = 200;

let M = null, inPtr = 0, outPtr = 0;
const ready = (async () => {
  importScripts('depixel.js');
  M = await createDepixel();                                   // eslint-disable-line no-undef
  inPtr = M._malloc(W * H * 4);
  outPtr = M._malloc(W * H * 16 * 4);                          // room for the 4x result
  postMessage({ type: 'ready' });
})();

onmessage = async (e) => {
  const { seq, scale, pixels, graph } = e.data;
  try {
    await ready;
    new Uint32Array(M.HEAPU8.buffer, inPtr, W * H).set(new Uint32Array(pixels));   // re-read the buffer: memory growth replaces it
    if (graph) {
      const count = M._sc_depixel_graph(inPtr, W, H);
      if (!count) throw new Error('sc_depixel_graph refused the picture');
      const buf = M.HEAPU8.buffer;
      const pos = new Float32Array(buf, M._sc_depixel_pos(), count * 2);
      const flags = new Int32Array(buf, M._sc_depixel_flags(), count);
      const nb = new Int32Array(buf, M._sc_depixel_nb(), count * 4);
      const nodeA = new Float32Array(count * 4), nodeB = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        nodeA[i * 4] = pos[i * 2];
        nodeA[i * 4 + 1] = pos[i * 2 + 1];
        nodeA[i * 4 + 2] = flags[i];
        nodeB[i * 4] = nb[i * 4];
        nodeB[i * 4 + 1] = nb[i * 4 + 1];
        nodeB[i * 4 + 2] = nb[i * 4 + 2];
        nodeB[i * 4 + 3] = nb[i * 4 + 3];
      }
      const simPtr = M._sc_depixel_sim();
      const sim = M.HEAPU8.slice(simPtr, simPtr + (2 * W + 1) * (2 * H + 1));
      postMessage({ type: 'graph', seq, scale, sim: sim.buffer, nodeA: nodeA.buffer, nodeB: nodeB.buffer }, [sim.buffer, nodeA.buffer, nodeB.buffer]);
      return;
    }
    if (!M._sc_depixel(inPtr, W, H, scale, outPtr)) throw new Error(`sc_depixel does not make ${scale}x`);
    const out = M.HEAPU8.slice(outPtr, outPtr + W * scale * H * scale * 4);
    postMessage({ type: 'done', seq, scale, out: out.buffer }, [out.buffer]);
  } catch (err) {
    postMessage({ type: 'error', seq, message: String((err && err.message) || err) });
  }
};
