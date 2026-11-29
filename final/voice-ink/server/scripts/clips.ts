import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { decodeWav, encodeWav, normalizePcm } from '../src/audio.ts';
import { PCM_SAMPLE_RATE } from '../src/domain.ts';
import type { SpeechToText } from '../src/relay.ts';

export type Clip = { readonly name: string; readonly pcm: Uint8Array; readonly seconds: number; readonly reference: string | undefined };
export type Transcript = { readonly clip: string; readonly model: string; readonly text: string; readonly ms: number };
export type NamedModel = { readonly name: string; readonly stt: SpeechToText };
export type Failure = { readonly clip: string; readonly model: string; readonly error: string };

function clipNames(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(file => /^\d+\.wav$/.test(file)).map(file => file.slice(0, -4))
    .sort((a, b) => Number(BigInt(a) - BigInt(b)));
}

export function saveClip(dir: string, pcm: Uint8Array): string {
  mkdirSync(dir, { recursive: true });
  const temp = join(dir, `.${randomUUID()}.tmp`);
  let number = BigInt(clipNames(dir).at(-1) ?? 0) + 1n;
  try {
    writeFileSync(temp, encodeWav(pcm), { flag: 'wx' });
    for (;; number++) {
      const name = String(number).padStart(3, '0');
      try {
        linkSync(temp, join(dir, `${name}.wav`));
        return name;
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
      }
    }
  } finally {
    rmSync(temp, { force: true });
  }
}

export function loadClips(dir: string): Clip[] {
  return clipNames(dir).map(name => {
    const wavPath = join(dir, `${name}.wav`);
    const referencePath = join(dir, `${name}.txt`);
    let pcm: Uint8Array;
    try {
      pcm = decodeWav(readFileSync(wavPath));
    } catch (cause) {
      throw new Error(`${wavPath}: ${cause}`, { cause });
    }
    return { name, pcm, seconds: pcm.byteLength / (PCM_SAMPLE_RATE * 2),
      reference: existsSync(referencePath) ? readFileSync(referencePath, 'utf8').trim() || undefined : undefined };
  });
}

function isTranscript(row: unknown): row is Transcript {
  return row !== null && typeof row === 'object' && 'clip' in row && typeof row.clip === 'string' &&
    'model' in row && typeof row.model === 'string' && 'text' in row && typeof row.text === 'string' &&
    'ms' in row && typeof row.ms === 'number' && Number.isFinite(row.ms) && row.ms >= 0;
}

function readCache(dir: string): string {
  const path = join(dir, 'transcripts.jsonl');
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

function parseCache(raw: string): Map<string, Transcript> {
  const rows = new Map<string, Transcript>();
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    let row: unknown;
    try { row = JSON.parse(line); } catch { continue; }
    if (isTranscript(row)) rows.set(`${row.clip}/${row.model}`, row);
  }
  return rows;
}

export function loadTranscripts(dir: string): Transcript[] {
  return [...parseCache(readCache(dir)).values()];
}

export async function transcribeMissing(
  dir: string, clips: readonly Clip[], models: readonly NamedModel[], options: { spacingMs: number; log: (line: string) => void },
): Promise<Failure[]> {
  const raw = readCache(dir);
  const done = parseCache(raw);
  // Separate the first new record from a final line left incomplete by a crash.
  let separator = raw && !raw.endsWith('\n') ? '\n' : '';
  const failures: Failure[] = [];
  let nextStart = 0;
  for (const clip of clips) {
    const pending = models.filter(model => !done.has(`${clip.name}/${model.name}`));
    if (!pending.length) continue;
    const wait = nextStart - performance.now();
    if (wait > 0) await delay(wait);
    nextStart = performance.now() + options.spacingMs;
    const pcm = normalizePcm(clip.pcm);
    for (const { name: model, stt } of pending) {
      const start = performance.now();
      let text: string;
      try {
        text = await stt.transcribe(pcm);
      } catch (error) {
        failures.push({ clip: clip.name, model, error: String(error) });
        continue;
      }
      const ms = Math.round(performance.now() - start);
      const row = { clip: clip.name, model, text: text.replace(/\s+/g, ' ').trim(), ms };
      appendFileSync(join(dir, 'transcripts.jsonl'), separator + JSON.stringify(row) + '\n');
      separator = '';
      done.set(`${clip.name}/${model}`, row);
      options.log(`${clip.name} ${model} ${ms} ms ${JSON.stringify(row.text.slice(0, 60))}`);
    }
  }
  return failures;
}
