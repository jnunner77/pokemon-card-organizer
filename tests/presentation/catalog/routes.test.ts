import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Caller } from '#application/access.ts';
import { err, ok } from '#shared/result.ts';
import { type CatalogRouteDeps, type CatalogUseCases, catalogRoutes } from '#presentation/catalog/routes.ts';
import { json, serve } from '../fixtures.ts';

const DOWN = { code: 'CARD_DATABASE_UNAVAILABLE', message: "Couldn't reach api.tcgdex.net: getaddrinfo ENOTFOUND" } as const;

/** Routes with use cases that record what they were asked; the caller comes from the X-Role header. */
async function setUp(over: Partial<CatalogUseCases> = {}, off = false, photoReader: CatalogRouteDeps['photoReader'] = null) {
  const asked: unknown[] = [];
  const record = <T>(answer: T) => ({ execute: async (input?: unknown) => (asked.push(input), answer) });
  const catalog: CatalogUseCases = {
    lookUpCard: record(ok({ matches: [{ id: 'sv05-051' }] })),
    chooseMatch: record(ok({ result: 'filled', card: { name: 'Pikachu' } })),
    fillEveryCard: record({ started: true, cards: 3 }),
    searchAnyCard: record(ok({ hits: [], more: false })),
    searchCardsInSets: record(ok({ hits: [], more: true })),
    listCardSets: record(ok({ sets: [] })),
    showAnyCard: record(ok({ id: 'base1-4' })),
    showAnyCardDetails: record(ok({ id: 'base1-4' })),
    listMasterSetSets: record(ok({ sets: [] })),
    previewMasterSet: record(ok({ title: 'Celebrations' })),
    createMasterSet: record(ok({ binderId: 'b1', cards: 48, pages: 6 })),
    listSealedSets: record(ok({ sets: [{ id: 23821 }] })),
    searchSealedProducts: record(ok({ set: { id: 23821 }, products: [], more: false })),
    searchAllSealedProducts: record(ok({ products: [], more: false, indexed: { ready: true, done: 0, total: 0 } })),
    ...over,
  } as CatalogUseCases;
  const routes = catalogRoutes({
    identify: (req) => {
      const role = req.headers['x-role'];
      return role === 'viewer' || role === 'editor' || role === 'admin' ? ({ name: 'justin', role } satisfies Caller) : null;
    },
    catalog: off ? null : catalog,
    photoReader,
  });
  return { base: await serve(routes.handle), asked, routes };
}

const as = (role: string, init: RequestInit = {}): RequestInit => {
  const headers = new Headers(init.headers);
  headers.set('X-Role', role);
  return { ...init, headers };
};
const answer = async (r: Response) => [r.status, await r.json()];

