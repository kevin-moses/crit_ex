import type { Segment } from '../../src/render/vines.ts';

export type Glyph = Extract<Segment, { kind: 'leaf' }>['glyph'];

// `lines` is the full written definition. An 'L-system' is expanded by lsystem.ts from the same data the page prints.
// A 'parametric grammar' is hand-written generator code, so its lines are documentation and the code is the source.
export type Definition = { readonly kind: 'L-system' | 'parametric grammar' | 'space colonization'; readonly lines: readonly string[] };

export type Grammar = {
  readonly id: string;
  readonly name: string;
  readonly look: string;
  readonly definition: Definition;
  readonly grow: (seed: number) => readonly Segment[];
};

export const AROUND = 0.4;
export const BOX = { left: 6, top: 6, right: 289, bottom: 121 } as const;
export const IVY: readonly Glyph[] = ['heart', 'diamond', 'oval'];

const clamp = (t: number) => Math.min(1, Math.max(0.001, t));
export const frameBorn = (t: number): number => AROUND * clamp(t);
export const coverBorn = (t: number): number => AROUND + (1 - AROUND) * clamp(t);

// Inset 2 px for stems and 3 px for leaves keeps every frame-phase pixel inside the drawable box.
export function inside(x: number, y: number, inset: number): boolean {
  return x >= BOX.left + inset && x <= BOX.right - inset && y >= BOX.top + inset && y <= BOX.bottom - inset;
}

export function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function add(vines: Segment[], piece: Segment): number {
  return vines.push(piece) - 1;
}

export function leafAfter(vines: Segment[], stem: number, x: number, y: number, glyph: Glyph): number {
  const { born, over } = vines[stem];
  return add(vines, { kind: 'leaf', x, y, glyph, parent: stem, born: Math.min(1, born + 0.004), over });
}
