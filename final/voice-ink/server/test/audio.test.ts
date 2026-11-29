import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeWav, encodeWav, normalizePcm } from '../src/audio.ts';

function sine(peak: number, offset: number) {
  const pcm = Buffer.alloc(32_000);
  for (let i = 0; i < 16_000; i++) pcm.writeInt16LE(Math.round(offset + peak * Math.sin(2 * Math.PI * 440 * i / 16_000)), 2 * i);
  const result = Buffer.from(normalizePcm(pcm));
  return Array.from({ length: 16_000 }, (_, i) => result.readInt16LE(2 * i));
}

test('normalization removes DC, amplifies quiet clips and preserves loud clips', () => {
  const samples = sine(1000, 500);
  const peak = Math.max(...samples);
  assert.ok(peak >= 29000 && peak <= 29491);
  assert.ok(Math.abs(samples.reduce((a, b) => a + b, 0) / samples.length) < 50);
  assert.ok(Math.abs(Math.max(...sine(30000, 0)) - 30000) <= 2);
  assert.deepEqual(normalizePcm(new Uint8Array(9)), new Uint8Array(8));
});

test('writes the canonical PCM WAV header and preserves complete samples', () => {
  const pcm = Uint8Array.of(1, 2, 3, 4, 5, 6);
  const wav = Buffer.from(encodeWav(pcm));
  assert.equal(wav.length, 50);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(4), 42);
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readUInt32LE(28), 32000);
  assert.equal(wav.readUInt32LE(40), 6);
  assert.deepEqual([...decodeWav(wav)], [...pcm]);
  assert.deepEqual(encodeWav(Uint8Array.of(...pcm, 7)), wav);
});

test('reads PCM around padded metadata chunks and rejects incompatible or truncated audio', () => {
  const wav = Buffer.from('524946463200000057415645666d74201000000001000100803e0000007d0000020010004c495354030000006162630064617461020000007f00', 'hex');
  assert.deepEqual([...decodeWav(wav)], [127, 0]);
  assert.throws(() => decodeWav(wav.subarray(0, -1)), /truncated data/);
  wav.writeUInt32LE(44100, 24);
  assert.throws(() => decodeWav(wav), /16 kHz/);
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt16LE(2, 22);
  assert.throws(() => decodeWav(wav), /mono/);
  assert.throws(() => decodeWav(Buffer.from('hello')), /not a WAV/);
});
