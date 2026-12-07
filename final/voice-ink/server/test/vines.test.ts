import test from 'node:test';
import assert from 'node:assert/strict';
import { FRAME_BYTES, PANEL, type DeviceId } from '../src/domain.ts';
import { FULL, circleSeed } from '../src/growth.ts';
import { drawVines, growVines, type Rect } from '../src/render/vines.ts';
import { inkAt } from './pixels.ts';

function blankFrame(seed: number, iteration: number): Uint8Array {
  const bits = new Uint8Array(FRAME_BYTES);
  drawVines(bits, growVines(seed), iteration / FULL, []);
  return bits;
}

test('each iteration adds to the same vines', () => {
  for (const seed of [1, 2]) {
    assert.deepEqual(blankFrame(seed, 0), new Uint8Array(FRAME_BYTES));
    let previous = blankFrame(seed, 2);
    // The shoots already show at the top and bottom edges on the first day.
    let top = 0, bottom = 0;
    for (let y = 0; y < PANEL.height; y++) {
      for (let x = 0; x < PANEL.width; x++) {
        if (!inkAt(previous, x, y)) continue;
        if (y < 30) top++;
        if (y >= PANEL.height - 30) bottom++;
      }
    }
    assert.ok(top >= 20 && bottom >= 20);
    for (let iteration = 3; iteration <= FULL; iteration++) {
      const next = blankFrame(seed, iteration);
      assert.ok(previous.every((byte, i) => (byte & next[i]) === byte));
      previous = next;
    }
  }
  assert.deepEqual(growVines(7), growVines(7));
  assert.notDeepEqual(blankFrame(1, FULL), blankFrame(2, FULL));
});

test('full growth stays inside the six-pixel margin', () => {
  for (const seed of [1, 2, 123456789]) {
    const bits = blankFrame(seed, FULL);
    for (let y = 0; y < PANEL.height; y++) {
      for (let x = 0; x < PANEL.width; x++) {
        if (x < 6 || y < 6 || x >= PANEL.width - 6 || y >= PANEL.height - 6) {
          assert.equal(inkAt(bits, x, y), false);
        }
      }
    }
  }
});

test('the checkerboard note mostly reads at 4 and is mostly covered at 30', () => {
  const lines: Rect[] = [{ x: 6, y: 40, w: 228, h: 24 }, { x: 6, y: 64, w: 84, h: 24 }];
  const pixels: [number, number][] = [];
  const note = new Uint8Array(FRAME_BYTES);
  for (const line of lines) {
    for (let y = line.y; y < line.y + line.h; y++) {
      for (let x = line.x; x < line.x + line.w; x++) {
        pixels.push([x, y]);
        if ((x + y) % 2 === 0) note[y * 37 + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  for (const seed of [1, 2, circleSeed(['a', 'b'] as DeviceId[])]) {
    for (const iteration of [4, FULL]) {
      const frame = note.slice();
      drawVines(frame, growVines(seed), iteration / FULL, lines);
      const intact = pixels.filter(([x, y]) => {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (inkAt(note, x + dx, y + dy) !== inkAt(frame, x + dx, y + dy)) return false;
          }
        }
        return true;
      }).length;
      if (iteration === 4) assert.ok(intact >= pixels.length * 0.9);
      else assert.ok(intact <= pixels.length * 0.2);
    }
  }
});
