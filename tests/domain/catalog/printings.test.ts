import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { everyCopyStamps, withoutStamps } from '#domain/catalog/printings.ts';
import type { TcgdexCard, TcgdexVariant } from '#domain/catalog/tcgdex.ts';

const card = (variants_detailed?: TcgdexVariant[]): TcgdexCard => ({ id: '30th-1', localId: '1', name: 'Victini', set: { id: '30th', name: '30th Celebration' }, ...(variants_detailed ? { variants_detailed } : {}) });
const stamped = ['30th-anniversary'];

describe('the stamps every copy of a card has', () => {
  it("is the anniversary stamp on a card's only variant, or on all of them", () => {
    assert.deepEqual(everyCopyStamps(card([{ type: 'holo', stamp: stamped }])), stamped);
    assert.deepEqual(everyCopyStamps(card([{ type: 'normal', stamp: stamped }, { type: 'holo', stamp: stamped }])), stamped);
    assert.deepEqual(everyCopyStamps(card([{ type: 'holo', stamp: ['25th-celebration', '25th-celebration'] }])), ['25th-celebration']);
  });

  it('is none when only some copies have it, for other stamps, or without a variant list', () => {
    assert.deepEqual(everyCopyStamps(card([{ type: 'normal' }, { type: 'holo', stamp: stamped }])), []);
    for (const s of ['staff', 'set-logo', '1st-edition']) assert.deepEqual(everyCopyStamps(card([{ type: 'holo', stamp: [s] }])), []);
    assert.deepEqual(everyCopyStamps(card()), []);
  });
});

describe('a Variant without its stamps', () => {
  it('leaves the other words as written', () => {
    assert.equal(withoutStamps('30th Anniversary', stamped), '');
    assert.equal(withoutStamps('30th Anniversary Holo', stamped), 'Holo');
    assert.equal(withoutStamps('30th Anniversary stamped Reverse Holo', stamped), 'Reverse Holo');
    assert.equal(withoutStamps('30th Anniversary Poké Ball', stamped), 'Poké Ball');
    assert.equal(withoutStamps('25th Celebration Holo', ['25th-celebration']), 'Holo');
  });

  it('is unchanged when it names none of them', () => {
    for (const v of ['Staff Stamp', 'Reverse Holo', '']) assert.equal(withoutStamps(v, stamped), v);
    assert.equal(withoutStamps('30th Anniversary', []), '30th Anniversary');
  });
});
