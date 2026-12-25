import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { linkChange, productChoiceFrom, sameSealedProduct, sealedChoice, sealedPair, type ProductChoice } from '#domain/pricing/choice.ts';
import { value } from '../fixtures.ts';

const AT = '2026-10-18T12:00:00.000Z';
const chosen = (over: Record<string, string> = {}) => ({ source: 'pricecharting' as const, id: '100', url: '', title: 'Lapras', set: 'Set', ...over });
const message = (raw: unknown) => {
  const r = productChoiceFrom(raw);
  return r.ok ? null : r.error.message;
};

describe('a choice as the page sent it', () => {
  it('takes the first form that fits, and ignores other keys', () => {
    assert.deepEqual(value(productChoiceFrom({ source: 'off', id: 'x' })), { source: 'off' });
    assert.deepEqual(value(productChoiceFrom({ pair: 'auto' })), { pair: 'auto' });
    assert.deepEqual(value(productChoiceFrom({ prefer: 'method' })), { prefer: 'method' });
    assert.deepEqual(value(productChoiceFrom({ source: 'tcgplayer', id: '1' })), { source: 'tcgplayer', id: '1', url: '', title: '', set: '' });
  });

  it('refuses the wrong types', () => {
    for (const raw of [undefined, null, [], 'x', {}, { source: 'ebay', id: '1' }, { source: 'tcgplayer', id: 1 }, { source: 'tcgplayer', id: '1', url: null }]) assert.equal(message(raw), 'Invalid input');
  });

  it('names the first field of the wrong length', () => {
    assert.equal(message({ source: 'tcgplayer', id: '' }), 'Too small: expected string to have >=1 characters');
    const long = 'x'.repeat(501);
    assert.equal(message({ source: 'tcgplayer', id: long }), 'Too big: expected string to have <=300 characters');
    assert.equal(message({ source: 'tcgplayer', id: '1', url: long }), 'Too big: expected string to have <=500 characters');
    assert.equal(message({ source: 'tcgplayer', id: '1', title: long }), 'Too big: expected string to have <=300 characters');
    assert.equal(message({ source: 'tcgplayer', id: '1', set: long }), 'Too big: expected string to have <=200 characters');
  });
});

const linked = { name: 'Lapras', pricing: { source: 'tcgplayer', id: '5', title: 'Lapras', linkedBy: 'auto', imageUrl: 'i', prefer: 'tcgplayer', pair: { source: 'pricecharting', id: '9', linkedBy: 'auto' } } };
const change = (card: Record<string, unknown>, choice: ProductChoice) => value(linkChange(card, choice, AT));

describe('what a choice changes on a card', () => {
  it('turns pricing off without pricing it, or starts matching again', () => {
    const off = change(linked, { source: 'off' });
    assert.equal(off.priceNow, false);
    assert.equal((off.patch['pricing'] as Record<string, unknown>)['source'], 'off');
    const auto = change(linked, { source: 'auto' });
    assert.equal(auto.priceNow, true);
    assert.equal((auto.patch['pricing'] as Record<string, unknown>)['source'], 'none');
  });

  it('sets the preference, and turns the other site off or on', () => {
    assert.equal((change(linked, { prefer: 'method' }).patch['pricing'] as Record<string, unknown>)['prefer'], null);
    assert.deepEqual((change(linked, { pair: 'off' }).patch['pricing'] as Record<string, unknown>)['pair'], { source: 'pricecharting', off: true, checkedAt: AT });
    assert.equal((change(linked, { pair: 'auto' }).patch['pricing'] as Record<string, unknown>)['pair'], null);
    const r = linkChange({ pricing: { source: 'none' } }, { pair: 'off' }, AT);
    assert.deepEqual(r, { ok: false, error: { code: 'NOT_MATCHED' } });
    assert.deepEqual(linkChange({ kind: 'sealed' }, { source: 'auto' }, AT), { ok: false, error: { code: 'SEALED_KEEPS_PRODUCT' } });
  });

  it('drops an automatic pair that went with the match being corrected, and keeps the preference', () => {
    const p = change(linked, chosen({ source: 'tcgplayer', id: '6' })).patch['pricing'] as Record<string, unknown>;
    assert.deepEqual([p['source'], p['id'], p['pair'], p['prefer'], p['imageUrl'], p['linkedBy']], ['tcgplayer', '6', null, 'tcgplayer', 'i', 'user']);
  });

  it('makes PriceCharting the main product, and takes the variant from its title', () => {
    const card = { pricing: { source: 'tcgplayer', id: '5', linkedBy: 'user' } };
    const r = change(card, chosen({ title: 'Lapras [Reverse Holo]' }));
    const p = r.patch['pricing'] as Record<string, unknown>;
    assert.deepEqual([p['source'], p['id'], (p['pair'] as Record<string, unknown>)['id']], ['pricecharting', '100', '5']);
    assert.equal(r.variant, 'Reverse Holo');
    assert.equal(r.patch['variant'], 'Reverse Holo');
  });
});

const sealed = { kind: 'sealed', pricing: { source: 'tcgplayer', id: '5', groupId: 7 } };
const code = (card: Record<string, unknown>, choice: ProductChoice) => {
  const r = sealedChoice(card, choice);
  return r.ok ? r.value : r.error.code;
};

describe("a sealed item's choice", () => {
  it('is checked in order', () => {
    const sold = { ...sealed, status: 'sold' };
    assert.equal(code(sold, { prefer: 'method' }), 'SEALED_HAS_NO_PREFERENCE');
    assert.equal(code(sold, { pair: 'off' }), 'SOLD_OR_TRADED');
    assert.equal(code(sealed, { pair: 'off' }), null);
    assert.equal(code(sealed, { pair: 'auto' }), 'SEALED_KEEPS_PRODUCT');
    assert.equal(code(sealed, chosen({ source: 'tcgplayer' })), 'SEALED_KEEPS_PRODUCT');
    assert.equal(code({ kind: 'sealed' }, chosen({ id: '/game/x' })), 'INVALID_PRODUCT_ID');
    assert.equal(code({ kind: 'sealed' }, chosen()), 'NOT_LINKED_TO_TCGPLAYER');
    assert.deepEqual(code(sealed, chosen()), { id: '100', title: 'Lapras', set: 'Set' });
  });

  it('pairs the same TCGplayer product', () => {
    assert.equal(sameSealedProduct(sealed, sealed), true);
    assert.equal(sameSealedProduct(sealed, { pricing: { source: 'tcgplayer', id: '5', groupId: 8 } }), false);
    assert.equal(sealedPair(null, AT), null);
    assert.equal(sealedPair({ id: '1', title: 't', set: 's' }, AT)?.url, 'https://www.pricecharting.com/game/1');
  });
});
