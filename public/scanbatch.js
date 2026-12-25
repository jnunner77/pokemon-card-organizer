/* Scan cards: the list of cards scanned one after another (a row each), as the page keeps it, and the pockets they'll go in.
   A row is read in the background (reading, then searching) and ends up found, to choose from, not found, not read or failed.
   Every function here returns new objects and changes nothing it's given.
   A plain script: the page uses window.BinderScanBatch, and the tests load it the same way. */
(function (root) {
  "use strict";

  /* Most cards in one scan (each is a change sent to the server, which limits how many come at once). */
  const MAX = 50;

  /* A new row, waiting to be read. */
  function row(key) {
    return { key, state: "reading", read: "", by: "", why: "", lang: null, queries: [], box: "", hits: [], pick: null, error: "", printings: null, pi: 0, number: null, every: null, scoped: false };
  }

  /* The row once its card has been read (r is a BinderScan reading: {read, lang, partial, box, queries}). */
  function afterRead(r0, r, by, why) {
    if (r.partial) return { ...r0, state: "unread", read: r.read || "", by, why: why || "", lang: r.lang || null, box: r.box || "", number: r.number || null, queries: [], hits: [], pick: null, error: "" };
    return { ...r0, state: "searching", read: r.read || "", by, why: why || "", lang: r.lang || null, queries: r.queries.slice(), box: r.box || "", number: r.number || null, hits: [], pick: null, error: "" };
  }

  /* Of several matches, the index of the plain card when the others are only its pattern versions (the same set and number, and the
     same name with "(…)" after it); else -1. Never for my own cards, which are copies to choose between. */
  function plainAt(hits) {
    if (hits.length < 2 || hits.some(h => h.card || h.set !== hits[0].set || h.number !== hits[0].number)) return -1;
    return hits.findIndex((p, i) => hits.every((h, j) => i === j || (String(h.name).startsWith(`${p.name} (`) && String(h.name).endsWith(")"))));
  }

  /* The row once its search has answered (ans is BinderScan.firstAnswer's {query, hits, error}). `scoped`: only the chosen sets
     were searched, so a match found by its name alone, not by the number read, is offered to tap and never picked. */
  function afterSearch(r0, ans, max, scoped) {
    const most = max == null ? 6 : max;
    const r = { ...r0, scoped: !!scoped };
    if (ans.error) return { ...r, state: "failed", error: ans.error, box: ans.query, hits: [], pick: null };
    if (!ans.hits.length) return { ...r, state: "none", box: ans.query, hits: [], pick: null, error: "" };
    const nameOnly = r.scoped && !!r.number && !ans.query.includes(r.number);
    const at = nameOnly ? -1 : ans.hits.length === 1 ? 0 : plainAt(ans.hits);
    if (at >= 0) {
      const hits = [ans.hits[at], ...ans.hits.filter((_, i) => i !== at)].slice(0, most);
      return { ...r, state: "found", box: ans.query, hits, pick: hits[0], error: "" };
    }
    return { ...r, state: "choose", box: ans.query, hits: ans.hits.slice(0, most), pick: null, error: "" };
  }

  /* A found row with other matches, back to choosing between them. */
  function reopen(r0) {
    if (r0.state !== "found" || r0.hits.length < 2) return r0;
    return { ...r0, state: "choose", pick: null, card: null, printings: null, pi: 0 };
  }

  /* The row searched again in every set, this row only: for what was read, or for what's in its box if that was changed.
     `sets` is what was chosen (BinderScanSets.param); searching every set lasts until the chosen sets change. */
  function widen(r0, sets) {
    const t = String(r0.box == null ? "" : r0.box).trim();
    const queries = !t || r0.queries.includes(t) ? r0.queries : [t];
    return { ...r0, state: "searching", every: sets, queries: queries.slice(), hits: [], pick: null, error: "" };
  }

  /* Whether the row still searches every set: it was widened, and the chosen sets are the same as then. */
  function widened(r, sets) {
    return r.every !== null && r.every === sets;
  }

  /* What a row asking to choose says. */
  function chooseText(r) {
    if (r.scoped && r.number && !String(r.box).includes(r.number)) return "The number read isn't in these sets, only the name matches. Tap it if it's yours.";
    return `${r.hits.length} cards match. Tap yours.`;
  }

  /* The row with its i-th match chosen. */
  function choose(r0, i) {
    if (!Number.isInteger(i) || i < 0 || i >= r0.hits.length) return r0;
    return { ...r0, state: "found", pick: r0.hits[i], error: "" };
  }

  /* The row searched again for what was typed in its box; a blank box changes nothing. */
  function retype(r0, text) {
    const t = String(text == null ? "" : text).trim();
    if (!t) return r0;
    return { ...r0, state: "searching", queries: [t], box: String(text), number: null, hits: [], pick: null, error: "" };
  }

  /* How many rows there are, are found, are being worked on and need the person. */
  function counts(rows) {
    const n = state => rows.filter(r => state.includes(r.state)).length;
    return { total: rows.length, found: n(["found"]), busy: n(["reading", "searching"]), attention: n(["choose", "none", "unread", "failed"]) };
  }

  /* Whether Add is possible: some rows, all found, and (for a binder) every one's printings loaded. */
  function allReady(rows, needPrintings) {
    return rows.length > 0 && rows.every(r => r.state === "found" && (!needPrintings || Array.isArray(r.printings)));
  }

  /* The pockets the next n cards go in, in order: from start ({page, slot}) on, skipping pockets that are taken (busy(page, slot)),
     onto new pages after the last. It never goes back before the start. In a display case (perPage null) a card has no pocket. */
  function pockets(perPage, busy, start, n) {
    const out = [];
    if (!perPage) { for (let i = 0; i < n; i++) out.push({ page: null, slot: null }); return out; }
    let page = start.page, slot = start.slot;
    while (out.length < n) {
      if (!busy(page, slot)) out.push({ page, slot });
      slot++;
      if (slot > perPage) { slot = 1; page++; }
    }
    return out;
  }

  /* The start pocket typed in ("2", "5"), or null unless the page is a whole number from 1 and the pocket one from 1 to perPage. */
  function startPocket(pageText, slotText, perPage) {
    const whole = v => { const t = String(v == null ? "" : v).trim(); return /^\d+$/.test(t) ? Number(t) : NaN; };
    const page = whole(pageText), slot = whole(slotText);
    return page >= 1 && slot >= 1 && slot <= perPage ? { page, slot } : null;
  }

  /* The Add button's text. */
  function addLabel(n, where) {
    return `Add ${n} ${n === 1 ? "card" : "cards"} to ${where}`;
  }

  /* The line under the list. */
  function statusText(c) {
    if (!c.total) return "Nothing scanned yet";
    const parts = [`${c.total} ${c.total === 1 ? "card" : "cards"}`];
    if (c.busy) parts.push(`${c.busy} reading`);
    if (c.attention) parts.push(`${c.attention} ${c.attention === 1 ? "needs" : "need"} you`);
    return parts.join(" · ");
  }

  const cards = n => `${n} ${n === 1 ? "card" : "cards"}`;

  /* Which rows go on a trade's side that already holds `have` cards (at most `max`): in order, until the side is full or
     taken(row) says the row's card is already in the trade. {add, left, why: "" | "full" | "dup"}. */
  function tradeSplit(rows, have, max, taken) {
    const add = [];
    for (let i = 0; i < rows.length; i++) {
      if (have + add.length >= max) return { add, left: rows.slice(i), why: "full" };
      if (taken(rows[i])) return { add, left: rows.slice(i), why: "dup" };
      add.push(rows[i]);
    }
    return { add, left: [], why: "" };
  }

  /* What is said after adding `done` cards to a trade's side `where`, with `left` rows not added (why, from tradeSplit). */
  function tradeText(done, left, where, why, max) {
    if (!left) return `Added ${cards(done)} to ${where}.`;
    return `${done} added; ${left} not added (${why === "full" ? `a side holds at most ${max} cards` : "already in the trade"}).`;
  }

  /* What is said when adding to a binder stopped after `done` of the rows. */
  function partialText(done) {
    return done ? `${done} added; the rest are still here. Try Add again.` : "Couldn't add them. Try Add again.";
  }

  /* What is said after all `n` cards were added to a binder; from is the first pocket's text ("" in a display case). */
  function addedText(n, where, from) {
    return `Added ${cards(n)} to ${where}${from ? `, from ${from}` : ""}. Looking up their prices and pictures…`;
  }

  /* Whether a row can be copied: it is found (and, for a binder, its printings are loaded so the copy can start with them). */
  function canCopy(r, needPrintings) {
    return r.state === "found" && !!r.pick && (!needPrintings || Array.isArray(r.printings));
  }

  /* Another copy of a found row, as an ordinary found row with its own key: same card, printings and chosen printing, nothing
     read. `pick` replaces the match (a different one of my cards for sale). Null when the row can't be copied. */
  function copyRow(r0, key, pick) {
    if (!canCopy(r0, false)) return null;
    const p = pick || r0.pick;
    return { ...r0, key, copy: true, pick: p, hits: [p], by: "", read: "", why: "", error: "", printings: Array.isArray(r0.printings) ? r0.printings.slice() : r0.printings };
  }

  /* The rows with `row` put right after the row that has `key` (unchanged when there is none). */
  function insertAfter(rows, key, row) {
    const i = rows.findIndex(r => r.key === key);
    if (i < 0) return rows;
    return [...rows.slice(0, i + 1), row, ...rows.slice(i + 1)];
  }

  /* Another of my cards for sale to stand for `card`: the first of `cards` (already in order) that isn't `card`, isn't in `gone`
     (a Set of ids) and is the same card as it (same(c, card)); as a match, or null. */
  function copyPick(cards, card, same, gone) {
    const c = cards.find(x => x.id !== card.id && !gone.has(x.id) && same(x, card));
    return c ? { card: c, score: 0, copies: 1 } : null;
  }

  /* What is said when there is no other copy of a card to add. */
  function noCopyText(name) {
    return `You have no other copy of ${name || "this card"} for sale that isn't already in this trade or scan.`;
  }

  root.BinderScanBatch = { canCopy, copyRow, insertAfter, copyPick, noCopyText, tradeSplit, tradeText, partialText, addedText, MAX, row, afterRead, afterSearch, choose, retype, counts, allReady, pockets, startPocket, addLabel, statusText, plainAt, reopen, widen, widened, chooseText };
})(typeof window !== "undefined" ? window : globalThis);