describe('card lookup routes', () => {
  it('check who is calling before reading anything: editors look cards up, viewers may look at any card', async () => {
    const { base, asked } = await setUp();
    assert.deepEqual(await answer(await fetch(`${base}/cards/lookup?name=Pikachu&number=51`)), [401, { error: 'Please sign in', code: 'signin' }]);
    assert.deepEqual(await answer(await fetch(`${base}/cards/lookup?name=Pikachu&number=51`, as('viewer'))), [403, { error: 'You have view-only access.', code: 'forbidden' }]);
    assert.equal((await fetch(`${base}/master-sets`, as('viewer', json({ set: 'x' })))).status, 403);
    assert.equal((await fetch(`${base}/cards/fill-details`, as('viewer', { method: 'POST' }))).status, 403);
    assert.deepEqual(asked, []);
    assert.equal((await fetch(`${base}/lookup/search?q=pikachu`, as('viewer'))).status, 200);
  });

  it('look a card up for the Add card form', async () => {
    const { base, asked } = await setUp();
    assert.deepEqual(await answer(await fetch(`${base}/cards/lookup?name=%20Pikachu%20&number=51&set=&setCode=TEF`, as('editor'))), [200, { matches: [{ id: 'sv05-051' }] }]);
    assert.deepEqual(asked, [{ name: 'Pikachu', number: '51', set: '', setCode: 'TEF', language: 'en' }]);
    for (const q of ['name=Pikachu', 'number=51', 'name=%20&number=51', 'name=a&name=b&number=1', `name=Pikachu&number=51&setCode=${'x'.repeat(41)}`])
      assert.deepEqual(await answer(await fetch(`${base}/cards/lookup?${q}`, as('editor'))), [400, { error: 'Give the card name and number; lang is en or ja.', code: 'invalid_argument' }], q);
  });

  it("answer 502 in the card database's words when it doesn't answer", async () => {
    const { base } = await setUp({ lookUpCard: { execute: async () => err(DOWN) }, searchAnyCard: { execute: async () => err(DOWN) }, showAnyCard: { execute: async () => err(DOWN) }, showAnyCardDetails: { execute: async () => err(DOWN) } });
    const failed = [502, { error: DOWN.message, code: 'upstream_error' }];
    assert.deepEqual(await answer(await fetch(`${base}/cards/lookup?name=Pikachu&number=51`, as('editor'))), failed);
    assert.deepEqual(await answer(await fetch(`${base}/lookup/search?q=pikachu`, as('viewer'))), failed);
    assert.deepEqual(await answer(await fetch(`${base}/lookup/cards/base1-4`, as('viewer'))), failed);
    assert.deepEqual(await answer(await fetch(`${base}/lookup/cards/base1-4/details`, as('viewer'))), failed);
  });

  it('take the card a person chose, by its TCGdex id', async () => {
    const { base, asked } = await setUp();
    assert.deepEqual(await answer(await fetch(`${base}/cards/c1/details`, as('editor', json({ id: '30th-051' })))), [200, { result: 'filled', card: { name: 'Pikachu' } }]);
    assert.deepEqual(asked, [{ cardId: 'c1', matchId: '30th-051' }]);
    assert.deepEqual(await answer(await fetch(`${base}/cards/bad%20id/details`, as('editor', json({ id: '30th-051' })))), [404, { error: 'That card no longer exists.', code: 'not_found' }]);
    assert.deepEqual(await answer(await fetch(`${base}/cards/c1/details`, as('editor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{nope' }))), [400, { error: "The request body isn't valid JSON", code: 'invalid_argument' }]);
  });

  it("map choosing a card's errors to statuses and words", async () => {
    const cases = [
      [{ code: 'CARD_NOT_FOUND' }, 404, { error: 'That card no longer exists.', code: 'not_found' }],
      [{ code: 'INVALID_MATCH' }, 400, { error: 'Give the TCGdex card id.', code: 'invalid_argument' }],
      [{ code: 'LOOKUP_FAILED' }, 502, { error: "The card database didn't answer. Try again.", code: 'upstream_error' }],
    ] as const;
    for (const [error, status, body] of cases) {
      const { base } = await setUp({ chooseMatch: { execute: async () => err(error) } });
      assert.deepEqual(await answer(await fetch(`${base}/cards/c1/details`, as('editor', json({ id: 'x' })))), [status, body]);
    }
  });

  it('start Fill in missing details, asked again even about cards looked up this week with force=1', async () => {
    const { base, asked } = await setUp();
    assert.deepEqual(await answer(await fetch(`${base}/cards/fill-details`, as('editor', { method: 'POST' }))), [202, { started: true, cards: 3 }]);
    await fetch(`${base}/cards/fill-details?force=1`, as('editor', { method: 'POST' }));
    await fetch(`${base}/cards/fill-details?force=1&force=1`, as('editor', { method: 'POST' }));
    assert.deepEqual(asked, [
      { actor: 'justin', force: false },
      { actor: 'justin', force: true },
      { actor: 'justin', force: false },
    ]);
  });

  it('search and show any card, and say when the card database has no such card', async () => {
    const { base, asked } = await setUp({ showAnyCard: { execute: async () => err({ code: 'NO_SUCH_CARD' }) } });
    assert.deepEqual(await answer(await fetch(`${base}/lookup/search?q=%20charizard%204/102%20`, as('viewer'))), [200, { hits: [], more: false }]);
    assert.deepEqual(asked, [{ query: 'charizard 4/102', language: 'en' }]);
    assert.deepEqual(await answer(await fetch(`${base}/lookup/search?q=%20`, as('viewer'))), [400, { error: 'Type a card name, set or number; lang is en or ja; sets is up to 10 set ids.', code: 'invalid_argument' }]);
    const missing = [404, { error: 'No such card in the card database.', code: 'not_found' }];
    assert.deepEqual(await answer(await fetch(`${base}/lookup/cards/no-such-card`, as('viewer'))), missing);
    assert.deepEqual(await answer(await fetch(`${base}/lookup/cards/bad%20id`, as('viewer'))), missing);
  });
});

