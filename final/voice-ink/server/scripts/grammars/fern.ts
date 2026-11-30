import type { Segment } from '../../src/render/vines.ts';
import { add, BOX, coverBorn, frameBorn, type Grammar, inside, IVY, rng } from './shared.ts';
import { describe, expand, type LSystem } from './lsystem.ts';

// The Barnsley fern, exactly as given: axiom -X, and it is deterministic, so every frond has the same shape.
export const FERN: LSystem = {
  variables: ['X', 'F'],
  constants: ['+', '-', '[', ']'],
  axiom: '-X',
  productions: [
    { from: 'X', to: 'F+[[X]-X]-F[-FX]+X' },
    { from: 'F', to: 'FF' },
  ],
  angle: 25,
};
const GENERATIONS = 4;
const FRAME_REACH = 22;
const SPACING = 34;
const LEAF_P = 0.5;

type Turtle = { x: number; y: number; heading: number; parent: number; d: number };

// One frond: the turtle walks the word, and each F becomes a stem. `lean` is +1 to curl right and -1 to curl left.
function frond(random: () => number, vines: Segment[], root: Turtle, lean: 1 | -1, step: number): void {
  const word = expand(FERN, GENERATIONS);
  const delta = FERN.angle * Math.PI / 180 * lean;
  const start = random() * 0.3;
  const first = vines.length;
  const distance: number[] = [];
  let dMax = FRAME_REACH + 1;
  const stack: Turtle[] = [];
  let t = { ...root };

  for (let i = 0; i < word.length; i++) {
    const c = word[i];
    if (c === '+') t.heading -= delta;
    else if (c === '-') t.heading += delta;
    else if (c === '[') stack.push({ ...t });
    else if (c === ']') t = stack.pop()!;
    else if (c === 'F') {
      const x = t.x + Math.cos(t.heading) * step, y = t.y + Math.sin(t.heading) * step;
      if (!inside(x, y, 2)) {
        // Drop the rest of this branch, up to its closing bracket.
        for (let open = 0; i + 1 < word.length; i++) {
          const next = word[i + 1];
          if (next === '[') open++;
          else if (next === ']' && open-- === 0) break;
        }
        continue;
      }
      const d = t.d + step;
      t.parent = add(vines, {
        kind: 'stem', x0: t.x, y0: t.y, x1: x, y1: y, parent: t.parent,
        born: 0, over: d > FRAME_REACH, maxWidth: stack.length ? 1 : 2,
      });
      distance[t.parent - first] = d;
      dMax = Math.max(dMax, d);
      Object.assign(t, { x, y, d });
    } else if (c === 'X' && t.parent >= first) {
      const grown = t.d > FRAME_REACH;
      // Past the frame most tips stay bare, so the frond's branching still shows through the cover.
      if (grown && random() >= LEAF_P) continue;
      const glyph = grown ? IVY[Math.floor(random() * IVY.length)] : 'bud';
      const x = t.x + Math.cos(t.heading) * 2, y = t.y + Math.sin(t.heading) * 2;
      if (grown || inside(x, y, 3)) add(vines, { kind: 'leaf', x, y, glyph, parent: t.parent, born: 0, over: false });
    }
  }

  for (let i = first; i < vines.length; i++) {
    const piece = vines[i];
    if (piece.kind === 'leaf') {
      vines[i] = { ...piece, born: Math.min(1, vines[piece.parent].born + 0.004), over: vines[piece.parent].over };
      continue;
    }
    const d = distance[i - first];
    vines[i] = {
      ...piece,
      born: d <= FRAME_REACH
        ? frameBorn(0.02 + 0.98 * (d / FRAME_REACH) ** 3)
        : coverBorn(start + (1 - start) * (d - FRAME_REACH) / (dMax - FRAME_REACH)),
    };
  }
}

function grow(seed: number): readonly Segment[] {
  const random = rng(seed);
  const vines: Segment[] = [];
  for (const edge of ['bottom', 'top'] as const) {
    const up = edge === 'bottom';
    for (let x = BOX.left + 8 + random() * 10; x < BOX.right - 8; x += SPACING * (0.8 + random() * 0.4)) {
      // Fronds curl toward the middle of the panel.
      const lean = (x < 148) === up ? 1 : -1;
      const step = 2.3 + random() * 0.4;
      const y = up ? BOX.bottom - 3 : BOX.top + 3;
      frond(random, vines, { x, y, heading: up ? -Math.PI / 2 : Math.PI / 2, parent: -1, d: 0 }, lean, step);
    }
  }
  return vines;
}

export const fern: Grammar = {
  id: 'fern',
  name: 'Fern',
  look: 'Barnsley ferns curl up from the bottom edge and hang from the top edge, then spread over the note.',
  definition: {
    kind: 'L-system',
    lines: [
      ...describe(FERN, GENERATIONS),
      'turtle: F draws a stem of 2.3 to 2.7 px, + turns anticlockwise, - turns clockwise, [ pushes and ] pops the pose',
      'deterministic: no probabilities, so every frond has the same shape. A seed picks only where fronds stand and how large',
      'start: a frond every 27 to 41 px along the bottom edge, pointing up, and along the top edge, pointing down',
      'lean: the axiom begins with -, a 25° right turn. Fronds mirror the turns so that they curl toward the middle',
      'X at the end of a branch: a bud if the branch is within 22 px of its root, otherwise, with p = 0.5, a random ivy leaf (heart, diamond or oval)',
      'clipping: a stem that would leave the panel drops the rest of its branch',
      'frame: stems within 22 px of a root, through iteration 12. cover: the rest of each frond, after it',
    ],
  },
  grow,
};
