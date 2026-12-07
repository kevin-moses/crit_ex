import express, { type ErrorRequestHandler, type Response } from 'express';
import type { DeviceDirectory } from './devices.ts';
import { MAX_UPLOAD_BYTES, type Card, type Device } from './domain.ts';
import { bitsToPng, renderFrame } from './render/frame.ts';
import { RelayError, type VoiceRelay } from './relay.ts';
import { secondsUntilWake, WAKE_GRACE_S } from './schedule.ts';
import { draftCard, noticeCard } from './screen.ts';

const STATUS = {
  unknown_device: 404, bad_token: 401, unsupported_media_type: 415, too_large: 413,
  too_short: 422, no_speech: 422, stt_failed: 502, draft_expired: 410, internal: 500,
} as const;

type Dependencies = { devices: DeviceDirectory; relay: VoiceRelay; now: () => Date };
export function createApp({ devices, relay, now }: Dependencies): express.Express {
  const app = express();
  app.disable('etag');
  app.get('/healthz', (_req, res) => { res.json({ ok: true }); });
  const base = '/api/devices/:id';
  app.use(base, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const auth = devices.authenticate(req.params.id, req.headers.authorization);
    if (!auth.ok) {
      res.status(STATUS[auth.reason]).json({ error: auth.reason });
      return;
    }
    res.locals.device = auth.device;
    next();
  });

  function frame(res: Response, device: Device, card: Card, status: number, route: 'screen' | 'reset' | 'draft' | 'send') {
    const bits = renderFrame(card);
    const grace = route === 'screen' || route === 'reset' ? WAKE_GRACE_S : 0;
    const sleep = secondsUntilWake(now(), device.wakeAt, device.timeZone, grace);
    console.info(`${device.id} ${route} sleep ${sleep}s`);
    res.status(status).set('X-Sleep-Seconds', String(sleep)).type('application/octet-stream').send(Buffer.from(bits));
  }

  app.get(base + '/screen', (_req, res) => {
    const device: Device = res.locals.device;
    frame(res, device, relay.screen(device), 200, 'screen');
  });
  app.post(base + '/reset', (_req, res) => {
    const device: Device = res.locals.device;
    relay.resetGrowth(device);
    frame(res, device, relay.screen(device), 200, 'reset');
  });
  app.get(base + '/screen.png', (_req, res) => {
    const bits = renderFrame(relay.screen(res.locals.device));
    res.type('image/png').send(bitsToPng(bits));
  });
  app.get(base + '/messages', (_req, res) => { res.json(relay.conversation(res.locals.device, 20)); });
  function notice(res: Response, device: Device, error: unknown, route: 'draft' | 'send') {
    if (!(error instanceof RelayError)) throw error;
    if (error.cause) console.error(error.cause);
    res.set('X-Error', error.code);
    frame(res, device, noticeCard(error.code, relay.growth(device)), STATUS[error.code], route);
  }
  const audio = express.raw({ type: 'application/octet-stream', limit: MAX_UPLOAD_BYTES });
  app.post(base + '/drafts', audio, async (req, res) => {
    if (!Buffer.isBuffer(req.body)) {
      res.status(STATUS.unsupported_media_type).json({ error: 'unsupported_media_type' });
      return;
    }
    const device: Device = res.locals.device;
    try {
      const draft = await relay.draft(device, req.body);
      res.set('X-Draft-Id', draft.id);
      frame(res, device, draftCard(device, draft, relay.growth(devices.get(draft.to[0])!)), 201, 'draft');
    } catch (error) {
      notice(res, device, error, 'draft');
    }
  });
  app.post(base + '/drafts/:draftId/send', (req, res) => {
    const device: Device = res.locals.device;
    try {
      const message = relay.send(device, String(req.params.draftId));
      res.set('X-Message-Id', message.id);
      frame(res, device, relay.screen(device), 201, 'send');
    } catch (error) {
      notice(res, device, error, 'send');
    }
  });
  app.delete(base + '/drafts/:draftId', (req, res) => {
    relay.cancel(res.locals.device, String(req.params.draftId));
    res.status(204).end();
  });

  const onError: ErrorRequestHandler = (error, _req, res, _next) => {
    const code = error?.type === 'entity.too.large' ? 'too_large' : 'internal';
    if (code === 'internal') console.error(error);
    res.status(STATUS[code]).json({ error: code });
  };
  app.use(onError);
  return app;
}
