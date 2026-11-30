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
  definition: {
    kind: 'parametric grammar',
    lines: [
      'axiom: Top',
      'Top → Rail(left, corner 9, to 147) Rail(right, corner 286, to 148)     each Rail also gets a Side',
      'Rail(corner, to) → two strands of Stem, 3 px apart in x, y = 10 ± 1.5 sin(x / 7 + φ), strand A 3 wide and strand B 2 wide',
      '  strand A: after each Stem, a Raceme at the first 3 to 8 px, then every 5 to 8 px',
      'Side(corner) → Stem(3 px down, x jittered ±1) repeated until y = 64; an oval leaf every 2nd stem, 3 px toward the middle',
      'Raceme(x, y) → Stem(3 px down, x = x0 + 1.2 sin(k / 2.5 + ψ)) Flower? Raceme | Bud',
      '  length L: 85 to 110 px. The first 8 to 16 px belong to the frame and the rest to the cover. Stops at y = 118',
      '  Flower on every 2nd stem: side alternates, 3 px off the stem. Blossom on every 4th stem, oval on the others',
      'Bud → bud glyph 2 px below the last stem',
      'parameters: φ ∈ [0, 2π) per seed, ψ ∈ [0, 2π) per raceme, L and the frame length per raceme, starting side ±1',
    ],
  },
  grow,
};
