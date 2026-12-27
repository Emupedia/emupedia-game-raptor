// Delta Sector: a fourth campaign of nine waves, made from the player's own game data when the page starts the game.
//
// It is the community add-on of raptor-reclawed (https://github.com/Alexbeav/raptor-reclawed, GPL-2.0, by Alexandros Mandravillis), which weaves the
// terrain of the three campaigns into new levels: each wave takes the start of one campaign's wave, the middle of another's (mirrored left to right)
// and the end of a third's, and carries the enemy groups of each part along.  Nothing of the game is shipped: the maps are cut from the player's
// FILE0001 to FILE0004.GLB when they are loaded, by a recipe of nine lines, and only the recipe and the ending text come from the add-on.  This file
// is a port of that add-on's splice (pkg/release/DeltaSector-optional/install_delta_sector.py, and src/delta.cpp, which makes the very same bytes), and
// every rule here (where the bands are cut, which row is "plain", how ties break, how the enemy groups are ordered) is the same as there on purpose:
// wasm/tools/delta-check.mjs compares the result with the installer's byte for byte.
//
// What the engine needs of the data (SOURCE/WINDOWS.C and the others carry the patches that use it, see wasm/patches.mjs):
//   MAP1G4_MAP to MAP9G4_MAP  the nine waves, in the map format of SOURCE/MAP.H (MAZELEVEL and CSPRITE records);
//   END4_TXT                  the ending text, in the script format of END1_TXT to END3_TXT;
//   SHIPCMP4_SWD              the ship computer's window with a fifth row, DELTA SECTOR (the window of the game has the sector rows stacked
//                             in a way that leaves no room, so the rows are respaced);
//   DELTASIG_TXT              not for the game: the signature of the game files the archive was made from (see deltaSignature).
// They are put into FILE0005.GLB: the game opens six archives and the retail game has five, so the sixth is found by name search (GLB_GetItemID) like any
// other, and the real files are not touched.  The page makes it once and keeps it in the browser's storage beside the game files (host.js), and makes it again
// only when it is missing or the game files are not the ones it was made from: the archive carries a signature of them (DELTASIG_TXT) to tell.

import { parseGlb, buildGlb } from './glb.js';

const ROWS = 150, COLS = 9, CELL = 4, CSPRITE = 24;
const MAZESIZE = 12 + ROWS * COLS * CELL;                          // the header (three ints) and the cells; the enemy records follow

/** The recipe of the add-on (its DELTARCP_TXT): wave, then the map the end, the middle and the start of the level is cut from. */
export const RECIPE = `WAVE 1 MAP1G3_MAP MAP1G2_MAP MAP1G1_MAP
WAVE 2 MAP2G1_MAP MAP2G3_MAP MAP2G2_MAP
WAVE 3 MAP3G2_MAP MAP3G1_MAP MAP3G3_MAP
WAVE 4 MAP4G3_MAP MAP4G1_MAP MAP4G2_MAP
WAVE 5 MAP5G1_MAP MAP5G3_MAP MAP5G2_MAP
WAVE 6 MAP6G2_MAP MAP6G1_MAP MAP6G3_MAP
WAVE 7 MAP7G3_MAP MAP7G2_MAP MAP7G1_MAP
WAVE 8 MAP8G1_MAP MAP8G2_MAP MAP8G3_MAP
WAVE 9 MAP9G2_MAP MAP9G1_MAP MAP9G3_MAP
`;

/** The ending the add-on wrote (its DELTAEND_TXT), with the ^Z that ends the game's own text items. */
export const ENDING = [
  'TEXT_POS 30 13 ',
  'TEXT_COLOR 84',
  '    The Delta Sector falls silent',
  ...[
    'behind you.  Three campaigns\' worth',
    'of defenses, thrown together into',
    'one last desperate gauntlet - and',
    'you flew through all of it.  The',
    'bounty clears before you even dock.',
    'Somewhere out beyond the charts,',
    'someone is already hiring for the',
    'next war.  You\'ll be ready.',
  ].flatMap((line) => ['TEXT_DOWN 5', line]),
  '',
].join('\r\n') + '\x1a';

