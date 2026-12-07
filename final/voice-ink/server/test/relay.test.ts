import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import example from '../devices.example.json' with { type: 'json' };
import { DeviceDirectory } from '../src/devices.ts';
import type { DeviceId } from '../src/domain.ts';
import { circleSeed } from '../src/growth.ts';
import { MessageLog } from '../src/message-log.ts';
import { VoiceRelay, type SpeechToText } from '../src/relay.ts';

test('two boards read the newest note between them across sends, errors and restarts', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'relay-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'data', 'messages.jsonl');
  const devices = DeviceDirectory.parse(example);
  const [a, b] = devices.all();
  const calls: Uint8Array[] = [];
  let reply: string | Error = '';
  const stt: SpeechToText = { async transcribe(pcm) {
    calls.push(pcm);
    if (reply instanceof Error) throw reply;
    return reply;
  } };
  let time = '2026-11-24T18:12:00Z';
  const open = () => new VoiceRelay({ devices, log: MessageLog.open(path), now: () => new Date(time), stt });
  const relay = open();
  const deliver = async (r: VoiceRelay, from: typeof a, audio: Uint8Array) => r.send(from, (await r.draft(from, audio)).id);
  const growth = relay.screen(a).growth;
  assert.equal(growth.iteration, 2);
  assert.deepEqual(relay.screen(b).growth, growth);
  const pcm = Buffer.alloc(9600);
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(i % 4 ? -1000 : 1000, i);
  assert.equal(relay.screen(a).text, 'Hold the button to talk to Ben.');
  assert.equal(relay.screen(b).text, 'Hold the button to talk to Ana.');
  await assert.rejects(relay.draft(a, pcm.subarray(1)), { code: 'too_short' });
  assert.equal(calls.length, 0);
  reply = '  can you\n grab oat milk ';
  const milk = await deliver(relay, a, pcm);
  assert.deepEqual(milk.to, ['b']);
  assert.ok(Buffer.from(calls[0]).readInt16LE(0) > 29000);
  assert.deepEqual(relay.screen(a), { text: 'Ana: can you grab oat milk', growth });
  assert.deepEqual(relay.screen(b), relay.screen(a));
  reply = 'on my way';
  const onWay = await deliver(relay, b, pcm);
  assert.equal(relay.screen(a).text, 'Ben: on my way');
  assert.equal(relay.screen(b).text, 'Ben: on my way');
  reply = 'and bread';
  const bread = await deliver(relay, a, pcm);
  assert.equal(relay.screen(a).text, 'Ana: and bread');
  assert.equal(relay.screen(b).text, 'Ana: and bread');
  reply = ' \t ';
  await assert.rejects(relay.draft(a, pcm), { code: 'no_speech' });
  reply = new Error('provider offline');
  await assert.rejects(relay.draft(a, pcm), { code: 'stt_failed', cause: reply });
  assert.deepEqual(relay.conversation(a, 20), [milk, onWay, bread]);
  assert.deepEqual(relay.conversation(b, 1), [bread]);
  const legacy = { ...bread, id: 'legacy' };
  appendFileSync(path, JSON.stringify({ ...legacy, to: 'b', attachments: [{ kind: 'ascii', name: 'star', lines: ['*'] }] }) + '\n');
  appendFileSync(path, JSON.stringify({ ...milk, sentAt: 'nope' }) + '\n');
  appendFileSync(path, '{"id":');
  const reopened = open();
  assert.deepEqual(reopened.conversation(a, 20), [milk, onWay, bread, legacy]);
  assert.deepEqual(reopened.screen(a), relay.screen(a));
  assert.deepEqual(reopened.screen(b), relay.screen(b));
  reply = 'thanks';
  const thanks = await deliver(reopened, b, pcm);
  assert.deepEqual(open().conversation(a, 20), [milk, onWay, bread, legacy, thanks]);

  function checkGrowth(iteration: number) {
    for (const device of [a, b]) {
      assert.deepEqual(reopened.screen(device).growth, { seed: growth.seed, iteration });
    }
  }
  checkGrowth(2);
  time = '2026-11-25T18:12:00Z';
  checkGrowth(2);
  time = '2026-11-27T18:12:00Z';
  checkGrowth(4);
  await deliver(reopened, a, pcm);
  checkGrowth(3);

  // A reset of either board stands for 25 silent days on both, and the next note keeps half of them.
  reopened.resetGrowth(b);
  checkGrowth(27);
  assert.equal(open().growth(a).iteration, 27);
  time = '2026-11-28T18:12:00Z';
  checkGrowth(28);
  await deliver(reopened, a, pcm);
  checkGrowth(15);
  await deliver(reopened, b, pcm);
  checkGrowth(15);
  reopened.resetGrowth(a);
  checkGrowth(27);
});

