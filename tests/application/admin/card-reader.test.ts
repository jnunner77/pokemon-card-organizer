import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { setUp } from './fixtures.ts';

const KEY = 'sk-ant-test-' + 'x'.repeat(24);

describe("the Anthropic key in Administration → Scan", () => {
  it('is saved only once Anthropic accepts it, and never logged', async () => {
    const a = setUp();
    assert.deepEqual(await a.saveKey.execute({ actor: 'ash', body: { key: 'short' } }), { ok: false, error: { code: 'INVALID_SETTING', message: "That isn't an Anthropic API key: copy the key (it starts with sk-ant-) from the Claude Console's API keys page." } });
    assert.deepEqual(await a.saveKey.execute({ actor: 'ash', body: { key: KEY } }), { ok: false, error: { code: 'KEY_REFUSED' } });
    a.anthropic.failure = 'timed out';
    assert.deepEqual(await a.saveKey.execute({ actor: 'ash', body: { key: KEY } }), { ok: false, error: { code: 'KEY_CHECK_FAILED', message: 'timed out' } });
    assert.equal(a.anthropicKey.read(), null);
    a.anthropic.failure = null;
    a.anthropic.known.add(KEY);
    assert.deepEqual(await a.saveKey.execute({ actor: 'ash', body: { key: ` ${KEY} ` } }), { ok: true, value: { key: { set: true, savedAt: '2026-10-03T12:00:00.000Z' } } });
    assert.equal(a.anthropicKey.read(), KEY);
    const logged = a.log.query({ cat: 'admin' });
    assert.deepEqual(logged.map((e) => e.msg), ['ash saved the Anthropic API key']);
    assert.ok(!JSON.stringify(logged).includes(KEY));
  });

  it('is removed, and logged', async () => {
    const a = setUp();
    a.anthropicKey.write(KEY);
    assert.deepEqual(a.removeKey.execute({ actor: 'ash' }), { ok: true, value: { key: { set: false, savedAt: null } } });
    assert.equal(a.anthropicKey.read(), null);
    assert.deepEqual(a.log.query({ cat: 'admin' }).map((e) => e.msg), ['ash removed the Anthropic API key']);
  });

  it('is shown as whether it is saved and when, with the model and today’s readings, never the key', () => {
    const a = setUp();
    a.anthropicKey.write(KEY);
    a.counter.saved = { day: '2026-10-03', reads: 7 };
    const r = a.readCardReader.execute();
    assert.deepEqual(r, { ok: true, value: { key: { set: true, savedAt: '2026-10-03T12:00:00.000Z' }, model: 'claude-sonnet-5-5', today: { reads: 7, limit: 100 } } });
    assert.ok(!JSON.stringify(r).includes(KEY));
    a.counter.saved = { day: '2026-10-02', reads: 99 };
    assert.deepEqual(a.readCardReader.execute().ok && a.readCardReader.execute(), { ok: true, value: { key: { set: true, savedAt: '2026-10-03T12:00:00.000Z' }, model: 'claude-sonnet-5-5', today: { reads: 0, limit: 100 } } });
  });

  it('is unavailable on a server without Claude card reading', async () => {
    const a = setUp({ cardReader: false });
    const gone = { ok: false, error: { code: 'CARD_READER_UNAVAILABLE' } };
    assert.deepEqual(a.readCardReader.execute(), gone);
    assert.deepEqual(await a.saveKey.execute({ actor: 'ash', body: { key: KEY } }), gone);
    assert.deepEqual(a.removeKey.execute({ actor: 'ash' }), gone);
  });
});
