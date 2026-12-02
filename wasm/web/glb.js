// Reads and writes Raptor's .GLB archives, the format of GFX/GLBAPI.C (and of wasm/tools/glb.mjs, which is the same reader for the command line).
//
// An archive is a table of 28-byte records, then the items.  A record is { opt, offset, filesize, name[16] } (four-byte numbers, little-endian) and
// each is encrypted on its own with the "32768GLB" stream cipher (seed 0x19); the first record is the header: its `offset` field is the item count.
// An item's bytes are encrypted the same way when its opt is 1 (GLB_ENCODED) and plain when it is 0.
//
// The page uses it to make FILE0005.GLB, the archive that carries Delta Sector (delta.js): a file the game finds by itself, because it looks for six
// archives and the retail game has five.

const SERIAL = '32768GLB';
const KEY = Uint8Array.from(SERIAL, (c) => c.charCodeAt(0));
const SEED = 0x19;
const RECORD = 28;

/** The bytes of `buf` decrypted (a copy), as GLB_DeCrypt does it. */
export function decrypt(buf) {
  const out = new Uint8Array(buf.length);
  let k = SEED % KEY.length;
  let prev = KEY[k];
  for (let i = 0; i < buf.length; i++) {
    const c = buf[i];
    out[i] = (c - KEY[k] - prev) & 255;
    prev = c;
    k = (k + 1) % KEY.length;
  }
  return out;
}

/** The bytes of `buf` encrypted (a copy), as GLB_EnCrypt does it. */
export function encrypt(buf) {
  const out = new Uint8Array(buf.length);
  let k = SEED % KEY.length;
  let prev = KEY[k];
  for (let i = 0; i < buf.length; i++) {
    prev = (buf[i] + KEY[k] + prev) & 255;
    out[i] = prev;
    k = (k + 1) % KEY.length;
  }
  return out;
}

/**
 * Reads the table of an archive: `{ items, read(item) }`.  An item is { index, opt, offset, size, name }; read(item) gives its bytes, decrypted when
 * the archive keeps them encrypted (a copy).  Throws when the bytes cannot be an archive.
 */
export function parseGlb(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < RECORD) throw new Error('not a GLB archive');
  const record = (i) => {
    const r = decrypt(bytes.subarray(i * RECORD, (i + 1) * RECORD));
    const dv = new DataView(r.buffer);
    let end = 12;
    while (end < RECORD && r[end] !== 0) end++;
    return { opt: dv.getUint32(0, true), offset: dv.getUint32(4, true), size: dv.getUint32(8, true), name: String.fromCharCode(...r.subarray(12, end)) };
  };
  const count = record(0).offset;
  if (count > 65535 || (count + 1) * RECORD > bytes.length) throw new Error('not a GLB archive');
  const items = [];
  for (let i = 0; i < count; i++) {
    const r = record(i + 1);
    if (r.offset + r.size > bytes.length) throw new Error(`GLB item ${r.name} lies outside the file`);
    items.push({ index: i, ...r });
  }
  const read = (it) => {
    const raw = bytes.subarray(it.offset, it.offset + it.size);
    return it.opt === 1 ? decrypt(raw) : raw.slice();
  };
  return { items, read };
}

/**
 * The archive `bytes` with empty items put in: `inserts` is a list of { before, name } (a new item called `name`, of no bytes, in front of the item called `before`).  The items that were
 * there keep their bytes (not decrypted and encrypted again), the table grows and every offset moves by the growth.  Throws when an item to go before is not there.
 */
