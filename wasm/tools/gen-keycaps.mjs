#!/usr/bin/env node
// Makes web/keys/keypad-plus-short.svg for the "How to play" view: the "+" key of the number pad as a key one unit tall.
//
//   node wasm/tools/gen-keycaps.mjs
//
// The keyboard set of ssf2hd (web/keys/) has every other key of the number pad as it is on a real one (keypad-0.svg to keypad-9.svg with their second names under them, Home, End, PgUp ...,
// keypad-period, -minus, -asterix, -slash, num-lock), but its "+" (keypad-plus.svg) is the tall key of a real pad, two units high and half as wide, with a small sign at the top, which the
// page's rows of keys (all one unit high) would draw as a thin sliver.  This makes the "+" one unit high from the "-" of the same set (keypad-minus.svg, the same key with the same label
// position and size as the "*" and the "/"): the very same cap, with the sign changed.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const keys = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'keys');
const template = fs.readFileSync(path.join(keys, 'keypad-minus.svg'), 'utf8');

// the label of keypad-minus.svg is one <tspan> holding an en dash
const sign = /(<tspan id="tspan5285"[^>]*>)–(<\/tspan>)/;
if (!sign.test(template)) throw new Error('keypad-minus.svg has no sign to replace');
fs.writeFileSync(path.join(keys, 'keypad-plus-short.svg'), template.replace(sign, '$1+$2'));
console.log(`wrote keypad-plus-short.svg to ${keys}`);
