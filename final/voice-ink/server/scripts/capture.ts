import { writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import express, { type ErrorRequestHandler } from 'express';
import { MAX_UPLOAD_BYTES, MIN_UPLOAD_BYTES, PCM_SAMPLE_RATE } from '../src/domain.ts';
import { saveClip } from './clips.ts';

const { values: { dir, port } } = parseArgs({ options: {
  dir: { type: 'string', default: 'data/clips' }, port: { type: 'string', default: '3001' },
} });
const portNumber = Number(port);
if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) throw new Error('--port must be 1 to 65535');

const terminal = process.stdin.isTTY ? createInterface({ input: process.stdin, output: process.stdout }) : undefined;
let asking = Promise.resolve();
const app = express();
app.post('/clips', express.raw({ type: 'application/octet-stream', limit: MAX_UPLOAD_BYTES }), (req, res) => {
  if (!req.is('application/octet-stream')) return res.status(415).json({ error: 'unsupported_media_type' });
  if (!Buffer.isBuffer(req.body) || req.body.length < MIN_UPLOAD_BYTES) return res.status(422).json({ error: 'too_short' });
  const clip = saveClip(dir, req.body);
  const seconds = Math.floor(req.body.length / 2) / PCM_SAMPLE_RATE;
  res.status(201).json({ clip, seconds });
  console.info(`Saved ${join(dir, clip + '.wav')}, ${seconds.toFixed(1)} s`);
  const referencePath = join(dir, clip + '.txt');
  if (terminal) {
    asking = asking.then(async () => {
      const answer = await terminal.question(`${clip}: type what you said, or press Enter to skip: `);
      if (answer.trim()) writeFileSync(referencePath, answer.trim() + '\n');
    }).catch(error => console.error(`${error}. Write what you said to ${referencePath}`));
  } else {
    console.info(`Write what you said to ${referencePath}`);
  }
});
const uploadError: ErrorRequestHandler = (error, _req, res, next) => {
  if (error.type === 'entity.too.large') return res.status(413).json({ error: 'too_large' });
  next(error);
};
app.use(uploadError);
app.listen(portNumber, error => {
  if (error) {
    console.error(String(error));
    terminal?.close();
    process.exitCode = 1;
    return;
  }
  for (const addresses of Object.values(networkInterfaces())) {
    for (const { family, address, internal } of addresses ?? []) {
      if (family === 'IPv4' && !internal) console.info(`Set CAPTURE_URL to http://${address}:${portNumber}/clips`);
    }
  }
});
