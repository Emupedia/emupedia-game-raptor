#!/usr/bin/env node
// Reads Raptor .GLB archives (read-only): list items, extract one.
//
//   node wasm/tools/glb.mjs <FILE000x.GLB> list [name-filter]
//   node wasm/tools/glb.mjs <FILE000x.GLB> get <item-name|index> <out-file>
//
// Format (GFX/GLBAPI.C): a table of 28-byte KEYFILE records {opt, offset,
// filesize, name[16]}, each encrypted on its own with the "32768GLB" stream
// cipher (seed 0x19); record 0's offset field is the item count.  Item data
// is encrypted the same way when opt == 1.  Development aid for the audio
// work, not used by the game or the browser build.

import fs from 'node:fs';

const SERIAL = '32768GLB';
const SEED = 0x19;

export function decrypt(buf) {
  const out = Buffer.from(buf);
  let kidx = SEED % SERIAL.length;
  let prev = SERIAL.charCodeAt(kidx);
  for (let i = 0; i < out.length; i++) {
    const c = out[i];
    out[i] = (c - SERIAL.charCodeAt(kidx) - prev) & 255;
    prev = c;
    if (++kidx >= SERIAL.length) kidx = 0;
  }
  return out;
}

export function readGlb(file) {
  const data = fs.readFileSync(file);
  const rec = (i) => {
    const r = decrypt(data.subarray(i * 28, i * 28 + 28));
    const nul = r.indexOf(0, 12);
    return {
      opt: r.readUInt32LE(0), offset: r.readUInt32LE(4), size: r.readUInt32LE(8),
      name: r.toString('latin1', 12, nul < 0 ? 28 : nul),
    };
  };
  const count = rec(0).offset;
  const items = [];
  for (let i = 1; i <= count; i++) items.push({ index: i - 1, ...rec(i) });
  const read = (it) => {
    const raw = data.subarray(it.offset, it.offset + it.size);
    return it.opt === 1 ? decrypt(raw) : Buffer.from(raw);
  };
  return { items, read };
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  const [file, cmd, a, b] = process.argv.slice(2);
  if (!file || !cmd) {
    console.error('usage: glb.mjs <file.GLB> list [filter] | get <name|index> <out>');
    process.exit(2);
  }
  const { items, read } = readGlb(file);
  if (cmd === 'list') {
    for (const it of items) if (!a || it.name.toLowerCase().includes(a.toLowerCase())) console.log(`${String(it.index).padStart(4)}  ${String(it.size).padStart(8)}  ${it.opt}  ${it.name}`);
  } else if (cmd === 'get') {
    const it = items.find((x) => x.name === a || String(x.index) === a);
    if (!it) { console.error('no such item'); process.exit(1); }
    fs.writeFileSync(b, read(it));
    console.log(`wrote ${b} (${it.size} bytes, ${it.name})`);
  }
}
