import type { IncomingMessage, ServerResponse } from 'node:http';
import { type Caller, requireRole, type Role } from '#application/access.ts';
import type { ChooseMatch } from '#application/catalog/choose-match.ts';
import type { CreateMasterSet } from '#application/catalog/create-master-set.ts';
import type { FillEveryCard } from '#application/catalog/fill-every-card.ts';
import type { ListCardSets } from '#application/catalog/list-card-sets.ts';
import type { ListMasterSetSets } from '#application/catalog/list-master-set-sets.ts';
import type { ListSealedSets } from '#application/catalog/list-sealed-sets.ts';
import type { LookUpCard } from '#application/catalog/look-up-card.ts';
import type { ReadCardPhoto } from '#application/catalog/read-card-photo.ts';
import type { ShowPhotoReader } from '#application/catalog/show-photo-reader.ts';
import type { PreviewMasterSet } from '#application/catalog/preview-master-set.ts';
import type { SearchAnyCard } from '#application/catalog/search-any-card.ts';
import type { SearchCardsInSets } from '#application/catalog/search-cards-in-sets.ts';
import type { SearchAllSealedProducts } from '#application/catalog/search-all-sealed-products.ts';
import type { SearchSealedProducts } from '#application/catalog/search-sealed-products.ts';
import type { ShowAnyCard } from '#application/catalog/show-any-card.ts';
import type { ShowAnyCardDetails } from '#application/catalog/show-any-card-details.ts';
import { MAX_CARD_PHOTO_BYTES } from '#domain/catalog/card-reading.ts';
import { matchLanguage } from '#domain/catalog/japanese.ts';
import { isCardDatabaseId } from '#domain/catalog/tcgdex.ts';
import { isDocumentId } from '#domain/ledger/ids.ts';
import { readBody, readJsonBody } from '../http/body.ts';
import type { CallerResolver } from '../http/caller.ts';
import { accessFailure, badRequest, bodyFailure } from '../http/errors.ts';
import { isRecord } from '../http/parse.ts';
import { sendFailure, sendJson } from '../http/respond.ts';
import { Router } from '../http/router.ts';
import { ANY_CARD_OFF, anyCardFailure, chooseFailure, LOOKUPS_OFF, lookupFailure, masterSetFailure, NO_SUCH_CARD, NOT_IN_DATABASE, photoReadFailure, READER_OFF, sealedFailure } from './errors.ts';
import { cardSetsQuery, lookupQuery, masterSetBody, sealedProductsQuery, sealedSearchQuery, sealedSetsQuery, searchQuery, setQuery } from './parse.ts';

/** Asking the card databases about cards; absent when card lookups are turned off (CARD_LOOKUPS=off). */
export interface CatalogUseCases {
  readonly lookUpCard: Pick<LookUpCard, 'execute'>;
  readonly chooseMatch: Pick<ChooseMatch, 'execute'>;
  readonly fillEveryCard: Pick<FillEveryCard, 'execute'>;
  readonly searchAnyCard: Pick<SearchAnyCard, 'execute'>;
  readonly searchCardsInSets: Pick<SearchCardsInSets, 'execute'>;
  readonly listCardSets: Pick<ListCardSets, 'execute'>;
  readonly showAnyCard: Pick<ShowAnyCard, 'execute'>;
  readonly showAnyCardDetails: Pick<ShowAnyCardDetails, 'execute'>;
  readonly listMasterSetSets: Pick<ListMasterSetSets, 'execute'>;
  readonly previewMasterSet: Pick<PreviewMasterSet, 'execute'>;
  readonly createMasterSet: Pick<CreateMasterSet, 'execute'>;
  readonly listSealedSets: Pick<ListSealedSets, 'execute'>;
  readonly searchSealedProducts: Pick<SearchSealedProducts, 'execute'>;
  readonly searchAllSealedProducts: Pick<SearchAllSealedProducts, 'execute'>;
}

export interface CatalogRouteDeps {
  readonly identify: CallerResolver;
  /** Null when card lookups are turned off: the routes answer 503. */
  readonly catalog: CatalogUseCases | null;
  /** Reading a card's photo with Claude; null (or absent) on a server without it, or with card lookups off. */
  readonly photoReader?: { readonly read: Pick<ReadCardPhoto, 'execute'>; readonly show: Pick<ShowPhotoReader, 'execute'> } | null | undefined;
}

/** The query string: everything after the first "?". */
const queryOf = (req: IncomingMessage): URLSearchParams => {
  const url = req.url ?? '';
  const at = url.indexOf('?');
  return new URLSearchParams(at < 0 ? '' : url.slice(at + 1));
};

/**
 * Card details from the card database (the Add card form's lookup, "this is my card", Fill in
 * missing details), Find a card → Any card, and master sets, as routes relative to /api. Each
 * checks who is calling before reading the request.
 */
