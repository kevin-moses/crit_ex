import test from 'node:test';
import assert from 'node:assert/strict';
import { check, describe, expand, trace, type LSystem } from '../scripts/grammars/lsystem.ts';
import { HEDGEROW } from '../scripts/grammars/hedgerow.ts';
import { rng } from '../scripts/grammars/shared.ts';

// The Barnsley fern as a bracketed L-system: the axiom is "-X", so the turtle first turns 25° clockwise.
const FERN: LSystem = {
  variables: ['X', 'F'],
  constants: ['+', '-', '[', ']'],
  axiom: '-X',
  productions: [
    { from: 'X', to: 'F+[[X]-X]-F[-FX]+X' },
    { from: 'F', to: 'FF' },
  ],
  angle: 25,
};
const fail = () => { throw new Error('a deterministic system must not draw random numbers'); };
const count = (word: string, symbol: string) => [...word].filter(c => c === symbol).length;

test('the fern rewrites X and F in parallel, one generation at a time', () => {
  check(FERN);
  assert.equal(expand(FERN, 0, fail), '-X');
  const x = 'F+[[X]-X]-F[-FX]+X';
  assert.equal(expand(FERN, 1, fail), '-' + x);
  // Generation 2 written out by hand: each F doubles and each X becomes the right-hand side again.
  const second = '-' + ['FF', '+', '[', '[', x, ']', '-', x, ']', '-', 'FF', '[', '-', 'FF', x, ']', '+', x].join('');
  assert.equal(expand(FERN, 2, fail), second);
});

test('the fern has 4^n X and 3(4^n − 2^n)/2 F after n generations', () => {
  for (let n = 1; n <= 6; n++) {
    const word = expand(FERN, n, fail);
    assert.equal(count(word, 'X'), 4 ** n, `X at ${n}`);
    assert.equal(count(word, 'F'), 3 * (4 ** n - 2 ** n) / 2, `F at ${n}`);
    assert.equal(count(word, '['), count(word, ']'));
  }
});

test('the fern turtle draws one unit stem per F and starts 25° right of straight up', () => {
  const word = expand(FERN, 4, fail);
  const lines = trace(word, FERN.angle, 1);
  assert.equal(lines.length, count(word, 'F'));
  for (const line of lines) assert.ok(Math.abs(Math.hypot(line.x1 - line.x0, line.y1 - line.y0) - 1) < 1e-9);
  const [first] = lines;
  assert.deepEqual([first.x0, first.y0], [0, 0]);
  assert.ok(Math.abs(first.x1 - Math.sin(25 * Math.PI / 180)) < 1e-9);
  assert.ok(Math.abs(first.y1 + Math.cos(25 * Math.PI / 180)) < 1e-9);
});

test('the fern grows up from its root and leans right, because the axiom begins with a right turn', () => {
  const lines = trace(expand(FERN, 5, fail), FERN.angle, 1);
  const xs = lines.flatMap(l => [l.x0, l.x1]), ys = lines.flatMap(l => [l.y0, l.y1]);
  assert.ok(Math.min(...ys) < -67 && Math.min(...ys) > -68, 'about 68 units tall');
  assert.ok(Math.max(...ys) < 1e-9, 'nothing grows below the root');
  assert.ok(Math.max(...xs) > 65 && Math.min(...xs) > -3, 'spreads to the right of the root, hardly to the left');
});

test('a system must declare every symbol, give every variable a rule and weight stochastic rules to 1', () => {
  assert.throws(() => check({ ...FERN, axiom: '-Y' }), /undeclared symbol Y/);
  assert.throws(() => check({ ...FERN, productions: [{ from: 'X', to: 'FQ' }, { from: 'F', to: 'FF' }] }), /undeclared symbol Q/);
  assert.throws(() => check({ ...FERN, productions: [{ from: 'X', to: 'F' }] }), /variable F has no production/);
  assert.throws(() => check({ ...FERN, constants: ['+', '-', '[', ']', 'X'] }), /both a variable and a constant/);
  assert.throws(() => check({ ...FERN, productions: [{ from: 'X', to: 'F', p: 0.5 }, { from: 'X', to: 'FF', p: 0.4 }, { from: 'F', to: 'FF' }] }), /sum to 1/);
  assert.throws(() => trace('F]', 25, 1), /unbalanced/);
  assert.throws(() => trace('[F', 25, 1), /unbalanced/);
});

test('the hedgerow is a stochastic L-system whose expansion follows its seed', () => {
  check(HEDGEROW);
  assert.equal(HEDGEROW.axiom, 'X');
  assert.equal(expand(HEDGEROW, 4, rng(7)), expand(HEDGEROW, 4, rng(7)));
  const words = new Set([1, 2, 3, 4, 5, 6].map(seed => expand(HEDGEROW, 4, rng(seed))));
  assert.ok(words.size > 1, 'different seeds choose different productions');
  for (const word of words) {
    assert.match(word, /^[XF+\-[\]]+$/);
    assert.equal(count(word, '['), count(word, ']'));
    trace(word, HEDGEROW.angle, 1);
  }
  const first = expand(HEDGEROW, 1, rng(3));
  assert.ok(HEDGEROW.productions.filter(p => p.from === 'X').some(p => p.to === first), 'generation 1 is one of the three X productions');
});

test('describe prints the axiom, every rule with its probability and the angle', () => {
  assert.deepEqual(describe(FERN, 5), [
    'variables: X F', 'constants: + - [ ]', 'axiom: -X', 'rules:',
    '  X → F+[[X]-X]-F[-FX]+X', '  F → FF', 'generations: 5', 'angle: 25°',
  ]);
  assert.ok(describe(HEDGEROW, 4).includes('  X → F[+X][-X]FX   p = 33.3%'));
});
