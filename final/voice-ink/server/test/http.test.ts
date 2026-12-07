import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import example from '../devices.example.json' with { type: 'json' };
import { DeviceDirectory } from '../src/devices.ts';
import { createApp } from '../src/http.ts';
import type { DeviceId } from '../src/domain.ts';
import { circleSeed } from '../src/growth.ts';
import { MessageLog } from '../src/message-log.ts';
import { VoiceRelay } from '../src/relay.ts';
import { renderFrame } from '../src/render/frame.ts';
import { draftCard, idleCard, noteCard, noticeCard } from '../src/screen.ts';

test('two boards exchange frames, retain their own wake times, and recover after a restart', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'voice-http-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const devices = DeviceDirectory.parse(example);
  let time = '2026-11-24T18:12:00Z';
  const now = () => new Date(time);
  let reply: string | Error = '';
  const stt = { async transcribe() { if (reply instanceof Error) throw reply; return reply; } };
  async function start() {
    const relay = new VoiceRelay({ devices, now, stt, log: MessageLog.open(join(dir, 'log.jsonl')) });
    const server = createApp({ devices, relay, now }).listen(0, '127.0.0.1');
    t.after(() => { server.close(); });
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    return `http://127.0.0.1:${address.port}`;
  }
  let origin = await start();
  const url = (id: string, path: string) => `${origin}/api/devices/${id}/${path}`;
  const headers = (id: string) => ({ Authorization: 'Bearer ' + example.devices.find(d => d.id === id)?.token });
  const get = (id: string, path = 'screen') => fetch(url(id, path), { headers: headers(id) });
  const pcm = Buffer.alloc(9600);
  const post = (id: string, body = pcm, type = 'application/octet-stream') => fetch(url(id, 'drafts'), {
    method: 'POST', headers: { ...headers(id), 'Content-Type': type }, body,
  });
  const send = (id: string, draftId: string) => fetch(url(id, `drafts/${draftId}/send`), { method: 'POST', headers: headers(id) });
  const cancel = (id: string, draftId: string) => fetch(url(id, `drafts/${draftId}`), { method: 'DELETE', headers: headers(id) });
  async function deliver(id: string, body = pcm) {
    const draft = await post(id, body);
    assert.equal(draft.status, 201);
    await draft.arrayBuffer();
    return send(id, draft.headers.get('X-Draft-Id')!);
  }
  async function readFrame(response: Response, status: number, sleep: number) {
    assert.equal(response.status, status);
    assert.equal(response.headers.get('Content-Type'), 'application/octet-stream');
    assert.equal(response.headers.get('X-Sleep-Seconds'), String(sleep));
    const bits = Buffer.from(await response.arrayBuffer());
    assert.equal(bits.length, 4736);
    return bits;
  }
  const [a, b] = devices.all();
  const seed = circleSeed([a.id, b.id]);
  const floor = { seed, iteration: 2 };
  const aIdle = await readFrame(await get('a'), 200, 46080);
  assert.deepEqual(aIdle, Buffer.from(renderFrame(idleCard([b], floor))));
  const bIdle = await readFrame(await get('b'), 200, 74880);
  reply = 'pick up the dog';
  const held = await post('a');
  const draftId = held.headers.get('X-Draft-Id')!;
  assert.ok(draftId);
  assert.deepEqual(await readFrame(held, 201, 46080), Buffer.from(renderFrame(draftCard(a, { text: reply }, floor))));
  assert.deepEqual(await readFrame(await get('b'), 200, 74880), bIdle, 'the peer sees nothing until the sender confirms');
  assert.equal((await cancel('a', draftId)).status, 204);
  assert.equal((await cancel('a', draftId)).status, 204);
  const gone = await send('a', draftId);
  assert.equal(gone.headers.get('X-Error'), 'draft_expired');
  assert.deepEqual(await readFrame(gone, 410, 46080), Buffer.from(renderFrame(noticeCard('draft_expired', floor))));
  assert.deepEqual(await readFrame(await get('b'), 200, 74880), bIdle);
  assert.deepEqual(await (await get('a', 'messages')).json(), []);
  reply = 'can you grab oat milk';
  const sent = await deliver('a');
  assert.ok(sent.headers.get('X-Message-Id'));
  const milk = await readFrame(sent, 201, 46080);
  assert.notDeepEqual(milk, bIdle);
  assert.deepEqual(await readFrame(await get('b'), 200, 74880), milk);
  assert.deepEqual(await readFrame(await get('a'), 200, 46080), milk, 'the sender keeps its own note');
  reply = 'on my way';
  const onWay = await readFrame(await deliver('b'), 201, 74880);
  assert.deepEqual(await readFrame(await get('a'), 200, 46080), onWay);
  const history = await (await get('a', 'messages')).json();
  assert.deepEqual(history.map((m: { text: string }) => m.text), ['can you grab oat milk', 'on my way']);
  assert.equal('attachments' in history[0], false);

  time = '2026-11-24T06:30:00Z';
  await readFrame(await get('a'), 200, 88200);
  await readFrame(await get('b'), 200, 30600);
  reply = 'and bread';
  await readFrame(await deliver('a'), 201, 1800);
  const beforeErrors = await (await get('a', 'messages')).json();
  for (const [result, body, status, code] of [
    ['', pcm, 422, 'no_speech'], ['x', Buffer.alloc(100), 422, 'too_short'], [new Error('offline'), pcm, 502, 'stt_failed'],
  ] as const) {
    reply = result;
    const response = await post('a', body);
    assert.equal(response.headers.get('X-Error'), code);
    assert.deepEqual(await readFrame(response, status, 1800), Buffer.from(renderFrame(noticeCard(code, floor))));
  }
  assert.deepEqual(await (await get('a', 'messages')).json(), beforeErrors);
  async function jsonError(response: Response, status: number, error: string) {
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error });
  }
  for (const authorization of ['', 'Bearer incorrect', headers('a').Authorization]) {
    await jsonError(await fetch(url('b', 'screen'), { headers: { authorization } }), 401, 'bad_token');
  }
  await jsonError(await fetch(url('zz', 'screen')), 404, 'unknown_device');
  await jsonError(await post('a', pcm, 'text/plain'), 415, 'unsupported_media_type');
  await jsonError(await post('a', Buffer.alloc(600000)), 413, 'too_large');
  await jsonError(await fetch(url('a', 'drafts'), {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: Buffer.alloc(600000),
  }), 401, 'bad_token');

  reply = 'chunked';
  await new Promise<void>((resolve, reject) => {
    const req = request(url('a', 'drafts'), { method: 'POST', headers: { ...headers('a'), 'Content-Type': 'application/octet-stream' } }, res => {
      res.resume();
      if (res.statusCode !== 201) reject(new Error(`Chunked POST got ${res.statusCode}`));
      res.once('end', () => send('a', String(res.headers['x-draft-id'])).then(r => {
        if (r.status !== 201) reject(new Error(`Chunked send got ${r.status}`));
        resolve();
      }, reject));
    });
    req.on('error', reject);
    req.write(pcm.subarray(0, 4800));
    req.write(pcm.subarray(4800));
    req.end();
  });
  const last = await readFrame(await get('b'), 200, 30600);
  const png = await get('b', 'screen.png');
  assert.equal(png.headers.get('Content-Type'), 'image/png');
  assert.deepEqual([...new Uint8Array(await png.arrayBuffer()).slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  origin = await start();
  assert.deepEqual(await readFrame(await get('b'), 200, 30600), last);
  assert.deepEqual(await (await fetch(origin + '/healthz')).json(), { ok: true });

  time = '2026-11-27T18:12:00Z';
  const grown = await readFrame(await get('a'), 200, 46080);
  assert.deepEqual(grown, Buffer.from(renderFrame(noteCard(a, { text: 'chunked' }, { seed, iteration: 4 }))));
  assert.notDeepEqual(grown, onWay);
  reply = 'see you';
  const afterNote = await readFrame(await deliver('b'), 201, 74880);
  assert.deepEqual(afterNote, Buffer.from(renderFrame(noteCard(b, { text: reply }, { seed, iteration: 3 }))));
  assert.deepEqual(await readFrame(await get('a'), 200, 46080), afterNote);

  // Thursday in London, still Wednesday in Los Angeles. The boards count different silent days.
  time = '2026-12-03T02:00:00Z';
  reply = 'good night';
  const london = await readFrame(await deliver('b'), 201, 46800);
  assert.deepEqual(london, Buffer.from(renderFrame(noteCard(b, { text: reply }, { seed, iteration: 4 }))));
  assert.deepEqual(await readFrame(await get('a'), 200, 18000),
    Buffer.from(renderFrame(noteCard(b, { text: reply }, { seed, iteration: 5 }))));
  assert.deepEqual(await readFrame(await post('b', Buffer.alloc(100)), 422, 46800),
    Buffer.from(renderFrame(noticeCard('too_short', { seed, iteration: 4 }))));

  const reset = await fetch(url('a', 'reset'), { method: 'POST', headers: headers('a') });
  const lush = Buffer.from(renderFrame(noteCard(b, { text: reply }, { seed, iteration: 27 })));
  assert.deepEqual(await readFrame(reset, 200, 18000), lush);
  assert.deepEqual(await readFrame(await get('b'), 200, 46800), lush);
  reply = 'pruned';
  const pruned = await readFrame(await deliver('a'), 201, 18000);
  assert.deepEqual(pruned, Buffer.from(renderFrame(noteCard(a, { text: reply }, { seed, iteration: 14 }))));
  assert.deepEqual(await readFrame(await get('a'), 200, 18000), pruned);
  assert.deepEqual(await readFrame(await get('b'), 200, 46800), pruned);
});