describe('searching chosen sets', () => {
  it('passes the set ids on to their own search', async () => {
    const { base, asked } = await setUp();
    assert.deepEqual(await answer(await fetch(`${base}/lookup/search?q=pikachu&sets=sv03.5,swsh11tg`, as('viewer'))), [200, { hits: [], more: true }]);
    await fetch(`${base}/lookup/search?q=pikachu&lang=ja&sets=ja-23599`, as('viewer'));
    assert.deepEqual(asked, [
      { query: 'pikachu', language: 'en', sets: ['sv03.5', 'swsh11tg'] },
      { query: 'pikachu', language: 'ja', sets: ['ja-23599'] },
    ]);
  });

  it('answers 400 for no sets, repeated ones, bad characters or more than ten', async () => {
    const { base, asked } = await setUp();
    const eleven = Array.from({ length: 11 }, (_, i) => `s${i}`).join(',');
    for (const sets of ['sets=', 'sets=a&sets=b', 'sets=a%20b', 'sets=a,,b', 'sets=a%2Fb', `sets=${'x'.repeat(41)}`, `sets=${eleven}`])
      assert.equal((await fetch(`${base}/lookup/search?q=pikachu&${sets}`, as('viewer'))).status, 400, sets);
    assert.deepEqual(asked, []);
  });

  it('lists the sets for anyone signed in', async () => {
    const { base, asked } = await setUp();
    assert.deepEqual(await answer(await fetch(`${base}/lookup/sets?lang=ja`, as('viewer'))), [200, { sets: [] }]);
    assert.deepEqual(asked, [{ language: 'ja' }]);
    assert.equal((await fetch(`${base}/lookup/sets`)).status, 401);
    assert.equal((await fetch(`${base}/lookup/sets?lang=xx`, as('viewer'))).status, 400);
    const off = await setUp({}, true);
    assert.equal((await fetch(`${off.base}/lookup/sets`, as('viewer'))).status, 503);
  });
});

