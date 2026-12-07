import { randomUUID } from 'node:crypto';
import { normalizePcm } from './audio.ts';
import type { DeviceDirectory } from './devices.ts';
import { MIN_UPLOAD_BYTES } from './domain.ts';
import type { Card, Device, DeviceId, Draft, Growth, Message, SendError } from './domain.ts';
import { circleSeed, vineIteration } from './growth.ts';
import type { MessageLog } from './message-log.ts';
import { idleCard, noteCard } from './screen.ts';

export interface SpeechToText { transcribe(pcm: Uint8Array): Promise<string> }
export class RelayError extends Error {
  readonly code: SendError;
  constructor(code: SendError, options?: ErrorOptions) {
    super(code, options);
    this.code = code;
  }
}

type RelayDeps = {
  devices: DeviceDirectory;
  log: MessageLog;
  stt: SpeechToText;
  now?: () => Date;
  newId?: () => string;
};
export class VoiceRelay {
  readonly #deps: RelayDeps;
  constructor(deps: RelayDeps) { this.#deps = deps; }

  #now(): Date {
    return this.#deps.now?.() ?? new Date();
  }

  // A board holds at most one draft. A new recording replaces it, and a restart drops it.
  readonly #drafts = new Map<DeviceId, Draft>();

  async draft(from: Device, pcm: Uint8Array): Promise<Draft> {
    if (pcm.byteLength < MIN_UPLOAD_BYTES) throw new RelayError('too_short');
    const { stt, newId = randomUUID } = this.#deps;
    let transcript: string;
    try {
      transcript = await stt.transcribe(normalizePcm(pcm));
    } catch (cause) {
      throw new RelayError('stt_failed', { cause });
    }
    const text = transcript.replace(/\s+/g, ' ').trim();
    if (!text) throw new RelayError('no_speech');
    const draft = { id: newId(), from: from.id, to: from.peers, recordedAt: this.#now().toISOString(), text };
    this.#drafts.set(from.id, draft);
    console.info(`${from.id} draft ${JSON.stringify(text.slice(0, 40))}`);
    return draft;
  }

  send(from: Device, draftId: string): Message {
    const draft = this.#drafts.get(from.id);
    if (draft?.id !== draftId) throw new RelayError('draft_expired');
    const message = { id: draft.id, from: draft.from, to: draft.to, sentAt: this.#now().toISOString(), text: draft.text };
    this.#deps.log.add(message);
    this.#drafts.delete(from.id);
    console.info(`${from.id} -> ${draft.to.join(',')} ${JSON.stringify(draft.text.slice(0, 40))}`);
    return message;
  }

  cancel(from: Device, draftId: string): void {
    if (this.#drafts.get(from.id)?.id === draftId) this.#drafts.delete(from.id);
  }

  resetGrowth(by: Device): void {
    this.#deps.log.addReset({ reset: by.id, at: this.#now().toISOString() });
    console.info(`${by.id} reset the vines`);
  }

  growth(viewer: Device): Growth {
    const { sentAt, resetAt } = this.#deps.log.silenceFor(viewer);
    return {
      seed: circleSeed([viewer.id, ...viewer.peers]),
      iteration: vineIteration(sentAt, viewer.timeZone, this.#now(), resetAt),
    };
  }

  // The newest note between the board and its peers, whichever of them sent it.
  screen(device: Device): Card {
    const { devices } = this.#deps;
    const latest = this.conversation(device, 1).at(0);
    const growth = this.growth(device);
    return latest
      ? noteCard(devices.get(latest.from)!, latest, growth)
      : idleCard(device.peers.map(id => devices.get(id)!), growth);
  }
  conversation(device: Device, limit: number): readonly Message[] {
    return this.#deps.log.conversation(device, limit);
  }
}
