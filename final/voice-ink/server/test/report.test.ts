import assert from 'node:assert/strict';
import test from 'node:test';
import type { Clip } from '../scripts/clips.ts';
import { renderReport, summarize, wordErrors, words } from '../scripts/report.ts';

test('counts word substitutions, deletions and insertions including formatted numbers', () => {
  assert.deepEqual(words('“Don’t, stop!” Ｗｅｌｌ-known'), ["don't", 'stop', 'well', 'known']);
  for (const [expected, actual, errors] of [
    ['Pick up milk.', 'pick up milk', 0], ['don’t stop', "don't stop", 0], ['six', '6', 1],
    ['pick milk', 'pick up milk', 1], ['pick up milk', 'pick milk', 1], ['a b c', '', 3],
  ] as const) assert.equal(wordErrors(expected, actual), errors);
});

test('ranks models on the same notes and shows unscored clips alongside their transcripts', () => {
  const clips: Clip[] = ['pick up milk', 'wait until six', undefined, 'come home'].map((reference, i) => ({
    name: String(i + 1).padStart(3, '0'), pcm: new Uint8Array(), seconds: 1, reference,
  }));
  const rows = [
    { clip: '001', model: 'a', text: 'Pick up milk!', ms: 200 },
    { clip: '001', model: 'b', text: 'pick up milk', ms: 15 },
    { clip: '002', model: 'a', text: 'Wait until six', ms: 120 },
    { clip: '002', model: 'b', text: 'wait until 6', ms: 29 },
    { clip: '003', model: 'a', text: 'escaped | pipe', ms: 100 },
    { clip: '004', model: 'a', text: 'wrong', ms: 220 },
  ];
  const report = renderReport(clips, ['b', 'a'], rows);
  assert.ok(report.includes('4 clips, 3 with a reference. Scored on 2 clips'));
  const first = '| a | 0 / 6 | 0.0% | 2 / 2 | 160 ms |';
  const second = '| b | 1 / 6 | 16.7% | 1 / 2 | 22 ms |';
  assert.ok(report.includes(first));
  assert.ok(report.indexOf(second) > report.indexOf(first));
  assert.ok(report.includes('| 004 |  | 2 |'));
  assert.ok(report.includes('escaped \\| pipe'));
  assert.ok(report.includes('Reference: none yet, write 003.txt'));
  assert.ok(report.includes('not transcribed, rerun the benchmark'));
  assert.match(summarize(clips, ['a', 'b'], []), /Scored on 0 clips.*\n\nAdd NNN.txt/);
});
