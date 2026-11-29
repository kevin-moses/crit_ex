import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { PANEL } from '../src/domain.ts';
import { inkAt } from './pixels.ts';
import { previewCards } from '../scripts/preview.ts';
import { bitsToPng, FONT, layoutCard, packMono, renderFrame } from '../src/render/frame.ts';
import { DRAFT_FOOTER } from '../src/screen.ts';

const cards = previewCards();
const ctx = createCanvas(296, 128).getContext('2d');

test('packed bits start at the high bit of each padded row', () => {
  const rgba = new Uint8ClampedArray(10 * 2 * 4).fill(255);
  rgba.fill(0, 0, 3);
  rgba.fill(0, 19 * 4, 19 * 4 + 3);
  assert.deepEqual([...packMono(rgba, 10, 2)], [0x80, 0, 0, 0x40]);
});

const cases = [
  ['idle', 'text', 20, 2], ['group', 'text', 20, 2], ['hi', 'text', 20, 1], ['miss', 'text', 20, 2],
  ['onway', 'text', 20, 2], ['milk', 'text', 20, 2], ['rain', 'text', 20, 3],
  ['landed', 'text', 20, 4], ['house', 'text', 20, 3], ['bakery', 'text', 16, 5],
  ['ramble', 'text', 14, 7], ['huge', 'cut', 14, 7], ['longword', 'text', 20, 3],
  ['error', 'text', 20, 2],
] as const;

for (const [name, fit, size, count] of cases) {
  test(`layout, ink and margins for ${name}`, () => {
    const card = cards.get(name)!;
    const layout = layoutCard(ctx, card.text);
    assert.deepEqual([layout.fit, layout.size, layout.lines.length], [fit, size, count]);
    if (fit === 'cut') assert.match(layout.lines.at(-1)!, /…$/);
    const bits = renderFrame(card);
    assert.equal(bits.length, 4736);
    assert.deepEqual(bits, renderFrame(card));
    for (let y = 0; y < 128; y++) {
      for (let x = 0; x < 296; x++) {
        if (x < 6 || x >= 290 || y < 6 || y >= 122) assert.equal(inkAt(bits, x, y), false);
      }
    }
  });
}

test('a draft keeps the whole confirmation hint on one line below the note', () => {
  ctx.font = `14px ${FONT}`;
  assert.ok(ctx.measureText(DRAFT_FOOTER).width <= 284);
  for (const [name, fit, size, count] of [['draft', 'text', 20, 2], ['draft-ramble', 'cut', 14, 6]] as const) {
    const card = cards.get(name)!;
    const layout = layoutCard(ctx, card.text, 98);
    assert.deepEqual([layout.fit, layout.size, layout.lines.length], [fit, size, count], name);
    const bits = renderFrame({ ...card, growth: { ...card.growth, iteration: 0 } });
    const hint = createCanvas(296, 128).getContext('2d');
    hint.fillStyle = '#fff';
    hint.fillRect(0, 0, 296, 128);
    hint.font = `14px ${FONT}`;
    hint.fillStyle = '#000';
    hint.textBaseline = 'top';
    hint.fillText(DRAFT_FOOTER, 6 + Math.floor((284 - Math.ceil(hint.measureText(DRAFT_FOOTER).width)) / 2), 106);
    const expected = packMono(hint.getImageData(0, 0, 296, 128).data, 296, 128);
    for (let y = 104; y < 122; y++) {
      for (let x = 0; x < 296; x++) assert.equal(inkAt(bits, x, y), inkAt(expected, x, y), `${name} hint at ${x},${y}`);
    }
    const inkRows = (from: number, to: number) => {
      let rows = 0;
      for (let y = from; y < to; y++) if (Array.from({ length: 296 }, (_, x) => inkAt(bits, x, y)).some(Boolean)) rows++;
      return rows;
    };
    assert.ok(inkRows(106, 122) >= 6, `${name} footer`);
    assert.equal(inkRows(122, 128), 0, name);
    assert.equal(inkRows(0, 6), 0, name);
  }
});

test('PNG pixels match the bytes on the wire', async () => {
  const bits = renderFrame(cards.get('miss')!);
  ctx.drawImage(await loadImage(bitsToPng(bits)), 0, 0);
  const pixels = ctx.getImageData(0, 0, 296, 128).data;
  for (let i = 0; i < 296 * 128; i++) {
    assert.equal(pixels[i * 4], bits[i >> 3] & (128 >> (i % 8)) ? 0 : 255);
  }
});

test('the vines leave three clear pixels around every preview note at iteration 12', () => {
  for (const [name, card] of cards) {
    const note = renderFrame({ ...card, growth: { ...card.growth, iteration: 0 } });
    const framed = renderFrame({ ...card, growth: { ...card.growth, iteration: 12 } });
    for (let y = 0; y < PANEL.height; y++) {
      for (let x = 0; x < PANEL.width; x++) {
        if (inkAt(note, x, y)) {
          assert.ok(inkAt(framed, x, y), name);
        } else if (inkAt(framed, x, y)) {
          for (let dy = -3; dy <= 3; dy++) {
            for (let dx = -3; dx <= 3; dx++) assert.equal(inkAt(note, x + dx, y + dy), false, name);
          }
        }
      }
    }
  }
});

test('foreground vines replace at least a fifth of the text pixels with white on every preview note', () => {
  for (const [name, card] of cards) {
    const note = renderFrame({ ...card, growth: { ...card.growth, iteration: 0 } });
    const buried = renderFrame({ ...card, growth: { ...card.growth, iteration: 30 } });
    let textPixels = 0, white = 0;
    for (let y = 0; y < PANEL.height; y++) {
      for (let x = 0; x < PANEL.width; x++) {
        if (!inkAt(note, x, y)) continue;
        textPixels++;
        if (!inkAt(buried, x, y)) white++;
      }
    }
    assert.ok(white / textPixels >= 0.2, name);
  }
});
