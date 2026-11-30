import { PANEL } from '../../src/domain.ts';
import type { Segment } from '../../src/render/vines.ts';
import { add, coverBorn, frameBorn, type Grammar, inside, leafAfter, rng } from './shared.ts';

type Pose = { x: number; y: number; heading: number };
type Coil = { step: number; k0: number; dk: number; maxSteps: number; turnLimit: number };

const MIDLINE = 150;
const SMALL: Coil = { step: 2, k0: 0.06, dk: 0.025, maxSteps: 14, turnLimit: 1.75 * Math.PI };
const LARGE: Coil = { step: 2.5, k0: 0.012, dk: 0.0035, maxSteps: 70, turnLimit: 3 * Math.PI };
const CHILD: Coil = { ...LARGE, k0: 2 * LARGE.k0, dk: 2 * LARGE.dk, maxSteps: 30 };
const ANCHORS = 7;

// Bottom middle, left along the bottom, round the corners, up the left side, right along the top.
const SPINE: [x: number, y: number][] = (() => {
  const points: [number, number][] = [];
  const line = (ax: number, ay: number, bx: number, by: number) => {
    const n = Math.ceil(Math.hypot(bx - ax, by - ay));
    for (let i = 0; i < n; i++) points.push([ax + (bx - ax) * i / n, ay + (by - ay) * i / n]);
  };
  const arc = (cx: number, cy: number, from: number, to: number) => {
    const n = Math.ceil(Math.abs(to - from) * 12);
    for (let i = 0; i < n; i++) points.push([cx + 12 * Math.cos(from + (to - from) * i / n), cy + 12 * Math.sin(from + (to - from) * i / n)]);
  };
  line(147, 119, 21, 119);
  arc(21, 107, Math.PI / 2, Math.PI);
  line(9, 107, 9, 20);
  arc(21, 20, Math.PI, 1.5 * Math.PI);
  line(21, 8, 147, 8);
  points.push([147, 8]);
  return points;
})();

function* walk(start: Pose, sign: number, coil: Coil, inset: number): Generator<Pose & { k: number; from: Pose }> {
  let { x, y, heading } = start, turned = 0;
  for (let k = 0; k < coil.maxSteps && turned < coil.turnLimit; k++) {
    const nx = x + Math.cos(heading) * coil.step, ny = y + Math.sin(heading) * coil.step;
    if (!inside(nx, ny, inset) || nx > MIDLINE) return;
    const from = { x, y, heading };
    const turn = (coil.k0 + k * coil.dk) * coil.step;
    heading += sign * turn;
    turned += turn;
    x = nx;
    y = ny;
    yield { k, x, y, heading, from };
  }
}

const offset = (p: Pose, angle: number, r: number) => [p.x + Math.cos(angle) * r, p.y + Math.sin(angle) * r] as const;

