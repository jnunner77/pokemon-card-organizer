/* Which Select buttons the selection bar shows. Lists and display cases select what is shown
   ("Select all"); a binder's page view offers "Select page" and "Select binder", or a single
   "Select all" when the whole binder is on the page. Also counts selected cards on other pages.
   A plain script: the page uses window.BinderPickAll, and the tests load it the same way. */
(function (root) {
  "use strict";

  const list = (x) => (Array.isArray(x) ? x : []);
  const has = (pick, id) => (pick && typeof pick.has === "function" ? pick.has(id) : list(pick).includes(id));

  /* { paged, pageIds, binderIds, pick } -> [{ scope: "all" | "page" | "binder", ids, on, label }] */
  function buttons(o) {
    const pageIds = list(o && o.pageIds), binderIds = list(o && o.binderIds), pick = o && o.pick;
    const make = (scope, ids, word) => {
      const on = ids.length > 0 && ids.every((id) => has(pick, id));
      return { scope, ids, on, label: `${on ? "Clear" : "Select"} ${word}` };
    };
    if (!o || !o.paged) return [make("all", pageIds, "all")];
    const onPage = new Set(pageIds);
    if (binderIds.every((id) => onPage.has(id))) return [make("all", binderIds, "all")];
    const out = [];
    if (pageIds.length) out.push(make("page", pageIds, "page"));
    out.push(make("binder", binderIds, "binder"));
    return out;
  }

  /* How many selected cards are not in pageIds. */
  function offPage(pick, pageIds) {
    const onPage = new Set(list(pageIds));
    let n = 0;
    for (const id of pick ? Array.from(pick) : []) if (!onPage.has(id)) n++;
    return n;
  }

  root.BinderPickAll = { buttons, offPage };
})(typeof window !== "undefined" ? window : globalThis);
