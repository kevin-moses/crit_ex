import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createSpeechToText, parseSttModel, STT_MODELS } from '../src/stt.ts';
import { loadClips, loadTranscripts, transcribeMissing } from './clips.ts';
import { renderReport, summarize } from './report.ts';

async function main() {
  const { values } = parseArgs({ options: { dir: { type: 'string', default: 'data/clips' }, models: { type: 'string' } } });
  const names = values.models !== undefined
    ? [...new Set(values.models.split(',').map(name => parseSttModel(name.trim())))]
    : Object.keys(STT_MODELS).map(parseSttModel).filter(name => {
      const { keyVar } = STT_MODELS[name];
      if (process.env[keyVar]?.trim()) return true;
      console.info(`Skipping ${name}: ${keyVar} is not set`);
      return false;
    });
  if (!names.length) throw new Error('Set GROQ_API_KEY, DEEPGRAM_API_KEY or CARTESIA_API_KEY in .env');
  const models = names.map(name => ({ name, stt: createSpeechToText(name, process.env) }));
  const clips = loadClips(values.dir);
  if (!clips.length) throw new Error(`No clips in ${values.dir}. Record some with npm run capture.`);
  const failures = await transcribeMissing(values.dir, clips, models, { spacingMs: 3200, log: console.info });
  for (const { clip, model, error } of failures) console.error(`${clip} ${model}: ${error}`);
  const transcripts = loadTranscripts(values.dir);
  const path = join(values.dir, 'report.md');
  writeFileSync(path, renderReport(clips, names, transcripts));
  console.info(summarize(clips, names, transcripts));
  console.info(`Full report: ${path}`);
  if (failures.length) {
    console.error(`${failures.length} transcription${failures.length === 1 ? '' : 's'} failed. Run npm run benchmark again to retry.`);
    process.exitCode = 1;
  }
}

main().catch(error => {
  console.error(String(error));
  process.exitCode = 1;
});
