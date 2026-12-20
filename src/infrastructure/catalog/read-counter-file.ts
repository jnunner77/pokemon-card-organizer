import fs from 'node:fs';
import type { PhotoReadCounter } from '#application/catalog/ports.ts';
import type { ReadsToday } from '#domain/catalog/photo-reads.ts';
import { writePrivate } from '../private-file.ts';

/** How many readings with Claude were made today, as a small file in the data directory (it survives restarts). */
export class JsonReadCounter implements PhotoReadCounter {
  readonly #file: string;

  constructor(file: string) {
    this.#file = file;
  }

  /** The saved count; null when the file is missing or isn't what this wrote. */
  load(): ReadsToday | null {
    try {
      const raw: unknown = JSON.parse(fs.readFileSync(this.#file, 'utf8'));
      if (typeof raw !== 'object' || raw === null) return null;
      const { day, reads } = raw as Record<string, unknown>;
      return typeof day === 'string' && typeof reads === 'number' && Number.isInteger(reads) && reads >= 0 ? { day, reads } : null;
    } catch {
      return null;
    }
  }

  /** Replace the count, atomically. */
  save(reads: ReadsToday): void {
    writePrivate(this.#file, JSON.stringify({ day: reads.day, reads: reads.reads }));
  }
}