describe('Japanese lookups', () => {
  it('pass lang=ja on, and answer 400 for any other language', async () => {
    const { base, asked } = await setUp();
    await fetch(`${base}/cards/lookup?name=Pikachu&number=25&lang=ja`, as('editor'));
    await fetch(`${base}/lookup/search?q=pikachu&lang=ja`, as('viewer'));
    assert.deepEqual(asked, [
      { name: 'Pikachu', number: '25', language: 'ja' },
      { query: 'pikachu', language: 'ja' },
    ]);
    for (const url of ['/cards/lookup?name=Pikachu&number=25&lang=xx', '/cards/lookup?name=Pikachu&number=25&lang=ja&lang=en', '/lookup/search?q=pikachu&lang=xx'])
      assert.equal((await fetch(`${base}${url}`, as('editor'))).status, 400, url);
  });

  it("say what is wrong when Japanese cards can't be found yet", async () => {
    const off = { code: 'JAPANESE_LOOKUPS_OFF' } as const;
    const wait = { code: 'JAPANESE_CATALOG_NOT_READY', done: 120, total: 462 } as const;
    const { base } = await setUp({ lookUpCard: { execute: async () => err(wait) }, searchAnyCard: { execute: async () => err(off) }, showAnyCard: { execute: async () => err(wait) } });
    assert.deepEqual(await answer(await fetch(`${base}/cards/lookup?name=Pikachu&number=25&lang=ja`, as('editor'))), [503, { error: "TCGplayer's Japanese catalog is still being downloaded (120 of 462 sets). Try again in a few minutes.", code: 'unavailable' }]);
    assert.deepEqual(await answer(await fetch(`${base}/lookup/search?q=pikachu&lang=ja`, as('viewer'))), [503, { error: 'Japanese card lookups are turned off on this server.', code: 'unavailable' }]);
    assert.equal((await fetch(`${base}/lookup/cards/ja-2-222`, as('viewer'))).status, 503);
    const soon = await setUp({ lookUpCard: { execute: async () => err({ code: 'JAPANESE_CATALOG_NOT_READY', done: 0, total: 0 }) } });
    assert.deepEqual(await answer(await fetch(`${soon.base}/cards/lookup?name=Pikachu&number=25&lang=ja`, as('editor'))), [503, { error: "TCGplayer's Japanese catalog is about to be downloaded. Try again in a few minutes.", code: 'unavailable' }]);
  });

  it('answer 400 for a match from the other language, and take the language from a card id', async () => {
    const { base } = await setUp({ chooseMatch: { execute: async () => err({ code: 'WRONG_LANGUAGE' }) } });
    assert.deepEqual(await answer(await fetch(`${base}/cards/c1/details`, as('editor', json({ id: 'ja-2-222' })))), [400, { error: "That card is from another language's catalog than this card.", code: 'invalid_argument' }]);
    const t = await setUp();
    await fetch(`${t.base}/lookup/cards/ja-2-222`, as('viewer'));
    await fetch(`${t.base}/lookup/cards/ja-2-222/details`, as('viewer'));
    assert.deepEqual(t.asked, [
      { id: 'ja-2-222', language: 'ja' },
      { id: 'ja-2-222', language: 'ja' },
    ]);
  });
});

describe("a card's details before its prices", () => {
  it('are for viewers, and ask only for the card', async () => {
    const { base, asked } = await setUp();
    assert.deepEqual(await answer(await fetch(`${base}/lookup/cards/base1-4/details`)), [401, { error: 'Please sign in', code: 'signin' }]);
    assert.deepEqual(asked, []);
    assert.deepEqual(await answer(await fetch(`${base}/lookup/cards/base1-4/details`, as('viewer'))), [200, { id: 'base1-4' }]);
    assert.deepEqual(asked, [{ id: 'base1-4', language: 'en' }]);
  });

  it('say when there is no such card, or the id cannot be one', async () => {
    const { base } = await setUp({ showAnyCardDetails: { execute: async () => err({ code: 'NO_SUCH_CARD' }) } });
    const missing = [404, { error: 'No such card in the card database.', code: 'not_found' }];
    assert.deepEqual(await answer(await fetch(`${base}/lookup/cards/no-such-card/details`, as('viewer'))), missing);
    const bad = await setUp();
    assert.deepEqual(await answer(await fetch(`${bad.base}/lookup/cards/bad%20id/details`, as('viewer'))), missing);
    assert.deepEqual(bad.asked, []);
  });
});