const bytesOf = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0) & 255);

/** The number of the way the archive is made.  A kept archive of another number is made again: change it with the splice, the recipe, the ending or the window. */
export const FORMAT = 1;

// ---- the maps ---------------------------------------------------------------------------------------------------------------------------------------

// A cell is four bytes (the tile in the tile set, and the tile set); two cells are the same tile when their four bytes are.  An enemy record is 24
// bytes: link, library, x, y, game, level (all ints).  They are carried as they are, so what a splice does not touch comes through unchanged.
const i32 = (b, o) => new DataView(b.buffer, b.byteOffset, b.byteLength).getInt32(o, true);
const setI32 = (b, o, v) => new DataView(b.buffer, b.byteOffset, b.byteLength).setInt32(o, v, true);
const sprX = (r) => i32(r, 8);
const sprY = (r) => i32(r, 12);

function readMap(name, data) {
  const bad = (why) => new Error(`Delta Sector: ${name} ${why}`);
  if (data.length < 12) throw bad('is too short');
  const size = i32(data, 0), spriteOff = i32(data, 4), numSprites = i32(data, 8);
  if (size !== data.length || spriteOff !== MAZESIZE || numSprites < 0 || MAZESIZE + numSprites * CSPRITE > data.length) throw bad('is not a level');

  const cells = new Uint32Array(ROWS * COLS);                      // a cell as one number, to compare and to count
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let i = 0; i < cells.length; i++) cells[i] = dv.getUint32(12 + i * CELL, true);
  const sprites = [];
  for (let i = 0; i < numSprites; i++) sprites.push(data.slice(MAZESIZE + i * CSPRITE, MAZESIZE + (i + 1) * CSPRITE));

  // the base tile is the commonest one (the first met wins a tie), and a plain row is one of which at least seven cells of nine are the base tile
  const counts = new Map();
  for (const c of cells) counts.set(c, (counts.get(c) || 0) + 1);
  let base = null, best = 0;
  for (const [c, n] of counts) if (n > best) { base = c; best = n; }
  const plain = [];
  for (let r = 0; r < ROWS; r++) {
    let n = 0;
    for (let c = 0; c < COLS; c++) if (cells[r * COLS + c] === base) n++;
    plain.push(n >= 7);
  }
  return { cells, sprites, plain };
}

// the plain row of [lo, hi] nearest to `target`, the lower one when two are as near (the order of the search: target - d, then target + d)
function nearestPlain(map, target, lo, hi) {
  for (let d = 0; d < ROWS; d++) {
    for (const r of [target - d, target + d]) if (r >= lo && r <= hi && r >= 0 && r < ROWS && map.plain[r]) return r;
  }
  return target;
}

// The enemies come in groups: records chained until one ends the group (link 1 or -1).
function spawnGroups(sprites) {
  const groups = [];
  let start = 0;
  sprites.forEach((s, i) => {
    const link = i32(s, 0);
    if (link === 1 || link === -1) { groups.push([start, i + 1]); start = i + 1; }
  });
  if (start < sprites.length) groups.push([start, sprites.length]);
  return groups;
}

// The groups of `map` whose first record lies in rows [srcLo, srcHi), moved so that srcLo is at dstLo, and mirrored when asked (the enemies stay on
// the part of the terrain they were made for).  A row of the map is at most 139 for an enemy: that is where the screen starts.
function bandSprites(map, srcLo, srcHi, dstLo, mirror, out) {
  for (const [from, to] of spawnGroups(map.sprites)) {
    const headY = sprY(map.sprites[from]);
    if (headY < srcLo || headY >= srcHi) continue;
    for (let i = from; i < to; i++) {
      const rec = map.sprites[i].slice();
      setI32(rec, 12, Math.min(139, sprY(rec) - srcLo + dstLo));
      if (mirror) setI32(rec, 8, COLS - 1 - sprX(rec));
      out.push(rec);
    }
  }
}

