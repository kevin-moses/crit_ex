import { PANEL } from '../domain.ts';

export type Rect = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
type Glyph = 'bud' | 'heart' | 'diamond' | 'oval' | 'blossom';
type Width = 1 | 2 | 3;
type Piece = {
  readonly parent: number; // A preceding segment, or -1 at the root.
  readonly born: number;   // Fraction of full growth when this piece appears.
  readonly over: boolean;  // Foreground pieces cover the note.
};
export type Segment = Piece & (
  | { readonly kind: 'stem'; readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number; readonly maxWidth: Width }
  | { readonly kind: 'leaf'; readonly x: number; readonly y: number; readonly glyph: Glyph }
);

const PAD = 6;
const GAP = 3;
const STRIDE = Math.ceil(PANEL.width / 8);
type Point = [x: number, y: number];

function inBox(x: number, y: number): boolean {
  return x >= PAD && x < PANEL.width - PAD && y >= PAD && y < PANEL.height - PAD;
}

function blocked(x: number, y: number, keepOut: readonly Rect[]): boolean {
  return !inBox(x, y) || keepOut.some(r =>
    x >= r.x - GAP && x < r.x + r.w + GAP && y >= r.y - GAP && y < r.y + r.h + GAP);
}

// Each row gives its y offset and inclusive range of x offsets.
function rows(ranges: [number, number, number][]): Point[] {
  return ranges.flatMap(([y, left, right]) =>
    Array.from({ length: right - left + 1 }, (_, i): Point => [left + i, y]));
}

const GLYPHS: Record<Glyph, Point[]> = {
  bud: [[0, -1], [-1, 0], [0, 0], [1, 0], [0, 1]],
  heart: rows([[-2, -2, -1], [-2, 1, 2], [-1, -2, 2], [0, -2, 2], [1, -1, 1], [2, 0, 0]]),
  diamond: rows([[-2, 0, 0], [-1, -1, 1], [0, -2, 2], [1, -1, 1], [2, 0, 0]]),
  oval: rows([[-1, -1, 1], [0, -2, 2], [1, -1, 1]]),
  blossom: [[-1, -2], [0, -2], [1, -2], [-2, -1], [2, -1], [-2, 0], [2, 0], [-2, 1], [2, 1], [-1, 2], [0, 2], [1, 2]],
};
const IVY: readonly Glyph[] = ['heart', 'diamond', 'oval'];
const STAMP: Record<Width, Point[]> = {
  1: [[0, 0]],
  2: [[0, 0], [1, 0], [0, 1], [1, 1]],
  3: rows([[-1, -1, 1], [0, -1, 1], [1, -1, 1]]),
};

function footprint(piece: Segment, width: Width): Point[] {
  if (piece.kind === 'leaf') {
    return GLYPHS[piece.glyph].map(([dx, dy]) => [Math.round(piece.x) + dx, Math.round(piece.y) + dy]);
  }
  const dx = piece.x1 - piece.x0, dy = piece.y1 - piece.y0;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
  const pixels: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const x = Math.round(piece.x0 + dx * i / steps), y = Math.round(piece.y0 + dy * i / steps);
    for (const [ox, oy] of STAMP[width]) pixels.push([x + ox, y + oy]);
  }
  return pixels;
}

function clearHalo(bits: Uint8Array, x: number, y: number): void {
  for (let py = y - 1; py <= y + 1; py++) {
    for (let px = x - 1; px <= x + 1; px++) {
      if (inBox(px, py)) bits[py * STRIDE + (px >> 3)] &= ~(0x80 >> (px & 7));
    }
  }
}