describe('master set routes', () => {
  it('list the sets, and preview one', async () => {
    const { base, asked } = await setUp();
    assert.deepEqual(await answer(await fetch(`${base}/master-sets/sets`, as('editor'))), [200, { sets: [] }]);
    assert.deepEqual(await answer(await fetch(`${base}/master-sets/preview?set=%20Celebrations%20`, as('editor'))), [200, { title: 'Celebrations' }]);
    assert.deepEqual(asked, [undefined, { set: 'Celebrations' }]);
    assert.deepEqual(await answer(await fetch(`${base}/master-sets/preview?pokemon=Pikachu`, as('editor'))), [400, { error: 'Type the set.', code: 'invalid_argument' }]);
  });

  it('make a master set, with what the page sent tidied', async () => {
    const { base, asked } = await setUp();
    const r = await fetch(`${base}/master-sets`, as('editor', json({ set: ' Celebrations ', owner: 'Maiya', name: ' My set ', pockets: 9, extra: 'ignored' })));
    assert.deepEqual(await answer(r), [201, { binderId: 'b1', cards: 48, pages: 6 }]);
    assert.deepEqual(asked, [{ actor: 'justin', set: 'Celebrations', owner: 'Maiya', name: 'My set', color: null, pockets: 9, extras: false }]);
    const refused = [400, { error: 'Give the set, its owner, a binder name and the pockets per page.', code: 'invalid_argument' }];
    const good = { set: 'Celebrations', owner: 'Megan', name: 'Set', pockets: 9 };
    for (const body of [{ ...good, pockets: 10 }, { ...good, set: ' ' }, { ...good, name: 'x'.repeat(41) }, { ...good, owner: 'x'.repeat(21) }, { ...good, color: null }, { ...good, extras: 'yes' }, { pokemon: "Farfetch'd", owner: 'Megan', name: 'Set', pockets: 9 }, [good]])
      assert.deepEqual(await answer(await fetch(`${base}/master-sets`, as('editor', json(body)))), refused, JSON.stringify(body));
    assert.equal(asked.length, 1);
  });

  it("map a master set's errors to statuses and words", async () => {
    const cases = [
      [{ code: 'SET_NOT_FOUND', query: 'Not a set' }, 404, { error: 'No set called “Not a set” was found. Pick one from the list.', code: 'not_found' }],
      [{ code: 'SET_HAS_NO_CARDS', title: 'Mega Evolution' }, 404, { error: 'The card database has no cards for Mega Evolution yet.', code: 'not_found' }],
      [DOWN, 502, { error: "The card database (TCGdex) didn't answer. Try again in a minute.", code: 'upstream_error' }],
    ] as const;
    const body = json({ set: 'x', owner: '', name: 'x', pockets: 4 });
    for (const [error, status, failure] of cases) {
      const { base } = await setUp({ previewMasterSet: { execute: async () => err(error) }, createMasterSet: { execute: async () => err(error) } });
      assert.deepEqual(await answer(await fetch(`${base}/master-sets/preview?set=x`, as('editor'))), [status, failure]);
      assert.deepEqual(await answer(await fetch(`${base}/master-sets`, as('editor', body))), [status, failure]);
    }
    // A card the ledger refuses (an owner it doesn't know): nothing was made.
    const { base } = await setUp({ createMasterSet: { execute: async () => err({ code: 'INVALID_DOCUMENT', message: 'owner: Expected one of ""' } as const) } });
    assert.deepEqual(await answer(await fetch(`${base}/master-sets`, as('editor', body))), [400, { error: 'owner: Expected one of ""', code: 'invalid_argument' }]);
  });

  it('are heavy for editors: the stricter rate limit applies to those they serve', async () => {
    const { routes } = await setUp();
    assert.deepEqual(routes.heavyLimit('POST', '/master-sets'), { role: 'editor' });
    assert.deepEqual(routes.heavyLimit('GET', '/master-sets/preview'), { role: 'editor' });
    assert.deepEqual(routes.heavyLimit('POST', '/cards/fill-details'), { role: 'editor' });
    assert.equal(routes.heavyLimit('GET', '/master-sets/sets'), null);
    assert.equal(routes.heavyLimit('GET', '/cards/lookup'), null);
  });
});

