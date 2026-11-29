import { encodeWav } from './audio.ts';
import type { SpeechToText } from './relay.ts';

type Options = { apiKey: string; model: 'nova-3'; baseUrl?: string; timeoutMs?: number };

export class DeepgramSpeechToText implements SpeechToText {
  readonly #options: Options;
  constructor(options: Options) { this.#options = options; }

  async transcribe(pcm: Uint8Array): Promise<string> {
    const { apiKey, model, baseUrl = 'https://api.deepgram.com', timeoutMs = 30_000 } = this.#options;
    const url = new URL('/v1/listen', baseUrl);
    url.search = new URLSearchParams({ model, language: 'en', smart_format: 'true' }).toString();
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Token ${apiKey}`, 'Content-Type': 'audio/wav' },
      body: encodeWav(pcm),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`Deepgram STT ${response.status}: ${(await response.text()).slice(0, 200)}`);
    const json = await response.json();
    const text: unknown = json?.results?.channels?.[0]?.alternatives?.[0]?.transcript;
    if (typeof text !== 'string') throw new Error('Deepgram STT response requires a transcript string');
    return text;
  }
}
