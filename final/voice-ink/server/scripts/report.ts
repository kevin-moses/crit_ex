import type { Clip, Transcript } from './clips.ts';

export function words(text: string): string[] {
  return text.normalize('NFKC').toLowerCase().replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}']+/gu, ' ')
    .split(/\s+/).map(word => word.replace(/^'+|'+$/g, '')).filter(Boolean);
}

export function wordErrors(reference: string, hypothesis: string): number {
  const expected = words(reference);
  const actual = words(hypothesis);
  let previous = Array.from({ length: actual.length + 1 }, (_, index) => index);
  for (const token of expected) {
    const current = [previous[0] + 1];
    for (let j = 0; j < actual.length; j++) {
      current.push(Math.min(previous[j] + Number(token !== actual[j]), previous[j + 1] + 1, current[j] + 1));
    }
    previous = current;
  }
  return previous[actual.length];
}

function notesWithErrors(clips: readonly Clip[], models: readonly string[], transcripts: readonly Transcript[]) {
  const rows = new Map(transcripts.map(row => [`${row.clip}/${row.model}`, row]));
  return clips.map(clip => {
    const wordCount = words(clip.reference ?? '').length;
    const results = models.map(model => {
      const row = rows.get(`${clip.name}/${model}`);
      const errors = row && wordCount ? wordErrors(clip.reference!, row.text) : undefined;
      return { row, errors };
    });
    return { clip, wordCount, results };
  });
}

function tableRow(cells: (number | string | undefined)[]): string {
  return `| ${cells.map(cell => String(cell ?? '').replaceAll('\\', '\\\\').replaceAll('|', '\\|').replace(/\s+/g, ' ')).join(' | ')} |`;
}

function median(times: number[]): number {
  times.sort((a, b) => a - b);
  const mid = Math.floor(times.length / 2);
  return Math.round((times[mid] + times[Math.floor((times.length - 1) / 2)]) / 2);
}

function summary(notes: ReturnType<typeof notesWithErrors>, models: readonly string[]): string {
  const scored = notes.filter(note => note.wordCount > 0 && note.results.every(result => result.errors !== undefined));
  const wordCount = scored.reduce((sum, note) => sum + note.wordCount, 0);
  const references = notes.filter(note => note.clip.reference).length;
  const countLabel = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'}`;
  const intro = `${countLabel(notes.length, 'clip')}, ${references} with a reference. Scored on ${countLabel(scored.length, 'clip')} with a reference and a transcript from every model (${countLabel(wordCount, 'reference word')}).`;
  if (!wordCount) return intro + '\n\nAdd NNN.txt references to score the models. Rerun the benchmark to fill missing transcripts.';
  const scores = models.map((name, index) => {
    const errors = scored.map(note => note.results[index].errors!);
    const times = notes.flatMap(note => note.results[index].row?.ms ?? []);
    return { name, errors: errors.reduce((sum, n) => sum + n, 0), perfect: errors.filter(n => n === 0).length, latency: median(times) };
  }).sort((a, b) => a.errors - b.errors);
  return [
    `${intro} One word error is ${(100 / wordCount).toFixed(1)}% WER here.`, '',
    '| Model | Word errors | WER | Perfect notes | Median latency |', '| --- | --- | --- | --- | --- |',
    ...scores.map(score => tableRow([score.name, `${score.errors} / ${wordCount}`, `${(100 * score.errors / wordCount).toFixed(1)}%`,
      `${score.perfect} / ${scored.length}`, `${score.latency} ms`])),
  ].join('\n');
}

export function summarize(clips: readonly Clip[], models: readonly string[], transcripts: readonly Transcript[]): string {
  return summary(notesWithErrors(clips, models, transcripts), models);
}

export function renderReport(clips: readonly Clip[], models: readonly string[], transcripts: readonly Transcript[]): string {
  const notes = notesWithErrors(clips, models, transcripts);
  const lines = [
    '# Speech-to-text comparison', '', summary(notes, models), '', '## Word errors per note', '',
    tableRow(['Clip', ...models]), tableRow(['---', ...models.map(() => '---')]),
    ...notes.map(note => tableRow([note.clip.name, ...note.results.map(result => result.errors)])), '', '## Transcripts',
  ];
  for (const { clip, results } of notes) {
    lines.push('', `### ${clip.name}, ${clip.seconds.toFixed(1)} s`, '', `Reference: ${clip.reference ?? `none yet, write ${clip.name}.txt`}`, '',
      '| Model | Errors | Transcript |', '| --- | --- | --- |',
      ...results.map(({ row, errors }, index) => tableRow([models[index], errors, row?.text ?? 'not transcribed, rerun the benchmark'])));
  }
  return lines.join('\n') + '\n';
}
