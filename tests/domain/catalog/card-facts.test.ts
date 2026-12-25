import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { factsOf } from '#domain/catalog/card-facts.ts';

describe("a card's category, types and HP", () => {
  it('reads a Pokémon, however the category is written', () => {
    for (const category of ['Pokemon', 'Pokémon', 'pokemon']) assert.deepEqual(factsOf({ category, types: ['Lightning'], hp: 70 }), { category: 'Pokémon', types: ['Lightning'], hp: 70 });
  });

  it('keeps a Trainer or Energy, which have no types or HP', () => {
    assert.deepEqual(factsOf({ category: 'Trainer' }), { category: 'Trainer', types: null, hp: null });
    assert.deepEqual(factsOf({ category: 'Energy', types: null, hp: null }), { category: 'Energy', types: null, hp: null });
  });

  it("doesn't know the facts of an unknown or missing category", () => {
    assert.equal(factsOf({ category: 'Stadium', types: ['Fire'], hp: 60 }), null);
    assert.equal(factsOf({}), null);
  });

  it('keeps only known types, once each', () => {
    assert.deepEqual(factsOf({ category: 'Pokemon', types: ['Fire', 'Fire', 'Cheese', 'Water'] })?.types, ['Fire', 'Water']);
    assert.equal(factsOf({ category: 'Pokemon', types: ['Cheese'] })?.types, null);
    assert.equal(factsOf({ category: 'Pokemon', types: [] })?.types, null);
  });

  it('drops HP that is not a whole number from 1 to 9999', () => {
    for (const hp of [0, -10, 70.5, 10000, Number.NaN, null]) assert.equal(factsOf({ category: 'Pokemon', hp })?.hp, null, String(hp));
  });
});