export function drawVines(bits: Uint8Array, vines: readonly Segment[], progress: number, keepOut: readonly Rect[]): void {
  const grown = new Uint8Array(vines.length);
  for (const [i, piece] of vines.entries()) {
    if (piece.born <= progress && (piece.parent < 0 || grown[piece.parent])) grown[i] = 1;
  }

  // A stem thickens with the number of growing tips it supports.
  const tips = new Uint32Array(vines.length);
  for (let i = vines.length - 1; i >= 0; i--) {
    const piece = vines[i];
    if (!grown[i] || piece.kind !== 'stem') continue;
    tips[i] ||= 1;
    if (piece.parent >= 0) tips[piece.parent] += tips[i];
  }

  // Hold the vine ink separately until every foreground halo has cleared the note.
  const ink = new Uint8Array(bits.length);
  for (const [i, piece] of vines.entries()) {
    if (!grown[i] || (piece.parent >= 0 && !grown[piece.parent])) {
      grown[i] = 0;
      continue;
    }
    let width: Width = 1;
    if (piece.kind === 'stem' && tips[i] >= 30 && piece.maxWidth >= 2) {
      width = tips[i] >= 90 ? piece.maxWidth : 2;
    }
    if (!piece.over && footprint(piece, 1).some(([x, y]) => blocked(x, y, keepOut))) {
      // A stem can continue behind a line of text. A leaf stops at it.
      if (piece.kind === 'leaf') grown[i] = 0;
      continue;
    }
    for (const [x, y] of footprint(piece, width)) {
      if (piece.over) clearHalo(bits, x, y);
      if (piece.over ? inBox(x, y) : !blocked(x, y, keepOut)) {
        ink[y * STRIDE + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  for (let i = 0; i < bits.length; i++) bits[i] |= ink[i];
}

function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Tendril = {
  x: number; y: number; heading: number; pull: number; parent: number;
  start: number; length: number; order: number;
};

function tendril(random: () => number, vines: Segment[], { x, y, heading, pull, parent, start, length, order }: Tendril): void {
  const stepTime = 0.0075;
  let side = random() < 0.5 ? 1 : -1;
  let nextLeaf = 2, nextFork = 4 + random() * 4;
  const phase = random() * 6.28, wobble = 0.18 + random() * 0.2;
  for (let step = 0; step * 3 < length; step++) {
    heading += wobble * Math.sin(step / 3.2 + phase) * 0.5 + (random() - 0.5) * 0.25;
    heading += Math.atan2(Math.sin(pull - heading), Math.cos(pull - heading)) * 0.035;
    const nx = x + Math.cos(heading) * 3, ny = y + Math.sin(heading) * 3;
    if (!inBox(Math.round(nx), Math.round(ny))) return;
    const born = Math.min(1, start + step * stepTime);
    vines.push({ kind: 'stem', x0: x, y0: y, x1: nx, y1: ny, parent, born, maxWidth: order ? 1 : 2, over: true });
    parent = vines.length - 1;
    x = nx;
    y = ny;

    if (step >= nextLeaf) {
      nextLeaf = step + 2 + Math.floor(random() * 2);
      side = -side;
      const angle = heading + side * 1.2;
      vines.push({
        kind: 'leaf', x: x + Math.cos(angle) * 3, y: y + Math.sin(angle) * 3,
        glyph: IVY[Math.floor(random() * IVY.length)], parent, born: Math.min(1, born + stepTime * 0.6), over: true,
      });
    }
    if (step >= nextFork && order < 2) {
      nextFork = step + 5 + random() * 6;
      if (random() < 0.45) {
        const turn = (random() < 0.5 ? 1 : -1) * (0.7 + random() * 0.5);
        tendril(random, vines, {
          x, y, heading: heading + turn, pull, parent, start: born + stepTime * 2,
          length: (length - step * 3) * 0.55, order: order + 1,
        });
      }
    }
  }
}

function turnTo(heading: number, target: number, rate: number): number {
  return heading + Math.atan2(Math.sin(target - heading), Math.cos(target - heading)) * rate;
}

type Anchor = { x: number; y: number; heading: number; parent: number; born: number };
type Shoot = {
  x: number; y: number; heading: number; parent: number; start: number; stepTime: number;
  length: number; order: number; steer: (heading: number, x: number, y: number) => number; anchors?: Anchor[];
};

// Like a tendril, but a shoot can start beyond the panel edge, and stray up to four steps past it once inside.
// The part beyond the edge is all born at start, so a shoot shows at the edge from its first day.
// steer() sets its course. Order-0 points inside the panel become anchors for later tendrils.
function shoot(random: () => number, vines: Segment[], o: Shoot): void {
  let { x, y, heading, parent } = o;
  let side = random() < 0.5 ? 1 : -1;
  let nextLeaf = 2 + Math.floor(random() * 2), nextFork = 4 + random() * 4;
  const phase = random() * 6.28, wobble = 0.18 + random() * 0.2;
  let entered = inBox(Math.round(x), Math.round(y)), born = o.start, outside = 0, grown = 0;
  for (let step = 0; step * 3 < o.length; step++) {
    heading += wobble * Math.sin(step / 3.2 + phase) * 0.5 + (random() - 0.5) * 0.25;
    heading = o.steer(heading, x, y);
    const nx = x + Math.cos(heading) * 3, ny = y + Math.sin(heading) * 3;
    const inside = inBox(Math.round(nx), Math.round(ny));
    outside = inside ? 0 : outside + 1;
    if (entered && outside > 4) break;
    if (!entered && step > 16) return;
    entered ||= inside;
    born = Math.min(1, o.start + grown * o.stepTime);
    if (entered) grown++;
    vines.push({ kind: 'stem', x0: x, y0: y, x1: nx, y1: ny, parent, born, maxWidth: o.order ? 1 : 3, over: true });
    parent = vines.length - 1;
    x = nx;
    y = ny;
    if (!inside) continue;
    if (!o.order) o.anchors?.push({ x, y, heading, parent, born });

    if (step >= nextLeaf) {
      nextLeaf = step + (o.order ? 2 : 3) + Math.floor(random() * 2);
      side = -side;
      const angle = heading + side * 1.2;
      vines.push({
        kind: 'leaf', x: x + Math.cos(angle) * 3, y: y + Math.sin(angle) * 3,
        glyph: !o.order && random() < 0.3 ? 'bud' : IVY[Math.floor(random() * IVY.length)],
        parent, born: Math.min(1, born + o.stepTime * 0.6), over: true,
      });
    }
    if (step >= nextFork && o.order < 2) {
      nextFork = step + 5 + random() * 6;
      if (random() < 0.5) {
        const course = heading + (random() < 0.5 ? 1 : -1) * (0.7 + random() * 0.5);
        shoot(random, vines, {
          x, y, heading: course, parent, start: born + o.stepTime * 2, stepTime: 0.0085,
          length: Math.max(18, (o.length - step * 3) * 0.5), order: o.order + 1, steer: h => turnTo(h, course, 0.03),
        });
      }
    }
  }
  if (o.order && entered && random() < 0.4) {
    vines.push({
      kind: 'leaf', x: x + Math.cos(heading) * 3, y: y + Math.sin(heading) * 3,
      glyph: 'blossom', parent, born: Math.min(1, born + 0.08), over: true,
    });
  }
}

// Pairs of shoots grow in from past the top and bottom edges, coil around each other where they meet
// at the middle, then run sideways. Tendrils leave the shoots later, so the cover thickens until FULL.
export function growVines(seed: number): readonly Segment[] {
  const random = rng(seed);
  const vines: Segment[] = [];
  const anchors: Anchor[] = [];
  const pairs = 2 + (random() < 0.4 ? 1 : 0);
  for (let i = 0; i < pairs; i++) {
    const mx = PANEL.width * (i + 0.5) / pairs + (random() - 0.5) * 40;
    const my = PANEL.height / 2 + (random() - 0.5) * 10;
    const runs = random() < 0.5 ? 1 : -1;
    for (const from of [-1, 1] as const) {
      const coil = 12 + Math.floor(random() * 8), spin = -from * runs;
      let phase: 'in' | 'coil' | 'run' = 'in', coiled = 0;
      const steer = (heading: number, x: number, y: number) => {
        if (phase === 'in') {
          if (Math.hypot(mx - x, my - y) >= 9) return turnTo(heading, Math.atan2(my - y, mx - x), 0.1);
          phase = 'coil';
        }
        if (phase === 'coil') {
          if (++coiled <= coil) return heading + spin * 0.42;
          phase = 'run';
        }
        return turnTo(heading, from * runs > 0 ? 0 : Math.PI, 0.07);
      };
      shoot(random, vines, {
        x: mx + (random() - 0.5) * 70, y: from < 0 ? -6 : PANEL.height + 5,
        heading: from * -Math.PI / 2, parent: -1, start: 0.002 + random() * 0.04, stepTime: 0.0065,
        length: PANEL.height / 2 + coil * 3 + 80 + random() * 40, order: 0, anchors, steer,
      });
    }
  }
  for (let i = Math.floor(random() * 3); i < anchors.length; i += 3 + Math.floor(random() * 4)) {
    const a = anchors[i];
    const heading = a.heading + (random() < 0.5 ? 1 : -1) * (Math.PI / 2 + (random() - 0.5) * 0.9);
    tendril(random, vines, {
      x: a.x, y: a.y, heading, pull: heading, parent: a.parent,
      start: a.born + 0.03 + random() * Math.max(0.05, 0.72 - a.born), length: 70 + random() * 90, order: 0,
    });
  }
  return vines;
}
