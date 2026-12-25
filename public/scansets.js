/* Scan cards' Sets picker: the sets chosen to look in, which the box offers, and the choice as the device keeps it (per language).
   Every function here returns new objects and changes nothing it's given.
   A plain script: the page uses window.BinderScanSets, and the tests load it the same way. */
(function (root) {
  "use strict";

  /* Most sets one scan looks in (the server's limit too). */
  const MAX = 10;
  const ID = /^[A-Za-z0-9._-]{1,40}$/;

  const plain = s => String(s == null ? "" : s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

  /* The sets to offer for what's typed: every word has to be in the set's name, id or code; a set whose name, id or code is
     exactly what's typed comes first, the others stay in list order (newest first), and a blank box offers the newest. */
  function match(sets, text, chosen, max) {
    const taken = new Set((chosen || []).map(s => s.id));
    const typed = plain(text), words = typed.split(/\s+/).filter(Boolean);
    const found = (sets || []).filter(s => {
      const hay = plain([s.name, s.id, s.code].filter(Boolean).join(" "));
      return !taken.has(s.id) && words.every(w => hay.includes(w));
    });
    const exact = s => !!typed && [s.name, s.id, s.code].some(v => v && plain(v) === typed);
    return [...found.filter(exact), ...found.filter(s => !exact(s))].slice(0, max == null ? 8 : max);
  }

  /* The list with this set chosen too (once, and at most MAX). */
  function add(list, set) {
    if (list.length >= MAX || list.some(s => s.id === set.id)) return list.slice();
    return [...list, { id: set.id, name: set.name }];
  }

  const remove = (list, id) => list.filter(s => s.id !== id);

  /* The saved choice ({en:[{id, name}], ja:[…]}), leaving out anything that isn't a set. */
  function saved(raw) {
    const read = list => (Array.isArray(list) ? list : []).reduce((out, s) => (s && typeof s.id === "string" && ID.test(s.id) && typeof s.name === "string" ? add(out, s) : out), []);
    return { en: read(raw && raw.en), ja: read(raw && raw.ja) };
  }

  /* What the search's address gets for these sets. */
  const param = list => (list.length ? "&sets=" + encodeURIComponent(list.map(s => s.id).join(",")) : "");

  /* The chosen sets in a sentence. */
  const where = list => (list.length === 1 ? list[0].name : "the chosen sets");

  root.BinderScanSets = { MAX, match, add, remove, saved, param, where };
})(typeof window !== "undefined" ? window : globalThis);
