/* What deleting a binder or display case asks before it goes: how many cards go with it (and how
   many of those are placeholders), in words
   (an empty one only needs a short question). A plain script: the page uses window.BinderDelete, and the tests load it the same way. */
(function (root) {
  "use strict";

  /* cards: the cards in the binder as the page has them. name: its name, already safe to put in HTML.
     count: how many the binder holds when the server said so (it may differ from `cards`); then the
     placeholders aren't mentioned, since they were counted among other cards. */
  function confirmation(name, cards, count) {
    const n = Number.isInteger(count) ? count : cards.length, placeholders = n === cards.length ? cards.filter(c => c.placeholder).length : 0;
    const s = n === 1 ? "" : "s";
    if (!n) return { question: `Delete ${name}?`, button: "Delete" };
    const ph = placeholders ? ` (${placeholders} placeholder${placeholders === 1 ? "" : "s"})` : "";
    return {
      question: `Delete ${name} and its ${n} card${s}${ph}? Their price history and photos go too; sold and traded cards stay in Sales. This can't be undone.`,
      button: `Delete ${n} card${s}`,
    };
  }

  root.BinderDelete = { confirmation };
})(typeof window !== "undefined" ? window : globalThis);
