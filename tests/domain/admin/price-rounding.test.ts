import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkPriceRounding, priceRoundingFrom } from '#domain/admin/price-rounding.ts';

const message = (r: ReturnType<typeof checkPriceRounding>) => (r.ok ? null : r.error.message);

describe('price rounding setting', () => {
  it('accepts an increment from 0.05 to 1000 and up or down', () => {
    assert.deepEqual(checkPriceRounding({ increment: 5, direction: 'up' }), { ok: true, value: { increment: 5, direction: 'up' } });
    assert.deepEqual(checkPriceRounding({ increment: 0.5, direction: 'down' }), { ok: true, value: { increment: 0.5, direction: 'down' } });
    assert.deepEqual(checkPriceRounding({ increment: 1000, direction: 'up' }), { ok: true, value: { increment: 1000, direction: 'up' } });
    assert.deepEqual(checkPriceRounding({ increment: 0.05, direction: 'up' }), { ok: true, value: { increment: 0.05, direction: 'up' } });
  });

  it('refuses what is out of range, not to the cent, or not the right kind', () => {
    assert.equal(message(checkPriceRounding({ increment: 0.04, direction: 'up' })), 'Too small: expected number to be >=0.05');
    assert.equal(message(checkPriceRounding({ increment: 1001, direction: 'up' })), 'Too big: expected number to be <=1000');
    assert.equal(message(checkPriceRounding({ increment: 2.555, direction: 'up' })), 'The increment should be an amount to the cent, like 5 or 0.50.');
    assert.equal(message(checkPriceRounding({ increment: '5', direction: 'up' })), 'Invalid input: expected number, received string');
    assert.equal(message(checkPriceRounding({ increment: 5, direction: 'sideways' })), 'Invalid option: expected one of "up"|"down"');
    assert.equal(message(checkPriceRounding({ increment: 5, direction: 'up', extra: 1 })), 'Unrecognized key: "extra"');
    assert.equal(message(checkPriceRounding(null)), 'Invalid input: expected object, received null');
  });

  it('takes the default for each saved field that is missing or wrong', () => {
    assert.deepEqual(priceRoundingFrom(undefined), { increment: 5, direction: 'up' });
    assert.deepEqual(priceRoundingFrom({ increment: 'x', direction: 'down' }), { increment: 5, direction: 'down' });
    assert.deepEqual(priceRoundingFrom({ increment: 0.5, direction: 'nope' }), { increment: 0.5, direction: 'up' });
    assert.deepEqual(priceRoundingFrom({ increment: 5000, direction: 'down' }), { increment: 5, direction: 'down' });
  });
});