test('a draft reaches the peer only after the sender confirms it', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'relay-draft-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'messages.jsonl');
  const devices = DeviceDirectory.parse(example);
  const [a, b] = devices.all();
  let reply = 'first take';
  let next = 0;
  const open = () => new VoiceRelay({
    devices, log: MessageLog.open(path), now: () => new Date('2026-11-24T18:12:00Z'),
    stt: { async transcribe() { return reply; } }, newId: () => `id-${++next}`,
  });
  const relay = open();
  const pcm = Buffer.alloc(9600);
  const first = await relay.draft(a, pcm);
  assert.deepEqual(first, { id: 'id-1', from: 'a', to: ['b'], recordedAt: '2026-11-24T18:12:00.000Z', text: 'first take' });
  assert.equal(relay.screen(b).text, 'Hold the button to talk to Ana.');
  assert.deepEqual(relay.conversation(a, 20), []);

  reply = 'second take';
  const second = await relay.draft(a, pcm);
  assert.throws(() => relay.send(a, first.id), { code: 'draft_expired' });
  assert.throws(() => relay.send(b, second.id), { code: 'draft_expired' });
  relay.cancel(b, second.id);
  const message = relay.send(a, second.id);
  assert.deepEqual(message, { id: 'id-2', from: 'a', to: ['b'], sentAt: '2026-11-24T18:12:00.000Z', text: 'second take' });
  assert.equal(relay.screen(b).text, 'Ana: second take');
  assert.throws(() => relay.send(a, second.id), { code: 'draft_expired' });

  reply = 'never mind';
  const dropped = await relay.draft(a, pcm);
  relay.cancel(a, dropped.id);
  assert.throws(() => relay.send(a, dropped.id), { code: 'draft_expired' });
  const pending = await relay.draft(b, pcm);
  assert.throws(() => open().send(b, pending.id), { code: 'draft_expired' });
  assert.deepEqual(open().conversation(a, 20), [message]);
});

test('a board with several peers sends to all of them and hears from each', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'relay-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'messages.jsonl');
  const [ana, ben] = example.devices;
  const devices = DeviceDirectory.parse({ devices: [
    { ...ana, peers: ['b', 'c'] }, ben, { ...ben, id: 'c', name: 'Cy', peers: ['a'], token: 'change-me-c-0000000000' },
  ] });
  const [a, b, c] = devices.all();
  let reply = '';
  const open = () => new VoiceRelay({
    devices, log: MessageLog.open(path), now: () => new Date('2026-11-24T18:12:00Z'), stt: { async transcribe() { return reply; } },
  });
  const relay = open();
  const pcm = Buffer.alloc(9600, 1);
  const deliver = async (from: typeof a) => relay.send(from, (await relay.draft(from, pcm)).id);
  assert.equal(relay.screen(a).text, 'Hold the button to talk to Ben and Cy.');
  assert.equal(relay.screen(c).text, 'Hold the button to talk to Ana.');

  reply = 'dinner at six';
  const dinner = await deliver(a);
  assert.deepEqual(dinner.to, ['b', 'c']);
  assert.equal(relay.screen(b).text, 'Ana: dinner at six');
  assert.equal(relay.screen(c).text, 'Ana: dinner at six');
  assert.equal(relay.screen(a).text, 'Ana: dinner at six');
  reply = 'running late';
  const late = await deliver(b);
  assert.deepEqual(late.to, ['a']);
  assert.equal(relay.screen(a).text, 'Ben: running late');
  assert.equal(relay.screen(b).text, 'Ben: running late');
  assert.equal(relay.screen(c).text, 'Ana: dinner at six');
  reply = 'bringing dessert';
  const dessert = await deliver(c);
  assert.equal(relay.screen(a).text, 'Cy: bringing dessert');
  assert.equal(relay.screen(b).text, 'Ben: running late');
  assert.equal(relay.screen(c).text, 'Cy: bringing dessert');

  const reopened = open();
  assert.deepEqual(reopened.conversation(a, 20), [dinner, late, dessert]);
  assert.deepEqual(reopened.conversation(b, 20), [dinner, late]);
  assert.deepEqual(reopened.conversation(c, 20), [dinner, dessert]);
  assert.equal(reopened.growth(a).seed, circleSeed(['a', 'b', 'c'] as DeviceId[]));
  assert.equal(reopened.growth(b).seed, circleSeed(['a', 'b'] as DeviceId[]));
});
