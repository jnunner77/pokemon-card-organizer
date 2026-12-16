import fs from 'node:fs';
import path from 'node:path';
import type { SealedIndexStore } from '#application/catalog/ports.ts';
import type { IndexedSet, SealedIndexData, SealedIndexItem } from '#domain/catalog/sealed-products.ts';

/** A language's index file in the data directory. It isn't part of backups: it's rebuilt if it's gone. */
export const sealedIndexFileName = (language: 'en' | 'ja'): string => `sealed-products-${language}.json`;

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const isNullableText = (v: unknown): v is string | null => v === null || typeof v === 'string';

// On disk, as short keys and arrays to keep the file small.
function setOf(raw: unknown): IndexedSet | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { g, n, f, c, r: released, m, t } = raw as Record<string, unknown>;
  if (!isInt(g) || !isText(n) || !isText(f) || !isNullableText(c) || !isNullableText(released) || !isText(m) || !isText(t)) return null;
  return { groupId: g, name: n, fullName: f, code: c, released, modifiedOn: m, fetchedAt: t };
}

function itemOf(raw: unknown): SealedIndexItem | null {
  if (!Array.isArray(raw)) return null;
  const [productId, name] = raw as unknown[];
  if (!isInt(productId) || !isText(name)) return null;
  return { productId, name };
}

/** The saved index, checked field by field; null when anything is wrong with it. */
function dataOf(raw: unknown): SealedIndexData | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { v, completedAt, sets } = raw as Record<string, unknown>;
  if (v !== 1 || !isNullableText(completedAt) || !Array.isArray(sets)) return null;
  const out: { set: IndexedSet; items: SealedIndexItem[] }[] = [];
  for (const s of sets as unknown[]) {
    const set = setOf(s);
    const rawItems = (s as { items?: unknown }).items;
    if (!set || !Array.isArray(rawItems)) return null;
    const items: SealedIndexItem[] = [];
    for (const i of rawItems as unknown[]) {
      const item = itemOf(i);
      if (!item) return null;
      items.push(item);
    }
    out.push({ set, items });
  }
  return { version: 1, completedAt, sets: out };
}

/** One language's sealed product index as a file, replaced atomically (written beside it, then renamed). */
export class SealedIndexFile implements SealedIndexStore {
  readonly #file: string;

  constructor(dataDir: string, language: 'en' | 'ja') {
    this.#file = path.join(dataDir, sealedIndexFileName(language));
  }

  async load(): Promise<SealedIndexData | null> {
    let text: string;
    try {
      text = await fs.promises.readFile(this.#file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    try {
      return dataOf(JSON.parse(text) as unknown);
    } catch {
      return null;
    }
  }

  async save(data: SealedIndexData): Promise<void> {
    const disk = {
      v: 1,
      completedAt: data.completedAt,
      sets: data.sets.map((s) => ({
        g: s.set.groupId,
        n: s.set.name,
        f: s.set.fullName,
        c: s.set.code,
        r: s.set.released,
        m: s.set.modifiedOn,
        t: s.set.fetchedAt,
        items: s.items.map((i) => [i.productId, i.name]),
      })),
    };
    const tmp = `${this.#file}.${process.pid}.tmp`;
    await fs.promises.writeFile(tmp, JSON.stringify(disk));
    await fs.promises.rename(tmp, this.#file);
  }
}
