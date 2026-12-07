import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isDeviceId, isDeviceIdList } from './devices.ts';
import type { Device, DeviceId, Message } from './domain.ts';

type Board = Pick<Device, 'id' | 'peers'>;
type Reset = { readonly reset: DeviceId; readonly at: string };
type Silence = { readonly resetAt?: string; readonly sentAt: readonly string[] };

function between(message: Message, board: Board): boolean {
  return message.from === board.id
    ? message.to.some(id => board.peers.includes(id))
    : message.to.includes(board.id) && board.peers.includes(message.from);
}

export class MessageLog {
  readonly #path: string;
  readonly #messages: Message[] = [];
  // `before` counts the messages logged ahead of the reset.
  readonly #resets: (Reset & { readonly before: number })[] = [];

  private constructor(path: string) { this.#path = path; }

  static open(path: string): MessageLog {
    mkdirSync(dirname(path), { recursive: true });
    const log = new MessageLog(path);
    let contents: string;
    try {
      contents = readFileSync(path, 'utf8');
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return log;
      throw error;
    }
    for (const line of contents.split('\n')) {
      if (!line) continue;
      try {
        const row = JSON.parse(line);
        if (!row || typeof row !== 'object') continue;
        if (isDeviceId(row.reset) && typeof row.at === 'string' && Number.isFinite(Date.parse(row.at))) {
          log.#resets.push({ reset: row.reset, at: row.at, before: log.#messages.length });
          continue;
        }
        const { id, from, sentAt, text } = row;
        const to = typeof row.to === 'string' ? [row.to] : row.to;
        if (typeof id === 'string' && isDeviceId(from) && isDeviceIdList(to) && typeof text === 'string' &&
            typeof sentAt === 'string' && Number.isFinite(Date.parse(sentAt))) {
          log.#messages.push({ id, from, to, sentAt, text });
        }
      } catch {
        // A crash can leave an incomplete record. Keep the preceding notes readable.
      }
    }
    if (contents && !contents.endsWith('\n')) appendFileSync(path, '\n');
    return log;
  }

  add(message: Message): void {
    appendFileSync(this.#path, JSON.stringify(message) + '\n');
    this.#messages.push(message);
  }
  addReset(reset: Reset): void {
    appendFileSync(this.#path, JSON.stringify(reset) + '\n');
    this.#resets.push({ ...reset, before: this.#messages.length });
  }
  // The notes that count toward the vines. A reset of the board or a peer discards the earlier ones.
  silenceFor(board: Board): Silence {
    const reset = this.#resets.findLast(r => r.reset === board.id || board.peers.includes(r.reset));
    const notes = this.#messages.slice(reset?.before ?? 0).filter(m => between(m, board));
    return { resetAt: reset?.at, sentAt: notes.map(m => m.sentAt) };
  }
  conversation(board: Board, limit: number): readonly Message[] {
    if (limit <= 0) return [];
    return this.#messages.filter(m => between(m, board)).slice(-limit);
  }
}
