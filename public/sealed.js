/* Sealed product (booster boxes, ETBs, packs, tins): a card document with kind "sealed", linked to its
   TCGplayer product. A plain script: the page uses window.BinderSealed, and the tests load it the same way. */
(function (root) {
  "use strict";

  const TYPES = [
    { value: "booster-box", label: "Booster box" },
    { value: "etb", label: "Elite Trainer Box" },
    { value: "pack", label: "Booster pack" },
    { value: "tin", label: "Tin" },
    { value: "collection-box", label: "Collection box" },
    { value: "other", label: "Other" },
  ];

  const isSealed = c => !!c && c.kind === "sealed";
  const typeLabel = t => (TYPES.find(x => x.value === t) || TYPES[TYPES.length - 1]).label;

  /* "ETB", "Elite Trainer Box", "booster-box", "pack" → the type's value; anything else → null. */
  function typeOf(text) {
    const t = String(text == null ? "" : text).trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!t) return null;
    const found = TYPES.find(x => x.value.replace(/-/g, " ") === t || x.label.toLowerCase() === t);
    if (found) return found.value;
    if (t === "etb") return "etb";
    if (t === "booster pack" || t === "pack" || t === "packs") return "pack";
    if (t === "booster box" || t === "box" || t === "display") return "booster-box";
    return null;
  }

  /* A sealed item's TCGplayer product as one cell: "groupId/productId". */
  const ref = p => (p && p.source === "tcgplayer" && p.groupId && p.id ? `${p.groupId}/${p.id}` : "");

  function parseRef(text) {
    const m = /^\s*(\d{1,10})\s*\/\s*(\d{1,12})\s*$/.exec(String(text == null ? "" : text));
    return m ? { groupId: Number(m[1]), productId: Number(m[2]) } : null;
  }

  function pricingFor(p, at) {
    return {
      source: "tcgplayer",
      id: String(p.productId),
      groupId: p.groupId,
      url: p.url || "https://www.tcgplayer.com/product/" + p.productId,
      title: p.name || "",
      set: p.set || "",
      linkedBy: "user",
      linkedAt: at,
    };
  }

  /* What to search PriceCharting for: the item's name, its set when the name doesn't already have it, and "Japanese" for Japanese items. */
  const fold = t => String(t == null ? "" : t).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  function pcQuery(c) {
    const name = String(c.name || "").trim(), set = String(c.set || "").trim();
    const parts = [set && !fold(name).includes(fold(set)) ? set : "", name, c.language === "Japanese" ? "Japanese" : ""];
    return parts.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  }

  /* A sealed item's PriceCharting product (kept as its pricing pair) as one cell: its id. */
  const pcRef = p => (p && p.pair && p.pair.source === "pricecharting" && p.pair.id && !p.pair.off ? String(p.pair.id) : "");

  function parsePcRef(text) {
    const m = /^\s*(\d{1,12})\s*$/.exec(String(text == null ? "" : text));
    return m ? m[1] : null;
  }

  /* The pair for an id typed in a CSV: the first update fills in its name. */
  const pcPairFor = (id, at) => ({
    source: "pricecharting",
    id: String(id),
    url: "https://www.pricecharting.com/game/" + encodeURIComponent(id),
    title: "",
    set: "",
    linkedBy: "user",
    linkedAt: at,
  });

  /* `count` (1-10) new sealed items, one per row, each with its own paid entry. `product`: {productId, name, url};
     `set`: {id, set, released}; `lang`: "en" or "ja"; `paid`: CAD per item or null. */
  function newItems(o) {
    const n = Math.max(1, Math.min(10, Math.floor(Number(o.count)) || 1));
    const out = [];
    for (let i = 0; i < n; i++) {
      out.push({
        name: o.product.name,
        set: o.set.set || "",
        language: o.lang === "ja" ? "Japanese" : "English",
        kind: "sealed",
        sealedType: o.type,
        owner: o.owner || "",
        status: "binder",
        placeholder: false,
        imageId: null,
        binderId: o.binderId,
        page: null,
        slot: null,
        released: o.set.released || null,
        prices: o.paid != null ? [{ id: o.rid(), at: o.at, type: "paid", amount: o.paid, currency: "CAD", date: o.date, where: "", note: "" }] : [],
        pricing: pricingFor({ groupId: o.set.id, productId: o.product.productId, name: o.product.name, set: o.set.set, url: o.product.url }, o.at),
        createdAt: o.at,
        updatedAt: o.at,
      });
    }
    return out;
  }

  /* Add sealed's open search (no set chosen): the name's words, at least 2 characters, go to /api/sealed/search. */
  const MIN_OPEN = 2, MAX_QUERY = 80;
  const openSearchPath = (lang, q) => {
    const t = String(q == null ? "" : q).trim();
    return t.length < MIN_OPEN ? null : `api/sealed/search?lang=${lang}&q=${encodeURIComponent(t)}`;
  };

  /* A product's name as a query for its own set's endpoint, cut to the 80 characters it accepts at a word boundary. */
  function nameQuery(name) {
    const t = String(name == null ? "" : name).trim().replace(/\s+/g, " ");
    if (t.length <= MAX_QUERY) return t;
    const cut = t.slice(0, MAX_QUERY), at = cut.lastIndexOf(" ");
    return at > 0 && t[MAX_QUERY] !== " " ? cut.slice(0, at) : cut.trimEnd();
  }
  const pricePath = (lang, p) => `api/sealed/products?lang=${lang}&set=${p.set.id}&q=${encodeURIComponent(nameQuery(p.name))}`;

  /* The price line for a picked product from its set's answer; "" when the answer doesn't have it. */
  function priceText(answer, productId) {
    const hit = ((answer && answer.products) || []).find(x => x.productId === productId);
    return !hit ? "" : hit.usd != null ? `TCGplayer market price US$${hit.usd.toFixed(2)}` : "no price yet";
  }

  /* A result's second line: in an open search its set and year (no price), else its price. */
  function resultLine(p, open) {
    if (open) return `${typeLabel(p.type)} · ${p.set.set}${p.set.released ? " · " + p.set.released.slice(0, 4) : ""}`;
    return `${typeLabel(p.type)} · ${p.usd != null ? `US$${p.usd.toFixed(2)}` : "no price yet"}`;
  }

  /* What to say while the index of every set is still being built; "" once it's ready. */
  function gatheringNote(indexed) {
    if (!indexed || indexed.ready) return "";
    return indexed.total
      ? `Still gathering TCGplayer's catalog (${indexed.done} of ${indexed.total} sets), so some products may be missing. Pick a set to search it now.`
      : "TCGplayer's catalog is still being gathered for searching every set. Pick a set to search it now.";
  }

  root.BinderSealed = { openSearchPath, nameQuery, pricePath, priceText, resultLine, gatheringNote, TYPES, isSealed, typeLabel, typeOf, ref, parseRef, pricingFor, newItems, pcQuery, pcRef, parsePcRef, pcPairFor };
})(typeof window !== "undefined" ? window : globalThis);