// The game spawns the enemies with a cursor that only moves forward, so the first record of each group must come in falling order of y (a stable sort).
function normalizeSpawnOrder(sprites) {
  const groups = spawnGroups(sprites).sort((a, b) => sprY(sprites[b[0]]) - sprY(sprites[a[0]]));   // Array.sort is stable
  return groups.flatMap(([from, to]) => sprites.slice(from, to));
}

// One wave: the start of the level is the first rows of `top`, then the rows of `mid` from a plain row near its row 28, then the rows of `bot`
// from a plain row near row 100 (one that has a plain row of `mid` at the place where the seam is), and the enemy groups come along.
function makeWave(bot, mid, top) {
  const cut1 = nearestPlain(top, 50, 35, 70);
  const midStart = nearestPlain(mid, 28, 15, 55);
  let cut2 = -1;
  for (let d = 0; d < 16 && cut2 === -1; d++) {
    for (const r of [100 - d, 100 + d]) {
      const mrow = r - cut1 + midStart - 1;
      if (r >= 85 && r <= 118 && bot.plain[r] && mrow >= 0 && mrow < ROWS && mid.plain[mrow]) { cut2 = r; break; }
    }
  }
  if (cut2 === -1) cut2 = nearestPlain(bot, 100, 85, 115);

  const sprites = [];
  bandSprites(bot, cut2, ROWS, cut2, false, sprites);
  bandSprites(mid, midStart, midStart + (cut2 - cut1), cut1, true, sprites);
  bandSprites(top, 0, cut1, 0, false, sprites);
  const ordered = normalizeSpawnOrder(sprites);

  const out = new Uint8Array(MAZESIZE + ordered.length * CSPRITE);
  const dv = new DataView(out.buffer);
  dv.setInt32(0, out.length, true);
  dv.setInt32(4, MAZESIZE, true);
  dv.setInt32(8, ordered.length, true);
  for (let r = 0; r < ROWS; r++) {
    let src, row = r;
    if (r < cut1) src = top;
    else if (r < cut2) { src = mid; row = Math.min(ROWS - 1, r - cut1 + midStart); }
    else src = bot;
    for (let c = 0; c < COLS; c++) dv.setUint32(12 + (r * COLS + c) * CELL, src.cells[row * COLS + c], true);
  }
  ordered.forEach((rec, i) => out.set(rec, MAZESIZE + i * CSPRITE));
  return out;
}

// ---- the ship computer ----------------------------------------------------------------------------------------------------------------------------

// SHIPCOMP_SWD is a window of twelve fields (a header, the fields of 148 bytes, then the text they use).  The fifth row is made from the copy of the
// OUTER REGIONS button (field 10), named GAME4 and put after the others; the five rows are respaced to fit it, and its text is added at the end.
const FIELD = 148, H_FLDOFS = 76, H_TXTOFS = 80, H_NUMFLDS = 96, F_NAME = 32, F_Y = 128, F_TXTOFF = 140;
const ROW_Y = new Map([[4, 39], [5, 61], [10, 83], [12, 105], [11, 127]]);

function patchShipComp(src) {
  const fldOfs = i32(src, H_FLDOFS), txtOfs = i32(src, H_TXTOFS), n = i32(src, H_NUMFLDS);
  if (n === 13) return src.slice();                                // the add-on's installer has already put the row in these game files
  if (n !== 12 || fldOfs < 100 || txtOfs !== fldOfs + 12 * FIELD || txtOfs > src.length) throw new Error('Delta Sector: the ship computer window is not the one expected');

  const fields = [];
  for (let i = 0; i < 12; i++) fields.push(src.slice(fldOfs + i * FIELD, fldOfs + (i + 1) * FIELD));
  const text = src.slice(txtOfs);
  const g4 = fields[10].slice();
  g4.fill(0, F_NAME, F_NAME + 16);
  g4.set(bytesOf('GAME4'), F_NAME);
  fields.push(g4);
  for (const [i, y] of ROW_Y) setI32(fields[i], F_Y, y);
  for (const f of fields.slice(0, 12)) setI32(f, F_TXTOFF, i32(f, F_TXTOFF) + FIELD);          // the text now starts one field later

  const newTxtOfs = fldOfs + 13 * FIELD;
  const label = bytesOf('DELTA SECTOR\0');
  setI32(g4, F_TXTOFF, newTxtOfs + text.length - (fldOfs + 12 * FIELD));

  const out = new Uint8Array(newTxtOfs + text.length + label.length);
  out.set(src.subarray(0, fldOfs));
  setI32(out, H_NUMFLDS, 13);
  setI32(out, H_TXTOFS, newTxtOfs);
  fields.forEach((f, i) => out.set(f, fldOfs + i * FIELD));
  out.set(text, newTxtOfs);
  out.set(label, newTxtOfs + text.length);
  return out;
}