function grow(seed: number): readonly Segment[] {
  const random = rng(seed);
  const vines: Segment[] = [];
  const spine: (Pose & { seg: number; born: number })[] = [];

  let parent = -1;
  for (let i = 3; i < SPINE.length; i += 3) {
    const [x0, y0] = SPINE[i - 3], [x, y] = SPINE[i];
    const born = frameBorn(0.15 * i / SPINE.length);
    parent = add(vines, { kind: 'stem', x0, y0, x1: x, y1: y, parent, born, maxWidth: 3, over: false });
    // The spine runs anticlockwise on screen, so its inward normal is the tangent turned a quarter left.
    spine.push({ x, y, heading: Math.atan2(x - x0, -(y - y0)), seg: parent, born });
  }
  const [x0, y0] = SPINE[spine.length * 3], [x1, y1] = SPINE[SPINE.length - 1];
  add(vines, { kind: 'stem', x0, y0, x1, y1, parent, born: frameBorn(0.15), maxWidth: 3, over: false });

  let flip = 1;
  for (let s = 6 + Math.floor(random() * 3); s < spine.length; s += 6 + Math.floor(random() * 3)) {
    const at = spine[s];
    flip = -flip;
    let stem = at.seg, end: Pose = at;
    for (const p of walk({ ...at, heading: at.heading + 0.7 * flip }, -flip, SMALL, 2)) {
      const born = at.born + (frameBorn(1) - at.born) * (p.k + 1) / SMALL.maxSteps;
      stem = add(vines, { kind: 'stem', x0: p.from.x, y0: p.from.y, x1: p.x, y1: p.y, parent: stem, born, maxWidth: 1, over: false });
      end = p;
      const [hx, hy] = offset(p, p.heading + flip * Math.PI / 2, 3);
      if (p.k === 4 && inside(hx, hy, 3)) leafAfter(vines, stem, hx, hy, 'heart');
    }
    if (stem !== at.seg && inside(end.x, end.y, 3)) leafAfter(vines, stem, end.x, end.y, 'bud');
  }

  function large(start: Pose, sign: number, coil: Coil, parent: number, from: number, depth: number): void {
    let stem = parent, end: Pose | undefined;
    for (const p of walk(start, sign, coil, 2)) {
      const t = from + (1 - from) * (p.k + 1) / coil.maxSteps;
      stem = add(vines, {
        kind: 'stem', x0: p.from.x, y0: p.from.y, x1: p.x, y1: p.y, parent: stem,
        born: coverBorn(t), maxWidth: depth ? 1 : 2, over: true,
      });
      end = p;
      const outer = p.heading - sign * Math.PI / 2;
      if (p.k % 3 === 2) leafAfter(vines, stem, ...offset(p, p.heading + (p.k % 6 === 2 ? 1 : -1) * Math.PI / 2, 3), 'diamond');
      if (p.k % 12 === 0 && p.k > 0 && depth < 2) large({ ...p, heading: outer + sign * 0.9 }, -sign, CHILD, stem, t, depth + 1);
    }
    if (end) leafAfter(vines, stem, end.x, end.y, 'heart');
  }

  for (let a = 0; a < ANCHORS; a++) {
    const at = spine[Math.floor((a + 0.5) * spine.length / ANCHORS)];
    const lean = random() < 0.5 ? 0.5 : -0.5;
    large({ ...at, heading: at.heading + lean }, lean > 0 ? -1 : 1, LARGE, at.seg, random() * 0.4, 0);
  }

  const n = vines.length;
  for (let i = 0; i < n; i++) {
    const piece = vines[i];
    const mirror = (x: number) => PANEL.width - 1 - x;
    const parent = piece.parent < 0 ? -1 : piece.parent + n;
    vines.push(piece.kind === 'stem'
      ? { ...piece, parent, x0: mirror(piece.x0), x1: mirror(piece.x1) }
      : { ...piece, parent, x: mirror(piece.x) });
  }
  return vines;
}

export const scrollwork: Grammar = {
  id: 'scrollwork',
  name: 'Scrollwork',
  look: 'Mirror-image curls line the edges, then large spirals sweep across the note.',
  definition: {
    kind: 'parametric grammar',
    lines: [
      'axiom: Panel',
      'Panel → Half Mirror(Half)     Mirror reflects x → 295 − x',
      'Half → Spine Anchor{7}',
      'Spine → Stem(3 px)* along a fixed path from (147,119) left to the corner, up the left side and right to (147,8), 3 px wide',
      '  corners are quarter circles of radius 12',
      'Spine, every 6 to 8 stems → Volute(SMALL, side alternating)',
      'Anchor(i) → Volute(LARGE, lean ±0.5 rad) at spine stem floor((i + 0.5) · n / 7), born at a random 0 to 0.4 of the cover phase',
      'Volute(coil) → Stem Stem ... : step s, turn per step (k0 + k · dk) · s, so the curvature rises each step',
      '  stops after maxSteps, after turning turnLimit radians, past x = 150 or outside the 2 px inset',
      '  SMALL: s = 2, k0 = 0.06, dk = 0.025, maxSteps 14, turnLimit 1.75π. Heart on step 4. Bud at the end',
      '  LARGE: s = 2.5, k0 = 0.012, dk = 0.0035, maxSteps 70, turnLimit 3π. Diamond every 3rd step, alternating sides. Heart at the end',
      '  CHILD: LARGE with k0 and dk doubled, maxSteps 30. Branches off a LARGE or CHILD volute every 12th step, up to depth 2',
      'frame: Spine and SMALL volutes, through iteration 12. cover: LARGE and CHILD volutes after it',
    ],
  },
  grow,
};
