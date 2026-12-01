import { deepStrictEqual } from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { FRAME_BYTES, PANEL, type Card, type DeviceId } from '../src/domain.ts';
import { FULL, pairSeed } from '../src/growth.ts';
import { bitsToPng, FONT, layoutCard, renderFrame, type TextSize } from '../src/render/frame.ts';
import { drawVines, growVines, type Rect, type Segment } from '../src/render/vines.ts';
import { inkAt } from '../test/pixels.ts';
import { previewCards } from './preview.ts';
import { creeper } from './grammars/creeper.ts';
import { fern } from './grammars/fern.ts';
import { hedgerow } from './grammars/hedgerow.ts';
import { meander } from './grammars/meander.ts';
import { scrollwork } from './grammars/scrollwork.ts';
import { AROUND, type Grammar } from './grammars/shared.ts';
import { wisteria } from './grammars/wisteria.ts';

const ivy: Grammar = {
  id: 'ivy',
  name: 'Ivy (current)',
  look: 'Two shoots trace a rounded frame, then ivy tendrils wander in toward the middle.',
  definition: {
    kind: 'parametric grammar',
    lines: [
      'Mirrors src/render/vines.ts growVines, the shipped renderer. Not an L-system.',
      'axiom: Frame',
      'Frame → Shoot(+1) Shoot(−1)     two halves of a rounded-rectangle path inset 10 px from the panel edge with corner radius 9',
      'Shoot(d) → Stem Bud? Spur? Shoot     a stem every 3 px with a wavy offset 1.6 sin(s / 6.5 + φ1) + 0.6 sin(s / 15 + φ2)',
      '  Stem: 3 px wide. Bud: every 5 to 10 px, alternating sides. Spur: first at 12 to 22 px, then every 14 to 26 px',
      'Spur → Stem{2..4} Bud Blossom?     stems of 2.6 px, leaning ±(0.5 to 0.85) rad and the lean shrinks by 35% each stem. Blossom with p = 0.45',
      'Anchor → IvyLeaf     each Stem on the frame is an Anchor, with p = 0.5. After iteration 12',
      'Anchor → Tendril     the 3rd to 6th Anchor onward, starting at a random offset of 0 to 2. After iteration 12',
      'Tendril(order) → Stem IvyLeaf? Fork? Tendril     3 px steps, length 70 to 160 px at order 0',
      '  heading changes by wobble · sin(step / 3.2 + φ) / 2 ± 0.125 rad, plus 3.5% of the angle to the panel centre',
      '  IvyLeaf: from step 2, then every 2 to 3 steps, alternating sides at 1.2 rad',
      '  Fork: from step 4 to 8, then every 5 to 11 steps, with p = 0.45 → Tendril(order + 1), turned ±(0.7 to 1.2) rad, 55% of the remaining length',
      '  order ≤ 2. A tendril ends at the panel edge',
      'IvyLeaf → heart | diamond | oval     chosen uniformly',
    ],
  },
  grow: growVines,
};

const GRAMMARS: readonly Grammar[] = [ivy, hedgerow, fern, creeper, wisteria, scrollwork, meander];

type View = 'short' | 'long' | 'vines';
type Metrics = { segments: number; growMs: number; inkAt2: number; clearAt12: boolean; coverAt30: number };
type Text = { bits: Uint8Array; keepOut: Rect[] };

const SHORT_NOTE = 'Moose: I saw a duck in the park and it reminded me of you somehow';
const PAD = 6;
const LINE_HEIGHT: Record<TextSize, number> = { 20: 24, 16: 19, 14: 16 };
const PAIR = pairSeed('a' as DeviceId, 'b' as DeviceId);
const SEEDS = [1, 2, PAIR];
const ITERATIONS = Array.from({ length: FULL - 1 }, (_, i) => i + 2);
const VIEWS: { id: View; label: string }[] = [
  { id: 'short', label: 'Short note' },
  { id: 'long', label: 'Long note' },
  { id: 'vines', label: 'Vines only' },
];

function textFrame(card: Card): Text {
  const ctx = createCanvas(PANEL.width, PANEL.height).getContext('2d');
  const layout = layoutCard(ctx, card.text);
  ctx.font = `${layout.size}px ${FONT}`;
  const lineHeight = LINE_HEIGHT[layout.size];
  const top = PAD + Math.floor((PANEL.height - 2 * PAD - layout.lines.length * lineHeight) / 2);
  const keepOut = layout.lines.map((line, i) => ({
    x: PAD, y: top + i * lineHeight, w: Math.ceil(ctx.measureText(line).width), h: lineHeight,
  }));
  return { bits: renderFrame({ ...card, growth: { ...card.growth, iteration: 0 } }), keepOut };
}

