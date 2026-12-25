import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CARD_READER_MODELS } from '#domain/catalog/card-reader-models.ts';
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
    assert.deepEqual(r, { ok: true, value: { key: { set: true, savedAt: '2026-10-03T12:00:00.000Z' }, model: 'claude-sonnet-5-5', today: { reads: 7, limit: 100 }, dailyLimit: { saved: null, serverDefault: 100 }, readerModel: { saved: null, serverDefault: 'claude-sonnet-5-5', choices: CARD_READER_MODELS } } });
    assert.ok(!JSON.stringify(r).includes(KEY));
    a.counter.saved = { day: '2026-10-02', reads: 99 };
    assert.deepEqual(a.readCardReader.execute().ok && a.readCardReader.execute(), { ok: true, value: { key: { set: true, savedAt: '2026-10-03T12:00:00.000Z' }, model: 'claude-sonnet-5-5', today: { reads: 0, limit: 100 }, dailyLimit: { saved: null, serverDefault: 100 }, readerModel: { saved: null, serverDefault: 'claude-sonnet-5-5', choices: CARD_READER_MODELS } } });
  });

  it('is unavailable on a server without Claude card reading', async () => {
    const a = setUp({ cardReader: false });
    const gone = { ok: false, error: { code: 'CARD_READER_UNAVAILABLE' } };
    assert.deepEqual(a.readCardReader.execute(), gone);
    assert.deepEqual(await a.saveKey.execute({ actor: 'ash', body: { key: KEY } }), gone);
    assert.deepEqual(a.removeKey.execute({ actor: 'ash' }), gone);
    assert.deepEqual(a.changeLimit.execute({ actor: 'ash', body: { limit: 5 } }), gone);
    assert.deepEqual(a.changeModel.execute({ actor: 'ash', body: { model: 'claude-haiku-5-5' } }), gone);
  });

  it('has its daily limit changed, back to the server default, and logged', () => {
    const a = setUp();
    a.counter.saved = { day: '2026-10-03', reads: 7 };
    const saved = a.changeLimit.execute({ actor: 'ash', body: { limit: 250 } });
    assert.ok(saved.ok);
    assert.deepEqual(saved.value.today, { reads: 7, limit: 250 });
    assert.deepEqual(saved.value.dailyLimit, { saved: 250, serverDefault: 100 });
    assert.equal(a.settings.get().cardReaderDailyLimit, 250);
    const back = a.changeLimit.execute({ actor: 'ash', body: { limit: null } });
    assert.ok(back.ok);
    assert.deepEqual(back.value.today, { reads: 7, limit: 100 });
    assert.deepEqual(back.value.dailyLimit, { saved: null, serverDefault: 100 });
    assert.deepEqual(a.log.query({ cat: 'admin' }).map((e) => e.msg).reverse(), ['ash set the most readings with Claude a day to 250', "ash set the readings with Claude a day back to the server's default (100)"]);
  });

  it('refuses a bad daily limit and changes nothing', () => {
    const a = setUp();
    a.changeLimit.execute({ actor: 'ash', body: { limit: 5 } });
    for (const body of [{ limit: -1 }, { limit: 1.5 }, { limit: 10001 }, { limit: 'x' }, { limit: 1, extra: true }, 'x']) {
      const r = a.changeLimit.execute({ actor: 'ash', body });
      assert.ok(!r.ok && r.error.code === 'INVALID_SETTING', JSON.stringify(body));
    }
    assert.equal(a.settings.get().cardReaderDailyLimit, 5);
    assert.equal(a.log.query({ cat: 'admin' }).length, 1);
  });

  it('has its model chosen, back to the server default, and logged', () => {
    const a = setUp();
    const saved = a.changeModel.execute({ actor: 'ash', body: { model: 'claude-haiku-5-5' } });
    assert.ok(saved.ok);
    assert.equal(saved.value.model, 'claude-haiku-5-5');
    assert.deepEqual(saved.value.readerModel, { saved: 'claude-haiku-5-5', serverDefault: 'claude-sonnet-5-5', choices: CARD_READER_MODELS });
    assert.equal(a.settings.get().cardReaderModel, 'claude-haiku-5-5');
    const back = a.changeModel.execute({ actor: 'ash', body: { model: null } });
    assert.ok(back.ok);
    assert.equal(back.value.model, 'claude-sonnet-5-5');
    assert.equal(back.value.readerModel.saved, null);
    assert.deepEqual(a.log.query({ cat: 'admin' }).map((e) => e.msg).reverse(), ['ash set the model that reads scanned cards to Claude Haiku 5.5 (claude-haiku-5-5)', "ash set the model that reads scanned cards back to the server's default (claude-sonnet-5-5)"]);
  });

  it('refuses a model that is not on the list and changes nothing', () => {
    const a = setUp();
    a.changeModel.execute({ actor: 'ash', body: { model: 'claude-opus-5-5' } });
    for (const body of [{ model: 'gpt-4o' }, { model: 5 }, {}, { model: 'claude-haiku-5-5', extra: true }, 'x']) {
      const r = a.changeModel.execute({ actor: 'ash', body });
      assert.ok(!r.ok && r.error.code === 'INVALID_SETTING', JSON.stringify(body));
    }
    assert.equal(a.settings.get().cardReaderModel, 'claude-opus-5-5');
    assert.equal(a.log.query({ cat: 'admin' }).length, 1);
  });
});
