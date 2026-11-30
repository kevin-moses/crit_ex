import type { Segment } from '../../src/render/vines.ts';
import { describe, expand as rewrite, type LSystem } from './lsystem.ts';
import { add, coverBorn, frameBorn, type Grammar, inside, IVY, leafAfter, rng } from './shared.ts';

// The hedgerow L-system. Each sprig rewrites the axiom GENERATIONS times, and the sprig's own random numbers pick
// among the three X productions. ANGLE is the nominal turn. Each sprig draws its own turn from ANGLE ± ANGLE_SPREAD.
export const HEDGEROW: LSystem = {
  variables: ['X', 'F'],
  constants: ['+', '-', '[', ']'],
  axiom: 'X',
  productions: [
    { from: 'X', to: 'F[+X]F[-X]+X', p: 1 / 3 },
    { from: 'X', to: 'F[-X]F[+X]-X', p: 1 / 3 },
    { from: 'X', to: 'F[+X][-X]FX', p: 1 / 3 },
    { from: 'F', to: 'FF' },
  ],
  angle: 22,
};
const ANGLE_SPREAD = 4;
const GENERATIONS = 4;
const STEP = 1.8;
const FRAME_REACH = 22;

const expand = (random: () => number): string => rewrite(HEDGEROW, GENERATIONS, random);

type Turtle = { x: number; y: number; heading: number; parent: number; d: number };

function sprig(random: () => number, vines: Segment[], root: Turtle): void {
  const program = expand(random);
  const delta = (HEDGEROW.angle - ANGLE_SPREAD + random() * 2 * ANGLE_SPREAD) * Math.PI / 180;
  const start = random() * 0.35;
  const first = vines.length;
  const distance: number[] = [];
  let dMax = FRAME_REACH + 1;
  const stack: Turtle[] = [];
  let t = { ...root };

  for (let i = 0; i < program.length; i++) {
    const c = program[i];
    if (c === '+') t.heading -= delta;
    else if (c === '-') t.heading += delta;
    else if (c === '[') stack.push({ ...t });
    else if (c === ']') t = stack.pop()!;
    else if (c === 'F') {
      const x = t.x + Math.cos(t.heading) * STEP, y = t.y + Math.sin(t.heading) * STEP;
      if (!inside(x, y, 2)) {
        // Drop the rest of this branch, up to its closing bracket.
        for (let open = 0; i + 1 < program.length; i++) {
          const next = program[i + 1];
          if (next === '[') open++;
          else if (next === ']' && open-- === 0) break;
        }
        continue;
      }
      const d = t.d + STEP;
      t.parent = add(vines, {
        kind: 'stem', x0: t.x, y0: t.y, x1: x, y1: y, parent: t.parent,
        born: 0, over: d > FRAME_REACH, maxWidth: stack.length ? 1 : 2,
      });
      distance[t.parent - first] = d;
      dMax = Math.max(dMax, d);
      Object.assign(t, { x, y, d });
    } else if (c === 'X' && t.parent >= first) {
      const glyph = t.d > FRAME_REACH ? IVY[Math.floor(random() * IVY.length)] : 'bud';
      const x = t.x + Math.cos(t.heading) * 2, y = t.y + Math.sin(t.heading) * 2;
      if (t.d > FRAME_REACH || inside(x, y, 3)) add(vines, { kind: 'leaf', x, y, glyph, parent: t.parent, born: 0, over: false });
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
        ? frameBorn(0.15 + 0.85 * d / FRAME_REACH)
        : coverBorn(start + (1 - start) * (d - FRAME_REACH) / (dMax - FRAME_REACH)),
    };
  }
}

function grow(seed: number): readonly Segment[] {
  const random = rng(seed);
  const vines: Segment[] = [];
  const runners = [
    { from: 8, to: 287, y: 118, up: -1, phase: random() * 6.28 },
    { from: 287, to: 8, y: 9, up: 1, phase: random() * 6.28 },
  ];
  for (const runner of runners) {
    const dir = Math.sign(runner.to - runner.from);
    const length = Math.abs(runner.to - runner.from);
    const at = (x: number) => runner.y + Math.sin(x / 7 + runner.phase);
    let parent = -1, nextBud = 7 + random() * 5, nextSprig = 6 + random() * 8;
    for (let s = 3; s <= length; s += 3) {
      const x0 = runner.from + dir * (s - 3), x1 = runner.from + dir * s;
      const born = frameBorn(0.15 * s / length);
      parent = add(vines, { kind: 'stem', x0, y0: at(x0), x1, y1: at(x1), parent, born, maxWidth: 3, over: false });
      if (s >= nextBud) {
        nextBud = s + 7 + random() * 5;
        leafAfter(vines, parent, x1, at(x1) + 2 * runner.up, 'bud');
      }
      if (s >= nextSprig) {
        nextSprig = s + 14 + random() * 6;
        const heading = runner.up * Math.PI / 2 + (random() - 0.5) * 0.4;
        sprig(random, vines, { x: x1, y: at(x1), heading, parent, d: 0 });
      }
    }
  }
  return vines;
}

export const hedgerow: Grammar = {
  id: 'hedgerow',
  name: 'Hedgerow',
  look: 'Branching sprigs rise from the bottom edge and hang from the top edge like a hedge.',
  definition: {
    kind: 'L-system',
    lines: [
      ...describe(HEDGEROW, GENERATIONS),
      'turtle: F draws a 1.8 px stem, + turns anticlockwise, - turns clockwise, [ pushes and ] pops the pose',
      'angle spread: each sprig draws its turn from 22° ± 4°, uniformly',
      'X at the end of a branch: a bud if the branch is within 22 px of its root, otherwise a random ivy leaf (heart, diamond or oval), 2 px ahead of the tip',
      'start: a sprig every 14 to 20 px along each runner, upright from the bottom runner and hanging from the top',
      'clipping: a stem that would leave the panel drops the rest of its branch',
      'runners: not part of the L-system. Two 3 px-stepped sine strands along the bottom and top edges',
    ],
  },
  grow,
};
