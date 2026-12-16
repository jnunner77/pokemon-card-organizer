import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { SealedIndexData } from '#domain/catalog/sealed-products.ts';
import { SealedIndexFile, sealedIndexFileName } from '#infrastructure/catalog/sealed-index-file.ts';

let dir = '';
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sealed-index-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const data: SealedIndexData = {
  version: 1,
  completedAt: '2026-11-18T21:05:00.000Z',
  sets: [
    {
      set: { groupId: 2, name: 'Surging Sparks', fullName: 'SV08: Surging Sparks', code: 'SSP', released: '2024-11-08', modifiedOn: 'm1', fetchedAt: '2026-11-18T21:00:00.000Z' },
      items: [{ productId: 223, name: 'Booster Box' }, { productId: 224, name: 'Greninja Tin' }],
    },
    { set: { groupId: 3, name: 'Old', fullName: 'Old', code: null, released: null, modifiedOn: '', fetchedAt: '2026-11-18T21:00:00.000Z' }, items: [] },
  ],
};

describe('the sealed product index file', () => {
  it('saves and loads the index, leaving no temporary file behind', async () => {
    const file = new SealedIndexFile(dir, 'en');
    await file.save(data);
    assert.deepEqual(fs.readdirSync(dir), ['sealed-products-en.json']);
    assert.deepEqual(await file.load(), data);
    await file.save({ ...data, completedAt: null });
    assert.equal((await file.load())?.completedAt, null);
    assert.deepEqual(fs.readdirSync(dir), ['sealed-products-en.json']);
  });

  it('keeps each language in its own file', async () => {
    await new SealedIndexFile(dir, 'en').save(data);
    assert.equal(await new SealedIndexFile(dir, 'ja').load(), null);
    await new SealedIndexFile(dir, 'ja').save({ ...data, completedAt: null });
    assert.deepEqual(fs.readdirSync(dir).sort(), ['sealed-products-en.json', 'sealed-products-ja.json']);
    assert.equal((await new SealedIndexFile(dir, 'en').load())?.completedAt, data.completedAt);
  });

  it('is compact', async () => {
    await new SealedIndexFile(dir, 'ja').save(data);
    const text = fs.readFileSync(path.join(dir, sealedIndexFileName('ja')), 'utf8');
    assert.ok(!text.includes('\n'));
    assert.deepEqual(JSON.parse(text).sets[0].items[0], [223, 'Booster Box']);
  });

  it('loads nothing when the file is missing, damaged or from another version', async () => {
    const file = new SealedIndexFile(dir, 'en');
    assert.equal(await file.load(), null);
    const at = path.join(dir, sealedIndexFileName('en'));
    const set = { g: 1, n: 'a', f: 'a', c: null, r: null, m: '', t: '' };
    for (const bad of ['{nope', '[]', 'null', JSON.stringify({ v: 2, completedAt: null, sets: [] }), JSON.stringify({ v: 1, completedAt: 5, sets: [] }), JSON.stringify({ v: 1, completedAt: null, sets: [{ g: 'x' }] }), JSON.stringify({ v: 1, completedAt: null, sets: [{ ...set, items: [[1]] }] }), JSON.stringify({ v: 1, completedAt: null, sets: [set] })]) {
      fs.writeFileSync(at, bad);
      assert.equal(await file.load(), null, bad);
    }
  });
});
