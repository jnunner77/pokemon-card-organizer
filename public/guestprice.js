/* The price guests see on a card, set by the person in CAD (guestPrice; none: guests see the market
   value rounded up to the dollar). The server keeps the same rule (src/domain/guests/guest-card.ts).
   The round buttons fill the box with an amount rounded up (or down) to the next dollar or to the
   step an administrator set under Administration → Prices (the server keeps whatever is saved).
   A plain script: the page uses window.BinderGuestPrice, and the tests load it the same way. */
(function (root) {
  "use strict";

  const MAX = 100000000;
  /* The card's price for guests, or null. */
  const priceOf = c => { const v = c && c.guestPrice; return typeof v === "number" && isFinite(v) && v > 0 ? v : null; };

  /* "3", "$2.50", "4,50" → 3 or 2.5 or 4.5; blank → null; anything else → NaN. */
  function parse(s) {
    const raw = String(s ?? "").trim().replace(/\s/g, "");
    if (!raw) return null;
    const t = raw.replace(/^\$/, "").replace(",", ".");
    if (!/^\d+(\.\d{1,2})?$/.test(t) && !/^\.\d{1,2}$/.test(t)) return NaN;
    const n = Number(t);
    return n >= 0.01 && n <= MAX ? n : NaN;
  }

  /* The fields to save from what was typed (blank: none), or {error}. */
  function fromInput(s) {
    const n = parse(s);
    return Number.isNaN(n) ? { error: "The price for guests should be an amount, like 3 or 2.50." } : { guestPrice: n };
  }

  /* The price all the cards share, as typed in the box ("3.00"), or "" when they differ or none is set. */
  function sameText(cards) {
    const first = cards.length ? priceOf(cards[0]) : null;
    return first != null && cards.every(c => priceOf(c) === first) ? first.toFixed(2) : "";
  }

  const cad = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" });
  /* What was saved, for the toast. */
  function words(n, price) {
    const cards = `${n} card${n === 1 ? "" : "s"}`;
    return price == null ? `Guests see the market value for ${cards}` : `Guests see ${cards} at ${cad.format(price).replace(/^CA/, "")}`;
  }

  const DEFAULT_ROUNDING = { increment: 5, direction: "up" };
  /* The rounding setting from the server, with the default for each field that's missing or wrong. */
  function rounding(saved) {
    const o = saved && typeof saved === "object" ? saved : {};
    const n = o.increment;
    return {
      increment: typeof n === "number" && isFinite(n) && n >= 0.05 && n <= 1000 ? Math.round(n * 100) / 100 : DEFAULT_ROUNDING.increment,
      direction: o.direction === "down" || o.direction === "up" ? o.direction : DEFAULT_ROUNDING.direction,
    };
  }

  /* An amount rounded up (or down) to a multiple of step, in cents; never below one step. null when there's nothing to round. */
  function round(amount, step, direction) {
    const c = Math.round(amount * 100), s = Math.round(step * 100);
    if (!(c > 0 && s > 0)) return null;
    let r = direction === "down" ? Math.floor(c / s) * s : Math.ceil(c / s) * s;
    if (r < s) r = s;
    return r / 100;
  }

  /* The steps the round buttons offer: a dollar, and the administrator's step unless that is a dollar too. */
  const steps = r => (r.increment === 1 ? [1] : [1, r.increment]);

  const amountText = n => (Number.isInteger(n) ? String(n) : n.toFixed(2));
  /* "Round up to $1", "Round down to $0.50" */
  const roundLabel = (step, direction) => `Round ${direction === "down" ? "down" : "up"} to $${amountText(step)}`;

  /* Each card's own value rounded: {prices: {id: amount}, skipped}, skipped being the cards with no value. */
  function roundEach(cards, valueOf, step, direction) {
    const prices = {};
    let skipped = 0;
    for (const c of cards) {
      const v = valueOf(c), r = v == null ? null : round(v, step, direction);
      if (r == null) skipped++; else prices[c.id] = r;
    }
    return { prices, skipped };
  }

  /* What was saved when each card got its own price, for the toast. */
  const eachWords = (n, step, direction) => `Guests see ${n} card${n === 1 ? "" : "s"} at their market value rounded ${direction === "down" ? "down" : "up"} to $${amountText(step)}`;

  /* The dialog's note once a round button was used with a blank box and several cards. */
  const eachNote = (got, skipped, step, direction) =>
    `Each card gets its own market value rounded ${direction === "down" ? "down" : "up"} to $${amountText(step)}: ${got} card${got === 1 ? "" : "s"}` +
    (skipped ? ` · ${skipped} ${skipped === 1 ? "has" : "have"} no market value and ${skipped === 1 ? "stays" : "stay"} as ${skipped === 1 ? "it is" : "they are"}` : "");

  root.BinderGuestPrice = { priceOf, parse, fromInput, sameText, words, DEFAULT_ROUNDING, rounding, round, steps, roundLabel, roundEach, eachWords, eachNote };
})(typeof window !== "undefined" ? window : globalThis);
