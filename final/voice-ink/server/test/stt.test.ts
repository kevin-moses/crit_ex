import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { decodeWav } from '../src/audio.ts';
import { DeepgramSpeechToText } from '../src/deepgram.ts';
import { GroqSpeechToText } from '../src/groq.ts';
import { createSpeechToText, parseSttModel } from '../src/stt.ts';

test('validates provider names and requires a key for the selected provider', () => {
  assert.throws(() => parseSttModel('whisper'), /deepgram-nova-3/);
  assert.throws(() => parseSttModel('toString'), /STT_MODEL/);
  for (const key of [undefined, '  ']) {
    assert.throws(() => createSpeechToText('groq-whisper-large-v3', { GROQ_API_KEY: key }), /GROQ_API_KEY/);
  }
  assert.ok(createSpeechToText('deepgram-nova-3', { DEEPGRAM_API_KEY: 'k' }) instanceof DeepgramSpeechToText);
});

test('sends each provider its WAV request and validates the response', async t => {
  const pcm = Uint8Array.of(0, 128, 255, 127);
  let status = 200;
  let json: unknown;
  let lastRequest: Request;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    lastRequest = new Request(new URL(req.url!, 'http://localhost'), {
      method: req.method, headers: Object.entries(req.headers).map(([k, v]) => [k, String(v)]),
      body: Buffer.concat(chunks),
    });
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(json));
  }).listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  for (const model of ['whisper-large-v3-turbo', 'whisper-large-v3'] as const) {
    const groq = new GroqSpeechToText({ apiKey: 'test-key', model, baseUrl });
    json = { text: 'hi there' };
    assert.equal(await groq.transcribe(pcm), 'hi there');
    assert.equal(lastRequest!.method, 'POST');
    assert.equal(new URL(lastRequest!.url).pathname, '/openai/v1/audio/transcriptions');
    assert.equal(lastRequest!.headers.get('authorization'), 'Bearer test-key');
    const form = await lastRequest!.formData();
    assert.equal(form.get('model'), model);
    assert.equal(form.get('language'), 'en');
    assert.equal(form.get('response_format'), 'json');
    const file = form.get('file');
    assert.ok(file instanceof File);
    assert.equal(file.name, 'audio.wav');
    assert.deepEqual(decodeWav(new Uint8Array(await file.arrayBuffer())), pcm);
    status = 429;
    await assert.rejects(groq.transcribe(pcm), /429/);
    status = 200;
    json = { text: null };
    await assert.rejects(groq.transcribe(pcm), /text string/);
  }
  const deepgram = new DeepgramSpeechToText({ apiKey: 'test-key', model: 'nova-3', baseUrl });
  json = { results: { channels: [{ alternatives: [{ transcript: 'hi there' }] }] } };
  assert.equal(await deepgram.transcribe(pcm), 'hi there');
  assert.equal(lastRequest!.method, 'POST');
  const url = new URL(lastRequest!.url);
  assert.equal(url.pathname, '/v1/listen');
  assert.deepEqual(Object.fromEntries(url.searchParams), { model: 'nova-3', language: 'en', smart_format: 'true' });
  assert.equal(lastRequest!.headers.get('authorization'), 'Token test-key');
  assert.equal(lastRequest!.headers.get('content-type'), 'audio/wav');
  assert.deepEqual(decodeWav(new Uint8Array(await lastRequest!.arrayBuffer())), pcm);
  status = 401;
  await assert.rejects(deepgram.transcribe(pcm), /401/);
  status = 200;
  json = { results: {} };
  await assert.rejects(deepgram.transcribe(pcm), /transcript string/);
});
