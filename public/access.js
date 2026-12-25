/* Who may change the ledger. A view-only person ("viewer") may only look; with sign-in off the server
   answers with no user and everyone may. Nobody is offered changes before the server has said who
   is asking. A plain script: the page uses window.BinderAccess, and the tests load it the same way. */
(function (root) {
  "use strict";

  const canEdit = me => !!me && me.user?.role !== "viewer";

  /* The last page that can be turned to: an editor's is the empty one after the last, to add cards to. */
  const lastPage = (me, pages) => canEdit(me) ? pages + 1 : pages;
  /* A view-only person is brought back from that empty page; kept as it is until who is asking is known. */
  const pageFor = (me, page, pages) => me && !canEdit(me) ? Math.min(page, pages) : page;
  /* How long to wait before asking again who is asking (ms): doubling from 2s to 30s, never sooner than the server asked (s). */
  const retryIn = (tries, retryAfter) => Math.max(Math.min(2000 * 2 ** tries, 30000), (retryAfter || 0) * 1000);
  const refusal = me => me ? "You have view-only access." : "Still checking what your account may change. Try again in a moment.";

  root.BinderAccess = { canEdit, lastPage, pageFor, retryIn, refusal };
})(typeof window !== "undefined" ? window : globalThis);