function frameFor(text: Text, vines: readonly Segment[], iteration: number): Uint8Array {
  const bits = text.bits.slice();
  drawVines(bits, vines, iteration / FULL, text.keepOut);
  return bits;
}

const BLANK: Text = { bits: new Uint8Array(FRAME_BYTES), keepOut: [] };

function checkRenderer(cards: Map<string, Card>): void {
  let matched = 0;
  for (const [name, card] of cards) {
    const text = textFrame(card);
    const vines = growVines(card.growth.seed);
    for (const iteration of ITERATIONS) {
      const ours = frameFor(text, vines, iteration);
      const real = renderFrame({ ...card, growth: { ...card.growth, iteration } });
      if (Buffer.compare(ours, real) !== 0) throw new Error(`renderer mismatch on ${name} at iteration ${iteration}`);
      matched++;
    }
  }
  console.log(`renderer match ${matched}/${cards.size * ITERATIONS.length}`);
}

function checkStructure(grammar: Grammar): void {
  for (const seed of SEEDS) {
    const vines = grammar.grow(seed);
    for (const [i, piece] of vines.entries()) {
      const fail = (why: string) => { throw new Error(`${grammar.id} seed ${seed} piece ${i}: ${why}`); };
      if (piece.parent !== -1 && !(piece.parent >= 0 && piece.parent < i && vines[piece.parent].kind === 'stem')) {
        fail(`parent ${piece.parent} is not an earlier stem`);
      }
      if (!(piece.born > 0 && piece.born <= 1)) fail(`born ${piece.born} is outside (0, 1]`);
      if (piece.over && piece.born <= AROUND) fail(`covers the note at born ${piece.born}`);
      const coords = piece.kind === 'stem' ? [piece.x0, piece.y0, piece.x1, piece.y1] : [piece.x, piece.y];
      if (!coords.every(Number.isFinite)) fail('has a non-finite coordinate');
    }
  }
  deepStrictEqual(grammar.grow(7), grammar.grow(7), `${grammar.id} is not deterministic`);
  if (Buffer.compare(frameFor(BLANK, grammar.grow(1), FULL), frameFor(BLANK, grammar.grow(2), FULL)) === 0) {
    throw new Error(`${grammar.id} grows the same vines for seeds 1 and 2`);
  }
}

const NOTE_LINES: Rect[] = [{ x: 6, y: 40, w: 228, h: 24 }, { x: 6, y: 64, w: 84, h: 24 }];
const NOTE_PIXELS: [number, number][] = NOTE_LINES.flatMap(line =>
  Array.from({ length: line.w * line.h }, (_, i): [number, number] => [line.x + i % line.w, line.y + Math.floor(i / line.w)]));
const NOTE = new Uint8Array(FRAME_BYTES);
for (const [x, y] of NOTE_PIXELS) if ((x + y) % 2 === 0) NOTE[y * 37 + (x >> 3)] |= 0x80 >> (x & 7);

function disturbed(vines: readonly Segment[], iteration: number): number {
  const frame = frameFor({ bits: NOTE, keepOut: NOTE_LINES }, vines, iteration);
  const intact = NOTE_PIXELS.filter(([x, y]) => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) if (inkAt(NOTE, x + dx, y + dy) !== inkAt(frame, x + dx, y + dy)) return false;
    }
    return true;
  }).length;
  return 1 - intact / NOTE_PIXELS.length;
}

function measure(grammar: Grammar): Metrics {
  const times = Array.from({ length: 5 }, () => {
    const start = performance.now();
    grammar.grow(PAIR);
    return performance.now() - start;
  }).sort((a, b) => a - b);
  const grown = SEEDS.map(seed => grammar.grow(seed));
  const ink = (bits: Uint8Array) => bits.reduce((sum, byte) => {
    for (let b = byte; b; b &= b - 1) sum++;
    return sum;
  }, 0);
  return {
    segments: grammar.grow(PAIR).length,
    growMs: times[2],
    inkAt2: Math.min(...grown.map(vines => ink(frameFor(BLANK, vines, 2)))),
    clearAt12: grown.every(vines => disturbed(vines, 12) === 0),
    coverAt30: Math.min(...grown.map(vines => disturbed(vines, FULL))),
  };
}

const misses = (m: Metrics) => ({
  inkAt2: m.inkAt2 < 150, clearAt12: !m.clearAt12, coverAt30: m.coverAt30 < 0.9, growMs: m.growMs > 50,
});

const dataUri = (bits: Uint8Array) => `data:image/png;base64,${bitsToPng(bits).toString('base64')}`;

