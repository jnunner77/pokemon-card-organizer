import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { card, setUp } from './fixtures.ts';

describe('pricing one card', () => {
  it('doesn’t overwrite what changed while the sites were asked', async () => {
    const t = setUp();
    t.ledger.seed('cards', 'a', card());
    t.pc.onAsk = () => t.ledger.seed('cards', 'a', card({ notes: 'typed meanwhile' }));
    assert.equal(await t.priceCard.updateCard('a'), 'updated');
    assert.partialDeepStrictEqual(t.ledger.tables.cards.get('a'), { notes: 'typed meanwhile', prices: [{ usd: 10 }] });
  });

  it('doesn’t save a card whose product changed meanwhile', async () => {
    const t = setUp();
    t.ledger.seed('cards', 'a', card());
    t.pc.onAsk = () => t.ledger.seed('cards', 'a', card({ pricing: { source: 'off' } }));
    assert.equal(await t.priceCard.updateCard('a'), 'skipped');
    assert.deepEqual(t.published, []);
  });

  it('skips what it has no card for', async () => {
    const t = setUp();
    assert.equal(await t.priceCard.updateCard('none'), 'skipped');
  });

  it('discards the old picture once nothing refers to it', async () => {
    const t = setUp();
    t.pictures.ids.add('old');
    t.ledger.seed('cards', 'a', card({ officialImageId: 'old', pricing: { source: 'tcgplayer', id: '7', imageUrl: 'https://assets.tcgdex.net/x.png' } }));
    await t.run.execute('manual', 'pictures');
    assert.deepEqual(t.pictures.discarded, ['old']);
  });

  it('prices a sealed item at its set’s price', async () => {
    const t = setUp();
    t.tcgcsv.groups.set(3, { products: [], prices: [{ productId: 9, marketPrice: 100, subTypeName: 'Normal' }] } as never);
    t.ledger.seed('cards', 's', card({ kind: 'sealed', pricing: { source: 'tcgplayer', id: '9', groupId: 3 } }));
    assert.equal(await t.priceCard.updateCard('s'), 'updated');
    assert.partialDeepStrictEqual(t.ledger.tables.cards.get('s'), { prices: [{ amount: 137, usd: 100 }] });
  });
});