describe('with card lookups turned off', () => {
  it('every route answers 503, after checking the request it needs to', async () => {
    const { base } = await setUp({}, true);
    const off = [503, { error: 'Card lookups are turned off on this server.', code: 'invalid_argument' }];
    const anyOff = [503, { error: 'Card lookups are turned off on this server.', code: 'unavailable' }];
    assert.deepEqual(await answer(await fetch(`${base}/cards/lookup`, as('editor'))), off);
    assert.deepEqual(await answer(await fetch(`${base}/cards/c1/details`, as('editor', json({})))), off);
    assert.deepEqual(await answer(await fetch(`${base}/cards/fill-details`, as('editor', { method: 'POST' }))), off);
    assert.deepEqual(await answer(await fetch(`${base}/master-sets/sets`, as('editor'))), off);
    assert.deepEqual(await answer(await fetch(`${base}/master-sets/preview?set=151`, as('editor'))), off);
    assert.deepEqual(await answer(await fetch(`${base}/master-sets`, as('editor', json({ set: '151', owner: '', name: 'x', pockets: 9 })))), off);
    assert.deepEqual(await answer(await fetch(`${base}/lookup/search?q=pikachu`, as('viewer'))), anyOff);
    assert.deepEqual(await answer(await fetch(`${base}/lookup/cards/base1-4`, as('viewer'))), anyOff);
    assert.deepEqual(await answer(await fetch(`${base}/lookup/cards/base1-4/details`, as('viewer'))), anyOff);
    // What's wrong with the request first.
    assert.equal((await fetch(`${base}/lookup/search?q=`, as('viewer'))).status, 400);
    assert.equal((await fetch(`${base}/lookup/cards/bad%20id`, as('viewer'))).status, 404);
    assert.equal((await fetch(`${base}/master-sets/preview`, as('editor'))).status, 400);
    assert.equal((await fetch(`${base}/master-sets`, as('editor', json({})))).status, 400);
  });
});

