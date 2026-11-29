import { CartesiaSpeechToText } from './cartesia.ts';
import { GroqSpeechToText } from './groq.ts';
import { DeepgramSpeechToText } from './deepgram.ts';
import type { SpeechToText } from './relay.ts';

type Entry = { keyVar: string; create: (apiKey: string) => SpeechToText };

export const STT_MODELS = {
  'cartesia-ink-whisper': { keyVar: 'CARTESIA_API_KEY', create: apiKey => new CartesiaSpeechToText({ apiKey }) },
  'groq-whisper-large-v3-turbo': { keyVar: 'GROQ_API_KEY', create: apiKey => new GroqSpeechToText({ apiKey, model: 'whisper-large-v3-turbo' }) },
  'groq-whisper-large-v3': { keyVar: 'GROQ_API_KEY', create: apiKey => new GroqSpeechToText({ apiKey, model: 'whisper-large-v3' }) },
  'deepgram-nova-3': { keyVar: 'DEEPGRAM_API_KEY', create: apiKey => new DeepgramSpeechToText({ apiKey, model: 'nova-3' }) },
} satisfies Record<string, Entry>;

export type SttModel = keyof typeof STT_MODELS;
export const DEFAULT_STT_MODEL: SttModel = 'cartesia-ink-whisper';

export function parseSttModel(name: string): SttModel {
  if (!Object.hasOwn(STT_MODELS, name)) throw new Error(`STT_MODEL must be one of ${Object.keys(STT_MODELS).join(', ')}`);
  return name as SttModel;
}

export function createSpeechToText(model: SttModel, env: Record<string, string | undefined>): SpeechToText {
  const { keyVar, create } = STT_MODELS[model];
  const apiKey = env[keyVar]?.trim();
  if (!apiKey) throw new Error(`Set ${keyVar} to use ${model}`);
  return create(apiKey);
}
