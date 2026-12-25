import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pricesDisagree } from '#domain/pricing/disagreement.ts';

describe('prices that disagree', () => {
  it('need more than three times and at least US$5 between them', () => {
    assert.equal(pricesDisagree({ pricecharting: 20, tcgplayer: 6 }), true);
    assert.equal(pricesDisagree({ pricecharting: 18, tcgplayer: 6 }), false);
    assert.equal(pricesDisagree({ pricecharting: 4, tcgplayer: 1 }), false);
    assert.equal(pricesDisagree({ pricecharting: 6, tcgplayer: 1 }), true);
    assert.equal(pricesDisagree({ pricecharting: 20 }), false);
    assert.equal(pricesDisagree({ pricecharting: 20, tcgplayer: 0 }), false);
  });
});
