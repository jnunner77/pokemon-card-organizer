/* What deleting a binder or display case asks before it goes: how many cards go with it (and how
   many of those are placeholders), in words. `plain` is true for an empty one, which only needs a
   short question. A plain script: the page uses window.BinderDelete, and the tests load it the same way. */
(function (root) {
  "use strict";

  /* cards: the cards in the binder now. name: its name, already safe to put in HTML. */
  function confirmation(name, cards) {
    const n = cards.length, placeholders = cards.filter(c => c.placeholder).length;
    const s = n === 1 ? "" : "s";
    if (!n) return { count: 0, plain: true, question: `Delete ${name}?`, button: "Delete" };
    const ph = placeholders ? ` (${placeholders} placeholder${placeholders === 1 ? "" : "s"})` : "";
    return {
      count: n,
      plain: false,
      question: `Delete ${name} and its ${n} card${s}${ph}? Their price history and photos go too; sold and traded cards stay in Sales. This can't be undone.`,
      button: `Delete ${n} card${s}`,
    };
  }

  root.BinderDelete = { confirmation };
})(typeof window !== "undefined" ? window : globalThis);
