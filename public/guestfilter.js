/* The guest page's filters: set, Pokémon type, category, release year, price, HP, rarity, variant,
   language, condition or grade and illustrator, over the cards for sale. A card shows when it matches every filter that's set; a
   card with no release date, price or HP doesn't match a year, price or HP range. A card of two types
   matches either. Never by owner.
   A plain script: the page uses window.GuestFilter, and the tests load it the same way. */
(function (root) {
  "use strict";

  const EMPTY = { set: "", type: "", category: "", hMin: "", hMax: "", yFrom: "", yTo: "", pMin: "", pMax: "", rarity: "", variant: "", language: "", shape: "", artist: "" };
  /* the fields picked from a list of the values on the cards (exact match) */
  const FIELDS = ["set", "type", "category", "rarity", "variant", "language", "shape", "artist"];
  const num = v => (v === "" || v == null || isNaN(Number(v)) ? null : Number(v));
  const setOf = c => c.set || c.setCode || "";
  /* graded cards show the grader and grade; others their condition */
  const shapeOf = c => (c.grader && c.grader !== "Raw" ? [c.grader, c.grade].filter(Boolean).join(" ") : (c.condition || ""));
  const yearOf = c => (/^\d{4}/.test(c.released || "") ? c.released.slice(0, 4) : "");
  /* a card's values for a list field: its types, else its one value; none when blank */
  const valuesOf = (field, c) => {
    if (field === "type") return c.types || [];
    const v = field === "set" ? setOf(c) : field === "shape" ? shapeOf(c) : c[field];
    return v ? [v] : [];
  };
  const ranged = (f, a, b) => num(f[a]) != null || num(f[b]) != null;
  /* whether a number (or none) is inside the range set by f[a] and f[b]; any when neither is set */
  const inRange = (v, f, a, b) => !ranged(f, a, b) || (v != null && (num(f[a]) == null || v >= num(f[a])) && (num(f[b]) == null || v <= num(f[b])));

  /* how many filters are set (each range counts as one) */
  function count(f) {
    f = { ...EMPTY, ...f };
    return FIELDS.filter(k => f[k]).length + [["yFrom", "yTo"], ["pMin", "pMax"], ["hMin", "hMax"]].filter(([x, y]) => ranged(f, x, y)).length;
  }

  function match(c, f) {
    f = { ...EMPTY, ...f };
    for (const k of FIELDS) if (f[k] && !valuesOf(k, c).includes(f[k])) return false;
    return inRange(yearOf(c) ? Number(yearOf(c)) : null, f, "yFrom", "yTo") && inRange(c.value, f, "pMin", "pMax") && inRange(c.hp, f, "hMin", "hMax");
  }

  /* The values to pick from, with how many cards have each. A value that's picked but no longer on
     any card stays in the list with 0, so the picker still shows it. */
  function choices(cards, f) {
    f = { ...EMPTY, ...f };
    const out = {};
    for (const k of FIELDS) {
      const seen = new Map();
      for (const c of cards) for (const v of valuesOf(k, c)) seen.set(v, (seen.get(v) || 0) + 1);
      // Keep a picked value no card has any more (sold live), with count 0, so the select still shows the filter that applies.
      if (f[k] && !seen.has(f[k])) seen.set(f[k], 0);
      let list = [...seen].map(([value, n]) => ({ value, label: value, count: n }));
      if (k === "set") {
        const latest = new Map();
        for (const c of cards) { const s = setOf(c), r = c.released || ""; if (s && r > (latest.get(s) || "")) latest.set(s, r); }
        list.sort((a, b) => (latest.get(b.value) || "").localeCompare(latest.get(a.value) || "") || a.value.localeCompare(b.value));
      } else list.sort((a, b) => a.value.localeCompare(b.value));
      out[k] = list;
    }
    const years = new Map();
    for (const c of cards) { const y = yearOf(c); if (y) years.set(y, (years.get(y) || 0) + 1); }
    for (const y of [f.yFrom, f.yTo]) if (/^\d{4}$/.test(y) && !years.has(y)) years.set(y, 0);
    out.years = [...years].sort((a, b) => a[0].localeCompare(b[0])).map(([value, n]) => ({ value, label: value, count: n }));
    out.hps = [...new Set(cards.map(c => c.hp).filter(v => v != null))].sort((a, b) => a - b);
    return out;
  }

  /* Which list fields to show: one with fewer than two values has nothing to choose, so it's hidden
     unless it's already set. Price is a free range and always shows. */
  function visible(ch, f) {
    f = { ...EMPTY, ...f };
    const out = {};
    for (const k of FIELDS) out[k] = ch[k].length >= 2 || !!f[k];
    out.year = ch.years.length >= 2 || !!(f.yFrom || f.yTo);
    out.price = true;
    out.hp = ch.hps.length >= 2 || ranged(f, "hMin", "hMax");
    return out;
  }

  /* filters kept for the tab: only the known keys, only text */
  function fromStore(x) {
    const f = { ...EMPTY };
    if (x && typeof x === "object" && !Array.isArray(x)) for (const k of Object.keys(EMPTY)) if (typeof x[k] === "string") f[k] = x[k].slice(0, 200);
    return f;
  }

  root.GuestFilter = { EMPTY, FIELDS, count, match, choices, visible, fromStore, setOf, shapeOf, yearOf };
})(typeof window !== "undefined" ? window : globalThis);