export function insertItems(bytes, inserts) {
  const dec = (i) => decrypt(bytes.subarray(i * RECORD, (i + 1) * RECORD));
  const count = new DataView(dec(0).buffer).getUint32(4, true);
  if (count > 65535 || (count + 1) * RECORD > bytes.length) throw new Error('not a GLB archive');
  const recs = [];
  for (let i = 1; i <= count; i++) {
    const raw = dec(i);
    let end = 12;
    while (end < RECORD && raw[end] !== 0) end++;
    recs.push({ raw, name: String.fromCharCode(...raw.subarray(12, end)) });
  }
  const list = [];
  const used = new Set();
  for (const rec of recs) {
    inserts.forEach((ins, k) => { if (ins.before === rec.name && !used.has(k)) { used.add(k); list.push({ name: ins.name }); } });
    list.push(rec);
  }
  if (used.size !== inserts.length) throw new Error(`GLB item ${inserts.find((_, k) => !used.has(k)).before} not found`);
  const shift = (list.length - count) * RECORD;
  const body = bytes.subarray((count + 1) * RECORD);
  const out = new Uint8Array((list.length + 1) * RECORD + body.length);
  const put = (i, raw) => out.set(encrypt(raw), i * RECORD);
  const head = new Uint8Array(RECORD);
  new DataView(head.buffer).setUint32(4, list.length, true);
  put(0, head);
  list.forEach((rec, i) => {
    let raw = rec.raw;
    if (raw) {
      raw = raw.slice();
      const dv = new DataView(raw.buffer);
      dv.setUint32(4, dv.getUint32(4, true) + shift, true);
    } else {
      raw = new Uint8Array(RECORD);
      new DataView(raw.buffer).setUint32(4, out.length, true);               // (no bytes: it lies at the end)
      for (let c = 0; c < rec.name.length && c < 15; c++) raw[12 + c] = rec.name.charCodeAt(c) & 127;
    }
    put(i + 1, raw);
  });
  out.set(body, (list.length + 1) * RECORD);
  return out;
}

// What version 1.2's FILE0000.GLB and FILE0001.GLB have that those of 1.0 and 1.1 do not (SOURCE/DEFRAP10 and DEFRAP12 list the items of each): four items, of the Taiwan edition
// (the notice and its palette, the other logo) and of a credits text, which move the numbers of all the later items.  The game is built with the numbers of 1.2 (wasm/build.mjs, --layout),
// so an older archive gets these four, empty, where they belong.  Nothing in 1.0 and 1.1 asks for them, and the one thing of 1.2 that does (the Taiwan edition) is not offered then.
const EXTRA = {
  'FILE0000.GLB': [{ before: 'FILE_ID_DIZ', name: 'LASTSCR3_TXT' }],
  'FILE0001.GLB': [{ before: 'SMRAPLOG_PIC', name: 'RAPLOG2_PIC' }, { before: 'STORE_SWD', name: 'TAIWARN_PIC' }, { before: 'STORE_SWD', name: 'TAIPAL_DAT' }],
};

/**
 * The layout of the game files in `files` (a Map of name -> bytes), made the one the game is built for: 'full' when they have the items of 1.2 (nothing changes), 'older' when
 * they are those of 1.0 or 1.1 (the missing items are put into the entries of the map), 'unknown' when the two archives are not there or are neither (nothing changes).
 */
export function adaptLayout(files) {
  const names = {};
  try {
    for (const f of Object.keys(EXTRA)) {
      const bytes = files.get(f);
      if (!bytes) return 'unknown';
      names[f] = parseGlb(bytes).items.map((it) => it.name);
    }
  } catch { return 'unknown'; }
  const has = (f, n) => names[f].includes(n);
  const full = Object.entries(EXTRA).every(([f, list]) => list.every((e) => has(f, e.name)));
  const none = Object.entries(EXTRA).every(([f, list]) => list.every((e) => !has(f, e.name) && has(f, e.before)));
  if (full) return 'full';
  if (!none) return 'unknown';
  for (const [f, list] of Object.entries(EXTRA)) files.set(f, insertItems(files.get(f), list));
  return 'older';
}

/** An archive of `items` ({ name, data: Uint8Array, opt = 0 }): its bytes.  The items are stored as they are (opt 0) unless asked to be encrypted. */
export function buildGlb(items) {
  const n = items.length;
  const blobs = items.map((it) => (it.opt === 1 ? encrypt(it.data) : it.data));
  const total = RECORD * (n + 1) + blobs.reduce((sum, b) => sum + b.length, 0);
  const out = new Uint8Array(total);
  const record = (i, opt, offset, size, name) => {
    const r = new Uint8Array(RECORD);
    const dv = new DataView(r.buffer);
    dv.setUint32(0, opt, true);
    dv.setUint32(4, offset, true);
    dv.setUint32(8, size, true);
    for (let c = 0; c < name.length && c < 15; c++) r[12 + c] = name.charCodeAt(c) & 127;
    out.set(encrypt(r), i * RECORD);
  };
  record(0, 0, n, 0, '');
  let offset = RECORD * (n + 1);
  items.forEach((it, i) => {
    if (it.name.length > 15) throw new Error(`GLB item name too long: ${it.name}`);
    record(i + 1, it.opt === 1 ? 1 : 0, offset, blobs[i].length, it.name);
    out.set(blobs[i], offset);
    offset += blobs[i].length;
  });
  return out;
}