function framesFor(grammar: Grammar, texts: Record<View, Text>, iterations: number[]): Record<View, string[]> {
  const vines = grammar.grow(PAIR);
  const frames = { short: [], long: [], vines: [] } as Record<View, string[]>;
  for (const { id } of VIEWS) frames[id] = iterations.map(iteration => dataUri(frameFor(texts[id], vines, iteration)));
  return frames;
}

async function contactSheets(texts: Record<View, Text>): Promise<void> {
  const columns = [2, 12, 20, 30], gutter = 8, left = 110, top = 24;
  mkdirSync('out/vine-grammars', { recursive: true });
  for (const { id } of VIEWS) {
    const width = left + columns.length * (PANEL.width + gutter);
    const height = top + GRAMMARS.length * (PANEL.height + gutter);
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#000';
    ctx.font = `14px ${FONT}`;
    ctx.textBaseline = 'top';
    columns.forEach((iteration, c) => ctx.fillText(`Iteration ${iteration}`, left + c * (PANEL.width + gutter), 4));
    for (const [r, grammar] of GRAMMARS.entries()) {
      const y = top + r * (PANEL.height + gutter);
      ctx.fillStyle = '#000';
      ctx.fillText(grammar.name.replace(' (current)', ''), 4, y + 4);
      const vines = grammar.grow(PAIR);
      for (const [c, iteration] of columns.entries()) {
        const x = left + c * (PANEL.width + gutter);
        ctx.drawImage(await loadImage(bitsToPng(frameFor(texts[id], vines, iteration))), x, y);
        ctx.strokeStyle = '#bbb';
        ctx.strokeRect(x - 0.5, y - 0.5, PANEL.width + 1, PANEL.height + 1);
      }
    }
    writeFileSync(`out/vine-grammars/${id}.png`, canvas.toBuffer('image/png'));
  }
}

type PageData = {
  generatedAt: string;
  iterations: number[];
  views: typeof VIEWS;
  grammars: (Omit<Grammar, 'grow'> & { rules: string[]; metrics: Metrics; misses: ReturnType<typeof misses>; frames: Record<View, string[]> })[];
};