test('a send from a board with several peers reaches every peer screen', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'voice-http-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [ana, ben] = example.devices;
  const rows = [{ ...ana, peers: ['b', 'c'] }, ben, { ...ben, id: 'c', name: 'Cy', peers: ['a'], token: 'change-me-c-0000000000' }];
  const devices = DeviceDirectory.parse({ devices: rows });
  const now = () => new Date('2026-11-24T18:12:00Z');
  let reply = '';
  const relay = new VoiceRelay({ devices, now, stt: { async transcribe() { return reply; } }, log: MessageLog.open(join(dir, 'log.jsonl')) });
  const server = createApp({ devices, relay, now }).listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const call = (id: string, path: string, body?: Buffer<ArrayBuffer>, method = body ? 'POST' : 'GET') => fetch(`http://127.0.0.1:${address.port}/api/devices/${id}/${path}`, {
    method, body,
    headers: { Authorization: 'Bearer ' + rows.find(row => row.id === id)?.token, 'Content-Type': 'application/octet-stream' },
  });
  async function deliver(id: string) {
    const draft = await call(id, 'drafts', Buffer.alloc(9600));
    assert.equal(draft.status, 201);
    await draft.arrayBuffer();
    return call(id, `drafts/${draft.headers.get('X-Draft-Id')}/send`, undefined, 'POST');
  }
  const bits = async (response: Response) => Buffer.from(await response.arrayBuffer());
  const [a, b, c] = devices.all();
  const floor = (...ids: string[]) => ({ seed: circleSeed(ids as DeviceId[]), iteration: 2 });

  assert.deepEqual(await bits(await call('a', 'screen')), Buffer.from(renderFrame(idleCard([b, c], floor('a', 'b', 'c')))));
  reply = 'dinner at six';
  const sent = await deliver('a');
  assert.equal(sent.status, 201);
  assert.deepEqual(await bits(sent), Buffer.from(renderFrame(noteCard(a, { text: reply }, floor('a', 'b', 'c')))));
  assert.deepEqual(await bits(await call('a', 'screen')), Buffer.from(renderFrame(noteCard(a, { text: reply }, floor('a', 'b', 'c')))));
  assert.deepEqual(await bits(await call('b', 'screen')), Buffer.from(renderFrame(noteCard(a, { text: reply }, floor('a', 'b')))));
  assert.deepEqual(await bits(await call('c', 'screen')), Buffer.from(renderFrame(noteCard(a, { text: reply }, floor('a', 'c')))));
  reply = 'bringing dessert';
  assert.equal((await deliver('c')).status, 201);
  assert.deepEqual(await bits(await call('a', 'screen')), Buffer.from(renderFrame(noteCard(c, { text: reply }, floor('a', 'b', 'c')))));
  const history = (id: string) => call(id, 'messages').then(response => response.json());
  assert.deepEqual((await history('a')).map((m: { to: string[] }) => m.to), [['b', 'c'], ['a']]);
  assert.deepEqual((await history('b')).map((m: { text: string }) => m.text), ['dinner at six']);
});
