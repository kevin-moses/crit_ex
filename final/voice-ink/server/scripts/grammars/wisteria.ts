import type { Segment } from '../../src/render/vines.ts';
import { add, BOX, coverBorn, frameBorn, type Grammar, leafAfter, rng } from './shared.ts';

type Rng = () => number;

function raceme(random: Rng, vines: Segment[], x: number, y: number, parent: number): void {
  const total = 85 + random() * 25, framed = 8 + random() * 8;
  const start = random() * 0.5, psi = random() * 6.28;
  let side = random() < 0.5 ? 1 : -1;
  let px = x, py = y;
  for (let k = 1; k * 3 <= total && py + 3 <= BOX.bottom - 3; k++) {
    const depth = k * 3;
    const nx = x + 1.2 * Math.sin(k / 2.5 + psi), ny = py + 3;
    const over = depth > framed;
    const born = over
      ? coverBorn(start + (1 - start) * (depth - framed) / (total - framed))
      : frameBorn(0.3 + 0.7 * depth / framed);
    parent = add(vines, { kind: 'stem', x0: px, y0: py, x1: nx, y1: ny, parent, born, over, maxWidth: 1 });
    px = nx;
    py = ny;
    if (k % 2 === 0) {
      side = -side;
      leafAfter(vines, parent, px + 3 * side, py, k % 4 === 0 ? 'blossom' : 'oval');
    }
  }
  leafAfter(vines, parent, px, py + 2, 'bud');
}

function grow(seed: number): readonly Segment[] {
  const random = rng(seed);
  const vines: Segment[] = [];
  const phase = random() * 6.28;
  const rail = (x: number, twist: 1 | -1) => 10 + twist * 1.5 * Math.sin(x / 7 + phase);

  for (const [corner, end] of [[9, 147], [286, 148]]) {
    const dir = Math.sign(end - corner), span = Math.abs(end - corner);
    let strandA = -1;
    for (const [twist, maxWidth] of [[1, 3], [-1, 2]] as const) {
      let parent = -1, nextRaceme = 3 + random() * 5;
      for (let s = 3; s <= span; s += 3) {
        const x0 = corner + dir * (s - 3), x1 = corner + dir * s;
        parent = add(vines, {
          kind: 'stem', x0, y0: rail(x0, twist), x1, y1: rail(x1, twist), parent,
          born: frameBorn(0.12 * s / span), over: false, maxWidth,
        });
        if (twist === -1) continue;
        if (strandA < 0) strandA = parent;
        if (s >= nextRaceme) {
          nextRaceme = s + 5 + random() * 3;
          raceme(random, vines, x1, rail(x1, twist), parent);
        }
      }
    }

    // A side rail runs down from the corner to mid-height.
    let parent = strandA, y = rail(corner, 1), x = corner;
    for (let k = 1; y + 3 <= 64; k++) {
      const nx = corner + (random() - 0.5) * 2, ny = y + 3;
      parent = add(vines, {
        kind: 'stem', x0: x, y0: y, x1: nx, y1: ny, parent,
        born: frameBorn(0.12 + 0.5 * (ny - 10) / 54), over: false, maxWidth: 2,
      });
      x = nx;
      y = ny;
      if (k % 2 === 0) leafAfter(vines, parent, x + 3 * dir, y, 'oval');
    }
  }
  return vines;
}

export const wisteria: Grammar = {
  id: 'wisteria',
  name: 'Wisteria',
  look: 'A twisted rail along the top drops chains of flowers that lengthen into a curtain.',
  rules: [
    'Top → Rail(top left to middle) Rail(top right to middle), two strands twisted together',
    'Rail → Stem Raceme? Rail             a raceme every 5 to 8 px',
    'Side → Rail down each side to mid-height, with an Oval leaf every 6 px',
    'Raceme → Stem(3 px down, swaying) Flower? Raceme | Bud',
    'Flower → Blossom | Oval, alternating left and right',
    'A raceme hangs 8 to 16 px through iteration 12, then lengthens to 85 to 110 px',
  ],
  grow,
};