// ---- the archive ------------------------------------------------------------------------------------------------------------------------------------

/**
 * What the archive is made from, as a short text: the format number, and the size of FILE0001.GLB to FILE0004.GLB with a hash of the first 8 KB of each (that holds
 * the table of the items, so a file that has other items, or items of other sizes, has another signature).  Throws the same Error as buildDeltaArchive when a file is
 * missing, so it is also the quick test of whether Delta Sector can be had.
 */
export function deltaSignature(files) {
  const parts = [`format ${FORMAT}`];
  for (let n = 1; n <= 4; n++) {
    const bytes = files.get(`FILE000${n}.GLB`);
    if (!bytes) throw new Error(`Delta Sector needs the registered game: FILE000${n}.GLB is missing`);
    let h = 0x811c9dc5;                                            // FNV-1a over the first 8 KB
    for (let i = 0, end = Math.min(bytes.length, 8192); i < end; i++) h = Math.imul(h ^ bytes[i], 0x01000193) >>> 0;
    parts.push(`${bytes.length}:${h.toString(16)}`);
  }
  return parts.join(' ');
}

/** The signature a kept archive carries, or null when the bytes are not an archive made by buildDeltaArchive. */
export function archiveSignature(bytes) {
  try {
    const glb = parseGlb(bytes);
    const it = glb.items.find((x) => x.name === 'DELTASIG_TXT');
    return it ? String.fromCharCode(...glb.read(it)) : null;
  } catch { return null; }
}

/**
 * FILE0005.GLB for the registered game: `files` is the map of the game's files by name (FILE0001.GLB to FILE0004.GLB are used).  Gives the bytes, or
 * throws an Error that says what is missing or unexpected (the shareware game has no FILE0002 to FILE0004, and so no Delta Sector).
 */
export function buildDeltaArchive(files, signature = deltaSignature(files)) {
  const archives = [];
  for (let n = 1; n <= 4; n++) {
    const bytes = files.get(`FILE000${n}.GLB`);
    if (!bytes) throw new Error(`Delta Sector needs the registered game: FILE000${n}.GLB is missing`);
    archives.push(parseGlb(bytes));
  }
  // an item by name, as GLB_GetItemID finds it (the archives in order, the first match)
  const find = (name) => {
    for (const glb of archives) {
      const it = glb.items.find((x) => x.name.toUpperCase() === name);
      if (it) return glb.read(it);
    }
    throw new Error(`Delta Sector: ${name} is not in the game files`);
  };

  const maps = new Map();
  const map = (name) => {
    if (!maps.has(name)) maps.set(name, readMap(name, find(name)));
    return maps.get(name);
  };

  const items = [];
  for (const line of RECIPE.split('\n')) {
    const m = /^WAVE (\d+) (\S+) (\S+) (\S+)$/.exec(line.trim());
    if (!m) continue;
    items.push({ name: `MAP${m[1]}G4_MAP`, data: makeWave(map(m[2]), map(m[3]), map(m[4])) });
  }
  if (items.length !== 9) throw new Error('Delta Sector: the recipe does not have nine waves');
  items.push({ name: 'END4_TXT', data: bytesOf(ENDING) });
  items.push({ name: 'SHIPCMP4_SWD', data: patchShipComp(find('SHIPCOMP_SWD')) });
  items.push({ name: 'DELTASIG_TXT', data: bytesOf(signature) });               // not used by the game: what a kept archive is checked by
  return buildGlb(items);
}
