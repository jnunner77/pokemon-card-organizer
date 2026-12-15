import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DeleteBinder } from '#application/ledger/delete-binder.ts';
import { card, setUp } from '../fixtures.ts';

const seeded = () => {
  const s = setUp();
  s.ledger.seed('binders', 'b1', { name: 'IR', pockets: 9 });
  s.ledger.seed('binders', 'b2', { name: 'Other', pockets: 9 });
  s.ledger.seed('cards', 'x', card({ page: 1, slot: 1 }));
  s.ledger.seed('cards', 'ph', card({ placeholder: true, page: 1, slot: 2 }));
  s.ledger.seed('cards', 'elsewhere', card({ binderId: 'b2' }));
  s.ledger.seed('cards', 'sold', card({ status: 'sold', binderId: null, page: null, slot: null }));
  return s;
};

describe('DeleteBinder', () => {
  it('deletes the binder and its cards, keeps the rest, publishes and logs', async () => {
    const { ledger, deps, published, logged } = seeded();
    const r = await new DeleteBinder(deps).execute({ actor: 'justin', binderId: 'b1', expectedCards: 2 });
    assert.deepEqual(r, { ok: true, value: { deleted: ['x', 'ph'] } });
    assert.deepEqual([...ledger.tables.binders.keys()], ['b2']);
    assert.deepEqual([...ledger.tables.cards.keys()].sort(), ['elsewhere', 'sold']);
    assert.deepEqual(published.map((e) => [e.type, e.collection, e.id]), [['DocumentDeleted', 'cards', 'x'], ['DocumentDeleted', 'cards', 'ph'], ['DocumentDeleted', 'binders', 'b1']]);
    assert.deepEqual(logged, ['justin deleted IR and its 2 cards']);
  });

  it('changes nothing when the count differs', async () => {
    const { ledger, deps, published, logged } = seeded();
    const r = await new DeleteBinder(deps).execute({ actor: 'justin', binderId: 'b1', expectedCards: 1 });
    assert.deepEqual(r, { ok: false, error: { code: 'BINDER_CHANGED', cards: 2 } });
    assert.equal(ledger.tables.binders.size, 2);
    assert.equal(ledger.tables.cards.size, 4);
    assert.deepEqual([published, logged], [[], []]);
  });

  it('is fine with a binder already gone, and refuses a bad id', async () => {
    const { deps, published, logged } = seeded();
    const del = new DeleteBinder(deps);
    assert.deepEqual(await del.execute({ actor: 'j', binderId: 'gone', expectedCards: 0 }), { ok: true, value: { deleted: [] } });
    assert.deepEqual(await del.execute({ actor: 'j', binderId: 'bad id', expectedCards: 0 }), { ok: false, error: { code: 'INVALID_ID', id: 'bad id' } });
    assert.deepEqual([published, logged], [[], []]);
  });

  it('deletes an empty binder, and a display case with its cards', async () => {
    const { ledger, deps, logged } = seeded();
    ledger.seed('binders', 'empty', { name: 'Empty' });
    ledger.seed('binders', 'case', { name: 'Case', kind: 'case' });
    ledger.seed('cards', 'in-case', card({ binderId: 'case', page: null, slot: null }));
    const del = new DeleteBinder(deps);
    assert.deepEqual(await del.execute({ actor: 'j', binderId: 'empty', expectedCards: 0 }), { ok: true, value: { deleted: [] } });
    assert.deepEqual(await del.execute({ actor: 'j', binderId: 'case', expectedCards: 1 }), { ok: true, value: { deleted: ['in-case'] } });
    assert.deepEqual(logged, ['j deleted Empty', 'j deleted Case and its 1 card']);
    assert.equal(ledger.tables.cards.has('in-case'), false);
  });
});
