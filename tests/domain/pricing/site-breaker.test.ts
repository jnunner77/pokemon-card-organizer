import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SiteBreaker } from '#domain/pricing/site-breaker.ts';

describe('leaving a failing site alone', () => {
  it('trips after so many failures in a row', () => {
    const b = new SiteBreaker(2);
    assert.equal(b.failed('pricecharting'), false);
    b.answered('pricecharting');
    assert.equal(b.failed('pricecharting'), false);
    assert.equal(b.failed('pricecharting'), true);
    assert.equal(b.failed('pricecharting'), false);
    assert.equal(b.why('pricecharting'), 'Skipped: PriceCharting kept failing during this update. It will be tried again next time.');
    assert.equal(b.why('tcgplayer'), null);
  });

  it('takes a refusal at once', () => {
    const b = new SiteBreaker(5);
    b.trip('tcgplayer', 'Refused.');
    assert.deepEqual(b.out(), { tcgplayer: 'Refused.' });
  });
});