export function catalogRoutes(deps: CatalogRouteDeps): Router {
  const { catalog } = deps;
  /** The caller if they may do this, or the refusal sent. */
  const allowed = (req: IncomingMessage, res: ServerResponse, needs: Role): Caller | null => {
    const r = requireRole(deps.identify(req), needs);
    if (r.ok) return r.value;
    req.resume();
    sendFailure(res, accessFailure(r.error));
    return null;
  };
  /** The JSON body, or the refusal sent. */
  const body = async (req: IncomingMessage, res: ServerResponse): Promise<{ value: unknown } | null> => {
    const r = await readJsonBody(req);
    if (r.ok) return { value: r.value };
    sendFailure(res, bodyFailure(r.error));
    return null;
  };
  const editor = { heavy: { role: 'editor' } } as const;

  return (
    new Router()
      // ---- card details (TCGdex) ----
      // The Add card form: the cards with this name and number.
      .add('GET', '/cards/lookup', async (req, res) => {
        if (!allowed(req, res, 'editor')) return;
        if (!catalog) return sendFailure(res, LOOKUPS_OFF);
        const q = lookupQuery(queryOf(req));
        if (!q) return sendFailure(res, badRequest('Give the card name and number; lang is en or ja.'));
        const r = await catalog.lookUpCard.execute(q);
        if (r.ok) sendJson(res, 200, r.value);
        else sendFailure(res, lookupFailure(r.error));
      })
      // "This is my card": one of several matches, or a name suggested for a card not found.
      .add('POST', '/cards/:id/details', async (req, res, p) => {
        if (!allowed(req, res, 'editor')) return;
        const sent = await body(req, res);
        if (!sent) return;
        if (!catalog) return sendFailure(res, LOOKUPS_OFF);
        const cardId = p['id'] ?? '';
        if (!isDocumentId(cardId)) return sendFailure(res, NO_SUCH_CARD);
        const r = await catalog.chooseMatch.execute({ cardId, matchId: isRecord(sent.value) ? sent.value['id'] : undefined });
        if (r.ok) sendJson(res, 200, r.value);
        else sendFailure(res, chooseFailure(r.error));
      })
      // Fill in missing details: every card with blanks, one at a time (force: those looked up this week too).
      .add(
        'POST',
        '/cards/fill-details',
        async (req, res) => {
          const caller = allowed(req, res, 'editor');
          if (!caller) return;
          req.resume();
          if (!catalog) return sendFailure(res, LOOKUPS_OFF);
          const force = queryOf(req).getAll('force');
          sendJson(res, 202, await catalog.fillEveryCard.execute({ actor: caller.name, force: force.length === 1 && force[0] === '1' }));
        },
        editor,
      )

      // ---- reading a scanned card's photo with Claude (the page asks first; the phone is its backup): nothing is kept ----
      // Whether it's on for this person (a key is saved) and how many readings are left today.
      .add('GET', '/lookup/photo-reader', async (req, res) => {
        if (!allowed(req, res, 'editor')) return;
        const reader = catalog ? deps.photoReader : null;
        sendJson(res, 200, reader ? reader.show.execute() : { available: false, readsLeft: 0 });
      })
      // The photo is one JPEG; Anthropic is asked once, after the day's budget is spent.
      .add(
        'POST',
        '/lookup/photo-reader',
        async (req, res) => {
          const caller = allowed(req, res, 'editor');
          if (!caller) return;
          const reader = catalog ? deps.photoReader : null;
          if (!reader) {
            req.resume();
            return sendFailure(res, READER_OFF);
          }
          const photo = await readBody(req, MAX_CARD_PHOTO_BYTES);
          if (!photo.ok) return sendFailure(res, bodyFailure(photo.error));
          const r = await reader.read.execute({ actor: caller.name, bytes: photo.value ?? new Uint8Array() });
          if (r.ok) sendJson(res, 200, r.value);
          else sendFailure(res, photoReadFailure(r.error));
        },
        editor,
      )

      // ---- any card, in the ledger or not: nothing is saved ----
      .add('GET', '/lookup/search', async (req, res) => {
        if (!allowed(req, res, 'viewer')) return;
        const q = searchQuery(queryOf(req));
        if (q === null) return sendFailure(res, badRequest('Type a card name, set or number; lang is en or ja; sets is up to 10 set ids.'));
        if (!catalog) return sendFailure(res, ANY_CARD_OFF);
        const r = await (q.sets ? catalog.searchCardsInSets.execute({ ...q, sets: q.sets }) : catalog.searchAnyCard.execute(q));
        if (r.ok) sendJson(res, 200, r.value);
        else sendFailure(res, lookupFailure(r.error));
      })
      .add('GET', '/lookup/sets', async (req, res) => {
        if (!allowed(req, res, 'viewer')) return;
        const q = cardSetsQuery(queryOf(req));
        if (!q) return sendFailure(res, badRequest('lang is en or ja.'));
        if (!catalog) return sendFailure(res, ANY_CARD_OFF);
        const r = await catalog.listCardSets.execute(q);
        if (r.ok) sendJson(res, 200, r.value);
        else sendFailure(res, lookupFailure(r.error));
      })
      .add('GET', '/lookup/cards/:id', async (req, res, p) => {
        if (!allowed(req, res, 'viewer')) return;
        const id = p['id'] ?? '';
        if (!isCardDatabaseId(id)) return sendFailure(res, NOT_IN_DATABASE);
        if (!catalog) return sendFailure(res, ANY_CARD_OFF);
        const r = await catalog.showAnyCard.execute({ id, language: matchLanguage(id) });
        if (r.ok) sendJson(res, 200, r.value);
        else sendFailure(res, anyCardFailure(r.error));
      })
      .add('GET', '/lookup/cards/:id/details', async (req, res, p) => {
        if (!allowed(req, res, 'viewer')) return;
        const id = p['id'] ?? '';
        if (!isCardDatabaseId(id)) return sendFailure(res, NOT_IN_DATABASE);
        if (!catalog) return sendFailure(res, ANY_CARD_OFF);
        const r = await catalog.showAnyCardDetails.execute({ id, language: matchLanguage(id) });
        if (r.ok) sendJson(res, 200, r.value);
        else sendFailure(res, anyCardFailure(r.error));
      })

      // ---- master sets: previewed first, then made as a new binder of placeholders ----
      .add('GET', '/master-sets/sets', async (req, res) => {
        if (!allowed(req, res, 'editor')) return;
        if (!catalog) return sendFailure(res, LOOKUPS_OFF);
        const r = await catalog.listMasterSetSets.execute();
        if (r.ok) sendJson(res, 200, r.value);
        else sendFailure(res, masterSetFailure(r.error));
      })
      .add(
        'GET',
        '/master-sets/preview',
        async (req, res) => {
          if (!allowed(req, res, 'editor')) return;
          const set = setQuery(queryOf(req));
          if (set === null) return sendFailure(res, badRequest('Type the set.'));
          if (!catalog) return sendFailure(res, LOOKUPS_OFF);
          const r = await catalog.previewMasterSet.execute({ set });
          if (r.ok) sendJson(res, 200, r.value);
          else sendFailure(res, masterSetFailure(r.error));
        },
        editor,
      )
      .add(
        'POST',
        '/master-sets',
        async (req, res) => {
          const caller = allowed(req, res, 'editor');
          if (!caller) return;
          const sent = await body(req, res);
          if (!sent) return;
          const input = masterSetBody(sent.value);
          if (!input) return sendFailure(res, badRequest('Give the set, its owner, a binder name and the pockets per page.'));
          if (!catalog) return sendFailure(res, LOOKUPS_OFF);
          const r = await catalog.createMasterSet.execute({ actor: caller.name, ...input });
          if (r.ok) sendJson(res, 201, r.value);
          else sendFailure(res, masterSetFailure(r.error));
        },
        editor,
      )

      // ---- sealed products (TCGplayer's catalog): the sets, a set's products, or every set's ----
      .add(
        'GET',
        '/sealed/sets',
        async (req, res) => {
          if (!allowed(req, res, 'editor')) return;
          const input = sealedSetsQuery(queryOf(req));
          if (!input) return sendFailure(res, badRequest('lang is en or ja.'));
          if (!catalog) return sendFailure(res, LOOKUPS_OFF);
          const r = await catalog.listSealedSets.execute(input);
          if (r.ok) sendJson(res, 200, r.value);
          else sendFailure(res, sealedFailure(r.error));
        },
        editor,
      )
      .add(
        'GET',
        '/sealed/products',
        async (req, res) => {
          if (!allowed(req, res, 'editor')) return;
          const input = sealedProductsQuery(queryOf(req));
          if (!input) return sendFailure(res, badRequest('Give the set (its TCGplayer id) and up to 80 characters of its name; lang is en or ja.'));
          if (!catalog) return sendFailure(res, LOOKUPS_OFF);
          const r = await catalog.searchSealedProducts.execute(input);
          if (r.ok) sendJson(res, 200, r.value);
          else sendFailure(res, sealedFailure(r.error));
        },
        editor,
      )
      .add(
        'GET',
        '/sealed/search',
        async (req, res) => {
          if (!allowed(req, res, 'editor')) return;
          const input = sealedSearchQuery(queryOf(req));
          if (!input) return sendFailure(res, badRequest("Give 2 to 80 characters of the product's name; lang is en or ja."));
          if (!catalog) return sendFailure(res, LOOKUPS_OFF);
          const r = await catalog.searchAllSealedProducts.execute(input);
          if (r.ok) sendJson(res, 200, r.value);
          else sendFailure(res, sealedFailure(r.error));
        },
        editor,
      )
  );
}
