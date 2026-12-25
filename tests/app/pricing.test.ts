import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from './support/request.ts';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { expect } from './support/expect.ts';
import { createApp } from '../../src/compose.ts';
import { PhotoFiles as Assets } from '../../src/infrastructure/photos/photo-files.ts';
import { createBackups } from '../../src/compose.ts';
import { AdminFile as Config } from '../../src/infrastructure/admin/admin-file.ts';
import { TcgdexPrices as Catalog } from '../../src/infrastructure/pricing/tcgdex-prices.ts';
import { chooseVariant, printingOf, variantPrices, tcgdexTcgplayer } from '../../src/domain/catalog/printings.ts';
import type { TcgdexCard } from '../../src/domain/catalog/tcgdex.ts';
import { catalogMismatch, chooseMatch, detailsFromProduct, otherBall, searchQuery, variantFromProduct } from '../../src/domain/pricing/matching.ts';
import { PriceCharting } from '../../src/infrastructure/pricing/pricecharting.ts';
import { PriceGuide, csvRows, parseCsv } from '../../src/infrastructure/pricing/price-guide.ts';
import { gradedPrice, oldAddress } from '../../src/domain/pricing/pricecharting.ts';
import { parseProduct } from '../../src/infrastructure/pricing/pricecharting-product.ts';
import { type Candidate, releaseDate } from '../../src/domain/pricing/products.ts';
import { type Fetcher, retryPolicy } from '../../src/infrastructure/http/get.ts';
import { PriceUpdater, pricesDisagree, thinAutoPrices } from './support/price-updater.ts';
import { withPriceLinks } from './support/price-links.ts';
import { TcgCsv } from './support/tcgcsv.ts';
import { FileSecret as Secret } from '../../src/infrastructure/admin/file-secret.ts';
import { Logger } from '../../src/infrastructure/logging/logger.ts';
import { Store } from '../../src/infrastructure/json-store/store.ts';

retryPolicy.baseMs = 1; // retries happen at once in tests

const fixture = (f: string) => fs.readFileSync(path.join(import.meta.dirname, '../fixtures', f), 'utf8');
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('a card image')]);
const PC_SEARCH = JSON.parse(fixture('pricecharting-api-search.json')) as { products: Record<string, unknown>[] };
/** 30th Celebration Lapras: ungraded US$13.20, with graded prices. */
const PC_PRODUCT = JSON.parse(fixture('pricecharting-api-product.json')) as Record<string, unknown>;
const LAPRAS_30TH = '14330011';
const boc = (v: string, d = '2026-10-02') => ({ observations: [{ d, FXUSDCAD: { v } }] });

/**
 * A stand-in for the internet: answers each URL the price code asks for and records the calls.
 * PriceCharting's API is asked by POST with the token in the body; its calls are recorded as
 * ".../api/products?q=Lapras 131" or ".../api/product?id=14330011", and the tokens sent in `tokens`.
 */
function fakeNet(overrides: Record<string, () => Response> = {}) {
  const calls: string[] = [];
  const tokens: (string | null)[] = [];
  const urls: string[] = [];
  const fetcher: Fetcher = async (input, init) => {
    let url = String(input);
    urls.push(url);
    if (url.startsWith('https://www.pricecharting.com/api/')) {
      const body = new URLSearchParams(String(init?.body ?? ''));
      tokens.push(body.get('t'));
      url = `${url}?${body.has('q') ? `q=${body.get('q')}` : `id=${body.get('id')}`}`;
    }
    calls.push(url);
    for (const [k, fn] of Object.entries(overrides)) if (url.includes(k)) return fn();
    if (url.includes('bankofcanada.ca')) return Response.json(boc('1.4246'));
    if (/pricecharting\.com\/api\/products\?q=lapras/i.test(url)) return Response.json(PC_SEARCH);
    if (url.includes('pricecharting.com/api/products')) return Response.json({ status: 'success', products: [] });
    if (url.includes('pricecharting.com/api/product?id=')) {
      const id = url.split('id=')[1];
      const p = [PC_PRODUCT, ...PC_SEARCH.products].find((x) => x.id === id);
      return p ? Response.json({ ...p, status: 'success' }) : Response.json({ status: 'error', 'error-message': 'No such product' }, { status: 404 });
    }
    if (url.endsWith('_in_1000x1000.jpg')) return new Response(new Uint8Array(JPEG), { headers: { 'Content-Type': 'image/jpeg' } });
    return new Response('not found', { status: 404 });
  };
  return { fetcher, calls, tokens, urls };
}
type Net = ReturnType<typeof fakeNet>;
const pcCalls = (net: Net) => net.calls.filter((u) => u.includes('pricecharting.com'));
/** PriceCharting's API with a token (or none), asking the fake internet, without waiting a second between calls. */
const pcApi = (net: Net, token: string | null = 'test-token') => new PriceCharting({ token: () => token, fetcher: net.fetcher, gapMs: 0 });
const refusedToken = () => Response.json({ status: 'error', error: 'Unknown access token', 'error-message': 'Unknown access token' }, { status: 403 });