describe('sealed product routes', () => {
  it('check who is calling: only editors search', async () => {
    const { base, asked } = await setUp();
    for (const path of ['/sealed/sets', '/sealed/products?set=1', '/sealed/search?q=box']) {
      assert.deepEqual(await answer(await fetch(`${base}${path}`)), [401, { error: 'Please sign in', code: 'signin' }]);
      assert.equal((await fetch(`${base}${path}`, as('viewer'))).status, 403);
    }
    assert.deepEqual(asked, []);
  });

  it("list TCGplayer's sets, English unless Japanese is asked for", async () => {
    const { base, asked } = await setUp();
    assert.deepEqual(await answer(await fetch(`${base}/sealed/sets`, as('editor'))), [200, { sets: [{ id: 23821 }] }]);
    assert.equal((await fetch(`${base}/sealed/sets?lang=ja`, as('editor'))).status, 200);
    assert.deepEqual(asked, [{ language: 'en' }, { language: 'ja' }]);
    assert.deepEqual(await answer(await fetch(`${base}/sealed/sets?lang=fr`, as('editor'))), [400, { error: 'lang is en or ja.', code: 'invalid_argument' }]);
  });

  it("search a set's products by name", async () => {
    const { base, asked } = await setUp();
    assert.equal((await fetch(`${base}/sealed/products?set=23821&q=etb&lang=ja`, as('editor'))).status, 200);
    assert.equal((await fetch(`${base}/sealed/products?set=23821`, as('editor'))).status, 200);
    assert.deepEqual(asked, [
      { language: 'ja', setId: 23821, query: 'etb' },
      { language: 'en', setId: 23821, query: '' },
    ]);
    const bad = 'Give the set (its TCGplayer id) and up to 80 characters of its name; lang is en or ja.';
    for (const q of ['set=abc', 'q=etb', 'set=0', 'set=1&lang=fr', `set=1&q=${'x'.repeat(81)}`, 'set=1&set=2'])
      assert.deepEqual(await answer(await fetch(`${base}/sealed/products?${q}`, as('editor'))), [400, { error: bad, code: 'invalid_argument' }], q);
  });

  it('search every set by the name', async () => {
    const { base, asked } = await setUp();
    assert.deepEqual(await answer(await fetch(`${base}/sealed/search?q=%20greninja%20box`, as('editor'))), [200, { products: [], more: false, indexed: { ready: true, done: 0, total: 0 } }]);
    assert.equal((await fetch(`${base}/sealed/search?q=box&lang=ja`, as('editor'))).status, 200);
    assert.deepEqual(asked, [{ language: 'en', query: 'greninja box' }, { language: 'ja', query: 'box' }]);
    const bad = "Give 2 to 80 characters of the product's name; lang is en or ja.";
    for (const q of ['', 'q=a', 'q=%20a%20', `q=${'x'.repeat(81)}`, 'q=box&lang=fr', 'q=box&q=etb'])
      assert.deepEqual(await answer(await fetch(`${base}/sealed/search?${q}`, as('editor'))), [400, { error: bad, code: 'invalid_argument' }], q);
  });

  it('answer 503, 502 and 404 in words, and 503 when lookups are off', async () => {
    const fail = <E>(error: E) => ({ execute: async () => err(error) });
    const { base } = await setUp({
      listSealedSets: fail({ code: 'SEALED_SEARCH_OFF' } as const),
      searchSealedProducts: fail({ code: 'NO_SUCH_SET' } as const),
      searchAllSealedProducts: fail({ code: 'SEALED_SEARCH_OFF' } as const),
    });
    assert.deepEqual(await answer(await fetch(`${base}/sealed/sets`, as('editor'))), [503, { error: "TCGplayer's catalog isn't used on this server.", code: 'unavailable' }]);
    assert.deepEqual(await answer(await fetch(`${base}/sealed/products?set=1`, as('editor'))), [404, { error: "That set isn't in TCGplayer's catalog. Pick one from the list.", code: 'not_found' }]);
    assert.equal((await fetch(`${base}/sealed/search?q=box`, as('editor'))).status, 503);
    const down = await setUp({ listSealedSets: fail({ code: 'TCGPLAYER_UNAVAILABLE', message: 'tcgcsv.com answered 503' } as const) });
    assert.deepEqual(await answer(await fetch(`${down.base}/sealed/sets`, as('editor'))), [502, { error: 'tcgcsv.com answered 503', code: 'upstream_error' }]);
    const off = await setUp({}, true);
    assert.equal((await fetch(`${off.base}/sealed/sets`, as('editor'))).status, 503);
    assert.equal((await fetch(`${off.base}/sealed/products?set=1`, as('editor'))).status, 503);
    assert.equal((await fetch(`${off.base}/sealed/search?q=box`, as('editor'))).status, 503);
  });
});

