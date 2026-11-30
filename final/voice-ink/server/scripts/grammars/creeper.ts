import type { Segment } from '../../src/render/vines.ts';
import { add, BOX, coverBorn, frameBorn, type Grammar, inside, IVY, leafAfter, rng } from './shared.ts';

type Node = { x: number; y: number; seg: number; chain: number };
type Point = { x: number; y: number };

const KILL = 3;
const STEP = 2.5;
const CELL = 24;
const JITTER = 0.9;
const FRAME_ATTRACTORS = 260;
const COVER_ATTRACTORS = 1500;

const edgeDistance = (p: Point) => Math.min(p.x - BOX.left, BOX.right - p.x, p.y - BOX.top, BOX.bottom - p.y);
const cellKey = (x: number, y: number) => Math.floor(x / CELL) * 64 + Math.floor(y / CELL);

function grow(seed: number): readonly Segment[] {
  const random = rng(seed);
  const vines: Segment[] = [];
  const nodes: Node[] = [[9, 9], [286, 9], [9, 118], [286, 118], [147, 9], [147, 118]]
    .map(([x, y]) => ({ x, y, seg: -1, chain: 0 }));
  const grid = new Map<number, Node[]>();
  const occupied = new Set<string>();
  const place = (node: Node) => {
    nodes.push(node);
    const key = cellKey(node.x, node.y);
    grid.set(key, [...grid.get(key) ?? [], node]);
    occupied.add(`${Math.round(node.x)},${Math.round(node.y)}`);
  };
  for (const node of nodes.splice(0)) place(node);

  function nearest(p: Point, radius: number): Node | undefined {
    let best: Node | undefined, bestD = radius * radius;
    const cx = Math.floor(p.x / CELL), cy = Math.floor(p.y / CELL);
    for (let gx = cx - 1; gx <= cx + 1; gx++) {
      for (let gy = cy - 1; gy <= cy + 1; gy++) {
        for (const n of grid.get(gx * 64 + gy) ?? []) {
          const d = (n.x - p.x) ** 2 + (n.y - p.y) ** 2;
          if (d < bestD) { bestD = d; best = n; }
        }
      }
    }
    return best;
  }

  function sample(count: number, keep: (p: Point) => boolean): Point[] {
    const points: Point[] = [];
    while (points.length < count) {
      const p = { x: BOX.left + random() * (BOX.right - BOX.left), y: BOX.top + random() * (BOX.bottom - BOX.top) };
      if (keep(p)) points.push(p);
    }
    return points;
  }

  function phase(attractors: Point[], radius: number, cover: boolean): void {
    const first = vines.length;
    const steps: number[] = [];
    let step = 0;
    for (; step < 400 && attractors.length; step++) {
      const pull = new Map<Node, Point>();
      for (const a of attractors) {
        const n = nearest(a, radius);
        if (!n) continue;
        const d = Math.hypot(a.x - n.x, a.y - n.y) || 1;
        const sum = pull.get(n) ?? { x: 0, y: 0 };
        pull.set(n, { x: sum.x + (a.x - n.x) / d, y: sum.y + (a.y - n.y) / d });
      }
      const added: Node[] = [];
      for (const [node, sum] of pull) {
        // Jitter the unit pull, not the raw sum, or dense attractors grow ruler-straight combs.
        const pull = Math.hypot(sum.x, sum.y) || 1;
        const jx = sum.x / pull + (random() - 0.5) * JITTER, jy = sum.y / pull + (random() - 0.5) * JITTER;
        const length = Math.hypot(jx, jy) || 1;
        const dx = jx / length, dy = jy / length;
        const p = { x: node.x + STEP * dx, y: node.y + STEP * dy };
        if (!inside(p.x, p.y, 2) || occupied.has(`${Math.round(p.x)},${Math.round(p.y)}`)) continue;
        const seg = add(vines, {
          kind: 'stem', x0: node.x, y0: node.y, x1: p.x, y1: p.y, parent: node.seg,
          born: 0, over: cover, maxWidth: cover ? 1 : 2,
        });
        steps[seg - first] = step + 1;
        const next = { ...p, seg, chain: node.chain + 1 };
        added.push(next);
        if (next.chain % 2 === 0) {
          const side = next.chain % 4 === 0 ? 1 : -1;
          const x = p.x - dy * 3 * side, y = p.y + dx * 3 * side;
          if (cover || inside(x, y, 3)) leafAfter(vines, seg, x, y, cover ? IVY[Math.floor(random() * 3)] : 'bud');
        }
      }
      if (!added.length) break;
      for (const n of added) place(n);
      attractors = attractors.filter(a => !added.some(n => (n.x - a.x) ** 2 + (n.y - a.y) ** 2 < KILL * KILL));
    }
    const born = cover ? coverBorn : frameBorn;
    for (let i = first; i < vines.length; i++) {
      const piece = vines[i];
      vines[i] = piece.kind === 'stem'
        ? { ...piece, born: born(steps[i - first] / step) }
        : { ...piece, born: Math.min(1, vines[piece.parent].born + 0.004) };
    }
  }

  phase(sample(FRAME_ATTRACTORS, p => edgeDistance(p) >= 3 && edgeDistance(p) <= 16), 20, false);
  phase(sample(COVER_ATTRACTORS, p => edgeDistance(p) >= 3 && !nearest(p, KILL)), 24, true);
  return vines;
}

export const creeper: Grammar = {
  id: 'creeper',
  name: 'Creeper',
  look: 'Stems branch toward open space, so the vines fill the panel evenly like a creeper on a wall.',
  definition: {
    kind: 'space colonization',
    lines: [
      'Not an L-system. Growth is driven by random attractor points, not by rewriting a string.',
      'state: nodes (x, y, chain length), attractors (x, y)',
      'start nodes: (9,9) (286,9) (9,118) (286,118) (147,9) (147,118), chain 0',
      'phase 1 (frame, through iteration 12): 260 attractors, uniform in the panel, kept if 3 to 16 px from the edge',
      'phase 2 (cover, after iteration 12): 1500 attractors, uniform, kept if at least 3 px from the edge and 3 px from any node',
      'step: each attractor within R of its nearest node pulls on it. R = 20 px in phase 1 and 24 px in phase 2',
      'growth: for each pulled node, d = unit sum of its attractors plus uniform jitter of ±0.45 per axis, then renormalized',
      'node → node, stem of 2.5 px along d, unless outside the 2 px inset or on an occupied pixel',
      'kill: an attractor within 3 px of a new node is removed',
      'stop: no node can grow, no attractors remain, or 400 steps',
      'leaf: every 2nd node of a chain, alternating sides at 3 px. A bud in phase 1 and a random ivy leaf in phase 2',
      'born: the growth step divided by the steps in the phase, mapped to the phase’s share of the 30 iterations',
    ],
  },
  grow,
};
