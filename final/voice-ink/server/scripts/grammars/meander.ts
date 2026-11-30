import type { Segment } from '../../src/render/vines.ts';
import { add, BOX, coverBorn, frameBorn, type Grammar, IVY, leafAfter, rng } from './shared.ts';

type Point = [x: number, y: number];
type Tile = { c: number; r: number; ring: number; turn: number };

const T = 6;
const R = T / 2;
const LEAF_P = 0.3;
const COLS = Math.floor((BOX.right - BOX.left + 1) / T);
const ROWS = Math.floor((BOX.bottom - BOX.top + 1) / T);
const OX = BOX.left + Math.floor((BOX.right - BOX.left + 1 - COLS * T) / 2);
const OY = BOX.top + Math.floor((BOX.bottom - BOX.top + 1 - ROWS * T) / 2);
const MAX_RING = Math.floor((Math.min(COLS, ROWS) - 1) / 2);

// Tiles ring by ring from the edge inward, each ring clockwise from the bottom middle.
const ORDER: Tile[] = Array.from({ length: COLS * ROWS }, (_, i): Tile => {
  const c = i % COLS, r = Math.floor(i / COLS);
  const angle = Math.atan2(r + 0.5 - ROWS / 2, c + 0.5 - COLS / 2);
  return { c, r, ring: Math.min(c, r, COLS - 1 - c, ROWS - 1 - r), turn: (angle - Math.PI / 2 + 4 * Math.PI) % (2 * Math.PI) };
}).sort((a, b) => a.ring - b.ring || a.turn - b.turn);

function grow(seed: number): readonly Segment[] {
  const random = rng(seed);
  const vines: Segment[] = [];
  const ends = new Map<string, number>();
  const ringSize = new Map<number, number>();
  for (const tile of ORDER) ringSize.set(tile.ring, (ringSize.get(tile.ring) ?? 0) + 1);

  let ring = -1, index = 0;
  for (const tile of ORDER) {
    if (tile.ring !== ring) [ring, index] = [tile.ring, 0];
    const u = index++ / ringSize.get(ring)!;
    const over = ring >= 2;
    const born = over ? coverBorn((ring - 2 + u) / (MAX_RING - 1)) : frameBorn((ring + u) / 2);

    const x = OX + tile.c * T, y = OY + tile.r * T;
    const top: Point = [x + R, y], bottom: Point = [x + R, y + T], left: Point = [x, y + R], right: Point = [x + T, y + R];
    const arcs: [Point, Point, Point][] = random() < 0.5
      ? [[top, left, [x, y]], [bottom, right, [x + T, y + T]]]
      : [[top, right, [x + T, y]], [bottom, left, [x, y + T]]];

    for (let [p, q, [cx, cy]] of arcs) {
      let parent = ends.get(`${p}`) ?? -1;
      if (parent < 0 && ends.has(`${q}`)) [p, q, parent] = [q, p, ends.get(`${q}`)!];
      const from = Math.atan2(p[1] - cy, p[0] - cx);
      const sweep = Math.atan2(Math.sin(Math.atan2(q[1] - cy, q[0] - cx) - from), Math.cos(Math.atan2(q[1] - cy, q[0] - cx) - from));
      const at = (i: number, r = R): Point => [cx + r * Math.cos(from + sweep * i / 3), cy + r * Math.sin(from + sweep * i / 3)];
      const stems = [0, 1, 2].map(i => parent = add(vines, {
        kind: 'stem', x0: at(i)[0], y0: at(i)[1], x1: at(i + 1)[0], y1: at(i + 1)[1],
        parent, born: Math.min(1, born + 0.002 * i), over, maxWidth: 1,
      }));
      ends.set(`${q}`, parent);
      if (random() < LEAF_P) leafAfter(vines, stems[1], ...at(1.5, R - 2), over ? IVY[Math.floor(random() * IVY.length)] : 'oval');
    }
  }
  return vines;
}

export const meander: Grammar = {
  id: 'meander',
  name: 'Meander',
  look: 'Quarter-circle arcs on a hidden grid join into winding vines that grow in from the edges.',
  definition: {
    kind: 'parametric grammar',
    lines: [
      'axiom: Panel',
      'Panel → Tile for every cell of a 6 px grid that fits the 283 × 115 box, centred',
      'Tile → Arc(top, left) Arc(bottom, right)     p = 1/2',
      'Tile → Arc(top, right) Arc(bottom, left)     p = 1/2',
      'Arc(p, q) → Stem Stem Stem, a quarter circle of radius 3 about the tile corner between p and q, in three 30° steps',
      'Arc(p, q) → Arc leaf: at the middle of the arc, 1 px inside, with p = 0.3. An oval in the frame and a random ivy leaf in the cover',
      'join: an Arc that starts where an earlier Arc ended continues that vine. If only its far end is taken, it is traced in reverse',
      'order: tiles go ring by ring from the edge inward, each ring clockwise from the bottom middle',
      'frame: rings 0 and 1, through iteration 12. cover: ring 2 inward, after it',
    ],
  },
  grow,
};