function page(data: PageData, step: number): string {
  const json = JSON.stringify(data).replaceAll('<', '\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Vine grammars</title>
<style>
  :root { color-scheme: light; --paper: #e8e6df; --ink: #1d1d1b; --muted: #6b6a64; --miss: #c62828; --accent: #2f5d3a; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--ink); background: #f6f5f1; }
  header, main, footer { max-width: 1280px; margin: 0 auto; padding: 0 14px; }
  header { padding-top: 18px; }
  h1 { font-size: 24px; margin: 0 0 4px; }
  header p { margin: 0 0 12px; color: var(--muted); }
  .bar { position: sticky; top: 0; z-index: 2; background: rgba(246,245,241,.96); backdrop-filter: blur(6px);
         border-bottom: 1px solid #dcdad2; padding: 8px 14px; display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; }
  .group { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  button { min-height: 36px; padding: 6px 12px; border: 1px solid #c9c6bc; border-radius: 18px; background: #fff;
           font: inherit; color: inherit; cursor: pointer; }
  button[aria-pressed="true"] { background: var(--accent); border-color: var(--accent); color: #fff; }
  .slider { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-height: 36px; flex: 1 1 260px; }
  .slider input { flex: 1; min-width: 120px; accent-color: var(--accent); }
  .slider label { white-space: nowrap; font-variant-numeric: tabular-nums; min-width: 15.5em; }
  #play { min-width: 76px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(296px, 1fr)); gap: 18px; padding: 16px 0; }
  .cards.single { grid-template-columns: minmax(0, 640px); justify-content: center; }
  .card { background: #fff; border: 1px solid #e0ded6; border-radius: 12px; padding: 14px; }
  .card h2 { font-size: 17px; margin: 0 0 2px; display: flex; gap: 8px; align-items: baseline; }
  .tag { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--accent);
         border: 1px solid var(--accent); border-radius: 8px; padding: 0 6px; }
  .look { margin: 0 0 10px; color: var(--muted); min-height: 2.9em; }
  .bezel { background: #2b2b2b; border-radius: 12px; padding: 10px; max-width: 612px; }
  .paper { background: var(--paper); border-radius: 2px; line-height: 0; }
  .paper img { width: 100%; max-width: 592px; aspect-ratio: 296 / 128; image-rendering: pixelated; mix-blend-mode: multiply; display: block; }
  .metric { margin: 8px 0 4px; font-size: 13px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .miss { color: var(--miss); }
  details pre { white-space: pre-wrap; font-size: 12px; background: #f6f5f1; padding: 10px; border-radius: 8px; margin: 6px 0 0; }
  summary { cursor: pointer; font-size: 13px; }
  table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; font-size: 14px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #e0ded6; }
  th { font-weight: 600; }
  .table { overflow-x: auto; background: #fff; border: 1px solid #e0ded6; border-radius: 12px; padding: 6px; }
  footer { padding-bottom: 32px; }
  footer p { color: var(--muted); font-size: 13px; }
  code { font-size: 13px; }
</style>
</head>
<body>
<header>
  <h1>Vine grammars</h1>
  <p>Six grammars on the 296 × 128 e-ink panel. Iteration 2 is the first shoot, each silent day adds one, and the vines stay off the note through iteration 12.</p>
</header>
<div class="bar">
  <div class="group" id="grammars"></div>
  <div class="group" id="views"></div>
  <div class="slider">
    <button id="play" type="button">Play</button>
    <input id="iteration" type="range" min="2" max="30" step="${step}" list="ticks" aria-labelledby="iteration-label">
    <datalist id="ticks"><option value="2"></option><option value="12"></option><option value="30"></option></datalist>
    <label id="iteration-label" for="iteration"></label>
  </div>
</div>
<main>
  <div class="cards" id="cards"></div>
  <h2>Contract metrics</h2>
  <div class="table"><table id="metrics"></table></div>
</main>
<footer>
  <p>Ink at 2 is the fewest pixels at iteration 2 on a blank panel, aiming for 150 or more. Clear at 12 means the checkerboard test note is untouched at iteration 12. Covered at 30 is the share of that note disturbed at iteration 30, aiming for 90% or more. Each is the worst of three seeds. Grow ms is the median of five calls, aiming for 50 ms or less.</p>
  <p id="generated"></p>
</footer>
<script>const DATA = ${json};</script>
<script>
const STEP = ${step};
const state = { grammar: 'all', view: 'short', iteration: 12, playing: false };
const $ = id => document.getElementById(id);
const pct = x => Math.round(x * 100) + '%';
const mark = (miss, text) => miss ? '<span class="miss">' + text + ' ✗</span>' : text;
const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function button(label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

const grammarButtons = [['all', 'All'], ...DATA.grammars.map(g => [g.id, g.name])].map(([id, label]) => {
  const b = button(label, () => { state.grammar = id; render(); });
  b.dataset.id = id;
  $('grammars').append(b);
  return b;
});
const viewButtons = DATA.views.map(v => {
  const b = button(v.label, () => { state.view = v.id; render(); });
  b.dataset.id = v.id;
  $('views').append(b);
  return b;
});

const cards = DATA.grammars.map(g => {
  const m = g.metrics, miss = g.misses;
  const card = document.createElement('article');
  card.className = 'card';
  card.innerHTML =
    '<h2>' + esc(g.name.replace(' (current)', '')) + (g.id === 'ivy' ? ' <span class="tag">current</span>' : '') + '</h2>' +
    '<p class="look">' + esc(g.look) + '</p>' +
    '<div class="bezel"><div class="paper"><img width="296" height="128" alt="' + esc(g.name) + ' vines"></div></div>' +
    '<p class="metric">' + mark(miss.coverAt30, 'Covers ' + pct(m.coverAt30) + ' of the test note at 30') +
    ' · ' + m.segments.toLocaleString() + ' segments · ' + mark(miss.growMs, m.growMs.toFixed(1) + ' ms') +
    (miss.inkAt2 ? ' · ' + mark(true, m.inkAt2 + ' px at 2') : '') +
    (miss.clearAt12 ? ' · ' + mark(true, 'touches the note by 12') : '') + '</p>' +
    '<details><summary>Rules</summary><pre>' + esc(g.rules.join('\\n')) + '</pre></details>';
  $('cards').append(card);
  return card;
});

$('metrics').innerHTML = '<thead><tr><th>Grammar</th><th>Ink at 2</th><th>Clear at 12</th><th>Covered at 30</th><th>Segments</th><th>Grow ms</th></tr></thead><tbody>' +
  DATA.grammars.map(g => {
    const m = g.metrics, miss = g.misses;
    return '<tr><td>' + esc(g.name) + '</td><td>' + mark(miss.inkAt2, m.inkAt2 + ' px') + '</td><td>' +
      mark(miss.clearAt12, m.clearAt12 ? 'yes' : 'no') + '</td><td>' + mark(miss.coverAt30, pct(m.coverAt30)) + '</td><td>' +
      m.segments.toLocaleString() + '</td><td>' + mark(miss.growMs, m.growMs.toFixed(1)) + '</td></tr>';
  }).join('') + '</tbody>';
$('generated').innerHTML = 'Generated ' + esc(DATA.generatedAt) + '. Rerun with <code>npm run grammars</code> in <code>final/voice-ink/server</code>.';

function render() {
  const single = state.grammar !== 'all';
  $('cards').classList.toggle('single', single);
  for (const b of grammarButtons) b.setAttribute('aria-pressed', String(b.dataset.id === state.grammar));
  for (const b of viewButtons) b.setAttribute('aria-pressed', String(b.dataset.id === state.view));
  const index = DATA.iterations.indexOf(state.iteration);
  DATA.grammars.forEach((g, i) => {
    const visible = !single || g.id === state.grammar;
    cards[i].hidden = !visible;
    cards[i].querySelector('details').open = single;
    if (visible) cards[i].querySelector('img').src = g.frames[state.view][index];
  });
  $('iteration').value = state.iteration;
  const days = state.iteration - 2;
  $('iteration-label').textContent = 'Iteration ' + state.iteration + ', after ' + days + ' silent day' + (days === 1 ? '' : 's');
  $('play').textContent = state.playing ? 'Pause' : 'Play';
  $('play').setAttribute('aria-pressed', String(state.playing));
}

let timer = 0;
function tick() {
  if (!state.playing) return;
  const atEnd = state.iteration >= 30;
  state.iteration = atEnd ? 2 : Math.min(30, state.iteration + STEP);
  render();
  timer = setTimeout(tick, state.iteration >= 30 ? 1000 : 250);
}
function togglePlay() {
  state.playing = !state.playing;
  clearTimeout(timer);
  if (state.playing) timer = setTimeout(tick, state.iteration >= 30 ? 1000 : 250);
  render();
}
function setIteration(value) {
  state.iteration = Math.min(30, Math.max(2, value));
  render();
}

$('play').addEventListener('click', togglePlay);
$('iteration').addEventListener('input', e => setIteration(Number(e.target.value)));
document.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const ids = ['all', ...DATA.grammars.map(g => g.id)];
  if (/^[0-9]$/.test(e.key) && Number(e.key) < ids.length) { state.grammar = ids[Number(e.key)]; render(); }
  else if (e.key === 'n') { const v = DATA.views.map(v => v.id); state.view = v[(v.indexOf(state.view) + 1) % v.length]; render(); }
  else if (e.key === 'ArrowLeft' && e.target !== $('iteration')) setIteration(state.iteration - STEP);
  else if (e.key === 'ArrowRight' && e.target !== $('iteration')) setIteration(state.iteration + STEP);
  else if (e.key === ' ' && e.target !== $('play')) { e.preventDefault(); togglePlay(); }
});
render();
</script>
</body>
</html>
`;
}

const cards = previewCards();
checkRenderer(cards);
for (const grammar of GRAMMARS) checkStructure(grammar);

const metrics = GRAMMARS.map(measure);
console.table(Object.fromEntries(GRAMMARS.map((g, i) => {
  const m = metrics[i], miss = misses(m);
  const show = (key: keyof typeof miss, value: string) => miss[key] ? `${value} MISS` : value;
  return [g.id, {
    inkAt2: show('inkAt2', String(m.inkAt2)),
    clearAt12: show('clearAt12', String(m.clearAt12)),
    coverAt30: show('coverAt30', `${(m.coverAt30 * 100).toFixed(1)}%`),
    segments: m.segments,
    growMs: show('growMs', m.growMs.toFixed(2)),
  }];
})));

const texts: Record<View, Text> = {
  short: textFrame({ ...cards.get('onway')!, text: SHORT_NOTE }),
  long: textFrame(cards.get('bakery')!),
  vines: BLANK,
};
const build = (step: number) => {
  const iterations = ITERATIONS.filter(i => (i - 2) % step === 0);
  const data: PageData = {
    generatedAt: new Date().toISOString(),
    iterations,
    views: VIEWS,
    grammars: GRAMMARS.map(({ grow, ...g }, i) => ({
      ...g, rules: [`type: ${g.definition.kind}`, ...g.definition.lines], metrics: metrics[i], misses: misses(metrics[i]), frames: framesFor({ ...g, grow }, texts, iterations),
    })),
  };
  return page(data, step);
};
mkdirSync('out', { recursive: true });
let html = build(1);
if (html.length > 6_000_000) html = build(2);
writeFileSync('out/vine-grammars.html', html);
console.log(`out/vine-grammars.html ${(html.length / 1e6).toFixed(2)} MB`);
await contactSheets(texts);
console.log('out/vine-grammars/{short,long,vines}.png');
