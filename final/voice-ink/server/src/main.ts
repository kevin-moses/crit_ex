import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSpeechToText, DEFAULT_STT_MODEL, parseSttModel } from './stt.ts';
import { DeviceDirectory } from './devices.ts';
import { createApp } from './http.ts';
import { MessageLog } from './message-log.ts';
import { VoiceRelay } from './relay.ts';

function main() {
  const model = parseSttModel(process.env.STT_MODEL?.trim() || DEFAULT_STT_MODEL);
  const stt = createSpeechToText(model, process.env);
  console.info(`speech-to-text: ${model}`);
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be 1 to 65535');
  const devicesJson = process.env.DEVICES_JSON?.trim() || readFileSync(process.env.DEVICES_FILE ?? 'devices.json', 'utf8');
  const devices = DeviceDirectory.parse(JSON.parse(devicesJson));
  const log = MessageLog.open(join(process.env.DATA_DIR ?? 'data', 'messages.jsonl'));
  const now = () => new Date();
  const relay = new VoiceRelay({ devices, log, stt, now });
  createApp({ devices, relay, now }).listen(port, error => {
    if (error) {
      console.error(String(error));
      process.exitCode = 1;
      return;
    }
    console.info(`Listening on port ${port}`);
  });
}

try {
  main();
} catch (error) {
  console.error(String(error));
  process.exitCode = 1;
}