describe('reading a scanned card with Claude', () => {
  const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const post = (role: string, bytes: Uint8Array = JPEG): RequestInit => as(role, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: bytes });
  const reader = (answer: unknown = ok({ reading: { name: 'Pikachu', setCode: 'SVI', number: '063/198', language: 'en' }, readsLeft: 99 })) => {
    const asked: unknown[] = [];
    return {
      asked,
      photoReader: {
        read: { execute: async (input: { readonly actor: string; readonly bytes: Uint8Array }) => (asked.push({ actor: input.actor, bytes: [...input.bytes] }), answer) },
        show: { execute: () => ({ available: true, readsLeft: 42 }) },
      } as unknown as NonNullable<CatalogRouteDeps['photoReader']>,
    };
  };

  it('checks who is calling before reading the photo: editors may, viewers and guests may not', async () => {
    const r = reader();
    const { base } = await setUp({}, false, r.photoReader);
    assert.deepEqual(await answer(await fetch(`${base}/lookup/photo-reader`, { method: 'POST', body: JPEG })), [401, { error: 'Please sign in', code: 'signin' }]);
    assert.deepEqual(await answer(await fetch(`${base}/lookup/photo-reader`, post('viewer'))), [403, { error: 'You have view-only access.', code: 'forbidden' }]);
    assert.equal((await fetch(`${base}/lookup/photo-reader`)).status, 401);
    assert.equal((await fetch(`${base}/lookup/photo-reader`, as('viewer'))).status, 403);
    assert.deepEqual(r.asked, []);
  });

  it('say whether it is on and what is left, and read a photo', async () => {
    const r = reader();
    const { base, routes } = await setUp({}, false, r.photoReader);
    assert.deepEqual(await answer(await fetch(`${base}/lookup/photo-reader`, as('editor'))), [200, { available: true, readsLeft: 42 }]);
    assert.deepEqual(await answer(await fetch(`${base}/lookup/photo-reader`, post('editor'))), [200, { reading: { name: 'Pikachu', setCode: 'SVI', number: '063/198', language: 'en' }, readsLeft: 99 }]);
    assert.deepEqual(r.asked, [{ actor: 'justin', bytes: [...JPEG] }]);
    assert.deepEqual(routes.heavyLimit('POST', '/lookup/photo-reader'), { role: 'editor' });
  });

  it('are off without a reader or with card lookups off', async () => {
    const none = await setUp();
    assert.deepEqual(await answer(await fetch(`${none.base}/lookup/photo-reader`, as('editor'))), [200, { available: false, readsLeft: 0 }]);
    assert.deepEqual(await answer(await fetch(`${none.base}/lookup/photo-reader`, post('editor'))), [503, { error: "Reading with Claude isn't set up.", code: 'unavailable' }]);
    const r = reader();
    const off = await setUp({}, true, r.photoReader);
    assert.deepEqual(await answer(await fetch(`${off.base}/lookup/photo-reader`, as('editor'))), [200, { available: false, readsLeft: 0 }]);
    assert.equal((await fetch(`${off.base}/lookup/photo-reader`, post('editor'))).status, 503);
    assert.deepEqual(r.asked, []);
  });

  it('are off when the reader says so, as with a daily limit of 0', async () => {
    const r = reader();
    const { base } = await setUp({}, false, { ...r.photoReader, show: { execute: () => ({ available: false, readsLeft: 0 }) } } as NonNullable<CatalogRouteDeps['photoReader']>);
    assert.deepEqual(await answer(await fetch(`${base}/lookup/photo-reader`, as('editor'))), [200, { available: false, readsLeft: 0 }]);
  });

  it('refuse a photo over 2 MB', async () => {
    const r = reader();
    const { base } = await setUp({}, false, r.photoReader);
    const big = new Uint8Array(2 * 1024 * 1024 + 1);
    big.set(JPEG);
    assert.deepEqual(await answer(await fetch(`${base}/lookup/photo-reader`, post('editor', big))), [413, { error: 'That upload is too large', code: 'too_large' }]);
    assert.deepEqual(r.asked, []);
  });

  it('answer each failure with its status and words', async () => {
    const cases = [
      [{ code: 'READER_OFF' }, 503, "Reading with Claude isn't set up.", 'unavailable'],
      [{ code: 'NOT_A_JPEG' }, 400, 'Send the card photo as a JPEG.', 'invalid_argument'],
      [{ code: 'DAILY_LIMIT_REACHED', limit: 100 }, 429, "Today's 100 readings with Claude are used up.", 'rate_limited'],
      [{ code: 'NOT_READ' }, 422, "Claude couldn't read it.", 'unreadable'],
      [{ code: 'READER_KEY_REFUSED' }, 502, "Anthropic refused the binder's API key; an administrator can replace it under Administration → Scan.", 'upstream_error'],
      [{ code: 'READER_UNAVAILABLE', message: "Couldn't reach Claude: timed out" }, 502, "Couldn't reach Claude: timed out", 'upstream_error'],
    ] as const;
    for (const [error, status, message, code] of cases) {
      const { base } = await setUp({}, false, reader(err(error)).photoReader);
      assert.deepEqual(await answer(await fetch(`${base}/lookup/photo-reader`, post('editor'))), [status, { error: message, code }], error.code);
    }
  });
});
