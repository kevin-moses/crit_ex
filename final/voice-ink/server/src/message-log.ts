import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isDeviceId, isDeviceIdList } from './devices.ts';
import type { Device, Message } from './domain.ts';

type Board = Pick<Device, 'id' | 'peers'>;

function between(message: Message, board: Board): boolean {
  return message.from === board.id
    ? message.to.some(id => board.peers.includes(id))
    : message.to.includes(board.id) && board.peers.includes(message.from);
}

export class MessageLog {
  readonly #path: string;
  readonly #messages: Message[] = [];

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
  latestFor(board: Board): Message | undefined {
    return this.#messages.findLast(m => m.to.includes(board.id) && board.peers.includes(m.from));
  }
  conversation(board: Board, limit: number): readonly Message[] {
    if (limit <= 0) return [];
    return this.#messages.filter(m => between(m, board)).slice(-limit);
  }
}
