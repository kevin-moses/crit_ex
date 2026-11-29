import { PCM_SAMPLE_RATE } from './domain.ts';

export function normalizePcm(pcm: Uint8Array): Uint8Array {
  const count = Math.floor(pcm.byteLength / 2);
  const input = new DataView(pcm.buffer, pcm.byteOffset, count * 2);
  const output = new Uint8Array(count * 2);
  const samples = new DataView(output.buffer);
  let sum = 0;
  let min = 32767;
  let max = -32768;
  for (let i = 0; i < count; i++) {
    const sample = input.getInt16(i * 2, true);
    sum += sample;
    min = Math.min(min, sample);
    max = Math.max(max, sample);
  }
  if (max <= min) return output;
  const mean = sum / count;
  const gain = Math.max(1, Math.min(32, 29491 / Math.max(max - mean, mean - min)));
  for (let i = 0; i < count; i++) {
    const value = Math.round((input.getInt16(i * 2, true) - mean) * gain);
    samples.setInt16(i * 2, Math.max(-32768, Math.min(32767, value)), true);
  }
  return output;
}

export function encodeWav(pcm: Uint8Array): Uint8Array<ArrayBuffer> {
  const size = pcm.byteLength - pcm.byteLength % 2;
  const wav = Buffer.alloc(44 + size);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + size, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(PCM_SAMPLE_RATE, 24);
  wav.writeUInt32LE(PCM_SAMPLE_RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(size, 40);
  wav.set(pcm.subarray(0, size), 44);
  return wav;
}

export function decodeWav(bytes: Uint8Array): Uint8Array {
  const wav = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (wav.length < 12 || wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE') {
    throw new Error('not a WAV file');
  }
  const end = wav.readUInt32LE(4) + 8;
  let hasFormat = false;
  for (let offset = 12; offset + 8 <= Math.min(wav.length, end);) {
    const chunk = wav.toString('latin1', offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + size > Math.min(wav.length, end)) throw new Error(`truncated ${chunk} chunk`);
    if (chunk === 'fmt ') {
      if (size < 16 || wav.readUInt16LE(start) !== 1 || wav.readUInt16LE(start + 2) !== 1 ||
          wav.readUInt32LE(start + 4) !== PCM_SAMPLE_RATE || wav.readUInt16LE(start + 14) !== 16) {
        throw new Error('expected 16 kHz mono 16-bit PCM');
      }
      hasFormat = true;
    }
    if (chunk === 'data') {
      if (!hasFormat) throw new Error('missing fmt chunk before data');
      return bytes.subarray(start, start + size - size % 2);
    }
    offset = start + size + size % 2;
  }
  throw new Error('missing data chunk');
}