describe("reading PriceCharting's API", () => {
  it('reads products: name, number and variant, set, and prices from pennies', () => {
    const [p] = PC_SEARCH.products.map(parseProduct);
    expect(p).toMatchObject({ source: 'pricecharting', id: LAPRAS_30TH, url: 'https://www.pricecharting.com/game/14330011', title: 'Lapras', number: '131', set: 'Pokemon 30th Celebration', usd: 13.2, thumb: null, grades: {} });
    expect(parseProduct(PC_SEARCH.products[2])).toMatchObject({ title: 'Lapras [Reverse Holo]', set: 'Pokemon Scarlet & Violet 151', usd: 2.23 });
    expect(parseProduct(PC_SEARCH.products[4]).usd).toBeNull(); // no price
    expect(() => parseProduct({ 'product-name': 'Lapras #131' })).toThrow(/without an id/);
    const full = parseProduct(PC_PRODUCT);
    expect(full).toMatchObject({ released: '2026-09-16', grades: { 'Grade 7': 21, 'Grade 8': 26, 'Grade 9': 45, 'Grade 9.5': 60, 'PSA 10': 120, 'BGS 10': 150, 'CGC 10': 90, 'CGC 10 Pristine': 300 } });
    expect([releaseDate('December 1, 2023'), releaseDate('May 9, 1999'), releaseDate('Smarch 1, 2020'), releaseDate('')]).toEqual(['2023-12-01', '1999-05-09', null, null]);
  });

  it("prices a graded card at its grade, or the nearest grade PriceCharting has", () => {
    const { grades } = parseProduct(PC_PRODUCT);
    const g = (grader: string, grade: string, list = grades) => gradedPrice(list, grader, grade);
    expect(g('PSA', '10')).toEqual({ label: 'PSA 10', usd: 120, exact: true });
    expect(g('BGS', '10')).toEqual({ label: 'BGS 10', usd: 150, exact: true });
    expect(g('CGC', '10')).toEqual({ label: 'CGC 10', usd: 90, exact: true });
    expect(g('CGC', 'Pristine 10')).toEqual({ label: 'CGC 10 Pristine', usd: 300, exact: true });
    expect(g('PSA', '9.5')).toMatchObject({ label: 'Grade 9.5', exact: true });
    expect(g('CGC', '9')).toMatchObject({ label: 'Grade 9', usd: 45 });
    expect(g('PSA', '8.5')).toMatchObject({ label: 'Grade 8', usd: 26, exact: true });
    expect(g('BGS', '7.5')).toMatchObject({ label: 'Grade 7', usd: 21, exact: true });
    // No price for it: the nearest grade, a 10 by another grader before a 9.5 (PSA's first), the lower of two as near.
    expect(g('TAG', '10')).toEqual({ label: 'PSA 10', usd: 120, exact: false });
    expect(g('PSA', '6')).toEqual({ label: 'Grade 7', usd: 21, exact: false });
    expect(g('PSA', '8.5', { 'Grade 8': 26, 'Grade 9': 45 })).toMatchObject({ label: 'Grade 8' });
    expect(g('PSA', '8.5', { 'Grade 9': 45 })).toMatchObject({ label: 'Grade 9', exact: false });
    expect(g('CGC', '10', { 'Grade 9.5': 60, 'CGC 10 Pristine': 300 })).toEqual({ label: 'Grade 9.5', usd: 60, exact: false }); // never a Pristine 10's price
    // Not graded, or no graded prices (as with a subscription that has none): none.
    expect(g('Raw', '10')).toBeNull();
    expect(g('PSA', '')).toBeNull();
    expect(g('PSA', '10', {})).toBeNull();
  });

  it('reads the product addresses saved when its pages were read, to find them in the API', () => {
    const a = oldAddress('/game/pokemon-scarlet-&amp;-violet-151/lapras-reverse-holo-131')!;
    expect(a.query).toBe('lapras reverse holo 131 pokemon scarlet & violet 151');
    const list = PC_SEARCH.products.map(parseProduct);
    expect(list.filter(a.is).map((p) => p.id)).toEqual(['5809712']);
    expect(list.filter(oldAddress('/game/pokemon-30th-celebration/lapras-131')!.is).map((p) => p.id)).toEqual([LAPRAS_30TH]);
    expect(oldAddress('14330011')).toBeNull();
  });

  it('sends the token in the request body, one call at a time, at most one a second', async () => {
    const net = fakeNet();
    const pc = new PriceCharting({ token: () => 'secret-token', fetcher: net.fetcher, gapMs: 300 });
    const started = Date.now();
    const [found, one] = await Promise.all([pc.search('Lapras 131'), pc.product(LAPRAS_30TH)]);
    expect(Date.now() - started).toBeGreaterThanOrEqual(290);
    expect(found.map((p) => p.id)).toEqual(['14330011', '3453448', '5809712', '5809512', '8709155']);
    expect(one).toMatchObject({ id: LAPRAS_30TH, usd: 13.2, grades: { 'PSA 10': 120 } });
    expect(net.tokens).toEqual(['secret-token', 'secret-token']);
    expect(net.urls.every((u) => !u.includes('secret-token') && !u.includes('?'))).toBe(true);
    // A token PriceCharting doesn't know, a product it doesn't have, and no token at all.
    await expect(new PriceCharting({ token: () => 'bad', fetcher: fakeNet({ 'pricecharting.com': refusedToken }).fetcher, gapMs: 0 }).search('x')).rejects.toThrow(/didn't accept the API token/);
    await expect(pc.product('999')).rejects.toThrow(/no product 999/);
    await expect(new PriceCharting({ token: () => null, fetcher: net.fetcher }).search('x')).rejects.toThrow(/no API token/);
  });
});

describe('matching a card to a product', () => {
  const pc = PC_SEARCH.products.map(parseProduct);
  const cand = (title: string, set: string, number: string, source: Candidate['source'] = 'pricecharting'): Candidate => ({ source, id: `${title}|${set}`, url: '', title, set, number, usd: 1, thumb: null });

  it('links only the English card from the same set, without a variant', () => {
    expect(chooseMatch({ name: 'Lapras', set: '30th Celebration', setCode: '30C', number: '131/128' }, pc).match?.set).toBe('Pokemon 30th Celebration');
    expect(chooseMatch({ name: 'Lapras', set: 'Scarlet & Violet 151', setCode: 'MEW', number: '131/165' }, pc).match?.title).toBe('Lapras');
    expect(chooseMatch({ name: 'Lapras', set: 'Scarlet & Violet 151', setCode: 'MEW', number: '131/165', variant: 'Reverse holo' }, pc).match?.title).toBe('Lapras [Reverse Holo]');
  });

  it('handles promos, energies, VSTAR spellings and set name differences', () => {
    expect(chooseMatch({ name: 'Oricorio EX', set: 'Mega Evolution Promos', setCode: 'MEP', number: '024' }, [cand('Oricorio EX', 'Pokemon Promo', '24')]).match).not.toBeNull();
    expect(chooseMatch({ name: 'Hisuian Zoroark V Star', set: 'Crown Zenith', setCode: 'CRZ', number: 'SWSH298' }, [cand('Hisuian Zoroark VSTAR', 'Pokemon Promo', 'SWSH298'), cand('Hisuian Zoroark VSTAR [Jumbo]', 'Pokemon Promo', 'SWSH298')]).match?.title).toBe('Hisuian Zoroark VSTAR');
    expect(chooseMatch({ name: 'Basic Fighting Energy', set: 'Scarlet & Violet Base', setCode: 'SVI', number: '258/198' }, [cand('Basic Fighting Energy', 'Pokemon Scarlet & Violet Energy', '258')]).match).not.toBeNull();
    expect(chooseMatch({ name: 'Pikachu', set: 'Pokemon McDonalds 2022', setCode: 'M22', number: '7/15' }, [cand('Pikachu', "McDonald's Promos 2022", '7', 'tcgplayer')]).match).not.toBeNull();
    expect(chooseMatch({ name: 'Pikachu', set: 'Temporal Forces', setCode: 'TEF', number: '51/162', variant: '2026 Pokemon Day' }, [cand('Pikachu', 'Pokemon Temporal Forces', '51'), cand('Pikachu [2026 Pokemon Day]', 'Pokemon Temporal Forces', '51')]).match?.title).toBe('Pikachu [2026 Pokemon Day]');
  });

  it('allows typos and suffixes, and knows Base Set from Base Set 2', () => {
    expect(chooseMatch({ name: 'Mega Eelktross EX', set: 'Ascended Heroes', number: '61/217' }, [cand('Mega Eelektross ex', 'Pokemon Ascended Heroes', '61'), cand('Mega Eelektross Ex [Prize Pack]', 'Pokemon Ascended Heroes', '61')]).match?.title).toBe('Mega Eelektross ex');
    expect(chooseMatch({ name: 'Lugia EX', set: 'Classic: Venasaur', number: '17/34' }, [cand('Lugia EX', 'Pokemon TCG Classic: Venusaur Deck', '17')]).match).not.toBeNull();
    expect(chooseMatch({ name: "Sleep! (Rocket's Secret Machine)", set: 'Pokemon Team Rocket', number: '79/82' }, [cand('Sleep! [1st Edition]', 'Pokemon Team Rocket', '79'), cand('Sleep!', 'Pokemon Team Rocket', '79')]).match?.title).toBe('Sleep!');
    expect(chooseMatch({ name: 'Pokedex', set: 'Pokemon Base Set', number: '87/102' }, [cand('Pokedex', 'Pokemon Base Set', '87'), cand('Pokedex [Shadowless]', 'Pokemon Base Set', '87'), cand('Pokedex', 'Pokemon Base Set 2', '87')]).match?.set).toBe('Pokemon Base Set');
    // Recorded as Base Set, but 118/130 is Base Set 2: the person decides.
    expect(chooseMatch({ name: 'Bill', set: 'Pokemon Base Set', number: '118/130' }, [cand('Bill', 'Pokemon Base Set 2', '118')]).match).toBeNull();
    // A different Pokémon with the same number is not a typo.
    expect(chooseMatch({ name: 'Mew', set: 'Paldean Fates', number: '232/91' }, [cand('Mewtwo', 'Pokemon Paldean Fates', '232')]).match).toBeNull();
  });

  it("fills a card's blanks from its product, and follows a product the person chose from another set", () => {
    const info = { set: 'Pokemon TCG Classic: Blastoise Deck', released: '2023-12-01', rarity: 'Classic Collection' };
    expect(detailsFromProduct({ name: 'Mr. Mime', number: '013/034' }, info, true).patch).toEqual({ set: 'Pokemon TCG Classic: Blastoise Deck', released: '2023-12-01', rarity: 'Classic Collection' });
    // The person's own label for the same set, and their own rarity and date, stay.
    expect(detailsFromProduct({ set: 'Classic: Blastoise', rarity: 'Mine', released: '2023-11-17' }, info, true).filled).toEqual([]);
    // A product the person chose from another set wins; an automatic match only fills blanks.
    expect(detailsFromProduct({ set: 'Base Set', released: '1999-01-09', rarity: 'Rare' }, info, true).patch).toEqual({ set: 'Pokemon TCG Classic: Blastoise Deck' });
    expect(detailsFromProduct({ set: 'Base Set', released: '1999-01-09', rarity: 'Rare' }, info, false).filled).toEqual([]);
    // A promo label stays with any promo product.
    expect(detailsFromProduct({ set: 'Mega Evolution Promos', setCode: 'MEP', number: '101' }, { set: 'Pokemon Promo', released: '2026-09-16', rarity: null }, true).patch).toEqual({ released: '2026-09-16' });
    expect(detailsFromProduct({}, { set: null, released: null, rarity: 'Rare Holo' }, false).patch).toEqual({ rarity: 'Holo Rare' });
  });

  it('takes the variant from a product the person chose', () => {
    expect(variantFromProduct({ variant: '' }, 'Rayquaza [Ball]')).toBe('Ball');
    expect(variantFromProduct({}, 'Lapras [Reverse Holo]')).toBe('Reverse Holo');
    // A different variant gives way; one that agrees stays as the person wrote it.
    expect(variantFromProduct({ variant: 'Reverse holo' }, 'Rayquaza [Master Ball]')).toBe('Master Ball');
    expect(variantFromProduct({ variant: 'Reverse holo' }, 'Lapras [Reverse Holo]')).toBeNull();
    expect(variantFromProduct({ variant: 'Poke Ball pattern' }, 'Rayquaza [Ball]')).toBeNull();
    // A plain product changes nothing.
    expect(variantFromProduct({ variant: '30th stamp' }, 'Lapras')).toBeNull();
    expect(variantFromProduct({}, null)).toBeNull();
  });

  it('tells a holo card from the reverse holo product, and a reverse holo from the holo one', () => {
    // "Holo" (or "Non-Holo") only names the card's ordinary printing: PriceCharting lists it without a bracket.
    for (const variant of ['Holo', 'holofoil', 'Non-Holo']) {
      expect(chooseMatch({ name: 'Lapras', set: 'Scarlet & Violet 151', setCode: 'MEW', number: '131/165', variant }, pc).match?.title).toBe('Lapras');
    }
    // Only the reverse holo listed: it isn't the Holo card.
    expect(chooseMatch({ name: 'Lapras', set: 'Lost Origin', number: '031/196', variant: 'Holo' }, [cand('Lapras [Reverse Holo]', 'Pokemon Lost Origin', '31')]).match).toBeNull();
    // A Reverse Holo card is neither the [Holo] product nor the plain one.
    const pikachu = [cand('Pikachu [Holo]', 'Pokemon McDonalds 2022', '7'), cand('Pikachu', 'Pokemon McDonalds 2022', '7')];
    expect(chooseMatch({ name: 'Pikachu', set: 'Pokemon McDonalds 2022', number: '7/15', variant: 'Reverse Holo' }, pikachu).match).toBeNull();
    // A Non-Holo card isn't the [Holo] product, even when it's the only one listed.
    expect(chooseMatch({ name: 'Pikachu', set: 'Pokemon McDonalds 2022', number: '7/15', variant: 'Non-Holo' }, pikachu).match?.title).toBe('Pikachu');
    expect(chooseMatch({ name: 'Pikachu', set: 'Pokemon McDonalds 2022', number: '7/15', variant: 'Non-Holo' }, [pikachu[0]]).match).toBeNull();
    // A product of the other printing the person chooses names the card's variant.
    expect(variantFromProduct({ variant: 'Holo' }, 'Lapras [Reverse Holo]')).toBe('Reverse Holo');
    expect(variantFromProduct({ variant: 'Reverse Holo' }, 'Pikachu [Holo]')).toBe('Holo');
  });

  it('tells one ball or stamp variant from another', () => {
    const eevee = (variant: string, titles: string[]) => chooseMatch({ name: 'Eevee', set: 'Prismatic Evolutions', number: '074/131', variant }, titles.map((t) => cand(t, 'Pokemon Prismatic Evolutions', '74'))).match?.title ?? null;
    // No Poké Ball product listed: the Master Ball one isn't it.
    expect(eevee('Poke Ball', ['Eevee [Master Ball]', 'Eevee'])).toBeNull();
    expect(eevee('Master Ball', ['Eevee [Ball]', 'Eevee'])).toBeNull();
    // Each finds its own, however it's written (PriceCharting calls the Poké Ball pattern "Ball").
    for (const v of ['Poke Ball', 'Poké Ball pattern', 'pokeball', 'Pokémon Ball']) expect(eevee(v, ['Eevee [Master Ball]', 'Eevee [Ball]', 'Eevee'])).toBe('Eevee [Ball]');
    expect(eevee('Master Ball', ['Eevee [Master Ball]', 'Eevee [Ball]', 'Eevee'])).toBe('Eevee [Master Ball]');
    expect([otherBall('Great Ball', 'X [Ultra Ball]'), otherBall('Poke Ball', 'X [Poké Ball]'), otherBall('Reverse Holo', 'X [Master Ball]')]).toEqual([true, false, false]);
    // A stamp names its event: "Stamp" alone isn't what makes two the same.
    const pikachu = (variant: string) => chooseMatch({ name: 'Pikachu', set: 'Temporal Forces', setCode: 'TEF', number: '51/162', variant }, [cand('Pikachu', 'Pokemon Temporal Forces', '51'), cand('Pikachu [Prerelease Stamp]', 'Pokemon Temporal Forces', '51')]).match?.title ?? null;
    expect(pikachu('Pokemon Day stamp')).toBeNull();
    expect(pikachu('Prerelease stamp')).toBe('Pikachu [Prerelease Stamp]');
  });

  it('matches a card to the plain product when every copy of it has the stamp its Variant names', () => {
    const stamps = ['30th-anniversary'];
    const set = 'Pokemon 30th Celebration';
    const match = (variant: string, titles: string[], everyCopy = stamps) => chooseMatch({ name: 'Victini', set: '30th Celebration', number: '012/128', variant }, titles.map((t) => cand(t, set, '12')), everyCopy).match?.title ?? null;
    for (const v of ['30th Anniversary', '30th Anniversary Holo']) {
      expect(match(v, ['Victini'])).toBe('Victini');
      expect(chooseMatch({ name: 'Victini', set: '30th Celebration', number: '012/128', variant: v }, [cand('Victini', set, '12')]).match).toBeNull();
      // A product that names the stamp is preferred; one that names something else is beside the point.
      expect(match(v, ['Victini', 'Victini [30th Anniversary]'])).toBe('Victini [30th Anniversary]');
      expect(match(v, ['Victini [Knockout Collection]', 'Victini'])).toBe('Victini');
    }
    for (const v of ['30th Anniversary Reverse Holo', '30th Anniversary Poké Ball', '30th Anniversary Staff Stamp']) expect(match(v, ['Victini'])).toBeNull();
    expect(match('30th Anniversary', ['Victini', 'Victini'])).toBeNull();
  });

  it('matches a card to the plain product when every copy of it has the 25th Celebration stamp', () => {
    const card = (variant: string) => ({ name: 'Pikachu', set: '25th Celebration', number: '005/025', variant });
    const plain = [cand('Pikachu', 'Pokemon 25th Celebration', '5')];
    for (const v of ['25th Celebration', '25th Celebration Holo']) {
      expect(chooseMatch(card(v), plain, ['25th-celebration']).match?.title).toBe('Pikachu');
      expect(chooseMatch(card(v), plain).match).toBeNull();
    }
  });

  it('leaves the choice to the person when it isn’t certain', () => {
    // Only a holo version listed: not the same as the plain card.
    const r = chooseMatch({ name: 'Pikachu', set: 'Pokemon McDonalds 2022', number: '7/15' }, [cand('Pikachu [Holo]', 'Pokemon McDonalds 2022', '7')]);
    expect(r.match).toBeNull();
    expect(r.candidates).toHaveLength(1);
    // Two identical-looking products.
    expect(chooseMatch({ name: 'Mew', set: 'Paldean Fates', number: '232/91' }, [cand('Mew', 'Pokemon Paldean Fates', '232'), cand('Mew', 'Pokemon Paldean Fates', '232')]).match).toBeNull();
    expect(searchQuery({ name: 'Hisuian Zoroark V Star', number: 'SWSH298' })).toBe('Hisuian Zoroark VSTAR swsh298');
  });
});

describe('the daily update with PriceCharting', () => {
  let dir: string;
  let store: Store;
  let assets: Assets;
  let now: Date;
  const card = (over: Record<string, unknown> = {}) => ({ name: 'Lapras', set: '30th Celebration', setCode: '30C', number: '131/128', status: 'binder', prices: [], binderId: 'b1', page: 1, slot: 1, ...over });
  const updater = (net: Net, o: { token?: string | null; config?: Config } = {}) =>
    withPriceLinks(new PriceUpdater({ store, assets, fetcher: net.fetcher, now: () => now, delayMs: 0, timeZone: 'America/Vancouver', pricecharting: pcApi(net, o.token === undefined ? 'test-token' : o.token), config: o.config }), store);
  const linked = (over: Record<string, unknown> = {}) => card({ pricing: { source: 'pricecharting', id: LAPRAS_30TH, linkedBy: 'auto' }, ...over });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'binder-price-'));
    store = new Store(dir);
    assets = new Assets(dir);
    now = new Date('2026-10-03T15:00:00Z');
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('links the card to its PriceCharting product and logs today’s ungraded price in CAD', async () => {
    store.set('cards', 'c1', card());
    const net = fakeNet();
    const summary = await updater(net).runAll('manual');
    expect(summary.counts.updated).toBe(1);
    expect(summary.rate).toBe(1.4246);
    const c = store.get('cards', 'c1')!;
    expect(c.pricing).toMatchObject({ source: 'pricecharting', id: LAPRAS_30TH, url: 'https://www.pricecharting.com/game/14330011', title: 'Lapras', linkedBy: 'auto', error: null });
    expect(c.prices).toEqual([expect.objectContaining({ type: 'market', currency: 'CAD', amount: 18.8, usd: 13.2, auto: true, date: '2026-10-03', where: 'PriceCharting', quotes: { pricecharting: 13.2 } })]);
    // No price guide here: one search, then the product's prices. PriceCharting's API has no pictures (the card databases give them).
    expect(pcCalls(net)).toEqual(['https://www.pricecharting.com/price-guide/download-custom', 'https://www.pricecharting.com/api/products?q=Lapras 131', 'https://www.pricecharting.com/api/product?id=14330011']);
    expect(c.officialImageId).toBeUndefined();
    expect(store.get('settings', 'main')).toMatchObject({ usdToCad: 1.4246 });
    expect(store.get('settings', 'pricing')).toMatchObject({ running: false, lastRun: { date: '2026-10-03', counts: { updated: 1 } } });
  });

  it("prices and matches every card from PriceCharting's price guide, downloaded once a day", async () => {
    const GUIDE = [
      'id,console-name,product-name,loose-price,graded-price,manual-only-price,release-date',
      '14330011,Pokemon 30th Celebration,Lapras #131,$13.20,$45.00,$120.00,2026-09-16',
      '3453448,Pokemon Japanese Mystery of the Fossils,Lapras #131,$18.49,,,',
      '5809712,Pokemon Scarlet & Violet 151,Lapras [Reverse Holo] #131,$2.23,,,',
      '5809512,Pokemon Scarlet & Violet 151,Lapras #131,$1.01,,,',
      '"3560891",Pokemon 1999 Topps Movie,"C\'Mon, We Need Help #53",$2.50,,,',
    ].join('\r\n');
    const guide = () => new Response(GUIDE, { headers: { 'Content-Type': 'text/csv' } });
    store.set('cards', 'new', card());
    store.set('cards', 'psa', linked({ grader: 'PSA', grade: '10' }));
    // A product the guide doesn't have is asked about on its own.
    store.set('cards', 'other', card({ name: 'Lapras', set: 'Mystery of the Fossils', number: '131', pricing: { source: 'pricecharting', id: '5809512', linkedBy: 'user' } }));
    // One PriceCharting no longer has is matched again, from the guide.
    store.set('cards', 'gone', card({ pricing: { source: 'pricecharting', id: '999999', linkedBy: 'user' } }));
    const net = fakeNet({ 'price-guide/download-custom': guide });
    const u = updater(net);
    const s = await u.runAll('manual');
    expect(s.counts).toMatchObject({ updated: 4, failed: 0 });
    expect(store.get('cards', 'gone')!.pricing).toMatchObject({ id: LAPRAS_30TH, linkedBy: 'auto' });
    // Matched and priced from the guide: one download, and one call for the product it doesn't have.
    expect(store.get('cards', 'new')!.pricing).toMatchObject({ source: 'pricecharting', id: LAPRAS_30TH, linkedBy: 'auto' });
    expect(store.get('cards', 'new')!.prices).toEqual([expect.objectContaining({ usd: 13.2, where: 'PriceCharting' })]);
    expect(store.get('cards', 'psa')!.prices).toEqual([expect.objectContaining({ usd: 120, grade: 'PSA 10' })]);
    expect(store.get('cards', 'other')!.prices).toEqual([expect.objectContaining({ usd: 1.01 })]);
    expect(pcCalls(net)).toEqual(['https://www.pricecharting.com/price-guide/download-custom', 'https://www.pricecharting.com/api/product?id=999999']);
    // The token goes in the request body, never the address.
    expect(net.urls.every((u) => !u.includes('test-token'))).toBe(true);
    // Downloaded once a day: another update today doesn't download it again.
    await u.runAll('manual');
    expect(pcCalls(net).filter((c) => c.includes('price-guide'))).toHaveLength(1);
  });

  it("prices a graded card from PriceCharting's product API when the price guide has no graded columns", async () => {
    const GUIDE = ['id,console-name,product-name,loose-price,release-date', '14330011,Pokemon 30th Celebration,Lapras #131,$13.20,2026-09-16'].join('\r\n');
    store.set('cards', 'raw', linked());
    store.set('cards', 'psa', linked({ grader: 'PSA', grade: '10' }));
    const net = fakeNet({ 'price-guide/download-custom': () => new Response(GUIDE, { headers: { 'Content-Type': 'text/csv' } }) });
    const s = await updater(net).runAll('manual');
    expect(s.counts).toMatchObject({ updated: 2, failed: 0 });
    // The raw card is priced from the guide; the graded one from the API, at its grade.
    expect(store.get('cards', 'raw')!.prices).toEqual([expect.objectContaining({ usd: 13.2, where: 'PriceCharting' })]);
    expect(store.get('cards', 'psa')!.prices).toEqual([expect.objectContaining({ usd: 120, grade: 'PSA 10' })]);
    expect(pcCalls(net)).toEqual(['https://www.pricecharting.com/price-guide/download-custom', `https://www.pricecharting.com/api/product?id=${LAPRAS_30TH}`]);
  });

  it('prices a graded card from the price guide when it has graded prices for it, and asks the API for one without', async () => {
    const GUIDE = [
      'id,console-name,product-name,loose-price,graded-price,manual-only-price,release-date',
      '14330011,Pokemon 30th Celebration,Lapras #131,$13.20,$45.00,,2026-09-16',
      '5809512,Pokemon Scarlet & Violet 151,Lapras #131,$1.01,,,',
    ].join('\r\n');
    // The guide has a Grade 9 price for this one: the nearest it has to PSA 10, with no API call.
    store.set('cards', 'ten', linked({ grader: 'PSA', grade: '10' }));
    // No graded prices for this product in the guide: the API is asked.
    store.set('cards', 'none', card({ grader: 'CGC', grade: '9', pricing: { source: 'pricecharting', id: '5809512', linkedBy: 'user' } }));
    const net = fakeNet({ 'price-guide/download-custom': () => new Response(GUIDE, { headers: { 'Content-Type': 'text/csv' } }) });
    await updater(net).runAll('manual');
    expect(store.get('cards', 'ten')!.prices).toEqual([expect.objectContaining({ usd: 45, grade: 'Grade 9' })]);
    expect(pcCalls(net)).toEqual(['https://www.pricecharting.com/price-guide/download-custom', 'https://www.pricecharting.com/api/product?id=5809512']);
  });

  it('reads the price guide: quoted names with commas, dollar prices, and products by number and name', async () => {
    const rows = parseCsv('id,console-name,product-name,loose-price\r\n1,Pokemon Base Set,Charizard #4,"$1,250.00"\n2,Pokemon 1999 Topps Movie,"C\'Mon, We Need Help #53",$2.50\n3,Pokemon Base Set,"Charizard [1st Edition] #4",\n');
    expect(rows).toEqual([
      { id: '1', 'console-name': 'Pokemon Base Set', 'product-name': 'Charizard #4', 'loose-price': '$1,250.00' },
      { id: '2', 'console-name': 'Pokemon 1999 Topps Movie', 'product-name': "C'Mon, We Need Help #53", 'loose-price': '$2.50' },
      { id: '3', 'console-name': 'Pokemon Base Set', 'product-name': 'Charizard [1st Edition] #4', 'loose-price': '' },
    ]);
    const g = new PriceGuide(rows);
    expect(g.size).toBe(3);
    expect(g.get('1')).toMatchObject({ title: 'Charizard', number: '4', set: 'Pokemon Base Set', usd: 1250 });
    expect(g.get('3')).toMatchObject({ title: 'Charizard [1st Edition]', usd: null });
    expect(g.candidates({ name: 'Charizard', number: '004/102' }).map((p) => p.id)).toEqual(['1', '3']);
    expect(g.candidates({ name: 'Blastoise', number: '4/102' })).toEqual([]);
    // A token PriceCharting doesn't know: refused, like the API.
    const bad = fakeNet({ 'price-guide/download-custom': () => new Response('Unknown access token', { status: 404 }) });
    await expect(pcApi(bad).priceGuide()).rejects.toThrow(/didn't accept the API token/);
  });

  it('reads the price guide one row at a time, with the same rows as parseCsv', () => {
    const text = 'id,console-name,product-name,loose-price\r\n1,Pokemon Base Set,Charizard #4,"$1,250.00"\n2,Pokemon 1999 Topps Movie,"C\'Mon, ""We"" Need Help #53",$2.50\n\n3,Pokemon Base Set,"Charizard [1st Edition] #4",\n\n';
    expect([...csvRows(text)]).toEqual(parseCsv(text));
    expect([...csvRows(text)]).toEqual([
      { id: '1', 'console-name': 'Pokemon Base Set', 'product-name': 'Charizard #4', 'loose-price': '$1,250.00' },
      { id: '2', 'console-name': 'Pokemon 1999 Topps Movie', 'product-name': 'C\'Mon, "We" Need Help #53', 'loose-price': '$2.50' },
      { id: '3', 'console-name': 'Pokemon Base Set', 'product-name': 'Charizard [1st Edition] #4', 'loose-price': '' },
    ]);
    expect([...csvRows('')]).toEqual([]);
    const g = new PriceGuide(csvRows(text));
    expect(g.size).toBe(3);
    expect(g.get('1')).toMatchObject({ title: 'Charizard', number: '4', usd: 1250 });
    expect(g.candidates({ name: 'Charizard', number: '004/102' }).map((p) => p.id)).toEqual(['1', '3']);
  });

  it('keeps every product that shares a card number in the guide', () => {
    const rows = ['id,console-name,product-name,loose-price'];
    for (let i = 1; i <= 500; i++) rows.push(`${i},Pokemon Base Set,Pikachu #1,$1.00`);
    const g = new PriceGuide(csvRows(rows.join('\n')));
    expect(g.size).toBe(500);
    expect(g.candidates({ name: 'Pikachu', number: '1/102' })).toHaveLength(500);
  });

  it('keeps one automatic price a day for 30 days, one a week before that, and never touches the person’s own entries', async () => {
    const old = (date: string, amount: number) => ({ id: date, type: 'market', amount, currency: 'CAD', date, auto: true });
    store.set('cards', 'c1', linked({
      // 2026-08-24 to 08-30 is one week (Monday to Sunday): only its last entry stays
      prices: [old('2026-08-01', 10), old('2026-08-24', 10.5), old('2026-08-27', 10.7), old('2026-09-02', 11), old('2026-09-03', 12), old('2026-10-03', 13), { id: 'paid', type: 'paid', amount: 5, currency: 'CAD', date: '2025-01-01' }, { id: 'mine', type: 'market', amount: 30, currency: 'CAD', date: '2026-01-01' }],
    }));
    await updater(fakeNet()).runAll('manual');
    await updater(fakeNet()).runAll('manual'); // a second run the same day replaces today's entry
    const dates = (store.get('cards', 'c1')!.prices as { id: string; date: string; auto?: boolean }[]).map((p) => (p.auto ? p.date : p.id));
    expect(dates).toEqual(['2026-08-01', '2026-08-27', '2026-09-02', '2026-09-03', 'paid', 'mine', '2026-10-03']);
  });

  it('thins automatic prices older than the cutoff to the last of each week', () => {
    const a = (date: string | null) => ({ date, auto: true });
    const kept = thinAutoPrices([a('2026-07-06'), a('2026-07-08'), a('2026-07-12'), a('2026-07-13'), a('2026-07-13'), a(null), a('2026-09-10'), a('2026-09-11'), { date: '2026-07-07' }], '2026-10-01', '2026-09-01');
    expect(kept.map((p) => p.date)).toEqual(['2026-07-12', '2026-07-13', '2026-09-10', '2026-09-11', '2026-07-07']);
  });

  it('leaves sold cards, cards with pricing turned off, and uncertain matches alone', async () => {
    store.set('cards', 'sold', card({ status: 'sold' }));
    store.set('cards', 'off', card({ pricing: { source: 'off' } }));
    store.set('cards', 'odd', card({ name: 'Mystery', number: '999/1' }));
    const s = await updater(fakeNet()).runAll('manual');
    expect(s.counts).toMatchObject({ skipped: 1, off: 1, needsMatch: 1, updated: 0 });
    expect(store.get('cards', 'sold')!.prices).toEqual([]);
    expect(store.get('cards', 'odd')!.pricing).toMatchObject({ source: 'none' });
  });

  it('records a failure and carries on with the next card', async () => {
    store.set('cards', 'a', card({ pricing: { source: 'pricecharting', id: '777' } }));
    store.set('cards', 'b', card());
    const net = fakeNet({ 'product?id=777': () => new Response('down', { status: 500 }), 'bankofcanada.ca': () => new Response('down', { status: 400 }) });
    store.set('settings', 'main', { usdToCad: 1.4 });
    const s = await updater(net).runAll('manual');
    expect(s.counts).toMatchObject({ failed: 1, updated: 1 });
    expect(s.rate).toBe(1.4); // the saved rate when the Bank of Canada is unreachable
    expect(s.errors[0].error).toMatch(/500/);
    expect(store.get('cards', 'a')!.pricing).toMatchObject({ error: expect.stringMatching(/500/) });
  });

  it("prices a graded card at PriceCharting's price for its grade, and says when there is none", async () => {
    store.set('cards', 'psa10', linked({ grader: 'PSA', grade: '10' }));
    store.set('cards', 'tag9', linked({ grader: 'TAG', grade: '9.5', condition: 'Damaged' }));
    store.set('cards', 'none', card({ grader: 'CGC', grade: '9', pricing: { source: 'pricecharting', id: '5809512', linkedBy: 'user' } }));
    const u = updater(fakeNet());
    for (const id of ['psa10', 'tag9', 'none']) expect(await u.updateCard(id)).toBe('updated');
    expect((store.get('cards', 'psa10')!.prices as object[])[0]).toMatchObject({ where: 'PriceCharting', usd: 120, amount: 164.4, grade: 'PSA 10', quotes: { pricecharting: 120 }, note: "Daily update · PriceCharting's PSA 10 price US$120.00 at 1.3700" });
    expect((store.get('cards', 'tag9')!.prices as object[])[0]).toMatchObject({ usd: 60, grade: 'Grade 9.5' });
    // PriceCharting has no graded price for this one (as when the subscription has none): its ungraded price, saying so.
    const none = (store.get('cards', 'none')!.prices as { grade?: string; usd: number; note: string }[])[0];
    expect(none).toMatchObject({ usd: 1.01, note: expect.stringMatching(/no graded price on PriceCharting, so the ungraded price$/) });
    expect(none.grade).toBeUndefined();
  });

  it('looks for the PriceCharting product again only after a week, and makes it the main product when it turns up', async () => {
    const weekAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
    store.set('cards', 'recent', card({ pricing: { source: 'tcgplayer', id: '696683', linkedBy: 'user', pair: { source: 'pricecharting', id: null, checkedAt: weekAgo(3) } } }));
    const net = fakeNet();
    await updater(net).updateCard('recent');
    expect(pcCalls(net)).toEqual([]);
    store.set('cards', 'tcgOnly', card({ pricing: { source: 'tcgplayer', id: '696683', linkedBy: 'user', pair: { source: 'pricecharting', id: null, checkedAt: weekAgo(8) } } }));
    expect(await updater(fakeNet()).updateCard('tcgOnly')).toBe('updated');
    expect(store.get('cards', 'tcgOnly')!.pricing).toMatchObject({ source: 'pricecharting', id: LAPRAS_30TH, linkedBy: 'auto', pair: { source: 'tcgplayer', id: '696683', linkedBy: 'user' } });
  });

  it("fills a card's details from its product during the update", async () => {
    store.set('cards', 'blank', card({ set: '', setCode: '' }));
    store.set('cards', 'auto', card());
    store.set('cards', 'wrong', card({ set: 'Some Other Set', released: '2001-01-01' }));
    const u = updater(fakeNet());
    const pc = { source: 'pricecharting' as const, id: LAPRAS_30TH, url: 'https://www.pricecharting.com/game/14330011', title: 'Lapras', set: 'Pokemon 30th Celebration' };
    await u.link('blank', pc);
    await u.updateCard('auto');
    await u.link('wrong', pc);
    expect(store.get('cards', 'blank')).toMatchObject({ set: 'Pokemon 30th Celebration', released: '2026-09-16' });
    expect(store.get('cards', 'auto')).toMatchObject({ set: '30th Celebration', released: '2026-09-16', pricing: { linkedBy: 'auto' } });
    expect(store.get('cards', 'wrong')).toMatchObject({ set: 'Pokemon 30th Celebration', released: '2001-01-01' });
    // A variant product fills in the card's variant; the plain one leaves it.
    store.set('cards', 'rev', card({ set: '151', variant: '' }));
    store.set('cards', 'stamp', card({ variant: '30th stamp' }));
    await u.link('rev', { source: 'pricecharting', id: '5809712', url: '', title: 'Lapras [Reverse Holo]', set: 'Pokemon Scarlet & Violet 151' });
    await u.link('stamp', pc);
    expect(store.get('cards', 'rev')).toMatchObject({ variant: 'Reverse Holo', pricing: { title: 'Lapras [Reverse Holo]', linkedBy: 'user' }, prices: [expect.objectContaining({ usd: 2.23 })] });
    expect(store.get('cards', 'stamp')).toMatchObject({ variant: '30th stamp' });
  });

  it('moves links saved by page address (before the API) to their API products', async () => {
    store.set('cards', 'sv', card({ set: '151', pricing: { source: 'pricecharting', id: '/game/pokemon-scarlet-&amp;-violet-151/lapras-131', linkedBy: 'user' } }));
    store.set('cards', 'pair', card({ pricing: { source: 'tcgplayer', id: '696683', linkedBy: 'user', pair: { source: 'pricecharting', id: '/game/pokemon-30th-celebration/lapras-131', linkedBy: 'auto' } } }));
    const net = fakeNet();
    const u = updater(net);
    expect(await u.updateCard('sv')).toBe('updated');
    expect(store.get('cards', 'sv')).toMatchObject({ pricing: { source: 'pricecharting', id: '5809512', url: 'https://www.pricecharting.com/game/5809512', linkedBy: 'user', error: null }, prices: [expect.objectContaining({ usd: 1.01 })] });
    expect(pcCalls(net)).toEqual(['https://www.pricecharting.com/api/products?q=lapras 131 pokemon scarlet & violet 151', 'https://www.pricecharting.com/api/product?id=5809512']);
    await u.updateCard('pair');
    expect(store.get('cards', 'pair')!.pricing).toMatchObject({ source: 'tcgplayer', pair: { source: 'pricecharting', id: LAPRAS_30TH } });
    // An address the API doesn't have: matched again (here, to a product it finds for the card).
    store.set('cards', 'gone', card({ pricing: { source: 'pricecharting', id: '/game/pokemon-old-name/lapras-131', linkedBy: 'user' } }));
    expect(await u.updateCard('gone')).toBe('updated');
    expect(store.get('cards', 'gone')!.pricing).toMatchObject({ id: LAPRAS_30TH, linkedBy: 'auto' });
  });

  it("matches a card again when PriceCharting no longer has its product", async () => {
    for (const linkedBy of ['auto', 'user']) {
      store.set('cards', linkedBy, card({ pricing: { source: 'pricecharting', id: '424242', linkedBy } }));
      expect(await updater(fakeNet()).updateCard(linkedBy)).toBe('updated');
      expect(store.get('cards', linkedBy)!.pricing).toMatchObject({ id: LAPRAS_30TH, linkedBy: 'auto', error: null });
    }
    // Still gone and nothing certain found: the person chooses, and it isn't counted as a site failure.
    store.set('cards', 'odd', card({ name: 'Mystery', number: '999/1', pricing: { source: 'pricecharting', id: '424242', linkedBy: 'user' } }));
    expect(await updater(fakeNet()).updateCard('odd')).toBe('needsMatch');
    expect(store.get('cards', 'odd')!.pricing).toMatchObject({ source: 'none', error: null });
  });

  it('matches a card again when it was linked automatically to another printing’s product', async () => {
    // Matching once linked a Holo card to "[Reverse Holo]": the link is dropped and its own product found.
    const holo = (linkedBy: string) => card({ set: 'Scarlet & Violet 151', setCode: 'MEW', number: '131/165', variant: 'Holo', pricing: { source: 'pricecharting', id: '5809712', title: 'Lapras [Reverse Holo]', linkedBy } });
    store.set('cards', 'auto', holo('auto'));
    expect(await updater(fakeNet()).updateCard('auto')).toBe('updated');
    expect(store.get('cards', 'auto')!.pricing).toMatchObject({ source: 'pricecharting', id: '5809512', title: 'Lapras', linkedBy: 'auto' });
    // A card whose Variant became Reverse Holo after it was matched to the plain product: its own product is found.
    const reverse = (linkedBy: string) => card({ set: 'Scarlet & Violet 151', setCode: 'MEW', number: '131/165', variant: 'Reverse Holo', pricing: { source: 'pricecharting', id: '5809512', title: 'Lapras', linkedBy } });
    store.set('cards', 'rev', reverse('auto'));
    expect(await updater(fakeNet()).updateCard('rev')).toBe('updated');
    expect(store.get('cards', 'rev')!.pricing).toMatchObject({ source: 'pricecharting', id: '5809712', title: 'Lapras [Reverse Holo]', linkedBy: 'auto' });
    // Products the person chose stay.
    for (const [id, c, product] of [['user', holo('user'), '5809712'], ['userRev', reverse('user'), '5809512']] as const) {
      store.set('cards', id, c);
      expect(await updater(fakeNet()).updateCard(id)).toBe('updated');
      expect(store.get('cards', id)!.pricing).toMatchObject({ id: product, linkedBy: 'user' });
    }
  });

  it('matches a card again when it was linked automatically to another ball’s product', async () => {
    const products = [
      { id: '7400001', 'product-name': 'Eevee [Master Ball] #74', 'console-name': 'Pokemon Prismatic Evolutions', 'loose-price': 30000 },
      { id: '7400002', 'product-name': 'Eevee [Ball] #74', 'console-name': 'Pokemon Prismatic Evolutions', 'loose-price': 2500 },
    ];
    const net = () =>
      fakeNet({
        'q=Eevee': () => Response.json({ status: 'success', products }),
        ...Object.fromEntries(products.map((p) => [`id=${p.id}`, () => Response.json({ ...p, status: 'success' })])),
      });
    const eevee = (linkedBy: string) => card({ name: 'Eevee', set: 'Prismatic Evolutions', setCode: 'PRE', number: '074/131', variant: 'Poke Ball', pricing: { source: 'pricecharting', id: '7400001', title: 'Eevee [Master Ball]', linkedBy } });
    store.set('cards', 'auto', eevee('auto'));
    expect(await updater(net()).updateCard('auto')).toBe('updated');
    expect(store.get('cards', 'auto')!.pricing).toMatchObject({ id: '7400002', title: 'Eevee [Ball]', linkedBy: 'auto' });
    // A product the person chose stays.
    store.set('cards', 'user', eevee('user'));
    expect(await updater(net()).updateCard('user')).toBe('updated');
    expect(store.get('cards', 'user')!.pricing).toMatchObject({ id: '7400001', linkedBy: 'user' });
  });

  it("stops asking PriceCharting for the rest of an update when it refuses the token", async () => {
    store.set('cards', 'a', linked());
    store.set('cards', 'b', linked());
    store.set('cards', 'c', card());
    const net = fakeNet({ 'pricecharting.com': refusedToken });
    const s = await updater(net).runAll('manual');
    expect(pcCalls(net)).toHaveLength(1);
    expect(s.counts).toMatchObject({ failed: 3 });
    expect(s.sitesOut).toEqual({ pricecharting: expect.stringMatching(/^PriceCharting didn't accept the API token: check it under Administration → Prices\./) });
    expect(store.get('cards', 'b')!.pricing).toMatchObject({ error: expect.stringMatching(/didn't accept the API token/) });
  });

  it('never asks PriceCharting without its token', async () => {
    store.set('cards', 'a', linked());
    store.set('cards', 'b', card());
    const net = fakeNet();
    const u = updater(net, { token: null });
    const s = await u.runAll('manual');
    expect(pcCalls(net)).toEqual([]);
    expect(s.sitesOut).toBeUndefined();
    expect(s.counts).toMatchObject({ failed: 1, needsMatch: 1 });
    expect(store.get('cards', 'a')!.pricing).toMatchObject({ error: "PriceCharting isn't set up: add its API token under Administration → Prices." });
    expect(u.schedule().pricecharting).toBe(false);
    expect(await u.search(card())).toEqual([]);
    expect(pcCalls(net)).toEqual([]);
  });

  it('checks the price watches after a price update and an Update now, not after a picture update', async () => {
    let checks = 0;
    const u = new PriceUpdater({ store, assets, fetcher: fakeNet().fetcher, now: () => now, delayMs: 0, timeZone: 'America/Vancouver', afterPrices: () => void checks++ });
    await u.runAll('manual', 'prices');
    expect(checks).toBe(1);
    await u.runAll('manual', 'pictures');
    expect(checks).toBe(1);
    u.pricesChanged();
    expect(checks).toBe(2);
  });

  it('runs once a day after the set hour, catching up after downtime', () => {
    const u = new PriceUpdater({ store, assets, fetcher: fakeNet().fetcher, now: () => now, hour: 5, timeZone: 'America/Vancouver' });
    expect(u.today(new Date('2026-10-03T06:30:00Z'))).toBe('2026-10-02'); // still the 2nd in Vancouver
    expect(u.today(new Date('2026-10-03T15:00:00Z'))).toBe('2026-10-03');
  });
});

describe('the card database (TCGdex)', () => {
  const td = JSON.parse(fixture('tcgdex-card.json')) as TcgdexCard;

  it('reads the printing from the variant, and keeps commons and uncommons to their own printing', () => {
    expect(printingOf('Reverse Holo', 'Uncommon')).toEqual({ kind: 'reverse', first: false, strict: false });
    expect(printingOf('Holo', 'Rare Holo')).toEqual({ kind: 'holo', first: false, strict: false });
    expect(printingOf('1st Edition Holo', 'Rare')).toEqual({ kind: 'holo', first: true, strict: false });
    expect(printingOf('', 'Common')).toEqual({ kind: 'normal', first: false, strict: true });
  });

  it("reads TCGplayer's market price and product for the printing", () => {
    expect(tcgdexTcgplayer(td, printingOf('', 'Uncommon'))).toEqual({ usd: 0.24, productId: '516694' });
    expect(tcgdexTcgplayer(td, printingOf('Reverse Holo', 'Uncommon'))).toEqual({ usd: 2.12, productId: '516694' });
    // A holo-only rare: its holo price is the card's; a common never borrows it.
    const holoOnly = { ...td, pricing: { tcgplayer: { holofoil: { productId: 1, marketPrice: 9.5 } }, cardmarket: null } };
    expect(tcgdexTcgplayer(holoOnly, printingOf('', 'Rare Holo'))).toEqual({ usd: 9.5, productId: '1' });
    expect(tcgdexTcgplayer(holoOnly, printingOf('', 'Common'))).toBeNull();
  });

  it("reads the card's own variant: patterns, stamps, 1st Edition and Shadowless", () => {
    const ex = JSON.parse(fixture('tcgdex-exeggcute.json')) as TcgdexCard;
    const cz = JSON.parse(fixture('tcgdex-charizard.json')) as TcgdexCard;
    const pk = JSON.parse(fixture('tcgdex-pikachu.json')) as TcgdexCard;
    const pick = (c: TcgdexCard, text: string) => {
      const r = chooseVariant(c, text);
      return r.unknown ? 'unknown' : [r.variant!.type, r.variant!.foil, ...(r.variant!.stamp ?? []), r.variant!.subtype].filter(Boolean).join(' ');
    };
    expect(pick(ex, '')).toBe('normal');
    expect(pick(ex, 'Reverse Holo')).toBe('reverse');
    expect(pick(ex, 'Poke Ball')).toBe('reverse pokeball');
    expect(pick(ex, 'Poké Ball Reverse Holo')).toBe('reverse pokeball');
    expect(pick(ex, 'Ball')).toBe('reverse pokeball');
    expect(pick(ex, 'Master Ball')).toBe('reverse masterball');
    expect(pick(ex, 'Holo')).toBe('unknown'); // no plain holo Exeggcute: not priced as another printing
    expect(pick(ex, 'Great Ball')).toBe('unknown');
    expect(pick(cz, '')).toBe('holo unlimited');
    expect(pick(cz, 'Holo')).toBe('holo unlimited');
    expect(pick(cz, 'Shadowless')).toBe('holo shadowless');
    expect(pick(cz, '1st Edition')).toBe('holo 1st-edition shadowless');
    expect(pick(cz, '1st Edition Shadowless Holo')).toBe('holo 1st-edition shadowless');
    expect(pick(pk, 'Pokemon Together Stamp')).toBe('normal pokemon-together');
    expect(pick(pk, 'Cosmo Holo')).toBe('reverse cosmos');
    expect(pick(pk, 'Staff Stamp')).toBe('unknown');
    expect(pick(pk, 'Stamped')).toBe('unknown');
    // Words describing the card itself don't make it another printing.
    expect(pick(pk, 'Full Art')).toBe('normal');
    expect(pick(cz, 'Holo Rare')).toBe('holo unlimited');
    // "Non-Holo" is the plain printing only: never a holo-only card's holo.
    expect(pick(cz, 'Non-Holo')).toBe('unknown');
    expect(pick(ex, 'Non Holo')).toBe('normal');
    expect(printingOf('Non-Holo', 'Rare')).toEqual({ kind: 'normal', first: false, strict: false });

    const price = (c: TcgdexCard, text: string) => variantPrices(chooseVariant(c, text).variant!);
    expect(price(ex, 'Master Ball')).toEqual({ tcgplayer: { usd: 1.27, productId: '610637' } });
    expect(price(ex, 'Poke Ball')).toEqual({ tcgplayer: { usd: 0.34, productId: '610536' } });
    expect(price(ex, '')).toEqual({ tcgplayer: { usd: 0.05, productId: '610356' } });
    expect(price(cz, '')).toEqual({ tcgplayer: { usd: 928.32, productId: '42382' } });
    // No TCGplayer price for a 1st Edition Shadowless Charizard: never the unlimited one's.
    expect(price(cz, '1st Edition Shadowless')).toEqual({ tcgplayer: null });
    expect(price(pk, 'Pokemon Together Stamp')).toEqual({ tcgplayer: null });
  });

  it('stops asking TCGdex for the rest of an update after it fails 3 times in a row', async () => {
    let calls = 0;
    const fetcher: Fetcher = async () => (calls++, new Response('', { status: 404 }));
    const c = new Catalog({ fetcher });
    for (let i = 0; i < 3; i++) await expect(c.quote('sv03.5-131', {})).rejects.toThrow('answered 404');
    await expect(c.quote('sv03.5-131', {})).rejects.toThrow('TCGdex kept failing');
    expect(calls).toBe(3);
    c.reset();
    await expect(c.quote('sv03.5-131', {})).rejects.toThrow('answered 404');
    expect(calls).toBe(4);
  });
});

describe('prices and pictures from the card databases', () => {
  let dir: string;
  let store: Store;
  let assets: Assets;
  let now: Date;
  const lapras = (over: Record<string, unknown> = {}) => ({ name: 'Lapras', set: '151', number: '131/165', rarity: 'Uncommon', variant: 'Reverse Holo', status: 'binder', prices: [], details: { source: 'tcgdex', result: 'complete', id: 'sv03.5-131', checkedAt: '2026-10-01T00:00:00Z' }, ...over });
  const rates = { observations: [{ d: '2026-10-09', FXUSDCAD: { v: '1.4271' } }] };
  const dbNet = (over: Record<string, () => Response> = {}) =>
    fakeNet({
      'api.tcgdex.net/v2/en/cards/sv03.5-131': () => Response.json(JSON.parse(fixture('tcgdex-card.json'))),
      'bankofcanada.ca': () => Response.json(rates),
      ...over,
    });
  /** With PriceCharting's token unless `token` is null (a binder without a subscription). */
  const updater = (net: Net, config?: Config, token: string | null = 'test-token') =>
    withPriceLinks(new PriceUpdater({ store, assets, fetcher: net.fetcher, now: () => now, delayMs: 0, timeZone: 'America/Vancouver', config, catalog: new Catalog({ fetcher: net.fetcher }), pricecharting: pcApi(net, token) }), store);
  const noPc = (net: Net, config?: Config) => updater(net, config, null);

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'binder-catalog-'));
    store = new Store(dir);
    assets = new Assets(dir);
    now = new Date('2026-10-10T15:00:00Z');
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('takes no prices from a TCGdex match in another set than the card is filed under, until the person confirms it', async () => {
    // Filed under "151", but TCGdex's match is flagged as another set's card (Cards to check).
    const flagged = { source: 'tcgdex', result: 'complete', id: 'sv03.5-131', checkedAt: '2026-10-01T00:00:00Z', filedUnder: { as: '151', id: 'other', name: 'Another set' } };
    store.set('cards', 'c', lapras({ details: flagged }));
    const net = dbNet();
    expect(await noPc(net).updateCard('c')).not.toBe('updated');
    expect(net.calls.some((u) => u.includes('api.tcgdex.net/v2/en/cards/sv03.5-131'))).toBe(false);
    expect(store.get('cards', 'c')!.prices).toEqual([]);
    // Ignored in Cards to check (the person says it's right): priced again.
    store.update('cards', 'c', { checksIgnored: 'lapras|131/165' });
    expect(await noPc(net).updateCard('c')).toBe('updated');
    // Chosen by the person, or filed under its set since: priced too.
    store.set('cards', 'd', lapras({ details: { ...flagged, chosen: true } }));
    store.set('cards', 'e', lapras({ set: 'Scarlet & Violet 151', details: flagged }));
    expect(await noPc(net).updateCard('d')).toBe('updated');
    expect(await noPc(net).updateCard('e')).toBe('updated');
  });

  it('drops the automatic TCGplayer product that came with an earlier TCGdex match, when the new one names none', async () => {
    // A 30th Classic Collection reprint first taken for its original (Paldea Evolved's), now matched
    // to the reprint, which TCGdex doesn't price: the original's TCGplayer product goes.
    const unpriced = () => {
      const c = JSON.parse(fixture('tcgdex-card.json'));
      delete c.pricing;
      for (const v of c.variants_detailed ?? []) delete v.pricing;
      return Response.json(c);
    };
    const earlier = { source: 'pricecharting', id: LAPRAS_30TH, linkedBy: 'user', catalog: { tcgdexId: 'sv02-203' }, pair: { source: 'tcgplayer', id: '497658', title: 'Magikarp', set: 'Paldea Evolved', linkedBy: 'auto' } };
    store.set('cards', 'moved', lapras({ pricing: earlier }));
    store.set('cards', 'same', lapras({ pricing: { ...earlier, catalog: { tcgdexId: 'sv03.5-131' } } }));
    store.set('cards', 'chosen', lapras({ pricing: { ...earlier, pair: { ...earlier.pair, linkedBy: 'user' } } }));
    const net = dbNet({ 'api.tcgdex.net/v2/en/cards/sv03.5-131': unpriced });
    for (const id of ['moved', 'same', 'chosen']) await updater(net).updateCard(id);
    expect(store.get('cards', 'moved')!.pricing).toMatchObject({ source: 'pricecharting', id: LAPRAS_30TH, pair: null, catalog: { tcgdexId: 'sv03.5-131' } });
    // Same TCGdex card as before (TCGdex just has no price today), or chosen by the person: kept.
    expect(store.get('cards', 'same')!.pricing).toMatchObject({ pair: { id: '497658' } });
    expect(store.get('cards', 'chosen')!.pricing).toMatchObject({ pair: { id: '497658', linkedBy: 'user' } });
  });

  it('judges the card databases’ card against PriceCharting’s product, which knows every set and variant', () => {
    const pc = (set: string, title = 'Lugia') => ({ title, set });
    // Another set: the 30th Celebration Magikarp priced as Paldea Evolved's.
    expect(catalogMismatch({ number: '203/193' }, pc('Pokemon 30th Celebration'), 'Paldea Evolved')).toBe("the card database's card is from Paldea Evolved, PriceCharting's product from 30th Celebration");
    expect(catalogMismatch({ number: '118/130' }, pc('Pokemon Base Set'), 'Base Set 2')).toMatch(/from Base Set 2/);
    // The same set, however each names it, sub-sets through the set they belong to, and promos.
    expect(catalogMismatch({ number: '131/165' }, pc('Pokemon Scarlet & Violet 151'), '151')).toBeNull();
    expect(catalogMismatch({ number: '149/147' }, pc('Pokemon 30th Celebration'), '30th Classic Collection', '30th Celebration')).toBeNull();
    expect(catalogMismatch({ number: 'GG69/GG70' }, pc('Pokemon Crown Zenith'), 'Crown Zenith Galarian Gallery')).toBeNull();
    expect(catalogMismatch({ number: '4/102' }, pc('Pokemon Celebrations'), 'Celebrations Classic Collection')).toBeNull();
    expect(catalogMismatch({ number: 'SWSH298' }, pc('Pokemon Promo'), 'SWSH Black Star Promos')).toBeNull();
    // A variant product: only when the card is priced for that variant; plain printings are fine.
    expect(catalogMismatch({ number: '1', variant: '' }, pc('Pokemon Prismatic Evolutions', 'Exeggcute [Master Ball]'), 'Prismatic Evolutions')).toBe("PriceCharting's product is the Master Ball variant, which the card database doesn't price for this card");
    // A Poké Ball card priced from the Master Ball product is another variant too.
    expect(catalogMismatch({ number: '1', variant: 'Poke Ball' }, pc('Pokemon Prismatic Evolutions', 'Exeggcute [Master Ball]'), 'Prismatic Evolutions')).toMatch(/Master Ball variant/);
    expect(catalogMismatch({ number: '1', variant: 'Poke Ball' }, pc('Pokemon Prismatic Evolutions', 'Exeggcute [Ball]'), 'Prismatic Evolutions')).toBeNull();
    expect(catalogMismatch({ number: '1', variant: 'Master Ball' }, pc('Pokemon Prismatic Evolutions', 'Exeggcute [Master Ball]'), 'Prismatic Evolutions')).toBeNull();
    expect(catalogMismatch({ number: '1', variant: '' }, pc('Pokemon Prismatic Evolutions', 'Exeggcute [Reverse Holo]'), 'Prismatic Evolutions')).toBeNull();
    // Nothing to judge by.
    expect(catalogMismatch({}, null, 'Paldea Evolved')).toBeNull();
    expect(catalogMismatch({}, pc('Pokemon 30th Celebration'), null)).toBeNull();
  });

  it('leaves TCGplayer out of a day when their card is another set than PriceCharting’s product', async () => {
    // A 151 Lapras matched in TCGdex (151), but linked to PriceCharting's 30th Celebration Lapras.
    store.set('cards', 'c', lapras({ set: '30th Celebration', pricing: { source: 'pricecharting', id: LAPRAS_30TH, title: 'Lapras', set: 'Pokemon 30th Celebration', linkedBy: 'user' } }));
    await updater(dbNet()).updateCard('c');
    const e = (store.get('cards', 'c')!.prices as { usd: number; where: string; quotes: object; note: string }[])[0];
    expect(e).toMatchObject({ usd: 13.2, where: 'PriceCharting', quotes: { pricecharting: 13.2 } });
    expect(e.note).toMatch(/· TCGplayer left out: the card database's card is from 151, PriceCharting's product from 30th Celebration$/);
    // The rebuild leaves them out of past days the same way.
    const day = { id: 'd', date: '2026-10-09', type: 'market', currency: 'CAD', auto: true, usd: 300, amount: 420, where: 'TCGplayer', quotes: { pricecharting: 13, tcgplayer: 300 } };
    store.update('cards', 'c', { prices: [day], details: { source: 'tcgdex', result: 'complete', id: 'sv03.5-131', set: '151', checkedAt: '2026-10-01T00:00:00Z' } });
    await updater(dbNet()).rebuildPrices(true);
    expect(store.get('cards', 'c')!.prices).toEqual([expect.objectContaining({ usd: 13, amount: 18.2, where: 'PriceCharting', note: expect.stringMatching(/TCGplayer left out: the card database's card is from 151/) })]);
  });

  it('calls prices disagreeing when one is over 3 times another and US$5 apart', () => {
    expect(pricesDisagree({ pricecharting: 4, tcgplayer: 310 })).toBe(true);
    expect(pricesDisagree({ pricecharting: 10, tcgplayer: 29 })).toBe(false); // under 3×
    expect(pricesDisagree({ pricecharting: 0.1, tcgplayer: 0.9 })).toBe(false); // 9×, but cents apart
    expect(pricesDisagree({ pricecharting: 2, tcgplayer: 7.5 })).toBe(true);
    expect(pricesDisagree({ pricecharting: 300 })).toBe(false);
  });

  it("prices from TCGplayer without reading TCGplayer, with its TCGplayer product's picture", async () => {
    store.set('cards', 'c1', lapras());
    // Without PriceCharting's token.
    const net = dbNet();
    const s = await noPc(net).runAll('manual');
    expect(s.counts).toMatchObject({ updated: 1, failed: 0 });
    const c = store.get('cards', 'c1')!;
    // Matched to the TCGplayer product TCGdex names, without searching TCGplayer.
    expect(c.pricing).toMatchObject({ source: 'tcgplayer', id: '516694', linkedBy: 'auto', error: null, catalog: { tcgdexId: 'sv03.5-131' } });
    // Only its picture from TCGplayer's image server.
    expect(net.calls.some((u) => (u.includes('tcgplayer.com') && !u.includes('tcgplayer-cdn.tcgplayer.com')) || u.includes('pricecharting.com'))).toBe(false);
    // pokemontcg.io, which failed too often, isn't asked at all.
    expect(net.calls.some((u) => u.includes('pokemontcg.io'))).toBe(false);
    // Reverse holo: TCGplayer US$2.12 at the day's rate (TCGdex's Cardmarket price is not used).
    expect(c.prices).toEqual([
      expect.objectContaining({ where: 'TCGplayer', usd: 2.12, amount: 3.03, quotes: { tcgplayer: 2.12 }, note: 'Daily update · TCGplayer US$2.12 at 1.4271' }),
    ]);
    expect(c.pricing).toMatchObject({ imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/516694_in_1000x1000.jpg' });
    expect(fs.readFileSync(assets.find(c.officialImageId as string)!.file)).toEqual(JPEG);
    expect(store.get('settings', 'main')).toMatchObject({ usdToCad: 1.4271 });
    expect(store.get('settings', 'main')).not.toHaveProperty('eurToCad');
    expect(net.calls.filter((u) => u.includes('bankofcanada.ca')).every((u) => !u.includes('FXEURCAD'))).toBe(true);
    // The next day the picture isn't downloaded again.
    now = new Date('2026-10-11T15:00:00Z');
    const next = dbNet();
    await noPc(next).runAll('manual');
    expect(next.calls.filter((u) => u.includes('_in_1000x1000.jpg'))).toHaveLength(0);
    expect(store.get('cards', 'c1')!.prices).toHaveLength(2);
    // A pokemontcg.io picture a card got before it was dropped is kept.
    const old = assets.put(JPEG)!;
    store.set('cards', 'old', lapras({ officialImageId: old.id, pricing: { source: 'tcgplayer', id: '516694', linkedBy: 'auto', imageUrl: 'https://images.pokemontcg.io/sv3pt5/131_hires.png' } }));
    const kept = dbNet();
    expect(await noPc(kept).updateCard('old')).toBe('updated');
    expect(kept.calls.filter((u) => u.includes('_in_1000x1000.jpg'))).toHaveLength(0);
    expect(store.get('cards', 'old')).toMatchObject({ officialImageId: old.id, pricing: { imageUrl: 'https://images.pokemontcg.io/sv3pt5/131_hires.png' } });
  });

  it('compares PriceCharting too, keeping a PriceCharting picture the card already has', async () => {
    const pcLink = { source: 'pricecharting', id: LAPRAS_30TH, linkedBy: 'auto' };
    store.set('cards', 'fresh', lapras({ pricing: pcLink }));
    // Outside a daily update, the rates saved by the last one are used.
    store.set('settings', 'main', { usdToCad: 1.4271 });
    const net = dbNet();
    expect(await updater(net).updateCard('fresh')).toBe('updated');
    const fresh = store.get('cards', 'fresh')!;
    expect(fresh.pricing).toMatchObject({ source: 'pricecharting', pair: { source: 'tcgplayer', id: '516694', linkedBy: 'auto' }, imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/516694_in_1000x1000.jpg' });
    // This card (151's Lapras) is linked to the 30th Celebration Lapras on PriceCharting: its US$13.20
    // is far from TCGplayer's US$2.12, so the card is flagged; the blend (anchored on
    // PriceCharting) leaves it out.
    expect((fresh.prices as { where: string; quotes: object; note: string }[])[0]).toMatchObject({
      where: 'PriceCharting',
      quotes: { pricecharting: 13.2, tcgplayer: 2.12 },
      note: 'Daily update · PriceCharting US$13.20 · left out (more than 25% from PriceCharting): TCGplayer US$2.12 at 1.4271',
    });
    expect(fresh.pricing).toMatchObject({ disagree: { quotes: { pricecharting: 13.2, tcgplayer: 2.12 }, sig: `pricecharting:${LAPRAS_30TH}|tcgplayer:516694|sv03.5-131` } });
    // The person says the prices are right: no longer flagged, until the matches change.
    store.update('cards', 'fresh', { pricesDisagreeIgnored: `pricecharting:${LAPRAS_30TH}|tcgplayer:516694|sv03.5-131` });
    await updater(net).updateCard('fresh');
    expect(store.get('cards', 'fresh')!.pricing).toMatchObject({ disagree: null });
    // A card with a picture from PriceCharting's pages (before the API) keeps it.
    const pcPicture = assets.put(JPEG)!;
    const pcUrl = 'https://storage.googleapis.com/images.pricecharting.com/asqso2to674mken7/1600.jpg';
    store.set('cards', 'old', lapras({ pricing: { ...pcLink, imageUrl: pcUrl }, officialImageId: pcPicture.id }));
    const again = dbNet();
    expect(await updater(again).updateCard('old')).toBe('updated');
    expect(again.calls.some((u) => u.includes('_in_1000x1000.jpg'))).toBe(false);
    expect(store.get('cards', 'old')!.officialImageId).toBe(pcPicture.id);
  });

  it("logs TCGplayer's price for a card that prefers it, even far from PriceCharting's", async () => {
    store.set('settings', 'main', { usdToCad: 1.4271 });
    const pcLink = { source: 'pricecharting', id: LAPRAS_30TH, linkedBy: 'auto' };
    store.set('cards', 'pref', lapras({ pricing: { ...pcLink, prefer: 'tcgplayer' } }));
    expect(await updater(dbNet()).updateCard('pref')).toBe('updated');
    const c = store.get('cards', 'pref')!;
    const e = (c.prices as { where: string; usd: number; quotes: object; note: string }[])[0];
    expect(e).toMatchObject({ where: 'TCGplayer', usd: 2.12, quotes: { pricecharting: 13.2, tcgplayer: 2.12 } });
    expect(e.note).toContain('not used');
    expect(c.pricing).toMatchObject({ prefer: 'tcgplayer', disagree: { quotes: { pricecharting: 13.2, tcgplayer: 2.12 } } });
    // No TCGplayer price that day: PriceCharting's.
    const noTcg = () => {
      const card = JSON.parse(fixture('tcgdex-card.json'));
      delete card.pricing.tcgplayer;
      for (const v of card.variants_detailed) delete v.pricing.tcgplayer;
      return Response.json(card);
    };
    store.set('cards', 'nopref', lapras({ pricing: { ...pcLink, prefer: 'tcgplayer' } }));
    expect(await updater(dbNet({ 'api.tcgdex.net/v2/en/cards/sv03.5-131': noTcg })).updateCard('nopref')).toBe('updated');
    expect((store.get('cards', 'nopref')!.prices as { where: string; usd: number }[])[0]).toMatchObject({ where: 'PriceCharting', usd: 13.2 });
    // A graded card keeps PriceCharting's price for its grade.
    store.set('cards', 'graded', lapras({ grader: 'PSA', grade: '10', pricing: { ...pcLink, prefer: 'tcgplayer' } }));
    expect(await updater(dbNet()).updateCard('graded')).toBe('updated');
    expect((store.get('cards', 'graded')!.prices as object[])[0]).toMatchObject({ where: 'PriceCharting', usd: 120, grade: 'PSA 10' });
  });

  it("re-prices a preferred card's past days at TCGplayer's price when rebuilt", async () => {
    const day = (quotes: Record<string, number>) => ({ id: 'd1', date: '2026-10-09', type: 'market', currency: 'CAD', auto: true, usd: 13.2, amount: 18.84, where: 'PriceCharting', quotes, note: 'x' });
    store.set('cards', 'p', lapras({ pricing: { source: 'none', prefer: 'tcgplayer' }, prices: [day({ pricecharting: 13.2, tcgplayer: 2.12 })] }));
    store.set('cards', 'q', lapras({ pricing: { source: 'none' }, prices: [day({ pricecharting: 13.2, tcgplayer: 2.12 })] }));
    await updater(dbNet()).rebuildPrices(true);
    expect((store.get('cards', 'p')!.prices as object[])[0]).toMatchObject({ usd: 2.12, where: 'TCGplayer' });
    expect((store.get('cards', 'q')!.prices as object[])[0]).toMatchObject({ usd: 13.2, where: 'PriceCharting' });
  });

  it("doesn't price a card only Cardmarket prices", async () => {
    store.set('cards', 'c1', lapras({ variant: '', rarity: 'Common' }));
    // TCGdex has no TCGplayer price for it (so no product either), but Cardmarket's, which isn't used.
    const noTcg = () => {
      const card = JSON.parse(fixture('tcgdex-card.json'));
      delete card.pricing.tcgplayer;
      for (const v of card.variants_detailed) delete v.pricing.tcgplayer;
      return Response.json(card);
    };
    store.set('settings', 'main', { usdToCad: 1.4271 });
    const net = dbNet({ 'api.tcgdex.net/v2/en/cards/sv03.5-131': noTcg });
    const outcome = await noPc(net).updateCard('c1');
    const c = store.get('cards', 'c1')!;
    expect(c.pricing).toMatchObject({ source: 'none' });
    expect(c.prices).toEqual([]);
    expect(outcome).not.toBe('updated');
  });

  it("prices and links a Master Ball card from its own variant, undoing a match to the regular card's product", async () => {
    const tcgdex = (id: string, f: string) => ({ [`api.tcgdex.net/v2/en/cards/${id}`]: () => Response.json(JSON.parse(fixture(f))) });
    const exeggcute = { name: 'Exeggcute', set: 'Prismatic Evolutions', number: '001/131', rarity: 'Common', status: 'binder', prices: [], details: { source: 'tcgdex', result: 'complete', id: 'sv08.5-001', checkedAt: '2026-10-01T00:00:00Z' } };
    // As the update left it before variants were read: linked to the regular card's TCGplayer product.
    store.set('cards', 'mb', { ...exeggcute, variant: 'Master Ball', pricing: { source: 'tcgplayer', id: '610356', linkedBy: 'auto' } });
    store.set('cards', 'chosen', { ...exeggcute, variant: 'Master Ball', pricing: { source: 'tcgplayer', id: '610356', linkedBy: 'user' } });
    const net = dbNet(tcgdex('sv08.5-001', 'tcgdex-exeggcute.json'));
    await noPc(net).runAll('manual');
    const mb = store.get('cards', 'mb')!;
    expect(mb.pricing).toMatchObject({ source: 'tcgplayer', id: '610637', linkedBy: 'auto', imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/610637_in_1000x1000.jpg' });
    expect(mb.prices).toEqual([expect.objectContaining({ where: 'TCGplayer', usd: 1.27, quotes: { tcgplayer: 1.27 }, note: expect.stringMatching(/^Daily update \(Master Ball reverse\) · TCGplayer US\$1\.27 at/) })]);
    // The product the person chose stays; TCGdex doesn't price it (TCGplayer's pages aren't read), so the card has no price and says why.
    expect(store.get('cards', 'chosen')).toMatchObject({ pricing: { source: 'tcgplayer', id: '610356', linkedBy: 'user', error: expect.stringMatching(/doesn't price this TCGplayer product/) }, prices: [] });
  });

  it("never gives a 1st Edition or unlisted variant another printing's price, and pictures it from TCGdex when there's nothing larger", async () => {
    const charizard = { name: 'Charizard', set: 'Base Set', number: '4/102', rarity: 'Rare', status: 'binder', prices: [], details: { source: 'tcgdex', result: 'complete', id: 'base1-4', checkedAt: '2026-10-01T00:00:00Z' } };
    const pikachu = { name: 'Pikachu', set: '151', number: '025/165', rarity: 'Common', status: 'binder', prices: [], details: { source: 'tcgdex', result: 'complete', id: 'sv03.5-025', checkedAt: '2026-10-01T00:00:00Z' } };
    store.set('cards', 'first', { ...charizard, variant: '1st Edition Shadowless' });
    store.set('cards', 'staff', { ...pikachu, variant: 'Staff Stamp' });
    const TCGDEX_PIC = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('tcgdex picture')]);
    const net = dbNet({
      'api.tcgdex.net/v2/en/cards/base1-4': () => Response.json(JSON.parse(fixture('tcgdex-charizard.json'))),
      'api.tcgdex.net/v2/en/cards/sv03.5-025': () => Response.json(JSON.parse(fixture('tcgdex-pikachu.json'))),
      'assets.tcgdex.net/en/base/base1/4/high.png': () => new Response(new Uint8Array(TCGDEX_PIC)),
    });
    const s = await noPc(net).runAll('manual');
    // TCGdex has no TCGplayer price for the 1st Edition Shadowless card (only Cardmarket's, which isn't used), and never the US$928 unlimited card's.
    const first = store.get('cards', 'first')!;
    expect(first.prices).toEqual([]);
    expect(first.pricing).toMatchObject({ source: 'none', imageUrl: 'https://assets.tcgdex.net/en/base/base1/4/high.png' });
    expect(fs.readFileSync(assets.find(first.officialImageId as string)!.file)).toEqual(TCGDEX_PIC);
    // A stamp TCGdex doesn't list: no database price at all; left to a match on PriceCharting.
    expect(store.get('cards', 'staff')).toMatchObject({ prices: [], pricing: { source: 'none' } });
    expect(store.get('cards', 'staff')!.officialImageId ?? null).toBeNull();
    expect(s.counts).toMatchObject({ updated: 0, needsMatch: 2 });
  });

  it('pictures a card from its TCGplayer product when TCGdex has no picture', async () => {
    // Lost Origin's Trainer Gallery Snorlax: TCGdex has no picture of it, nor a TCGplayer price today, but names its TCGplayer product.
    const snorlax = (over: Record<string, unknown> = {}) => ({ name: 'Snorlax', set: 'Lost Origin Trainer Gallery', number: 'TG10/TG30', rarity: 'Rare', status: 'binder', prices: [], details: { source: 'tcgdex', result: 'complete', id: 'swsh11tg-TG10', checkedAt: '2026-10-01T00:00:00Z' }, ...over });
    store.set('cards', 'tg', snorlax());
    store.set('cards', 'off', snorlax({ pricing: { source: 'none', pair: { source: 'tcgplayer', off: true } } }));
    const tgNet = () => dbNet({ 'api.tcgdex.net/v2/en/cards/swsh11tg-TG10': () => Response.json(JSON.parse(fixture('tcgdex-snorlax-tg.json'))) });
    const net = tgNet();
    const s = await noPc(net).runAll('manual');
    expect(s.counts).toMatchObject({ updated: 0, needsMatch: 2 });
    const tg = store.get('cards', 'tg')!;
    expect(tg.prices).toEqual([]);
    expect(tg.pricing).toMatchObject({ imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/284270_in_1000x1000.jpg' });
    expect(fs.readFileSync(assets.find(tg.officialImageId as string)!.file)).toEqual(JPEG);
    // Not when the person turned TCGplayer off for the card.
    expect(store.get('cards', 'off')!.officialImageId ?? null).toBeNull();
    expect(net.calls.filter((u) => u.includes('tcgplayer-cdn'))).toHaveLength(1);

    // The next day it keeps that picture.
    now = new Date('2026-10-11T15:00:00Z');
    const next = tgNet();
    await noPc(next).runAll('manual');
    expect(store.get('cards', 'tg')!.officialImageId).toBe(tg.officialImageId);
    expect(next.calls.filter((u) => u.includes('tcgplayer-cdn'))).toHaveLength(0);
  });

  it("falls back to the next picture when one won't download", async () => {
    store.set('cards', 'c1', lapras({ variant: '' }));
    const TCGDEX_PIC = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('tcgdex picture')]);
    const log = new Logger({ stdout: false });
    // TCGplayer's image server refusing: TCGdex's own picture.
    const net = dbNet({
      '516694_in_1000x1000.jpg': () => new Response('denied', { status: 403 }),
      'assets.tcgdex.net/en/sv/sv03.5/131/high.png': () => new Response(new Uint8Array(TCGDEX_PIC)),
    });
    await new PriceUpdater({ store, assets, fetcher: net.fetcher, now: () => now, delayMs: 0, timeZone: 'America/Vancouver', catalog: new Catalog({ fetcher: net.fetcher }), log }).updateCard('c1');
    const c = store.get('cards', 'c1')!;
    expect(c.pricing).toMatchObject({ imageUrl: 'https://assets.tcgdex.net/en/sv/sv03.5/131/high.png' });
    expect(fs.readFileSync(assets.find(c.officialImageId as string)!.file)).toEqual(TCGDEX_PIC);
    expect(log.query({ level: 'info', cat: 'pricing', text: 'picture from assets.tcgdex.net' })).toHaveLength(1);
    expect(log.query({ level: 'warn', cat: 'pricing', text: 'No new image' })).toHaveLength(0);
  });

  it('updates only pictures, only prices, or everything, looking details up again when told to', async () => {
    const snorlax = { name: 'Snorlax', set: 'Lost Origin Trainer Gallery', number: 'TG10/TG30', rarity: 'Rare', artist: 'Kouki Saitou', status: 'binder', prices: [], details: { source: 'tcgdex', result: 'complete', id: 'swsh11tg-TG10', checkedAt: '2026-10-01T00:00:00Z' } };
    const catalog = { tcgdexId: 'swsh11tg-TG10' };
    store.set('cards', 'tg', { ...snorlax, pricing: { source: 'none', catalog } });
    // Pictured already (from pokemontcg.io, before it was dropped): kept.
    const pictured = assets.put(JPEG)!;
    store.set('cards', 'done', lapras({ officialImageId: pictured.id, pricing: { source: 'tcgplayer', id: '516694', linkedBy: 'auto', imageUrl: 'https://images.pokemontcg.io/sv3pt5/131_hires.png' } }));
    // Pictured with TCGdex's smaller picture: TCGplayer's product picture replaces it.
    const small = assets.put(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('tcgdex picture')]))!;
    store.set('cards', 'small', lapras({ variant: '', officialImageId: small.id, pricing: { source: 'tcgplayer', id: '516694', linkedBy: 'auto', imageUrl: 'https://assets.tcgdex.net/en/sv/sv03.5/131/high.png' } }));
    store.set('cards', 'sold', { ...snorlax, status: 'sold' });
    const tgNet = () => dbNet({ 'api.tcgdex.net/v2/en/cards/swsh11tg-TG10': () => Response.json(JSON.parse(fixture('tcgdex-snorlax-tg.json'))) });

    // Pictures only: the card without one and the one with TCGdex's small picture (not the pictured
    // one, nor the sold one); no price, no exchange rate.
    let net = tgNet();
    let s = await noPc(net).runAll('manual', 'pictures');
    expect(s).toMatchObject({ scope: 'pictures', counts: { updated: 2 } });
    expect(net.calls.some((u) => u.includes('bankofcanada.ca'))).toBe(false);
    expect(store.get('cards', 'tg')).toMatchObject({ prices: [], pricing: { imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/284270_in_1000x1000.jpg' } });
    expect(store.get('cards', 'small')).toMatchObject({ prices: [], pricing: { imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/516694_in_1000x1000.jpg' } });
    expect(assets.find(small.id)).toBeFalsy();
    expect(store.get('cards', 'done')!.officialImageId).toBe(pictured.id);
    // A picture update is kept apart from the price update: the day's prices are still due.
    const st = store.get('settings', 'pricing')!;
    expect(st.lastRun).toBeUndefined();
    expect(st.lastPictureRun).toMatchObject({ scope: 'pictures', reason: 'manual' });
    expect(noPc(tgNet()).dueToday()).toBe(true);
    // Nothing left to picture.
    await noPc(tgNet()).runAll('manual', 'pictures');
    expect(store.get('settings', 'pricing')!.total).toBe(0);

    // Prices only: prices logged, no picture downloaded.
    store.update('cards', 'tg', { officialImageId: null, pricing: { source: 'none', catalog } });
    net = tgNet();
    s = await noPc(net).runAll('manual', 'prices');
    expect(s).toMatchObject({ scope: 'prices' });
    expect(store.get('cards', 'tg')!.prices).toEqual([]);
    expect(store.get('cards', 'tg')!.officialImageId).toBeNull();
    expect(net.calls.some((u) => u.includes('_in_1000x1000.jpg') || u.includes('assets.tcgdex.net'))).toBe(false);
    expect(noPc(tgNet()).dueToday()).toBe(false);

    // Everything, told to ask again: details looked up again (even this week), then price and picture.
    const fills: [string, boolean][] = [];
    const details = { execute: async ({ cardId, force = false }: { cardId: string; force?: boolean }) => (fills.push([cardId, force]), 'skipped' as const) };
    net = tgNet();
    await new PriceUpdater({ store, assets, fetcher: net.fetcher, now: () => now, delayMs: 0, timeZone: 'America/Vancouver', catalog: new Catalog({ fetcher: net.fetcher }), details }).runAll('manual', 'all', true);
    expect(fills).toEqual([['tg', true], ['done', true], ['small', true], ['sold', true]]);
    expect(store.get('cards', 'tg')).toMatchObject({ pricing: { imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/284270_in_1000x1000.jpg' } });
    // Still one automatic price a day.
    expect(store.get('cards', 'tg')!.prices).toEqual([]);
  });

  it('gets no picture in a prices-only update for a card TCGdex knows but no source prices', async () => {
    store.set('cards', 'tg', { name: 'Snorlax', set: 'Lost Origin Trainer Gallery', number: 'TG10/TG30', rarity: 'Rare', status: 'binder', prices: [], details: { source: 'tcgdex', result: 'complete', id: 'swsh11tg-TG10', checkedAt: '2026-10-01T00:00:00Z' } });
    const net = dbNet({ 'api.tcgdex.net/v2/en/cards/swsh11tg-TG10': () => Response.json(JSON.parse(fixture('tcgdex-snorlax-tg.json'))) });
    await noPc(net).runAll('manual', 'prices');
    expect(store.get('cards', 'tg')).toMatchObject({ prices: [] });
    expect(store.get('cards', 'tg')!.officialImageId ?? null).toBeNull();
    expect(net.calls.some((u) => u.includes('_in_1000x1000.jpg') || u.includes('assets.tcgdex.net'))).toBe(false);
  });

  it("fills what the databases lack from TCGplayer's own catalog (tcgcsv.com): price, product, picture, rarity and release date", async () => {
    const tcgcsvFile = (f: string) => () => new Response(fs.readFileSync(path.join(import.meta.dirname, '../fixtures', 'tcgcsv', f), 'utf8'), { headers: { 'Content-Type': 'application/json' } });
    const tcgcsvNet = (over: Record<string, () => Response> = {}) =>
      dbNet({
        'api.tcgdex.net/v2/en/cards/swsh11tg-TG10': () => Response.json(JSON.parse(fixture('tcgdex-snorlax-tg.json'))),
        'tcgcsv.com/tcgplayer/3/groups': tcgcsvFile('groups.json'),
        'tcgcsv.com/tcgplayer/3/3172/products': tcgcsvFile('3172-products.json'),
        'tcgcsv.com/tcgplayer/3/3172/prices': tcgcsvFile('3172-prices.json'),
        'tcgcsv.com/tcgplayer/3/23821/products': tcgcsvFile('23821-products.json'),
        'tcgcsv.com/tcgplayer/3/23821/prices': tcgcsvFile('23821-prices.json'),
        ...over,
      });
    const withTcgcsv = (net: Net) =>
      withPriceLinks(new PriceUpdater({ store, assets, fetcher: net.fetcher, now: () => now, delayMs: 0, timeZone: 'America/Vancouver', catalog: new Catalog({ fetcher: net.fetcher }), tcgcsv: new TcgCsv({ fetcher: net.fetcher, now: () => now, gapMs: 0 }), pricecharting: pcApi(net, null) }), store);
    const tgMarket = (JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../fixtures', 'tcgcsv', '3172-prices.json'), 'utf8')).results as { productId: number; marketPrice: number }[]).find((p) => p.productId === 284270)!.marketPrice;
    // TCGdex knows Snorlax TG10 but has no TCGplayer price for it.
    store.set('cards', 'tg', { name: 'Snorlax', set: 'Lost Origin Trainer Gallery', number: 'TG10/TG30', status: 'binder', prices: [], details: { source: 'tcgdex', result: 'complete', id: 'swsh11tg-TG10', checkedAt: '2026-10-01T00:00:00Z' } });
    // TCGdex doesn't know these at all: TCGplayer's catalog names their products (the Poké Ball one its own).
    store.set('cards', 'ball', { name: 'Eevee', set: 'Prismatic Evolutions', number: '074/131', variant: 'Poke Ball', status: 'binder', prices: [] });
    store.set('cards', 'plain', { name: 'Eevee', set: 'Prismatic Evolutions', number: '074/131', status: 'binder', prices: [] });
    // TCGplayer turned off: none of its prices.
    store.set('cards', 'off', { name: 'Snorlax', set: 'Lost Origin Trainer Gallery', number: 'TG10/TG30', status: 'binder', prices: [], pricing: { source: 'none', pair: { source: 'tcgplayer', off: true } }, details: { source: 'tcgdex', result: 'complete', id: 'swsh11tg-TG10', checkedAt: '2026-10-01T00:00:00Z' } });
    const net = tcgcsvNet();
    const s = await withTcgcsv(net).runAll('manual');
    expect(s.counts).toMatchObject({ updated: 3, needsMatch: 1, failed: 0 });

    const tg = store.get('cards', 'tg')!;
    expect(tg.pricing).toMatchObject({ source: 'tcgplayer', id: '284270', linkedBy: 'auto', imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/284270_in_1000x1000.jpg' });
    expect(tg.prices).toEqual([expect.objectContaining({ where: 'TCGplayer', usd: tgMarket, quotes: { tcgplayer: tgMarket } })]);
    expect(tg).toMatchObject({ rarity: 'Ultra Rare', released: '2022-09-09' });

    const ball = store.get('cards', 'ball')!, plain = store.get('cards', 'plain')!;
    expect(ball.pricing).toMatchObject({ source: 'tcgplayer', id: '610590', imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/610590_in_1000x1000.jpg' });
    expect(plain.pricing).toMatchObject({ source: 'tcgplayer', id: '610429' });
    expect((ball.prices as { usd: number }[])[0].usd).toBeGreaterThan((plain.prices as { usd: number }[])[0].usd);
    expect(plain).toMatchObject({ rarity: 'Common', released: '2025-01-17' });

    const off = store.get('cards', 'off')!;
    expect(off.prices).toEqual([]);
    // Each set downloaded once for the whole update.
    expect(net.calls.filter((u) => u.includes('tcgcsv.com/tcgplayer/3/3172/products'))).toHaveLength(1);

    // tcgcsv.com down: the update carries on with what the databases give (TCGdex has no TCGplayer price for this card).
    store.set('cards', 'tg2', { name: 'Snorlax', set: 'Lost Origin Trainer Gallery', number: 'TG10/TG30', status: 'binder', prices: [], details: { source: 'tcgdex', result: 'complete', id: 'swsh11tg-TG10', checkedAt: '2026-10-01T00:00:00Z' } });
    const down = dbNet({
      'api.tcgdex.net/v2/en/cards/swsh11tg-TG10': () => Response.json(JSON.parse(fixture('tcgdex-snorlax-tg.json'))),
      'tcgcsv.com': () => new Response('', { status: 503 }),
    });
    expect(await withTcgcsv(down).updateCard('tg2')).not.toBe('updated');
    expect(store.get('cards', 'tg2')!.prices).toEqual([]);
  });

  it("doesn't download TCGplayer's set just to picture a card whose regular TCGplayer product TCGdex names", async () => {
    const tcgcsvFile = (f: string) => () => new Response(fs.readFileSync(path.join(import.meta.dirname, '../fixtures', 'tcgcsv', f), 'utf8'), { headers: { 'Content-Type': 'application/json' } });
    const net = dbNet({ 'tcgcsv.com/tcgplayer/3/groups': tcgcsvFile('groups.json') });
    const u = new PriceUpdater({ store, assets, fetcher: net.fetcher, now: () => now, delayMs: 0, timeZone: 'America/Vancouver', catalog: new Catalog({ fetcher: net.fetcher }), tcgcsv: new TcgCsv({ fetcher: net.fetcher, now: () => now, gapMs: 0 }), pricecharting: pcApi(net, null) });
    store.set('cards', 'fresh', lapras({ variant: '', released: '2023-09-22' }));
    expect(await u.updateCard('fresh')).toBe('updated');
    expect(store.get('cards', 'fresh')!.pricing).toMatchObject({ imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/516694_in_1000x1000.jpg' });
    expect(net.calls.filter((c) => c.includes('tcgcsv.com'))).toEqual([]);
  });

  it("carries on without the databases when they don't answer", async () => {
    store.set('cards', 'c1', lapras({ pricing: { source: 'pricecharting', id: LAPRAS_30TH, linkedBy: 'auto', pair: { source: 'tcgplayer', id: null, checkedAt: '2026-10-09T00:00:00Z' } } }));
    const net = dbNet({ 'api.tcgdex.net/v2/en/cards/sv03.5-131': () => new Response('down', { status: 500 }) });
    expect(await updater(net).updateCard('c1')).toBe('updated');
    expect(store.get('cards', 'c1')!.prices).toEqual([expect.objectContaining({ where: 'PriceCharting', quotes: { pricecharting: 13.2 } })]);
  });
  it("matches on TCGplayer through the card databases when PriceCharting doesn't list the card, and makes PriceCharting's product the main one once chosen", async () => {
    store.set('cards', 'c1', lapras({ name: 'Lapras', number: '131/165', variant: '' }));
    const net = dbNet({ 'api/products?q=': () => Response.json({ status: 'success', products: [] }) });
    const u = updater(net);
    expect(await u.updateCard('c1')).toBe('updated');
    let c = store.get('cards', 'c1')!;
    expect(c.pricing).toMatchObject({ source: 'tcgplayer', id: '516694', linkedBy: 'auto', pair: { source: 'pricecharting', id: null } });
    expect((c.prices as { where: string; quotes: object }[]).at(-1)).toMatchObject({ quotes: { tcgplayer: 0.24 } });
    // The person chooses its PriceCharting product: the main product now; TCGplayer's stays as its pair.
    expect(await u.link('c1', { source: 'pricecharting', id: '5809512', url: 'https://www.pricecharting.com/game/5809512', title: 'Lapras', set: 'Pokemon Scarlet & Violet 151' })).toBe('updated');
    c = store.get('cards', 'c1')!;
    expect(c.pricing).toMatchObject({ source: 'pricecharting', id: '5809512', linkedBy: 'user', pair: { source: 'tcgplayer', id: '516694', linkedBy: 'auto' } });
    expect((c.prices as { where: string; quotes: object }[]).at(-1)).toMatchObject({ where: 'PriceCharting', quotes: { pricecharting: 1.01, tcgplayer: 0.24 } });
  });

  describe('a card whose every copy has the anniversary stamp', () => {
    const TD = { id: '30th-131', localId: '131', name: 'Lapras', set: { id: '30th', name: '30th Celebration' }, variants_detailed: [{ type: 'holo', stamp: ['30th-anniversary'], thirdParty: { tcgplayer: 700001 }, pricing: { tcgplayer: { holofoil: { marketPrice: 3 } } } }] };
    const stamped = (over: Record<string, unknown> = {}) => lapras({ set: '30th Celebration', number: '131/128', variant: '30th Anniversary Holo', details: { source: 'tcgdex', result: 'complete', id: '30th-131', checkedAt: '2026-10-01T00:00:00Z' }, ...over });
    const net = (over: Record<string, () => Response> = {}) => dbNet({ 'api.tcgdex.net/v2/en/cards/30th-131': () => Response.json(TD), ...over });
    const nothing = { 'api/products?q=': () => Response.json({ status: 'success', products: [] }) };
    const searches = (n: Net) => n.calls.filter((u) => u.includes('api/products?q=')).length;
    const yesterday = '2026-10-09T15:00:00Z';
    const missed = () => ({ source: 'tcgplayer', id: '700001', linkedBy: 'auto', pair: { source: 'pricecharting', id: null, checkedAt: yesterday } });

    it("links it to PriceCharting's plain product, with TCGplayer's as the pair", async () => {
      store.set('cards', 'c1', stamped());
      expect(await updater(net()).updateCard('c1')).toBe('updated');
      expect(store.get('cards', 'c1')).toMatchObject({ variant: '30th Anniversary Holo', pricing: { source: 'pricecharting', id: LAPRAS_30TH, pair: { source: 'tcgplayer', id: '700001' } } });
    });

    it('looks for a card missed because of the stamp at the next update, once', async () => {
      store.set('cards', 'found', stamped({ pricing: missed() }));
      await updater(net()).updateCard('found');
      expect(store.get('cards', 'found')!.pricing).toMatchObject({ source: 'pricecharting', id: LAPRAS_30TH });

      store.set('cards', 'none', stamped({ pricing: missed() }));
      const first = net(nothing);
      await updater(first).updateCard('none');
      expect(searches(first)).toBe(1);
      expect(store.get('cards', 'none')!.pricing).toMatchObject({ pair: { source: 'pricecharting', id: null, stampRead: true } });
      const second = net(nothing);
      await updater(second).updateCard('none');
      expect(searches(second)).toBe(0);
    });

    it("doesn't count a search made while TCGdex didn't answer", async () => {
      store.set('cards', 'c1', stamped({ pricing: { source: 'tcgplayer', id: '700001', linkedBy: 'auto' } }));
      await updater(net({ ...nothing, 'api.tcgdex.net/v2/en/cards/30th-131': () => new Response('down', { status: 503 }) })).updateCard('c1');
      expect((store.get('cards', 'c1')!.pricing as { pair: { stampRead?: boolean } }).pair.stampRead).toBeUndefined();
      await updater(net()).updateCard('c1');
      expect(store.get('cards', 'c1')!.pricing).toMatchObject({ source: 'pricecharting', id: LAPRAS_30TH });
    });

    it('leaves PriceCharting turned off, and products chosen by hand, alone', async () => {
      store.set('cards', 'off', stamped({ pricing: { ...missed(), pair: { source: 'pricecharting', off: true } } }));
      store.set('cards', 'chosen', stamped({ pricing: { source: 'pricecharting', id: '5809512', title: 'Lapras', linkedBy: 'user' } }));
      const n = net();
      await updater(n).updateCard('off');
      await updater(n).updateCard('chosen');
      expect(searches(n)).toBe(0);
      expect(store.get('cards', 'off')!.pricing).toMatchObject({ source: 'tcgplayer', pair: { source: 'pricecharting', off: true } });
      expect(store.get('cards', 'chosen')!.pricing).toMatchObject({ source: 'pricecharting', id: '5809512', linkedBy: 'user' });
    });
  });

  it('uses the sources that answered when PriceCharting fails or has no price', async () => {
    const both = () => lapras({ variant: '', pricing: { source: 'pricecharting', id: LAPRAS_30TH, linkedBy: 'auto', pair: { source: 'tcgplayer', id: '516694', linkedBy: 'auto' } } });
    store.set('cards', 'pcDown', both());
    expect(await updater(dbNet({ 'product?id=': () => new Response('down', { status: 503 }) })).updateCard('pcDown')).toBe('updated');
    expect(store.get('cards', 'pcDown')).toMatchObject({ pricing: { error: expect.stringMatching(/503/), pair: { error: null } }, prices: [expect.objectContaining({ where: 'TCGplayer', usd: 0.24, quotes: { tcgplayer: 0.24 } })] });
    store.set('cards', 'pcNoPrice', both());
    expect(await updater(dbNet({ 'product?id=': () => Response.json({ status: 'success', id: LAPRAS_30TH, 'product-name': 'Lapras #131', 'console-name': 'Pokemon 30th Celebration' }) })).updateCard('pcNoPrice')).toBe('updated');
    expect(store.get('cards', 'pcNoPrice')).toMatchObject({ pricing: { error: null }, prices: [expect.objectContaining({ where: 'TCGplayer', quotes: { tcgplayer: 0.24 } })] });
    // PriceCharting and the card databases both down: a failure.
    store.set('cards', 'allDown', both());
    expect(await updater(dbNet({ 'product?id=': () => new Response('down', { status: 503 }), 'api.tcgdex.net/v2/en/cards/sv03.5-131': () => new Response('down', { status: 503 }) })).updateCard('allDown')).toBe('failed');
    expect(store.get('cards', 'allDown')).toMatchObject({ prices: [], pricing: { error: expect.stringMatching(/PriceCharting answered 503/) } });
  });

  it("lets the person choose or stop using the card's TCGplayer product, keeping their choices when correcting a match", async () => {
    store.set('cards', 'c1', lapras({ variant: '', pricing: { source: 'pricecharting', id: LAPRAS_30TH, linkedBy: 'auto' } }));
    const net = dbNet();
    const u = updater(net);
    await u.updateCard('c1');
    expect(store.get('cards', 'c1')!.pricing).toMatchObject({ pair: { source: 'tcgplayer', id: '516694', linkedBy: 'auto' } });
    // A TCGplayer product TCGdex doesn't name can be chosen, but has no price (TCGplayer's pages aren't read).
    await u.link('c1', { source: 'tcgplayer', id: '517045', url: 'https://www.tcgplayer.com/product/517045', title: 'Lapras', set: 'SV: Scarlet & Violet 151' });
    expect(store.get('cards', 'c1')!.pricing).toMatchObject({ source: 'pricecharting', pair: { id: '517045', linkedBy: 'user', error: expect.stringMatching(/doesn't price this TCGplayer product/) } });
    // Correcting PriceCharting's product keeps the person's TCGplayer choice.
    await u.link('c1', { source: 'pricecharting', id: '5809512', url: '', title: 'Lapras', set: 'Pokemon Scarlet & Violet 151' });
    expect(store.get('cards', 'c1')!.pricing).toMatchObject({ id: '5809512', pair: { id: '517045', linkedBy: 'user' } });
    // Turned off: TCGplayer's price isn't used, not even when the card is matched again.
    expect(await u.link('c1', { pair: 'off' })).toBe('updated');
    await u.link('c1', { source: 'auto' });
    expect(store.get('cards', 'c1')).toMatchObject({ pricing: { source: 'pricecharting', pair: { source: 'tcgplayer', off: true } } });
    expect((store.get('cards', 'c1')!.prices as { quotes: Record<string, number> }[]).at(-1)!.quotes.tcgplayer).toBeUndefined();
    // Back on: the product TCGdex names, straight away.
    await u.link('c1', { pair: 'auto' });
    expect(store.get('cards', 'c1')!.pricing).toMatchObject({ pair: { source: 'tcgplayer', id: '516694', linkedBy: 'auto' } });
  });

  it("values a graded card at PriceCharting's price for its grade only", async () => {
    store.set('cards', 'g', lapras({ grader: 'PSA', grade: '10', pricing: { source: 'pricecharting', id: LAPRAS_30TH, linkedBy: 'auto' } }));
    store.set('settings', 'main', { usdToCad: 1.4271 });
    await updater(dbNet()).updateCard('g');
    // Not TCGplayer's (raw card) price, though it's known.
    expect((store.get('cards', 'g')!.prices as object[])[0]).toMatchObject({ where: 'PriceCharting', usd: 120, grade: 'PSA 10', quotes: { pricecharting: 120 } });
  });

  it("keeps a graded card's last price when PriceCharting doesn't answer, rather than logging the raw card's", async () => {
    const earlier = { id: 'y', type: 'market', currency: 'CAD', date: '2026-10-09', auto: true, where: 'PriceCharting', usd: 120, amount: 164.4, quotes: { pricecharting: 120 }, grade: 'PSA 10' };
    const graded = (pricing: object) => lapras({ variant: '', grader: 'PSA', grade: '10', prices: [earlier], pricing });
    // PriceCharting as the main product, and as the pair of a TCGplayer product.
    store.set('cards', 'main', graded({ source: 'pricecharting', id: LAPRAS_30TH, linkedBy: 'auto', pair: { source: 'tcgplayer', id: '516694', linkedBy: 'auto' } }));
    store.set('cards', 'pair', graded({ source: 'tcgplayer', id: '516694', linkedBy: 'auto', pair: { source: 'pricecharting', id: LAPRAS_30TH, linkedBy: 'auto' } }));
    const down = () => dbNet({ 'product?id=': () => new Response('down', { status: 503 }) });
    for (const id of ['main', 'pair']) {
      expect(await updater(down()).updateCard(id)).toBe('failed');
      expect(store.get('cards', id)!.prices).toEqual([earlier]);
      expect(store.get('cards', id)!.pricing).toMatchObject({ error: expect.stringMatching(/503/) });
    }
    // PriceCharting paused after "too many requests": the first card meets the 429, the next finds it paused.
    store.set('cards', 'main', graded({ source: 'pricecharting', id: LAPRAS_30TH, linkedBy: 'auto', pair: { source: 'tcgplayer', id: '516694', linkedBy: 'auto' } }));
    store.set('cards', 'pair', graded({ source: 'tcgplayer', id: '516694', linkedBy: 'auto', pair: { source: 'pricecharting', id: LAPRAS_30TH, linkedBy: 'auto' } }));
    const tooMany = () => new Response(JSON.stringify({ status: 'error', 'error-message': 'Rate limit' }), { status: 429, headers: { 'Retry-After': '1800' } });
    const paused = updater(dbNet({ 'product?id=': tooMany }));
    for (const id of ['main', 'pair']) {
      expect(await paused.updateCard(id)).toBe('failed');
      expect(store.get('cards', id)!.prices).toEqual([earlier]);
      expect(store.get('cards', id)!.pricing).toMatchObject({ error: expect.stringMatching(/too many requests/) });
    }
    expect(paused.siteOut('pricecharting')).toMatch(/too many requests/);
    // One with no PriceCharting product to ask (not looked for yet, or just found gone) keeps its last price too.
    store.set('cards', 'tcgOnly', graded({ source: 'tcgplayer', id: '516694', linkedBy: 'auto' }));
    expect(await paused.updateCard('tcgOnly')).toBe('failed');
    expect(store.get('cards', 'tcgOnly')).toMatchObject({ prices: [earlier], pricing: { error: expect.stringMatching(/too many requests.*keeps its last price/) } });
    // Its product gone, and PriceCharting paused when it's matched again: the TCGplayer match doesn't price it raw.
    store.set('cards', 'gone', graded({ source: 'pricecharting', id: '424242', linkedBy: 'auto' }));
    const goneThenPaused = dbNet({ 'product?id=424242': () => Response.json({ status: 'error', 'error-message': 'No such product' }, { status: 404 }), 'products?q=': tooMany });
    expect(await updater(goneThenPaused).updateCard('gone')).toBe('failed');
    expect(store.get('cards', 'gone')!.prices).toEqual([earlier]);
    // Without PriceCharting's token it's never asked: a graded card gets the ungraded price, saying why.
    store.set('cards', 'noToken', graded({ source: 'tcgplayer', id: '516694', linkedBy: 'auto' }));
    expect(await updater(dbNet(), undefined, null).updateCard('noToken')).toBe('updated');
    expect((store.get('cards', 'noToken')!.prices as { note: string }[])[1].note).toMatch(/no PriceCharting product for its graded price, so the ungraded price$/);
    // PriceCharting answering with no graded prices: the raw card's price, saying so.
    store.set('cards', 'noGrades', graded({ source: 'pricecharting', id: LAPRAS_30TH, linkedBy: 'auto' }));
    const plain = dbNet({ 'product?id=': () => Response.json({ status: 'success', id: LAPRAS_30TH, 'product-name': 'Lapras #131', 'console-name': 'Pokemon 30th Celebration', 'loose-price': 1320 }) });
    expect(await updater(plain).updateCard('noGrades')).toBe('updated');
    expect((store.get('cards', 'noGrades')!.prices as { note: string }[])[1].note).toMatch(/no graded price on PriceCharting, so the ungraded price$/);
  });

  it('purges everything that came from PriceCharting, and forgets its token', async () => {
    const pcPicture = assets.put(JPEG)!;
    const day = (date: string, where: string, usd: number, quotes: Record<string, number>, over: object = {}) => ({ id: date + where, type: 'market', currency: 'CAD', date, auto: true, where, usd, amount: Math.round(usd * 140) / 100, quotes, ...over });
    store.set('cards', 'pc', lapras({
      officialImageId: pcPicture.id,
      pricing: { source: 'pricecharting', id: LAPRAS_30TH, linkedBy: 'user', imageUrl: 'https://storage.googleapis.com/images.pricecharting.com/x/1600.jpg', pair: { source: 'tcgplayer', id: '516694', linkedBy: 'auto' } },
      prices: [
        day('2026-10-08', 'PriceCharting', 13.2, { pricecharting: 13.2, tcgplayer: 2.12, cardmarket: 3.44 }),
        day('2026-10-09', 'TCGplayer', 20, { pricecharting: 13.2, tcgplayer: 20 }, { note: 'Daily update · higher of PriceCharting US$13.20 and TCGplayer US$20.00 at 1.4000' }),
        day('2026-10-07', 'PriceCharting', 13.2, { pricecharting: 13.2 }),
        day('2026-10-06', 'PriceCharting', 120, { pricecharting: 120 }, { grade: 'PSA 10' }),
        { id: 'mine', type: 'market', amount: 15, currency: 'CAD', date: '2026-10-01', where: 'PriceCharting' },
      ],
    }));
    store.set('cards', 'only', lapras({ pricing: { source: 'pricecharting', id: '5809512', linkedBy: 'auto', pair: { source: 'tcgplayer', id: null, checkedAt: '2026-10-01T00:00:00Z' } } }));
    store.set('cards', 'none', lapras({ pricing: { source: 'none', candidates: [{ source: 'pricecharting', id: '1' }, { source: 'tcgplayer', id: '2' }] } }));
    store.set('cards', 'tcg', lapras({ pricing: { source: 'tcgplayer', id: '516694', pair: { source: 'pricecharting', id: null, checkedAt: '2026-10-01T00:00:00Z' } }, prices: [day('2026-10-09', 'TCGplayer', 2, { tcgplayer: 2 })] }));
    const before = JSON.stringify(store.get('cards', 'tcg')!.prices);
    let forgotten = false;
    const out = await updater(dbNet()).purgePriceCharting(() => (forgotten = true));
    expect(forgotten).toBe(true);
    expect(out).toEqual({ cards: 4, prices: 4, removed: 2, pictures: 1 });
    const pc = store.get('cards', 'pc')!;
    // Its TCGplayer product is the main one now; the picture is gone (the next update downloads another).
    expect(pc.pricing).toMatchObject({ source: 'tcgplayer', id: '516694', pair: null, imageUrl: null });
    expect(pc.officialImageId).toBeNull();
    expect(assets.find(pcPicture.id)).toBeNull();
    // Entries PriceCharting set are re-priced from the day's other sources (by the price method) at the same rate, or removed; the person's own stays. A Cardmarket quote logged earlier stays in the entry but no longer counts.
    expect(pc.prices).toEqual([
      expect.objectContaining({ date: '2026-10-08', where: 'TCGplayer', usd: 2.12, amount: 2.97, quotes: { tcgplayer: 2.12, cardmarket: 3.44 }, note: "Daily update · TCGplayer US$2.12 at 1.4000 (PriceCharting's price removed)" }),
      expect.objectContaining({ date: '2026-10-09', where: 'TCGplayer', usd: 20, quotes: { tcgplayer: 20 }, note: "Daily update · TCGplayer US$20.00 (PriceCharting's price removed)" }),
      expect.objectContaining({ id: 'mine', where: 'PriceCharting' }),
    ]);
    expect(store.get('cards', 'only')!.pricing).toMatchObject({ source: 'none', id: null, title: null, pair: { source: 'tcgplayer', id: null } });
    expect(store.get('cards', 'none')!.pricing).toMatchObject({ candidates: [{ source: 'tcgplayer', id: '2' }] });
    expect(store.get('cards', 'tcg')!.pricing).toMatchObject({ source: 'tcgplayer', pair: null });
    expect(JSON.stringify(store.get('cards', 'tcg')!.prices)).toBe(before);
    // Nothing PriceCharting gave is left in what was changed, apart from the person's own entry.
    expect(JSON.stringify({ ...pc, prices: (pc.prices as { id: string }[]).filter((e) => e.id !== 'mine') })).not.toMatch(/13\.2|PriceCharting US/);
  });
});

describe('pricing over HTTP', () => {
  let dir: string;
  let secrets: string;
  let store: Store;
  let assets: Assets;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'binder-api-'));
    secrets = fs.mkdtempSync(path.join(os.tmpdir(), 'binder-secrets-'));
    store = new Store(dir);
    assets = new Assets(dir);
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(secrets, { recursive: true, force: true });
  });
  /** The app as src/main.ts and src/compose.ts put it together: PriceCharting's token in its own secret file. */
  const setup = (net: Net, o: { token?: string } = {}) => {
    const token = new Secret(secrets, 'pricecharting-token');
    if (o.token) token.write(o.token);
    const api = new PriceCharting({ token: () => token.read(), fetcher: net.fetcher, gapMs: 0 });
    const config = new Config(dir);
    const updater = new PriceUpdater({ store, assets, fetcher: net.fetcher, delayMs: 0, config, pricecharting: api });
    return { token, updater, app: createApp({ store, assets, updater, config, pricecharting: { token, api } }) };
  };

  it("searches PriceCharting and links a chosen product", async () => {
    const { app, updater } = setup(fakeNet(), { token: 'a'.repeat(40) });
    store.set('cards', 'c1', { name: 'Lapras', set: '30th Celebration', number: '131/128', status: 'binder', prices: [] });
    const s = await request(app).get('/api/pricing/search?card=c1').expect(200);
    expect(s.body.candidates[0]).toMatchObject({ source: 'pricecharting', id: LAPRAS_30TH, title: 'Lapras', usd: 13.2 });
    expect(s.body.candidates.every((c: Candidate) => c.source === 'pricecharting')).toBe(true);
    const l = await request(app).post('/api/pricing/link/c1').send({ source: 'off' }).expect(200);
    expect(l.body).toMatchObject({ outcome: 'off', card: { pricing: { source: 'off' } } });
    await request(app).post('/api/pricing/link/c1').send({ source: 'ebay', id: 'x' }).expect(400);
    await request(app).post('/api/pricing/link/c1').send({ pair: 'off' }).expect(400); // not matched on either site
    store.set('cards', 'c2', { name: 'Lapras', number: '131/128', status: 'binder', prices: [], pricing: { source: 'pricecharting', id: LAPRAS_30TH } });
    const off = await request(app).post('/api/pricing/link/c2').send({ pair: 'off' }).expect(200);
    expect(off.body).toMatchObject({ outcome: 'updated', card: { pricing: { pair: { source: 'tcgplayer', off: true } } } });
    await request(app).post('/api/pricing/link/nope').send({ source: 'off' }).expect(404);
    // TCGplayer's price alone for the card, kept through turning pricing off and on, and choosing a product.
    const pref = await request(app).post('/api/pricing/link/c2').send({ prefer: 'tcgplayer' }).expect(200);
    expect(pref.body.card.pricing.prefer).toBe('tcgplayer');
    await request(app).post('/api/pricing/link/c2').send({ source: 'off' }).expect(200);
    expect(store.get('cards', 'c2')!.pricing).toMatchObject({ source: 'off', prefer: 'tcgplayer' });
    await request(app).post('/api/pricing/link/c2').send({ source: 'auto' }).expect(200);
    expect(store.get('cards', 'c2')!.pricing).toMatchObject({ prefer: 'tcgplayer' });
    await request(app).post('/api/pricing/link/c2').send({ source: 'pricecharting', id: LAPRAS_30TH, title: 'Lapras' }).expect(200);
    expect(store.get('cards', 'c2')!.pricing).toMatchObject({ source: 'pricecharting', id: LAPRAS_30TH, prefer: 'tcgplayer' });
    const back = await request(app).post('/api/pricing/link/c2').send({ prefer: 'method' }).expect(200);
    expect(back.body.card.pricing.prefer ?? null).toBeNull();
    await request(app).post('/api/pricing/link/c2').send({ prefer: 'ebay' }).expect(400);
    store.set('cards', 'seal', { name: 'Box', kind: 'sealed', sealedType: 'booster-box', language: 'English', status: 'binder', prices: [], pricing: { source: 'tcgplayer', id: '111', groupId: 1 } });
    await request(app).post('/api/pricing/link/seal').send({ prefer: 'tcgplayer' }).expect(400);
    await request(app).post('/api/pricing/run').expect(202);
    await updater.runAll('manual');
    expect((await request(app).post('/api/pricing/run').send({ scope: 'pictures', force: true }).expect(202)).body).toEqual({ started: true, scope: 'pictures' });
    await request(app).post('/api/pricing/run').send({ scope: 'photos' }).expect(400);
    await request(createApp({ store, assets })).post('/api/pricing/run').expect(503);
  });

  it("chooses a sealed item's PriceCharting product, and nothing else about it", async () => {
    const found = [
      { id: '10', 'product-name': 'Pikachu #5', 'console-name': 'Pokemon Surging Sparks', 'loose-price': 100 },
      { id: '11', 'product-name': 'Surging Sparks Booster Box', 'console-name': 'Pokemon Surging Sparks', 'loose-price': 14000 },
    ];
    const net = fakeNet({ 'api/products?q=': () => Response.json({ status: 'success', products: found }) });
    const { app } = setup(net, { token: 'a'.repeat(40) });
    const pricing = { source: 'tcgplayer', id: '111', groupId: 1, linkedBy: 'user' };
    const box = { name: 'Surging Sparks Booster Box', kind: 'sealed', sealedType: 'booster-box', language: 'English', status: 'binder', prices: [], pricing };
    store.set('cards', 'box', box);
    store.set('cards', 'box2', box);
    store.set('cards', 'loose', { ...box, pricing: undefined });
    const s = await request(app).get('/api/pricing/search?card=box&q=surging').expect(200);
    expect(s.body.candidates.map((c: Candidate) => c.id)).toEqual(['11']);
    const ok = await request(app).post('/api/pricing/link/box').send({ source: 'pricecharting', id: '11', title: 'Surging Sparks Booster Box', set: 'Pokemon Surging Sparks' }).expect(200);
    expect(ok.body).toMatchObject({ items: 2, card: { pricing: { source: 'tcgplayer', id: '111', groupId: 1, pair: { source: 'pricecharting', id: '11', linkedBy: 'user' } } } });
    expect(store.get('cards', 'box2')!.pricing).toMatchObject({ pair: { id: '11' } });
    await request(app).post('/api/pricing/link/box').send({ source: 'pricecharting', id: 'abc' }).expect(400);
    for (const bad of [{ source: 'tcgplayer', id: '5' }, { source: 'off' }, { source: 'auto' }, { pair: 'auto' }]) {
      await request(app).post('/api/pricing/link/box').send(bad).expect(400);
    }
    store.set('cards', 'gone', { ...box, status: 'sold' });
    await request(app).post('/api/pricing/link/gone').send({ source: 'pricecharting', id: '11' }).expect(400);
    expect(store.get('cards', 'gone')!.pricing).toEqual(pricing);
    await request(app).post('/api/pricing/link/loose').send({ source: 'pricecharting', id: '11' }).expect(400);
    expect(store.get('cards', 'box')!.pricing).toMatchObject({ source: 'tcgplayer', id: '111', groupId: 1 });
    const off = await request(app).post('/api/pricing/link/box').send({ pair: 'off' }).expect(200);
    expect(off.body.card.pricing.pair).toBeNull();
    expect(store.get('cards', 'box2')!.pricing).toMatchObject({ pair: null });
  });

  it("keeps PriceCharting's token in its own file, checked with PriceCharting first, and never shows it", async () => {
    const good = '0123456789abcdef0123456789abcdef01234567';
    const net = fakeNet({ 'products?q=charizard': () => (net.tokens.at(-1) === good ? Response.json({ status: 'success', products: [] }) : refusedToken()) });
    const { app, token, updater } = setup(net);
    expect((await request(app).get('/api/admin/pricing').expect(200)).body).toMatchObject({ schedule: { pricecharting: false }, pricecharting: { set: false, savedAt: null } });
    await request(app).put('/api/admin/pricing/pricecharting-token').send({ token: 'not a token!' }).expect(400);
    const bad = await request(app).put('/api/admin/pricing/pricecharting-token').send({ token: 'f'.repeat(40) }).expect(400);
    expect(bad.body.error).toMatch(/didn't accept that token/);
    expect(token.info().set).toBe(false);
    const saved = await request(app).put('/api/admin/pricing/pricecharting-token').send({ token: ` ${good} ` }).expect(200);
    expect(saved.body).toEqual({ pricecharting: { set: true, savedAt: expect.any(String) } });
    expect(token.read()).toBe(good);
    expect(fs.statSync(path.join(secrets, 'pricecharting-token')).mode & 0o777).toBe(0o600);
    const status = await request(app).get('/api/admin/pricing').expect(200);
    expect(status.body).toMatchObject({ schedule: { pricecharting: true }, pricecharting: { set: true } });
    expect(JSON.stringify(status.body)).not.toContain(good);
    // The page is told PriceCharting is set up; the token is nowhere in the ledger or its backup.
    expect(store.get('settings', 'pricing')).toMatchObject({ pricecharting: true });
    expect(JSON.stringify((await createBackups({ store, assets }).downloadFullBackup.execute({ actor: 'test' })).backup)).not.toContain(good);
    const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
    expect(files.some((f) => fs.readFileSync(path.join(f.parentPath, f.name), 'utf8').includes(good))).toBe(false);
    expect(updater.schedule().pricecharting).toBe(true);
    await request(app).delete('/api/admin/pricing/pricecharting-token').expect(200);
    expect(token.info().set).toBe(false);
    expect(store.get('settings', 'pricing')).toMatchObject({ pricecharting: false });
  });

  it('purges PriceCharting from the ledger and removes the token in one action', async () => {
    const { app, token } = setup(fakeNet(), { token: 'b'.repeat(40) });
    store.set('cards', 'c1', { name: 'Lapras', status: 'binder', pricing: { source: 'pricecharting', id: LAPRAS_30TH }, prices: [{ id: 'p', type: 'market', amount: 18.8, currency: 'CAD', date: '2026-10-01', auto: true, where: 'PriceCharting', usd: 13.2, quotes: { pricecharting: 13.2 } }] });
    const r = await request(app).post('/api/admin/pricing/purge-pricecharting').expect(200);
    expect(r.body).toEqual({ cards: 1, prices: 1, removed: 1, pictures: 0, pricecharting: { set: false, savedAt: null } });
    expect(token.read()).toBeNull();
    expect(store.get('cards', 'c1')).toMatchObject({ prices: [], pricing: { source: 'none', id: null } });
  });

  it('lets administrators change the schedule, with the old "Use PriceCharting" and Cardmarket choices gone', async () => {
    fs.writeFileSync(path.join(dir, 'admin.json'), JSON.stringify({ pricing: { enabled: true, hour: 5, pricecharting: false, cardmarket: true } }));
    const { app } = setup(fakeNet(), { token: 'c'.repeat(40) });
    const schedule = (await request(app).get('/api/admin/pricing').expect(200)).body.schedule;
    expect(schedule).toMatchObject({ pricecharting: true });
    expect(schedule).not.toHaveProperty('cardmarket');
    expect((await request(app).put('/api/admin/pricing').send({ enabled: true, hour: 7 }).expect(200)).body.schedule).toMatchObject({ hour: 7 });
    expect(new Config(dir).get().pricing).toEqual({ enabled: true, hour: 7 });
    await request(app).put('/api/admin/pricing').send({ enabled: true, hour: 7, cardmarket: false }).expect(400);
    await request(app).put('/api/admin/pricing').send({ enabled: true, hour: 7, pricecharting: false }).expect(400);
  });
});
