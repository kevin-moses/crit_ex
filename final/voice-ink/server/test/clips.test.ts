import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { normalizePcm } from '../src/audio.ts';
import { loadClips, loadTranscripts, saveClip, transcribeMissing } from '../scripts/clips.ts';

function clipDir(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'voice-ink-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('saves numbered clips, reads their references and reports bad WAVs by name', t => {
  const dir = clipDir(t);
  const pcm = Uint8Array.of(0, 0, 32, 0);
  for (let i = 1; i <= 10; i++) assert.equal(saveClip(dir, pcm), String(i).padStart(3, '0'));
  writeFileSync(join(dir, '001.txt'), 'Pick up milk\n');
  writeFileSync(join(dir, '003.txt'), ' \n');
  writeFileSync(join(dir, 'report.md'), '');
  const clips = loadClips(dir);
  assert.deepEqual(clips.map(clip => clip.name), Array.from({ length: 10 }, (_, i) => String(i + 1).padStart(3, '0')));
  assert.deepEqual([...clips[0].pcm], [...pcm]);
  assert.equal(clips[0].seconds, 2 / 16000);
  assert.equal(clips[0].reference, 'Pick up milk');
  assert.equal(clips[1].reference, undefined);
  assert.equal(clips[2].reference, undefined);
  writeFileSync(join(dir, '011.wav'), 'bad');
  assert.throws(() => loadClips(dir), /011\.wav.*not a WAV/);
});

test('normalizes clips, saves good transcripts and retries only missing pairs after a partial append', async t => {
  const dir = clipDir(t);
  const pcm = Uint8Array.of(0, 0, 32, 0);
  saveClip(dir, pcm);
  saveClip(dir, pcm);
  const clips = loadClips(dir);
  let aCalls = 0;
  let bCalls = 0;
  const models = [
    { name: 'a', stt: { async transcribe(bytes: Uint8Array) {
      aCalls++;
      assert.deepEqual([...bytes], [...normalizePcm(pcm)]);
      return ' pick  up\nmilk ';
    } } },
    { name: 'b', stt: { async transcribe() {
      if (++bCalls === 2) throw new Error('429');
      return '';
    } } },
  ];
  const options = { spacingMs: 0, log() {} };
  const failures = await transcribeMissing(dir, clips, models, options);
  assert.deepEqual(failures, [{ clip: '002', model: 'b', error: 'Error: 429' }]);
  const cache = join(dir, 'transcripts.jsonl');
  appendFileSync(cache, '{}\n{"clip":');
  const initial = loadTranscripts(dir);
  assert.equal(initial.length, 3);
  assert.equal(initial[0].text, 'pick up milk');
  assert.equal(initial[1].text, '');
  assert.deepEqual(await transcribeMissing(dir, clips, models, options), []);
  assert.equal(aCalls, 2);
  assert.equal(bCalls, 3);
  assert.equal(loadTranscripts(dir).length, 4);
  appendFileSync(cache, JSON.stringify({ ...initial[0], text: 'latest' }) + '\n');
  assert.equal(loadTranscripts(dir)[0].text, 'latest');
  writeFileSync(join(dir, '001.txt'), 'edited reference');
  assert.deepEqual(await transcribeMissing(dir, loadClips(dir), models, options), []);
  assert.equal(aCalls, 2);
  assert.equal(bCalls, 3);
});
