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

  /* The fields that only a card has: hidden for a sealed item. */
  const CARD_ONLY = ["setCode", "number", "rarity", "variant", "condition", "grader", "grade", "artist"];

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

  root.BinderSealed = { TYPES, CARD_ONLY, isSealed, typeLabel, typeOf, ref, parseRef, pricingFor, newItems };
})(typeof window !== "undefined" ? window : globalThis);
