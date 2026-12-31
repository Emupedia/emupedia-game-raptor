// Runs the graph stages of Depixelizing Pixel Art in a module that has depixel.c (the game's, or the worker's: web/depixel-worker.js does the same
// by itself) and packs what the rendering shader of the GPU renderers reads (see depixel-shaders.js):
//   sim    the edges of every pixel of the final similarity graph, (2w+1) x (2h+1) bytes
//   nodeA  four floats for each node of the cell graph: x, y of the corrected position, flags, 0
//   nodeB  four floats for each node: the north, east, south and west neighbour (-1: none)

import { DEPIXEL_W, DEPIXEL_H, DEPIXEL_SIM_W, DEPIXEL_SIM_H } from './depixel-shaders.js';

/** `ptr`: the 320x200 picture (0xAABBGGRR) in the module's memory.  Returns null when the module has no graph stages or the picture is refused. */
export function packDepixelGraph(M, ptr) {
  if (!M._sc_depixel_graph) return null;
  const count = M._sc_depixel_graph(ptr, DEPIXEL_W, DEPIXEL_H);
  if (!count) return null;
  const buf = M.HEAPU8.buffer;                                         // re-read: memory growth replaces it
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
  const sim = M._sc_depixel_sim();
  return { sim: M.HEAPU8.slice(sim, sim + DEPIXEL_SIM_W * DEPIXEL_SIM_H), nodeA, nodeB };
}
