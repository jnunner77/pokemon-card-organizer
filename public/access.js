/* Who may change the ledger. A view-only person ("viewer") may only look; with sign-in off the server
   answers with no user and everyone may. Nobody is offered changes before the server has said who
   is asking. A plain script: the page uses window.BinderAccess, and the tests load it the same way. */
(function (root) {
  "use strict";

  const canEdit = me => !!me && me.user?.role !== "viewer";

  root.BinderAccess = { canEdit };
})(typeof window !== "undefined" ? window : globalThis);
