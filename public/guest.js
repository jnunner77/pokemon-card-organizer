// Guest page: people who scan the QR code may give a name and a phone number or email (both optional),
// then look through the cards listed for sale: search, sort, filter (public/guestfilter.js), and
// flip through them full screen.
// The server decides what guests see (src/domain/guests/guest-card.ts, through
// src/application/guests/list-guest-cards.ts); this page only shows it.
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = {
    get(k, d) { try { const v = sessionStorage.getItem("guest." + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) { try { sessionStorage.setItem("guest." + k, JSON.stringify(v)); } catch (_) {} },
  };
  const dollars = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0, minimumFractionDigits: 0 });
  const cents = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 2, minimumFractionDigits: 2 });
  // Whole dollars ($3) for market values rounded up; a price the owner set is shown to the cent ($2.50).
  const money = n => n == null ? "" : (Number.isInteger(n) ? dollars : cents).format(n);
  let toastT;
  const toast = msg => { const r = $("toastRoot"); r.innerHTML = `<div class="toast" role="status">${esc(msg)}</div>`; clearTimeout(toastT); toastT = setTimeout(() => r.innerHTML = "", 3200); };
  // Errors in this page are reported to the server (logged for the owner) and said here.
  window.BinderProblems?.catcher(window, {
    page: "guest",
    send: r => fetch("api/guest/client-error", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(r) }),
    show: () => toast("Something went wrong on this page. Reloading it usually helps."),
  });

  // The QR code's key: kept for this tab (to sign in again after a time-out) and taken out of the
  // address bar, so a copied or shared link doesn't carry it.
  const url = new URL(location.href);
  if (url.searchParams.has("k")) {
    store.set("key", url.searchParams.get("k"));
    url.searchParams.delete("k");
    history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  }
  const key = () => store.get("key", "");

  const G = { me: null, cards: [], q: "", sort: "value-desc", view: "all", binderId: store.get("binderId", ""), page: store.get("page", 0), filt: window.GuestFilter.fromStore(store.get("filters", {})), filtOpen: store.get("filtersOpen", false), lastUse: Date.now(), lastCheck: Date.now(), timer: 0, live: null };
  try { G.sort = localStorage.getItem("guest.sort") || G.sort; G.view = localStorage.getItem("guest.view") === "binders" ? "binders" : "all"; } catch (_) {}

  class Ended extends Error {}
  async function api(method, path, body) {
    const r = await fetch("api/guest/" + path, { method, credentials: "same-origin", headers: body === undefined ? {} : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (r.status === 204) return null;
    const data = await r.json().catch(() => ({}));
    if (r.status === 401) throw new Ended(data.error || "Your visit ended.");
    if (!r.ok) throw Object.assign(new Error(data.error || "That didn't work. Try again."), { code: data.code });
    return data;
  }

  // ---- screens ---------------------------------------------------------------------------
  function screen(name, text) {
    $("gLoading").hidden = true;
    $("gStart").hidden = name === "main";
    $("gSignin").hidden = name !== "signin";
    $("gClosed").hidden = name !== "closed";
    $("gMain").hidden = name !== "main";
    if (name === "closed") $("gClosedText").textContent = text;
    if (name === "signin") {
      $("gLead").textContent = text || "Look through every card we have for sale.";
      const who = store.get("who", {});
      if (!$("gName").value) $("gName").value = who.name || "";
      if (!$("gContact").value) $("gContact").value = who.contact || "";
      ($("gName").value ? $("gSignin").querySelector("button") : $("gName")).focus();
    }
  }
  const msg = text => { $("gSignin").querySelector(".msg").textContent = text || ""; };

  async function boot() {
    let me;
    try { me = await api("GET", "me" + (key() ? "?k=" + encodeURIComponent(key()) : "")); }
    catch (_) { return screen("closed", "Couldn't reach the binder. Check your connection and reload the page."); }
    document.querySelectorAll("[data-idle]").forEach(e => e.textContent = me.idleMinutes);
    if (me.guest) return start(me.guest);
    pickScreen(me);
  }
  function pickScreen(me, endedText) {
    if (!me.open) return screen("closed", "Guest viewing is closed right now. Ask at the table.");
    if (!key() || me.keyOk === false) return screen("closed", "This QR code no longer works. Scan the one at the table to look through the cards.");
    screen("signin", endedText);
  }

  async function start(guest) {
    G.me = guest;
    $("gWho").textContent = guest.name ? `Signed in as ${guest.name}` : "Looking as a guest";
    $("gSort").value = G.sort;
    setView(G.view, true);
    screen("main");
    await loadCards();
    listen();
    G.lastUse = G.lastCheck = Date.now();
    clearInterval(G.timer);
    G.timer = setInterval(check, 30_000);
  }

  async function ended(text) {
    clearInterval(G.timer);
    unlisten();
    closeViewer();
    G.me = null; G.cards = [];
    $("gGrid").innerHTML = ""; $("gBinderView").innerHTML = "";
    let me = { open: true, keyOk: null };
    try { me = await api("GET", "me" + (key() ? "?k=" + encodeURIComponent(key()) : "")); } catch (_) {}
    pickScreen(me, text);
  }
  const timedOut = () => ended("You were signed out after a while without use. Sign in again to keep looking.");

  $("gSignin").addEventListener("submit", async e => {
    e.preventDefault();
    const btn = e.target.querySelector("button[type=submit]");
    const name = $("gName").value.trim(), contact = $("gContact").value.trim();
    btn.disabled = true; msg("");
    try {
      const r = await api("POST", "login", { key: key(), name, contact });
      store.set("who", { name, contact });
      await start(r.guest);
    } catch (err) {
      if (err.code === "guests_closed" || err.code === "guest_key") return pickScreen({ open: err.code !== "guests_closed", keyOk: false });
      msg(err.message || "Couldn't reach the binder. Check your connection.");
    } finally { btn.disabled = false; }
  });

  $("gSignout").addEventListener("click", async () => {
    try { await api("POST", "logout"); } catch (_) {}
    clearInterval(G.timer);
    unlisten();
    closeViewer();
    G.me = null; G.cards = []; $("gGrid").innerHTML = ""; $("gBinderView").innerHTML = "";
    screen("signin", "You're signed out. Thanks for looking!");
  });

  // ---- staying signed in -----------------------------------------------------------------
  // The server signs a guest out after 15 minutes without use. Tapping, scrolling and typing here
  // count as use; the page tells the server so twice a minute, and otherwise only asks whether the
  // visit is still on (which doesn't count).
  const used = () => { G.lastUse = Date.now(); };
  for (const ev of ["pointerdown", "keydown", "wheel", "touchmove"]) window.addEventListener(ev, used, { passive: true, capture: true });
  window.addEventListener("scroll", used, { passive: true, capture: true });
  async function check() {
    if (!G.me) return;
    const active = G.lastUse > G.lastCheck;
    G.lastCheck = Date.now();
    try {
      if (active) await api("POST", "ping");
      else { const me = await api("GET", "me"); if (!me.guest) return timedOut(); }
      listen(); // live updates dropped (too many open, say): try again
    } catch (err) { if (err instanceof Ended) timedOut(); }
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !G.me) return;
    // Back on the page: still signed in? Then catch up on cards sold or listed meanwhile.
    api("GET", "me").then(me => me.guest ? (loadCards(), listen()) : timedOut(), () => {});
  });

  // ---- live updates ----------------------------------------------------------------------
  // The server sends the cards guests see on connecting and whenever that changes (a card listed,
  // delisted, sold or repriced). The browser reconnects by itself after a dropped connection; once
  // the server turns it away (the visit ended, too many open), it stays closed and check() retries.
  function listen() {
    if (!G.me || !window.EventSource || (G.live && G.live.readyState !== EventSource.CLOSED)) return;
    const es = G.live = new EventSource("api/guest/events");
    es.addEventListener("cards", e => { if (G.live === es) try { showCards(JSON.parse(e.data)); } catch (_) {} });
    es.addEventListener("error", () => {
      if (es.readyState !== EventSource.CLOSED || G.live !== es) return;
      G.live = null;
      api("GET", "me").then(me => { if (!me.guest && G.me) timedOut(); }, () => {});
    });
  }
  function unlisten() {
    if (G.live) G.live.close();
    G.live = null;
  }

  // ---- the cards -------------------------------------------------------------------------
  async function loadCards() {
    try { showCards((await api("GET", "cards")).cards, true); }
    catch (err) { if (err instanceof Ended) return timedOut(); toast(err.message); render(); }
  }
  /* always: draw it even if nothing changed */
  function showCards(cards, always) {
    if (!G.me || (!always && JSON.stringify(cards) === JSON.stringify(G.cards))) return;
    G.cards = cards;
    render();
    // Full screen stays on the card it showed; one that's no longer for sale drops out.
    if (!LB.open) return;
    const list = G.list || [];
    if (!list.length) return closeViewer();
    if (JSON.stringify(list) === JSON.stringify(LB.list)) return;
    const at = list.findIndex(c => c.id === LB.list[LB.i]?.id);
    openViewer(at >= 0 ? at : Math.min(LB.i, list.length - 1), true);
  }

  const year = c => (c.released || "").slice(0, 4);
  const code = c => [c.setCode || c.set, c.number].filter(Boolean).join(" ");
  const GF = window.GuestFilter;
  const SORTS = {
    "value-desc": (a, b) => (b.value ?? -1) - (a.value ?? -1),
    "value-asc": (a, b) => (a.value ?? Infinity) - (b.value ?? Infinity),
    name: () => 0,
    new: (a, b) => (b.released || "").localeCompare(a.released || ""),
    old: (a, b) => (a.released || "9999").localeCompare(b.released || "9999"),
  };
  function shownList() {
    let list;
    if (G.q.trim()) list = window.BinderSearch.search(G.cards, G.q, { limit: G.cards.length }).map(r => r.card);
    else {
      const by = SORTS[G.sort] || SORTS["value-desc"];
      list = G.cards.slice().sort((a, b) => by(a, b) || String(a.name || "").localeCompare(String(b.name || "")));
    }
    return GF.count(G.filt) ? list.filter(c => GF.match(c, G.filt)) : list;
  }

  // The filters panel: its markup is in guest.html, so a live update only swaps the <select>
  // options (and only when they changed) and never replaces a field being typed in.
  const SELECTS = { set: "gfSet", type: "gfType", category: "gfCategory", yFrom: "gfYFrom", yTo: "gfYTo", rarity: "gfRarity", variant: "gfVariant", language: "gfLanguage", shape: "gfShape", artist: "gfArtist" };
  const ANY = { set: "Any set", type: "Any type", category: "Any category", yFrom: "From any", yTo: "Any", rarity: "Any rarity", variant: "Any variant", language: "Any language", shape: "Any condition or grade", artist: "Any illustrator" };
  function renderFilters() {
    const n = GF.count(G.filt), ch = GF.choices(G.cards, G.filt);
    const btn = $("gFiltBtn");
    btn.textContent = n ? `Filters · ${n}` : "Filters";
    btn.classList.toggle("primary", n > 0);
    btn.setAttribute("aria-expanded", String(G.filtOpen));
    $("gFilters").hidden = !G.filtOpen || G.view === "binders";
    for (const [k, id] of Object.entries(SELECTS)) {
      const years = k === "yFrom" || k === "yTo", list = years ? ch.years : ch[k], sel = $(id);
      const html = `<option value="">${esc(ANY[k])}</option>` + list.map(o => `<option value="${esc(o.value)}"${o.value === G.filt[k] ? " selected" : ""}>${esc(`${o.label} (${o.count})`)}</option>`).join("");
      if (sel.dataset.html !== html) { sel.innerHTML = html; sel.dataset.html = html; }
      if (sel.value !== G.filt[k]) sel.value = G.filt[k];
    }
    const vis = GF.visible(ch, G.filt);
    for (const k of [...GF.FIELDS, "year", "price", "hp"]) document.querySelector(`[data-gff="${k}"]`).hidden = !vis[k];
    if (document.activeElement !== $("gfPMin")) $("gfPMin").value = G.filt.pMin;
    if (document.activeElement !== $("gfPMax")) $("gfPMax").value = G.filt.pMax;
    if (document.activeElement !== $("gfHMin")) $("gfHMin").value = G.filt.hMin;
    if (document.activeElement !== $("gfHMax")) $("gfHMax").value = G.filt.hMax;
    document.querySelectorAll("#gFilters [data-gclear]").forEach(b => { b.disabled = !n; });
  }
  // A change event right after the input events says nothing new: drawing the list again then
  // would replace a button the guest is just pressing (blurring Min to tap Clear filters).
  function setFilters(f) { if (JSON.stringify(f) === JSON.stringify(G.filt)) return; G.filt = f; store.set("filters", f); render(); }
  $("gFiltBtn").addEventListener("click", () => { G.filtOpen = !G.filtOpen; store.set("filtersOpen", G.filtOpen); render(); });
  const readFilters = () => {
    const f = { ...GF.EMPTY };
    for (const [k, id] of Object.entries({ ...SELECTS, pMin: "gfPMin", pMax: "gfPMax", hMin: "gfHMin", hMax: "gfHMax" })) f[k] = $(id).value;
    setFilters(f);
  };
  $("gFilters").addEventListener("change", readFilters);
  $("gFilters").addEventListener("input", readFilters);
  document.addEventListener("click", e => {
    if (!e.target.closest("[data-gclear]")) return;
    $("gfPMin").value = ""; $("gfPMax").value = ""; $("gfHMin").value = ""; $("gfHMax").value = "";
    setFilters({ ...GF.EMPTY });
  });
  const GB = window.GuestBinder;
  function setView(v, quiet) {
    G.view = v === "binders" ? "binders" : "all";
    try { localStorage.setItem("guest.view", G.view); } catch (_) {}
    const binders = G.view === "binders";
    $("gFind").hidden = binders; $("gGrid").hidden = binders;
    $("gBinderBar").hidden = !binders; $("gBinderView").hidden = !binders;
    document.querySelectorAll("[data-gview]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.gview === G.view)));
    if (!quiet) render();
  }
  document.querySelector(".gviews").addEventListener("click", e => {
    const b = e.target.closest("[data-gview]");
    if (b && b.dataset.gview !== G.view) setView(b.dataset.gview);
  });

  // The Binders view: one binder at a time, a page at a time, showing only the cards for sale.
  // Pockets with nothing for sale look empty, whatever else the owner keeps there.
  const pick = (binderId, page) => { G.binderId = binderId; G.page = page; store.set("binderId", binderId); store.set("page", page); };
  function renderBinders() {
    const view = $("gBinderView"), found = GB.binders(G.cards);
    $("gBinderBar").hidden = !found.length;
    if (!found.length) {
      G.list = [];
      $("gCount").textContent = "";
      view.innerHTML = `<p class="empty-state">None of the cards for sale are in a binder right now.</p>`;
      return;
    }
    const b = found.find(x => x.id === G.binderId) || found[0];
    const isCase = b.kind === "case";
    const pages = isCase ? [] : GB.pages(b.id, G.cards);
    const page = isCase ? 0 : GB.pageNear(G.page, pages);
    if (b.id !== G.binderId || page !== G.page) pick(b.id, page);
    $("gBinder").innerHTML = found.map(x => `<option value="${esc(x.id)}"${x.id === b.id ? " selected" : ""}>${esc(x.name)} (${x.count})</option>`).join("");
    const n = b.count;
    $("gCount").textContent = `${n} card${n === 1 ? "" : "s"} for sale in this ${isCase ? "display case" : "binder"} · tap a card to see it full screen`;
    document.querySelector(".gpages").hidden = isCase;
    const color = esc(b.color || "#F2B705");
    if (isCase) {
      const by = SORTS["value-desc"];
      const list = G.list = GB.cardsIn(b.id, G.cards).sort((x, y) => by(x, y) || String(x.name || "").localeCompare(String(y.name || "")));
      view.innerHTML = `<div class="binder-page case-page" style="--bc:${color}"><div class="grid casegrid">${list.map((c, i) => `<button type="button" class="pocket" data-gi="${i}" aria-label="${esc(c.name || "Unnamed card")}">${tileFace(c)}</button>`).join("")}</div></div>`;
      return;
    }
    const list = G.list = GB.cardsIn(b.id, G.cards);
    const cells = GB.cells(b.id, page, G.cards);
    $("gPageLbl").textContent = `Page ${page}`;
    const at = pages.indexOf(page);
    document.querySelector('[data-gstep="-1"]').disabled = at <= 0;
    document.querySelector('[data-gstep="1"]').disabled = at >= pages.length - 1;
    $("gChips").innerHTML = pages.map(p => `<button class="pchip" type="button" data-gpage="${p}" aria-label="Page ${p}" aria-current="${p === page}">${p}</button>`).join("");
    view.innerHTML = `<div class="binder-page" style="--bc:${color}"><div class="grid" style="--cols:${GB.cols(cells.length)}">${cells.map((cell, k) => {
      const s = k + 1, c = cell[0];
      if (!c) return `<div class="pocket empty gempty"><span class="slotno">${s}</span></div>`;
      const copies = cell.length;
      return `<button type="button" class="pocket${copies > 1 ? " stack" : ""}" data-gi="${list.indexOf(c)}" aria-label="${esc(c.name || "Unnamed card")}, pocket ${s}${copies > 1 ? `, ${copies} copies` : ""}"><span class="slotno">${s}</span>${copies > 1 ? `<span class="stackn">×${copies}</span>` : ""}${tileFace(c)}</button>`;
    }).join("")}</div></div>`;
  }
  const tileFace = c => c.image ? `<img src="${esc(c.image)}" alt="" loading="lazy" draggable="false">` : `<span class="face"><span class="n">${esc(c.name || "Unnamed card")}</span></span>`;
  $("gBinderView").addEventListener("click", e => {
    const b = e.target.closest("[data-gi]");
    if (b) openViewer(+b.dataset.gi);
  });
  $("gBinder").addEventListener("change", e => { pick(e.target.value, 0); render(); });
  $("gBinderBar").addEventListener("click", e => {
    const step = e.target.closest("[data-gstep]"), chip = e.target.closest("[data-gpage]");
    if (chip) { pick(G.binderId, +chip.dataset.gpage); render(); }
    else if (step && !step.disabled) {
      const pages = GB.pages(G.binderId, G.cards), at = pages.indexOf(G.page) + +step.dataset.gstep;
      if (pages[at] != null) { pick(G.binderId, pages[at]); render(); }
    }
  });

  function render() {
    renderFilters();
    if (G.view === "binders") return renderBinders();
    const list = shownList();
    G.list = list;
    const n = G.cards.length;
    const narrowed = GF.count(G.filt) > 0;
    $("gCount").textContent = G.q.trim() || narrowed
      ? `${list.length} of ${n} card${n === 1 ? "" : "s"} match`
      : `${n} card${n === 1 ? "" : "s"} for sale · tap a card to see it full screen`;
    $("gGrid").innerHTML = list.length ? list.map((c, i) => `<button type="button" class="gcard" data-gi="${i}">
        <span class="pic">${c.image ? `<img src="${esc(c.image)}" alt="" loading="lazy" draggable="false">` : `<span class="face">No picture yet</span>`}</span>
        <span class="n">${esc(c.name || "Unnamed card")}</span>
        <span class="m">${esc([code(c), c.rarity].filter(Boolean).join(" · "))}</span>
        <span class="row"><span class="m">${esc(GF.shapeOf(c) || "")}</span><span class="v">${esc(money(c.value))}</span></span>
      </button>`).join("")
      : `<p class="empty-state">${n && narrowed ? `No cards match these filters. <button class="btn sm" type="button" data-gclear>Clear filters</button>` : n ? "No cards match. Try a Pokémon name, a set or a card number." : "Nothing is listed for sale right now. Check back soon!"}</p>`;
  }
  $("gQuery").addEventListener("input", e => { G.q = e.target.value; render(); });
  $("gSort").addEventListener("change", e => {
    G.sort = e.target.value;
    try { localStorage.setItem("guest.sort", G.sort); } catch (_) {}
    if (G.q) { G.q = ""; $("gQuery").value = ""; }
    render();
  });
  $("gGrid").addEventListener("click", e => {
    const b = e.target.closest("[data-gi]");
    if (b) openViewer(+b.dataset.gi);
  });
  document.addEventListener("keydown", e => {
    if (LB.open) return;
    if (e.key === "/" && G.me && G.view === "all" && document.activeElement?.tagName !== "INPUT") { e.preventDefault(); $("gQuery").focus(); }
  });

  // ---- full screen -----------------------------------------------------------------------
  const LB = { open: false, list: [], i: 0, last: -1, raf: 0, back: null };
  const back = window.BackClose.create(history, () => closeViewer(true));
  window.addEventListener("popstate", e => back.popstate(e.state));
  const track = () => $("lbTrack");
  function caption(c) {
    const lines = [
      [code(c), c.rarity].filter(Boolean).join(" · "),
      [c.setCode && c.set, year(c)].filter(Boolean).join(" · "),
      [GF.shapeOf(c), c.variant, c.language].filter(Boolean).join(" · "),
      c.artist ? `Illustrated by ${c.artist}` : "",
    ].filter(Boolean);
    const where = GB.placeText(c.place);
    return `<span class="n">${esc(c.name || "Unnamed card")}</span>${where ? `<span class="m loc">${esc(where)}</span>` : ""}${lines.map(l => `<span class="m">${esc(l)}</span>`).join("")}${c.value != null ? `<span class="v">${esc(money(c.value))}</span>` : ""}`;
  }
  /* again: redraw the open viewer with the latest list */
  function openViewer(i, again) {
    const list = G.list || [];
    if (!list.length) return;
    Object.assign(LB, { open: true, list, i, last: -1, back: again ? LB.back : document.activeElement });
    const n = list.length;
    const slides = list.map((c, k) => `<div class="lb-slide" role="group" aria-roledescription="slide" aria-label="${k + 1} of ${n}: ${esc(c.name || "Unnamed card")}">${c.image ? `<img data-src="${esc(c.image)}" alt="${esc(c.name || "Card")}" draggable="false">` : `<span class="lb-noimg">No picture yet</span>`}</div>`).join("");
    const thumbs = n > 1 ? `<div class="lb-strip" id="lbStrip">${list.map((c, k) => `<button type="button" class="lb-th" data-lbi="${k}" aria-label="Card ${k + 1}: ${esc(c.name || "Unnamed card")}">${c.image ? `<img src="${esc(c.image)}" alt="" loading="lazy" draggable="false">` : ""}</button>`).join("")}</div>` : "";
    $("lbRoot").innerHTML = `<div class="lb${again ? " again" : ""}" role="dialog" aria-modal="true" aria-label="Cards full screen">
      <div class="lb-top"><span class="lb-count" id="lbCount" aria-live="polite"></span>
        <div class="lb-acts"><button type="button" class="lb-btn" data-lb="close" aria-label="Close full screen">✕ Close</button></div></div>
      <div class="lb-stage">
        <div class="lb-track" id="lbTrack" tabindex="-1">${slides}</div>
        ${n > 1 ? `<button type="button" class="lb-nav prev" data-lb="prev" aria-label="Previous card">‹</button><button type="button" class="lb-nav next" data-lb="next" aria-label="Next card">›</button>` : ""}
      </div>
      <div class="lb-cap" id="lbCap"></div>
      ${thumbs}</div>`;
    document.documentElement.style.overflow = "hidden";
    back.sync(true);
    const tr = track();
    tr.addEventListener("scroll", () => { cancelAnimationFrame(LB.raf); LB.raf = requestAnimationFrame(sync); }, { passive: true });
    load(i);
    requestAnimationFrame(() => { tr.style.scrollBehavior = "auto"; tr.scrollLeft = i * tr.clientWidth; sync(true); });
    $("lbRoot").querySelector('[data-lb="close"]').focus({ preventScroll: true });
  }
  function load(i) {
    document.querySelectorAll("#lbTrack .lb-slide").forEach((s, k) => { const im = s.querySelector("img"); if (im && Math.abs(k - i) <= 2 && !im.getAttribute("src")) im.src = im.dataset.src; });
  }
  function sync(force) {
    const tr = track(); if (!tr || !LB.open) return;
    const n = LB.list.length, i = Math.min(n - 1, Math.max(0, Math.round(tr.scrollLeft / Math.max(1, tr.clientWidth))));
    if (i === LB.last && force !== true) return;
    LB.i = i; LB.last = i; load(i);
    $("lbCount").textContent = `${i + 1} / ${n}`;
    $("lbCap").innerHTML = caption(LB.list[i]);
    const pv = $("lbRoot").querySelector('[data-lb="prev"]'), nx = $("lbRoot").querySelector('[data-lb="next"]');
    if (pv) pv.disabled = i <= 0;
    if (nx) nx.disabled = i >= n - 1;
    const strip = $("lbStrip");
    if (strip) {
      strip.querySelectorAll(".lb-th").forEach((b, k) => b.setAttribute("aria-current", k === i));
      const th = strip.children[i];
      if (th) strip.scrollTo({ left: Math.max(0, th.offsetLeft - (strip.clientWidth - th.offsetWidth) / 2), behavior: force === true ? "auto" : "smooth" });
    }
  }
  function go(k) {
    const tr = track(); if (!tr) return;
    k = Math.min(LB.list.length - 1, Math.max(0, k)); load(k);
    const reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    tr.scrollTo({ left: k * tr.clientWidth, behavior: reduce ? "auto" : "smooth" });
  }
  /* fromBack: the phone's Back closed it, so its history entry is gone already */
  function closeViewer(fromBack) {
    if (!LB.open) return;
    LB.open = false;
    $("lbRoot").innerHTML = "";
    document.documentElement.style.overflow = "";
    if (fromBack !== true) back.sync(false);
    const shown = LB.list[LB.i], b = LB.back; LB.list = [];
    // In the Binders view, go back to the page of the last card shown.
    const toPage = G.view === "binders" ? GB.pageAfterClose(shown, G.page) : null;
    if (toPage !== null) { pick(G.binderId, toPage); render(); }
    // Leave the grid at the card the guest stopped on (a pocket's first card when copies share it).
    const i = G.view === "binders" ? GB.tileIndex(G.list, shown) : G.list.findIndex(c => c.id === shown?.id);
    const tile = i >= 0 ? document.querySelector(`#${G.view === "binders" ? "gBinderView" : "gGrid"} [data-gi="${i}"]`) : null;
    if (tile) { tile.scrollIntoView({ block: "nearest" }); try { tile.focus({ preventScroll: true }); } catch (_) {} }
    else if (b && document.contains(b)) try { b.focus({ preventScroll: true }); } catch (_) {}
  }
  $("lbRoot").addEventListener("click", e => {
    const a = e.target.closest("[data-lb]");
    if (a) {
      const k = a.dataset.lb;
      if (k === "close") return closeViewer();
      if (k === "prev") return go(LB.i - 1);
      if (k === "next") return go(LB.i + 1);
    }
    const th = e.target.closest("[data-lbi]");
    if (th) go(+th.dataset.lbi);
  });
  $("lbRoot").addEventListener("contextmenu", e => { if (e.target.closest(".lb-slide img")) e.preventDefault(); });
  document.addEventListener("keydown", e => {
    if (!LB.open) return;
    if (e.key === "Escape") { e.preventDefault(); closeViewer(); }
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); go(LB.i + (e.key === "ArrowLeft" ? -1 : 1)); }
    else if (e.key === "Home" || e.key === "End") { e.preventDefault(); go(e.key === "Home" ? 0 : LB.list.length - 1); }
  });
  window.addEventListener("resize", () => { if (!LB.open) return; const tr = track(); if (tr) { tr.style.scrollBehavior = "auto"; tr.scrollLeft = LB.i * tr.clientWidth; } });

  boot();
})();
