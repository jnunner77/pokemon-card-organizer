import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { adminSettingsFrom, checkCardReaderLimit, checkCardReaderModel, checkPriceMethod, checkPricingSchedule, DEFAULT_ADMIN_SETTINGS } from '#domain/admin/settings.ts';

const refused = (r: { ok: boolean; error?: { message: string } }) => {
  assert.ok(!r.ok);
  return r.error?.message;
};
const weights = { pricecharting: 50, tcgplayer: 50 };

describe('admin settings', () => {
  it('take a price update schedule: on or off, and a whole hour 0-23', () => {
    assert.deepEqual(checkPricingSchedule({ enabled: false, hour: 7 }), { ok: true, value: { enabled: false, hour: 7 } });
    assert.deepEqual(checkPricingSchedule({ enabled: true, hour: 0 }), { ok: true, value: { enabled: true, hour: 0 } });
    assert.equal(refused(checkPricingSchedule({ enabled: true, hour: 5, cardmarket: true })), 'Unrecognized key: "cardmarket"');
    assert.equal(refused(checkPricingSchedule({ enabled: true, hour: 24 })), 'Too big: expected number to be <=23');
    assert.equal(refused(checkPricingSchedule({ enabled: true, hour: -1 })), 'Too small: expected number to be >=0');
    assert.equal(refused(checkPricingSchedule({ enabled: true, hour: 1.5 })), 'Invalid input: expected int, received number');
    assert.equal(refused(checkPricingSchedule({ enabled: 'yes', hour: 5 })), 'Invalid input: expected boolean, received string');
    assert.equal(refused(checkPricingSchedule({ hour: 5 })), 'Invalid input: expected boolean, received undefined');
    assert.equal(refused(checkPricingSchedule({ enabled: true, hour: 5, pricecharting: true })), 'Unrecognized key: "pricecharting"');
    assert.equal(refused(checkPricingSchedule({ enabled: true, hour: 5, a: 1, b: 2 })), 'Unrecognized keys: "a", "b"');
    assert.equal(refused(checkPricingSchedule([])), 'Invalid input: expected object, received array');
    assert.equal(refused(checkPricingSchedule(undefined)), 'Invalid input: expected object, received undefined');
  });

  it('take a price method that gives at least one source a weight', () => {
    assert.deepEqual(checkPriceMethod({ tolerance: 25, weights, method: 'highest' }), { ok: true, value: { method: 'highest', weights, tolerance: 25 } });
    assert.equal(refused(checkPriceMethod({ method: 'blend', weights: { pricecharting: 0, tcgplayer: 0 }, tolerance: 25 })), 'Give at least one source a weight.');
    assert.equal(refused(checkPriceMethod({ method: 'average', weights, tolerance: 25 })), 'Invalid option: expected one of "blend"|"highest"|"pricecharting"');
    assert.equal(refused(checkPriceMethod({ method: 'blend', weights: { ...weights, tcgplayer: 101 }, tolerance: 25 })), 'Too big: expected number to be <=100');
    assert.equal(refused(checkPriceMethod({ method: 'blend', weights: { ...weights, cardmarket: 20 }, tolerance: 25 })), 'Unrecognized key: "cardmarket"');
    assert.equal(refused(checkPriceMethod({ method: 'blend', weights: { ...weights, ebay: 1 }, tolerance: 25 })), 'Unrecognized key: "ebay"');
    assert.equal(refused(checkPriceMethod({ method: 'blend', weights, tolerance: 0 })), 'Too small: expected number to be >=1');
    // The first problem in the fields' order, before the weights' sum.
    assert.equal(refused(checkPriceMethod({ method: 'blend', weights: { pricecharting: 0, tcgplayer: 0 }, tolerance: 1001 })), 'Too big: expected number to be <=1000');
    assert.equal(refused(checkPriceMethod({ method: 'blend', weights })), 'Invalid input: expected number, received undefined');
  });

  it('read what was saved over the defaults, dropping the old "use PriceCharting" switch and values of the wrong kind', () => {
    assert.deepEqual(adminSettingsFrom(null, DEFAULT_ADMIN_SETTINGS), DEFAULT_ADMIN_SETTINGS);
    const fromEnv = { ...DEFAULT_ADMIN_SETTINGS, pricing: { enabled: false, hour: 6 } };
    assert.deepEqual(adminSettingsFrom({ pricing: { hour: 7, pricecharting: true }, backups: { daily: 3 } }, fromEnv), {
      backups: { daily: 3, weekly: 8, monthly: 12 },
      pricing: { enabled: false, hour: 7 },
      lastFullBackupAt: null,
    });
    const saved = adminSettingsFrom({ priceMethod: { method: 'highest', weights, tolerance: 25 }, lastFullBackupAt: '2026-10-01T00:00:00.000Z', problemsSeenAt: null, pricing: { hour: 'seven' } }, DEFAULT_ADMIN_SETTINGS);
    assert.deepEqual(saved, { ...DEFAULT_ADMIN_SETTINGS, priceMethod: { method: 'highest', weights, tolerance: 25 }, lastFullBackupAt: '2026-10-01T00:00:00.000Z', problemsSeenAt: null });
    // A hand-edited price method keeps what it got right; each wrong field takes its default (as public/blend.js does).
    assert.deepEqual(adminSettingsFrom({ priceMethod: { method: 'highest', weights: { pricecharting: 60, tcgplayer: -1 }, tolerance: 0 } }, DEFAULT_ADMIN_SETTINGS).priceMethod, { method: 'highest', weights: { pricecharting: 60, tcgplayer: 50 }, tolerance: 25 });
    assert.deepEqual(adminSettingsFrom({ priceMethod: { method: 'nope', weights, tolerance: 1000 } }, DEFAULT_ADMIN_SETTINGS).priceMethod, { method: 'blend', weights, tolerance: 1000 });
    // Saved settings that still mention Cardmarket load without it.
    const old = adminSettingsFrom({ pricing: { enabled: true, hour: 7, cardmarket: false }, priceMethod: { method: 'blend', weights: { pricecharting: 40, tcgplayer: 40, cardmarket: 20 }, tolerance: 25 } }, DEFAULT_ADMIN_SETTINGS);
    assert.deepEqual(old.pricing, { enabled: true, hour: 7 });
    assert.deepEqual(old.priceMethod?.weights, { pricecharting: 40, tcgplayer: 40 });
    assert.equal(adminSettingsFrom({ priceMethod: null }, DEFAULT_ADMIN_SETTINGS).priceMethod, null);
  });

  it('keep a saved price rounding, fix a bad one field by field, and leave it out when missing', () => {
    assert.deepEqual(adminSettingsFrom({ priceRounding: { increment: 0.5, direction: 'down' } }, DEFAULT_ADMIN_SETTINGS).priceRounding, { increment: 0.5, direction: 'down' });
    assert.deepEqual(adminSettingsFrom({ priceRounding: { increment: 'x', direction: 'down' } }, DEFAULT_ADMIN_SETTINGS).priceRounding, { increment: 5, direction: 'down' });
    assert.equal(adminSettingsFrom({ priceRounding: null }, DEFAULT_ADMIN_SETTINGS).priceRounding, null);
    assert.ok(!('priceRounding' in adminSettingsFrom({}, DEFAULT_ADMIN_SETTINGS)));
  });

  it('take the most readings with Claude a day: a whole number 0-10000, or null for the server default', () => {
    for (const limit of [0, 250, 10000]) assert.deepEqual(checkCardReaderLimit({ limit }), { ok: true, value: limit });
    assert.deepEqual(checkCardReaderLimit({ limit: null }), { ok: true, value: null });
    for (const bad of [{ limit: -1 }, { limit: 1.5 }, { limit: 10001 }, { limit: '5' }, {}, { limit: 5, x: 1 }, { limit: null, x: 1 }, 5, null, 'x']) {
      assert.ok(refused(checkCardReaderLimit(bad)), JSON.stringify(bad));
      assert.equal(checkCardReaderLimit(bad).ok, false);
    }
  });

  it('keep a saved daily limit, or fall back to the server default when it is junk', () => {
    assert.equal(adminSettingsFrom({ cardReaderDailyLimit: 0 }, DEFAULT_ADMIN_SETTINGS).cardReaderDailyLimit, 0);
    assert.equal(adminSettingsFrom({ cardReaderDailyLimit: 42 }, DEFAULT_ADMIN_SETTINGS).cardReaderDailyLimit, 42);
    for (const junk of [-1, 1.5, 10001, '5', null]) assert.equal(adminSettingsFrom({ cardReaderDailyLimit: junk }, DEFAULT_ADMIN_SETTINGS).cardReaderDailyLimit, null);
    assert.equal(adminSettingsFrom({}, DEFAULT_ADMIN_SETTINGS).cardReaderDailyLimit, undefined);
  });

  it('take the model that reads scanned cards: a listed id, or null for the server default', () => {
    for (const model of ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2']) assert.deepEqual(checkCardReaderModel({ model }), { ok: true, value: model });
    assert.deepEqual(checkCardReaderModel({ model: null }), { ok: true, value: null });
    for (const bad of [{ model: 'gpt-4o' }, { model: 5 }, {}, { model: 'claude-haiku-5-5', x: 1 }, { model: null, x: 1 }, 'x', null]) assert.equal(checkCardReaderModel(bad).ok, false, JSON.stringify(bad));
  });

  it('keep a saved model, or fall back to the server default when it is not on the list', () => {
    assert.equal(adminSettingsFrom({ cardReaderModel: 'claude-opus-5-5' }, DEFAULT_ADMIN_SETTINGS).cardReaderModel, 'claude-opus-5-5');
    for (const junk of ['claude-sonnet-4-6', 5, null]) assert.equal(adminSettingsFrom({ cardReaderModel: junk }, DEFAULT_ADMIN_SETTINGS).cardReaderModel, null);
    assert.equal(adminSettingsFrom({}, DEFAULT_ADMIN_SETTINGS).cardReaderModel, undefined);
  });
});
