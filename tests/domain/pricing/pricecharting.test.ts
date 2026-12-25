import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GRADES, gradedPrice, isGuideMatch, numberKey, oldAddress, type PcProduct, sealedCandidates } from '#domain/pricing/pricecharting.ts';

const all = Object.fromEntries(GRADES.map((g, i) => [g.label, i + 1]));
const pick = (grader: string, grade: string, grades: Record<string, number> = all) => gradedPrice(grades, grader, grade)?.label;

describe("PriceCharting's graded price", () => {
  it("takes each grader's own 10", () => {
    for (const g of ['PSA', 'BGS', 'CGC', 'SGC', 'TAG', 'ACE']) assert.equal(pick(g, '10'), `${g} 10`);
    assert.equal(pick('Beckett', '10'), 'BGS 10');
  });

  it('prices a 7.5 as Grade 7, and takes the nearest grade it has', () => {
    assert.equal(pick('PSA', '7.5'), 'Grade 7');
    assert.equal(pick('PSA', '8.5'), 'Grade 8');
    assert.equal(pick('PSA', '9.5'), 'Grade 9.5');
    assert.deepEqual(gradedPrice({ 'Grade 9': 5 }, 'PSA', '10'), { label: 'Grade 9', usd: 5, exact: false });
  });

  it('never borrows a Pristine or Black Label 10', () => {
    assert.equal(pick('CGC', '10 Pristine'), 'CGC 10 Pristine');
    assert.equal(pick('BGS', '10 Black Label'), 'BGS 10 Black Label');
    assert.equal(gradedPrice({ 'CGC 10 Pristine': 1, 'BGS 10 Black Label': 2 }, 'PSA', '10'), null);
  });

  it('is none for a raw card', () => {
    assert.equal(gradedPrice(all, 'Raw', '10'), null);
    assert.equal(gradedPrice(all, '', '10'), null);
    assert.equal(gradedPrice({}, 'PSA', '10'), null);
  });
});

describe('finding products', () => {
  it('reads an old page address', () => {
    const old = oldAddress('/game/pokemon-scarlet-&amp;-violet-151/lapras-131');
    assert.equal(old?.query, 'lapras 131 pokemon scarlet & violet 151');
    const p = { source: 'pricecharting', id: '1', url: '', title: 'Lapras', set: 'Pokemon Scarlet & Violet 151', number: '131', usd: null, thumb: null } as const;
    assert.equal(old?.is(p), true);
    assert.equal(oldAddress('5809512'), null);
  });

  it('keeps sealed products without a number, boxes and tins first', () => {
    const p = (id: string, title: string, number = ''): PcProduct => ({ source: 'pricecharting', id, url: '', title, set: '', number, usd: null, thumb: null, grades: {}, released: null });
    assert.deepEqual(sealedCandidates([p('1', 'Poster'), p('2', 'Booster Box'), p('3', 'Lapras', '131')]).map((x) => x.id), ['2', '1']);
  });

  it('compares card numbers and price guide names', () => {
    assert.deepEqual([numberKey('051/165'), numberKey('#51'), numberKey('TG03/TG30')], ['51', '51', 'tg3']);
    assert.equal(isGuideMatch({ name: 'Lapras' }, { title: 'Lapras [Reverse Holo]' }), true);
    assert.equal(isGuideMatch({ name: 'Lapras' }, { title: 'Lapras ex' }), false);
  });
});
