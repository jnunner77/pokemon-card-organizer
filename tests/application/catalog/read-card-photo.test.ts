import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ReadCardPhoto } from '#application/catalog/read-card-photo.ts';
import { ShowPhotoReader } from '#application/catalog/show-photo-reader.ts';
import { SourceUnavailable } from '#application/catalog/ports.ts';
import { FakeCardPhotoReader, MemoryReadCounter } from '#infrastructure/memory/catalog.ts';
import { MemoryAdminSettings, MemoryTokenVault } from '#infrastructure/memory/admin.ts';

const KEY = 'sk-ant-test-' + 'x'.repeat(24);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

function setUp(o: { readonly key?: string | null; readonly limit?: number } = {}) {
  const key = new MemoryTokenVault();
  if (o.key !== null) key.write(o.key ?? KEY);
  const reader = new FakeCardPhotoReader();
  const counter = new MemoryReadCounter();
  const settings = new MemoryAdminSettings();
  const logged: string[] = [];
  const clock = { now: () => new Date('2026-10-03T12:00:00.000Z') };
  const deps = { key, reader, counter, clock, log: { info: (m: string) => void logged.push(`info ${m}`), warn: (m: string) => void logged.push(`warn ${m}`) }, settings, defaultLimit: o.limit ?? 100, defaultModel: 'claude-sonnet-5-5' as const };
  return { reader, counter, settings, logged, read: new ReadCardPhoto(deps), show: new ShowPhotoReader(deps) };
}

describe('reading a card photo with Claude', () => {
  it('reads it and says how many readings are left, once the key is saved', async () => {
    const a = setUp();
    const r = await a.read.execute({ actor: 'ash', bytes: JPEG });
    assert.deepEqual(r, { ok: true, value: { reading: { name: 'Pikachu', setCode: 'SVI', number: '063/198', language: 'en' }, readsLeft: 99 } });
    assert.deepEqual(a.counter.saved, { day: '2026-10-03', reads: 1 });
    assert.deepEqual(a.logged, ['info ash read a card photo with Claude (claude-sonnet-5-5, 1 of 100 today)']);
    assert.equal(a.reader.asked[0]?.key, KEY);
    assert.equal(a.reader.asked[0]?.model, 'claude-sonnet-5-5');
  });

  it('reads with the model an administrator saved, from the next scan on, and the default again once it is cleared', async () => {
    const a = setUp();
    a.settings.set({ cardReaderModel: 'claude-haiku-5-5' });
    await a.read.execute({ actor: 'ash', bytes: JPEG });
    a.settings.set({ cardReaderModel: null });
    await a.read.execute({ actor: 'ash', bytes: JPEG });
    assert.deepEqual(a.reader.asked.map((q) => q.model), ['claude-haiku-5-5', 'claude-sonnet-5-5']);
    assert.match(a.logged[0] ?? '', /\(claude-haiku-5-5, 1 of 100 today\)/);
  });

  it('is off without a key, and asks nobody', async () => {
    const a = setUp({ key: null });
    assert.deepEqual(await a.read.execute({ actor: 'ash', bytes: JPEG }), { ok: false, error: { code: 'READER_OFF' } });
    assert.equal(a.reader.asked.length, 0);
    assert.equal(a.counter.saved, null);
  });

  it('refuses what is not a JPEG without spending a reading', async () => {
    const a = setUp();
    assert.deepEqual(await a.read.execute({ actor: 'ash', bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47]) }), { ok: false, error: { code: 'NOT_A_JPEG' } });
    assert.equal(a.counter.saved, null);
    assert.equal(a.reader.asked.length, 0);
  });

  it('refuses at the daily limit, without asking Claude', async () => {
    const a = setUp({ limit: 2 });
    a.counter.saved = { day: '2026-10-03', reads: 2 };
    assert.deepEqual(await a.read.execute({ actor: 'ash', bytes: JPEG }), { ok: false, error: { code: 'DAILY_LIMIT_REACHED', limit: 2 } });
    assert.equal(a.reader.asked.length, 0);
  });

  it('answers that the key was refused when Anthropic says 401 or 403', async () => {
    for (const status of [401, 403]) {
      const a = setUp();
      a.reader.failure = new SourceUnavailable('invalid x-api-key', status);
      assert.deepEqual(await a.read.execute({ actor: 'ash', bytes: JPEG }), { ok: false, error: { code: 'READER_KEY_REFUSED' } });
      assert.deepEqual(a.counter.saved, { day: '2026-10-03', reads: 1 });
      assert.ok(a.logged.every((l) => !l.includes(KEY)));
    }
  });

  it('answers unavailable with its message for any other failure, and still counts the reading', async () => {
    const a = setUp();
    a.reader.failure = new SourceUnavailable("Couldn't reach Claude: timed out");
    assert.deepEqual(await a.read.execute({ actor: 'ash', bytes: JPEG }), { ok: false, error: { code: 'READER_UNAVAILABLE', message: "Couldn't reach Claude: timed out" } });
    a.reader.failure = new SourceUnavailable('Overloaded', 529);
    assert.deepEqual(await a.read.execute({ actor: 'ash', bytes: JPEG }), { ok: false, error: { code: 'READER_UNAVAILABLE', message: 'Overloaded' } });
    assert.deepEqual(a.counter.saved, { day: '2026-10-03', reads: 2 });
  });

  it('lets other failures through', async () => {
    const a = setUp();
    a.reader.failure = new TypeError('a bug');
    await assert.rejects(a.read.execute({ actor: 'ash', bytes: JPEG }), TypeError);
  });

  it('is not read when Claude refuses, runs out of room or reads nothing usable', async () => {
    const a = setUp();
    for (const why of ['refusal', 'max_tokens', 'no-text'] as const) {
      a.reader.answer = { outcome: 'not-read', why };
      assert.deepEqual(await a.read.execute({ actor: 'ash', bytes: JPEG }), { ok: false, error: { code: 'NOT_READ' } });
    }
    a.reader.answer = { outcome: 'read', raw: { name: '', setCode: '', number: '', language: 'unknown' } };
    assert.deepEqual(await a.read.execute({ actor: 'ash', bytes: JPEG }), { ok: false, error: { code: 'NOT_READ' } });
  });

  it('never logs the photo or the key', async () => {
    const a = setUp();
    await a.read.execute({ actor: 'ash', bytes: JPEG });
    const all = a.logged.join('\n');
    assert.ok(!all.includes(KEY) && !all.includes(Buffer.from(JPEG).toString('base64')));
  });
});

