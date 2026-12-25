import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { deleteBinder, mayDeleteAlone } from '#domain/ledger/delete-binder.ts';
import { AT, binder, card, value } from '../fixtures.ts';

const setUp = () => {
  const b = binder('b1');
  const cards = [
    card('x'),
    card('y', { page: 1, slot: 3 }),
    card('other', { binderId: 'b2' }),
    card('loose', { binderId: null, page: null, slot: null }),
    // Sold from this binder: outside any binder now.
    card('sold', { status: 'sold', binderId: null, page: null, slot: null, sale: { from: { binderId: 'b1', page: 1, slot: 5 } } }),
  ];
  return { b, cards };
};

describe('deleting a binder with its cards', () => {
  it('deletes the cards in that binder only, and the binder', () => {
    const { b, cards } = setUp();
    const gone = value(deleteBinder(b, cards, 2, AT));
    assert.deepEqual(gone.map((c) => c.id), ['x', 'y']);
    assert.deepEqual(cards.flatMap((c) => c.pullEvents()).map((e) => [e.type, e.id]), [['DocumentDeleted', 'x'], ['DocumentDeleted', 'y']]);
    assert.deepEqual(b.pullEvents().map((e) => [e.type, e.id]), [['DocumentDeleted', 'b1']]);
  });

  it('deletes nothing when the count is not what was confirmed', () => {
    for (const expected of [1, 3]) {
      const { b, cards } = setUp();
      assert.deepEqual(deleteBinder(b, cards, expected, AT), { ok: false, error: { code: 'BINDER_CHANGED', cards: 2 } });
      assert.deepEqual([...cards, b].flatMap((d) => d.pullEvents()), []);
    }
  });

  it('deletes an empty binder when zero cards were confirmed', () => {
    const b = binder('b9');
    const { cards } = setUp();
    assert.deepEqual(value(deleteBinder(b, cards, 0, AT)), []);
    assert.equal(b.pullEvents().length, 1);
  });

  it('lets a binder go by itself only when it holds no cards', () => {
    const { cards } = setUp();
    assert.deepEqual(mayDeleteAlone('b1', cards), { ok: false, error: { code: 'BINDER_HOLDS_CARDS', cards: 2 } });
    assert.deepEqual(mayDeleteAlone('b9', cards), { ok: true, value: undefined });
  });
});
