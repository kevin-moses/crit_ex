import type { Card, Device, Draft, Growth, Message, SendError } from './domain.ts';

export const DRAFT_FOOTER = '(o) SEND            (o)(o) CANCEL';

export const NOTICES = {
  too_short: 'Too short. Hold the button while you talk.',
  no_speech: "Didn't catch that. Hold to retry.",
  stt_failed: "Couldn't send. Try again later.",
  draft_expired: 'That note expired. Hold to record it again.',
} satisfies Record<SendError, string>;

export function noteCard(sender: Pick<Device, 'name'>, message: Pick<Message, 'text'>, growth: Growth): Card {
  return { text: `${sender.name}: ${message.text}`, growth };
}

export function idleCard(peer: Pick<Device, 'name'>, growth: Growth): Card {
  return { text: `Hold the button to talk to ${peer.name}.`, growth };
}

export function noticeCard(error: SendError, growth: Growth): Card {
  return { text: NOTICES[error], growth };
}

export function draftCard(sender: Pick<Device, 'name'>, draft: Pick<Draft, 'text'>, growth: Growth): Card {
  return { ...noteCard(sender, draft, growth), footer: DRAFT_FOOTER };
}
