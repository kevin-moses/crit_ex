import test from 'node:test';
import assert from 'node:assert/strict';
import { CREEP, drawText, parseBdf, textWidth } from '../src/render/text.ts';
import { inkAt } from './pixels.ts';

const PANEL_BOX = { x: 0, y: 0, w: 296, h: 128 };

test('BDF rows decode from the high bit and sit on the baseline', () => {
  const font = parseBdf(`STARTFONT 2.1
FONT_ASCENT 3
FONT_DESCENT 1
STARTCHAR L
ENCODING 76
DWIDTH 4 0
BBX 3 3 0 0
BITMAP
80
80
E0
ENDCHAR
STARTCHAR unencoded
ENCODING -1
DWIDTH 4 0
BBX 1 1 0 0
BITMAP
80
ENDCHAR
ENDFONT`);
  assert.deepEqual([font.ascent, font.descent, [...font.glyphs.keys()]], [3, 1, [76]]);
  assert.deepEqual(font.glyphs.get(76), { advance: 4, width: 3, x: 0, top: 3, rows: [0b100, 0b100, 0b111] });
});

test('Creep has a glyph for every printable ASCII character and the ellipsis', () => {
  for (let code = 0x20; code <= 0x7e; code++) assert.ok(CREEP.glyphs.has(code), String.fromCharCode(code));
  assert.ok(CREEP.glyphs.has(0x2026));
});

test('double size copies each pixel into a 2 by 2 block', () => {
  const one = new Uint8Array(4736), two = new Uint8Array(4736);
  drawText(one, 'Ag', 10, 10, 1, PANEL_BOX);
  drawText(two, 'Ag', 20, 20, 2, PANEL_BOX);
  let ink = 0;
  for (let y = 0; y < 60; y++) {
    for (let x = 0; x < 60; x++) {
      if (inkAt(one, x, y)) ink++;
      assert.equal(inkAt(two, x, y), inkAt(one, Math.floor(x / 2), Math.floor(y / 2)), `${x},${y}`);
    }
  }
  assert.ok(ink > 10);
  assert.equal(textWidth('Ag', 2), 2 * textWidth('Ag', 1));
});

test('text stops at the clip box', () => {
  const bits = new Uint8Array(4736);
  drawText(bits, 'WWWW', 0, 0, 2, { x: 6, y: 6, w: 20, h: 10 });
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 296; x++) if (x < 6 || x >= 26 || y < 6 || y >= 16) assert.equal(inkAt(bits, x, y), false);
  }
});