describe('whether reading with Claude is on', () => {
  it('is on with a key, with the readings left today', () => {
    const a = setUp();
    assert.deepEqual(a.show.execute(), { available: true, readsLeft: 100 });
    a.counter.saved = { day: '2026-10-03', reads: 40 };
    assert.deepEqual(a.show.execute(), { available: true, readsLeft: 60 });
    a.counter.saved = { day: '2026-10-02', reads: 100 };
    assert.deepEqual(a.show.execute(), { available: true, readsLeft: 100 });
  });

  it('is off without a key', () => {
    assert.deepEqual(setUp({ key: null }).show.execute(), { available: false, readsLeft: 100 });
  });

  it('is off when the limit is 0, even with a key, and never asks Claude', async () => {
    const a = setUp({ limit: 0 });
    assert.deepEqual(a.show.execute(), { available: false, readsLeft: 0 });
    assert.deepEqual(await a.read.execute({ actor: 'ash', bytes: JPEG }), { ok: false, error: { code: 'DAILY_LIMIT_REACHED', limit: 0 } });
    assert.equal(a.reader.asked.length, 0);
  });

  it('has none left at the limit', () => {
    const a = setUp({ limit: 5 });
    a.counter.saved = { day: '2026-10-03', reads: 5 };
    assert.deepEqual(a.show.execute(), { available: true, readsLeft: 0 });
  });

  it('uses the limit saved in Administration at once, without being rebuilt', async () => {
    const a = setUp();
    a.settings.set({ cardReaderDailyLimit: 2 });
    a.counter.saved = { day: '2026-10-03', reads: 2 };
    assert.deepEqual(await a.read.execute({ actor: 'ash', bytes: JPEG }), { ok: false, error: { code: 'DAILY_LIMIT_REACHED', limit: 2 } });
    assert.deepEqual(a.show.execute(), { available: true, readsLeft: 0 });
    a.settings.set({ cardReaderDailyLimit: 5 });
    assert.deepEqual(a.show.execute(), { available: true, readsLeft: 3 });
    const r = await a.read.execute({ actor: 'ash', bytes: JPEG });
    assert.ok(r.ok && r.value.readsLeft === 2);
    assert.deepEqual(a.logged, ['info ash read a card photo with Claude (claude-sonnet-5-5, 3 of 5 today)']);
  });

  it('is off when the saved limit is 0, and back on when it is raised', () => {
    const a = setUp();
    a.settings.set({ cardReaderDailyLimit: 0 });
    assert.deepEqual(a.show.execute(), { available: false, readsLeft: 0 });
    a.settings.set({ cardReaderDailyLimit: null });
    assert.deepEqual(a.show.execute(), { available: true, readsLeft: 100 });
  });
});
