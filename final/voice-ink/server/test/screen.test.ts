import test from 'node:test';
import assert from 'node:assert/strict';
import { draftCard, idleCard, noteCard, noticeCard } from '../src/screen.ts';

test('cards show one note, an invitation, or one send notice', () => {
  const growth = { seed: 7, iteration: 16 };
  assert.deepEqual(noteCard({ name: 'Ana' }, { text: 'can you grab oat milk' }, growth), { text: 'Ana: can you grab oat milk', growth });
  assert.deepEqual(idleCard([{ name: 'Ana' }], growth), { text: 'Hold the button to talk to Ana.', growth });
  assert.deepEqual(idleCard([{ name: 'Ben' }, { name: 'Cy' }], growth).text, 'Hold the button to talk to Ben and Cy.');
  assert.deepEqual(idleCard([{ name: 'Ben' }, { name: 'Cy' }, { name: 'Dee' }], growth).text, 'Hold the button to talk to Ben, Cy, and Dee.');
  assert.deepEqual(noticeCard('too_short', growth), { text: 'Too short. Hold the button while you talk.', growth });
  assert.deepEqual(noticeCard('no_speech', growth), { text: "Didn't catch that. Hold to retry.", growth });
  assert.deepEqual(noticeCard('stt_failed', growth), { text: "Couldn't send. Try again later.", growth });
  assert.deepEqual(noticeCard('draft_expired', growth), { text: 'That note expired. Hold to record it again.', growth });
  assert.deepEqual(draftCard({ name: 'Ana' }, { text: 'on my way' }, growth),
    { text: 'Ana: on my way', growth, footer: '(o) SEND            (o)(o) CANCEL' });
});
