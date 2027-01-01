/*
 * Storage for the ledger page. The page was first built as a claude.ai artifact, which
 * gets its database, photo storage and downloads from `window.claude.use(...)`. This file
 * provides the same three things backed by this app's own server, so the page itself
 * barely changed:
 *
 *   db         collection(name).onSnapshot / .doc(id).set, doc(path).update / .delete / .onSnapshot,
 *              trade(body) / undoTrade(id) for a trade with a dealer, all its cards at once,
 *              deleteBinder(id, cards) to delete a binder with its cards
 *   assets     upload(blob) -> {id}, delete(id); photos are served at blob/<id>
 *   downloads  save({filename, data}) saves a file in the browser
 *
 * The live-update stream opens first and the ledger loads after it, so nothing saved during a load is missed.
 * Every URL is relative, so the app works at the site root or under a path like /binder/.
 */
(() => {
  "use strict";

  /** Errors carry a `code` the page already understands (quota_exceeded, invalid_argument…). */
  const fail = (code, message) => Object.assign(new Error(message || code), { code });

  /** Signed out (the session ended or the password changed): go to the sign-in page, unless the page
      cancels "binder:signedout" to finish something first (a running CSV import), and goes there itself. */
  function signIn() {
    if (typeof CustomEvent === "function" && typeof window.dispatchEvent === "function"
      && window.dispatchEvent(new CustomEvent("binder:signedout", { cancelable: true })) === false) return;
    location.assign("login.html");
  }

  async function call(method, url, body, type) {
    let res;
    try {
      res = await fetch(url, {
        method,
        credentials: "same-origin",
        headers: body === undefined ? {} : { "Content-Type": type || "application/json" },
        body: body === undefined ? undefined : type ? body : JSON.stringify(body),
      });
    } catch (e) {
      throw fail("unavailable", "Couldn't reach the server");
    }
    if (res.status === 401) { signIn(); throw fail("not_granted", "Please sign in"); }
    if (!res.ok) {
      let info = {};
      try { info = await res.json(); } catch (_) {}
      const code = info.code || (res.status === 413 ? "too_large" : res.status === 429 ? "rate_limited" : res.status >= 500 ? "unavailable" : "invalid_argument");
      const ra = Number(res.headers.get("Retry-After"));
      // Other scalar fields of the answer (like a binder's card count) ride along on the error.
      const extra = Object.fromEntries(Object.entries(info).filter(([k, v]) => k !== "error" && k !== "code" && (v === null || ["string", "number", "boolean"].includes(typeof v))));
      throw Object.assign(fail(code, info.error || res.statusText), extra, ra > 0 ? { retryAfter: ra } : {});
    }
    return res.status === 204 ? null : res.json();
  }

  // ---- database ------------------------------------------------------------------
  const COLS = ["binders", "cards", "settings"];
  const cache = { binders: new Map(), cards: new Map(), settings: new Map() };
  const watchers = { binders: new Set(), cards: new Set(), settings: new Set() };
  const docWatchers = new Map(); // "settings/main" -> Set

  const colSnap = col => ({ docs: [...cache[col].entries()].map(([id, d]) => ({ id, data: () => ({ ...d }) })) });
  const docSnap = (col, id) => { const d = cache[col].get(id); return { id, exists: !!d, data: () => (d ? { ...d } : undefined) }; };
  /* Each watcher hears every change even if one before it fails; the failure is reported like any page error. */
  function tell(fn, snap) {
    try { fn(snap); }
    catch (e) { if (typeof window.reportError === "function") window.reportError(e); else setTimeout(() => { throw e; }); }
  }
  function notify(col, id) {
    for (const fn of watchers[col]) tell(fn, colSnap(col));
    const set = docWatchers.get(col + "/" + id);
    if (set) for (const fn of set) tell(fn, docSnap(col, id));
  }
  function notifyAll() {
    for (const col of COLS) {
      for (const fn of watchers[col]) tell(fn, colSnap(col));
      for (const [key, set] of docWatchers) if (key.startsWith(col + "/")) for (const fn of set) tell(fn, docSnap(col, key.slice(col.length + 1)));
    }
  }
  function apply(col, id, doc) {
    if (doc) { const { id: _id, ...rest } = doc; cache[col].set(id, rest); } else cache[col].delete(id);
    notify(col, id);
  }

  async function loadAll() {
    const all = await call("GET", "api/data");
    for (const col of COLS) { cache[col].clear(); for (const { id, ...d } of all[col] || []) cache[col].set(id, d); }
    notifyAll();
  }

  /*
   * Stream changes that arrive while a load is in flight are held and applied after it, in order, so an
   * older snapshot never overwrites them. A reset (restore) among them loads again.
   */
  let held = null, loading = null;
  function handle(e) {
    if (e.type === "change") apply(e.change.collection, e.change.id, e.change.doc);
    else if (e.type === "reset") reload().catch(() => {});
    // an open trade saved, recorded or discarded on another device: {id, trade: view | null}
    else if (e.type === "openTrade") window.dispatchEvent(new CustomEvent("binder:opentrade", { detail: e }));
  }
  /**
   * One load at a time. `fresh` (a load that must start after now) waits for the one in flight, then
   * loads again; every fresh caller waiting on the same load shares that one follow-up.
   */
  let next = null;
  function reload(fresh) {
    if (loading) return fresh ? (next ??= loading.catch(() => {}).then(() => { next = null; return reload(); })) : loading;
    return (loading = (async () => {
      held = [];
      try { await loadAll(); }
      finally {
        const queue = held; held = null; loading = null;
        for (const e of queue) { if (e.type === "reset") { reload().catch(() => {}); break; } handle(e); }
      }
    })());
  }

  /* A stream that hasn't said hello or failed by then (a proxy holding it back) mustn't keep the ledger from loading; a later hello loads again. */
  const FIRST_WAIT_MS = 5000;

  /**
   * Live updates from other tabs and devices. `onFirst` runs once, at the first hello or the first
   * error (a blocked stream mustn't stop the page loading); on a later hello, reload in case anything
   * was missed. Returns close(), which ends the stream for good.
   */
  function connect(onFirst) {
    let es, closed = false, firstTimer = null;
    const first = () => { clearTimeout(firstTimer); firstTimer = null; if (onFirst) { const f = onFirst; onFirst = null; f(); return true; } return false; };
    const open = () => {
      if (closed) return;
      es = new EventSource("api/events");
      es.addEventListener("hello", () => {
        if (!first()) { reload(true).catch(() => {}); window.dispatchEvent(new CustomEvent("binder:reconnected")); }
        setOnline(true);
      });
      es.onmessage = m => {
        let e; try { e = JSON.parse(m.data); } catch (_) { return; }
        // open trades don't touch the cache, so they never wait
        if (held && e.type !== "openTrade") held.push(e); else handle(e);
      };
      es.onerror = () => {
        if (closed) return;
        first();
        setOnline(false);
        // A signed-out stream fails for good; check once whether that's why. Only the monthly traffic limit
        // (which says so in X-Traffic-Limit) waits a minute: it isn't over in seconds, and every refusal uses a
        // little billed traffic. Anything else, an ordinary limit or a restarting server too, is soon over.
        if (es.readyState === EventSource.CLOSED) { fetch("api/data", { method: "HEAD" }).then(r => { if (r.status === 401) signIn(); else setTimeout(open, r.headers.get("X-Traffic-Limit") ? 60000 : 3000); }, () => setTimeout(open, 3000)); }
      };
    };
    open();
    if (onFirst) firstTimer = setTimeout(first, FIRST_WAIT_MS);
    return () => { clearTimeout(firstTimer); firstTimer = null; closed = true; es?.close(); setOnline(true); };
  }

  let offlineEl = null;
  function setOnline(on) {
    if (on) { offlineEl?.remove(); offlineEl = null; return; }
    if (offlineEl) return;
    offlineEl = document.createElement("div");
    offlineEl.className = "offline";
    offlineEl.setAttribute("role", "status");
    offlineEl.textContent = "Reconnecting… changes you make now may not save.";
    document.body.appendChild(offlineEl);
  }

  const parsePath = p => { const [col, id] = String(p).split("/"); if (!COLS.includes(col) || !id) throw fail("invalid_argument", "Bad path " + p); return [col, id]; };
  const docRef = (col, id) => ({
    id,
    async set(data) { const d = await call("PUT", `api/docs/${col}/${encodeURIComponent(id)}`, data); apply(col, id, d); },
    async update(patch) { const d = await call("PATCH", `api/docs/${col}/${encodeURIComponent(id)}`, patch); apply(col, id, d); },
    /* A card's price entries to add, update and remove by id, and other fields to change with them (src/domain/cards/price-entries.ts). */
    async prices(ops) { const d = await call("POST", `api/cards/${encodeURIComponent(id)}/prices`, ops); apply(col, id, d); },
    async delete() { await call("DELETE", `api/docs/${col}/${encodeURIComponent(id)}`); apply(col, id, null); },
    onSnapshot(fn) {
      const key = col + "/" + id; if (!docWatchers.has(key)) docWatchers.set(key, new Set());
      docWatchers.get(key).add(fn); fn(docSnap(col, id));
      return () => docWatchers.get(key)?.delete(fn);
    },
  });
  /** A trade recorded or undone all at once (POST and DELETE api/trades): the cards it changed and deleted. */
  const traded = r => { for (const { id, ...d } of r.cards || []) apply("cards", id, d); for (const id of r.deleted || []) apply("cards", id, null); };
  const db = {
    async trade(body) { traded(await call("POST", "api/trades", body)); },
    // A binder deleted with its cards (the page says how many it holds; the server refuses if that changed).
    async deleteBinder(id, cards) { const r = await call("POST", `api/binders/${encodeURIComponent(id)}/delete`, { cards }); for (const cid of r.deleted || []) apply("cards", cid, null); apply("binders", id, null); return r; },
    async undoTrade(id) { traded(await call("DELETE", `api/trades/${encodeURIComponent(id)}`)); },
    collection(col) {
      if (!COLS.includes(col)) throw fail("invalid_argument", "Unknown collection " + col);
      return {
        doc: id => docRef(col, id),
        onSnapshot(fn) { watchers[col].add(fn); fn(colSnap(col)); return () => watchers[col].delete(fn); },
      };
    },
    doc: p => docRef(...parsePath(p)),
  };

  // ---- photos --------------------------------------------------------------------
  const assets = {
    async upload(blob) {
      const r = await call("POST", "api/assets", blob, blob.type || "application/octet-stream");
      return { id: r.id };
    },
    async delete(id) { await call("DELETE", "api/assets/" + encodeURIComponent(id)); },
  };

  // ---- downloads -----------------------------------------------------------------
  const downloads = {
    async save({ filename, data, type }) {
      const blob = data instanceof Blob ? data : new Blob([data], { type: type || (/\.csv$/i.test(filename) ? "text/csv;charset=utf-8" : "application/octet-stream") });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = filename; a.style.display = "none";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    },
  };

  // ---- backups -------------------------------------------------------------------
  const backup = {
    /** Everything, photos included, as one JSON file. */
    download() { location.assign("api/backup"); },
    async restore(file) {
      const r = await call("POST", "api/restore", await file.text(), "application/json");
      await reload(true);
      return r;
    },
  };

  // The database is ready once the first load succeeds; if the server can't be reached the
  // page shows its "saving isn't available" banner instead of an empty ledger.
  let ready = null;
  function start() {
    return (ready ??= new Promise(resolve => { const close = connect(() => resolve(close)); })
      .then(close => reload().then(() => db, e => { close(); console.error(e); return null; })));
  }

  window.claude = {
    use(name) {
      if (name === "db") return start();
      if (name === "assets") return start().then(d => (d ? assets : null));
      if (name === "downloads") return Promise.resolve(downloads);
      return Promise.resolve(null);
    },
  };
  window.ledgerBackup = backup;
  /** Plain API calls (automatic pricing, sign-out), with the same error handling as the database. */
  window.ledgerApi = { call: (method, url, body, type) => call(method, url, body, type) };
})();
