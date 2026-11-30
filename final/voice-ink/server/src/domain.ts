export type DeviceId = string & { readonly __brand: 'DeviceId' };
export type TimeZone = string & { readonly __brand: 'TimeZone' };
export type WakeTime = { readonly hour: number; readonly minute: number };
export type OneOrMore<T> = readonly [T, ...T[]];

export const PANEL = { width: 296, height: 128 } as const;
export const FRAME_BYTES = Math.ceil(PANEL.width / 8) * PANEL.height;
export const PCM_SAMPLE_RATE = 16_000;
export const MIN_UPLOAD_BYTES = 9600;
export const MAX_UPLOAD_BYTES = 512_000;

export type Device = {
  readonly id: DeviceId;
  readonly name: string;
  readonly peers: OneOrMore<DeviceId>;
  readonly wakeAt: WakeTime;
  readonly timeZone: TimeZone;
};

export type Message = {
  readonly id: string;
  readonly from: DeviceId;
  readonly to: OneOrMore<DeviceId>;
  readonly sentAt: string;
  readonly text: string;
};

export type Draft = Omit<Message, 'sentAt'> & { readonly recordedAt: string };

export type Growth = { readonly seed: number; readonly iteration: number };
export type Card = { readonly text: string; readonly growth: Growth; readonly footer?: string };

export type SendError = 'too_short' | 'no_speech' | 'stt_failed' | 'draft_expired';
