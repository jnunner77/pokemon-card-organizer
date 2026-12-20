import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { JsonReadCounter } from '#infrastructure/catalog/read-counter-file.ts';

let dir = '';
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'read-counter-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("today's count of readings with Claude, in a file", () => {
  it('is saved and loaded again, privately, with no temporary file left', () => {
    const file = path.join(dir, 'card-reader-usage.json');
    const counter = new JsonReadCounter(file);
    counter.save({ day: '2026-10-03', reads: 7 });
    assert.deepEqual(new JsonReadCounter(file).load(), { day: '2026-10-03', reads: 7 });
    counter.save({ day: '2026-10-03', reads: 8 });
    assert.deepEqual(counter.load(), { day: '2026-10-03', reads: 8 });
    assert.deepEqual(fs.readdirSync(dir), ['card-reader-usage.json']);
    assert.equal(fs.statSync(file).mode & 0o077, 0);
  });

  it('is nothing when the file is missing or garbled', () => {
    const file = path.join(dir, 'usage.json');
    assert.equal(new JsonReadCounter(file).load(), null);
    for (const text of ['{nope', 'null', '[]', '{"day":"2026-10-03"}', '{"day":"2026-10-03","reads":-1}', '{"day":3,"reads":1}']) {
      fs.writeFileSync(file, text);
      assert.equal(new JsonReadCounter(file).load(), null, text);
    }
  });
});
