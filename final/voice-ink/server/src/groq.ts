import { encodeWav } from './audio.ts';
import type { SpeechToText } from './relay.ts';

type Options = { apiKey: string; model: 'whisper-large-v3' | 'whisper-large-v3-turbo'; baseUrl?: string; timeoutMs?: number };

export class GroqSpeechToText implements SpeechToText {
  readonly #options: Options;
  constructor(options: Options) { this.#options = options; }

  async transcribe(pcm: Uint8Array): Promise<string> {
    const { apiKey, model, baseUrl = 'https://api.groq.com', timeoutMs = 30_000 } = this.#options;
    const body = new FormData();
    body.set('file', new Blob([encodeWav(pcm)], { type: 'audio/wav' }), 'audio.wav');
    body.set('model', model);
    body.set('language', 'en');
    body.set('response_format', 'json');
    const response = await fetch(new URL('/openai/v1/audio/transcriptions', baseUrl), {
      method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, body, signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`Groq STT ${response.status}: ${(await response.text()).slice(0, 200)}`);
    const json: unknown = await response.json();
    if (!json || typeof json !== 'object' || !('text' in json) || typeof json.text !== 'string') {
      throw new Error('Groq STT response requires a text string');
    }
    return json.text;
  }
}
