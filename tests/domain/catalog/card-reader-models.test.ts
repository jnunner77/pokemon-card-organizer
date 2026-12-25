import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CARD_READER_MODEL_IDS, CARD_READER_MODELS, cardReaderModelFrom, cardReaderModelNow, DEFAULT_CARD_READER_MODEL } from '#domain/catalog/card-reader-models.ts';

describe('the models that read scanned cards', () => {
  it('are four, with unique ids, and the default is one of them', () => {
    assert.equal(CARD_READER_MODELS.length, 4);
    assert.equal(new Set(CARD_READER_MODEL_IDS).size, 4);
    assert.ok(CARD_READER_MODEL_IDS.includes(DEFAULT_CARD_READER_MODEL));
  });

  it('come from CARD_READER_MODEL: Sonnet when unset or empty, a listed id (trimmed), nothing else', () => {
    assert.deepEqual(cardReaderModelFrom(undefined), { ok: true, value: 'claude-sonnet-5-5' });
    assert.deepEqual(cardReaderModelFrom('  '), { ok: true, value: 'claude-sonnet-5-5' });
    for (const id of CARD_READER_MODEL_IDS) assert.deepEqual(cardReaderModelFrom(id), { ok: true, value: id });
    assert.deepEqual(cardReaderModelFrom(' claude-opus-5-5 '), { ok: true, value: 'claude-opus-5-5' });
    for (const bad of ['claude-sonnet-4-6', 'gpt-4o']) assert.deepEqual(cardReaderModelFrom(bad), { ok: false, error: { code: 'INVALID_CARD_READER_MODEL' } });
  });

  it('are the saved one when there is one, else the server default', () => {
    assert.equal(cardReaderModelNow('claude-haiku-5-5', 'claude-sonnet-5-5'), 'claude-haiku-5-5');
    assert.equal(cardReaderModelNow(null, 'claude-sonnet-5-5'), 'claude-sonnet-5-5');
    assert.equal(cardReaderModelNow(undefined, 'claude-opus-5-5'), 'claude-opus-5-5');
  });
});
