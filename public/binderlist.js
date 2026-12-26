/* The binder list: what each binder holds, the order binders are listed in, what a search matches,
   the groups the list shows, the recently opened binders and the previous and next binder. Words are
   matched as Find a card matches them (search.js), ignoring accents, case and punctuation.
   A plain script: the page uses window.BinderList, and the tests load it the same way. */
(function (root) {
  "use strict";

  const SORTS = [["added", "Order added"], ["name", "A to Z"], ["cards", "Most cards"], ["value", "Highest value"]];
  /* the recently opened binders are offered from this many binders on, up to this many of them */
  const RECENT_FROM = 9, RECENT_SHOWN = 4, RECENT_KEPT = 6;
  const isCase = b => b?.kind === "case";
  const empty = () => ({ n: 0, owned: 0, ph: 0, value: 0, pages: 1 });

  /* binderId → {n: cards, owned, ph: placeholders held, value: of the owned ones, pages}, in one pass
     over the cards. held, owned and valueOf are the page's own rules. A binder with no cards is absent. */
  function summarise(cards, { held, owned, valueOf }) {
    const out = new Map();
    for (const c of cards || []) {
      if (!c.binderId) continue;
      let s = out.get(c.binderId);
      if (!s) out.set(c.binderId, (s = empty()));
      s.n++;
      if (owned(c)) { s.owned++; s.value += valueOf(c) || 0; }
      if (held(c) && c.placeholder) s.ph++;
      s.pages = Math.max(s.pages, c.page || 1);
    }
    return out;
  }

  const statsOf = (stats, id) => stats?.get(id) || empty();
  const byAdded = (a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.name || "").localeCompare(b.name || "");
  const byName = (a, b) => (a.name || "").localeCompare(b.name || "", undefined, { numeric: true, sensitivity: "base" });

  /* the binders first, then the display cases, each in the chosen order (ties in the order added) */
  function ordered(binders, sort, stats) {
    const by = sort === "name" ? byName
      : sort === "cards" ? (a, b) => statsOf(stats, b.id).n - statsOf(stats, a.id).n
      : sort === "value" ? (a, b) => statsOf(stats, b.id).value - statsOf(stats, a.id).value
      : () => 0;
    return binders.slice().sort((a, b) => Number(isCase(a)) - Number(isCase(b)) || by(a, b) || byAdded(a, b));
  }

  /* every word of the query is in the binder's name, its owner or what it is */
  function matches(binder, query) {
    const norm = root.BinderSearch.norm;
    const text = norm(`${binder.name || ""} ${binder.owner || ""} ${isCase(binder) ? "display case" : "binder"}`);
    return norm(query).split(" ").filter(Boolean).every(w => text.includes(w));
  }

  /* the owners of these binders, "" for not set */
  const owners = binders => [...new Set(binders.map(b => b.owner || ""))];

  /* [{key, label, items}], empty groups left out. owner: null for all, "" for not set. recent: ids, latest first. */
  function groups(binders, { query = "", owner = null, sort, stats, recent = [], current }) {
    const shown = ordered(binders.filter(b => (owner === null || (b.owner || "") === owner) && matches(b, query)), sort, stats);
    const offer = binders.length >= RECENT_FROM && !root.BinderSearch.norm(query) && owner === null
      ? recent.filter(id => id !== current).map(id => binders.find(b => b.id === id)).filter(Boolean).slice(0, RECENT_SHOWN)
      : [];
    return [
      { key: "recent", label: "Recently opened", items: offer },
      { key: "binders", label: "Binders", items: shown.filter(b => !isCase(b)) },
      { key: "cases", label: "Display cases", items: shown.filter(isCase) },
    ].filter(g => g.items.length);
  }

  /* the recently opened binders with id the latest; the same array when it already is */
  const visited = (recent, id) => recent[0] === id ? recent : [id, ...recent.filter(x => x !== id)].slice(0, RECENT_KEPT);

  /* the ids before and after id in the list, null at its ends and when id isn't in it */
  function neighbours(list, id) {
    const i = list.findIndex(b => b.id === id);
    return { prev: i > 0 ? list[i - 1].id : null, next: i >= 0 && i < list.length - 1 ? list[i + 1].id : null };
  }

  /* The row to highlight among the list's rows, keys "group:binderId" in the order shown: the one
     already highlighted while it's still there, else the first match while something is typed, else
     the open binder in its own group (not under Recently opened), else none. */
  function highlighted(keys, { key, query = "", current }) {
    if (keys.includes(key)) return key;
    if (query.trim()) return keys[0] ?? null;
    return keys.find(k => k === `binders:${current}` || k === `cases:${current}`) ?? null;
  }

  /* the row an arrow key moves to (d: 1 down, -1 up), wrapping at the ends; with none highlighted,
     Down starts at the first and Up at the last. null with no rows. */
  function step(keys, key, d) {
    const at = keys.indexOf(key), n = keys.length;
    if (!n) return null;
    return keys[at < 0 ? (d > 0 ? 0 : n - 1) : (at + d + n) % n];
  }

  root.BinderList = { SORTS, summarise, ordered, matches, owners, groups, visited, neighbours, highlighted, step };
})(typeof window !== "undefined" ? window : globalThis);
