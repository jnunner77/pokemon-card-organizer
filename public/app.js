(() => {
"use strict";
const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const rid = () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g,"").slice(0,16) : Math.random().toString(36).slice(2,14));
const today = () => new Date().toLocaleDateString("en-CA");
const nowISO = () => new Date().toISOString();
const store = { get(k,d){ try{ const v = localStorage.getItem("bl:"+k); return v==null?d:JSON.parse(v);}catch(e){return d;} }, set(k,v){ try{ localStorage.setItem("bl:"+k, JSON.stringify(v)); }catch(e){} } };

const BINDER_COLORS = ["#F2B705","#D8432F","#2F6FD8","#2E9B5E","#7B4BC9","#2A2F36","#E07A1F","#D14C8A"];
const POCKETS = {4:{cols:2}, 9:{cols:3}, 12:{cols:4}, 16:{cols:4}};
const STATUSES = [["binder","In binder"],["listed","Listed for sale"],["grading","Out for grading"],["sold","Sold"],["traded","Traded"]];
const PTYPES = [["market","Market price"],["comp","Sold comp"],["paid","I paid"],["listed","My listing"],["mysale","I sold it"]];
const RARITIES = ["Common","Uncommon","Rare","Holo Rare","Double Rare","Ultra Rare","Illustration Rare","Special Illustration Rare","Hyper Rare","Mega Hyper Rare","ACE SPEC Rare","Shiny Rare","Secret Rare","Promo","Other"];
const CONDITIONS = ["Near Mint","Lightly Played","Moderately Played","Heavily Played","Damaged"];
const GRADERS = ["Raw","PSA","CGC","BGS","TAG","ACE"];
/* who the card belongs to; blank until someone sets it */
const OWNERS = [["","Not set"],["Megan","Megan"],["Justin","Justin"],["Maiya","Maiya"],["Both","Both"]];
const LANGS = ["English","Japanese","Korean","Chinese (Traditional)","Chinese (Simplified)","Other"];

const S = {
  db:null, assets:null, rounding:window.BinderGuestPrice.DEFAULT_ROUNDING, gpEach:null, downloads:null, mode:"loading",
  binders:[], cards:[], settings:{usdToCad:1.37},
  binderId: null, page: 1, view: store.get("view","pages") === "list" ? "list" : "pages",
  q:"", scope: store.get("scope","binder"), sort: store.get("sort",{k:"loc",d:1}),
  filt: {...window.BinderFilter.EMPTY, ...store.get("filt",{})}, filtOpen: store.get("filtOpen",false),
  sel:null, draft:null, dirty:false, editPrice:null, confirm:null,
  pick:null, pickConfirm:false, kb:null, shown:[], found:null,
  me:null, meFailed:false,
  caseSort: store.get("caseSort","value"),
  binderSort: store.get("binderSort","added"),
  recentBinders: (r => Array.isArray(r) ? r : [])(store.get("recentBinders",[]))
};

/* ---------- money ---------- */
const fmtCAD = new Intl.NumberFormat("en-CA",{style:"currency",currency:"CAD"});
const fmtUSD = new Intl.NumberFormat("en-CA",{style:"currency",currency:"USD"});
const money = (n, cur="CAD") => n==null || isNaN(n) ? "—" : (cur==="USD" ? "US" + fmtUSD.format(n).replace("US","") : fmtCAD.format(n));
const toCAD = p => p.currency === "USD" ? p.amount * (Number(S.settings.usdToCad)||1) : p.amount;
const byDateDesc = (a,b) => (b.date||"").localeCompare(a.date||"") || (b.at||"").localeCompare(a.at||"");
const prices = c => Array.isArray(c.prices) ? c.prices.slice().sort(byDateDesc) : [];
const latestOf = (c, types) => prices(c).find(p => types.includes(p.type) && typeof p.amount === "number");
/* a card's value: its latest market price or sold comp; automatic (near-mint) prices adjusted for its condition, unless Settings turns that off (condition.js) */
const valueOf = c => { const p = latestOf(c, ["comp","market"]); return p ? toCAD({...p, amount:window.BinderCondition.adjust(c, p, S.settings)}) : null; };
const paidOf = c => { const p = latestOf(c, ["paid"]); return p ? toCAD(p) : null; };
const soldOf = c => { const p = latestOf(c, ["mysale"]); return p ? toCAD(p) : null; };
const held = c => !["sold","traded"].includes(c.status);
/* a placeholder holds its pocket for a card not owned yet: priced, but not counted or sold */
const owned = c => held(c) && !c.placeholder && c.watchlist!==true;
/* price watches (watch.js): a card only on the watchlist isn't in the collection, so it's left out of its lists and totals */
const W = window.BinderWatch;
const ledgerCards = () => S.cards.filter(c => !W.onWatchlist(c));
/* the cards that are in the collection and not only on the Sales view */
const binderCards = () => window.BinderSales.withoutSales(ledgerCards(), saleInfo);
const watchList = () => W.list(S.cards, valueOf);
/* sale record: quick sells store a snapshot; cards sold through the price log are worked out on the fly. Paid beats market as the cost basis. */
function costBasis(c){ const pd = paidOf(c); if(pd!=null) return {cost:pd, basis:"paid"}; const v = valueOf(c); if(v!=null) return {cost:v, basis:"market"}; return {cost:null, basis:"none"}; }
function saleInfo(c){
  if(c.sale && typeof c.sale.soldCAD === "number") return {...c.sale, quick:true};
  const sd = soldOf(c); if(sd==null) return null;
  const p = latestOf(c,["mysale"]), cb = costBasis(c);
  return {soldCAD:sd, amount:p.amount, currency:p.currency, date:p.date, where:p.where, at:p.at, cost:cb.cost, basis:cb.basis, profit: cb.cost!=null ? Math.round((sd-cb.cost)*100)/100 : null, from:c.sale?.from || null, quick:false};
}
/* a sold or traded card with a sale: it is on the Sales view, in no binder */
const onSalesTab = c => window.BinderSales.onSalesTab(c, saleInfo(c));
const salesList = () => S.cards.map(c=>({c, s:saleInfo(c)})).filter(x=>x.s).sort((a,b)=>(b.s.date||"").localeCompare(a.s.date||"") || (b.s.at||"").localeCompare(a.s.at||""));
function salesTotals(){ const l = salesList(); return {n:l.length, rev:l.reduce((t,x)=>t+x.s.soldCAD,0), cost:l.reduce((t,x)=>t+(x.s.cost??0),0), profit:l.reduce((t,x)=>t+(x.s.profit??0),0), nobasis:l.filter(x=>x.s.profit==null).length}; }
const signed = n => n==null ? "—" : (n>=0?"+":"−") + money(Math.abs(n));
const BASIS_LABEL = {paid:"vs paid", market:"vs market", none:"no cost"};

/* ---------- lookups ---------- */
const binderById = id => S.binders.find(b => b.id === id);
const sortedBinders = () => S.binders.slice().sort((a,b)=>(a.order??0)-(b.order??0) || (a.name||"").localeCompare(b.name||""));
/* the views that aren't a binder: loose cards, sales and the watchlist */
const isSpecial = id => id === "__loose" || id === "__sales" || id === "__watch";
const curBinder = () => isSpecial(S.binderId) ? null : binderById(S.binderId);
const cardsIn = id => S.cards.filter(c => c.binderId === id);
const looseCards = () => S.cards.filter(c => (!c.binderId || !binderById(c.binderId)) && !onSalesTab(c) && !W.onWatchlist(c));
/* a display case (like the one taken to card shows) holds cards with no pages or pockets */
const isCase = b => b?.kind === "case";
/* a pocket holds copies of one card (BinderStack): stackAt is all of them, top copy first; cardAt is the top copy */
const stackAt = (bid, page, slot) => !page || !slot || isCase(binderById(bid)) ? [] : S.cards.filter(c => c.binderId===bid && c.page===page && c.slot===slot).sort(window.BinderStack.order);
const cardAt = (bid, page, slot) => stackAt(bid, page, slot)[0];
/* whether the card may be in that pocket: it's empty, or holds only copies of the card */
const fitsIn = (bid, page, slot, card) => window.BinderStack.fits(stackAt(bid, page, slot), card);
const pocketsOf = b => POCKETS[b?.pockets] ? b.pockets : 9;
const maxPage = bid => Math.max(1, ...cardsIn(bid).map(c => c.page||1));
const locText = c => { const b = binderById(c.binderId); return W.onWatchlist(c) && !b ? "On your watchlist" : !b ? "Not in a binder" : isCase(b) ? b.name : `${b.name} · Page ${c.page} · Pocket ${c.slot}`; };
const locShort = c => { const b = binderById(c.binderId); return W.onWatchlist(c) && !b ? "Watchlist" : !b ? "Loose" : isCase(b) ? b.name : `${b.name.replace(/^Binder\s*/i,"B")} · p${c.page} · #${c.slot}`; };
const metaLine = c => window.BinderSealed.isSealed(c) ? [c.set, window.BinderSealed.typeLabel(c.sealedType)].filter(Boolean).join(" · ") : [c.setCode || c.set, c.number].filter(Boolean).join(" ");
/* the card Find just took you to: highlighted for a few seconds */
const isFound = id => !!S.found && S.found.id===id && Date.now() < S.found.until;
const isInline = id => typeof id==="string" && id.startsWith("data:");
const imgURL = id => !id ? "" : isInline(id) ? id : "blob/" + encodeURIComponent(id);
/* the picture to show: the official high-resolution image when there is one, unless the person picked their own photo */
const shown = c => (c.officialImageId && (c.imagePref !== "photo" || !c.imageId)) ? c.officialImageId : c.imageId;
async function delAsset(id){ if(!id || isInline(id) || !S.assets) return; return S.assets.delete(id); }
/* Deletes many photos at the server's pace (each delete counts towards its limits); one that fails is only logged. */
async function dropImages(ids){
  const list = [...new Set(ids)].filter(id => id && !isInline(id));
  if(!S.assets || !list.length) return;
  const { failed } = await window.BinderBulk.run(list, delAsset);
  if(failed.length) console.error(failed[0].error);
}
function firstFree(bid){
  const b = binderById(bid); if(!b) return null; if(isCase(b)) return {page:null, slot:null};
  const n = pocketsOf(b);
  for(let p=1;p<=maxPage(bid)+1;p++) for(let s=1;s<=n;s++) if(!cardAt(bid,p,s)) return {page:p, slot:s};
  return {page:maxPage(bid)+1, slot:1};
}

/* ---------- toast ---------- */
let toastT;
/* action: {label, run, dialog?}. dialog: running it shows a dialog of its own (bulkRun), which would replace
   one already open and lose what's typed in it: the toast asks to close that one first, and stays meanwhile. */
function toast(msg, action){
  const r = $("#toastRoot"); clearTimeout(toastT);
  const waits = () => !!action?.dialog && !!$("#modalRoot").innerHTML;
  r.innerHTML = `<div class="toast" role="status">${esc(msg)}${action?`<button class="toastbtn" type="button">${esc(action.label)}</button>`:""}</div>`;
  if(action) r.querySelector(".toastbtn").onclick = () => {
    if(waits()) return toast("Close the open dialog first", action);
    clearTimeout(toastT); r.innerHTML = ""; action.run();
  };
  let held = false;
  const expire = () => {
    if(waits()){ held = true; toastT = setTimeout(expire, 500); }
    else if(held){ held = false; toastT = setTimeout(expire, 12000); } // the full time again once it's closed
    else r.innerHTML = "";
  };
  toastT = setTimeout(expire, action ? 12000 : 2600);
}
function clearToast(){ clearTimeout(toastT); $("#toastRoot").innerHTML = ""; }
function writeErr(e){
  const code = e && e.code;
  if(code==="quota_exceeded") return toast("The ledger is full. Delete some cards to add more.");
  if(code==="invalid_argument") return toast(`That change wasn't saved${e.message?`: ${e.message}`:"."}`);
  if(code==="forbidden") return toast(e.message || "You have view-only access.");
  if(code==="conflict") return toast(e.message || "That pocket holds a different card.");
  if(code==="revoked"||code==="not_granted") return toast("Saving isn't available in this view.");
  toast("Couldn't save. Check your connection and try again.");
  console.error(e);
}
async function guard(fn){ if(!S.db){ toast("Saving isn't available in this view."); return false; } try{ await fn(); return true; }catch(e){ writeErr(e); return false; } }

/* ---------- rendering ---------- */
/* Each part on its own: one that fails is reported (and shown in red) while the rest still draw. */
function render(){
  for(const part of [renderBanner, renderTabs, renderStats, renderMain, renderDrawer, renderPricing, renderSelling, ()=>{ if(TB.open) renderTable(); }]){
    try{ part(); }
    catch(e){ if(typeof window.reportError==="function") window.reportError(e); else console.error(e); }
  }
}
function renderBanner(){
  const el = $("#banner");
  let h = "";
  if(S.mode==="loading") h = `<div class="banner">Opening your binders…</div>`;
  else if(S.mode==="nodb") h = `<div class="banner" data-kind="warn">Can't reach the ledger's server, so nothing you enter here will be kept. Check your connection and reload the page.</div>`;
  else if(S.me?.user?.role==="viewer") h = `<div class="banner">You have view-only access. Ask an administrator if you need to make changes.</div>`;
  else if(S.meFailed) h = `<div class="banner" data-kind="warn">Couldn't check what your account may change, so the editing buttons are hidden for now. Trying again…</div>`;
  h += pageErrorsHTML() + runProblemHTML() + problemsHTML();
  // Only when it changed, so the log keeps its scroll position while the page re-renders.
  if(el.dataset.html === h) return;
  el.innerHTML = h; el.dataset.html = h;
  scrollRunLog(el);
}

/* ---------- every warning and error in the app (administrators), and errors in this page ---------- */
const isAdmin = () => S.me?.user?.role==="admin";
const PB = {feed:null, busy:false, all:null, timer:0};
function problemsHTML(){
  if(!isAdmin() || S.mode!=="ready") return "";
  return window.BinderProblems.banner(PB.feed, {logsHref:"admin.html#logs"});
}
function renderProblemsPill(){
  const b = $("#btnProblems"); if(!b) return;
  const p = isAdmin() ? window.BinderProblems.pill(PB.feed) : null;
  b.hidden = !p;
  if(p){ b.dataset.kind = p.kind; b.title = p.title; b.querySelector("span").textContent = p.label; }
}
async function loadProblems(){
  if(!isAdmin() || PB.busy || !window.ledgerApi) return;
  PB.busy = true;
  try{ PB.feed = await window.ledgerApi.call("GET","api/admin/problems"); }
  catch(e){ console.warn("Couldn't load the problems", e); }
  finally{ PB.busy = false; renderBanner(); renderProblemsPill(); if($("#pbCard")) renderProblemsList(); }
}
/* Every minute while the page is open (and as soon as it's looked at again). */
function watchProblems(){
  if(!isAdmin() || PB.timer) return;
  loadProblems();
  PB.timer = setInterval(()=>{ if(document.visibilityState==="visible") loadProblems(); }, 60_000);
  document.addEventListener("visibilitychange", ()=>{ if(document.visibilityState==="visible") loadProblems(); });
}
function problemsModal(){
  PB.all = null;
  $("#modalRoot").innerHTML = `<div class="modal" data-mclose><div class="mcard" id="pbCard" role="dialog" aria-modal="true" aria-labelledby="pbTitle">
    <h2 id="pbTitle">Problems</h2>
    <p class="lead">Everything that failed or warned anywhere in the binder (the server, price sites, backups, sign-in, and errors in the pages themselves), repeats grouped.</p>
    <label class="phswitch" style="margin:0 0 10px"><input type="checkbox" id="pbAll"><span>Include the ones already marked as seen (the last two weeks)</span></label>
    <div id="pbList"></div>
    <div class="mfoot"><a class="btn ghost" href="admin.html#logs">Open the Logs page</a><button class="btn" type="button" data-probs="copy">Copy</button><button class="btn primary" type="button" data-probs="seen">Mark as seen</button><button class="btn" type="button" data-mclose>Close</button></div>
  </div></div>`;
  $("#pbAll").onchange = async e => {
    if(!e.target.checked){ PB.all = null; return renderProblemsList(); }
    try{ PB.all = await window.ledgerApi.call("GET","api/admin/problems?all=1"); }catch(err){ toast(err?.message||"Couldn't load them."); }
    renderProblemsList();
  };
  renderProblemsList();
}
function renderProblemsList(){ const l=$("#pbList"); if(l) l.innerHTML = window.BinderProblems.list(PB.all || PB.feed); }
async function problemsAction(act){
  if(act==="all") return problemsModal();
  if(act==="copy"){
    try{ await navigator.clipboard.writeText(window.BinderProblems.text(PB.all || PB.feed)); toast("Copied"); }catch(_){ toast("Couldn't copy: open the Logs page instead."); }
    return;
  }
  if(act==="seen"){
    try{ PB.feed = await window.ledgerApi.call("POST","api/admin/problems/seen", {upTo: PB.feed?.latest || undefined}); PB.all = null; toast("Marked as seen"); }
    catch(e){ toast(e?.message||"That didn't work. Try again."); }
    renderBanner(); renderProblemsPill(); if($("#pbCard")) renderProblemsList();
  }
}
/* Errors in this page: shown in red at the top (and logged on the server, where they join the problems). */
const PAGE_ERRORS = [];
function pageErrorsHTML(){
  if(!PAGE_ERRORS.length) return "";
  const last = PAGE_ERRORS[PAGE_ERRORS.length-1];
  return `<section class="probs" data-kind="bad" role="alert"><div class="probs-head"><svg class="probs-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v6"/><path d="M12 16.5h.01"/></svg><h2>Something went wrong in this page${PAGE_ERRORS.length>1?` (${PAGE_ERRORS.length} times)`:""}</h2></div>
    <p>${esc(last)}</p><p class="hint">It was logged for the administrator. What you saved before is safe; reloading the page usually clears it.</p>
    <div class="links"><button class="btn sm primary" type="button" data-pageerr="reload">Reload the page</button><button class="btn sm ghost" type="button" data-pageerr="dismiss">Dismiss</button></div></section>`;
}
window.BinderProblems.catcher(window, {
  page: "binder",
  send: r => window.ledgerApi?.call("POST","api/client-error", r),
  show: m => { PAGE_ERRORS.push(m); try{ renderBanner(); }catch(_){ toast("Something went wrong in this page: "+m); } },
});

/* ---------- a price update that was interrupted, stalled or failed: a red banner with its log ---------- */
const canEdit = () => window.BinderAccess.canEdit(S.me);
/* A backstop for anything that would open an editing dialog: view-only people are told why instead. */
const mayEdit = () => canEdit() || (toast(window.BinderAccess.refusal(S.me)), false);
/* The server said who is asking: drawn again for what they may do (and an open card redrawn, unless
   that would throw away what was typed). */
function setAccount(me){
  const could = canEdit(); S.me = me; S.meFailed = false;
  if(!canEdit()){ S.swap = null; S.pickConfirm = false; if(S.view==="arrange"){ S.view = "pages"; ARR = null; } }
  const redraw = could!==canEdit() && S.sel && S.sel!=="__new" && !unsaved();
  render();
  if(redraw) renderDrawer(true);
}
/* Who is asking, asked again until the server answers: until then nobody is offered changes. */
function askAccount(tries = 0){
  window.ledgerApi?.call("GET","api/auth/me").then(r => { S.meFailed = false; setAccount(r); watchProblems(); trStart(); }, e => {
    if(e?.code==="not_granted") return;
    if(!S.me){ S.meFailed = true; renderBanner(); }
    setTimeout(() => askAccount(tries+1), window.BinderAccess.retryIn(tries, e?.retryAfter));
  });
}
const RL = {key:"", log:null, at:0, busy:false};
function runProblemHTML(){
  const p = pricingStatus().problem;
  if(!p || S.mode!=="ready") return "";
  if(canEdit()) loadRunLog();
  return window.BinderRunLog.banner(p, {running:!!pricingStatus().running, canEdit:canEdit(), log: canEdit() ? RL.log : undefined});
}
/* The log of the update with the problem; again when the problem changes, and every half minute while it's still running. */
function loadRunLog(force){
  const k = window.BinderRunLog.key(pricingStatus().problem);
  const stale = k!==RL.key || force || (pricingStatus().running && Date.now()-RL.at > 30_000);
  if(!stale || RL.busy || !window.ledgerApi) return;
  if(k!==RL.key) RL.log = null;
  RL.key = k; RL.at = Date.now(); RL.busy = true;
  window.ledgerApi.call("GET","api/pricing/log").then(r=>{ RL.log = {entries:r.entries||[]}; }, e=>{ RL.log = {error:e?.message||"the server didn't answer"}; })
    .finally(()=>{ RL.busy = false; renderBanner(); const sp=$("#sPricing"); if(sp){ sp.outerHTML = pricingSettingsHTML(); scrollRunLog($("#sPricing")); } });
}
function scrollRunLog(el){ el?.querySelectorAll(".runlog").forEach(pre=>{ pre.scrollTop = pre.scrollHeight; }); }
async function runProblemAction(act, btn){
  const p = pricingStatus().problem;
  if(act==="copy"){
    const txt = window.BinderRunLog.text(p, RL.log?.entries || []);
    try{ await navigator.clipboard.writeText(txt); toast("Log copied"); }
    catch(_){ const w = window.open("", "_blank"); if(w){ w.document.body.innerHTML = "<pre></pre>"; w.document.querySelector("pre").textContent = txt; } else toast("Couldn't copy the log."); }
    return;
  }
  if(btn) btn.disabled = true;
  const call = {stop:"api/pricing/stop", run:"api/pricing/run", dismiss:"api/pricing/dismiss"}[act];
  try{
    await window.ledgerApi.call("POST", call);
    toast(act==="stop" ? "Update stopped. Start it again when you're ready." : act==="run" ? "Updating every card's price again. This takes a few minutes." : "Dismissed");
  }catch(e){ toast(e?.message || "That didn't work. Try again."); if(btn) btn.disabled = false; }
}
/* what each binder holds, and the binders in the order chosen in the binder list (public/binderlist.js) */
const binderStats = () => window.BinderList.summarise(S.cards, {held, owned, valueOf});
const orderedBinders = () => window.BinderList.ordered(S.binders, S.binderSort, S.binderSort==="cards" || S.binderSort==="value" ? binderStats() : new Map());
const binderSwatch = b => `<span class="bsw${isCase(b)?" case":""}" style="--bc:${esc(b.color||BINDER_COLORS[0])}"></span>`;
/* The bar over the sheet: the open binder (it opens the list), the previous and next binder, the views
   that aren't a binder, and + New binder. */
function renderTabs(){
  const nav = $("#tabs"), had = nav.contains(document.activeElement) ? document.activeElement.id : "";
  const open = curBinder();
  let h = "";
  if(S.binders.length){
    const near = window.BinderList.neighbours(orderedBinders(), open?.id);
    const step = (id, to, which, sign) => {
      const n = to && binderById(to), label = n ? `${which} binder: ${n.name}` : `${which} binder`;
      return `<button class="btn bbar-step" type="button" id="${id}" ${n?`data-binder="${esc(n.id)}"`:"disabled"} aria-label="${esc(label)}" title="${esc(label)}">${sign}</button>`;
    };
    h += step("btnPrevBinder", near.prev, "Previous", "‹")
      + `<button class="btn bbar-open" type="button" id="btnBinders" aria-haspopup="dialog" aria-expanded="${BP.open}" title="All binders and display cases"${open?` style="--bc:${esc(open.color||BINDER_COLORS[0])}"`:""}>${open ? binderSwatch(open) : ""}<span class="bbar-name">${open ? esc(open.name) : "Choose a binder"}</span><span class="count">${open ? cardsIn(open.id).length : S.binders.length}</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>`
      + step("btnNextBinder", near.next, "Next", "›") + `<span class="bbar-break"></span>`;
  }
  const chip = (kind, label, n, extra="", title="") => `<button class="btn bchip ${kind}" type="button" id="bchip_${kind}" data-binder="__${kind}" aria-pressed="${S.binderId==="__"+kind}"${title?` title="${esc(title)}"`:""}><span class="bsw ${kind}"></span><span>${label}</span><span class="count">${n}</span>${extra}</button>`;
  const loose = looseCards().length;
  if(loose || S.binderId==="__loose") h += chip("loose", "Not in a binder", loose);
  const nSales = salesList().length;
  if(nSales || S.binderId==="__sales" || S.cards.some(c => c.trade?.id)) h += chip("sales", "Sales", nSales);
  const nWatch = watchList().length, nHit = W.reachedCount(S.cards, valueOf);
  if(nWatch || S.binderId==="__watch") h += chip("watch", "Watchlist", nWatch, nHit?`<span class="count hit" aria-label="${nHit} reached">${nHit} ✓</span>`:"", `Cards you're watching for a price to buy or sell at${nHit?`: ${nHit} reached`:""}`);
  if(canEdit()) h += `<button class="btn bchip new" type="button" id="btnNewBinder" title="A binder with pages and pockets, or a display case">+ New binder</button>`;
  nav.innerHTML = h;
  if(had){ const el = document.getElementById(had); (el && !el.disabled ? el : $("#btnBinders"))?.focus({preventScroll:true}); }
  const b = curBinder(); $("#sheet").style.setProperty("--bc", b?.color || "#77838F");
  $("#btnBinderSettings").textContent = isCase(b) ? "Rename / edit case" : "Rename / edit binder";
  renderAccess();
  if(BP.open) bpRender();
}
/* the buttons only some people get: drawn with the binder bar, and again once the server says who is asking */
function renderAccess(){
  const b = curBinder();
  $("#btnBinderSettings").hidden = !b || !canEdit();
  $("#btnImport").hidden = $("#btnCsvImport").hidden = !canEdit();
  $("#btnSortBinder").hidden = !b || isCase(b) || !canEdit() || cardsIn(b.id).length < 2;
  $("#btnBulkBuy").hidden = !canEdit();
  $("#btnScanCards").hidden = !b || !canEdit();
  $("#btnAdd").hidden = $("#btnAddSealed").hidden = !canEdit();
}
function statsFor(list){
  const heldList = list.filter(owned), ph = list.filter(c => held(c) && c.placeholder).length;
  const val = heldList.reduce((s,c)=> s + (valueOf(c)||0), 0);
  const priced = heldList.filter(c => valueOf(c)!=null).length;
  const paid = list.reduce((s,c)=> s + (paidOf(c)||0), 0);
  const sold = list.reduce((s,c)=> s + (soldOf(c)||0), 0);
  return {n:list.length, held:heldList.length, val, priced, paid, sold, ph};
}
function renderStats(){
  const b = curBinder();
  const list = b ? cardsIn(b.id) : (S.binderId==="__loose" ? looseCards() : S.binderId==="__sales" ? salesList().map(x=>x.c) : S.binderId==="__watch" ? watchList() : []);
  const st = statsFor(list), all = statsFor(ledgerCards());
  const label = b ? esc(b.name) : (S.binderId==="__loose" ? "Loose cards" : S.binderId==="__sales" ? "Sales" : S.binderId==="__watch" ? "Watchlist" : "No binder");
  const tot = salesTotals();
  $("#stats").innerHTML = `
    <div class="stat"><span class="k">${label}</span><span class="v">${st.n} <small>cards${b && !isCase(b)?` · ${maxPage(b.id)} pg`:""}</small></span></div>
    <div class="stat"><span class="k">Est. value held</span><span class="v">${money(st.val)} <small>${st.priced}/${st.held} priced${st.ph?` · ${st.ph} placeholder${st.ph===1?"":"s"} not counted`:""}</small></span></div>
    <div class="stat"><span class="k">Paid</span><span class="v">${money(st.paid)}</span></div>
    <div class="stat"><span class="k">Sold for</span><span class="v">${money(st.sold)}</span></div>
    ${checkCount()?`<button class="stat chkstat" type="button" id="btnChecks" title="Cards whose details or price need you"><span class="k">To check</span><span class="v">${checkCount()} <small>card${checkCount()===1?"":"s"}</small></span></button>`:""}
    <div class="stat"><span class="k">All binders</span><span class="v">${money(all.val)} <small>${all.n} cards</small></span></div>
    ${tot.n?`<div class="stat"><span class="k">Sales profit</span><span class="v ${tot.profit>=0?"pos":"neg"}">${signed(tot.profit)} <small>${tot.n} sold</small></span></div>`:""}
    ${pricingStat()}`;
  $("#vPages").setAttribute("aria-pressed", S.view==="pages");
  $("#vList").setAttribute("aria-pressed", S.view==="list");
  $("#vArrange").setAttribute("aria-pressed", S.view==="arrange");
  $("#vArrange").hidden = !canEdit() || isCase(curBinder());
}
/* the selection bar's Select buttons: a binder's page view offers page and binder, everything else what is shown */
const pickScopes = () => {
  const b = curBinder(), paged = S.view==="pages" && !!b && !isCase(b);
  return { paged, buttons: window.BinderPickAll.buttons({ paged, pageIds: S.shown, binderIds: paged ? cardsIn(b.id).map(c=>c.id) : [], pick: S.pick }) };
};
const pickAllBtn = s => {
  const b = curBinder(), word = s.on ? "Clear" : "Select";
  const title = s.scope==="page" ? `${word} every card on this page`
    : s.scope==="binder" ? (s.on ? "Clear every card in this binder" : `Select all ${s.ids.length} cards in ${esc(b?.name||"this binder")}, on every page`)
    : `${word} every card shown`;
  return `<button class="btn sm" type="button" data-pickall="${s.scope}" ${s.ids.length?"":"disabled"} title="${title}">${s.label}</button>`;
};
function pickBar(){
  if(!S.pick) return "";
  const n = S.pick.size, ps = pickScopes(), off = ps.paged ? window.BinderPickAll.offPage(S.pick, S.shown) : 0;
  const t = window.BinderPickTotal.total(pickedCards(), valueOf, owned), note = window.BinderPickTotal.note(t);
  const scope = `${ps.buttons.map(pickAllBtn).join("")}<button class="btn sm" type="button" id="pickCancel">Cancel</button>`;
  // View-only people select to see what cards are worth together: they get no action that changes them.
  const right = !canEdit() ? scope : S.pickConfirm
    ? `<span class="confirm">Delete ${n} card${n===1?"":"s"} and their price history? <button class="btn sm danger solid" type="button" id="pickDelYes">Delete ${n}</button><button class="btn sm" type="button" id="pickDelNo">Keep</button></span>`
    : `${scope}<button class="btn sm primary" type="button" id="pickSell" ${nSellable()?"":"disabled"}>Quick sell${nSellable()?` ${nSellable()}`:""}</button><button class="btn sm" type="button" id="pickStatus" ${n?"":"disabled"} title="Set these cards' status: listed for sale, out for grading, back in the binder…">Status${n?` ${n}`:""}</button><button class="btn sm" type="button" id="pickPrice" ${n?"":"disabled"} title="Set the price guests see for these cards (the market price is still tracked)">Price${n?` ${n}`:""}</button><button class="btn sm" type="button" id="pickMove" ${n?"":"disabled"} title="Move to another binder, at the end or in a pocket you choose">Move${n?` ${n}`:""}</button>${pickUnits().length===2?`<button class="btn sm" type="button" id="pickSwap" title="The two selected cards (or pockets) trade places">Swap</button>`:""}<button class="btn sm" type="button" id="pickPh" ${n?"":"disabled"} title="${pickAllPh()?"You have these cards now: count them in your totals":"Hold these pockets for cards you don't have yet: not counted in your totals"}">${pickAllPh()?"Owned":"Placeholder"}${n?` ${n}`:""}</button><button class="btn sm" type="button" id="pickOwner" ${n?"":"disabled"} title="Set who these cards belong to">Owner${n?` ${n}`:""}</button><button class="btn sm" type="button" id="pickWatch" ${n?"":"disabled"} title="Get an email when these cards reach a price to buy or sell at">Watch${n?` ${n}`:""}</button><button class="btn sm" type="button" id="pickDup" ${n?"":"disabled"}>Duplicate${n?` ${n}`:""}</button><button class="btn sm danger solid" type="button" id="pickDel" ${n?"":"disabled"}>Delete${n?` ${n}`:""}</button>`;
  return `<div class="pickbar" role="toolbar" aria-label="Selection"><span class="cnt">${n} selected${off ? ` <span class="pickoff">· ${off} on other pages</span>` : ""}${n ? ` <span class="picksum">· ${money(t.sum)}</span>${note ? ` <small class="picknote" title="Unpriced cards have no market price yet. Placeholders, sold or traded cards and watchlist-only cards aren't counted, as in Est. value held.">${esc(note)}</small>` : ""}` : ""}</span>${right}</div>`;
}
const nSellable = () => S.pick ? [...S.pick].filter(id => { const c = S.cards.find(x=>x.id===id); return c && owned(c); }).length : 0;
/* the selection's placeholder button: mark them all, or all owned when every one is a placeholder */
const pickedCards = () => S.pick ? [...S.pick].map(id=>S.cards.find(c=>c.id===id)).filter(Boolean) : [];
const pickAllPh = () => { const l = pickedCards(); return l.length>0 && l.every(c=>c.placeholder); };
function placeholderPicked(){
  const l = pickedCards(), on = !pickAllPh(); if(!l.length) return;
  // Owned on a card from the watchlist is "I got it": it's the person's now, no longer watched to buy.
  // Worked out now: what's picked, and whether it's all placeholders, changes as cards save.
  const patches = new Map(l.map(c => [c.id, !on && W.onWatchlist(c) ? W.gotIt(c) : {placeholder:on}]));
  return bulkRun({title:`${on ? "Placeholder" : "Owned"}: ${l.length} card${l.length===1?"":"s"}`, ids:[...patches.keys()],
    save: id => S.db.doc("cards/"+id).update({...patches.get(id), updatedAt:nowISO()}),
    finish: done => toast(on ? `${done.length} card${done.length===1?" is a placeholder":"s are placeholders"}: not counted in your totals` : `${done.length} card${done.length===1?"":"s"} counted in your totals now`)});
}
/* set the owner of every selected card at once */
function ownerModal(ids = [...(S.pick||[])]){
  if(!mayEdit()) return;
  const l = ids.map(id=>S.cards.find(c=>c.id===id)).filter(Boolean); if(!l.length) return;
  $("#modalRoot").innerHTML = `<div class="modal" data-mclose><div class="mcard narrow" role="dialog" aria-modal="true" aria-labelledby="ownTitle">
    <h2 id="ownTitle">Owner of ${l.length} card${l.length===1?"":"s"}</h2>
    <p class="lead">Who ${l.length===1?"does this card":"do these cards"} belong to?</p>
    <div class="ownerpick">${OWNERS.map(([v,lab])=>`<button class="btn" type="button" data-setowner="${esc(v)}">${esc(lab)}</button>`).join("")}</div>
    <div class="askzone"></div>
    <div class="mfoot"><button class="btn" type="button" data-mclose>Cancel</button></div>
  </div></div>`;
  const OW = window.BinderOwner;
  function save(p){
    const owner = p.owner, who = owner || "not set", n = `${l.length} card${l.length===1?"":"s"}`;
    return bulkRun({title:`Owner of ${n}`, ids:p.change,
      save: id => S.db.doc("cards/"+id).update({owner, updatedAt:nowISO()}),
      finish: () => toast(`${n}: owner ${who}`)});
  }
  $(".ownerpick").onclick = e => {
    const b = e.target.closest("[data-setowner]"); if(!b) return;
    const p = OW.plan(l, b.dataset.setowner), q = OW.ask(p);
    if(!q) return void save(p);
    const zone = $(".askzone"), pick = $(".ownerpick"), lead = $("#ownTitle ~ .lead");
    pick.hidden = true; lead.hidden = true;
    zone.innerHTML = `<p class="confirm">${esc(q)} <button class="btn sm primary" type="button" id="ownAskYes">Set ${p.change.length}</button><button class="btn sm" type="button" id="ownAskNo">Back</button></p>`;
    $("#ownAskYes").onclick = () => void save(p);
    $("#ownAskNo").onclick = () => { zone.innerHTML = ""; pick.hidden = false; lead.hidden = false; };
    $("#ownAskYes").focus();
  };
}
/* set the status of one card (press and hold its status) or of every selected card; which ones
   change, and why any don't, is worked out in public/status.js. Sold opens Quick sell. */
function statusModal(ids){
  if(!mayEdit()) return;
  if(!S.db) return toast("Saving isn't available in this view.");
  const l = ids.map(id=>S.cards.find(c=>c.id===id)).filter(Boolean); if(!l.length) return;
  const ST = window.BinderStatus, cur = ST.shared(l), one = l.length===1;
  $("#modalRoot").innerHTML = `<div class="modal" data-mclose><div class="mcard narrow" role="dialog" aria-modal="true" aria-labelledby="stTitle">
    <h2 id="stTitle">Status of ${one ? esc(l[0].name||"this card") : `${l.length} cards`}</h2>
    <p class="lead">Tap ${one?"its":"their"} new status.${one?" It saves straight away.":" You'll be asked before more than one card changes."}</p>
    <div class="statuspick">${STATUSES.map(([v,lab])=>`<button class="btn${v==="listed"?" primary":""}" type="button" data-setstatus="${v}" aria-pressed="${v===cur}">${esc(lab)}${v==="sold"?"…":""}${v===cur?` <small>· now</small>`:""}</button>`).join("")}</div>
    <p class="hint">Sold opens Quick sell, to record what ${one?"it":"they"} sold for.</p>
    <div class="askzone"></div>
    <div class="mfoot"><button class="btn" type="button" data-mclose>Cancel</button></div>
  </div></div>`;
  $(".statuspick").onclick = e => {
    const b = e.target.closest("[data-setstatus]"); if(!b) return;
    const p = ST.plan(l, b.dataset.setstatus);
    if(p.status==="sold"){
      if(!p.change.length) return toast(ST.summary(p, 0));
      closeModal(); quickSellModal(p.change);
      const left = ST.leftAlone(p); if(left) toast(`Quick sell has ${p.change.length} of ${l.length} cards. Left as they were: ${left}.`);
      return;
    }
    const q = ST.ask(p);
    if(!q) return void save(p);
    const zone = $(".askzone"), hide = [$(".statuspick"), $("#stTitle ~ .lead"), $("#stTitle ~ .hint")];
    hide.forEach(x=>x.hidden = true);
    zone.innerHTML = `<p class="confirm">${esc(q)} <button class="btn sm primary" type="button" id="stAskYes">Change ${p.change.length}</button><button class="btn sm" type="button" id="stAskNo">Back</button></p>`;
    $("#stAskYes").onclick = () => void save(p);
    $("#stAskNo").onclick = () => { zone.innerHTML = ""; hide.forEach(x=>x.hidden = false); };
    $("#stAskYes").focus();
  };
  function save(p){
    const was = new Map(l.map(c=>[c.id, ST.statusOf(c)]));
    const say = done => toast(ST.summary(p, done.length), done.length ? {label:"Undo", run:()=>void undoStatus(done, was), dialog:true} : null);
    return bulkRun({title:`Status of ${p.change.length} card${p.change.length===1?"":"s"}`, ids:p.change,
      save: id => S.db.doc("cards/"+id).update({status:p.status, updatedAt:nowISO()}),
      finish: say, partial: done => { if(done.length) say(done); }});
  }
}
function undoStatus(ids, was){
  return bulkRun({title:`Undo the status of ${ids.length} card${ids.length===1?"":"s"}`, ids, keepPick:true,
    words:{doing:"Putting back", did:"Put back", not:"weren't put back"},
    save: id => S.db.doc("cards/"+id).update({status:was.get(id)||"binder", updatedAt:nowISO()}),
    finish: done => toast(`Undone: ${done.length} card${done.length===1?" is":"s are"} as ${done.length===1?"it was":"they were"}`)});
}
/* pressing and holding a card's status badge changes its status straight away */
/* the selected cards as units that move together: a pocket's copies of one card are one */
const pickUnits = () => window.BinderStack.units(S.cards.filter(c => S.pick.has(c.id)));
function statusHold(ids){
  if(ids.includes(S.sel)){ if(!discardOk()) return; closeDrawer(); }
  try{ navigator.vibrate?.(15); }catch(_){}
  statusModal(ids);
}
/* the cards a pocket on the page stands for: all its copies when it holds several */
const idsOf = el => el.dataset.stack ? el.dataset.stack.split(" ") : [el.dataset.card];
/* select or deselect cards together: all selected already → remove them, else add them all */
function togglePick(ids){ if(ids.every(id=>S.pick.has(id))) ids.forEach(id=>S.pick.delete(id)); else ids.forEach(id=>S.pick.add(id)); S.pickConfirm=false; S.kb=null; }
function startPick(ids){ if(S.sel && !discardOk()) return; S.pick = new Set(ids?[].concat(ids):[]); S.pickConfirm=false; S.kb=null; try{ navigator.vibrate?.(15); }catch(_){} if(S.sel) closeDrawer(); else renderMain(); }
function endPick(){ S.pick=null; S.pickConfirm=false; S.kb=null; renderMain(); }
function renderMain(){
  if(S.pick){ for(const id of [...S.pick]) if(!S.cards.some(c=>c.id===id)) S.pick.delete(id); }
  const a = document.activeElement, keepId = a && a.id && a.closest("#main") && /^(INPUT|SELECT)$/.test(a.tagName) ? a.id : null;
  let keep = null; try{ keep = keepId ? a.selectionStart : null; }catch(_){}
  renderMainInner();
  $("#main").classList.toggle("picking", !!S.pick);
  if(S.pick) $("#main").insertAdjacentHTML("afterbegin", pickBar());
  else if(S.swap) $("#main").insertAdjacentHTML("afterbegin", swapBar());
  updatePhotosBtn();
  if(keepId){ const el=document.getElementById(keepId); if(el){ el.focus(); if(keep!=null) try{ el.setSelectionRange(keep,keep); }catch(_){} } }
}
function renderMainInner(){
  const m = $("#main");
  if(S.mode==="loading"){ m.innerHTML = `<div class="empty-state">Loading…</div>`; return; }
  if(S.binderId==="__sales") return renderSales(m);
  if(S.binderId==="__watch") return renderWatchlist(m);
  if(S.view==="list") return renderList(m);
  const b = curBinder();
  if(S.binderId==="__loose"){ S.view="list"; return renderList(m); }
  if(isCase(b)) return renderCase(m, b);
  // Before the server says who is asking, the pages are shown and the saved view is kept.
  if(S.view==="arrange" && b && canEdit()) return renderArrange(m, b);
  if(!b){ m.innerHTML = `<div class="empty-state"><p>No binders yet.</p>${canEdit()?`<p style="display:flex;flex-wrap:wrap;gap:8px;justify-content:center"><button class="btn primary" type="button" id="btnFirstBinder">Create your first binder</button>${S.cards.length || (S.me?.user && S.me.user.role!=="admin")?"":`<button class="btn" type="button" id="btnFirstRestore">Restore from a backup</button>`}</p>`:""}</div>`; return; }
  const n = pocketsOf(b), cols = POCKETS[n].cols, mp = maxPage(b.id);
  const held = S.pageHeld && S.pageHeld.bid===b.id && Date.now() < S.pageHeld.until ? S.pageHeld.page : 0;
  S.page = window.BinderLayout.pageInView(S.page, mp, held);
  S.page = window.BinderAccess.pageFor(S.me, S.page, mp); // the empty page after the last is for adding to
  let cells = ""; S.shown = cardsIn(b.id).filter(c=>c.page===S.page).map(c=>c.id);
  for(let s=1;s<=n;s++){
    const list = stackAt(b.id, S.page, s);
    if(!list.length){ cells += canEdit() ? `<button class="pocket empty" type="button" data-empty="${s}" aria-label="Empty pocket ${s}, add a card"><span class="slotno">${s}</span><span class="plus">+</span><span>Add card</span></button>` : `<div class="pocket empty"><span class="slotno">${s}</span></div>`; continue; }
    cells += pocketHTML(list[0], s, list);
  }
  const pageCards = cardsIn(b.id).filter(c=>c.page===S.page);
  const pst = statsFor(pageCards), filled = new Set(pageCards.map(c=>c.slot)).size;
  let chips = ""; for(let p=1;p<=mp;p++) chips += `<button class="pchip" type="button" data-page="${p}" aria-current="${p===S.page}">${p}</button>`;
  if(canEdit()) chips += `<button class="pchip new" type="button" data-page="${mp+1}" aria-current="${S.page===mp+1}" title="Start a new page">+</button>`;
  m.innerHTML = `<div class="pageview">
    <div class="binder-page" style="--bc:${esc(b.color||BINDER_COLORS[0])}"><div class="grid" style="--cols:${cols}">${cells}</div></div>
    <aside class="pagenav">
      <div>
        <div class="row" style="margin-bottom:8px"><button class="btn sm" type="button" data-step="-1" ${S.page<=1?"disabled":""} aria-label="Previous page">‹</button><span class="lbl">Page ${S.page} of ${mp}${S.page>mp?" (new)":""}</span><button class="btn sm" type="button" data-step="1" ${S.page>=window.BinderAccess.lastPage(S.me, mp)?"disabled":""} aria-label="Next page">›</button></div>
        <div class="pagechips">${chips}</div>
      </div>
      <div class="pageinfo">
        <span><b>${filled}</b> of ${n} pockets filled${pageCards.length!==filled?` · ${pageCards.length} cards`:""}</span>
        <span>Page value <b>${money(pst.val)}</b></span>
        <span class="hint">${n}-pocket pages. ${canEdit()?"Tap a card to price it or move it. Tap an empty pocket to add one.":"Tap a card to see its details and prices."} Tap Photos to flip through every picture full screen. Swipe left or right on the page to flip pages. ${canEdit()?"Press and hold a card to quick sell it, set its status (list it for sale) or move it to another binder, or to select several (or a whole page or binder at once) to sell, list, price for guests, move, mark as placeholders, duplicate or delete. Press and hold a card's status badge to change just its status.":"Press and hold a card to select several and see what they're worth together."}${keyHint(n)}</span>
      </div>
    </aside></div>`;
}
/* the keyboard shortcuts, mentioned only where there is a mouse and keyboard (see public/keys.js) */
const keyHint = n => { if(!(window.matchMedia && matchMedia("(hover: hover) and (pointer: fine)").matches)) return ""; const m = window.BinderKeys.modLabel(navigator.platform||""); return ` With a keyboard: Shift+arrow keys select cards, a pocket's number (1–${n}) picks it and Shift+number adds it, ${canEdit()?`${m}D duplicates, ${m}O sets the owner, ${m}S the status, `:""}and / or ${m}K finds any card.`; };
/* a card in a binder's pocket (s: its pocket number) or in a display case (no number). list: every
   copy in the pocket, top copy first (c is the top one): with more than one it shows ×N and a stacked edge */
function pocketHTML(c, s, list = [c]){
  const od = window.BinderOwner.dotOf(c.owner), ol = window.BinderOwner.ownerLabel(c.owner);
  const v = valueOf(c), flag = c.placeholder && held(c) ? `<span class="flag placeholder">Placeholder</span>` : c.status && c.status!=="binder" ? `<span class="flag ${esc(c.status)}">${esc((STATUSES.find(x=>x[0]===c.status)||[,""])[1].replace("Listed for sale","Listed").replace("Out for grading","Grading"))}</span>` : "";
  const vline = c.variant ? `<span class="v">${esc(c.variant)}</span>` : "";
  const inner = shown(c)
    ? `<img src="${imgURL(shown(c))}" alt="${esc(c.name||"Card")}" loading="lazy"><span class="cap"><span class="n">${esc(c.name||"Unnamed card")}</span>${vline}<span class="m">${esc(metaLine(c))}</span></span>`
    : `<span class="face"><span class="n">${esc(c.name||"Unnamed card")}</span>${vline}<span class="m">${esc(metaLine(c)||"No set yet")}</span><span class="np">No photo</span></span>`;
  const n = list.length, many = n>1, mix = many && window.BinderStack.mixed(list);
  const checked = list.find(x=>cardChecks(x).length), watched = list.find(x=>W.status(x, valueOf(x)).length) || c;
  const ids = list.map(x=>x.id);
  const badge = !many ? "" : mix ? `<span class="stackn" title="Different cards share this pocket: open it to move one out">≠${n}</span>` : `<span class="stackn">×${n}</span>`;
  return `<button class="pocket${many?" stack":""}${mix?" mixed":""}${od?" owned":""}${list.some(x=>S.sel===x.id)?" sel":""}${S.swap && list.some(x=>x.id===S.swap.id)?" swapsrc":""}${held(c)?"":" dim"}${c.placeholder&&held(c)?" ph":""}${S.pick && ids.every(id=>S.pick.has(id))?" picked":""}${list.some(x=>isFound(x.id))?" found":""}" type="button" data-card="${esc(c.id)}"${s?` data-slot="${s}"`:""}${many?` data-stack="${esc(ids.join(" "))}"`:""} aria-label="${esc((c.name||"Unnamed card")+(c.placeholder&&held(c)?" (placeholder)":"")+(ol?", "+ol:"")+(window.BinderGuestPrice.priceOf(c)!=null?", guests see "+money(window.BinderGuestPrice.priceOf(c)):"")+(s?", pocket "+s:"")+(mix?`, ${n} different cards`:many?`, ${n} copies`:"")+(checked?", needs checking":""))}"${S.pick?` aria-pressed="${ids.every(id=>S.pick.has(id))}"`:""}>${s?`<span class="slotno">${s}</span>`:""}${badge}${mix?`<span class="mixedtag">Different cards</span>`:""}${checked?`<span class="chkmark" title="${esc(cardChecks(checked)[0].title)}" aria-hidden="true">!</span>`:""}<span class="tick" aria-hidden="true">✓</span>${inner}${v!=null?`<span class="price">${esc(money(v).replace(".00",""))}</span>`:""}${flag}${od?`<span class="odot ${od}" title="${esc(window.BinderOwner.dotTitle(c.owner))}" aria-hidden="true"></span>`:""}${watchMark(watched, valueOf(watched))}</button>`;
}
/* a display case: every card in it as one grid, in the order chosen (no pages or pockets) */
const CASE_SORTS = [["value","Price, high to low"],["name","Name"],["set","Set and number"],["released","Newest first"]];
function caseCards(b){
  const k = CASE_SORTS.some(x=>x[0]===S.caseSort) ? S.caseSort : "value";
  const key = {value:c=>valueOf(c) ?? -1, name:SORTS.name, set:SORTS.set, released:c=>c.released||""}[k], d = k==="value"||k==="released" ? -1 : 1;
  return cardsIn(b.id).sort((x,y)=>{ const a=key(x), z=key(y); return (a<z?-1:a>z?1:0)*d || (x.name||"").localeCompare(y.name||""); });
}
function renderCase(m, b){
  const list = caseCards(b), st = statsFor(list);
  S.shown = list.map(c=>c.id);
  const add = canEdit() ? `<button class="pocket empty" type="button" data-caseadd aria-label="Add a card to ${esc(b.name)}"><span class="plus">+</span><span>Add card</span></button>` : "";
  m.innerHTML = `<div class="pageview caseview">
    <div class="binder-page case-page" style="--bc:${esc(b.color||BINDER_COLORS[0])}"><div class="grid casegrid">${list.map(c=>pocketHTML(c)).join("")}${add}</div></div>
    <aside class="pagenav">
      <div class="field"><label class="lbl" for="caseSort">Show by</label><select id="caseSort">${opt(CASE_SORTS, S.caseSort)}</select></div>
      <div class="pageinfo">
        <span><b>${list.length}</b> card${list.length===1?"":"s"} in the case</span>
        <span>Case value <b>${money(st.val)}</b></span>
        <span class="hint">A display case has no pages or pockets: its cards are shown together. ${canEdit()?"Tap a card to price it or move it, or + to add one. Press and hold a card to quick sell it, set its status or move it to a binder, or to select several. Press and hold a card's status badge to change just its status. To fill the case, select cards in a binder and Move them here.":"Tap a card to see its details and prices. Press and hold a card to select several and see what they're worth together."}</span>
      </div>
    </aside></div>`;
}
const SORTS = {
  name: c => (c.name||"").toLowerCase(),
  set: c => ((c.setCode||c.set||"")+" "+(c.number||"").padStart(8,"0")).toLowerCase(),
  loc: c => { const b = binderById(c.binderId); return b ? String(b.order??0).padStart(4,"0")+String(c.page||0).padStart(4,"0")+String(c.slot||0).padStart(3,"0") : "~"; },
  released: c => c.released || "9999",
  status: c => c.status||"binder",
  value: c => valueOf(c) ?? -1,
  paid: c => paidOf(c) ?? -1
};
function renderList(m){
  const q = S.q.trim().toLowerCase();
  let list = S.scope==="all" ? binderCards() : S.binderId==="__loose" ? looseCards() : cardsIn(S.binderId);
  const base = list, nf = window.BinderFilter.count(S.filt);
  if(q) list = list.filter(c => [c.name,c.set,c.setCode,c.number,c.rarity,c.variant,c.artist,c.notes].join(" ").toLowerCase().includes(q));
  if(nf) list = list.filter(c => window.BinderFilter.match(c, S.filt, valueOf(c)));
  const f = SORTS[S.sort.k] || SORTS.loc;
  list = list.slice().sort((a,b)=>{ const x=f(a), y=f(b); return (x<y?-1:x>y?1:0)*S.sort.d; });
  S.shown = list.map(c=>c.id);
  const th = (k,l,cls="") => `<th class="${cls}"><button type="button" data-sort="${k}">${l}${S.sort.k===k?(S.sort.d>0?" ▲":" ▼"):""}</button></th>`;
  const rows = list.map(c => {
    const st = STATUSES.find(x=>x[0]===(c.status||"binder"));
    return `<tr data-card="${esc(c.id)}" class="${S.sel===c.id?"sel":""}${S.pick?.has(c.id)?" picked":""}${isFound(c.id)?" found":""}"${S.pick?` aria-selected="${S.pick.has(c.id)}"`:""}>
      ${S.pick?`<td class="tdtick"><span class="rowtick" aria-hidden="true">✓</span></td>`:""}<td>${shown(c)?`<img class="thumb" src="${imgURL(shown(c))}" alt="" loading="lazy">`:`<span class="thumb"></span>`}</td>
      <td class="cellname"><b>${esc(c.name||"Unnamed card")}${cardChecks(c).length?` <span class="chkmark inline" title="${esc(cardChecks(c)[0].title)}">!</span>`:""}</b><span>${esc([c.rarity,c.variant].filter(Boolean).join(" · "))}</span></td>
      <td class="mono">${esc(metaLine(c))}</td>
      <td class="mono">${esc(c.released||"—")}</td>
      <td class="mono">${esc(locShort(c))}</td>
      <td><span class="chip ${esc(c.status||"")}">${esc(st?st[1]:"In binder")}</span>${c.placeholder&&held(c)?` <span class="chip placeholder">Placeholder</span>`:""}${W.isWatched(c)?` <span class="chip watching${W.status(c, valueOf(c)).some(x=>x.reached)?" hit":""}">Watching</span>`:""}</td>
      <td class="r mono">${money(valueOf(c))}${window.BinderGuestPrice.priceOf(c)!=null?` <span class="hint gpnote">guests ${money(window.BinderGuestPrice.priceOf(c))}</span>`:""}</td>
      <td class="r mono">${money(paidOf(c))}</td></tr>`;
  }).join("");
  m.innerHTML = `<div class="listbar">
      <label class="search"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="q" type="search" placeholder="Search name, set, number, rarity…" value="${esc(S.q)}" aria-label="Search cards"></label>
      <div class="seg" role="group" aria-label="Scope"><button type="button" data-scope="binder" aria-pressed="${S.scope!=="all"}">${S.binderId==="__loose"?"Loose":"This binder"}</button><button type="button" data-scope="all" aria-pressed="${S.scope==="all"}">All cards</button></div>
      <button class="btn sm${nf?" primary":""}" type="button" id="btnFilt" aria-expanded="${!!S.filtOpen}" aria-controls="filtPane">Filters${nf?` · ${nf}`:""}</button>
      <span class="hint">${list.length} shown${nf||q?` · ${money(statsFor(list).val)} value`:""}${S.pick||!list.length?"":canEdit()?" · hold a row to quick sell, list or select it, or its status to change it":" · hold a row to select it"}</span></div>
    ${S.filtOpen?filterPane(base, S.filt, "ff", "filtPane", STATUSES, {placeholders:true}):""}
    <div class="tablewrap"><table><thead><tr>${S.pick?"<th></th>":""}<th></th>${th("name","Card")}${th("set","Set · No.")}${th("released","Released")}${th("loc","Location")}${th("status","Status")}${th("value","Value","r")}${th("paid","Paid","r")}</tr></thead>
    <tbody>${rows || `<tr><td colspan="${S.pick?9:8}" class="empty-state">${q||nf?"No cards match. Try fewer filters, or All cards.":"No cards here yet."}</td></tr>`}</tbody></table></div>`;
}

/* the List view's filters (filter.js); choices come from the cards in scope. The Pricing and Selling
   views have their own copies (F, pre for its field ids, pane for its id, statuses it offers; o:
   valueLabel, extra fields before Clear, n, how many filters are set, and placeholders, to offer the
   Placeholders filter: only the List view has placeholders and owned cards side by side). */
function filterPane(list, F=S.filt, pre="ff", pane="filtPane", statuses=STATUSES, o={}){
  const uniq = a => [...new Set(a.filter(Boolean))].sort((x,y)=>x.localeCompare(y));
  const sets = uniq(list.map(window.BinderFilter.setOf)), rars = uniq(list.map(c=>c.rarity)), arts = uniq(list.map(c=>(c.artist||"").trim()));
  const years = uniq(list.map(c=>/^\d{4}/.test(c.released||"") ? c.released.slice(0,4) : ""));
  const sel = (id, v, any, opts) => `<select id="${id}"><option value="">${any}</option>${opts.map(o=>{ const [val,lab]=Array.isArray(o)?o:[o,o]; return `<option value="${esc(val)}" ${String(v)===String(val)?"selected":""}>${esc(lab)}</option>`; }).join("")}</select>`;
  const nOwner = v => list.filter(c=>(c.owner||"")===v).length, nPh = list.filter(window.BinderFilter.isPlaceholder).length;
  return `<div class="filtpane" id="${pane}" role="group" aria-label="Filters">
    <fieldset class="field full"><legend>Owner</legend><div class="filtowners">${OWNERS.map(([v,l])=>`<label><input type="checkbox" data-fowner="${esc(v)}" ${F.owners.includes(v)?"checked":""}> ${esc(l)} <span class="hint">${nOwner(v)}</span></label>`).join("")}</div></fieldset>
    <div class="field"><label for="${pre}_set">Set</label>${sel(pre+"_set", F.set, "Any set", sets)}</div>
    <div class="field"><label for="${pre}_rarity">Rarity</label>${sel(pre+"_rarity", F.rarity, "Any rarity", rars)}</div>
    <div class="field"><label for="${pre}_artist">Illustrator</label>${sel(pre+"_artist", F.artist, "Any illustrator", arts)}</div>
    <div class="field"><label for="${pre}_status">Status</label>${sel(pre+"_status", F.status, "Any status", statuses)}</div>
    ${o.placeholders ? `<div class="field"><label for="${pre}_ph">Placeholders</label>${sel(pre+"_ph", F.ph, "Any", [["only",`Placeholders only (${nPh})`],["none",`No placeholders (${list.length-nPh})`]])}</div>` : ""}
    <div class="field"><label for="${pre}_yFrom">Released</label><span class="filtrange">${sel(pre+"_yFrom", F.yFrom, "From any", years)}<span>to</span>${sel(pre+"_yTo", F.yTo, "Any", years)}</span></div>
    <div class="field"><label for="${pre}_vMin">${esc(o.valueLabel || "Value (CAD)")}</label><span class="filtrange"><input id="${pre}_vMin" class="mono" type="number" min="0" step="1" inputmode="decimal" placeholder="Min" value="${esc(F.vMin)}"><span>to</span><input id="${pre}_vMax" class="mono" type="number" min="0" step="1" inputmode="decimal" placeholder="Max" value="${esc(F.vMax)}"></span></div>
    ${o.extra || ""}
    <div class="field filtacts"><button class="btn sm ghost" type="button" id="${pre==="ff"?"filtClear":pre+"Clear"}" ${(o.n ?? window.BinderFilter.count(F))?"":"disabled"}>Clear filters</button></div>
  </div>`;
}
function filtersFrom(pre, pane){
  const v = id => $("#"+pre+"_"+id)?.value ?? "", el = $("#"+pane);
  return {owners:el ? [...el.querySelectorAll("[data-fowner]:checked")].map(x=>x.dataset.fowner) : [], set:v("set"), rarity:v("rarity"), artist:v("artist"), status:v("status"), ph:v("ph"), yFrom:v("yFrom"), yTo:v("yTo"), vMin:v("vMin"), vMax:v("vMax")};
}
function readFilters(){ S.filt = filtersFrom("ff", "filtPane"); store.set("filt", S.filt); }

/* ---------- sales ---------- */
function renderSales(m){
  S.shown = [];
  const l = salesList(), t = salesTotals();
  // Bundles and trades as groups, and trades where I gave only cash too (trade.js salesGroups).
  const groups = window.BinderTrade.salesGroups(l, S.cards);
  if(!groups.length){ m.innerHTML = `<div class="empty-state"><p>No sales yet.</p>${canEdit()?`<p class="hint">Press and hold a card in a binder, then tap Quick sell.</p>`:""}</div>`; return; }
  const saleRow = ({c,s}, inBundle) => `<tr data-sale="${esc(c.id)}" class="${isFound(c.id)?"found":""}${inBundle?" inbundle":""}">
      <td class="mono">${inBundle?"":esc(s.date||"—")}</td>
      <td class="hide-sm">${shown(c)?`<img class="thumb" src="${imgURL(shown(c))}" alt="" loading="lazy">`:`<span class="thumb"></span>`}</td>
      <td class="cellname"><b>${esc(c.name||"Unnamed card")}</b><span>${esc([metaLine(c), s.where].filter(Boolean).join(" · "))}</span></td>
      <td class="r mono">${money(s.soldCAD)}${s.currency==="USD"?`<br><small class="hint">${money(s.amount,"USD")}</small>`:""}</td>
      <td class="hide-sm"><span class="chip ${s.basis==="paid"?"paid":s.basis==="market"?"market":""}">${esc(BASIS_LABEL[s.basis]||"no cost")}</span></td>
      <td class="r mono hide-sm">${money(s.cost)}</td>
      <td class="r mono ${s.profit==null?"":s.profit>=0?"pos":"neg"}">${signed(s.profit)}<small class="show-sm hint">${esc(BASIS_LABEL[s.basis]||"")}</small></td>
      <td class="r">${s.quick&&!inBundle&&canEdit()?`<button class="btn sm ghost" type="button" data-unsell="${esc(c.id)}" title="Put the card back where it was">Undo</button>`:""}</td></tr>`;
  const bundleRow = g => {
    const s0 = g.items[0].s, rev = g.items.reduce((a,x)=>a+x.s.soldCAD,0), cost = g.items.reduce((a,x)=>a+(x.s.cost??0),0);
    const profs = g.items.filter(x=>x.s.profit!=null), prof = profs.reduce((a,x)=>a+x.s.profit,0);
    const how = {value:"split by market value", even:"split evenly", manual:"split by hand"}[g.bundle.split] || "";
    return `<tr class="bundlerow" data-bundle="${esc(g.bundle.id)}">
      <td class="mono">${esc(s0.date||"—")}</td>
      <td class="hide-sm"><span class="bundleicon" aria-hidden="true">${g.items.length}</span></td>
      <td class="cellname"><b>Bundle of ${g.items.length} cards</b><span>${esc([`${money(g.bundle.total, g.bundle.currency||"CAD")} together`, how, s0.where].filter(Boolean).join(" · "))}</span></td>
      <td class="r mono">${money(rev)}</td>
      <td class="hide-sm"></td>
      <td class="r mono hide-sm">${money(cost)}</td>
      <td class="r mono ${!profs.length?"":prof>=0?"pos":"neg"}">${profs.length?signed(prof):"—"}</td>
      <td class="r">${canEdit()?`<button class="btn sm ghost" type="button" data-unbundle="${esc(g.bundle.id)}" title="Put all ${g.items.length} cards back where they were">Undo</button>`:""}</td></tr>`;
  };
  /* A trade: what I gave and got, my cards (sold for their share of what I got), and the cards I got with what each cost. */
  const tradeRow = g => {
    const T = g.trade, got = S.cards.filter(c => c.trade?.id===T.id);
    const rev = g.items.reduce((a,x)=>a+x.s.soldCAD,0), cost = g.items.reduce((a,x)=>a+(x.s.cost??0),0);
    const profs = g.items.filter(x=>x.s.profit!=null), prof = profs.reduce((a,x)=>a+x.s.profit,0);
    const n = (k, cash) => [k ? `${k} card${k===1?"":"s"}` : "", cash ? money(cash) : ""].filter(Boolean).join(" + ") || "nothing";
    const what = `Gave ${n(T.gave ?? g.items.length, T.gaveCash)} for ${n(T.got ?? got.length, T.gotCash)}`;
    return `<tr class="bundlerow traderow" data-trade="${esc(T.id)}">
      <td class="mono">${esc(g.items[0]?.s.date || T.date || "—")}</td>
      <td class="hide-sm"><span class="bundleicon" aria-hidden="true">⇄</span></td>
      <td class="cellname"><b>Trade${T.with?` with ${esc(T.with)}`:""}</b><span>${esc(what)}</span></td>
      <td class="r mono">${g.items.length?money(rev):"—"}</td>
      <td class="hide-sm"></td>
      <td class="r mono hide-sm">${g.items.length?money(cost):"—"}</td>
      <td class="r mono ${!profs.length?"":prof>=0?"pos":"neg"}">${profs.length?signed(prof):"—"}</td>
      <td class="r">${canEdit()?`<button class="btn sm ghost" type="button" data-untrade="${esc(T.id)}" title="Put your cards back and take out the cards you got">Undo</button>`:""}</td></tr>`
      + g.items.map(x=>saleRow(x, true)).join("")
      + got.map(c => { const pd = paidOf(c); return `<tr data-sale="${esc(c.id)}" class="inbundle gotrow${isFound(c.id)?" found":""}">
        <td class="mono"></td>
        <td class="hide-sm">${shown(c)?`<img class="thumb" src="${imgURL(shown(c))}" alt="" loading="lazy">`:`<span class="thumb"></span>`}</td>
        <td class="cellname"><b><span class="gotmark">Got</span> ${esc(c.name||"Unnamed card")}</b><span>${esc([metaLine(c), window.BinderTrade.gradeLabel(c.grader, c.grade), locText(c)].filter(Boolean).join(" · "))}</span></td>
        <td class="r mono hint">${pd!=null?`paid ${money(pd)}`:""}</td><td class="hide-sm"></td><td class="hide-sm"></td><td></td><td></td></tr>`; }).join("");
  };
  const rows = groups.map(g => g.bundle ? bundleRow(g) + g.items.map(x=>saleRow(x, true)).join("") : g.trade ? tradeRow(g) : saleRow(g, false)).join("");
  m.innerHTML = `<div class="salesum">
      <div class="stat"><span class="k">Cards sold</span><span class="v">${t.n}</span></div>
      <div class="stat"><span class="k">Sold for</span><span class="v">${money(t.rev)}</span></div>
      <div class="stat"><span class="k">Cost basis</span><span class="v">${money(t.cost)}</span></div>
      <div class="stat"><span class="k">Profit</span><span class="v ${t.profit>=0?"pos":"neg"}">${signed(t.profit)}</span></div>
      ${t.nobasis?`<span class="hint" style="align-self:end">${t.nobasis} sale${t.nobasis===1?"":"s"} had no paid or market price, so ${t.nobasis===1?"it's":"they're"} left out of profit.</span>`:""}
    </div>
    <p class="hint" style="margin:10px 16px 0">Profit is sale price minus what you paid. If there's no paid price, it's measured against the market price at the time of sale.</p>
    <div class="tablewrap"><table class="salestbl"><thead><tr><th>Date</th><th class="hide-sm"></th><th>Card</th><th class="r">Sold for</th><th class="hide-sm">Basis</th><th class="r hide-sm">Cost</th><th class="r">Profit</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
/* ---------- watchlist ----------
   Cards watched for a price to buy or sell at (watch.js), and cards only on the watchlist (ones the
   person doesn't have, from Find a card → Any card). The server emails a buy alert and a separate
   sell alert when they reach their prices. */
const WATCH_SIDE = {buy:"Buy at or below", sell:"Sell at or above"};
/* how a watch stands: "Buy now" / "Sell now", or how far to go */
function watchCell(c, v, side){
  const x = W.status(c, v).find(y => y.side===side);
  if(!x) return side==="sell" && W.targets(c).sell!=null && !W.owns(c) ? `<span class="hint">Only for cards you have</span>` : `<span class="hint">—</span>`;
  const state = x.reached ? `<span class="chip wreach ${side}">${side==="buy"?"Buy now":"Sell now"}</span>` : x.gap==null ? `<span class="hint">no price yet</span>` : `<span class="hint">${money(Math.abs(x.gap))} to go</span>`;
  return `<b class="mono">${money(x.target)}</b> ${state}`;
}
/* the mark on a watched card's pocket: a star once a price is reached */
function watchMark(c, v){
  const st = W.status(c, v); if(!st.length) return "";
  const hit = st.some(x => x.reached);
  return `<span class="wmark${hit?" hit":""}" title="${esc(st.map(x => `${WATCH_SIDE[x.side]} ${money(x.target)}${x.reached?" (reached)":""}`).join(" · "))}" aria-hidden="true">${hit?"★":"◎"}</span>`;
}
function renderWatchlist(m){
  const list = watchList(), hits = W.reachedCount(list, valueOf);
  S.shown = list.map(c => c.id);
  if(!list.length){ m.innerHTML = `<div class="empty-state">${canEdit()?`<p>You're not watching any cards yet.</p><p class="hint">Open a card and set its Watch price, or press and hold cards and tap Watch. To watch a card you don't have, use Find a card → Any card, choose it and tap Watch price.</p>`:`<p>No cards are being watched.</p>`}</div>`; return; }
  const rows = list.map(c => {
    const v = valueOf(c);
    return `<tr data-card="${esc(c.id)}" class="${S.sel===c.id?"sel":""}${S.pick?.has(c.id)?" picked":""}${isFound(c.id)?" found":""}"${S.pick?` aria-selected="${S.pick.has(c.id)}"`:""}>
      ${S.pick?`<td class="tdtick"><span class="rowtick" aria-hidden="true">✓</span></td>`:""}<td class="hide-sm">${shown(c)?`<img class="thumb" src="${imgURL(shown(c))}" alt="" loading="lazy">`:`<span class="thumb"></span>`}</td>
      <td class="cellname"><b>${esc(c.name||"Unnamed card")}</b><span>${esc([metaLine(c), c.variant].filter(Boolean).join(" · "))}</span><span class="show-sm">${esc(locShort(c))}</span></td>
      <td class="mono hide-sm">${esc(locShort(c))}</td>
      <td class="r mono">${money(v)}</td>
      <td class="wcell">${watchCell(c, v, "buy")}</td>
      <td class="wcell">${watchCell(c, v, "sell")}</td></tr>`;
  }).join("");
  m.innerHTML = `<div class="listbar"><span class="hint">${list.length} card${list.length===1?"":"s"}${hits?` · <b>${hits} reached</b>`:""}${canEdit()?` · You get an email when a card reaches your price (buy and sell alerts come separately) once an administrator sets alerts up under Administration → Alerts.${S.pick?"":" Tap a card to change its watch, or press and hold to watch several."}`:S.pick?"":" · Tap a card to see its watch prices."}</span></div>
    <div class="tablewrap"><table class="watchtbl"><thead><tr>${S.pick?"<th></th>":""}<th class="hide-sm"></th><th>Card</th><th class="hide-sm">Where</th><th class="r">Value</th><th><span class="hide-sm">Buy at or below</span><span class="show-sm">Buy ≤</span></th><th><span class="hide-sm">Sell at or above</span><span class="show-sm">Sell ≥</span></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
/* Price for guests: one price on every selected card (guestprice.js); guests see it instead of the market value, and only see listed cards */
function guestPriceModal(ids){
  if(!mayEdit()) return;
  if(!S.db) return toast("Saving isn't available in this view.");
  const GP = window.BinderGuestPrice, l = ids.map(id => S.cards.find(c => c.id===id)).filter(Boolean); if(!l.length) return;
  const one = l.length===1 ? l[0] : null, v = one ? valueOf(one) : null;
  const plan = window.BinderStatus.plan(l, "listed"), cant = l.length - plan.change.length - plan.same;
  S.gp = l.map(c => c.id); S.gpBusy = false; S.gpJob = null; S.gpEach = null;
  $("#modalRoot").innerHTML = `<div class="modal" data-mclose><div class="mcard narrow" role="dialog" aria-modal="true" aria-labelledby="gpTitle">
    <h2 id="gpTitle">Price for guests: ${one ? esc(one.name||"this card") : `${l.length} cards`}</h2>
    <p class="lead">Guests see this price instead of the market value. The market price is still tracked${v!=null?` (market now ${money(v)})`:""}.</p>
    <div class="form"><div class="field"><label for="gp_price">Price for guests (CAD)</label><input id="gp_price" class="mono" inputmode="decimal" autocomplete="off" value="${esc(GP.sameText(l))}" placeholder="e.g. 3.00"></div>${roundButtons()}<p class="hint" id="gpEach" role="status" hidden></p></div>
    ${plan.change.length ? `<label style="display:flex;gap:8px;align-items:center;margin:10px 0"><input type="checkbox" id="gp_list" checked> Also list them for sale (guests only see listed cards): ${plan.change.length}</label>` : ""}
    ${cant ? `<p class="hint">${cant} can't be listed (placeholders or sold).</p>` : ""}
    <p class="hint">A blank box shows guests the market value, rounded up to the dollar.</p>
    <p class="hint" id="gpProg" role="status" aria-live="polite" hidden></p>
    <div class="formfoot"><span>${l.some(c => GP.priceOf(c)!=null) ? `<button class="btn sm ghost" type="button" id="gpClear">Use market price</button>` : ""}</span><span style="display:flex;gap:8px"><button class="btn sm" type="button" id="gpCancel" data-mclose>Cancel</button><button class="btn sm primary" type="button" id="gpSave">Save</button></span></div>
  </div></div>`;
  $("#gp_price").addEventListener("input", () => { S.gpEach = null; const n = $("#gpEach"); if(n){ n.hidden = true; n.textContent = ""; } });
  $("#gp_price").addEventListener("keydown", e => { if(e.key==="Enter"){ e.preventDefault(); void guestPricePicked(false); } });
  setTimeout(() => $("#gp_price")?.focus(), 30);
}
async function guestPricePicked(clear){
  if(S.gpBusy) return;
  if(S.gpJob) return void guestPriceRun(S.gpJob);
  const GP = window.BinderGuestPrice, ids = S.gp || []; if(!ids.length) return closeModal();
  const cards = ids.map(id => S.cards.find(c => c.id===id)).filter(Boolean);
  if(!clear && S.gpEach && !($("#gp_price")?.value || "").trim()){
    const {prices, skipped} = GP.roundEach(cards, valueOf, S.gpEach, S.rounding.direction), ownCards = cards.filter(c => c.id in prices);
    if(!ownCards.length) return toast("None of these cards has a market value yet.");
    const change = $("#gp_list")?.checked ? window.BinderStatus.plan(ownCards, "listed").change : [];
    return void guestPriceRun({ids:ownCards.map(c => c.id), r:{guestPrice:null}, prices, skipped, step:S.gpEach, direction:S.rounding.direction, change, total:ownCards.length});
  }
  const r = clear ? {guestPrice:null} : GP.fromInput($("#gp_price")?.value);
  if(r.error) return toast(r.error);
  const listIt = !clear && r.guestPrice!=null && !!$("#gp_list")?.checked, change = listIt ? window.BinderStatus.plan(cards, "listed").change : [];
  return void guestPriceRun({ids, r, change, total: ids.length});
}
/* Saves the job's cards a few at a time with a counter; the dialog can't be saved again or closed meanwhile,
   closes by itself when all are saved, and otherwise stays to try the unsaved ones again */
async function guestPriceRun(job){
  const GP = window.BinderGuestPrice, B = window.BinderBulk, card = $("#modalRoot .mcard"), prog = $("#gpProg");
  const off = (sel, on) => { const el = $(sel); if(el) el.disabled = on; };
  S.gpBusy = true; if(card) card.setAttribute("aria-busy", "true");
  lockPage();
  for(const sel of ["#gp_price", "#gp_list", "#gpSave", "#gpClear", "#gpCancel"]) off(sel, true);
  // the button that had the focus is disabled now; the dialog itself keeps it
  if(card){ card.tabIndex = -1; card.focus(); }
  if(prog){ prog.hidden = false; prog.textContent = B.progressText(job.savedBefore || 0, job.total); }
  const res = await B.run(job.ids, id => S.db.doc("cards/"+id).update({guestPrice: job.prices ? job.prices[id] : job.r.guestPrice, ...(job.change.includes(id) ? {status:"listed"} : {}), updatedAt: nowISO()}),
    { onProgress: (n, t) => { const p = $("#gpProg"); if(p) p.textContent = B.progressText((job.savedBefore || 0) + n, job.total); } });
  S.gpBusy = false; $("#modalRoot .mcard")?.removeAttribute("aria-busy");
  lockPage();
  const again = B.retryJob(job, res);
  if(!again){
    S.gp = S.gpJob = null; S.gpEach = null; closeModal(); if(S.pick) endPick();
    toast((job.prices ? GP.eachWords(job.total, job.step, job.direction) + (job.skipped ? ` · ${job.skipped} without a market value left as they were` : "") : GP.words(job.total, job.r.guestPrice)) + (job.change.length ? ` · ${job.change.length} listed for sale` : ""));
    return;
  }
  console.error(again.error);
  S.gp = again.left; S.gpJob = again.job;
  if(S.pick){ S.pick = new Set(again.left); renderMain(); }
  const p = $("#gpProg"); if(p){ p.hidden = false; p.textContent = again.text; }
  const save = $("#gpSave"); if(save){ save.textContent = `Try the ${again.left.length} again`; save.disabled = false; save.focus(); }
  $("#gpClear")?.setAttribute("hidden", "");
  const cancel = $("#gpCancel"); if(cancel){ cancel.textContent = "Close"; cancel.disabled = false; }
}
/* One request per card for an action on many cards (public/bulk.js): a counter in a dialog that can't be
   closed until it's done. All saved: it closes and finish gets the ids. Otherwise it stays, with the cards
   left still selected, to try just those again.
   job: {title, ids, save(id), finish(savedIds), words?, partial?(savedIds, leftCount), after?(savedIds), keepPick?,
   concurrency? (how many at a time), form? (the dialog it came from: when nothing saved, "Back" returns to it),
   back?() (after the form is back), left?(savedIds, leftIds) (closed with cards unsaved)} */
let bulkLeft = null; // what closing a dialog with cards unsaved does (leaveModal)
async function bulkRun(job){
  const B = window.BinderBulk;
  if(!S.db) return toast("Saving isn't available in this view.");
  if(modalBusy()) return toast("Wait until the cards being saved are done.");
  const before = job.done || [];
  const leave = () => { closeModal(); if(S.pick && !job.keepPick) endPick(); };
  if(!job.ids.length){ leave(); return job.finish(before); }
  // counts run across the rounds of trying again (retryJob)
  job = {...job, total: job.total ?? job.ids.length};
  const savedBefore = job.savedBefore || 0;
  // an earlier toast's Undo mustn't be tapped mid-run
  clearToast(); bulkLeft = null;
  $("#modalRoot").innerHTML = `<div class="modal" data-mclose><div class="mcard narrow" role="dialog" aria-modal="true" aria-labelledby="bulkTitle" aria-busy="true" tabindex="-1">
    <h2 id="bulkTitle">${esc(job.title)}</h2>
    <p class="lead" id="bulkProg" role="status" aria-live="polite">${esc(B.progressText(savedBefore, job.total, job.words))}</p>
    <div class="mfoot"><button class="btn" type="button" id="bulkClose" data-mclose hidden>Close</button><button class="btn primary" type="button" id="bulkAgain" hidden></button></div>
  </div></div>`;
  lockPage();
  $("#modalRoot .mcard").focus();
  const res = await B.run(job.ids, job.save, {concurrency:job.concurrency, onProgress: n => { const p = $("#bulkProg"); if(p) p.textContent = B.progressText(savedBefore + n, job.total, job.words); }});
  if(job.after){ try{ await job.after(res.saved); }catch(e){ console.error(e); } }
  const done = [...before, ...res.saved], again = B.retryJob(job, res);
  if(!again){ leave(); return job.finish(done); }
  console.error(again.error);
  $("#modalRoot .mcard")?.removeAttribute("aria-busy");
  lockPage();
  const p = $("#bulkProg"); if(p) p.textContent = again.text;
  if(S.pick && !job.keepPick) S.pick = new Set(again.left);
  S.pickConfirm = false; S.kb = null; renderMain();
  job.partial?.(done, again.left.length);
  const toForm = !done.length && !!job.form;
  bulkLeft = () => {
    closeModal();
    if(toForm){ $("#modalRoot").append(job.form); job.back?.(); }
    else job.left?.(done, again.left);
  };
  const close = $("#bulkClose"), retry = $("#bulkAgain");
  if(close){ close.hidden = false; close.textContent = toForm ? "Back" : "Close"; }
  if(retry){ retry.hidden = false; retry.textContent = `Try the ${again.left.length} again`; retry.onclick = () => void bulkRun({...again.job, done}); retry.focus(); }
}
/* Watch: the same buy and sell prices for every selected card (the touch screen way to watch several) */
function watchModal(ids){
  if(!mayEdit()) return;
  const l = ids.map(id => S.cards.find(c => c.id===id)).filter(Boolean); if(!l.length) return;
  const same = side => { const vals = [...new Set(l.map(c => W.targets(c)[side]))]; return vals.length===1 ? W.priceText(vals[0]) : ""; };
  const nOwn = l.filter(W.owns).length, any = l.some(c => { const t = W.targets(c); return t.buy!=null || t.sell!=null; });
  const one = l.length===1 ? l[0] : null, v = one ? valueOf(one) : null;
  S.wm = l.map(c => c.id);
  $("#modalRoot").innerHTML = `<div class="modal" data-mclose><div class="mcard narrow" role="dialog" aria-modal="true" aria-labelledby="wmTitle">
    <h2 id="wmTitle">Watch ${one ? esc(one.name||"this card") : `${l.length} cards`}</h2>
    <p class="lead">Get an email when ${one ? `its value${v!=null?` (now ${money(v)})`:""}` : "each card's value"} reaches your price. Buy and sell alerts come as separate emails.</p>
    ${one ? "" : `<p class="hint">These prices go on every selected card; a blank box stops watching that side.</p>`}
    <div class="form">
      <div class="field"><label for="wm_buy">Buy at or below (CAD)</label><input id="wm_buy" class="mono" inputmode="decimal" autocomplete="off" value="${esc(same("buy"))}" placeholder="e.g. 5.00"></div>
      <div class="field"><label for="wm_sell">Sell at or above (CAD)</label><input id="wm_sell" class="mono" inputmode="decimal" autocomplete="off" value="${esc(nOwn ? same("sell") : "")}" placeholder="${nOwn?"e.g. 20.00":"only for cards you have"}" ${nOwn?"":"disabled"}></div>
    </div>
    ${nOwn && nOwn<l.length ? `<p class="hint">${l.length-nOwn} of them ${l.length-nOwn===1?"isn't":"aren't"} yours (a placeholder or on the watchlist), so only the buy price applies.</p>` : ""}
    <div class="formfoot"><span>${any?`<button class="btn sm ghost" type="button" id="wmStop">Stop watching</button>`:""}</span><span style="display:flex;gap:8px"><button class="btn sm" type="button" data-mclose>Cancel</button><button class="btn sm primary" type="button" id="wmSave">Save</button></span></div>
  </div></div>`;
  setTimeout(() => $("#wm_buy")?.focus(), 30);
}
function watchPicked(stop){
  const ids = S.wm || []; if(!ids.length) return closeModal();
  const r = stop ? {watch:null} : W.fromInputs($("#wm_buy")?.value, $("#wm_sell")?.disabled ? "" : $("#wm_sell")?.value);
  if(r.error) return toast(r.error);
  const n = k => `${k} card${k===1?"":"s"}`;
  return bulkRun({title:`${r.watch ? "Watch" : "Stop watching"} ${n(ids.length)}`, ids,
    save: id => S.db.doc("cards/"+id).update({watch:r.watch, updatedAt:nowISO()}),
    finish: done => { S.wm = null; toast(r.watch ? `Watching ${n(done.length)}: ${watchWords(r.watch)}` : `Stopped watching ${n(done.length)}`); }});
}
/* "an email at $5.00 or less, or $20.00 or more" */
const watchWords = w => "an email at " + [w.buy!=null && `${money(w.buy)} or less`, w.sell!=null && `${money(w.sell)} or more`].filter(Boolean).join(", or ");
/* Quick sell: one card, or several, each at its own price or together for one price (a bundle)
   split across them by market value, evenly or by hand (public/sales.js). */
function quickSellModal(ids){
  if(!mayEdit()) return;
  if(!S.db) return toast("Saving isn't available in this view.");
  const list = ids.map(id=>S.cards.find(c=>c.id===id)).filter(c=>c && owned(c));
  if(!list.length) return toast("Those cards are already sold.");
  const many = list.length > 1;
  const rows = list.map(c => { const cb = costBasis(c), v = valueOf(c);
    const basis = cb.basis==="paid" ? `Paid ${money(cb.cost)}${v!=null?` · market ${money(v)}`:""}` : cb.basis==="market" ? `No paid price · market ${money(cb.cost)}` : "No paid or market price, so profit isn't tracked";
    return `<div class="qs-row" data-qs="${esc(c.id)}">
      ${shown(c)?`<img class="thumb" src="${imgURL(shown(c))}" alt="">`:`<span class="thumb"></span>`}
      <div class="cellname"><b>${esc(c.name||"Unnamed card")}</b><span class="hint">${esc(locShort(c))}</span><span class="basis">${esc(basis)}</span></div>
      <div><input type="number" step="0.01" min="0" inputmode="decimal" placeholder="${v!=null?esc(v.toFixed(2)):"0.00"}" aria-label="Sale price for ${esc(c.name||"card")}" data-qsamt><div class="pl" data-qspl></div></div>
    </div>`; }).join("");
  $("#modalRoot").innerHTML = `<div class="modal" data-mclose><div class="mcard narrow" id="qs_card" role="dialog" aria-modal="true" aria-label="Quick sell" style="width:min(560px,100%)">
    <h2>Quick sell${many?` ${list.length} cards`:""}</h2>
    <p class="lead" id="qs_lead"></p>
    ${many?`<div class="seg qs-mode" role="group" aria-label="How they sold"><button type="button" data-qsmode="each" aria-pressed="true">Price each card</button><button type="button" data-qsmode="bundle" aria-pressed="false">One price for all</button></div>
    <div class="qs-bundle" id="qs_bundle" hidden>
      <div class="field"><label for="qs_btotal">Sold together for</label><input id="qs_btotal" type="number" step="0.01" min="0" inputmode="decimal" placeholder="0.00"></div>
      <div class="field"><label for="qs_split">Split it</label><select id="qs_split"><option value="value">By market value</option><option value="even">Evenly</option><option value="manual">By hand</option></select></div>
    </div>`:""}
    <div class="qs-list">${rows}</div>
    <div class="qs-opts">
      <div class="field"><label for="qs_cur">Currency</label><select id="qs_cur">${opt(["CAD","USD"],"CAD")}</select></div>
      <div class="field"><label for="qs_date">Date</label><input id="qs_date" type="date" value="${today()}"></div>
      <div class="field"><label for="qs_where">Sold where <span class="hint">(optional)</span></label>${window.BinderWhere.html("qs_where", ["Facebook Marketplace","eBay","Local card shop","Card show","Trade","Friend"], "Card show", "FB Marketplace, card show…")}</div>
    </div>
    <div class="qs-total" id="qs_total"></div>
    <div class="mfoot"><button class="btn" type="button" data-mclose>Cancel</button><button class="btn primary" type="button" id="qs_go" disabled>Sell</button></div>
  </div></div>`;
  const card = $("#qs_card"), qs = {mode:"each"};
  const inputs = () => [...card.querySelectorAll("[data-qsamt]")];
  const bundleTotal = () => { const v = parseFloat($("#qs_btotal")?.value); return isNaN(v) || v < 0 ? null : v; };
  /* bundle: the shares from the total and the chosen split (not "by hand", which the person types) */
  const fillShares = () => {
    const t = bundleTotal(), how = $("#qs_split").value; if(how==="manual") return;
    const shares = t==null ? list.map(()=>null) : window.BinderSales.split(t, list.map(c=>valueOf(c)), how);
    inputs().forEach((el,i) => { el.value = shares[i]==null ? "" : shares[i].toFixed(2); });
  };
  const setMode = mode => {
    qs.mode = mode;
    card.querySelectorAll("[data-qsmode]").forEach(b => b.setAttribute("aria-pressed", b.dataset.qsmode===mode));
    $("#qs_bundle").hidden = mode!=="bundle";
    inputs().forEach(el => el.setAttribute("aria-label", el.getAttribute("aria-label").replace(/^(Sale price|Share of the bundle)/, mode==="bundle" ? "Share of the bundle" : "Sale price")));
    if(mode==="bundle"){ if(bundleTotal()==null){ const sum = inputs().reduce((a,el)=>a+(parseFloat(el.value)||0),0); if(sum>0) $("#qs_btotal").value = sum.toFixed(2); } fillShares(); setTimeout(()=>$("#qs_btotal").focus(), 0); }
    read();
  };
  const read = () => {
    const cur = $("#qs_cur").value, bundle = qs.mode==="bundle"; let n=0, rev=0, prof=0, anyProf=false, missing=0;
    $("#qs_lead").textContent = bundle
      ? `Enter what the ${list.length} cards sold for together. It's split across them so each gets its own sale price and profit, and they stay together as one bundle on the Sales view.`
      : `Enter what ${many?"each one":"it"} sold for. ${many?"They come":"It comes"} out of the binder, get${many?"":"s"} marked sold, and the profit goes on the Sales view.`;
    card.querySelectorAll("[data-qs]").forEach(r => {
      const c = S.cards.find(x=>x.id===r.dataset.qs); const raw = r.querySelector("[data-qsamt]").value.trim(); const pl = r.querySelector("[data-qspl]");
      const a = parseFloat(raw);
      if(raw==="" || isNaN(a) || a<0){ pl.textContent=""; pl.className="pl"; missing++; return; }
      const cad = toCAD({amount:a, currency:cur}), cb = c ? costBasis(c) : {cost:null};
      n++; rev += cad;
      if(cb.cost!=null){ const p = cad - cb.cost; prof += p; anyProf = true; pl.textContent = `${signed(p)} ${BASIS_LABEL[cb.basis]}`; pl.className = "pl " + (p>=0?"pos":"neg"); }
      else { pl.textContent = "no cost basis"; pl.className = "pl hint"; }
    });
    const go = $("#qs_go");
    if(bundle){
      const t = bundleTotal(), left = t==null ? null : window.BinderSales.remaining(t, inputs().map(el=>parseFloat(el.value)||0));
      const ok = t!=null && !missing && left===0;
      $("#qs_total").innerHTML = t==null ? `<span class="hint">Enter the total to split it.</span>`
        : `<span>Bundle <b>${money(toCAD({amount:t, currency:cur}))}</b> for ${list.length} cards</span>${anyProf?`<span>Profit <b class="${prof>=0?"pos":"neg"}">${signed(prof)}</b></span>`:""}${missing?`<span class="warn-text">Give every card a share (0 is fine)</span>`:left!==0?`<span class="warn-text">${left>0?`${money(left,cur)} left to place`:`${money(-left,cur)} too much`}: the shares have to add up to the total</span>`:""}`;
      go.disabled = !ok; go.textContent = `Sell bundle of ${list.length}`;
      return;
    }
    $("#qs_total").innerHTML = n ? `<span>Sale total <b>${money(rev)}</b></span>${anyProf?`<span>Profit <b class="${prof>=0?"pos":"neg"}">${signed(prof)}</b></span>`:""}${missing&&many?`<span class="hint">${missing} without a price won't be sold</span>`:""}` : "";
    go.disabled = !n; go.textContent = n ? `Sell ${n>1?n+" cards":""}`.trim() : "Sell";
  };
  card.addEventListener("click", e => { const b = e.target.closest("[data-qsmode]"); if(b) setMode(b.dataset.qsmode); });
  card.addEventListener("input", e => {
    if(qs.mode==="bundle"){
      if(e.target.id==="qs_btotal") fillShares();
      else if(e.target.matches("[data-qsamt]")) $("#qs_split").value = "manual"; // a share typed by hand
    }
    read();
  });
  card.addEventListener("change", e => { if(e.target.id==="qs_split") fillShares(); read(); });
  card.addEventListener("keydown", e => { if(e.key==="Enter" && e.target.matches("[data-qsamt],#qs_btotal")){ e.preventDefault(); const ins=inputs(); const i=ins.indexOf(e.target); if(i>=0 && i<ins.length-1) ins[i+1].focus(); else $("#qs_go").click(); } });
  $("#qs_go").onclick = () => void doQuickSell(card, qs.mode==="bundle" ? {total:bundleTotal(), split:$("#qs_split").value} : null);
  read(); setTimeout(()=> card.querySelector("[data-qsamt]")?.focus(), 30);
}
async function doQuickSell(card, bundleOpts){
  if($("#qs_go").disabled) return;
  const cur = $("#qs_cur").value, date = $("#qs_date").value || today(), where = window.BinderWhere.read($("#qs_where"), $("#qs_where_custom"));
  const rowsIn = [...card.querySelectorAll("[data-qs]")];
  const bundle = bundleOpts ? {id:rid(), total:Math.round(bundleOpts.total*100)/100, currency:cur, count:rowsIn.length, split:bundleOpts.split} : null;
  const jobs = [];
  rowsIn.forEach(r => {
    const a = parseFloat(r.querySelector("[data-qsamt]").value); if(isNaN(a) || a<0) return;
    const c = S.cards.find(x=>x.id===r.dataset.qs); if(!c || !owned(c)) return;
    const amount = Math.round(a*100)/100, soldCAD = Math.round(toCAD({amount, currency:cur})*100)/100, cb = costBasis(c);
    const pid = rid(), at = nowISO();
    const note = bundle ? `Bundle of ${bundle.count} · ${money(bundle.total, cur)} together` : "Quick sell";
    const price = {id:pid, at, type:"mysale", amount, currency:cur, date, where, note};
    const sale = window.BinderSales.record({amount, currency:cur, soldCAD, cost:cb.cost, basis:cb.basis, date, where, at, priceId:pid, from:{binderId:c.binderId||null, page:c.page||null, slot:c.slot||null}, bundle});
    jobs.push({c, sale, ops:{add:[price], fields:{status:"sold", binderId:null, page:null, slot:null, sale, updatedAt:nowISO()}}});
  });
  if(!jobs.length || (bundle && jobs.length!==rowsIn.length)) return;
  const byId = new Map(jobs.map(j => [j.c.id, j]));
  return bulkRun({title:`Quick sell ${jobs.length} card${jobs.length===1?"":"s"}`, ids:[...byId.keys()],
    words:{doing:"Selling", did:"Sold", not:"didn't save"}, form:$("#modalRoot").firstElementChild,
    save: id => S.db.doc("cards/"+id).prices(byId.get(id).ops),
    after: saved => { if(saved.includes(S.sel)) closeDrawer(); },
    finish: saved => {
      const ok = saved.map(id => byId.get(id));
      const prof = ok.reduce((t,j)=>t+(j.sale.profit??0),0), anyProf = ok.some(j=>j.sale.profit!=null);
      const what = bundle ? `Sold ${ok.length} cards together for ${money(toCAD({amount:bundle.total, currency:cur}))}` : ok.length===1 ? `Sold ${ok[0].c.name||"card"} for ${money(ok[0].sale.soldCAD)}` : `Sold ${ok.length} cards`;
      toast(`${what}${anyProf?` · profit ${signed(prof)}`:""}`);
      render();
    },
    left: () => render()});
}
/* Sales put back, one card after another so each finds its old pocket or the next free one (a bundle: all its cards) */
function undoSales(ids, bundle){
  if(!ids.length) return;
  return bulkRun({title:`Undo the sale of ${ids.length} card${ids.length===1?"":"s"}`, ids, keepPick:true, concurrency:1,
    words:{doing:"Putting back", did:"Put back", not:"weren't put back"},
    save: async id => {
      const c = S.cards.find(x=>x.id===id);
      if(!c) throw Object.assign(new Error("That card was deleted"), {code:"not_found"});
      if(!c.sale) return; // already back
      // the pocket is worked out here, so trying again looks again
      const f = c.sale.from || {};
      let loc = {binderId:null, page:null, slot:null};
      if(f.binderId && binderById(f.binderId)){ loc = f.page && f.slot && fitsIn(f.binderId, f.page, f.slot, c) ? {binderId:f.binderId, page:f.page, slot:f.slot} : {binderId:f.binderId, ...firstFree(f.binderId)}; }
      // An older sale may not name its price entry: then only the card comes back.
      await S.db.doc("cards/"+id).prices({remove:c.sale.priceId ? [c.sale.priceId] : [], fields:{...loc, status:"binder", sale:null, updatedAt:nowISO()}});
    },
    finish: saved => {
      if(bundle) toast(`The ${saved.length} cards from the bundle are back`);
      else{ const c = S.cards.find(x=>x.id===saved[0]); if(c) toast(c.binderId ? `${c.name||"Card"} is back in ${locText(c)}` : `${c.name||"Card"} is back under Not in a binder`); }
      render();
    },
    left: () => render()});
}
function undoBundle(bid){ return undoSales(S.cards.filter(c => c.sale?.bundle?.id===bid).map(c=>c.id), true); }
function undoSale(id){ return undoSales(S.cards.filter(c => c.id===id && c.sale).map(c=>c.id), false); }

/* ---------- bulk buy ----------
   Cards bought together (16 at a card show): each typed by name and number, matched to its
   placeholder (public/bulkbuy.js), priced, and the tax shared across them by price. Recording it
   switches each matched placeholder to owned with an "I paid" price of its price and tax share.
   A card with no placeholder is flagged and left out. */
let BB = null;
const bbRow = () => ({key:rid(), name:"", number:"", price:"", pick:""});
const bbTyped = () => !!BB && !BB.done && BB.rows.some(r => r.name.trim() || r.number.trim() || r.price.trim());
const bbAmount = s => window.BinderBulkBuy.amount(s);
/* Where Bulk buy looks: one binder or case, or all of them (blank). */
const bbScopeName = () => binderById(BB?.scope)?.name || "your binders";
const bbWhere = ids => { const l = ids.map(id => binderById(id)?.name ? `in ${binderById(id).name}` : "among the cards not in a binder"); return l.length > 1 ? `${l.slice(0,-1).join(", ")} and ${l[l.length-1]}` : l[0]; };
/* Why a row is flagged: in full under the row, or short in the list afterwards. */
function bbFlag(m, short){
  if(m.reason==="elsewhere"){
    const ids = m.binderIds, one = ids.length===1 && binderById(ids[0]), where = `Its placeholder${ids.length>1?"s are":" is"} ${bbWhere(ids)}`;
    return short ? where : `${where}, not in ${bbScopeName()}. Choose ${one ? `${one.name} (or All binders and cases)` : "All binders and cases"} under Look in to fill it. It won't be entered.`;
  }
  if(m.reason==="missing") return short ? `No placeholder in ${bbScopeName()}` : `No placeholder for this card in ${bbScopeName()}. It won't be entered.`;
  if(m.reason==="owned") return short ? "Already owned, not a placeholder" : "You have this card already (it isn't a placeholder). It won't be entered.";
  return short ? "No placeholder left for it" : "Every placeholder for this card is taken by the cards above. It won't be entered.";
}
/* The placeholder names to suggest as you type: the ones where Bulk buy is looking. */
const bbNames = () => [...new Set(ledgerCards().filter(c => held(c) && c.placeholder && c.name && (!BB?.scope || c.binderId===BB.scope)).map(c => c.name))].sort((a,b)=>a.localeCompare(b)).map(n=>`<option value="${esc(n)}">`).join("");
/* Closes the dialog; after a purchase is recorded, its Undo stays on in a toast. */
function bbClose(){
  const done = BB?.done?.ok; BB = null; closeModal();
  if(done?.length) toast(`${done.length} card${done.length===1?"":"s"} bought`, {label:"Undo", run:()=>void bulkBuyUndo(done), dialog:true});
}
/* Before an unfinished bulk buy would be thrown away: true when nothing is typed, or the person says so. */
const bbDiscardOk = () => !bbTyped() || confirm("Discard this bulk buy? Nothing you entered is saved yet.");
function bulkBuyModal(){
  if(!S.db) return toast("Saving isn't available in this view.");
  if(!canEdit()) return toast(window.BinderAccess.refusal(S.me));
  // starts on the binder or case you're in; All binders and cases from anywhere else
  BB = {rows:[bbRow()], tax:"", res:[], done:null, scope:curBinder()?.id || ""};
  $("#modalRoot").innerHTML = `<div class="modal"><div class="mcard bb-card" id="bb_card" role="dialog" aria-modal="true" aria-labelledby="bbTitle">
    <h2 id="bbTitle">Bulk buy</h2>
    <div id="bb_body">
      <div class="bb-scope"><div class="field"><label for="bb_scope">Look in</label><select id="bb_scope"><option value="">All binders and cases</option>${sortedBinders().map(b=>`<option value="${esc(b.id)}" ${b.id===BB.scope?"selected":""}>${esc(b.name)}${isCase(b)?" (display case)":""}</option>`).join("")}</select></div><span class="hint">Only placeholders here are filled.</span></div>
      <p class="lead">Type each card you bought by its name and number. When it matches a placeholder where you're looking, enter what you paid. Put in the tax at the end: it's shared across the cards by price, and each placeholder is switched to owned with what it cost. A card with no placeholder is flagged and left out.</p>
      <div class="bb-list" id="bb_list"></div>
      <div class="bb-opts">
        <div class="field"><label for="bb_tax">Tax</label><input id="bb_tax" type="number" step="0.01" min="0" inputmode="decimal" placeholder="0.00"></div>
        <div class="field"><label for="bb_cur">Currency</label><select id="bb_cur">${opt(["CAD","USD"],"CAD")}</select></div>
        <div class="field"><label for="bb_date">Date</label><input id="bb_date" type="date" value="${today()}"></div>
        <div class="field"><label for="bb_where">Bought where <span class="hint">(optional)</span></label>${window.BinderWhere.html("bb_where", ["Card show","Local card shop","Facebook Marketplace","eBay","TCGplayer","Friend"], "", "Card show, local card shop…")}</div>
      </div>
      <div class="qs-total" id="bb_total"></div>
      <datalist id="bb_names">${bbNames()}</datalist>
    </div>
    <div class="mfoot" id="bb_foot"><button class="btn" type="button" id="bb_cancel">Cancel</button><button class="btn primary" type="button" id="bb_go" disabled>Record purchase</button></div>
  </div></div>`;
  const card = $("#bb_card");
  card.addEventListener("input", e => {
    const r = bbRowOf(e.target), f = e.target.dataset.bbf;
    if(r && f){ r[f] = e.target.value; if(f!=="price") r.pick = ""; }
    if(e.target.id==="bb_tax") BB.tax = e.target.value;
    bbRefresh();
  });
  card.addEventListener("change", e => {
    const r = bbRowOf(e.target);
    if(r && e.target.matches("[data-bbpick]")){ r.pick = e.target.value; bbRefresh(); card.querySelector(`[data-bbrow="${r.key}"] [data-bbf="price"]`)?.focus(); }
    if(e.target.id==="bb_scope"){ BB.scope = e.target.value; $("#bb_names").innerHTML = bbNames(); }
    if(e.target.id==="bb_cur" || e.target.id==="bb_scope") bbRefresh();
  });
  card.addEventListener("click", e => {
    const t = e.target;
    const rm = t.closest("[data-bbdel]"); if(rm){ const i = BB.rows.findIndex(r=>r.key===rm.dataset.bbdel); if(i>=0){ BB.rows.splice(i,1); bbRows(); bbRefresh(); } return; }
    if(t.closest("#bb_cancel")){ if(bbDiscardOk()){ BB = null; closeModal(); } return; }
    if(t.closest("#bb_go")) void bulkBuySave();
  });
  card.addEventListener("keydown", e => {
    if(e.key!=="Enter" || !e.target.matches("input")) return;
    if(e.target.id==="bb_tax"){ e.preventDefault(); $("#bb_go").click(); return; }
    const f = e.target.dataset.bbf; if(!f) return;
    e.preventDefault();
    const row = e.target.closest("[data-bbrow]");
    if(f==="name") return row.querySelector('[data-bbf="number"]').focus();
    if(f==="number") return row.querySelector('[data-bbf="price"]').focus();
    const next = row.nextElementSibling;
    (next ? next.querySelector('[data-bbf="name"]') : $("#bb_tax")).focus();
  });
  bbRows(); bbRefresh();
  setTimeout(()=> card.querySelector('[data-bbf="name"]')?.focus(), 30);
}
const bbRowOf = el => { const k = el.closest("[data-bbrow]")?.dataset.bbrow; return k ? BB.rows.find(r=>r.key===k) : null; };
/* One row's inputs, and the line under them saying what it matched. */
const bbRowHTML = (r, i) => `<div class="bb-row" data-bbrow="${r.key}">
    <span class="bb-n mono" aria-hidden="true">${i+1}</span>
    <div class="bb-in">
      <input class="bb-name" data-bbf="name" value="${esc(r.name)}" list="bb_names" placeholder="Name, e.g. Pikachu ex" aria-label="Card ${i+1}: name" autocomplete="off" autocapitalize="words" spellcheck="false" enterkeyhint="next">
      <input class="bb-num mono" data-bbf="number" value="${esc(r.number)}" placeholder="Number" aria-label="Card ${i+1}: number" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="next">
      <input class="bb-price mono" data-bbf="price" type="number" step="0.01" min="0" inputmode="decimal" value="${esc(r.price)}" placeholder="Price" aria-label="Card ${i+1}: price" enterkeyhint="next">
      <button class="btn sm ghost bb-del" type="button" data-bbdel="${r.key}" aria-label="Remove card ${i+1}" title="Remove this card">✕</button>
    </div>
    <div class="bb-found" aria-live="polite"></div>
  </div>`;
/* Draws every row (when one is removed, so the numbers follow); a new row is added on its own, so typing keeps its place. */
function bbRows(){ $("#bb_list").innerHTML = BB.rows.map(bbRowHTML).join(""); }
/* Matches every row, shares out the tax and shows what will happen. */
function bbRefresh(){
  if(!BB || BB.done) return;
  // keep one blank row at the end, ready for the next card
  const last = BB.rows[BB.rows.length-1];
  if(!last || last.name.trim() || last.number.trim() || last.price.trim()){ const r = bbRow(); BB.rows.push(r); $("#bb_list").insertAdjacentHTML("beforeend", bbRowHTML(r, BB.rows.length-1)); }
  const cur = $("#bb_cur").value;
  BB.res = window.BinderBulkBuy.match(BB.rows, ledgerCards(), {order:SORTS.loc, binderId:BB.scope});
  const prices = BB.rows.map((r,i) => BB.res[i].status==="blank" ? null : bbAmount(r.price));
  const tax = bbAmount(BB.tax) ?? 0, shares = window.BinderBulkBuy.allocate(tax, prices);
  let fill = 0, flagged = 0, choose = 0, incomplete = 0, unpriced = 0, sub = 0;
  BB.rows.forEach((r,i) => {
    const m = BB.res[i], el = $(`[data-bbrow="${r.key}"]`); if(!el) return;
    const p = prices[i], share = shares[i];
    if(p!=null) sub += p;
    el.dataset.state = m.status==="none" ? "flag" : m.status;
    let h = "";
    if(m.status==="match"){
      fill++; if(p==null) unpriced++;
      const c = S.cards.find(x=>x.id===m.cardId);
      h = `${shown(c)?`<img class="thumb" src="${imgURL(shown(c))}" alt="">`:`<span class="thumb"></span>`}<span class="bb-what"><b>${esc(c.name||"Unnamed card")}</b><span class="hint">${esc([metaLine(c), c.variant].filter(Boolean).join(" · "))}</span><span class="hint">${esc(locText(c))}</span></span>
        <span class="bb-cost mono">${p==null ? `<span class="warn-text">Enter its price</span>` : tax ? `${esc(money(p,cur))} + ${esc(money(share,cur))} tax<br><b>${esc(money(window.BinderBulkBuy.cost(p,share),cur))}</b>` : `<b>${esc(money(p,cur))}</b>`}</span>`;
      if(m.printings?.length > 1) h += bbPicker(m, r, true);
    } else if(m.status==="choose"){
      choose++;
      h = bbPicker(m, r, false);
    } else if(m.status==="none"){
      flagged++;
      h = `<span class="bb-flag">${esc(bbFlag(m))}${p!=null && tax ? ` Its ${esc(money(share,cur))} share of the tax isn't entered either.` : p==null ? " Its price is only used to share out the tax." : ""}</span>`;
    } else if(m.status==="incomplete"){
      incomplete++;
      h = `<span class="hint">Enter its ${r.name.trim() ? "number" : r.number.trim() ? "name" : "name and number"} to find its placeholder.</span>`;
    }
    const f = el.querySelector(".bb-found");
    if(f.dataset.h !== h){ f.innerHTML = h; f.dataset.h = h; } // unchanged: left alone, so a picker keeps its focus
  });
  const why = [choose && `pick which card for ${choose}`, unpriced && `enter the price of ${unpriced}`, incomplete && `finish or remove ${incomplete}`].filter(Boolean);
  const rate = sub > 0 && tax ? ` (${+(tax/sub*100).toFixed(2)}%)` : "";
  $("#bb_total").innerHTML = fill + flagged + choose + incomplete === 0 ? `<span class="hint">Start with the first card's name and number.</span>`
    : `<span>Subtotal <b>${esc(money(sub,cur))}</b></span><span>Tax <b>${esc(money(tax,cur))}</b>${rate}</span><span>Total <b>${esc(money(sub+tax,cur))}</b></span>${flagged?`<span class="warn-text">${flagged} flagged: not entered</span>`:""}${why.length?`<span class="warn-text">To record it, ${why.join(", ")}</span>`:""}`;
  const go = $("#bb_go");
  go.disabled = !fill || why.length > 0;
  go.textContent = fill ? `Record ${fill} card${fill===1?"":"s"}` : "Record purchase";
}
/* Several printings fit (a reverse holo, a Poké Ball pattern, or the same number in two sets): pick one. */
function bbPicker(m, r, picked){
  const label = p => [p.card.set || p.card.setCode, p.card.number, p.card.variant || "Regular", p.card.language && p.card.language!=="English" ? p.card.language : "", locShort(p.card) + (p.free>1?` (${p.free} free)`:"")].filter(Boolean).join(" · ");
  return `<label class="bb-pick${picked?" picked":""}"><span class="hint">${picked ? "Which one" : `${m.printings.length} placeholders fit. Which one did you buy?`}</span><select data-bbpick aria-label="Which ${esc(r.name)} you bought">${picked?"":`<option value="">Pick one…</option>`}${m.printings.map(p=>`<option value="${esc(p.key)}" ${p.key===m.pick?"selected":""}>${esc(label(p))}</option>`).join("")}</select></label>`;
}
function bulkBuySave(){
  if(!BB || BB.done) return;
  bbRefresh();
  if($("#bb_go").disabled) return;
  const cur = $("#bb_cur").value, date = $("#bb_date").value || today(), where = window.BinderWhere.read($("#bb_where"), $("#bb_where_custom"));
  const {count, tax, buy, flagged} = window.BinderBulkBuy.plan(BB.rows, BB.res, BB.tax);
  const jobs = [];
  for(const b of buy){
    const c = S.cards.find(x=>x.id===b.cardId); if(!c) continue;
    const note = `Bulk buy of ${count}: ${money(b.price,cur)}${tax?` + ${money(b.share,cur)} tax`:""}`;
    const price = {id:rid(), at:nowISO(), type:"paid", amount:b.cost, currency:cur, date, where, note};
    jobs.push({c, price, ops:{add:[price], fields:{placeholder:false, updatedAt:nowISO()}}});
  }
  const byId = new Map(jobs.map(j => [j.c.id, j]));
  /* after the run: the toast with Undo, or what wasn't entered or didn't save, in the dialog */
  const bbResult = (savedIds, leftIds) => {
    const ok = savedIds.map(id => byId.get(id)), failed = leftIds.map(id => byId.get(id).c.name||"Card");
    const done = ok.map(j=>({id:j.c.id, priceId:j.price.id}));
    const paid = ok.reduce((t,j)=>t+j.price.amount,0);
    const what = `${ok.length} card${ok.length===1?"":"s"} bought for ${money(paid,cur)}: ${ok.length===1?"its placeholder is":"their placeholders are"} owned now`;
    if(!flagged.length && !failed.length){
      BB = null;
      toast(what, {label:"Undo", run:()=>void bulkBuyUndo(done), dialog:true});
      return render();
    }
    BB.done = {ok:done};
    $("#modalRoot").innerHTML = `<div class="modal"><div class="mcard bb-card" id="bb_card" role="dialog" aria-modal="true" aria-labelledby="bbTitle">
      <h2 id="bbTitle">Bulk buy</h2>
      <div id="bb_body"><p class="lead"><b>${esc(what)}.</b></p>
      ${failed.length?`<p class="bb-flag">${failed.length} didn't save: ${esc(failed.join(", "))}. Try them again in a new bulk buy.</p>`:""}
      ${flagged.length?`<p>${flagged.length===1?"This card wasn't":`These ${flagged.length} cards weren't`} entered.${flagged.some(f=>f.reason==="elsewhere")?" A card whose placeholder is somewhere else can be filled by another bulk buy with that binder (or All binders and cases) under Look in.":""}${flagged.some(f=>f.reason!=="elsewhere")?" A card with no placeholder to fill can be added with <i>+ Add card</i> if you're keeping it.":""}</p>
      <ul class="bb-flagged">${flagged.map(f=>`<li><b>${esc(f.name)}</b> <span class="mono">${esc(f.number)}</span>${f.price!=null?` · <span class="mono">${esc(money(f.price,cur))}</span>`:""}<span class="hint">${esc(bbFlag(f, true))}</span></li>`).join("")}</ul>`:""}</div>
      <div class="mfoot" id="bb_foot"><button class="btn" type="button" id="bb_undo">Undo</button><button class="btn primary" type="button" id="bb_close">Done</button></div>
    </div></div>`;
    $("#bb_undo").onclick = () => { const bought = BB.done.ok; BB = null; void bulkBuyUndo(bought); };
    $("#bb_close").onclick = () => bbClose();
    render();
  };
  // BB stays while it saves, so "Back" finds the rows and leaving the page still asks
  return bulkRun({title:`Bulk buy: ${jobs.length} card${jobs.length===1?"":"s"}`, ids:[...byId.keys()], keepPick:true,
    words:{doing:"Recording", did:"Recorded", not:"didn't save"}, form:$("#modalRoot").firstElementChild,
    back: bbRefresh,
    save: id => S.db.doc("cards/"+id).prices(byId.get(id).ops),
    finish: saved => bbResult(saved, []),
    left: bbResult});
}
/* Puts the cards back as placeholders and takes their bulk-buy price off. */
function bulkBuyUndo(list){
  if(!list?.length) return;
  const byId = new Map(list.map(d => [d.id, d]));
  return bulkRun({title:`Undo the bulk buy of ${list.length} card${list.length===1?"":"s"}`, ids:[...byId.keys()], keepPick:true,
    words:{doing:"Putting back", did:"Put back", not:"weren't put back"},
    save: async id => {
      if(!S.cards.some(x=>x.id===id)) throw Object.assign(new Error("That card was deleted"), {code:"not_found"});
      await S.db.doc("cards/"+id).prices({remove:[byId.get(id).priceId], fields:{placeholder:true, updatedAt:nowISO()}});
    },
    finish: saved => { toast(`Undone: ${saved.length} card${saved.length===1?" is a placeholder":"s are placeholders"} again`); render(); },
    left: saved => { toast(`${saved.length} of ${list.length} undone. Switch the rest back to Placeholder by hand.`); render(); }});
}

/* ---------- trade evaluator ----------
   Trades with dealers worked out before agreeing to them (public/trade.js): what the dealer gives
   (any card, looked up in the card database with its prices, or typed in) and what I give (cards I
   own, or typed in), graded or not, and cash, with the trade percentage each side's cards are taken
   at. Nothing is saved to the ledger until a trade is recorded (below).
   Several trades can be open at once, each a tab with an optional customer (public/trades.js).
   Editors' open trades are saved on the server a moment after each change (api/open-trades), so
   every device they sign in on shows them, and an open dialog follows changes made elsewhere; a
   copy is always kept in this browser (bl:trades) and saved when the server answers again. View-only
   accounts can work trades out, kept in this browser only. */
const TR_SIDES = ["dealer","mine"];
const TR_NAME = {dealer:"Dealer gives", mine:"I give"};
/* The open trades, and which one is in front. TR is that trade, so what works on one trade works on the open one. */
const TRADES = {list:[], active:null, init:false};
/* Any card and the Trade dealer's search look in TCGdex's English catalog or TCGplayer's Japanese one; the choice is kept and shared by both. */
const FL = {v: store.get("findLang","en")==="ja" ? "ja" : "en"};
const findLangHTML = where => `<div class="seg find-lang" role="group" aria-label="Look in which language" data-flang-in="${where}"><button type="button" data-flang="en"${where==="find" ? ' data-find="lang"' : ""} aria-pressed="${FL.v==="en"}">English</button><button type="button" data-flang="ja"${where==="find" ? ' data-find="lang"' : ""} aria-pressed="${FL.v==="ja"}">Japanese</button></div>`;
/* The sets Scan cards looks in, per language, kept on the device (public/scansets.js), and the sets there are to choose from. */
const SCANSETS = {chosen:window.BinderScanSets.saved(store.get("scanSets", null)), lists:{en:null, ja:null}, busy:{}, error:"", open:false};
const scanSetsPick = list => { SCANSETS.chosen = {...SCANSETS.chosen, [FL.v]:list}; store.set("scanSets", SCANSETS.chosen); };
function setFindLang(v){
  if(v===FL.v) return;
  FL.v = v; store.set("findLang", v);
  document.querySelectorAll("[data-flang]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.flang===FL.v)));
  if(BULK.open){ SCANSETS.error = ""; bulkSetsRender(); void bulkSetsLoad(); }
  if(FIND.open && FIND.mode==="any"){ FIND.any.q = null; anyRun(); }
  if(TR && $("#tr_card")){ TRS = {...TRS, q:"", hits:[], error:""}; if(TR.q.dealer.trim()) trSearch(); else trResults("dealer"); }
}
let TR = null;
const TRP = new Set();    // trades with changes the server hasn't got yet
const TRDISC = new Set(); // trades discarded here that the server hasn't been told about yet
const TRGONE = new Set(); // trades closed on this device since the page opened: their echoes are ignored
const TRNOTES = new Map(); // trade id -> {mine}: my copy, which lost to another device's changes
const TRFULL = new Set(); // trades the server turned away for being one too many: sent again once one closes
/* The dealer side's search of the card database: the text it's for, its hits, and whether it's on its way. */
let TRS = {seq:0, t:0, q:"", busy:false, error:"", hits:[]};
const trBlank = n => ({...window.BinderTrades.blank(n), id:rid(), q:{dealer:"", mine:""}});
const trById = id => TRADES.list.find(t => t.id===id) || null;
const trCard = id => id ? S.cards.find(c => c.id===id) : null;
const trMyValue = c => window.BinderTrade.myCardValue(window.BinderGuestPrice.priceOf(c), valueOf(c));
/* Whether open trades are kept on the server: for people who can edit, with the ledger loaded. */
const trServer = () => !!S.db && canEdit() && S.mode==="ready" && !!window.ledgerApi;
/* Whether this account's trades go to the server once it answers: an editor, or not known yet (the server didn't answer when the page opened). */
const trMaySave = () => !S.me || canEdit();
const trApi = (method, id, body) => window.ledgerApi.call(method, "api/open-trades" + (id ? "/" + encodeURIComponent(id) : ""), body);
const trIsId = id => typeof id==="string" && /^[A-Za-z0-9_-]{1,64}$/.test(id);
/* A trade as kept in the mirror or sent by the server ({id, n, customer, dealer, mine, version}), ready for the dialog (trade.js restore). */
function trNorm(raw){
  const r = window.BinderTrade.restore(raw, null, GRADERS);
  for(const k of TR_SIDES) r[k].items.forEach(it => { it.key = rid(); });
  return {id:raw.id, n:raw.n, customer:String(raw.customer || "").slice(0, window.BinderTrades.MAX_CUSTOMER), ...r, q:{dealer:"", mine:""}, version:Number.isInteger(raw.version) ? raw.version : 0};
}
/* A server copy replacing a trade here keeps the card searches typed on this device. */
const trKeepQ = (fresh, old) => { if(old) fresh.q = old.q; return fresh; };
const trFromView = v => trNorm({id:v.id, n:v.number, customer:v.customer, dealer:v.dealer, mine:v.mine, version:v.version});
/* What a trade holds, for telling whether two copies differ. */
const trContent = t => { const {baseVersion, ...w} = window.BinderTrades.toWire(t); return JSON.stringify(w); };
/* The copy kept in this browser (localStorage bl:trades): every trade, which is in front, and what the server hasn't got yet. */
function trMirror(){
  store.set("trades", {
    active:TRADES.active,
    trades:TRADES.list.map(t => { const {baseVersion, ...w} = window.BinderTrades.toWire(t); return {...w, id:t.id, n:t.n, version:t.version}; }),
    pending:[...TRP], discards:[...TRDISC],
  });
}
/* Starts from the copy in this browser; a trade kept by the earlier version (bl:trade) becomes an open trade. */
function trInit(){
  if(TRADES.init) return;
  TRADES.init = true;
  const BT = window.BinderTrades, m = store.get("trades", null);
  const list = [];
  for(const raw of Array.isArray(m?.trades) ? m.trades : []){
    if(raw && typeof raw==="object" && trIsId(raw.id) && list.length<BT.MAX && !list.some(t => t.id===raw.id)) list.push(trNorm({...raw, n:Number.isInteger(raw.n) && raw.n>0 ? raw.n : BT.nextNumber(list)}));
  }
  for(const id of Array.isArray(m?.pending) ? m.pending : []) if(list.some(t => t.id===id)) TRP.add(id);
  for(const id of Array.isArray(m?.discards) ? m.discards : []) if(trIsId(id)) TRDISC.add(id);
  const old = store.get("trade", null);
  if(old!=null && list.length<BT.MAX){
    const t = BT.fromLegacy(old, BT.nextNumber(list), null, GRADERS);
    if(t){ const n = trNorm({...t, id:rid()}); list.push(n); TRP.add(n.id); }
    try{ localStorage.removeItem("bl:trade"); }catch(_){}
  }
  if(!list.length) list.push(trBlank(1));
  TRADES.list = list;
  TRADES.active = list.some(t => t.id===m?.active) ? m.active : list[0].id;
  TR = trById(TRADES.active);
  trMirror();
}
/* Cards of mine that are gone, sold or traded since are left out of every open trade, but only once the ledger is loaded: before then (or with no server) a card can't be told apart from one that's gone. */
function trPrune(){
  if(S.mode!=="ready") return;
  const own = new Set(S.cards.filter(owned).map(c => c.id));
  for(const t of TRADES.list){
    const keep = t.mine.items.filter(it => !it.cardId || own.has(it.cardId));
    if(keep.length!==t.mine.items.length){ t.mine.items = keep; trChanged(t); if(t===TR && $("#tr_card")) trShow(true); }
  }
}
/* A change to a trade: kept in this browser at once and, for editors, saved on the server a moment later.
   Made while the server can't be reached (or before the ledger is loaded), it's marked as not saved yet,
   and trStart sends it once the server answers, after a reload too. */
function trChanged(t=TR){
  // a late answer for a trade that's been discarded, recorded or replaced must not save it again
  if(!t || trById(t.id)!==t) return;
  if(trMaySave() && (t.version>0 || TRP.has(t.id) || !window.BinderTrades.isEmpty(t))){ TRP.add(t.id); if(trServer()) trSaver.changed(t); }
  trMirror(); trTabs(); trStatus();
}
/* Once the ledger is loaded and the account known, open trades kept here are picked up and the ones the server hasn't got are sent: without the dialog being opened, so a reload doesn't leave them waiting. */
let trStarted = false;
function trStart(){
  if(trStarted || !trServer()) return;
  trStarted = true;
  trInit(); trSendDiscards(); trPrune(); trSendPending();
}
const trSaver = window.BinderTrades.createSaver({
  put: (id, wire) => trApi("PUT", id, wire),
  del: id => trApi("DELETE", id),
  onSaved: (id, v) => { const t = trById(id); if(!t || v.version<t.version) return; t.version = v.version; t.n = v.number; trMirror(); trTabs(); },
  onStatus: id => { if(trSaver.status(id)==="saved") TRP.delete(id); else if(trById(id)) TRP.add(id); trMirror(); trTabs(); trStatus(); },
  onConflict: id => void trConflict(id),
  onClosed: id => trClosedElsewhere(id),
  onInvalid: () => toast("This trade can't be saved as it is: shorten it. It stays on this device."),
  onDenied: () => { toast("This trade can't be saved with this account: it stays on this device."); trRecheckAccount(); },
  onFull: id => { TRFULL.add(id); toast(`At most ${window.BinderTrades.MAX} trades can be open on the server at once: record or discard one, and this one saves.`); },
});
/* Trades with changes the server hasn't got are sent (again): after a reload, or when the server answers. */
function trSendPending(){ if(trServer()) for(const t of TRADES.list) if(TRP.has(t.id) && trSaver.status(t.id)==="saved") trSaver.changed(t); }
/* A trade turned away for being one too many is sent again once another one closes. */
function trRetryFull(){
  if(!trServer()) return;
  for(const id of [...TRFULL]){ TRFULL.delete(id); const t = trById(id); if(t && TRP.has(id)) trSaver.changed(t); }
}
/* A discard the server answered: done (or given up), unless this account may not (null), when it waits for one that may, after a reload too. */
function trDiscarded(id, gone){
  if(gone===null) return trRecheckAccount();
  TRDISC.delete(id); trMirror(); if(gone) trRetryFull();
}
function trSendDiscards(){
  if(!trServer()) return;
  for(const id of [...TRDISC]) void trSaver.discard(id).then(gone => trDiscarded(id, gone));
}
/* The server refused this account a save or discard: ask who it is now, so an account that's view-only now keeps its trades in this browser only. */
let trAsking = false;
function trRecheckAccount(){
  if(trAsking || !window.ledgerApi) return;
  trAsking = true;
  window.ledgerApi.call("GET","api/auth/me").then(setAccount, () => {}).finally(() => { trAsking = false; trTabs(); trStatus(); });
}
/* The server's trades against this device's (trades.js reconcile). `fresh`: the dialog just opened, so empty trades never started are tidied away (unless that's all there is). */
function trApply(views, fresh, since){
  const BT = window.BinderTrades, had = new Set(TRADES.list);
  const r = BT.reconcile(TRADES.list, views.filter(v => !TRGONE.has(v.id) && !TRDISC.has(v.id)), TRP, since);
  const mineById = new Map(TRADES.list.map(t => [t.id, t]));
  // a trade the server has at the version this device has is the same trade: keep the object (and its focus)
  let list = r.trades.map(t => had.has(t) ? t : mineById.get(t.id)?.version===t.version ? mineById.get(t.id) : trKeepQ(trNorm(t), mineById.get(t.id)));
  for(const c of r.conflicts){
    // a save of this trade is on its way: it finds out itself if the server moved on
    if(trSaver.status(c.id)==="saving"){ list = list.map(t => t.id===c.id ? c.mine : t); continue; }
    trSaver.forget(c.id); TRP.delete(c.id);
    const theirs = list.find(t => t.id===c.id);
    if(theirs && trContent(c.mine)!==trContent(theirs)) TRNOTES.set(c.id, {mine:c.mine});
  }
  for(const t of r.closed){ trSaver.forget(t.id); TRP.delete(t.id); TRGONE.add(t.id); toast(`${BT.label(t)} was recorded or discarded on another device.`); }
  if(r.closed.length) trRetryFull();
  if(fresh){ const used = list.filter(t => t.version>0 || TRP.has(t.id) || !BT.isEmpty(t)); if(used.length) list = used; }
  trSet(list);
  trPrune(); trSendPending();
}
/* Replaces the trades; the one in front stays in front if it's still there, else the next one is. */
function trSet(list){
  const was = TRADES.active, old = TRADES.list, prev = TR;
  if(!list.length) list = [trBlank(1)];
  TRADES.list = list;
  if(!list.some(t => t.id===was)){
    const next = window.BinderTrades.afterClose(old, was);
    TRADES.active = list.some(t => t.id===next) ? next : list[0].id;
    trResetSearch();
  }
  TR = trById(TRADES.active);
  trMirror();
  if(TR===prev){ trTabs(); trStatus(); } else trShow(true);
}
async function trSync(fresh){
  if(!trServer()) return;
  // the versions as the list is asked for: a trade saved for the first time meanwhile isn't closed elsewhere
  const since = new Map(TRADES.list.map(t => [t.id, t.version]));
  let r;
  try{ r = await trApi("GET"); }catch(_){ return; }
  trApply(Array.isArray(r?.trades) ? r.trades : [], fresh, since);
}
/* Another device changed this one while this one had changes of its own: its version is shown, mine can be kept. */
async function trConflict(id){
  const mine = trById(id); trSaver.forget(id); TRP.delete(id);
  if(!mine) return;
  let views;
  try{ views = (await trApi("GET")).trades || []; }catch(_){ trSaver.changed(mine); return; }
  const v = views.find(x => x.id===id);
  if(!v) return trClosedElsewhere(id);
  const theirs = trKeepQ(trFromView(v), mine);
  if(trContent(mine)!==trContent(theirs)) TRNOTES.set(id, {mine});
  trSet(TRADES.list.map(t => t.id===id ? theirs : t));
  if(!$("#tr_card")) toast(`${window.BinderTrades.label(theirs)} was changed on another device; open the trade evaluator to see it.`);
}
function trClosedElsewhere(id){
  const t = trById(id); if(!t) return;
  trSaver.forget(id); TRGONE.add(id);
  const lab = window.BinderTrades.label(t);
  trRemove(id); trShow(true);
  toast(`${lab} was recorded or discarded on another device.`);
  trRetryFull();
}
/* Takes a trade out of the open ones; the next one is in front after (an empty Trade 1 when it was the last). */
function trRemove(id){
  const next = window.BinderTrades.afterClose(TRADES.list, id);
  TRADES.list = TRADES.list.filter(t => t.id!==id);
  TRP.delete(id); TRNOTES.delete(id);
  if(!TRADES.list.length){ const b = trBlank(1); TRADES.list.push(b); TRADES.active = b.id; }
  else if(TRADES.active===id) TRADES.active = next;
  TR = trById(TRADES.active);
  trResetSearch(); trMirror();
}
/* A trade the server may have is taken off it too; discarded while it can't be reached, that waits in this browser (bl:trades discards) until it answers, after a reload too. */
function trDiscard(t){
  TRGONE.add(t.id);
  if(trMaySave() && (t.version>0 || TRP.has(t.id))){
    TRDISC.add(t.id);
    if(trServer()) void trSaver.discard(t.id).then(gone => trDiscarded(t.id, gone));
    else trSaver.forget(t.id);
  } else trSaver.forget(t.id);
  trRemove(t.id);
}
/* Changes made on other devices while the page is open. */
window.addEventListener("binder:opentrade", ev => {
  if(!TRADES.init || !trServer()) return;
  const {id, trade} = ev.detail || {};
  if(!trIsId(id) || TRGONE.has(id) || TRDISC.has(id) || (id===TRADES.active && $("#rt_card"))) return;
  // a trade with changes of its own finds out when it's saved (409 and 410)
  if(TRP.has(id)) return;
  const local = trById(id);
  if(!trade){ if(local && local.version>0) trClosedElsewhere(id); else trRetryFull(); return; }
  if(local ? trade.version<=local.version : TRADES.list.length>=window.BinderTrades.MAX) return;
  const fresh = trKeepQ(trFromView(trade), local);
  trSet(local ? TRADES.list.map(t => t.id===id ? fresh : t) : [...TRADES.list, fresh].sort((a, b) => a.n-b.n));
  trPrune();
});
window.addEventListener("binder:reconnected", () => { if(!TRADES.init || !trServer()) return; trSaver.retryAll(); trSendDiscards(); void trSync(false); });
const trPct = k => window.BinderTrade.percent(TR[k].pct) ?? 100;
/* Copies of one card (same printing, variant and grade, both still held) are listed once, at the first one's place. */
const sameCopy = window.BinderCopies.sameCopy({same:window.BinderStack.same, gradeLabel:(g, n) => window.BinderTrade.gradeLabel(g, n), held, owned});
const copiesNote = window.BinderCopies.note;
/* My cards to add: the ones I own and have listed for sale, outside binders hidden from guests, each once
   (with how many copies): [{card, copies}]. */
function trCandidates(){
  const taken = new Set(TR.mine.items.map(it => it.cardId).filter(Boolean));
  const mine = S.cards.filter(c => owned(c) && window.BinderTrade.offered(c, c.binderId ? binderById(c.binderId) : null) && !taken.has(c.id)).sort(window.BinderStack.order);
  return window.BinderSearch.search(mine, TR.q.mine, {limit:6, order:SORTS.loc, same:sameCopy});
}
const trLookups = () => !!window.ledgerApi && S.mode!=="nodb";
/* The dealer's side looks for any card in the card database (src/application/catalog/search-any-card.ts), a moment after typing stops. */
function trSearch(){
  clearTimeout(TRS.t); TRS.seq++;
  const q = TR.q.dealer.trim();
  if(!q || !trLookups()){ TRS = {...TRS, q, busy:false, error:"", hits:[]}; return trResults("dealer"); }
  TRS.busy = true; trResults("dealer");
  const seq = TRS.seq;
  TRS.t = setTimeout(async () => {
    try{
      const r = await window.ledgerApi.call("GET", "api/lookup/search?q=" + encodeURIComponent(q) + "&lang=" + FL.v);
      if(seq!==TRS.seq) return;
      TRS = {...TRS, q, busy:false, error:"", hits:(r.hits || []).slice(0, 8)};
    }catch(err){
      if(seq!==TRS.seq) return;
      TRS = {...TRS, q, busy:false, error:err.message || "The card database didn't answer.", hits:[]};
    }
    trResults("dealer");
  }, 350);
}
function trResults(k){
  const el = $(`[data-trres="${k}"]`); if(!el) return;
  if(!TR.q[k].trim()){ el.innerHTML = ""; return; }
  if(k==="dealer"){
    const hits = TRS.q===TR.q.dealer.trim() ? TRS.hits : [];
    el.innerHTML = !trLookups() ? `<p class="hint tr-none">Card lookups aren't available here. Type the card in instead.</p>`
      : TRS.busy && !hits.length ? `<p class="hint tr-none">Looking it up…</p>`
      : TRS.error ? `<p class="hint tr-none warn-text">${esc(TRS.error)} Type the card in instead.</p>`
      : !hits.length ? `<p class="hint tr-none">No ${FL.v==="ja" ? "Japanese card" : "card"} by that name in ${FL.v==="ja" ? "TCGplayer's Japanese catalog" : "the card database"}. Check the spelling, try just the Pokémon's name, or type it in.</p>`
      : hits.map((h, i) => `<button class="tr-hit" type="button" data-trlook="${i}">${h.thumb?`<img class="thumb" src="${esc(h.thumb)}" alt="" loading="lazy">`:`<span class="thumb"></span>`}<span class="bb-what"><b>${esc(h.name)}</b><span class="hint">${esc(`${h.set} · ${cardNo(h)}`)}</span></span></button>`).join("");
    return;
  }
  const list = trCandidates();
  el.innerHTML = list.length ? list.map(({card:c, copies}) => { const g = window.BinderTrade.gradeLabel(c.grader, c.grade), v = trMyValue(c).value; return `<button class="tr-hit" type="button" data-trpick="${esc(c.id)}">${shown(c)?`<img class="thumb" src="${imgURL(shown(c))}" alt="">`:`<span class="thumb"></span>`}<span class="bb-what"><b>${esc(c.name||"Unnamed card")}</b><span class="hint">${esc([metaLine(c), c.variant, g].filter(Boolean).join(" · "))}</span><span class="hint">${esc(locShort(c) + copiesNote(copies))}</span></span><span class="mono tr-hitv">${esc(money(v))}</span></button>`; }).join("")
    : `<p class="hint tr-none">None of your cards for sale match. Only cards listed for sale are offered, and not ones in binders hidden from guests (cards already in the trade aren't listed either).</p>`;
}
const trInput = (it, f, label, extra="") => `<input data-trf="${f}" value="${esc(it[f])}" aria-label="${esc(label)}" autocomplete="off" ${extra}>`;
function trItemHTML(k, it, i){
  const c = trCard(it.cardId), n = `${TR_NAME[k]}, card ${i+1}`;
  const nums = `<div class="tr-nums">
      <label class="tr-val"><span>$</span>${trInput(it, "value", `${n}: value`, `class="mono" type="text" inputmode="decimal" placeholder="Value"`)}</label>
      <label class="tr-pct">${trInput(it, "pct", `${n}: trade percentage (blank for the side's)`, `class="mono" type="text" inputmode="decimal" placeholder="${esc(window.BinderTrade.pctText(trPct(k)))}"`)}<span>%</span></label>
      <span class="tr-tv mono" data-trv></span>
      <button class="btn sm ghost" type="button" data-trdel="${k}:${it.key}" aria-label="Remove ${esc(n)}" title="Remove this card">✕</button>
    </div><div class="tr-note hint" data-trnote></div>`;
  if(c){
    const g = window.BinderTrade.gradeLabel(c.grader, c.grade);
    return `<div class="tr-item" data-tritem="${k}:${it.key}"><div class="tr-cardrow">${shown(c)?`<img class="thumb" src="${imgURL(shown(c))}" alt="">`:`<span class="thumb"></span>`}<span class="bb-what"><b>${esc(c.name||"Unnamed card")}${g?` <span class="tr-grade">${esc(g)}</span>`:""}</b><span class="hint">${esc([metaLine(c), c.variant].filter(Boolean).join(" · "))}</span><span class="hint">${esc(locShort(c))}</span></span></div>${nums}</div>`;
  }
  const grading = `<select data-trf="grader" aria-label="${esc(n)}: graded by">${opt(GRADERS, it.grader)}</select>
      ${trInput(it, "grade", `${n}: grade`, `class="mono" placeholder="Grade" inputmode="decimal"${it.grader==="Raw"?" disabled":""}`)}`;
  const L = it.look;
  if(L){
    const prs = L.printings || [];
    const printing = prs.length > 1 ? `<select data-trprint aria-label="${esc(n)}: printing">${prs.map((p, j) => `<option value="${j}" ${j===L.pi?"selected":""}>${esc(p.label[0] ? p.label[0].toUpperCase()+p.label.slice(1) : "Regular")}${p.cad!=null?` · ${esc(money(p.cad))}`:""}</option>`).join("")}</select>`
      : `<span class="hint tr-pr1">${esc(prs[0]?.label ? prs[0].label[0].toUpperCase()+prs[0].label.slice(1) : "")}</span>`;
    return `<div class="tr-item looked" data-tritem="${k}:${it.key}"><div class="tr-cardrow">${L.thumb?`<img class="thumb" src="${esc(L.thumb)}" alt="" loading="lazy">`:`<span class="thumb"></span>`}<span class="bb-what"><b>${esc(L.name)}</b><span class="hint">${esc([L.set, L.number].filter(Boolean).join(" · "))}</span></span></div>
      <div class="tr-man">${printing}${grading}</div>${nums}</div>`;
  }
  return `<div class="tr-item manual" data-tritem="${k}:${it.key}"><div class="tr-man">
      ${trInput(it, "name", `${n}: name`, `placeholder="Card, e.g. Umbreon VMAX 215/203" autocapitalize="words" spellcheck="false"`)}
      ${grading}
    </div>${nums}</div>`;
}
function trList(k){
  const el = $(`[data-trlist="${k}"]`); if(!el) return;
  el.innerHTML = TR[k].items.length ? TR[k].items.map((it,i) => trItemHTML(k, it, i)).join("")
    : `<p class="hint tr-empty">${k==="mine" ? "No cards yet. Find yours above, or type one in." : "No cards yet. Find the dealer's card above (any card), or type one in."}</p>`;
  // a looked-up card whose prices hadn't come back (the dialog was closed, or the page reloaded) asks again
  TR[k].items.forEach(it => { if(it.look && !it.look.printings && !it.lookState) void trLookLoad(it); });
}
function trSideHTML(k){
  const mine = k==="mine";
  return `<section class="tr-side" data-trside="${k}" aria-labelledby="tr_h_${k}">
    <h3 id="tr_h_${k}">${TR_NAME[k]} <span class="hint" data-trhead></span></h3>
    <div class="tr-add">
      <input type="search" data-trq="${k}" value="${esc(TR.q[k])}" placeholder="${mine ? "Add one of your cards for sale: name, set or number" : "Find any card: name, set or number"}" aria-label="${mine ? "Find one of your cards for sale to give" : "Find the dealer's card in the card database"}" autocomplete="off" spellcheck="false" enterkeyhint="done">
      ${mine ? "" : findLangHTML("trade")}
      <button class="btn sm" type="button" data-tradd="${k}">+ Type in a card</button>${mine || trLookups() ? `<button class="btn sm" type="button" data-trscan="${k}" title="Scan several cards with the camera and add them here">Scan cards</button>` : ""}
      <div class="tr-res" data-trres="${k}"></div>
    </div>
    <div class="tr-list" data-trlist="${k}"></div>
    <div class="tr-opts">
      <div class="field"><label for="tr_cash_${k}">${mine ? "Cash I add" : "Cash from the dealer"}</label><input id="tr_cash_${k}" class="mono" data-trs="cash" value="${esc(TR[k].cash)}" maxlength="${window.BinderTrades.MAX_FIELD}" type="text" inputmode="decimal" placeholder="$0.00" autocomplete="off"></div>
      <div class="field"><label for="tr_pct_${k}">${mine ? "Dealer takes my cards at" : "Dealer's cards count at"}</label><span class="tr-pctin"><input id="tr_pct_${k}" class="mono" data-trs="pct" value="${esc(TR[k].pct)}" maxlength="${window.BinderTrades.MAX_FIELD}" type="text" inputmode="decimal" placeholder="100" autocomplete="off"><span>%</span></span></div>
    </div>
  </section>`;
}
/* The tabs: each open trade's customer (else Trade N) and what's in it, a dot when it hasn't reached the server. */
function trTabs(){
  const el = $("#tr_tabs"); if(!el) return;
  const BT = window.BinderTrades, had = document.activeElement?.dataset?.trtab;
  el.innerHTML = TRADES.list.map(t => {
    const sel = t.id===TRADES.active, unsaved = trSaveState(t)==="unsaved";
    return `<button class="tr-tab" type="button" role="tab" id="tr_tab_${esc(t.id)}" data-trtab="${esc(t.id)}" aria-selected="${sel}" aria-controls="tr_panel" tabindex="${sel ? 0 : -1}"><b>${esc(BT.label(t))}</b><span class="hint">${esc(BT.summary(t))}</span>${unsaved ? `<span class="tr-unsaved" role="img" aria-label="Not saved yet"></span>` : ""}</button>`;
  }).join("");
  if(had) $(`#tr_tab_${had}`)?.focus();
  const full = TRADES.list.length>=BT.MAX, nw = $("#tr_new");
  nw.disabled = full;
  nw.title = full ? `At most ${BT.MAX} open trades: record or discard one first` : "Start another trade without losing this one";
}
/* Whether a trade is saved: on the server for editors ("" for an empty one never saved), in this browser for view-only
   accounts; for an editor (or an account not known yet) while the server can't be reached, its changes aren't saved yet. */
function trSaveState(t){
  if(trServer()) return t.version===0 && !TRP.has(t.id) ? "" : trSaver.status(t.id);
  if(!trMaySave()) return "local";
  return TRP.has(t.id) ? "unsaved" : "";
}
function trStatus(){
  const el = $("#tr_status"); if(!el || !TR) return;
  const st = trSaveState(TR);
  el.textContent = {local:"Kept in this browser only.", saved:"Saved", saving:"Saving…", unsaved:"Not saved yet: kept on this device, it'll save when the server answers.", invalid:"This trade can't be saved as it is: shorten it (kept on this device).", denied:"This trade can't be saved with this account (kept on this device).", "":""}[st];
  el.dataset.state = st;
}
/* The note under the tabs when another device's version of the trade is showing instead of mine. */
function trNote(){
  const el = $("#tr_note"); if(!el) return;
  el.innerHTML = TRNOTES.has(TR.id) ? `${esc(`${window.BinderTrades.label(TR)} was changed on another device; showing that version.`)} <button class="btn sm" type="button" data-trkeep>Keep mine</button>` : "";
}
function trResetSearch(){ clearTimeout(TRS.t); TRS = {seq:TRS.seq+1, t:0, q:"", busy:false, error:"", hits:[]}; }
/* Shows the trade in front: tabs, customer, both sides, notes. `keep` holds the focus on the same field (the trade changed under it). */
function trShow(keep){
  const card = $("#tr_card"); if(!card || !TR) return;
  const a = document.activeElement;
  const was = keep && a && card.contains(a) ? {id:a.id, side:a.closest("[data-trside]")?.dataset.trside, q:a.dataset.trq!=null, f:a.dataset.trf, i:[...(a.closest("[data-trlist]")?.children || [])].indexOf(a.closest(".tr-item")), pos:a.selectionStart} : null;
  trTabs();
  $("#tr_customer").value = TR.customer;
  $("#tr_sides").innerHTML = trSideHTML("dealer") + trSideHTML("mine");
  $("#tr_panel").setAttribute("aria-labelledby", "tr_tab_" + TR.id);
  TR_SIDES.forEach(trList); trRefresh(); trNote(); trStatus();
  // the search boxes keep their results: the dealer's is looked up again only when this trade's query has none yet (a switch cleared them)
  const dq = TR.q.dealer.trim();
  trResults("mine");
  if(dq && !TRS.busy && TRS.q!==dq) trSearch(); else trResults("dealer");
  $("#tr_tab_" + TR.id)?.scrollIntoView?.({block:"nearest", inline:"nearest"});
  if(was){
    const el = (was.id && document.getElementById(was.id)) || (was.q ? $(`[data-trside="${was.side}"] [data-trq]`) : was.f ? $(`[data-trlist="${was.side}"] .tr-item:nth-child(${was.i + 1}) [data-trf="${was.f}"]`) : null);
    if(el){ el.focus(); if(was.pos!=null) try{ el.setSelectionRange(was.pos, was.pos); }catch(_){} }
  }
}
function trSwitch(id){
  if(id===TRADES.active || !trById(id)) return;
  TRADES.active = id; TR = trById(id);
  trResetSearch(); trMirror(); trShow();
}
function trNewTrade(){
  const BT = window.BinderTrades;
  if(TRADES.list.length>=BT.MAX) return;
  const t = trBlank(BT.nextNumber(TRADES.list));
  TRADES.list.push(t);
  trSwitch(t.id);
  $("#tr_customer")?.focus();
}
function tradeModal(){
  trInit(); trSendDiscards(); trPrune(); trSendPending();
  const BT = window.BinderTrades;
  TR = trById(TRADES.active);
  $("#modalRoot").innerHTML = `<div class="modal" data-mclose><div class="mcard tr-card" id="tr_card" role="dialog" aria-modal="true" aria-labelledby="trTitle">
    <h2 id="trTitle">Trade evaluator</h2>
    <p class="lead">Find the dealer's cards (any card, with today's price, or PriceCharting's for its grade) and yours, add cash, and put in the dealer's percentage ("your cards at 80%"). Values are in CAD. Nothing changes in your ledger until you record the trade. Open several at once, one per customer: ${trServer() ? "each stays open here, on every device you sign in on, until you record or discard it." : "each stays in this browser until you record or discard it."}</p>
    <div class="tr-tabbar"><div class="tr-tabs" id="tr_tabs" role="tablist" aria-label="Open trades"></div><button class="btn sm" type="button" id="tr_new">+ New trade</button></div>
    <p class="tr-conflict" id="tr_note" role="status"></p>
    <div id="tr_panel" role="tabpanel">
      <div class="field tr-cust"><label for="tr_customer">Customer (optional)</label><input id="tr_customer" maxlength="${BT.MAX_CUSTOMER}" autocomplete="off" placeholder="Who is this trade with?"></div>
      <div class="tr-sides" id="tr_sides"></div>
    </div>
    <section class="tr-sum" id="tr_sum" aria-live="polite" aria-label="Breakdown"></section>
    <div class="mfoot"><span class="hint tr-status" id="tr_status" aria-live="polite"></span><button class="btn ghost" type="button" id="tr_clear">Discard trade</button><button class="btn" type="button" data-mclose>Close</button>${S.db && canEdit() ? `<button class="btn primary" type="button" id="tr_record" title="Add the dealer's cards to your ledger and mark yours Traded">Record trade…</button>` : ""}</div>
  </div></div>`;
  const card = $("#tr_card");
  const onEdit = e => {
    const t = e.target;
    if(t.id==="tr_customer"){ TR.customer = t.value; trChanged(); return; }
    const side = t.closest("[data-trside]")?.dataset.trside; if(!side) return;
    if(t.dataset.trq!=null){ TR.q[side] = t.value; if(side==="dealer") trSearch(); else trResults(side); return; }
    if(t.dataset.trs){
      TR[side][t.dataset.trs] = t.value;
      if(t.dataset.trs==="pct") card.querySelectorAll(`[data-trside="${side}"] [data-trf="pct"]`).forEach(x => { x.placeholder = window.BinderTrade.pctText(trPct(side)); });
    }
    const it = trItemOf(t), f = t.dataset.trf;
    if(it && f){
      it[f] = t.value;
      if(f==="value") it.valueFrom = "";
      if(f==="grader"){ const g = t.closest(".tr-man")?.querySelector('[data-trf="grade"]'); if(g){ g.disabled = t.value==="Raw"; if(t.value!=="Raw" && e.type==="change") g.focus(); } }
      if((f==="grader" || f==="grade") && it.look) trLookPrice(it);
    }
    if(it && t.matches("[data-trprint]") && it.look?.printings){ it.look.pi = +t.value; trLookPrice(it); }
    trChanged(); trRefresh();
  };
  card.addEventListener("input", onEdit);
  card.addEventListener("change", e => { if(e.target.matches("select")) onEdit(e); });
  card.addEventListener("click", e => {
    const t = e.target;
    const tab = t.closest("[data-trtab]"); if(tab) return trSwitch(tab.dataset.trtab);
    if(t.closest("#tr_new")) return trNewTrade();
    if(t.closest("[data-trkeep]")){
      const n = TRNOTES.get(TR.id); TRNOTES.delete(TR.id);
      if(n){ TR.customer = n.mine.customer; TR.dealer = n.mine.dealer; TR.mine = n.mine.mine; trChanged(); trShow(); }
      return;
    }
    const fl = t.closest("[data-flang]"); if(fl) return setFindLang(fl.dataset.flang);
    const pk = t.closest("[data-trpick]"); if(pk) return trAddCard(pk.dataset.trpick);
    const lk = t.closest("[data-trlook]"); if(lk) return trAddLooked(TRS.hits[+lk.dataset.trlook]);
    const ra = t.closest("[data-trretry]"); if(ra){ const it = trItemOf(ra); if(it){ it.lookState = null; void trLookLoad(it); } return; }
    const ad = t.closest("[data-tradd]"); if(ad) return trAddTyped(ad.dataset.tradd);
    const sc = t.closest("[data-trscan]"); if(sc) return bulkOpen({kind:"trade", side:sc.dataset.trscan, tradeId:TR.id});
    const dl = t.closest("[data-trdel]"); if(dl){ const [k, key] = dl.dataset.trdel.split(":"); TR[k].items = TR[k].items.filter(x => x.key!==key); trList(k); trResults(k); trChanged(); trRefresh(); return; }
    const ev = t.closest("[data-treven]"); if(ev){ const k = ev.dataset.treven, r = window.BinderTrade.evaluate(TR); TR[k].cash = window.BinderTrade.addCash(TR[k].cash, r.even.cash); $(`#tr_cash_${k}`).value = TR[k].cash; trChanged(); trRefresh(); return; }
    if(t.closest("#tr_record")) return trRecordModal();
    if(t.closest("#tr_clear")){
      if(BT.isEmpty(TR) || confirm(`Discard ${BT.label(TR)}? Its cards, cash and percentages are cleared.`)){ trDiscard(TR); trShow(); }
      return;
    }
  });
  card.addEventListener("keydown", e => {
    const tab = e.target.closest?.("[data-trtab]");
    if(tab){
      const ids = TRADES.list.map(t => t.id), i = ids.indexOf(tab.dataset.trtab), n = ids.length;
      const j = e.key==="ArrowRight" ? (i + 1) % n : e.key==="ArrowLeft" ? (i - 1 + n) % n : e.key==="Home" ? 0 : e.key==="End" ? n - 1 : -1;
      if(j>=0){ e.preventDefault(); trSwitch(ids[j]); $(`#tr_tab_${ids[j]}`)?.focus(); }
      return;
    }
    const k = e.target.dataset?.trq; if(k==null) return;
    if(e.key==="Enter"){
      e.preventDefault();
      if(k==="mine"){ const first = trCandidates()[0]; if(first) trAddCard(first.card.id); }
      else if(!TRS.busy && TRS.q===TR.q.dealer.trim() && TRS.hits[0]) trAddLooked(TRS.hits[0]);
    }
    else if(e.key==="Escape" && TR.q[k]){ e.preventDefault(); e.stopPropagation(); e.target.value = ""; TR.q[k] = ""; if(k==="dealer") trSearch(); else trResults(k); }
  });
  trShow();
  void trSync(true);
}
const trItemOf = el => { const [k, key] = (el.closest("[data-tritem]")?.dataset.tritem || "").split(":"); return k && TR[k] ? TR[k].items.find(x => x.key===key) : null; };
const trFull = k => TR[k].items.length >= window.BinderTrades.MAX_SIDE_CARDS && (toast(`A side of a trade holds at most ${window.BinderTrades.MAX_SIDE_CARDS} cards.`), true);
function trAddCard(id, o={}){
  const c = trCard(id); if(!c || trFull("mine")) return;
  const v = trMyValue(c).value;
  TR.mine.items.push({key:rid(), cardId:c.id, look:null, name:c.name||"", grader:c.grader||"Raw", grade:c.grade||"", value:v==null ? "" : v.toFixed(2), valueFrom:"", pct:""});
  const q = $(`[data-trq="mine"]`);
  if(o.focus!==false){ TR.q.mine = ""; q.value = ""; }
  trList("mine"); trResults("mine"); trChanged(); trRefresh();
  if(o.focus!==false) q.focus();
}
function trAddTyped(k){
  if(trFull(k)) return;
  const it = {key:rid(), cardId:null, look:null, name:"", grader:"Raw", grade:"", value:"", valueFrom:"", pct:""};
  TR[k].items.push(it); trList(k); trChanged(); trRefresh();
  $(`[data-tritem="${k}:${it.key}"] [data-trf="name"]`)?.focus();
}
/* A card from the card database for the dealer's side: added straight away, its prices following. */
function trAddLooked(hit, o={}){
  if(!hit || trFull("dealer")) return;
  const look = {...window.BinderTrade.lookFrom(hit, null), printings:null};
  const it = {key:rid(), cardId:null, look, name:[look.name, look.number].filter(Boolean).join(" "), grader:"Raw", grade:"", value:"", valueFrom:"", pct:""};
  TR.dealer.items.push(it);
  const q = $(`[data-trq="dealer"]`);
  if(o.focus!==false){ TR.q.dealer = ""; q.value = ""; trSearch(); }
  trList("dealer"); trChanged(); trRefresh();
  if(o.focus!==false) q.focus();
}
/* Today's prices for a looked-up card (src/application/catalog/show-any-card.ts), each printing's and its graded ones. */
async function trLookLoad(it){
  const L = it.look; if(!L || it.lookState?.busy) return;
  // the trade this card is in: the answer lands there, even if another trade is in front by then
  const t = TR, here = () => t===TR && !!$("#tr_card");
  it.lookState = {busy:true, error:""}; if(here()) trRefresh();
  try{
    if(!trLookups()) throw new Error("Card lookups aren't available here.");
    const card = await window.ledgerApi.call("GET", "api/lookup/cards/" + encodeURIComponent(L.id));
    const got = window.BinderTrade.lookFrom({id:L.id, name:L.name, set:L.set, number:L.number, thumb:L.thumb}, card);
    L.printings = got.printings; L.pi = got.pi; L.number = L.number || got.number;
    if(!L.thumb && typeof card?.image==="string") L.thumb = card.image;
    it.lookState = null;
    if(!it.value.trim() || it.valueFrom) trLookPrice(it, false, t);
  }catch(err){
    it.lookState = {busy:false, error:err.message || "The card database didn't answer."};
  }
  if(trById(t.id)!==t){
    // the trade was closed meanwhile (nothing to do), or another device's version replaced this object: ask again for its row
    const next = trById(t.id)?.dealer.items.find(x => x.look?.id===L.id && !x.look.printings);
    if(next) void trLookLoad(next);
    return;
  }
  if(!t.dealer.items.includes(it)) return;
  if(here()){
    // its row again with the printings; the inputs keep what's typed (the same item)
    const el = $(`[data-tritem="dealer:${it.key}"]`), had = el?.contains(document.activeElement) ? document.activeElement.dataset.trf : null;
    if(el){ const i = TR.dealer.items.indexOf(it); el.outerHTML = trItemHTML("dealer", it, i); if(had) $(`[data-tritem="dealer:${it.key}"] [data-trf="${had}"]`)?.focus(); }
  }
  trChanged(t); if(here()) trRefresh();
}
/* A looked-up card's value as its printing, grader and grade, when there's a price for it. */
function trLookPrice(it, refresh=true, t=TR){
  if(!it.look?.printings) return;
  const lv = window.BinderTrade.lookValue(it.look, it.grader, it.grade);
  const was = it.value;
  Object.assign(it, window.BinderTrade.followLook(it, lv));
  if(t===TR){ const inp = $(`[data-tritem="dealer:${it.key}"] [data-trf="value"]`); if(inp && it.value!==was) inp.value = it.value; }
  if(refresh){ trChanged(t); if(t===TR) trRefresh(); }
}
/* Each card's trade value and notes, each side's heading, and the breakdown. */
function trRefresh(){
  if(!TR || !$("#tr_card")) return;
  const BT = window.BinderTrade, r = BT.evaluate(TR);
  for(const k of TR_SIDES){
    const sidePct = trPct(k);
    TR[k].items.forEach(it => {
      const el = $(`[data-tritem="${k}:${it.key}"]`); if(!el) return;
      const v = BT.amount(it.value), p = BT.percent(it.pct) ?? sidePct;
      el.querySelector("[data-trv]").innerHTML = v==null ? `<span class="warn-text">No value</span>` : p===100 ? esc(money(v)) : `${esc(BT.pctText(p))}% → <b>${esc(money(BT.cardTrade(v, p)))}</b>`;
      el.dataset.state = v==null ? "novalue" : "";
      const notes = [], c = trCard(it.cardId), L = it.look;
      if(c){ const t = BT.myCardNote(v, window.BinderGuestPrice.priceOf(c), valueOf(c), money); if(t) notes.push(esc(t)); }
      if(L){
        if(it.lookState?.busy) notes.push(esc("Getting today's prices…"));
        else if(it.lookState?.error) notes.push(`<span class="warn-text">${esc(`Couldn't get its prices: ${it.lookState.error}`)}</span> <button class="btn sm" type="button" data-trretry>Try again</button>`);
        else if(L.printings){
          const lv = BT.lookValue(L, it.grader, it.grade);
          if(it.valueFrom) notes.push(esc(`Value: ${it.valueFrom}.`));
          else if(lv.value!=null) notes.push(esc(`${lv.from[0].toUpperCase()}${lv.from.slice(1)}: ${money(lv.value)}.`));
          else notes.push(`<span class="warn-text">${esc(`${lv.why}: put in its value.`)}</span>`);
        }
      }
      const noGrade = c ? null : BT.missingGradeNote(it); if(noGrade) notes.push(`<span class="warn-text">${esc(noGrade)}</span>`);
      const h = notes.join(" "), ne = el.querySelector("[data-trnote]");
      if(ne.dataset.h!==h){ ne.innerHTML = h; ne.dataset.h = h; }
    });
    const s = r[k], head = $(`[data-trside="${k}"] [data-trhead]`);
    head.textContent = s.items || s.cash ? `· ${s.items} card${s.items===1?"":"s"}${s.cash?` + ${money(s.cash)}`:""}` : "";
  }
  $("#tr_sum").innerHTML = trSummary(r);
}
function trSummary(r){
  const BT = window.BinderTrade, d = r.dealer, m = r.mine;
  const warn = () => BT.warnings(r).map(w => `<p class="tr-line warn-text">${esc(w)}</p>`).join("");
  const unread = TR_SIDES.some(k => r[k].unread.cash || r[k].unread.pct || r[k].unread.cardPct);
  if(!d.items && !m.items && !d.cash && !m.cash && !unread) return `<p class="hint">The breakdown shows here once there's something on either side.</p>`;
  // nothing valued yet: no even trade or market result to state
  if(r.verdict==="empty") return `<p class="hint">Put in the cards' values (or cash) to see the breakdown.</p>${warn()}`;
  const cards = s => `${esc(money(s.market))}<small>${s.counted} card${s.counted===1?"":"s"}${s.unvalued?`, ${s.unvalued} with no value`:""}</small>`;
  const pct = s => { const c = BT.pctCell(s); return !c ? "—" : `${esc(c.text)}${c.overall ? "<small>overall (cards differ)</small>" : ""}`; };
  const row = (h, a, b, cls="") => `<tr${cls?` class="${cls}"`:""}><th scope="row">${h}</th><td>${a}</td><td>${b}</td></tr>`;
  let h = `<div class="tr-tablewrap"><table class="tr-table"><thead><tr><th></th><th scope="col">Dealer gives</th><th scope="col">I give</th></tr></thead><tbody>
    ${row("Cards' market value", cards(d), cards(m))}
    ${row("Trade %", pct(d), pct(m))}
    ${row("Trade value", esc(money(d.trade)), esc(money(m.trade)))}
    ${row("Cash", esc(money(d.cash)), esc(money(m.cash)))}
    ${row("Total in trade", `<b>${esc(money(d.total))}</b>`, `<b>${esc(money(m.total))}</b>`, "tot")}
  </tbody></table></div>`;
  // in trade terms: who'd add cash to even it at these percentages
  h += r.even.who==null
    ? `<p class="tr-line tr-even good">At these percentages the trade is even: ${esc(money(m.total))} each way.</p>`
    : `<p class="tr-line tr-even">At these percentages, ${r.even.who==="dealer" ? "the dealer should add" : "you'd add"} <b>${esc(money(r.even.cash))}</b> cash to even it (you put in ${esc(money(m.total))}, the dealer ${esc(money(d.total))}). <button class="btn sm" type="button" data-treven="${r.even.who==="dealer"?"dealer":"mine"}">Add it to ${r.even.who==="dealer"?"the dealer's":"my"} cash</button></p>`;
  // in market value: what I end up with
  const parts = (s, who) => [s.counted ? `${who} cards ${money(s.market)}` : "", s.cash ? `${money(s.cash)} cash` : ""].filter(Boolean).join(" + ") || "nothing";
  const pctOf = r.netPct==null ? "" : ` (${r.netPct>=0?"+":"−"}${BT.pctText(Math.abs(r.netPct))}%)`;
  const verdict = r.verdict==="ahead" ? `You come out <b>${esc(money(r.net))} ahead</b> in market value${esc(pctOf)}.`
    : r.verdict==="behind" ? `You give up <b>${esc(money(-r.net))}</b> in market value${esc(pctOf)}.`
    : `About even in market value${r.net ? ` (${esc(signed(r.net))})` : ""}.`;
  h += `<p class="tr-line tr-verdict" data-verdict="${r.verdict}">${verdict} You get ${esc(money(r.get))} (${esc(parts(d, "the dealer's"))}) and give ${esc(money(r.give))} (${esc(parts(m, "your"))}).</p>`;
  const rates = [];
  if(r.myRate!=null) rates.push(`Your cards go at <b>${esc(BT.pctText(r.myRate))}%</b> of their market value${d.counted ? ", counting the dealer's cards at market" : ""}.`);
  if(r.theirRate!=null) rates.push(`The dealer's cards cost you <b>${esc(BT.pctText(r.theirRate))}%</b> of theirs${m.counted ? ", counting your cards at market" : ""}.`);
  if(rates.length) h += `<p class="tr-line">${rates.join(" ")}</p>`;
  return h + warn();
}

/* ---------- recording a trade ----------
   Once a trade is agreed: the dealer's cards come into the ledger, each where I choose (a binder's
   next free pocket, a display case, the pocket of a placeholder for it, or Not in a binder for now),
   each with its share of what I gave as its Paid price; my cards are marked Traded, each with its
   share of what I got as its sale (trade.js settle). Saved all at once on the server (POST
   api/trades, src/domain/ledger/trade.ts), and undone from the toast or the Sales view. */
let TRR = null;
const TR_NOWHERE = "";
/* The dealer's cards as the record step lists them, with the placeholders each could fill. */
function trrItems(){
  const BT = window.BinderTrade, s = BT.settle(TR);
  const rows = TR.dealer.items.map(it => { const f = BT.newCard(it); return {name:f.name, number:f.number}; });
  const best = window.BinderBulkBuy.match(rows, ledgerCards(), {order:SORTS.loc});
  return TR.dealer.items.map((it, i) => {
    // its own placeholders (the first free one of each printing), and the one it fills alongside the others
    const one = window.BinderBulkBuy.match([rows[i]], ledgerCards(), {order:SORTS.loc})[0];
    const ph = best[i].status==="match" ? trCard(best[i].cardId) : null;
    const phs = [...new Set([ph, ...(one.printings || []).map(p => p.card)].filter(Boolean))];
    return {it, card:BT.newCard(it), paid:s.paid[i], value:BT.amount(it.value), phs, ph:ph?.id || null};
  });
}
const trrLandOpts = (x, v) => [
  ...x.phs.map(c => [`ph:${c.id}`, `Its placeholder: ${locText(c)}${c.variant?` (${c.variant})`:""}`]),
  ...sortedBinders().map(b => [`b:${b.id}`, isCase(b) ? `${b.name} (display case)` : `${b.name}: next empty pocket`]),
  [TR_NOWHERE, "Not in a binder for now"],
].map(([val, lab]) => `<option value="${esc(val)}" ${val===v?"selected":""}>${esc(lab)}</option>`).join("");
function trRecordModal(){
  if(!S.db || !canEdit()) return toast("Saving isn't available in this view.");
  const items = trrItems();
  TRR = {busy:false, land:window.BinderTrade.landings(items.map(x => ({key:x.it.key, ph:x.ph, phIds:x.phs.map(c => c.id)})), TRR?.land, sortedBinders().map(b => b.id))};
  const BT = window.BinderTrade, s = BT.settle(TR);
  const mine = TR.mine.items.map((it, i) => ({it, c:trCard(it.cardId), sold:s.sold[i]}));
  const given = mine.filter(x => x.c && owned(x.c));
  const getRow = x => { const g = BT.gradeLabel(x.card.grader, x.card.grade), L = x.it.look;
    return `<div class="rt-row" data-rtget="${esc(x.it.key)}">
      ${L?.thumb?`<img class="thumb" src="${esc(L.thumb)}" alt="" loading="lazy">`:`<span class="thumb"></span>`}
      <div class="cellname"><b>${esc(x.card.name||"Unnamed card")}${g?` <span class="tr-grade">${esc(g)}</span>`:""}</b><span class="hint">${esc([x.card.set, x.card.number, x.card.variant].filter(Boolean).join(" · "))}</span>
        <span class="rt-amt">${x.value!=null?`Worth ${esc(money(x.value))} · `:""}Paid <b>${esc(money(x.paid))}</b> <span class="hint">its share</span></span></div>
      <div class="field rt-land"><label for="rt_land_${esc(x.it.key)}">Goes to</label><select id="rt_land_${esc(x.it.key)}" data-rtland="${esc(x.it.key)}">${trrLandOpts(x, TRR.land[x.it.key])}</select></div>
    </div>`; };
  const giveRow = x => { if(!x.c) return `<div class="rt-row rt-give"><span class="thumb"></span><div class="cellname"><b>${esc(x.it.name||"Typed-in card")}</b><span class="hint">Not in your ledger, so nothing changes for it.</span></div></div>`;
    if(!owned(x.c)) return `<div class="rt-row rt-give"><span class="thumb"></span><div class="cellname"><b>${esc(x.c.name||"Unnamed card")}</b><span class="warn-text">Already sold or traded: it's left as it is.</span></div></div>`;
    const cb = costBasis(x.c), p = cb.cost!=null ? x.sold - cb.cost : null;
    return `<div class="rt-row rt-give">${shown(x.c)?`<img class="thumb" src="${imgURL(shown(x.c))}" alt="">`:`<span class="thumb"></span>`}
      <div class="cellname"><b>${esc(x.c.name||"Unnamed card")}</b><span class="hint">${esc(locShort(x.c))}</span>
        <span class="rt-amt">Traded for <b>${esc(money(x.sold))}</b>${p!=null?` <span class="${p>=0?"pos":"neg"}">${esc(signed(p))} ${esc(BASIS_LABEL[cb.basis])}</span>`:""}</span></div></div>`; };
  const cash = [s.gaveCash ? `You pay ${money(s.gaveCash)} cash.` : "", s.gotCash ? `The dealer pays you ${money(s.gotCash)} cash.` : ""].filter(Boolean).join(" ");
  $("#modalRoot").innerHTML = `<div class="modal" data-mclose><div class="mcard rt-card" id="rt_card" role="dialog" aria-modal="true" aria-labelledby="rtTitle">
    <h2 id="rtTitle">Record the trade</h2>
    <p class="lead">The cards you get are added to your ledger, each where you choose, with its share of what you gave (${esc(money(s.forTheirs))}) as its Paid price. Your cards are marked Traded, each with its share of what you got (${esc(money(s.forMine))}), and the trade shows on the Sales view, where you can undo it.${cash?` ${esc(cash)}`:""}</p>
    <h3 class="rt-h">You get <span class="hint">${items.length} card${items.length===1?"":"s"}</span></h3>
    <div class="rt-list">${items.length ? items.map(getRow).join("") : `<p class="hint">No cards${s.gotCash?`, ${esc(money(s.gotCash))} cash`:""}.</p>`}</div>
    <h3 class="rt-h">You give <span class="hint">${mine.length} card${mine.length===1?"":"s"}</span></h3>
    <div class="rt-list">${mine.length ? mine.map(giveRow).join("") : `<p class="hint">No cards${s.gaveCash?`, ${esc(money(s.gaveCash))} cash`:""}.</p>`}</div>
    <div class="rt-opts">
      <div class="field"><label for="rt_date">Date</label><input id="rt_date" type="date" value="${today()}"></div>
      <div class="field"><label for="rt_with">Traded with <span class="hint">(optional)</span></label><input id="rt_with" type="text" maxlength="100" placeholder="Dealer or shop" autocomplete="off" value="${esc(TR.customer)}"></div>
    </div>
    <p class="rt-problem warn-text" id="rt_problem" role="status"></p>
    <div class="mfoot"><button class="btn ghost" type="button" id="rt_back">← Back to the trade</button><button class="btn primary" type="button" id="rt_go">Record trade</button></div>
  </div></div>`;
  const check = () => { const why = BT.recordProblem(TR, items.map(x => TRR.land[x.it.key]), given.length); $("#rt_problem").textContent = why; $("#rt_go").disabled = !!why || TRR.busy; };
  const card = $("#rt_card");
  card.addEventListener("change", e => { const k = e.target.dataset.rtland; if(k!=null){ TRR.land[k] = e.target.value; check(); } });
  $("#rt_back").onclick = () => tradeModal();
  $("#rt_go").onclick = () => void trRecord(items);
  check();
}
async function trRecord(items){
  const go = $("#rt_go"); if(!go || go.disabled || TRR.busy) return;
  TRR.busy = true; go.disabled = true; go.textContent = "Recording…";
  const t = TR, id = rid();
  // a save of this trade still on its way must land before the server closes it, or it would open it again
  let openTradeId = trServer() ? t.id : null;
  if(openTradeId){
    await trSaver.settle(openTradeId);
    // the server's copy must still be the one this device has: another device may have changed (or closed) it, and recording mine would close that newer version unseen
    let views = null;
    try{ views = (await trApi("GET")).trades; }catch(_){}
    if(!Array.isArray(views)){
      // the server can't be asked, so it can't be trusted to take the record either
      TRR.busy = false; go.textContent = "Record trade"; go.disabled = false;
      toast("The server didn't answer, so nothing was recorded. Try again in a moment.");
      return;
    }
    const theirs = Array.isArray(views) ? views.find(v => v.id===openTradeId) : null;
    // a sync meanwhile may have replaced this device's copy: the current one is what counts
    const cur = trById(t.id);
    if(!cur || cur!==t || (Array.isArray(views) && ((theirs && theirs.version!==cur.version) || (!theirs && cur.version>0)))){
      if(!cur) trClosedElsewhere(t.id);
      else if(Array.isArray(views) && ((theirs && theirs.version!==cur.version) || (!theirs && cur.version>0))){ if(theirs) await trConflict(cur.id); else trClosedElsewhere(cur.id); }
      else toast(`${window.BinderTrades.label(cur)} changed on another device; check it and record again.`);
      TRR = null; tradeModal();
      return;
    }
    trSaver.forget(openTradeId);
    if(Array.isArray(views) && !theirs) openTradeId = null; // the server never got this one
  }
  const mine = t.mine.items.map(it => { const c = trCard(it.cardId); if(!c || !owned(c)) return null; const cb = costBasis(c); return {cardId:c.id, cost:cb.cost, basis:cb.basis}; });
  const body = window.BinderTrade.recordBody(t, {id, date:$("#rt_date").value || today(), at:nowISO(), who:$("#rt_with").value.trim(), newId:rid, mine, lands:items.map(x => TRR.land[x.it.key]), owner:newCardOwner});
  if(openTradeId) body.openTradeId = openTradeId;
  try{ await S.db.trade(body); }
  catch(e){ TRR.busy = false; go.textContent = "Record trade"; go.disabled = false; if(openTradeId) trChanged(t); writeErr(e); return; }
  // the server closed the open trade with the record; this device lets go of it too
  const others = TRADES.list.length>1;
  TRGONE.add(t.id); trRemove(t.id); TRR = null;
  if(openTradeId) trRetryFull();
  closeModal();
  toast(`Trade recorded: ${body.received.length} card${body.received.length===1?"":"s"} in, ${body.given.length} traded away`, {label:"Undo", run:()=>void undoTrade(id)});
  render();
  // another open trade is next
  if(others) tradeModal();
}
/* Undo a recorded trade (the server puts everything back, src/domain/ledger/trade.ts undoTrade). */
async function undoTrade(id, ask){
  if(ask && !confirm("Undo this trade? Your cards go back where they were, the cards you got are taken out of your ledger, and placeholders they filled are placeholders again.")) return;
  // where each traded card was before the trade, to say when one couldn't go back there
  const was = S.cards.filter(c => c.sale?.trade?.id===id && c.sale.from?.binderId).map(c => ({id:c.id, from:c.sale.from}));
  try{
    await S.db.undoTrade(id);
    const away = was.map(w => ({w, c:S.cards.find(x=>x.id===w.id)})).filter(({w, c}) => c && binderById(w.from.binderId) && !isCase(binderById(w.from.binderId)) && (c.binderId!==w.from.binderId || c.page!==w.from.page || c.slot!==w.from.slot));
    toast(away.length
      ? `Trade undone. ${away.map(({w, c}) => { const there = stackAt(w.from.binderId, w.from.page, w.from.slot)[0]; return `${c.name||"A card"} is in ${locText(c)}: Pocket ${w.from.slot} holds ${there?.name||"another card"} (a pocket only holds copies of one card)`; }).join(". ")}.`
      : "Trade undone: your cards are back");
  }
  catch(e){ writeErr(e); }
  render();
}

/* ---------- drawer ---------- */
function selCard(){ return S.sel==="__new" ? S.draft : S.cards.find(c=>c.id===S.sel); }
/* The open drawer has changes the person hasn't saved (formsync.js) */
const unsaved = () => !!S.sel && window.BinderFormSync.unsaved($("#drawerRoot")?.querySelectorAll("input,select,textarea") || [], S.sel==="__new" ? S.draft : null);
/* Before the open drawer's unsaved changes would be thrown away: true when there are none, or the person says to discard them. */
const discardOk = () => !unsaved() || confirm(S.sel==="__new" ? "Discard this new card? Nothing you entered is saved yet." : "Discard your unsaved changes to this card?");
function openCard(id){ if(!discardOk()) return; S.photoFor=null; S.photoForKey=null; S.pricePick=null; S.pickRes=null; S.sel=id; S.draft=null; S.dirty=false; S.editPrice=null; S.confirm=null; renderMain(); renderDrawer(true); }
/* A card added to a binder starts as the binder's owner's; most cards are Justin's, so he's the
   owner when the binder has none (or the card isn't in a binder). Changeable before saving. */
const newCardOwner = bid => binderById(bid)?.owner || "Justin";
function openNew(loc){
  if(!mayEdit()) return;
  if(!discardOk()) return;
  const bid = loc?.binderId ?? (curBinder()?.id || null);
  const spot = loc?.slot ? loc : (bid ? firstFree(bid) : null);
  S.sel="__new"; S.dirty=true; S.editPrice=null; S.confirm=null;
  S.photoFor = null; S.photoForKey = null; // a photo picked for the last drawer isn't this one's
  S.draft = {id:"__new", key:rid(), name:"", set:"", setCode:"", number:"", rarity:"", variant:"", language:"English", condition:"Near Mint", grader:"Raw", grade:"", artist:"", notes:"", status:"binder", owner:newCardOwner(bid), prices:[], imageId:null, binderId: bid, page: spot?.page||null, slot: spot?.slot||null};
  renderMain(); renderDrawer(true);
}
function closeDrawer(){ S.pricePick=null; S.pickRes=null; S.sel=null; S.draft=null; S.dirty=false; S.editPrice=null; S.confirm=null; renderMain(); renderDrawer(true); }
/* Back (the phone's gesture or the browser's button) closes the drawer, then the Pricing or Selling
   view, instead of leaving the page */
const BACK = window.BackClose.create(history);
const BACK_VIEW = BACK.layer("view", () => { if(PV.open || SV.open){ closeViews(); PV.hover = SV.hover = null; render(); } });
const BACK_CARD = BACK.layer("card", () => { if(!S.sel) return; if(discardOk()) closeDrawer(); else BACK_CARD.sync(true); });
const BACK_BINDERS = BACK.layer("binders", () => closeBinders());
addEventListener("popstate", e => BACK.popstate(e.state));
const opt = (list, v) => list.map(o => { const [val,lab] = Array.isArray(o)?o:[o,o]; return `<option value="${esc(val)}" ${String(v)===String(val)?"selected":""}>${esc(lab)}</option>`; }).join("");
function renderDrawer(force){
  const root = $("#drawerRoot");
  const c = selCard();
  BACK_CARD.sync(!!c);
  if(!c){ root.innerHTML=""; root.dataset.showing=""; return; }
  if(!force && root.dataset.showing===S.sel && $("#cardForm")){ if(S.sel!=="__new") refreshParts(c); return; }
  S.priceTouched=false; S.moveTouched=false; S.watchTouched=false; S.gpTouched=false; root.dataset.showing=S.sel; resetLookup();
  const isNew = S.sel==="__new";
  const sealed = window.BinderSealed.isSealed(c);
  const ro = !canEdit(); // view-only: the same card, with nothing to change it with
  const sets = [...new Set(S.cards.map(x=>x.set).filter(Boolean))].sort();
  const codes = [...new Set(S.cards.map(x=>x.setCode).filter(Boolean))].sort();
  root.innerHTML = `<div class="scrim" data-close></div>
  <aside class="drawer" role="dialog" aria-modal="true" aria-label="Card details">
    <div class="dhead"><div><h2 id="dTitle">${esc(c.name|| (isNew?"New card":"Unnamed card"))}</h2><div class="loc" id="dLoc">${esc(isNew ? (c.binderId?`Goes in ${locText(c)}`:"Not in a binder") : locText(c))}</div></div>
      <button class="btn ghost" type="button" data-close aria-label="Close">✕</button></div>
    <div class="dbody">
      <div class="sec imgrow">
        <div class="bigimg" id="bigImg">${imgInner(c)}</div>
        <div class="valuebox" id="valueBox"></div>
      </div>
      ${!isNew && W.onWatchlist(c) ? watchSection(c) : ""}
      ${photoSection(c)}
      ${isNew || sealed ? "" : `<div class="sec"><h3>Centering and wear</h3><div class="links"><button class="btn sm" type="button" data-center="${esc(c.id)}">Check centering</button></div></div>`}
      <form class="sec" id="cardForm" autocomplete="off">
        <h3>${sealed?"Sealed product details":"Card details"}</h3>
        <div class="form">
          <div class="field full"><label for="f_name">${sealed?"Product name":"Pokémon / card name"}</label><input id="f_name" name="name" value="${esc(c.name)}" placeholder="e.g. Alolan Exeggutor" required></div>
          <div class="field full"><label for="f_set">Set</label><input id="f_set" name="set" list="dl_sets" value="${esc(c.set)}" placeholder="e.g. 30th Celebration"></div>
          ${sealed?`<div class="field"><label for="f_sealedType">Product type</label><select id="f_sealedType" name="sealedType">${opt(window.BinderSealed.TYPES.map(t=>[t.value,t.label]), c.sealedType||"other")}</select></div>`:`<div class="field"><label for="f_setCode">Set code</label><input id="f_setCode" class="mono" name="setCode" list="dl_codes" value="${esc(c.setCode)}" placeholder="30C, MEP, SVI"></div>
          <div class="field"><label for="f_number">Number</label><input id="f_number" class="mono" name="number" value="${esc(c.number)}" placeholder="129/128"></div>
          <div class="field full detailshint" id="detailsHint" aria-live="polite" hidden></div>
          ${isNew?"":missingDetails(c)}
          <div class="field"><label for="f_rarity">Rarity</label><input id="f_rarity" name="rarity" list="dl_rar" value="${esc(c.rarity)}"></div>
          <div class="field"><label for="f_variant">Variant / stamp</label><input id="f_variant" name="variant" value="${esc(c.variant)}" placeholder="Reverse holo, 30th stamp…"></div>`}
          ${sealed?`<div class="field"><label for="f_language">Language</label><select id="f_language" name="language" disabled>${opt(LANGS,c.language||"English")}</select><span class="hint">Set when it was added (its TCGplayer catalog)</span></div>`:`<div class="field"><label for="f_language">Language</label><select id="f_language" name="language">${opt(LANGS,c.language||"English")}</select></div>
          <div class="field"><label for="f_condition">Condition</label><select id="f_condition" name="condition">${opt(CONDITIONS,c.condition||"Near Mint")}</select></div>
          <div class="field"><label for="f_grader">Graded by</label><select id="f_grader" name="grader">${opt(GRADERS,c.grader||"Raw")}</select></div>
          <div class="field"><label for="f_grade">Grade</label><input id="f_grade" class="mono" name="grade" value="${esc(c.grade)}" placeholder="10, 9.5…"></div>
          <div class="field"><label for="f_artist">Illustrator</label><input id="f_artist" name="artist" value="${esc(c.artist)}"></div>
          <div class="field"><label for="f_released">Released</label><input id="f_released" class="mono" value="${esc(c.released)}" readonly placeholder="${S.sel==="__new"?"Filled in after saving":"Not found yet"}" title="When the card's set came out, from TCGdex. Used to sort a binder by release date."></div>`}
          <div class="field"><label for="f_status">Status</label><select id="f_status" name="status">${opt(STATUSES,c.status||"binder")}</select></div>
          <div class="field"><label for="f_owner">Owner</label><select id="f_owner" name="owner">${opt(OWNERS,c.owner||"")}</select></div>
          ${sealed?"":`<div class="field full"${!isNew && W.onWatchlist(c)?" hidden":""}><label class="phswitch"><input type="checkbox" id="f_placeholder" role="switch" ${c.placeholder?"checked":""}><span><b>Placeholder</b> <span class="hint">Holds this pocket for a card you don't have yet. Its price is tracked but not counted in your totals.${isNew||ro?"":" Saves straight away."}</span></span></label></div>`}
          <div class="field full"><label for="f_notes">Notes</label><textarea id="f_notes" name="notes" placeholder="Centering, where you pulled it, trade notes…">${esc(c.notes)}</textarea></div>
        </div>
        <datalist id="dl_sets">${sets.map(s=>`<option value="${esc(s)}">`).join("")}</datalist>
        <datalist id="dl_codes">${codes.map(s=>`<option value="${esc(s)}">`).join("")}</datalist>
        <datalist id="dl_rar">${RARITIES.map(s=>`<option value="${esc(s)}">`).join("")}</datalist>
        ${ro?"":`<div class="formfoot">
          <button class="btn primary" type="submit" id="btnSave" ${window.BinderFormSync.saveDisabled(S)?"disabled":""}>${isNew?"Add card":"Save changes"}</button>
          ${isNew?"":`<span style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">${held(c)?`<button class="btn sm primary" type="button" id="btnQuickSell" ${c.placeholder?"hidden":""}>Quick sell</button>`:""}<button class="btn sm" type="button" id="btnDup" title="Make copies of this card">Duplicate</button><span id="delZone">${delZone()}</span></span>`}
        </div>`}
      </form>
      ${isNew || W.onWatchlist(c) ? "" : guestPriceSection(c)}
      ${isNew || W.onWatchlist(c) ? "" : watchSection(c)}
      ${isNew?"":moveSection(c)+copiesSection(c)}
      ${isNew?`<p class="hint">Add the card first, then log prices and move it around.</p>`:autoSection(c)+priceSection(c)}
      <div class="sec"><h3>Look up prices</h3><div class="links">${lookupLinks(c)}</div></div>
    </div>
  </aside>`;
  if(ro){
    root.querySelectorAll("#cardForm input, #cardForm textarea").forEach(el => { el.readOnly = true; if(el.id!=="f_released") el.placeholder = ""; });
    root.querySelectorAll("#cardForm select, #f_placeholder").forEach(el => el.disabled = true);
  }
  renderPriceSummary(c);
  if(force && isNew) setTimeout(()=>$("#f_name")?.focus(), 30);
}
const imgInner = c => shown(c) ? `<img src="${imgURL(shown(c))}" alt="${esc(c.name)}"><button type="button" class="zoom" data-lbopen aria-label="View photo full screen" title="View full screen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg></button>` : `<span class="face">No photo yet${c.name?`<a href="${esc(window.BinderGoogle.imagesUrl(c))}" target="_blank" rel="noopener">Search Google Images</a>`:""}</span>`;
const findPhotoLink = c => `<a href="${esc(window.BinderGoogle.imagesUrl(c))}" target="_blank" rel="noopener">Find photo on Google</a>`;
const PASTE_PH = "Or copy a picture, then press and hold here and tap Paste.";
const envNotice = () => "";
const canClipRead = () => !!(navigator.clipboard && navigator.clipboard.read);
const picKey = c => [c.imageId, c.officialImageId, c.imagePref].map(x=>x||"").join("|");
const photoSection = c => !canEdit() ? "" : `<div class="sec" id="photoSec" data-img="${esc(picKey(c))}"><h3>Picture</h3>${picChoice(c)}<h3 style="margin-top:12px">Your photo</h3><div class="links">${envNotice("Choose photo, Take photo, Browse files and Paste")}<span class="btn sm filebtn" data-pick>${c.imageId?"Replace photo":"Choose photo"}<input id="photoPicker" data-photo type="file" accept="image/*" aria-label="${c.imageId?"Replace photo":"Choose photo"}"></span><span class="btn sm filebtn" data-pick>Take photo<input data-photo type="file" accept="image/*" capture="environment" aria-label="Take photo"></span><span class="btn sm filebtn" data-pick>Browse files<input data-photo type="file" aria-label="Browse files"></span>${canClipRead()?`<button class="btn sm" type="button" id="btnPasteImg">Paste photo</button>`:""}${c.imageId?`<button class="btn sm ghost" type="button" id="btnRmImg">Remove photo</button>`:""}${findPhotoLink(c)}<div class="pastebox" id="photoPaste" contenteditable="true" role="textbox" aria-label="Paste a photo here">${PASTE_PH}</div><span class="hint" id="imgNote">Choose photo opens your library, Take photo opens the camera, Browse files opens Files. If a button doesn't open anything here, copy the picture and paste it in the box.</span></div></div>`;
/* the details the card databases left blank, with a Google search for them */
function missingDetails(c){
  const m = c.name ? window.BinderGoogle.missing(c).details : [];
  return `<div class="field full hint missingdetails" id="detailsMissing"${m.length?"":" hidden"}>${m.length?`Missing ${esc(m.join(", "))}. <a href="${esc(window.BinderGoogle.detailsUrl(c, m))}" target="_blank" rel="noopener">Search Google</a>`:""}</div>`;
}
const delZone = () => S.confirm==="delete" ? `<span class="confirm">Delete this card and its price history? <button class="btn sm danger solid" type="button" id="btnDelYes">Delete</button><button class="btn sm" type="button" id="btnDelNo">Keep</button></span>` : `<button class="btn sm danger" type="button" id="btnDel">Delete card</button>`;
function refreshParts(c, o={}){
  if(!c || S.sel==="__new") return;
  renderPriceSummary(c);
  const bi=$("#bigImg"); if(bi) bi.innerHTML = imgInner(c);
  const ph=$("#photoSec"); if(ph && ph.dataset.img!==picKey(c) && !S.photoBusy && !pickPending()) ph.outerHTML = photoSection(c);
  const dl=$("#dLoc"); if(dl) dl.textContent = locText(c);
  syncForm(c);
  if(!S.dirty){ const t=$("#dTitle"); if(t) t.textContent = c.name || "Unnamed card"; }
  const psec=$("#priceSec"); if(psec && (o.price || (!S.editPrice && !S.priceTouched))){ psec.outerHTML = priceSection(c); S.priceTouched=false; }
  const msec=$("#moveSec"); if(msec && (o.move || !S.moveTouched)){ msec.outerHTML = moveSection(c); S.moveTouched=false; }
  const csec=$("#copiesSec"), copies=copiesSection(c); if(csec) csec.outerHTML = copies; else if(copies) ($("#moveSec") || $("#cardForm"))?.insertAdjacentHTML("afterend", copies);
  const gsec=$("#gpSec"); if(gsec && (o.gp || !S.gpTouched)){ gsec.outerHTML = guestPriceSection(c); S.gpTouched=false; }
  const wsec=$("#watchSec"); if(wsec && (o.watch || !S.watchTouched)){ wsec.outerHTML = watchSection(c); S.watchTouched=false; }
  const ai=$("#autoInfo"); if(ai) ai.innerHTML = autoInfo(c);
  const dm=$("#detailsMissing"); if(dm) dm.outerHTML = missingDetails(c);
}
/* fields the card's new values reach (a chosen product's variant, say); the person's own edits stay */
function syncForm(c){
  const f = $("#cardForm"); if(!f) return;
  const { KEYS, SELECTS, updates, shownValue, show } = window.BinderFormSync;
  const els = [...KEYS, ...Object.keys(SELECTS)].map(k=>f.elements[k]).filter(Boolean);
  const up = updates(els.map(el => ({name: el.name, value: el.value, defaultValue: shownValue(el)})), c);
  for(const el of els) if(el.name in up) show(el, up[el.name]);
  const rel = $("#f_released"); if(rel) rel.value = c.released || "";
}
function lookupLinks(c){
  const q = [c.name, c.number].filter(Boolean).join(" ").trim() || "pokemon card";
  const qs = encodeURIComponent(q), qp = qs;
  return `<a href="https://www.tcgplayer.com/search/pokemon/product?q=${qs}" target="_blank" rel="noopener">TCGplayer</a>
    <a href="https://www.pricecharting.com/search-products?type=prices&q=${qp}" target="_blank" rel="noopener">PriceCharting</a>
    <a href="https://www.ebay.ca/sch/i.html?_nkw=${qp}&LH_Sold=1&LH_Complete=1" target="_blank" rel="noopener">eBay.ca sold</a>
    <a href="https://www.ebay.com/sch/i.html?_nkw=${qp}&LH_Sold=1&LH_Complete=1" target="_blank" rel="noopener">eBay.com sold</a>
    <a href="${esc(window.BinderGoogle.priceUrl(c))}" target="_blank" rel="noopener">Google</a>`;
}
function renderPriceSummary(c){
  const box = $("#valueBox"); if(!box) return;
  const v = valueOf(c), lp = latestOf(c,["comp","market"]), pd = paidOf(c), sd = soldOf(c);
  const f = window.BinderCondition.factor(c, S.settings);
  const cond = !lp?.auto ? "" : f!==1 ? ` · ${c.condition} ${Math.round(f*100)}% of ${money(toCAD(lp))} near mint`
    : window.BinderCondition.factor(c)!==1 ? " · near-mint price, not scaled by condition" : "";
  const basis = lp ? `${(PTYPES.find(t=>t[0]===lp.type)||[,""])[1]} · ${lp.date||""}${lp.where?` · ${lp.where}`:""}${cond}` : canEdit() ? "Log a sold comp or market price below" : "No price yet";
  const si = saleInfo(c);
  const gain = si ? si.profit : (v != null && pd != null ? v - pd : null);
  const google = v == null && c.name && window.BinderGoogle.missing(c).price ? ` <a class="glink" href="${esc(window.BinderGoogle.priceUrl(c))}" target="_blank" rel="noopener">Search Google for its price</a>` : "";
  box.innerHTML = `<span class="stat"><span class="k">Current value</span></span><span class="big">${money(v)}</span><span class="sub">${esc(basis)}${google}</span>
    <dl class="kv"><dt>Paid</dt><dd>${money(pd)}</dd>${sd!=null?`<dt>Sold for</dt><dd>${money(sd)}</dd>`:""}${gain!=null?`<dt>${si?`Profit ${BASIS_LABEL[si.basis]}`:"Unrealized"}</dt><dd class="${gain>=0?"pos":"neg"}">${gain>=0?"+":""}${money(gain)}</dd>`:""}<dt>Entries</dt><dd>${prices(c).length}</dd></dl>`;
}
/* How the round buttons round (set under Administration → Prices); read again when the page comes back into view */
async function loadRounding(){
  const GP = window.BinderGuestPrice;
  try{
    const next = GP.rounding(await window.ledgerApi.call("GET","api/pricing/rounding"));
    if(next.increment===S.rounding.increment && next.direction===S.rounding.direction) return;
    S.rounding = next;
    if(S.mode==="ready" && S.sel && S.sel!=="__new" && $("#gpSec") && !S.gpTouched) refreshParts(selCard(), {gp:true});
  }catch(_){ /* keep what the page has */ }
}
/* The round buttons: to the next dollar and to the administrator's step, up or down (guestprice.js) */
function roundButtons(){
  const GP = window.BinderGuestPrice;
  return `<div class="btns gpround">${GP.steps(S.rounding).map(step => `<button class="btn sm ghost" type="button" data-gpround="${step}">${GP.roundLabel(step, S.rounding.direction)}</button>`).join("")}</div>`;
}
/* Fills the price box with the amount rounded; a blank box starts from the market value, and with several cards each gets its own */
function roundGuestPrice(step){
  const GP = window.BinderGuestPrice, dir = S.rounding.direction, modal = !!$("#gp_price"), box = $(modal ? "#gp_price" : "#g_price"); if(!box) return;
  const cards = modal ? (S.gp||[]).map(id => S.cards.find(c => c.id===id)).filter(Boolean) : [selCard()].filter(Boolean);
  if(!modal) S.gpTouched = true;
  const note = $("#gpEach"), hideNote = () => { S.gpEach = null; if(note){ note.hidden = true; note.textContent = ""; } };
  const n = GP.parse(box.value);
  if(Number.isNaN(n)) return toast(GP.fromInput(box.value).error);
  if(n!=null){ box.value = GP.round(n, step, dir).toFixed(2); return hideNote(); }
  if(cards.length>1){
    const {prices, skipped} = GP.roundEach(cards, valueOf, step, dir), got = Object.keys(prices).length;
    if(!got) return toast("None of these cards has a market value yet.");
    S.gpEach = step;
    if(note){ note.hidden = false; note.textContent = GP.eachNote(got, skipped, step, dir); }
    return;
  }
  const v = cards.length ? valueOf(cards[0]) : null, r = v==null ? null : GP.round(v, step, dir);
  if(r==null) return toast("Type a price to round: this card has no market value yet.");
  box.value = r.toFixed(2); hideNote();
}
/* Price for guests, in a card's details: what guests see instead of the market value */
function guestPriceSection(c){
  const GP = window.BinderGuestPrice, p = GP.priceOf(c), v = valueOf(c), listed = (c.status||"binder")==="listed" && !c.placeholder;
  if(!canEdit()) return `<div class="sec" id="gpSec"><h3>Price for guests</h3>
    <p class="hint">${p!=null?`Guests see ${money(p)}`:"Guests see its market value, rounded up to the dollar"}.${listed?"":" They only see it while the card is Listed for sale."}</p></div>`;
  return `<div class="sec" id="gpSec"><h3>Price for guests</h3>
    <p class="hint">Guests see this instead of the market value${v!=null?` (now ${money(v)})`:""}. Blank: the market value, rounded up to the dollar.${listed?"":" They only see it while the card is Listed for sale."}</p>
    <div class="watchform">
      <div class="field"><label for="g_price">Price for guests (CAD)</label><input id="g_price" class="mono" inputmode="decimal" autocomplete="off" placeholder="e.g. 3.00" value="${p!=null?esc(p.toFixed(2)):""}"></div>
      ${roundButtons()}
      <div class="btns"><button class="btn sm primary" type="button" id="btnGpSave">Save price</button>${p!=null ? `<button class="btn sm ghost" type="button" id="btnGpClear">Use market price</button>` : ""}</div>
    </div>
  </div>`;
}
async function saveGuestPrice(clear){
  if(S.gpSaving) return;
  const c = selCard(); if(!c || S.sel==="__new") return;
  const r = clear ? {guestPrice:null} : window.BinderGuestPrice.fromInput($("#g_price")?.value);
  if(r.error){ toast(r.error); return; }
  S.gpSaving = true; for(const sel of ["#btnGpSave", "#btnGpClear"]) { const el = $(sel); if(el) el.disabled = true; }
  try{
    if(await updateCard(c.id, {guestPrice:r.guestPrice})){ S.gpTouched = false; refreshParts(selCard(), {gp:true}); toast(r.guestPrice!=null ? `Guests see it at ${money(r.guestPrice)}` : "Guests see its market value"); }
  } finally {
    S.gpSaving = false; for(const sel of ["#btnGpSave", "#btnGpClear"]) { const el = $(sel); if(el) el.disabled = false; }
  }
}
/* Watch price, in a card's details: buy at or below (another copy, or a card not owned yet), sell at or above (a card the person has) */
function watchSection(c){
  const t = W.targets(c), v = valueOf(c), owns = W.owns(c), sent = c.watchAlerts || {};
  const states = W.status(c, v).map(x => `<span class="chip wstate ${x.side}${x.reached?" hit":""}">${x.side==="buy"?"Buy":"Sell"} ${money(x.target)}: ${x.reached ? (sent[x.side]?.target===x.target ? `reached · emailed ${esc(new Date(sent[x.side].at).toLocaleDateString("en-CA"))}` : "reached") : x.gap==null ? "no price yet" : `${money(Math.abs(x.gap))} to go`}</span>`).join("");
  if(!canEdit()) return `<div class="sec" id="watchSec"><h3>Watch price</h3>
    ${W.onWatchlist(c) ? `<div class="watchnote"><p><b>On the watchlist.</b> This card isn't owned: it's in no binder or total, and gets a price every day.</p></div>` : ""}
    ${states ? `<div class="wstates">${states}</div>` : `<p class="hint">No watch price set.</p>`}</div>`;
  return `<div class="sec" id="watchSec"><h3>Watch price</h3>
    ${W.onWatchlist(c) ? `<div class="watchnote"><p><b>On your watchlist.</b> You don't have this card: it's in no binder or total, and gets a price every day.</p><button class="btn sm primary" type="button" id="btnGotIt">I got it: add to my cards</button></div>` : ""}
    <p class="hint">Get an email when its value${v!=null?` (now ${money(v)})`:""} reaches your price: once when it gets there, and again only if it moves back and reaches it again.</p>
    <div class="watchform">
      <div class="field"><label for="w_buy">Buy at or below</label><input id="w_buy" class="mono" inputmode="decimal" autocomplete="off" placeholder="${owns?"to buy another":"e.g. 5.00"}" value="${esc(W.priceText(t.buy))}"></div>
      <div class="field"><label for="w_sell">Sell at or above</label><input id="w_sell" class="mono" inputmode="decimal" autocomplete="off" placeholder="${owns?"e.g. 20.00":"only for cards you have"}" value="${esc(owns ? W.priceText(t.sell) : "")}" ${owns?"":"disabled"}></div>
      <div class="btns"><button class="btn sm primary" type="button" id="btnWatchSave">Save watch</button>${t.buy!=null || t.sell!=null ? `<button class="btn sm ghost" type="button" id="btnWatchStop">Stop watching</button>` : ""}</div>
    </div>
    ${states ? `<div class="wstates">${states}</div>` : ""}
  </div>`;
}
async function saveWatch(stop){
  const c = selCard(); if(!c || S.sel==="__new") return;
  const sell = $("#w_sell");
  const r = stop ? {watch:null} : W.fromInputs($("#w_buy")?.value, sell && !sell.disabled ? sell.value : (W.targets(c).sell==null ? "" : String(W.targets(c).sell)));
  if(r.error){ toast(r.error); return; }
  if(await updateCard(c.id, {watch:r.watch})){ S.watchTouched = false; refreshParts(selCard(), {watch:true}); renderTabs(); toast(r.watch ? `Watching: ${watchWords(r.watch)}` : "Not watching it any more"); }
}
/* the person got a card from the watchlist: it's theirs, not in a binder yet */
async function gotWatched(){
  const c = selCard(); if(!c || !W.onWatchlist(c)) return;
  if(await updateCard(c.id, W.gotIt(c))){
    const ph = $("#f_placeholder"); if(ph){ ph.checked = false; ph.defaultChecked = false; const f = ph.closest(".field"); if(f) f.hidden = false; }
    S.watchTouched = false; render(); refreshParts(selCard(), {watch:true, move:true});
    toast(`${c.name||"Card"} is in your cards now. Choose its binder under Location.`);
  }
}
/* "Binder", or "Binder or case" once there's a display case to choose */
const binderWord = () => S.binders.some(isCase) ? "Binder or case" : "Binder";
const binderOpt = (b, sel, extra="") => `<option value="${esc(b.id)}" ${b.id===sel?"selected":""}>${esc(b.name)}${isCase(b) && !/case/i.test(b.name||"")?" (display case)":""}${extra}</option>`;
function moveSection(c){
  if(!canEdit()) return ""; // the drawer's header says where the card is
  const bs = sortedBinders();
  const bid = c.binderId && binderById(c.binderId) ? c.binderId : "";
  const cb = binderById(bid), inCase = isCase(cb), n = bid && !inCase ? pocketsOf(cb) : 9;
  return `<div class="sec" id="moveSec"><h3>Location <span class="mono" style="letter-spacing:0;text-transform:none;font-weight:400">${esc(locShort(c))}</span></h3>
    <div class="movebox">
      <div class="field"><label for="m_binder">${binderWord()}</label><select id="m_binder">${bs.map(b=>binderOpt(b, bid)).join("")}<option value="" ${bid?"":"selected"}>Not in a binder</option></select></div>
      <div class="field" data-pocketf ${inCase?"hidden":""}><label for="m_page">Page</label><input id="m_page" class="mono" type="number" min="1" inputmode="numeric" value="${esc(c.page||1)}" ${bid?"":"disabled"}></div>
      <div class="field" data-pocketf ${inCase?"hidden":""}><label for="m_slot">Pocket</label><select id="m_slot" class="mono" ${bid?"":"disabled"}>${Array.from({length:n},(_,i)=>`<option value="${i+1}" ${c.slot===i+1?"selected":""}>${i+1}</option>`).join("")}</select></div>
      <div class="note" id="moveNote"></div>
      <div class="btns"><button class="btn" type="button" id="btnMove">Move card</button><button class="btn ghost sm" type="button" id="btnFree" ${inCase?"hidden":""}>Next empty pocket</button><button class="btn ghost sm" type="button" id="btnSwap" title="Then tap the card or empty pocket to trade places with. A pocket's copies swap together.">Swap with…</button>${bid && !inCase && c.page && c.slot?`<button class="btn ghost sm" type="button" id="btnCopyHere" title="Make another copy of this card in this pocket">Add a copy here</button>`:""}${bid?`<button class="btn ghost sm" type="button" id="btnTakeOut">Take out of ${inCase?"case":"binder"}</button>`:""}</div>
    </div></div>`;
}
/* a pocket with several copies: each one's condition or grade, owner, status and value; tap one to open it */
function copiesSection(c){
  const list = c.binderId && c.page && c.slot ? stackAt(c.binderId, c.page, c.slot) : [];
  if(list.length < 2 || !list.some(x=>x.id===c.id)) return "";
  const top = list[0], BS = window.BinderStack;
  const row = x => {
    const g = window.BinderTrade.gradeLabel(x.grader, x.grade), v = valueOf(x), st = (STATUSES.find(y=>y[0]===x.status)||[,""])[1];
    const odd = !BS.same(top, x);
    return `<li><button type="button" class="copyrow${x.id===c.id?" here":""}${odd?" odd":""}" data-copy="${esc(x.id)}"${x.id===c.id?` aria-current="true"`:""}>
      <span class="cr-main"><b>${esc(g || x.condition || "No condition")}</b>${x.owner?` <span class="cr-owner">${esc(x.owner)}</span>`:""}</span>
      <span class="cr-chips">${x.status && x.status!=="binder" ? `<span class="chip ${esc(x.status)}">${esc(st)}</span>` : ""}${x.placeholder?`<span class="chip placeholder">Placeholder</span>`:""}${x.id===c.id?`<span class="chip here">This one</span>`:""}</span>
      <span class="cr-val mono">${v!=null?esc(money(v)):"—"}</span>
      ${odd && canEdit()?`<span class="cr-odd">Different card: move it to another pocket</span>`:""}
    </button></li>`;
  };
  return `<div class="sec" id="copiesSec"><h3>In this pocket · ${list.length} ${BS.mixed(list)?"cards":"copies"}</h3>
    ${BS.mixed(list)?`<p class="hint">Different cards share this pocket.${canEdit()?" Open a card that doesn't belong and move it to another pocket with Move card or Next empty pocket.":""}</p>`:""}
    <ul class="copies">${list.map(row).join("")}</ul></div>`;
}
function priceRowView(p){
  const t = PTYPES.find(x=>x[0]===p.type) || [p.type,p.type];
  if(S.editPrice===p.id) return `<div class="prow editing" data-pid="${esc(p.id)}">${priceFields("e", p)}<div class="formfoot" style="margin-top:8px"><span></span><span style="display:flex;gap:6px"><button class="btn sm" type="button" data-pcancel>Cancel</button><button class="btn sm primary" type="button" data-psave="${esc(p.id)}">Save entry</button></span></div></div>`;
  const conf = S.confirm==="p:"+p.id;
  return `<div class="prow" data-pid="${esc(p.id)}">
    <span class="date">${esc(p.date||"—")}</span>
    <span><span class="chip ${esc(p.type)}">${esc(t[1])}</span></span>
    <span class="amt">${money(p.amount, p.currency)}${p.currency==="USD"?`<small>≈ ${money(toCAD(p))}</small>`:""}</span>
    <span class="acts">${!canEdit()?"":conf?`<button class="btn sm danger solid" type="button" data-pdelyes="${esc(p.id)}">Delete</button><button class="btn sm" type="button" data-pdelno>Keep</button>`:`<button class="btn sm ghost" type="button" data-pedit="${esc(p.id)}" aria-label="Edit entry">Edit</button><button class="btn sm ghost" type="button" data-pdel="${esc(p.id)}" aria-label="Delete entry">✕</button>`}</span>
    ${(p.where||p.note)?`<span class="where" style="grid-column:1/-1">${esc(p.where||"")}${p.note?`<small>${esc(p.note)}</small>`:""}</span>`:""}
  </div>`;
}
const WHERE_PRICES = ["eBay","TCGplayer","PriceCharting","Facebook Marketplace","Local card shop","Card show","Collectr","Trade"];
function priceFields(pre, p={}){
  return `<div class="pricebox">
    <div class="field"><label for="${pre}_type">Type</label><select id="${pre}_type">${opt(PTYPES,p.type||"market")}</select></div>
    <div class="field"><label for="${pre}_amount">Amount</label><input id="${pre}_amount" class="mono" type="number" step="0.01" min="0" inputmode="decimal" value="${p.amount!=null?esc(p.amount):""}" placeholder="0.00"></div>
    <div class="field"><label for="${pre}_cur">Currency</label><select id="${pre}_cur">${opt(["CAD","USD"],p.currency||"CAD")}</select></div>
    <div class="field"><label for="${pre}_date">Date</label><input id="${pre}_date" type="date" value="${esc(p.date||today())}"></div>
    <div class="field w2"><label for="${pre}_where">Where</label>${window.BinderWhere.html(pre+"_where", WHERE_PRICES, p.where ?? (pre==="n"?"PriceCharting":""), "eBay, TCGplayer, FB Marketplace, card show…")}</div>
    <div class="field full"><label for="${pre}_note">Note</label><input id="${pre}_note" value="${esc(p.note||"")}" placeholder="Condition, grade, lot of 3, shipping incl…"></div>
  </div>`;
}
function priceSection(c){
  const list = prices(c), mine = list.filter(p=>!p.auto), daily = list.filter(p=>p.auto);
  const dailyLog = daily.length ? `<details class="autolog" id="autoLog"${S.autoLogOpen?" open":""}><summary>Daily prices · ${daily.length} day${daily.length===1?"":"s"}, latest ${esc(money(daily[0].amount))} on ${esc(daily[0].date||"")}</summary><div class="plog">${daily.map(priceRowView).join("")}</div></details>` : "";
  // Daily prices from more than one source can be worked out again without one that was the wrong card.
  const fixPast = daily.length && canEdit() && window.BinderPastPrices.sources(list).length > 1 ? `<div class="links" style="margin-top:6px"><button class="btn sm" type="button" data-fixpast="${esc(c.id)}">Fix past daily prices…</button></div>` : "";
  return `<div class="sec" id="priceSec"><h3>Price log <span class="hint" style="letter-spacing:0;text-transform:none;font-weight:400">newest first</span></h3>
    ${mine.length?`<div class="plog" id="plog">${mine.map(priceRowView).join("")}</div>`:daily.length?"":`<p class="hint" style="margin:0">No prices logged yet.</p>`}${dailyLog}${fixPast}
    ${!canEdit()?"":`<div style="margin-top:14px;border:1px dashed var(--line);border-radius:8px;padding:12px">
      <h3 style="margin-bottom:8px">Add a price</h3>
      ${priceFields("n")}
      <div class="formfoot" style="margin-top:10px"><span class="hint">“Market price” and “Sold comp” set the card's value. “I sold it” marks the card sold.</span><button class="btn primary sm" type="button" id="btnAddPrice">Add entry</button></div>
    </div>`}</div>`;
}
function readPriceFields(pre){
  const amount = parseFloat($("#"+pre+"_amount").value);
  if(isNaN(amount) || amount < 0){ toast("Enter an amount, like 42.50."); $("#"+pre+"_amount").focus(); return null; }
  return { type: $("#"+pre+"_type").value, amount: Math.round(amount*100)/100, currency: $("#"+pre+"_cur").value, date: $("#"+pre+"_date").value || today(), where: window.BinderWhere.read($("#"+pre+"_where"), $("#"+pre+"_where_custom")), note: $("#"+pre+"_note").value.trim() };
}
function readForm(){
  const f = $("#cardForm"); const o = {};
  // A sealed item's form has no set code, number, grade… : only the fields that are there are read.
  ["name","set","setCode","number","rarity","variant","language","condition","grader","grade","artist","status","owner","notes","sealedType"].forEach(k => { const el = f.elements[k]; if(el) o[k] = (el.value||"").trim(); });
  return o;
}


/* ---------- automatic prices and official images ---------- */
// (Cardmarket is no longer a source; its label names old daily prices that included it.)
const SRC = {pricecharting:"PriceCharting", tcgplayer:"TCGplayer", cardmarket:"Cardmarket"};
const isLinked = p => !!p && (p.source==="pricecharting" || p.source==="tcgplayer") && !!p.id;
const dailyPrices = c => (Array.isArray(c.prices)?c.prices:[]).filter(p=>p.auto && typeof p.amount==="number").sort((a,b)=>(a.date||"").localeCompare(b.date||""));
const picChoice = c => !c.officialImageId
  ? `<p class="hint" style="margin:0">${window.BinderSealed.isSealed(c) ? "The official picture is added automatically from TCGplayer." : "The official high-resolution picture is added automatically once the card is found in the card database or on a price site."}</p>`
  : `<div class="seg" role="group" aria-label="Picture to show"><button type="button" data-pic="official" aria-pressed="${shown(c)===c.officialImageId}">Official image</button><button type="button" data-pic="photo" aria-pressed="${shown(c)!==c.officialImageId}" ${c.imageId?"":"disabled title=\"Add a photo below first\""}>Your photo</button></div>`;
function sparkline(list){
  if(list.length < 2) return "";
  const w = 300, h = 64, pad = 5, vals = list.map(p=>p.amount), lo = Math.min(...vals), hi = Math.max(...vals), span = hi-lo || 1;
  const pts = list.map((p,i)=>[pad + i*(w-2*pad)/(list.length-1), h-pad - (p.amount-lo)*(h-2*pad)/span].map(n=>n.toFixed(1)).join(",")).join(" ");
  const first = list[0], last = list[list.length-1];
  return `<figure class="spark"><svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Daily price from ${esc(first.date)} to ${esc(last.date)}: ${esc(money(first.amount))} to ${esc(money(last.amount))}"><polyline points="${pts}"/></svg>
    <figcaption><span>${esc(first.date)}<b>${esc(money(first.amount))}</b></span><span>low ${esc(money(lo))} · high ${esc(money(hi))}</span><span>${esc(last.date)}<b>${esc(money(last.amount))}</b></span></figcaption></figure>`;
}
function candList(list, from, empty){
  if(!list || !list.length) return `<p class="hint">${esc(empty || "Nothing found. Try a different search, like the card name and number.")}</p>`;
  return `<ul class="cands">${list.map((x,i)=>`<li>${x.thumb?`<img src="${esc(x.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:`<span class="thumb"></span>`}<div><b>${esc(x.title)}</b><span>${esc(x.set||"")}${x.number?` · #${esc(x.number)}`:""}</span><span>${esc(SRC[x.source]||x.source)}${x.usd!=null?` · US$${Number(x.usd).toFixed(2)}`:""}${x.url?` · <a href="${esc(x.url)}" target="_blank" rel="noopener">view</a>`:""}</span></div><button class="btn sm primary" type="button" data-cand="${from}:${i}">Use this</button></li>`).join("")}</ul>`;
}
const productLine = l => `<p class="autoline"><a href="${esc(l.url||"#")}" target="_blank" rel="noopener">${esc(SRC[l.source])}: ${esc(l.title||"")}${l.set?` · ${esc(l.set)}`:""}</a> <span class="chip">${l.linkedBy==="user"?"you chose this":"matched automatically"}</span></p>`;
/** Whether the server has PriceCharting's API token (Administration → Prices). */
const pcReady = () => pricingStatus().pricecharting !== false;
/** The card's product on its other price site, whose price is compared with the main one's. */
function pairInfo(p){
  const site = p.source==="pricecharting" ? "tcgplayer" : "pricecharting", q = p.pair && p.pair.source===site ? p.pair : null, name = SRC[site];
  const edit = canEdit();
  if(q && q.off) return `<p class="hint pairline">${esc(name)} isn't used for this card.${edit?` <button class="btn sm ghost" type="button" data-pr="pairauto">Use ${esc(name)} again</button>`:""}</p>`;
  const off = edit ? `<button class="btn sm ghost" type="button" data-pr="pairoff">Don't use ${esc(name)}</button>` : "";
  if(q && q.id) return `${productLine(q)}${q.error?`<p class="hint pairline">${esc(q.error)}</p>`:""}`;
  // TCGplayer's products and prices come from the TCGdex card database, which names them.
  if(site==="tcgplayer") return `<p class="hint pairline">TCGplayer: the card database names no TCGplayer product for this card, so its price isn't compared.</p>`;
  if(!pcReady()) return `<p class="hint pairline">PriceCharting isn't set up on this server, so its price isn't compared.</p>`;
  if(q) return `<p class="hint pairline">${esc(name)}: no certain match, so only ${esc(SRC[p.source])}'s price is used.${edit?` Choose its product with Change match to compare both. ${off}`:""}</p>`;
  return `<p class="hint pairline">${esc(name)} is searched at the next update, to compare its price.</p>`;
}
/** "US$20.00 from TCGplayer; PriceCharting US$13.20" (or "US$12.80, blended from …"): which source's price an automatic entry is, and the others'. */
function quoteText(e){
  if(e.usd==null) return "";
  if(e.grade) return ` (PriceCharting's ${e.grade} price, US$${Number(e.usd).toFixed(2)})`;
  const all = Object.entries(e.quotes||{}).map(([s,v])=>`${SRC[s]||s} US$${Number(v).toFixed(2)}`);
  if(e.where==="Blend") return ` (US$${Number(e.usd).toFixed(2)}, blended from ${all.join(", ")})`;
  const others = Object.entries(e.quotes||{}).filter(([s])=>SRC[s]!==e.where).map(([s,v])=>`${SRC[s]} US$${Number(v).toFixed(2)}`);
  return ` (US$${Number(e.usd).toFixed(2)}${e.where?` from ${e.where}`:""}${others.length?`; ${others.join(", ")}`:""})`;
}
const graded = c => !!c.grader && c.grader!=="Raw" && !!String(c.grade||"").trim();
/** The card uses TCGplayer's price alone when it has one (pricing.prefer); TCGplayer turned off for it. */
const prefersTcg = c => c.pricing?.prefer==="tcgplayer";
const tcgOff = p => p?.pair?.source==="tcgplayer" && !!p.pair.off;
/** The latest automatic price, what it is, and how the card's value follows from it. */
function latestLine(c, last){
  const at = `Latest ${esc(money(last.amount))}`, on = ` on ${esc(last.date)}${esc(quoteText(last))}`;
  if(last.grade) return `${at}${on} for this ${esc(c.grader)} ${esc(c.grade)} card. A graded card is valued at PriceCharting's price for its grade, or the nearest grade it has, updated every day; the last 30 days are kept.`;
  const f = window.BinderCondition.factor(c, S.settings);
  const cond = f!==1 ? `, so ${esc(money(window.BinderCondition.adjust(c, last, S.settings)))} for this ${esc(c.condition)} copy (${Math.round(f*100)}%)`
    : window.BinderCondition.factor(c)!==1 ? `, used in full for this ${esc(c.condition)} copy (scaling by condition is off in Settings)` : "";
  const ungraded = graded(c) ? ` PriceCharting has no graded price for this card${pcReady()?"":" (it isn't set up on this server)"}, so its ungraded price is used.` : "";
  return `${at} near mint${on}${cond}. ${methodText(c)} Updated every day; the last 30 days are kept.${ungraded}`;
}
/* How daily prices are worked out (Administration → Prices; public/blend.js), in a sentence. */
const priceMethod = () => window.BinderBlend.settings(S.pricing?.priceMethod);
function methodText(c){
  if(c && prefersTcg(c) && !graded(c)) return "TCGplayer's price is used for this card (PriceCharting's on a day TCGplayer has none), instead of the method set under Administration → Prices.";
  const m = priceMethod(), w = m.weights, t = m.tolerance;
  if(m.method==="highest") return `The higher of PriceCharting's and TCGplayer's prices is used, unless it's more than ${t}% from PriceCharting's; then PriceCharting's is.`;
  if(m.method==="pricecharting") return "PriceCharting's price is used (TCGplayer's when it has none).";
  const total = w.pricecharting + w.tcgplayer, share = x => total > 0 ? Math.round(x / total * 100) : 50;
  return `It's a blend: PriceCharting ${share(w.pricecharting)}%, TCGplayer ${share(w.tcgplayer)}%, leaving out a source more than ${t}% from PriceCharting's price.`;
}
/** The card's choice of TCGplayer's price alone, and the way back. Not for graded cards or when TCGplayer is turned off for the card. */
function preferLine(c){
  if(graded(c) || tcgOff(c.pricing) || !prefersTcg(c)) return "";
  return `<p class="hint pairline">TCGplayer's price is used for this card when it has one.${canEdit()?` <button class="btn sm ghost" type="button" data-pr="prefermethod">Use both prices again</button>`:""}</p>`;
}
function autoInfo(c){
  const p = c.pricing || null, daily = dailyPrices(c), last = daily[daily.length-1];
  const busy = S.priceBusy===c.id ? `<p class="hint">Working…</p>` : "";
  const edit = canEdit(), links = h => edit ? `<div class="links">${h}</div>` : "";
  // A sealed item is priced at TCGplayer's market price for the product it was added with, and at the
  // PriceCharting product the person chose (its pair), combined by the price method.
  if(window.BinderSealed.isSealed(c)){
    const what = p && isLinked(p) ? `<a href="${esc(p.url||"#")}" target="_blank" rel="noopener">${esc(p.title||c.name||"its product")}</a>` : "";
    const pc = p?.pair?.source==="pricecharting" && p.pair.id && !p.pair.off ? p.pair : null;
    const pcLine = pc ? `${productLine(pc)}${pc.error?`<p class="hint pairline">${esc(pc.error)}</p>`:""}`
      : pcReady() ? `<p class="hint pairline">PriceCharting: no product chosen, so only TCGplayer's price is used.</p>`
      : `<p class="hint pairline">PriceCharting isn't set up on this server, so only TCGplayer's price is used.</p>`;
    const both = last && Object.keys(last.quotes||{}).length>1 ? ` ${esc(methodText())}` : "";
    return `${what ? `<p class="autoline">TCGplayer market price for ${what}${p.checkedAt?` · checked ${esc(String(p.checkedAt).slice(0,10))}`:""}</p>` : `<p class="autoerr">Not linked to a TCGplayer product, so it isn't priced.${edit?" Add it again with Add sealed.":""}</p>`}
    ${pcLine}
    ${last?`<p class="hint" style="margin:4px 0 0">Latest ${esc(money(last.amount))} on ${esc(last.date)}${esc(quoteText(last))}.${both} Updated every day; the last 30 days are kept.</p>`:`<p class="hint" style="margin:4px 0 0">No price yet.</p>`}
    ${p?.error?`<p class="autoerr">${esc(p.error)}</p>`:""}${sparkline(daily)}${busy}
    ${links(`<button class="btn sm" type="button" data-pr="refresh">Update now</button>${pcReady()&&what&&held(c)?`<button class="btn sm" type="button" data-pr="pick">${pc?"Change":"Choose"} PriceCharting product</button>`:""}${pc&&held(c)?`<button class="btn sm ghost" type="button" data-pr="pairoff">Don't use PriceCharting</button>`:""}`)}`;
  }
  if(isLinked(p)) return `${productLine(p)}${pairInfo(p)}${preferLine(c)}
    ${last?`<p class="hint" style="margin:4px 0 0">${latestLine(c, last)}</p>`:`<p class="hint" style="margin:4px 0 0">No price yet.</p>`}
    ${p.error?`<p class="autoerr">${esc(p.error)}</p>`:""}${sparkline(daily)}${busy}
    ${links(`<button class="btn sm" type="button" data-pr="refresh">Update now</button><button class="btn sm" type="button" data-pr="pick">Change match</button>${p.pair&&p.pair.id&&!p.pair.off?`<button class="btn sm ghost" type="button" data-pr="pairoff">Don't use ${esc(SRC[p.pair.source])}</button>`:""}${!prefersTcg(c)&&!graded(c)&&!tcgOff(p)?`<button class="btn sm ghost" type="button" data-pr="prefertcg">Use TCGplayer's price</button>`:""}<button class="btn sm ghost" type="button" data-pr="off">Turn off</button>`)}`;
  if(p && p.source==="off") return `<p class="hint" style="margin:0">Automatic pricing is off for this card, so its value comes from the ${edit?"prices you log":"price log"}.</p>${busy}${links(`<button class="btn sm" type="button" data-pr="auto">Turn it back on</button>`)}`;
  if(p && p.source==="none") return `${last?`<p class="hint" style="margin:0 0 4px">Latest ${esc(money(last.amount))} near mint on ${esc(last.date)}${esc(quoteText(last))}, from the card database's prices.</p>${sparkline(daily)}`:""}<p class="autoerr">${pcReady()?`No certain match on PriceCharting.${edit?" If one of these is the card, choose it.":""}`:"PriceCharting isn't set up on this server, and the card database has no price for this card."}</p>${p.error?`<p class="autoerr">${esc(p.error)}</p>`:""}${edit?candList(p.candidates||[], "stored"):""}${busy}${links(`<button class="btn sm" type="button" data-pr="pick">Search</button><button class="btn sm ghost" type="button" data-pr="off">Turn off</button>`)}`;
  return `<p class="hint" style="margin:0">This card is matched to PriceCharting and to the card database's TCGplayer product at the next daily update, and priced from their prices.${edit?" You can do it now.":""}</p>${p&&p.error?`<p class="autoerr">${esc(p.error)}</p>`:""}${busy}${links(`<button class="btn sm primary" type="button" data-pr="refresh">Find its price now</button><button class="btn sm" type="button" data-pr="pick">Choose the match</button>`)}`;
}
const pickerQuery = c => S.pickQ ?? (window.BinderSealed.isSealed(c) ? window.BinderSealed.pcQuery(c) : [c.name, String(c.number||"").split("/")[0]].filter(Boolean).join(" "));
function pickerHTML(c){
  const r = S.pickRes;
  const sealed = window.BinderSealed.isSealed(c);
  const lead = sealed ? `Choose this item's PriceCharting product. Its price is combined with TCGplayer's: ${esc(methodText())} Every item of this TCGplayer product gets it.`
    : `Choose the card's PriceCharting product, or the TCGplayer product the card database names for it. Its price is compared with the other one's, and the higher is used.${pcReady()?"":" PriceCharting isn't set up on this server, so only the card database's product is offered."}`;
  return `<div class="picker"><p class="hint" style="margin:0 0 6px">${lead}</p><form class="search" id="pickForm" role="search"><input id="pickQ" type="search" value="${esc(pickerQuery(c))}" aria-label="Search PriceCharting"><button class="btn sm" type="submit">Search</button></form>
    ${r==="loading"?`<p class="hint">Searching PriceCharting…</p>`:r&&r.error?`<p class="autoerr">${esc(r.error)}</p>`:Array.isArray(r)?candList(r,"search",sealed?"Nothing found. Try the set and product type, like Surging Sparks booster box.":undefined):""}
    <button class="btn sm ghost" type="button" data-pr="cancel">Close search</button></div>`;
}
const autoSection = c => `<div class="sec" id="autoSec"><h3>Automatic price</h3><div id="autoInfo">${autoInfo(c)}</div><div id="pickZone">${canEdit()&&S.pricePick===c.id?pickerHTML(c):""}</div></div>`;
const renderPicker = () => { const z=$("#pickZone"), c=selCard(); if(z && c) z.innerHTML = canEdit() && S.pricePick===c.id ? pickerHTML(c) : ""; };
const renderAutoInfo = () => { const a=$("#autoInfo"), c=selCard(); if(a && c) a.innerHTML = autoInfo(c); };
async function priceCall(method, url, body){
  try{ return await window.ledgerApi.call(method, url, body); }
  catch(e){ toast(e?.message || "That didn't work. Try again."); throw e; }
}
const PAIR = {pairoff:"off", pairauto:"auto"};
const PREFER = {prefertcg:"tcgplayer", prefermethod:"method"};
const OUTCOME = {updated:"Price updated", needsMatch:"No certain match found. Choose one from the list.", noPrice:"Matched, but the site has no price for it yet.", failed:"The price site didn't answer. It'll try again tomorrow.", skipped:"Sold and traded cards aren't priced automatically.", off:"Automatic pricing turned off"};
async function priceAction(kind, c, arg){
  if(!c || S.sel==="__new") return;
  if(kind==="pick"){ S.pricePick=c.id; S.pickQ=null; renderPicker(); return void pickSearch(c); }
  if(kind==="cancel"){ S.pricePick=null; S.pickRes=null; return renderPicker(); }
  S.priceBusy=c.id; renderAutoInfo();
  try{
    const r = kind==="refresh" ? await priceCall("POST", "api/pricing/refresh/"+encodeURIComponent(c.id))
      : await priceCall("POST", "api/pricing/link/"+encodeURIComponent(c.id), kind==="link" ? arg : PAIR[kind] ? {pair:PAIR[kind]} : PREFER[kind] ? {prefer:PREFER[kind]} : {source:kind});
    if(kind==="link"){ S.pricePick=null; S.pickRes=null; renderPicker(); }
    const many = r.items>1 ? `${kind==="pairoff" ? "Removed from" : "Saved for"} ${r.items} items of this product. ` : "";
    if(PREFER[kind]) return void toast(kind==="prefertcg" ? "Now priced from TCGplayer when it has a price" : "Priced by the ledger's method again");
    toast(many + (kind==="auto" && r.outcome==="updated" ? "Automatic pricing is back on" : OUTCOME[r.outcome] || "Done"));
  }catch(_){}
  finally{ S.priceBusy=null; renderAutoInfo(); }
}
async function pickSearch(c){
  S.pickRes="loading"; renderPicker();
  try{ const r = await window.ledgerApi.call("GET", "api/pricing/search?card="+encodeURIComponent(c.id)+"&q="+encodeURIComponent(pickerQuery(c))); S.pickRes = r.candidates; }
  catch(e){ S.pickRes = {error: e?.message || "The search didn't work. Try again."}; }
  if(S.pricePick===c.id) renderPicker();
}
const pricingStatus = () => S.pricing || {};
function pricingStat(){
  const st = pricingStatus(), last = st.lastRun, need = S.cards.filter(c=>held(c) && c.pricing && c.pricing.source==="none").length;
  const bad = window.BinderRunLog.stat(st);
  const v = bad ? `${esc(bad.label)} <small>${esc(bad.count)}</small>` : st.running ? `Updating <small>${st.done||0}/${st.total||0}</small>` : last ? `${esc(String(last.date).slice(5))} <small>${need?`${need} need a match`:"daily"}</small>` : `— <small>not run yet</small>`;
  return `<button type="button" class="stat statbtn${bad?" bad":""}" id="btnPriceStatus" title="${bad?"The price update has a problem: see the red banner":"Automatic prices"}"><span class="k">Prices updated</span><span class="v">${v}</span></button>`;
}
function pricingSettingsHTML(){
  const st = pricingStatus(), last = st.lastRun, c = last?.counts || {};
  const need = S.cards.filter(x=>held(x) && x.pricing && x.pricing.source==="none");
  return `<div class="sec" style="margin-top:18px;border-top:1px solid var(--line-2);padding-top:14px" id="sPricing">
    <h3>Automatic prices</h3>
    <p class="hint" style="margin:0 0 8px">Every morning each card is priced from PriceCharting's ungraded price and TCGplayer's market price (a graded card at PriceCharting's price for its grade), converted to Canadian dollars at the Bank of Canada's rate, and added to its price log. ${esc(methodText())} The last 30 days are kept. Prices you log yourself are never changed.</p>
    ${st.problem?window.BinderRunLog.banner(st.problem, {running:!!st.running, canEdit:canEdit(), log: canEdit() ? RL.log : undefined}):""}
    ${st.running && st.scope!=="pictures"?`<p><b>Updating now:</b> ${st.done||0} of ${st.total||0} cards${st.current?.card?` (now ${esc(st.current.card)})`:""}…</p>`:last?`<p style="margin:0 0 6px">Last update <b>${esc(last.date)}</b> (${esc(last.reason==="manual"?"started by you":"daily")}) · ${c.updated||0} updated${c.needsMatch?` · ${c.needsMatch} need a match`:""}${c.noPrice?` · ${c.noPrice} without a price`:""}${c.failed?` · ${c.failed} failed`:""} · US$1 = C$${Number(last.rate).toFixed(4)}</p>`:`<p class="hint">Not run yet.</p>`}
    ${last && last.errors && last.errors.length?`<details class="autolog"><summary>Problems (${last.errors.length})</summary><ul class="errs">${last.errors.map(e=>`<li><b>${esc(e.card)}</b>: ${esc(e.error)}</li>`).join("")}</ul></details>`:""}
    ${need.length?`<p style="margin:8px 0 4px">${canEdit()?"These cards need you to choose their match":"These cards need their match chosen"}:</p><div class="links">${need.map(x=>`<button class="btn sm" type="button" data-openc="${esc(x.id)}">${esc(x.name||"Unnamed card")} ${esc(metaLine(x))}</button>`).join("")}</div>`:""}
  </div>`;
}

/* ---------- card details: set, set code, rarity and illustrator from TCGdex ---------- */
/* Typing a name and number fills the empty fields (never what the person typed); several matches
   are offered as pictures to choose from. The server does the same for cards added any other way. */
const DETAIL_INPUTS = {set:"f_set", setCode:"f_setCode", rarity:"f_rarity", artist:"f_artist"};
const DETAIL_FIELDS = Object.keys(DETAIL_INPUTS);
let DL = {key:"", t:0, seq:0, res:[], auto:{}};
function resetLookup(){ clearTimeout(DL.t); DL = {key:"", t:0, seq:DL.seq+1, res:[], auto:{}}; }
const fieldVal = id => ($("#"+id)?.value || "").trim();
/* a field counts as empty if it's blank or still holds what the lookup put there */
const lookupOwns = f => { const v = fieldVal(DETAIL_INPUTS[f]); return !v || DL.auto[f]===v; };
function detailsHint(html){ const h=$("#detailsHint"); if(!h) return; h.hidden = !html; h.innerHTML = html || ""; }
function scheduleLookup(){
  clearTimeout(DL.t);
  if(!canEdit()) return;
  if(!fieldVal("f_name") || !fieldVal("f_number")){ DL.key=""; detailsHint(""); return; }
  if(!DETAIL_FIELDS.some(lookupOwns)) return;
  DL.t = setTimeout(runLookup, 650);
}
async function runLookup(){
  const name = fieldVal("f_name"), number = fieldVal("f_number"), language = fieldVal("f_language");
  if(!name || !number || !DETAIL_FIELDS.some(lookupOwns) || !window.BinderLanguage.looksUp(language)) return;
  const lang = window.BinderLanguage.param(language);
  const set = lookupOwns("set") ? "" : fieldVal("f_set"), setCode = lookupOwns("setCode") ? "" : fieldVal("f_setCode");
  const key = [name, number, set, setCode, lang].join("|").toLowerCase(); if(key===DL.key) return;
  DL.key = key; const seq = ++DL.seq;
  detailsHint(`<span class="hint">Looking up ${esc(name)} ${esc(number)}…</span>`);
  try{
    const q = new URLSearchParams({name, number, lang}); if(set) q.set("set", set); if(setCode) q.set("setCode", setCode);
    const r = await window.ledgerApi.call("GET", "api/cards/lookup?"+q);
    if(seq!==DL.seq || !$("#cardForm")) return;
    DL.res = Array.isArray(r?.matches) ? r.matches : [];
    if(DL.res.length===1) return applyDetails(DL.res[0]);
    if(!DL.res.length) return detailsHint(`<span class="hint">${esc(name)} ${esc(number)} isn't in ${lang==="ja" ? "TCGplayer's Japanese catalog" : "the card database (TCGdex)"}. Fill in the rest by hand; brand-new and some promo cards take a while to appear.</span>`);
    detailsHint(`<p class="hint" style="margin:0 0 6px">${DL.res.length} cards are ${esc(name)} ${esc(number)}. Which one is yours?</p>
      <div class="dchoices">${DL.res.map((m,i)=>`<button type="button" class="dchoice" data-dpick="${i}">${m.thumb?`<img src="${esc(m.thumb)}" alt="" loading="lazy">`:`<span class="thumb"></span>`}<span class="dtxt"><b>${esc(m.set)}</b><span class="mono">${esc([m.setCode, m.number+(m.total?`/${m.total}`:"")].filter(Boolean).join(" "))}</span><span class="hint">${esc([m.rarity, m.artist].filter(Boolean).join(" · "))}</span></span></button>`).join("")}</div>
      <p class="hint" style="margin:6px 0 0">Or add the set size to the number (like 51/162), or type the set code.</p>`);
  }catch(e){
    if(seq!==DL.seq) return; DL.key = "";
    detailsHint(`<span class="hint">${e?.code==="unavailable" && lang==="ja" ? esc(e.message) : e?.code==="upstream_error" || e?.code==="unavailable" ? "The card database didn't answer. Fill in the rest by hand, or change the number to try again." : esc(e?.message || "Couldn't look the card up.")}</span>`);
  }
}
function applyDetails(m){
  const vals = {set:m.set, setCode:m.setCode, rarity:m.rarity, artist:m.artist}, filled = [];
  for(const f of DETAIL_FIELDS){
    const el = $("#"+DETAIL_INPUTS[f]); if(!el || !vals[f] || !lookupOwns(f)) continue;
    el.value = vals[f]; DL.auto[f] = vals[f]; el.classList.add("autofilled"); filled.push(f);
  }
  if(filled.length){ S.dirty = true; syncSaveButton(); }
  const what = [m.set, m.setCode, m.rarity, m.artist].filter(Boolean).join(" · "), src = window.BinderLanguage.ofId(m.id)==="ja" ? "TCGplayer's Japanese catalog" : "TCGdex";
  detailsHint(`<span class="dok">${filled.length?"Filled in from "+src:"Matches "+src}: <b>${esc(what)}</b></span>${filled.length?` <button type="button" class="btn sm ghost" data-dundo>Undo</button>`:""}`);
}
function undoDetails(){
  for(const f of DETAIL_FIELDS){ const el=$("#"+DETAIL_INPUTS[f]); if(el && DL.auto[f] && el.value===DL.auto[f]){ el.value=""; el.classList.remove("autofilled"); } }
  DL.auto = {}; detailsHint(`<span class="hint">Cleared. Type the details by hand, or change the name or number to look it up again.</span>`);
}
/* Settings: what new cards get, and Fill in missing details for the cards already here */
const lookedUpThisWeek = c => c.details?.checkedAt && Date.now()-Date.parse(c.details.checkedAt) < 7*86400000;
/* cards looked up before the current checks are looked up again straight away (same rule as the server) */
const DETAILS_VERSION = 4;
const detailsOutdated = c => { const d = c.details; return !!d?.checkedAt && d.v!==DETAILS_VERSION && (!!d.id || d.result==="notFound" || d.result==="several"); };
/* also a card whose match is from the other language's catalog (same rule as the server) */
const wantsDetails = c => !!(c.name && c.number && window.BinderLanguage.looksUp(c.language) && (detailsOutdated(c) || [...DETAIL_FIELDS,"released","category"].some(f=>!String(c[f]??"").trim()) && !lookedUpThisWeek(c))) || window.BinderLanguage.matchedOtherCatalog(c);
function detailsSettingsHTML(){
  const st = S.detailsRun || {}, last = st.lastRun, n = S.cards.filter(wantsDetails).length;
  return `<div class="sec" style="margin-top:18px;border-top:1px solid var(--line-2);padding-top:14px" id="sDetails">
    <h3>Card details</h3>
    <p class="hint" style="margin:0 0 8px">New cards get their set, set code, rarity, illustrator, release date, Pokémon type, category and HP as soon as they're added: English cards from TCGdex, a free card database, and Japanese cards from TCGplayer's Japanese catalog (the illustrator from TCGdex's Japanese cards). Then they get their price and picture. Only empty fields are filled; what you type always stays.</p>
    ${st.running?`<p><b>Filling in now:</b> ${st.done||0} of ${st.total||0} cards…</p>`:last?`<p style="margin:0 0 6px">Last fill-in: ${last.filled||0} card${last.filled===1?"":"s"} filled${last.several?` · ${last.several} with several matches${canEdit()?" (open them to choose)":""}`:""}${last.notFound?` · ${last.notFound} not in the database`:""}${last.error?` · ${last.error} failed`:""}</p>`:""}
    ${n?`<p class="hint" style="margin:0">${n} card${n===1?"":"s"} need${n===1?"s":""} ${n===1?"its":"their"} details looked up or filled in${canEdit()?`: Update all cards → Details looks ${n===1?"it":"them"} up again`:""}.</p>`:""}
  </div>`;
}
/* Settings → Update all cards: everything, or only prices, pictures or details, for every card now */
const wantsDetailsNow = c => !!(c.name && c.number && window.BinderLanguage.looksUp(c.language) && (detailsOutdated(c) || [...DETAIL_FIELDS,"released","category"].some(f=>!String(c[f]??"").trim()))) || window.BinderLanguage.matchedOtherCatalog(c);
function updateAllHTML(){
  const U = window.BinderUpdateAll, st = pricingStatus(), dr = S.detailsRun || {};
  const n = {all:S.cards.length, prices:S.cards.filter(held).length, pictures:S.cards.filter(U.needsPicture).length, details:S.cards.filter(wantsDetailsNow).length};
  const busy = k => k==="details" ? !!dr.running : !!st.running;
  const now = U.progress(st, dr), lastPics = U.lastPictures(st);
  const rows = U.KINDS.map(K => `<li><button class="btn sm${K.k==="all"?" primary":""}" type="button" data-uall="${K.k}" ${busy(K.k)||!n[K.k]?"disabled":""}>${esc(K.label)}</button><span class="hint">${esc(K.hint)} <b>${n[K.k]} card${n[K.k]===1?"":"s"}.</b></span></li>`).join("");
  return `<div class="sec" style="margin-top:18px;border-top:1px solid var(--line-2);padding-top:14px" id="sUpdateAll">
    <h3>Update all cards</h3>
    <p class="hint" style="margin:0 0 8px">Every morning each card's price is logged, and what it's missing (a picture, blank details) is looked for. To do it now for every card, all at once or one kind:</p>
    ${canEdit()?`<ul class="uall">${rows}</ul>`:`<p class="hint">Ask an editor to update the cards.</p>`}
    ${now.length?`<p style="margin:8px 0 0">${now.map(x=>`<b>${esc(x)}</b>…`).join("<br>")}</p>`:""}
    ${st.running && canEdit() && !st.problem?`<div class="links" style="margin-top:6px"><button class="btn sm danger" type="button" data-runprob="stop">Stop the update</button></div>`:""}
    ${lastPics?`<p class="hint" style="margin:6px 0 0">${esc(lastPics)}</p>`:""}
  </div>`;
}
const UALL_TOAST = {all:"Updating every card: details, price and picture. This takes a few minutes.", prices:"Updating every card's price.", pictures:"Looking for pictures."};
async function updateAll(k, btn){
  if(btn) btn.disabled = true;
  try{
    if(k==="details"){
      const r = await window.ledgerApi.call("POST","api/cards/fill-details?force=1");
      toast(!r.started ? "Details are already being looked up." : r.cards ? `Looking up ${r.cards} card${r.cards===1?"":"s"} in TCGdex. This takes about a second each.` : "Nothing to look up.");
    } else {
      const scope = window.BinderUpdateAll.KINDS.find(K=>K.k===k).scope;
      const r = await window.ledgerApi.call("POST","api/pricing/run",{scope, force: scope!=="prices"});
      toast(r.started ? UALL_TOAST[scope] : "An update is already running. Start this one when it has finished.");
    }
  }catch(e){ toast(e?.message||"Couldn't start the update."); if(btn) btn.disabled = false; }
}

/* ---------- writes ---------- */
/* Add card / Save changes: off while a save is on its way or there's nothing to save (formsync.js) */
function syncSaveButton(){ const b = $("#btnSave"); if(b) b.disabled = window.BinderFormSync.saveDisabled(S); }
/* One save at a time: a second tap or Enter while one is on its way does nothing (it would add the
   card twice, in the same pocket). The button comes back once it's answered, if there's still
   something to save. */
/* The other copies in this card's pocket that stop being the same card as it if `data` is saved (its name,
   set, number, variant or language changed): the person chooses to change them all or move this one out. */
function copiesLeft(c, data){
  if(!c.binderId || !c.page || !c.slot || isCase(binderById(c.binderId))) return {others:[], split:false};
  const BS = window.BinderStack, merged = {...c, ...data};
  const others = stackAt(c.binderId, c.page, c.slot).filter(o => o.id!==c.id && BS.same(c, o));
  return {others, split: others.some(o => !BS.same(merged, o))};
}
const IDENTITY_KEYS = ["name","set","setCode","number","variant","language"];
function identityModal(c, n){
  $("#modalRoot").innerHTML = `<div class="modal" data-mclose><div class="mcard narrow" role="dialog" aria-modal="true" aria-labelledby="idTitle">
    <h2 id="idTitle">Change the other ${n===1?"copy":`${n} copies`} too?</h2>
    <p class="lead">There ${n===1?"is 1 other copy":`are ${n} other copies`} of ${esc(c.name||"this card")} in this pocket, and a pocket only holds copies of one card.</p>
    <p class="hint">Change all ${n+1} copies to these details, or keep the others as they are and move this one to the next empty pocket.</p>
    <div class="mfoot stackfoot"><button class="btn" type="button" data-mclose>Cancel</button><button class="btn" type="button" id="idOne">Only this one</button><button class="btn primary" type="button" id="idAll">Change all ${n+1} copies</button></div>
  </div></div>`;
  setTimeout(()=> $("#idAll")?.focus(), 30);
}
async function saveCard(how){
  if(S.saving) return;
  const c = selCard(); if(!c) return;
  const data = readForm();
  if(!data.name){ toast("Give the card a name."); $("#f_name").focus(); return; }
  S.saving = true; syncSaveButton();
  try{
    if(S.sel==="__new"){
      const loc = {binderId:c.binderId||null, page:c.binderId?c.page:null, slot:c.binderId?c.slot:null};
      // A pocket holding a different card isn't used: the card goes in the next empty one, and the toast says so.
      let relocated = null;
      if(loc.binderId && loc.page && !fitsIn(loc.binderId, loc.page, loc.slot, data)){
        relocated = {slot:loc.slot, there:cardAt(loc.binderId, loc.page, loc.slot)};
        const f = firstFree(loc.binderId); loc.page=f.page; loc.slot=f.slot;
      }
      const id = rid(), draftKey = S.draft?.key, sentPhoto = c.imageId||null, sentPh = !!$("#f_placeholder")?.checked;
      const ok = await guard(()=> S.db.collection("cards").doc(id).set({...data, ...loc, placeholder:sentPh, imageId:c.imageId||null, prices:[], createdAt:nowISO(), updatedAt:nowISO()}));
      if(ok){
        toast(relocated ? `Added ${data.name} in ${locText(loc)}: Pocket ${relocated.slot} holds ${relocated.there?.name||"another card"} (a pocket only holds copies of one card). Looking up its price and picture…` : `Added ${data.name}. Looking up its price and picture…`);
        // A photo still uploading for this draft goes onto the added card when it's done (setPhoto).
        if(draftKey) (S.added ||= {})[draftKey] = id;
        if(S.sel!=="__new" || S.draft?.key!==draftKey) return; // the person moved on (to another card, or a new one) meanwhile
        // The drawer is drawn again for the added card: what was typed while it was being added stays, to be saved.
        const later = window.BinderFormSync.changedSince($("#cardForm")?.elements||[], data);
        const photo = S.draft?.imageId || null; // the photo now, which may have changed while it was being added
        const ph = $("#f_placeholder"), phNow = ph ? ph.checked : sentPh; // the Placeholder switch now
        S.sel=id; S.draft=null; S.dirty=false; if(loc.binderId){ S.binderId=loc.binderId; if(loc.page) S.page=loc.page; persistNav(); } render(); renderDrawer(true);
        const f = $("#cardForm");
        if(f && Object.keys(later).length){
          for(const [k, v] of Object.entries(later)) if(f.elements[k]) f.elements[k].value = v;
          if(later.name){ const t = $("#dTitle"); if(t) t.textContent = later.name; }
          S.dirty = true;
        }
        // The Placeholder switch changed while it was being added: on the added card it saves at once, as on any saved card.
        const box = $("#f_placeholder");
        const phSave = window.BinderNewCard.placeholderAfterAdd(sentPh, phNow);
        if(box && phSave!==null){ box.checked = phSave; void switchPlaceholder(box); }
        // A photo chosen, replaced or removed while it was being added: the card takes it, and the one
        // it was added with goes when nothing else uses it (as when a photo is changed).
        if(photo!==sentPhoto) updateCard(id, {imageId:photo}).then(async ok=>{
          if(!ok) return;
          if(sentPhoto && !S.cards.some(x=>x.imageId===sentPhoto)){ try{ await delAsset(sentPhoto); }catch(_){} }
          toast(photo ? "Photo saved" : "Photo removed from card"); refreshParts(selCard());
        });
      }
      return;
    }
    const left = copiesLeft(c, data);
    if(left.split && how!=="all" && how!=="one"){ identityModal(c, left.others.length); return; }
    let patch = data, note = "Saved";
    if(left.split && how==="all"){
      const fields = Object.fromEntries(IDENTITY_KEYS.map(k=>[k, data[k]]));
      let changed = 0;
      for(const o of left.others) if(await updateCard(o.id, fields)) changed++;
      if(changed < left.others.length){
        // This card isn't saved and the form stays as typed: Save again finishes it (the copies already changed then match).
        render();
        toast(changed ? `${changed} of ${left.others.length} other copies were changed; this one wasn't saved yet. Press Save again to finish.` : "None of the other copies could be changed, and this one wasn't saved. Try again.");
        return;
      }
      note = `Saved. All ${changed+1} copies changed`;
    } else if(left.split){
      const f = firstFree(c.binderId); patch = {...data, page:f.page, slot:f.slot};
      note = `Saved. It's no longer the same card as the others, so it moved to ${locText({binderId:c.binderId, page:f.page, slot:f.slot})}`;
    }
    const ok = await guard(()=> S.db.doc("cards/"+c.id).update({...patch, updatedAt:nowISO()}));
    if(ok){
      toast(note);
      if(patch!==data){ render(); }
      // Still on this card: what was sent counts as saved, and anything typed meanwhile stays to be saved.
      const f = S.sel===c.id ? $("#cardForm") : null;
      if(f){ S.dirty = Object.keys(window.BinderFormSync.markSaved(f.elements, data)).length > 0; refreshParts(selCard()); }
    }
  } finally {
    S.saving = false; syncSaveButton();
  }
}
/* The new card's draft as the form has it now, so redrawing the drawer (after a photo) keeps what was typed and the Placeholder switch. */
const draftFromForm = extra => ({...S.draft, ...readForm(), placeholder:!!$("#f_placeholder")?.checked, ...extra});
async function updateCard(id, patch){ return guard(()=> S.db.doc("cards/"+id).update({...patch, updatedAt:nowISO()})); }
/* A card's price entries added, changed or removed by id ({add, update, remove}), with other fields
   that change with them: the server applies them to its own list, so an entry the daily update or
   someone else added meanwhile isn't lost. */
async function changePrices(id, ops, fields={}){ return guard(()=> S.db.doc("cards/"+id).prices({...ops, fields:{...fields, updatedAt:nowISO()}})); }
async function addPrice(){
  const c = selCard(); const p = readPriceFields("n"); if(!p) return;
  p.id = rid(); p.at = nowISO();
  const no = p.type==="mysale" && window.BinderStatus.cantSell(c); if(no) return void toast(no);
  if(p.type==="mysale" && owned(c)){
    // Recorded like Quick sell: the sale keeps its price, profit and pocket, and can be undone.
    const soldCAD = Math.round(toCAD(p)*100)/100, cb = costBasis(c);
    const sale = window.BinderSales.record({amount:p.amount, currency:p.currency, soldCAD, cost:cb.cost, basis:cb.basis, date:p.date, where:p.where, at:p.at, priceId:p.id, from:{binderId:c.binderId||null, page:c.page||null, slot:c.slot||null}});
    if(await changePrices(c.id, {add:[p]}, {status:"sold", binderId:null, page:null, slot:null, sale})){
      S.priceTouched=false; if(S.sel===c.id) closeDrawer();
      toast(`Sold ${c.name||"card"} for ${money(soldCAD)}${sale.profit!=null?` · profit ${signed(sale.profit)}`:""}`, {label:"Undo", run:()=>void undoSale(c.id), dialog:true});
      render();
    }
    return;
  }
  const fields = {};
  if(p.type==="mysale") fields.status="sold";
  if(p.type==="listed" && (c.status||"binder")==="binder") fields.status="listed";
  if(await changePrices(c.id, {add:[p]}, fields)){ S.priceTouched=false; refreshParts(selCard(),{price:true}); toast(p.type==="mysale"?"Sale logged. Card marked sold.":"Price added"); }
}
async function savePrice(pid){
  const c = selCard(); const p = readPriceFields("e"); if(!p) return;
  const was = (c.prices||[]).find(x => x.id===pid); if(!was) return;
  if(await changePrices(c.id, {update:[{...was, ...p}]})){ S.editPrice=null; refreshParts(selCard(),{price:true}); toast("Entry updated"); }
}
/* ---------- fixing past daily prices (public/pastprices.js) ----------
   A source that was matched to the wrong card (a reprint priced as its original) is left out of a
   card's past daily prices: each day is worked out again from the sources kept, a day with none
   is removed. Shown before it's saved, and undoable. */
let FP = null;
function fixPastModal(id){
  const c = S.cards.find(x=>x.id===id); if(!c) return;
  const BP = window.BinderPastPrices;
  FP = {id, keep:new Set(BP.suggested(c))};
  const srcs = BP.sources(c.prices);
  $("#modalRoot").innerHTML = `<div class="modal" data-mclose><div class="mcard narrow" id="fpCard" role="dialog" aria-modal="true" aria-labelledby="fpTitle">
    <h2 id="fpTitle">Fix past daily prices</h2>
    <p class="lead">${esc(c.name||"This card")}'s daily prices come from these sources. Untick one that was matched to the wrong card (another printing or set): each day is worked out again from the ones left (${esc(window.BinderBlend.METHODS[priceMethod().method].toLowerCase())}, as set under Administration → Prices), and a day with none of them is removed. Prices you logged yourself aren't changed.</p>
    <div class="fpsrc" role="group" aria-label="Sources to keep">${srcs.map(k=>`<label class="phswitch"><input type="checkbox" data-fpsrc="${esc(k)}" ${FP.keep.has(k)?"checked":""}><span>${esc(BP.NAME[k]||k)}</span></label>`).join("")}</div>
    <div id="fpPreview"></div>
    <div class="mfoot"><button class="btn" type="button" data-mclose>Cancel</button><button class="btn primary" type="button" id="fpSave">Fix the prices</button></div>
  </div></div>`;
  $("#fpCard").addEventListener("change", e => { const k = e.target.dataset?.fpsrc; if(!k) return; e.target.checked ? FP.keep.add(k) : FP.keep.delete(k); renderFixPast(); });
  $("#fpSave").onclick = () => void saveFixPast();
  renderFixPast();
}
function renderFixPast(){
  const c = S.cards.find(x=>x.id===FP?.id), box = $("#fpPreview"); if(!c || !box) return;
  const r = window.BinderPastPrices.keepOnly(c.prices, [...FP.keep], priceMethod(), c.pricing?.prefer);
  $("#fpSave").disabled = !r.rows.length;
  if(!FP.keep.size){ box.innerHTML = `<p class="hint">Keep at least one source; to stop automatic prices, use <b>Turn off</b> instead.</p>`; $("#fpSave").disabled = true; return; }
  if(!r.rows.length){ box.innerHTML = `<p class="hint">Nothing changes: no daily price used ${esc([...window.BinderPastPrices.sources(c.prices)].filter(k=>!FP.keep.has(k)).map(k=>window.BinderPastPrices.NAME[k]||k).join(" or ") || "the sources left out")}.</p>`; return; }
  box.innerHTML = `<p><b>${r.changed} day${r.changed===1?"":"s"} change${r.changed===1?"s":""}${r.removed?`, ${r.removed} removed`:""}.</b></p>
    <div class="tablewrap fptable"><table><thead><tr><th>Date</th><th class="r">Was</th><th class="r">Becomes</th></tr></thead><tbody>${r.rows.map(x=>`<tr><td class="mono">${esc(x.date)}</td><td class="r mono">${esc(money(x.before))}</td><td class="r mono">${x.after==null?`<span class="neg">removed</span>`:`${esc(money(x.after))} <small class="hint">${esc(x.where)}</small>`}</td></tr>`).join("")}</tbody></table></div>`;
}
async function saveFixPast(){
  const c = S.cards.find(x=>x.id===FP?.id); if(!c) return;
  const before = c.prices || [];
  const r = window.BinderPastPrices.keepOnly(before, [...FP.keep], priceMethod(), c.pricing?.prefer);
  if(!r.rows.length) return;
  $("#fpSave").disabled = true;
  const diff = window.BinderPriceOps.diff;
  if(!(await changePrices(c.id, diff(before, r.prices)))){ $("#fpSave").disabled = false; return; }
  closeModal(); refreshParts(selCard(), {price:true});
  toast(`${c.name||"Card"}: ${r.changed} daily price${r.changed===1?"":"s"} fixed${r.removed?`, ${r.removed} removed`:""}`, {label:"Undo", run:() => void changePrices(c.id, diff(r.prices, before)).then(ok => { if(ok){ refreshParts(selCard(), {price:true}); toast("Past prices put back"); } })});
}

async function delPrice(pid){
  const c = selCard();
  if(await changePrices(c.id, {remove:[pid]})){ S.confirm=null; refreshParts(selCard(),{price:true}); toast("Entry deleted"); }
}
async function moveCard(c, bid, page, slot){
  if(!bid){ const from = isCase(binderById(c.binderId)) ? "case" : "binder"; if(await updateCard(c.id,{binderId:null,page:null,slot:null})){ S.moveTouched=false; render(); refreshParts(selCard(),{move:true}); toast(`${c.name||"Card"} taken out of the ${from}`); } return; }
  if(isCase(binderById(bid))){
    if(c.binderId===bid) return toast("It's already there.");
    if(await updateCard(c.id, {binderId:bid, page:null, slot:null, ...(W.onWatchlist(c)?{watchlist:false}:{})})){
      toast(`Moved to ${binderById(bid).name}`);
      S.binderId = bid; S.moveTouched=false; persistNav(); render(); refreshParts(selCard(),{move:true});
    }
    return;
  }
  const plan = singleMove(c, bid, page, slot);
  if(plan.kind==="here") return toast("It's already there.");
  if(plan.kind==="refuse") return toast(`Pocket ${slot} holds ${plan.others[0].name||"another card"}. A pocket only holds copies of one card: choose an empty pocket, or use Swap with… to swap the whole pocket.`);
  if(!(await sendPlaces(plan.moves))) return;
  if(W.onWatchlist(c)) c.watchlist = false;
  const n = plan.others.length, there = plan.others[0], name = there?.name || "the card there";
  toast(plan.kind==="swap" ? `Swapped with ${n>1 ? `${n} copies of ${name}` : name}`
    : plan.kind==="join" ? `Moved to ${locText({binderId:bid,page,slot})} with the ${n===1 ? "copy" : `${n} copies`} there`
    : `Moved to ${locText({binderId:bid,page,slot})}`);
  S.binderId = bid; S.page = page; S.moveTouched=false; persistNav(); render(); refreshParts(selCard(),{move:true});
}
/* What moving one card to a binder pocket does: "here" (already there), "empty" (just this card),
   "join" (the pocket holds copies of it: it goes in with them), "swap" (a different card is there and
   this card is alone in its pocket: the whole pocket there goes to this card's place), or "refuse"
   (a different card is there and this card is one of several copies). moves: the places to send. */
function singleMove(c, bid, page, slot){
  const mine = {id:c.id, binderId:bid, page, slot};
  if(c.binderId===bid && c.page===page && c.slot===slot) return {kind:"here", others:[], moves:[]};
  const others = stackAt(bid, page, slot).filter(x=>x.id!==c.id);
  if(!others.length) return {kind:"empty", others, moves:[mine]};
  if(window.BinderStack.fits(others, c)) return {kind:"join", others, moves:[mine]};
  const own = c.binderId && c.page && c.slot ? stackAt(c.binderId, c.page, c.slot) : [];
  if(own.length > 1) return {kind:"refuse", others, moves:[]};
  const back = placeOf(c);
  return {kind:"swap", others, moves:[mine, ...others.map(o=>({id:o.id, binderId:back.binderId, page:back.page, slot:back.slot}))]};
}
/* Saves cards' new places in one request (POST /api/cards/place: all of them or none, and a pocket only
   takes copies of one card), then shows them. */
async function sendPlaces(moves){
  if(!S.db){ toast("Saving isn't available in this view."); return false; }
  try{ await window.ledgerApi.call("POST", "api/cards/place", {moves}); }
  catch(err){ writeErr(err); return false; }
  applyPlaces(moves); return true;
}
/* duplicate: same details and photo, market/comp prices carried over; paid, listing and sale entries
   stay with the original. Several copies at once: each in the next empty pocket, or in the card's own
   pocket with its other copies (duplicate.js). */
function dupData(c, loc){
  // A copy starts with no price alert sent: watchAlerts is the original's record (the server's).
  const {id, createdAt, updatedAt, prices:pr, status, binderId, page, slot, watchAlerts, ...rest} = c;
  const keep = (Array.isArray(pr)?pr:[]).filter(p => p.type==="comp" || p.type==="market").map(p => ({...p, id:rid()}));
  return {...rest, binderId:loc.binderId, page:loc.page, slot:loc.slot, status:"binder", prices:keep, createdAt:nowISO(), updatedAt:nowISO()};
}
/* the copies to make, each with its id and pocket fixed up front, so trying again makes no extra ones */
function duplicateJobs(ids, times = 1, o = {}){
  const src = ids.map(id => S.cards.find(c=>c.id===id)).filter(Boolean)
    .sort((a,b)=> SORTS.loc(a) < SORTS.loc(b) ? -1 : SORTS.loc(a) > SORTS.loc(b) ? 1 : 0);
  const binder = id => { const b = binderById(id); return b ? {pockets: isCase(b) ? null : pocketsOf(b)} : null; };
  const spots = window.BinderDuplicate.plan(src, times, binder, cardAt, maxPage, o);
  return spots.map(loc => { const c = src.find(x=>x.id===loc.id); return {nid:rid(), data:dupData(c, loc), name:c.name}; });
}
/* "How many copies?" before duplicating: 1 unless changed (Enter makes them). A card in a binder pocket
   can have its copies go in that pocket or in the next empty ones (here: start on the first). */
function dupModal(ids, done, here){
  const n = ids.length, most = window.BinderDuplicate.most(n), one = n===1 ? S.cards.find(c=>c.id===ids[0]) : null;
  const what = one ? esc(one.name||"this card") : `${n} cards`;
  const inPocket = ids.some(id => { const c = S.cards.find(x=>x.id===id); return c && c.page && c.slot && binderById(c.binderId) && !isCase(binderById(c.binderId)); });
  let where = here ? "here" : store.get("dupWhere","next") === "here" ? "here" : "next";
  const hint = () => `${inPocket && where==="here" ? `Each copy goes in ${one?"the card's":"its card's"} pocket, with the copies already there.` : `Each copy goes in the next empty pocket after ${one?"the card":"its card"}.`} Same details, photo and market prices. Up to ${most}${n>1?" of each":""}.`;
  $("#modalRoot").innerHTML = `<div class="modal" data-mclose><div class="mcard narrow" role="dialog" aria-modal="true" aria-labelledby="dupTitle">
    <h2 id="dupTitle">${here?"Add a copy of":"Duplicate"} ${what}${here?" here":""}</h2>
    <form id="dupForm" novalidate>
      <div class="field"><label for="dupN">Copies${n>1?" of each":""}</label><input id="dupN" class="mono" type="number" inputmode="numeric" min="1" max="${most}" step="1" value="1" required></div>
      ${inPocket ? `<fieldset class="sortopts dupwhere" id="dupWhere"><legend class="sr-only">Where the copies go</legend>
        <label><input type="radio" name="dupwhere" value="here" ${where==="here"?"checked":""}>In the same pocket</label>
        <label><input type="radio" name="dupwhere" value="next" ${where==="next"?"checked":""}>In the next empty pockets</label>
      </fieldset>` : ""}
      <p class="hint" id="dupHint">${esc(hint())}</p>
      <div class="mfoot"><button class="btn" type="button" data-mclose>Cancel</button><button class="btn primary" type="submit" id="dupGo">Duplicate</button></div>
    </form>
  </div></div>`;
  const input = $("#dupN"), go = $("#dupGo");
  const label = () => { const k = window.BinderDuplicate.count(input.value, n); go.disabled = !k; go.textContent = k ? `Make ${k*n} cop${k*n===1?"y":"ies"}` : "Duplicate"; };
  input.oninput = label; label(); input.select();
  for(const r of document.querySelectorAll("#dupWhere input")) r.onchange = () => { where = r.value; $("#dupHint").textContent = hint(); };
  $("#dupForm").onsubmit = e => {
    e.preventDefault();
    const k = window.BinderDuplicate.count(input.value, n);
    if(!k){ $("#dupHint").innerHTML = `<span class="autoerr">Choose 1 to ${most} copies.</span>`; return input.focus(); }
    if(inPocket && !here) store.set("dupWhere", where);
    const jobs = duplicateJobs(ids, k, {here: inPocket && where==="here"}), byId = new Map(jobs.map(j => [j.nid, j]));
    void bulkRun({title:`Make ${jobs.length} cop${jobs.length===1?"y":"ies"}`, ids:[...byId.keys()], keepPick:true,
      words:{doing:"Copying", did:"Made", not:"couldn't be made"},
      save: nid => S.db.collection("cards").doc(nid).set(byId.get(nid).data),
      finish: saved => done(jobs.filter(j => saved.includes(j.nid)), k)});
  };
}
function duplicateCard(here){
  if(!mayEdit()) return;
  const c = selCard(); if(!c || S.sel==="__new") return;
  if(unsaved()){ toast("Save or discard your changes first, then duplicate."); return; }
  dupModal([c.id], (ok, k) => {
    if(!ok.length) return;
    const first = ok[0].data, last = ok[ok.length-1].data, inCase = first.binderId && isCase(binderById(first.binderId));
    // "to Binder 1 · Page 1 · Pocket 4", and for several "… Pocket 4 to Pocket 6" (or "to Page 2 · Pocket 1").
    const span = !first.binderId ? "" : ` to ${locText(first)}${ok.length>1 && !inCase && (last.page!==first.page || last.slot!==first.slot) ? ` to ${last.page===first.page ? "" : `Page ${last.page} · `}Pocket ${last.slot}` : ""}`;
    if(ok.length===k) toast(k===1 ? `Copy of ${c.name||"card"} added${span}` : `${k} copies of ${c.name||"card"} added${span}`);
    // One copy opens it, as before; several leave the original open.
    if(k===1){ S.sel = ok[0].nid; S.draft=null; S.dirty=false; S.editPrice=null; S.confirm=null; }
    if(first.binderId){ S.binderId=first.binderId; if(first.page) S.page=first.page; persistNav(); }
    render(); renderDrawer(true);
  }, here);
}
function duplicatePicked(){
  if(!mayEdit()) return;
  const ids = [...(S.pick||[])]; if(!ids.length) return;
  dupModal(ids, (ok, k) => { if(ok.length && ok.length===ids.length*k){ toast(`Made ${ok.length} cop${ok.length===1?"y":"ies"} of ${ids.length} card${ids.length===1?"":"s"}`); endPick(); } });
}
async function deleteCard(){
  const c = selCard(); if(!c || S.sel==="__new") return;
  const img = c.imageId;
  if(await guard(()=> S.db.doc("cards/"+c.id).delete())){
    if(img && S.assets && !S.cards.some(x=>x.id!==c.id && x.imageId===img)){ try{ await delAsset(img); }catch(e){} }
    if(c.officialImageId && S.assets){ try{ await delAsset(c.officialImageId); }catch(e){} }
    toast(`Deleted ${c.name||"card"}`); closeDrawer();
  }
}
/** Delete the photos of cards just deleted, except ones another remaining card still uses. */
async function dropPhotos(gone){
  if(!S.assets) return;
  const goneIds = gone.map(c=>c.id);
  const left = S.cards.filter(c=>!goneIds.includes(c.id));
  const imgs = gone.map(c=>c.imageId).filter(img=>img && !left.some(c=>c.imageId===img));
  await dropImages([...imgs, ...gone.map(c=>c.officialImageId)]);
}
function deletePicked(){
  const ids = [...(S.pick||[])]; if(!ids.length) return;
  const gone = S.cards.filter(c=>ids.includes(c.id));
  return bulkRun({title:`Delete ${ids.length} card${ids.length===1?"":"s"}`, ids,
    words:{doing:"Deleting", did:"Deleted", not:"couldn't be deleted"},
    // already gone (deleted from another screen) is what was asked for
    save: id => S.db.doc("cards/"+id).delete().catch(e => { if(e?.code!=="not_found") throw e; }),
    after: saved => dropPhotos(gone.filter(c=>saved.includes(c.id))),
    finish: done => toast(`Deleted ${done.length} card${done.length===1?"":"s"}`)});
}
async function decodeImage(file){
  if(window.createImageBitmap){
    try{ return await createImageBitmap(file, {imageOrientation:"from-image"}); }catch(e){}
    try{ return await createImageBitmap(file); }catch(e){}
  }
  const tryImg = src => new Promise((res,rej)=>{ const i=new Image(); i.onload=()=> i.naturalWidth ? res(i) : rej(new Error("empty")); i.onerror=()=>rej(new Error("img")); i.src=src; });
  let url = null;
  try{ url = URL.createObjectURL(file); return await tryImg(url); }catch(e){}
  finally{ if(url){ const u=url; setTimeout(()=>URL.revokeObjectURL(u), 30000); } }
  try{
    const d = await new Promise((res,rej)=>{ const r=new FileReader(); r.onload=()=>res(r.result); r.onerror=()=>rej(r.error); r.readAsDataURL(file); });
    return await tryImg(d);
  }catch(e){}
  throw Object.assign(new Error("decode"), {code:"decode"});
}
async function downscale(file, max=1000){
  const img = await decodeImage(file);
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  if(!w || !h) throw Object.assign(new Error("decode"), {code:"decode"});
  for(const m of [max, 800, 600]){
    const k = Math.min(1, m/Math.max(w,h));
    const cv = document.createElement("canvas"); cv.width=Math.max(1,Math.round(w*k)); cv.height=Math.max(1,Math.round(h*k));
    const ctx = cv.getContext("2d"); if(!ctx) continue;
    ctx.drawImage(img,0,0,cv.width,cv.height);
    const blob = await new Promise(r=>cv.toBlob(r,"image/jpeg",.86));
    cv.width = cv.height = 0;
    if(blob && blob.size) { try{ img.close && img.close(); }catch(e){} return blob; }
  }
  try{ img.close && img.close(); }catch(e){}
  throw Object.assign(new Error("encode"), {code:"decode"});
}
const sleep = ms => new Promise(r=>setTimeout(r,ms));
/* keep a small copy of the photo inside the card itself: used when this view can't store uploads */
async function inlinePhoto(blob){
  const img = await decodeImage(blob);
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  if(!w || !h) throw Object.assign(new Error("decode"), {code:"decode"});
  try{
    for(const [m,q] of [[440,.8],[380,.74],[320,.68],[260,.62]]){
      const k = Math.min(1, m/Math.max(w,h));
      const cv = document.createElement("canvas"); cv.width=Math.max(1,Math.round(w*k)); cv.height=Math.max(1,Math.round(h*k));
      const ctx = cv.getContext("2d"); if(!ctx) continue;
      ctx.drawImage(img,0,0,cv.width,cv.height);
      const d = cv.toDataURL("image/jpeg", q); cv.width = cv.height = 0;
      if(d && d.startsWith("data:image/jpeg") && d.length <= 110000) return d;
    }
  } finally { try{ img.close && img.close(); }catch(e){} }
  throw Object.assign(new Error("too_large"), {code:"too_large"});
}
/* upload to the artifact's photo storage; if that isn't available here, fall back to the in-card copy */
async function storePhoto(blob){
  let err = null;
  if(S.assets){
    for(let i=0;i<2;i++){
      try{ const r = await S.assets.upload(blob, {type:"image/jpeg"}); if(r && r.id) return r.id; err = {code:"upstream_error"}; }
      catch(e){ err = e; console.error("assets.upload failed", e); if(e?.code!=="store_unavailable" && e?.code!=="upstream_error") break; await sleep(700); }
    }
  }
  S.photoFallback = err?.code || "no_storage";
  return inlinePhoto(blob);
}
/* store the original file untouched (used when this view can't open the picture to shrink it) */
async function storeRaw(file){
  let err = null;
  for(let i=0;i<2;i++){
    try{ const r = await S.assets.upload(file, {type:file.type}); if(r && r.id) return r.id; err = {code:"upstream_error"}; }
    catch(e){ err = e; console.error("raw upload failed", e); if(e?.code!=="store_unavailable") break; await sleep(700); }
  }
  throw err || {code:"upstream_error"};
}
function uploadErr(e){
  const m = {too_large:"That photo is too large. Try a screenshot of it instead.", unsupported_type:"That file type isn't supported. Use a JPG, PNG or WebP.", quota_or_state:"Photo storage is full. Remove some photos first.", rate_limited:"Too many uploads at once. Wait a moment and try again.", not_granted:"You need edit access to add photos.", capability_disabled:"Photo uploads aren't available in this view.", decode:"That picture couldn't be opened here. Take a screenshot of it and use the screenshot instead.", heic:"That's an iPhone HEIC photo this view can't open. Take a screenshot of it and use the screenshot, or set Settings › Camera › Formats to Most Compatible.", notimage:"That file isn't a picture. Pick a JPG, PNG or screenshot."};
  const code = e?.code || e?.name || "";
  const msg = m[code] || `The photo didn't save${code?` (${code})`:""}. Try again, or take a screenshot of the picture and use that.`;
  toast(msg); console.error(e); return msg;
}
async function setPhoto(input, targetId, orig, forKey){
  if(!S.db) return toast("Saving isn't available in this view.");
  let tid = targetId ?? S.sel; if(!tid) return;
  // Which new card it's for: the draft open when the photo was picked (it may be added before the photo is ready).
  const draftKey = tid==="__new" ? (forKey ?? S.draft?.key) : null;
  photoNote("Saving the photo…");
  S.photoBusy = true; let errMsg = "", saved = null;
  try{
    const file = await input;
    if(!file || !file.size) throw {code:"decode"};
    const name = orig?.name || "";
    let blob = null, raw = false;
    try{ blob = await downscale(file); }
    catch(e){
      if(S.assets && /^image\/(jpeg|png|webp|gif)$/.test(file.type) && file.size <= 20*1024*1024){ blob = file; raw = true; }
      else if(/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(name)) throw {code:"heic"};
      else throw e;
    }
    const r = {id: raw ? await storeRaw(blob) : await storePhoto(blob)};
    // A new card added while the photo was being picked or uploaded gets it (public/newcard.js).
    if(tid==="__new"){
      const to = window.BinderNewCard.photoTarget({target:tid, key:draftKey, sel:S.sel, draftKey:S.draft?.key, added:S.added});
      if(to==="draft"){ S.draft = draftFromForm({imageId:r.id}); renderDrawer(true); toast("Photo added"); return; }
      if(to==="gone"){ errMsg = "That new card was closed before the photo was ready, so the photo wasn't added to a card."; toast(errMsg); return; }
      tid = to;
    }
    const c = S.cards.find(x=>x.id===tid); if(!c) return;
    const old = c.imageId;
    if(await updateCard(tid, {imageId:r.id})){
      saved = r.id; const cc = S.cards.find(x=>x.id===tid); if(cc) cc.imageId = r.id;
      if(old && !S.cards.some(x=>x.id!==tid && x.imageId===old)){ try{ await delAsset(old); }catch(e){} }
      toast("Photo saved");
    } else errMsg = "The photo was ready but the card didn't save. Check your connection and try again.";
  }catch(e){ errMsg = uploadErr(e); }
  finally{
    S.photoBusy = false;
    const c = selCard(); const ph=$("#photoSec");
    if(c && ph && S.sel===tid && S.sel!=="__new"){
      const cur = saved ? {...c, imageId:saved} : c;
      ph.outerHTML = photoSection(cur); const bi=$("#bigImg"); if(bi) bi.innerHTML = imgInner(cur);
    }
    if(saved && S.mode==="ready") renderMain();
    if(errMsg) photoNote(errMsg);
  }
}

/* ---------- binders ---------- */
function newBinder(){ binderModal(null); }
function binderModal(id){
  if(!mayEdit()) return;
  const isNew = !id;
  let b = isNew ? null : binderById(id); if(!isNew && !b) return;
  const nameFor = kind => { const base = kind==="case" ? "Display case" : "Binder"; const k = S.binders.filter(x=>isCase(x)===(kind==="case")).length + 1; let nm = kind==="case" && k===1 ? base : `${base} ${k}`, j=k; while(S.binders.some(x=>x.name===nm)) nm = `${base} ${++j}`; return nm; };
  if(isNew){ const k = S.binders.length + 1; b = {name:nameFor("binder"), color:BINDER_COLORS[(k-1)%BINDER_COLORS.length], pockets:9}; }
  const count = isNew ? 0 : cardsIn(id).length;
  const n = pocketsOf(b);
  let kind = isCase(b) ? "case" : "binder";
  const what = () => kind==="case" ? "display case" : "binder";
  const lead = () => isNew ? (kind==="case" ? "A display case holds cards with no pages or pockets, like the case you take to card shows. Move cards into it from your binders." : "Give it a name you'll recognise, like “Vintage holos” or “Trade binder”.")
    : kind==="case" ? `${count} card${count===1?"":"s"} in the case.` : `${count} card${count===1?"":"s"} across ${maxPage(id)} page${maxPage(id)===1?"":"s"}.`;
  $("#modalRoot").innerHTML = `<div class="modal" data-mclose><div class="mcard narrow" role="dialog" aria-modal="true" aria-labelledby="bTitle">
    <h2 id="bTitle"></h2><p class="lead" id="bLead"></p>
    <div class="form" style="grid-template-columns:1fr">
      <fieldset class="sortopts kindopts" id="b_kind"><legend>Type</legend>
        <label><input type="radio" name="bkind" value="binder" ${kind==="binder"?"checked":""} ${count?"disabled":""}><span><b>Binder</b> <span class="hint">pages and pockets</span></span></label>
        <label><input type="radio" name="bkind" value="case" ${kind==="case"?"checked":""} ${count?"disabled":""}><span><b>Display case</b> <span class="hint">no pages or pockets, like the case at card shows</span></span></label>
        ${count?`<span class="hint">Move its ${count} card${count===1?"":"s"} out to change its type.</span>`:""}
      </fieldset>
      ${isNew && window.ledgerApi ? `<div class="msoffer"><span><b>Master set</b> <span class="hint">every card of one set, in every variant, as placeholders</span></span><button class="btn sm" type="button" id="bMaster">Master set…</button></div>` : ""}
      <div class="field"><label for="b_name">Name</label><input id="b_name" value="${esc(b.name)}" maxlength="40" placeholder="e.g. Vintage holos" autocomplete="off"></div>
      <div class="field"><label>Colour</label><div class="swatches" id="b_colors">${BINDER_COLORS.map(c=>`<button type="button" style="--c:${c}" data-color="${c}" aria-pressed="${(b.color||BINDER_COLORS[0])===c}" aria-label="Colour ${c}"></button>`).join("")}</div></div>
      <div class="field"><label for="b_owner">Owner</label><select id="b_owner">${opt(OWNERS, b.owner||"")}</select><span class="hint" id="b_ownerHint"></span></div>
      <div class="field"><label class="phswitch"><input type="checkbox" id="b_guestHidden" role="switch" ${b.hiddenFromGuests?"checked":""}><span><b>Hide from guests</b> <span class="hint">Guests from the QR code don't see this <span id="b_guestWhat">${what()}</span> or where its cards are. Its cards listed for sale still show in their list, but aren't offered in trades.</span></span></label></div>
      <div class="field" id="b_pocketsF"><label for="b_pockets">Pockets per page</label><select id="b_pockets">${[4,9,12,16].map(p=>`<option value="${p}" ${p===n?"selected":""}>${p}-pocket</option>`).join("")}</select><span class="hint">Cards keep their order: changing this moves them onto pages of the new size, empty pockets too (9 to 4: pockets 5–9 of page 1 go to pages 2 and 3).</span></div>
    </div>
    <div class="mfoot" style="justify-content:space-between"><span id="bDelZone"></span>
      <span style="display:flex;gap:8px"><button class="btn" type="button" data-mclose>Cancel</button><button class="btn primary" type="button" id="bSave"></button></span></div>
  </div></div>`;
  const nameIn = $("#b_name");
  const sync = () => {
    $("#bTitle").textContent = isNew ? `New ${what()}` : `${kind==="case"?"Display case":"Binder"} settings`;
    $("#bLead").textContent = lead();
    $("#bSave").textContent = isNew ? `Create ${what()}` : "Save";
    $("#b_pocketsF").hidden = kind==="case";
    $("#b_guestWhat").textContent = what();
    const ow = {"":"Justin", Both:"Megan and Justin"}[$("#b_owner").value] ?? $("#b_owner").value;
    $("#b_ownerHint").textContent = `Cards you add to it start as ${ow}'s${isNew?"":"; the cards already in it keep their owner"}.`;
    $("#bDelZone").innerHTML = isNew ? "" : `<button class="btn sm danger" type="button" id="bDel">Delete ${what()}</button>`;
    const del = $("#bDel");
    if(del) del.onclick = () => confirmDel();
  };
  // Asks first, counting the cards that go with it now; if the server says the binder changed, asks again with the new count.
  const confirmDel = serverCount => {
    const gone = cardsIn(id), n = Number.isInteger(serverCount) ? serverCount : gone.length, say = window.BinderDelete.confirmation(esc(b.name), gone, n), s = n===1 ? "" : "s";
    $("#bDelZone").innerHTML = `<span class="confirm">${say.question} <button class="btn sm danger solid" type="button" id="bDelYes">${say.button}</button><button class="btn sm" type="button" id="bDelNo">Keep</button></span>`;
    $("#bDelNo").onclick = () => sync();
    $("#bDelYes").onclick = async () => {
      if(!S.db){ toast("Saving isn't available in this view."); return; }
      let r; const wasOpen = S.binderId===id;
      // The server counts the cards again; if it holds another number, it says so and the question is asked again with that number.
      try{ r = await S.db.deleteBinder(id, n); }catch(e){ writeErr(e); return confirmDel(e?.code==="conflict" ? e.cards : undefined); }
      await dropPhotos(gone.filter(c=>(r?.deleted||[]).includes(c.id)));
      closeModal(); if(wasOpen) S.binderId = sortedBinders().find(x=>x.id!==id)?.id || null; persistNav();
      toast(n ? `${kind==="case"?"Display case":"Binder"} deleted with its ${n} card${s}` : `${kind==="case"?"Display case":"Binder"} deleted`); render();
    };
  };
  $("#b_owner").onchange = () => sync();
  $("#b_kind").onchange = e => {
    const was = kind; kind = e.target.value;
    if(isNew && nameIn.value.trim()===nameFor(was)) nameIn.value = nameFor(kind);
    sync();
  };
  let color = b.color || BINDER_COLORS[0];
  const ms = $("#bMaster"); if(ms) ms.onclick = () => masterSetModal(color);
  $("#b_colors").onclick = e => { const t = e.target.closest("[data-color]"); if(!t) return; color = t.dataset.color; $("#b_colors").querySelectorAll("button").forEach(x=>x.setAttribute("aria-pressed", x===t)); };
  setTimeout(()=>{ nameIn.focus(); nameIn.select(); }, 30);
  nameIn.addEventListener("keydown", e => { if(e.key==="Enter"){ e.preventDefault(); $("#bSave").click(); } });
  $("#bSave").onclick = async () => {
    const name = nameIn.value.trim() || b.name;
    const pockets = +$("#b_pockets").value, owner = $("#b_owner").value, hiddenFromGuests = $("#b_guestHidden").checked;
    if(isNew){
      const nid = rid();
      if(await guard(()=> S.db.collection("binders").doc(nid).set({name, color, pockets, kind, owner, hiddenFromGuests, order:Math.max(0,...S.binders.map(x=>x.order||0))+1, createdAt:nowISO()}))){
        closeModal(); S.binderId=nid; S.page=1; persistNav(); toast(`${name} created`); render();
      }
      return;
    }
    if(kind!==(isCase(b)?"case":"binder") && cardsIn(id).length) return toast(`Move its cards out to change its type.`);
    // taken before saving: the moved cards can arrive (and re-render) before the save answers
    const onPage = S.page, was = isCase(b) ? null : window.BinderLayout.widthOf(pocketsOf(b), cardsIn(id), b.layout), next = kind==="binder" ? pockets : null;
    if(await guard(()=> S.db.doc("binders/"+id).update({name, color, pockets, kind, owner, hiddenFromGuests}))){
      closeModal();
      // its cards moved onto pages of the new size: stay on the cards you were looking at
      const go = window.BinderLayout.pageAfterSave(onPage, was, next);
      if(go !== null && S.binderId===id){ S.page = go; S.pageHeld = {bid:id, page:go, until:Date.now()+10000}; persistNav(); render(); }
      const renamed = name!==b.name ? `Renamed to ${name}` : "";
      toast(go !== null ? `${renamed ? renamed + ". It" : name} now has ${pockets}-pocket pages, cards in the same order` : renamed || `${kind==="case"?"Display case":"Binder"} saved`);
    }
  };
  sync();
}
/* ---------- master set ----------
   Every card of one set, its sub-sets included, in every variant (src/domain/catalog/master-sets.ts), checked
   against TCGplayer's catalog, previewed, then made into a new binder of placeholders for the
   owner chosen. Promo printings (stamps, Cosmos holos) are left out unless ticked. */
function masterSetModal(color){
  const M = {found:null, busy:false, named:false, extras:false, sets:null};
  const defOwner = "Justin";
  $("#modalRoot").innerHTML = `<div class="modal" data-mclose><div class="mcard narrow" role="dialog" aria-modal="true" aria-labelledby="msTitle">
    <h2 id="msTitle">New master set</h2>
    <p class="lead">Every card of one set, secret rares and its gallery cards included, in every variant (reverse holo, Poké Ball and Master Ball patterns, 1st Edition), as placeholders in a new binder, in number order. Switch each one to <i>Owned</i> as you get it.</p>
    <div class="form" style="grid-template-columns:1fr 1fr">
      <div class="field full"><label for="ms_q">Set</label><input id="ms_q" maxlength="80" list="ms_sets" placeholder="e.g. 151 or Ascended Heroes" autocomplete="off" autocapitalize="words" enterkeyhint="search"><datalist id="ms_sets"></datalist></div>
      <div class="field"><label for="ms_owner">Owner</label><select id="ms_owner">${opt(OWNERS, defOwner)}</select></div>
      <div class="field"><label for="ms_pockets">Pockets per page</label><select id="ms_pockets">${[4,9,12,16].map(p=>`<option value="${p}" ${p===9?"selected":""}>${p}-pocket</option>`).join("")}</select></div>
      <div class="field full"><label for="ms_name">Binder name</label><input id="ms_name" maxlength="40" placeholder="e.g. 151 master set" autocomplete="off"></div>
    </div>
    <div id="msOut" aria-live="polite"></div>
    <div class="mfoot"><button class="btn" type="button" data-mclose>Cancel</button><button class="btn" type="button" id="msFind">Find cards</button><button class="btn primary" type="button" id="msMake" hidden></button></div>
  </div></div>`;
  const q = $("#ms_q"), nameIn = $("#ms_name"), out = $("#msOut");
  const ownerLabel = () => OWNERS.find(o=>o[0]===$("#ms_owner").value)?.[1] || "";
  const autoName = () => { const p = (M.found?.title || q.value.trim()); return p ? `${p} master set`.slice(0,40) : ""; };
  const chosen = () => (M.found?.entries || []).filter(x => M.extras || !x.extra);
  const sync = () => {
    if(!M.named) nameIn.value = autoName();
    const n = chosen().length, pk = +$("#ms_pockets").value;
    $("#msFind").hidden = !!M.found; $("#msMake").hidden = !M.found;
    $("#msFind").disabled = M.busy || !q.value.trim(); $("#msMake").disabled = M.busy || !n;
    $("#msMake").textContent = M.busy ? "Making the binder…" : `Create binder · ${n} placeholder${n===1?"":"s"}`;
    const pg = $("#msPages"); if(pg) pg.textContent = `${n} placeholder${n===1?"":"s"}: ${Math.ceil(n/pk)} page${Math.ceil(n/pk)===1?"":"s"} of ${pk}${$("#ms_owner").value ? `, owned by ${ownerLabel()}` : ""}.`;
  };
  const list = () => { const ol = $("#msList"); if(ol) ol.innerHTML = chosen().map(x=>`<li><span class="msn">${esc(x.name)}${x.variant?` <span class="msv">${esc(x.variant)}</span>`:""}</span><span class="hint">${esc(x.set)} · ${esc(x.number)}${x.tcgplayerId?" · from TCGplayer":""}</span></li>`).join(""); };
  const show = () => {
    const f = M.found, e = f.entries, nx = e.filter(x=>x.extra).length, t = f.tcgplayer || {};
    const subs = [...new Set(e.map(x=>x.set))].filter(n=>n!==f.title);
    const year = e.map(x=>x.released?.slice(0,4)).filter(Boolean).sort()[0];
    const checked = t.checked
      ? `<p class="hint">Checked against TCGplayer's catalog${t.added ? `: ${t.added} printing${t.added===1?"":"s"} the card database doesn't list added from it` : ": nothing missing"}.</p>`
      : `<p class="hint err">Not checked against TCGplayer's catalog (${esc(t.error || "not available")}), so a printing the card database doesn't list may be missing. Try again later to check.</p>`;
    out.innerHTML = `<div class="msres"><p><b>${esc(f.title)}</b>: ${f.cards} card${f.cards===1?"":"s"}${subs.length?`, with ${esc(subs.join(" and "))}`:""}${year?`, ${year}`:""}. <span id="msPages"></span></p>
      ${checked}
      ${nx?`<label class="msx"><input type="checkbox" id="msExtras" ${M.extras?"checked":""}><span>Promo printings too <span class="hint">${nx} stamped, Cosmos holo or other promo versions of these cards (GameStop, Pokémon Center, Player Rewards…)</span></span></label>`:""}
      <ol class="mslist" id="msList"></ol>
      <p class="hint">Prices and pictures fill in by themselves over the next while (a big set takes longer). Delete any you don't collect.</p></div>`;
    const x = $("#msExtras"); if(x) x.onchange = () => { M.extras = x.checked; list(); sync(); };
    list(); sync();
  };
  const loadSets = async () => {
    try{ M.sets = (await window.ledgerApi.call("GET", "api/master-sets/sets")).sets || []; }catch(_){ M.sets = null; return; }
    $("#ms_sets").innerHTML = [...M.sets].reverse().map(x=>`<option value="${esc(x.name)}">${x.total?`${x.total} cards`:""}</option>`).join("");
  };
  const find = async () => {
    const p = q.value.trim(); if(!p || M.busy) return;
    M.busy = true; M.found = null; out.innerHTML = `<p class="hint">Looking up every card in ${esc(p)} and checking it against TCGplayer… this can take a little while.</p>`; sync();
    try{ M.found = await window.ledgerApi.call("GET", `api/master-sets/preview?set=${encodeURIComponent(p)}`); M.busy = false; show(); }
    catch(err){ M.busy = false; out.innerHTML = `<p class="hint err">${esc(err?.message || "That didn't work. Try again.")}</p>`; sync(); }
  };
  const make = async () => {
    if(!M.found || M.busy) return;
    const name = nameIn.value.trim() || autoName();
    const pockets = +$("#ms_pockets").value, owner = $("#ms_owner").value;
    M.busy = true; sync();
    try{
      const r = await window.ledgerApi.call("POST", "api/master-sets", {set:M.found.setId, owner, name, color, pockets, extras:M.extras});
      // The new binder arrives with the live updates; open it once it's here.
      for(let i=0; i<50 && !binderById(r.binderId); i++) await new Promise(res=>setTimeout(res,100));
      closeModal(); S.binderId = r.binderId; S.page = 1; persistNav();
      toast(`${name}: ${r.cards} placeholders on ${r.pages} page${r.pages===1?"":"s"}`); render();
    }catch(err){ M.busy = false; sync(); toast(err?.message || "That didn't work. Try again."); }
  };
  q.addEventListener("input", () => { if(M.found){ M.found = null; out.innerHTML = ""; } sync(); });
  q.addEventListener("keydown", e => { if(e.key==="Enter"){ e.preventDefault(); find(); } });
  nameIn.addEventListener("input", () => { M.named = !!nameIn.value.trim(); });
  $("#ms_owner").onchange = sync; $("#ms_pockets").onchange = sync;
  $("#msFind").onclick = find; $("#msMake").onclick = make;
  loadSets(); sync();
  setTimeout(()=>q.focus(), 30);
}
/* ---------- add sealed product ----------
   Search TCGplayer's catalog (src/application/catalog/search-sealed-products.ts) by set and name, or every set
   by name alone (search-all-sealed-products.ts), pick the
   product, and add it (one row per item) to a display case, "Sealed" by default. Each item is a card
   document (public/sealed.js) priced every day at TCGplayer's market price for its product. */
function sealedModal(){
  if(!mayEdit()) return;
  const SL = window.BinderSealed;
  const M = {sets:null, set:null, res:null, pick:null, busy:false, setsFor:null, open:false};
  const cases = S.binders.filter(isCase);
  const here = isCase(curBinder()) ? curBinder() : null;
  const caseId0 = (cases.find(b=>/^sealed$/i.test(b.name||"")) || here || cases[0] || null)?.id || "__new";
  $("#modalRoot").innerHTML = `<div class="modal" data-mclose><div class="mcard narrow" role="dialog" aria-modal="true" aria-labelledby="slTitle">
    <h2 id="slTitle">Add sealed product</h2>
    <p class="lead">Booster boxes, Elite Trainer Boxes, packs and tins, found in TCGplayer's catalog and priced at its market price every day. Leave the set blank to search every set. You can add its PriceCharting product in its details afterwards.</p>
    <div class="form slform" style="grid-template-columns:1fr 1fr">
      <div class="field"><label for="sl_lang">Language</label><select id="sl_lang"><option value="en">English</option><option value="ja">Japanese</option></select></div>
      <div class="field"><label for="sl_set">Set <span class="hint">(optional)</span></label><input id="sl_set" maxlength="120" list="sl_sets" placeholder="Any set (e.g. Surging Sparks)" autocomplete="off" autocapitalize="words"><datalist id="sl_sets"></datalist></div>
      <div class="field full"><label for="sl_q">Name <span class="hint">(words, like greninja or booster box)</span></label><div class="slfind"><input id="sl_q" maxlength="80" placeholder="e.g. booster box" autocomplete="off" enterkeyhint="search"><button class="btn" type="button" id="slFind">Find</button></div></div>
    </div>
    <div id="slOut" aria-live="polite"></div>
    <div id="slMake" hidden>
      <div class="form slform" style="grid-template-columns:1fr 1fr">
        <div class="field full"><b id="slPicked"></b> <span id="slPrice" class="hint"></span></div>
        <div class="field"><label for="sl_type">Type</label><select id="sl_type">${opt(SL.TYPES.map(t=>[t.value,t.label]),"other")}</select></div>
        <div class="field"><label for="sl_count">How many</label><input id="sl_count" type="number" inputmode="numeric" min="1" max="10" value="1"></div>
        <div class="field"><label for="sl_paid">Paid (CAD) per item</label><input id="sl_paid" class="mono" inputmode="decimal" placeholder="e.g. 119.99" autocomplete="off"></div>
        <div class="field"><label for="sl_date">Paid on</label><input id="sl_date" type="date" value="${today()}"></div>
        <div class="field"><label for="sl_owner">Owner</label><select id="sl_owner">${opt(OWNERS, newCardOwner(caseId0==="__new"?null:caseId0))}</select></div>
        <div class="field"><label for="sl_case">Put in</label><select id="sl_case">${cases.map(b=>`<option value="${esc(b.id)}" ${b.id===caseId0?"selected":""}>${esc(b.name)}</option>`).join("")}<option value="__new" ${caseId0==="__new"?"selected":""}>New display case: Sealed</option></select></div>
      </div>
    </div>
    <div class="mfoot"><button class="btn" type="button" data-mclose>Cancel</button><button class="btn primary" type="button" id="slAdd" hidden></button></div>
  </div></div>`;
  const lang = $("#sl_lang"), setIn = $("#sl_set"), qIn = $("#sl_q"), out = $("#slOut");
  const say = (html, err) => { out.innerHTML = html ? `<p class="hint${err?" err":""}">${html}</p>` : ""; };
  const count = () => Math.max(1, Math.min(10, Math.floor(+$("#sl_count").value) || 1));
  const sync = () => {
    $("#slFind").disabled = M.busy;
    const add = $("#slAdd"); add.hidden = !M.pick;
    $("#slMake").hidden = !M.pick;
    if(M.pick){ const n = count(); add.disabled = M.busy; add.textContent = M.busy ? "Adding…" : n===1 ? "Add 1 item" : `Add ${n} items`; }
  };
  const loadSets = async () => {
    const l = lang.value; M.sets = null; M.set = null; M.setsFor = l; $("#sl_sets").innerHTML = "";
    try{ const r = await window.ledgerApi.call("GET", `api/sealed/sets?lang=${l}`); if(M.setsFor!==l) return; M.sets = r.sets || []; }
    catch(err){ if(M.setsFor===l) say(esc(err?.message || "TCGplayer's sets didn't load. Try again."), true); return; }
    $("#sl_sets").innerHTML = M.sets.map(x=>`<option value="${esc(x.name)}">${esc([x.code, x.released?.slice(0,4)].filter(Boolean).join(" · "))}</option>`).join("");
  };
  const setNamed = () => {
    const v = setIn.value.trim().toLowerCase(); if(!v || !M.sets) return null;
    return M.sets.find(x=>x.name.toLowerCase()===v) || M.sets.find(x=>x.set.toLowerCase()===v) || null;
  };
  const results = r => {
    M.res = r.products;
    const ix = r.indexed, note = M.open ? SL.gatheringNote(ix) : "", gathering = note ? `<p class="hint">${esc(note)}</p>` : "";
    if(!r.products.length){ out.innerHTML = `<p class="hint">${M.open ? (ix && !ix.ready ? "None found yet. Try fewer words." : "No sealed products in any set match that. Try fewer words.") : `No sealed products in ${esc(r.set.set)} match that. Try fewer words.`}</p>${gathering}`; return; }
    out.innerHTML = `<ul class="sealres">${r.products.map((p,i)=>`<li><button type="button" class="sealpick" data-sp="${i}" aria-pressed="false"><img src="${esc(p.imageUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer"><span class="sealtxt"><b>${esc(p.name)}</b><span class="hint">${esc(SL.resultLine(p, M.open))}</span></span></button></li>`).join("")}</ul>${r.more?`<p class="hint">Showing the first ${r.products.length}. Add words to the name to narrow it.</p>`:""}${gathering}`;
  };
  const find = async () => {
    if(M.busy) return;
    if(!setIn.value.trim()){
      const path = SL.openSearchPath(lang.value, qIn.value);
      if(!path){ M.pick = null; sync(); return say("Type some words of the name, or pick a set.", true); }
      M.open = true; M.set = null; M.pick = null; M.busy = true; sync(); say("Looking in TCGplayer's catalog…");
      try{
        const r = await window.ledgerApi.call("GET", path);
        M.busy = false; results(r);
      }catch(err){ M.busy = false; say(esc(err?.message || "That didn't work. Try again."), true); }
      return sync();
    }
    M.open = false;
    const set = setNamed();
    if(!set){ M.pick = null; sync(); return say(M.sets ? "Pick a set from the list." : "TCGplayer's sets haven't loaded yet. Try again in a moment.", true); }
    M.set = set; M.pick = null; M.busy = true; sync(); say("Looking in TCGplayer's catalog…");
    try{
      const r = await window.ledgerApi.call("GET", `api/sealed/products?lang=${lang.value}&set=${set.id}&q=${encodeURIComponent(qIn.value.trim())}`);
      M.busy = false; M.set = r.set; results(r);
    }catch(err){ M.busy = false; say(esc(err?.message || "That didn't work. Try again."), true); }
    sync();
  };
  const make = async () => {
    if(!M.pick || M.busy) return;
    const p = M.pick, n = count(), paidText = $("#sl_paid").value.trim().replace(/[$,\s]/g,"");
    const paid = paidText==="" ? null : Number(paidText);
    if(paid!==null && (!Number.isFinite(paid) || paid<0 || paid>100000000)) return toast("Paid is a number of dollars, like 119.99.");
    const owner = $("#sl_owner").value, at = nowISO();
    M.busy = true; sync();
    let caseId = $("#sl_case").value;
    if(caseId==="__new"){
      caseId = rid();
      if(!await guard(()=> S.db.collection("binders").doc(caseId).set({name:"Sealed", color:BINDER_COLORS[S.binders.length % BINDER_COLORS.length], kind:"case", owner, order:Math.max(0,...S.binders.map(x=>x.order||0))+1, createdAt:at}))){ M.busy = false; return sync(); }
    }
    const docs = SL.newItems({product:p, set:M.set, lang:lang.value, type:$("#sl_type").value, paid, date:$("#sl_date").value || today(), owner, binderId:caseId, count:n, at, rid});
    let added = 0;
    for(const d of docs) if(await guard(()=> S.db.collection("cards").doc(rid()).set(d))) added++;
    M.busy = false;
    if(!added) return sync();
    toast(added===n ? `Added ${n===1?"":n+" × "}${p.name} to ${binderById(caseId)?.name || "Sealed"}. Looking up its price and picture…` : `${added} of ${n} added. Try the rest again.`);
    closeModal(); S.binderId = caseId; S.page = 1; persistNav(); render();
  };
  out.addEventListener("click", e => {
    const b = e.target.closest("[data-sp]"); if(!b || !M.res) return;
    const p = M.res[+b.dataset.sp]; if(!p) return;
    M.pick = p;
    out.querySelectorAll("[data-sp]").forEach(x=>x.setAttribute("aria-pressed", x===b));
    $("#slPicked").textContent = p.name; $("#sl_type").value = p.type;
    const price = $("#slPrice"); price.textContent = "";
    if(M.open && p.set){
      M.set = p.set;
      // The open search has no prices: ask for this product's in its own set. Adding never waits for it.
      window.ledgerApi.call("GET", SL.pricePath(lang.value, p)).then(r => {
        if(M.pick===p) price.textContent = SL.priceText(r, p.productId);
      }).catch(()=>{});
    }
    sync(); $("#slMake").scrollIntoView({block:"nearest"});
  });
  lang.onchange = () => { M.pick = null; M.res = null; out.innerHTML = ""; loadSets(); sync(); };
  setIn.addEventListener("input", () => { M.pick = null; M.res = null; out.innerHTML = ""; sync(); });
  for(const el of [setIn, qIn]) el.addEventListener("keydown", e => { if(e.key==="Enter"){ e.preventDefault(); find(); } });
  $("#sl_count").oninput = sync;
  $("#slFind").onclick = find; $("#slAdd").onclick = make;
  loadSets(); sync();
  setTimeout(()=>setIn.focus(), 30);
}
/* ---------- cards to check ----------
   What the nightly check against TCGdex (src/application/catalog/fill-card-details.ts) found wrong with a card, plus cards
   without a certain price match. The same rules as status.txt (src/domain/cards/attention.ts, detailsProblem). */
const checkIdentity = c => `${String(c.name??"").trim().toLowerCase()}|${String(c.number??"").replace(/\s+/g,"").toLowerCase()}`;
const normLabel = s => String(s??"").toLowerCase().replace(/[^a-z0-9]/g,"");
const CHECK_KINDS = [
  {k:"set", h:"Filed under another set"},
  {k:"name", h:"Name may be misspelled"},
  {k:"several", h:"Several cards match"},
  {k:"missing", h:"Not in the card database"},
  {k:"price", h:"No certain price match"},
  {k:"disagree", h:"Price sources disagree"}
];
function cardChecks(c){
  if(window.BinderSealed.isSealed(c)) return [];
  const out = [], d = c.details;
  if(d && d.v===DETAILS_VERSION && c.checksIgnored!==checkIdentity(c)){
    if(d.filedUnder && normLabel(c.set)===normLabel(d.filedUnder.as)) out.push({k:"set", title:"Filed under the wrong set", text:`Filed under ${d.filedUnder.name}, but ${c.name} ${c.number} is from ${d.set}${c.released?` (${c.released.slice(0,4)})`:""}.`});
    else if(d.result==="notFound" && d.suggest?.length) out.push({k:"name", title:"Name may be misspelled", text:`Not in the card database. Did you mean ${d.suggest.map(x=>x.name).join(" or ")}?`});
    else if(d.result==="several") out.push({k:"several", title:"Several cards match", text:`${(d.options||[]).length || "Several"} cards are ${c.name} ${c.number}. Which one is yours?`});
    else if(d.result==="notFound" && !pricedFromProduct(c)) out.push({k:"missing", title:"Not in the card database", text:"TCGdex doesn't have it. Check the name and number, or ignore it if it's right (brand-new and some box-set cards aren't listed; it's checked again weekly)."});
  }
  const p = c.pricing;
  if(p && c.status!=="sold" && c.status!=="traded"){
    if(p.source==="none" && !p.error && Array.isArray(p.candidates)) out.push({k:"price", title:"No certain price match", text:"The price sites had no certain match. Open it and choose the product."});
    else if(typeof p.error==="string" && p.error.includes("has no price for this printing")) out.push({k:"price", title:"No price yet", text:p.error});
    if(p.disagree?.quotes && c.pricesDisagreeIgnored!==p.disagree.sig){
      // (Cardmarket is no longer a source; its label is for disagreements logged before it was dropped.)
      const SRC = {pricecharting:"PriceCharting", tcgplayer:"TCGplayer", cardmarket:"Cardmarket"};
      const list = Object.entries(p.disagree.quotes).map(([k,v])=>`${SRC[k]||k} US$${Number(v).toFixed(2)}`).join(", ");
      out.push({k:"disagree", title:"Price sources disagree", text:`${list}. One of its matches may be another printing or set (a reprint priced as its original, say). Open it to check its products (Change match), or ignore this if the prices are right.`});
    }
  }
  return out;
}
const checkCount = () => S.cards.filter(c=>cardChecks(c).length).length;
/* linked to a product on a price site: that confirms its name and number, and fills its set and release date */
function pricedFromProduct(c){ const p = c.pricing; return !!p && (p.source==="pricecharting" || p.source==="tcgplayer") && !!p.id; }
/* the person's own label for a set: another card matched to it (Pokemon Base Set 2 · PBS), else TCGdex's */
function labelForSet(c){
  const d = c.details, mine = S.cards.find(x => x.id!==c.id && x.details?.setId===d.setId && x.set && !(x.details?.filedUnder && normLabel(x.set)===normLabel(x.details.filedUnder.as)));
  return mine ? {set:mine.set, setCode:mine.setCode||d.setCode||""} : {set:d.set, setCode:d.setCode||""};
}
/* "Mega Eelektross ex" typed as "… EX": keep the person's way of writing the last word */
function suggestedName(c, s){
  const mine = String(c.name||"").trim().split(/\s+/), theirs = s.name.split(/\s+/);
  if(mine.length && theirs.length && mine.at(-1).toLowerCase()===theirs.at(-1).toLowerCase()) theirs[theirs.length-1] = mine.at(-1);
  return theirs.join(" ");
}
let CHK = {done:new Set()};
function checksModal(){
  CHK = {done:new Set()};
  $("#modalRoot").innerHTML = `<div class="modal" data-mclose><div class="mcard" id="chkCard" role="dialog" aria-modal="true" aria-labelledby="chkTitle">
    <h2 id="chkTitle">Cards to check</h2>
    <p class="lead">Each night the binder checks every card against TCGdex, a free card database. These look wrong or couldn't be confirmed. ${canEdit()?"Fix one in a tap, open it, or ignore it if it's right. An ignored card comes back if you change its name or number.":"Open one to see it."}</p>
    <div id="chkList"></div>
    <div class="mfoot"><button class="btn" type="button" data-mclose>Close</button></div>
  </div></div>`;
  $("#chkList").onclick = e => void checkAction(e);
  renderChecks();
}
function renderChecks(){
  const box = $("#chkList"); if(!box) return;
  const items = S.cards.flatMap(c => cardChecks(c).map(x => ({c, ...x}))).filter(x => !CHK.done.has(x.c.id+"|"+x.k));
  if(!items.length){ box.innerHTML = `<p class="empty-state">Nothing to check. Every card matches the card database or has been ignored.</p>`; return; }
  const viewer = !canEdit();
  box.innerHTML = CHECK_KINDS.map(K => {
    const list = items.filter(x=>x.k===K.k); if(!list.length) return "";
    return `<section class="chksec"><h3>${esc(K.h)} <span class="hint">${list.length}</span></h3><ul class="chklist">${list.map(x => {
      const c = x.c, d = c.details || {}, id = esc(c.id);
      let fix = "";
      if(!viewer && x.k==="set"){ const l = labelForSet(c); fix = `<button class="btn sm primary" type="button" data-cfix="set" data-cid="${id}">File under ${esc(l.set)}</button>`; }
      if(!viewer && x.k==="name") fix = d.suggest.map((s,i)=>`<button class="btn sm primary" type="button" data-cfix="name" data-cid="${id}" data-copt="${i}">Rename to ${esc(suggestedName(c, s))}</button>`).join("");
      const choices = !viewer && x.k==="several" && d.options?.length ? `<div class="dchoices">${d.options.map(o=>`<button type="button" class="dchoice" data-cfix="pick" data-cid="${id}" data-copt="${esc(o.id)}">${o.thumb?`<img src="${esc(o.thumb)}" alt="" loading="lazy">`:`<span class="thumb"></span>`}<span class="dtxt"><b>${esc(o.set)}</b><span class="mono">${esc([o.setCode, o.number+(o.total?`/${o.total}`:"")].filter(Boolean).join(" "))}</span></span></button>`).join("")}</div>` : "";
      const ign = viewer || x.k==="price" ? "" : x.k==="disagree" ? `<button class="btn sm ghost" type="button" data-cfix="ignoreprices" data-cid="${id}">The prices are right</button>` : `<button class="btn sm ghost" type="button" data-cfix="ignore" data-cid="${id}">Ignore</button>`;
      if(!viewer && x.k==="disagree" && window.BinderPastPrices.sources(c.prices).length > 1) fix = `<button class="btn sm primary" type="button" data-fixpast="${id}">Fix past daily prices…</button>`;
      return `<li><div class="chkhead">${shown(c)?`<img class="thumb" src="${imgURL(shown(c))}" alt="" loading="lazy">`:`<span class="thumb"></span>`}<div><b>${esc(c.name||"Unnamed card")}</b> <span class="mono hint">${esc(metaLine(c))}</span><p>${esc(x.text)}</p><p class="hint">${esc(whereIs(c).label)}</p></div></div>
        ${choices}<div class="chkacts">${fix}<button class="btn sm" type="button" data-cfix="open" data-cid="${id}">Open</button>${ign}</div></li>`;
    }).join("")}</ul></section>`;
  }).join("");
}
async function checkAction(e){
  const b = e.target.closest("[data-cfix]"); if(!b) return;
  const c = S.cards.find(x=>x.id===b.dataset.cid); if(!c) return;
  const kind = b.dataset.cfix, k = {set:"set", name:"name", pick:"several"}[kind];
  if(kind==="open"){ closeModal(); return showCard(c.id); }
  b.disabled = true;
  let ok = false, msg = "";
  if(kind==="set"){ const l = labelForSet(c); ok = await updateCard(c.id, {set:l.set, setCode:l.setCode}); msg = `${c.name} is filed under ${l.set}`; }
  if(kind==="name"){ const n = suggestedName(c, c.details.suggest[+b.dataset.copt]); ok = await updateCard(c.id, {name:n}); msg = `Renamed to ${n}. Its details and price are being looked up.`; }
  if(kind==="pick"){
    try{ await window.ledgerApi.call("POST", `api/cards/${encodeURIComponent(c.id)}/details`, {id:b.dataset.copt}); ok = true; msg = `${c.name}: set filled in. Its price is being looked up.`; }
    catch(err){ toast(err?.message || "Couldn't use that card. Try again."); }
  }
  if(kind==="ignore"){ ok = await updateCard(c.id, {checksIgnored:checkIdentity(c)}); msg = `${c.name} won't be flagged unless its name or number changes`; }
  if(kind==="ignoreprices"){ ok = await updateCard(c.id, {pricesDisagreeIgnored:c.pricing.disagree.sig}); msg = `${c.name} won't be flagged for this unless its matches change`; }
  if(!ok){ b.disabled = false; return; }
  for(const x of cardChecks(c)) if(kind==="ignore" ? x.k!=="price" && x.k!=="disagree" : kind==="ignoreprices" ? x.k==="disagree" : x.k===k) CHK.done.add(c.id+"|"+x.k);
  toast(msg); renderChecks(); renderStats();
}

/* ---------- quick swap ----------
   Swap with… in a card's drawer (or Swap with two cards selected): the next card or empty pocket
   tapped, on any page or binder, trades places with it straight away. */
function swapBar(){
  const c = S.cards.find(x=>x.id===S.swap?.id); if(!c){ S.swap = null; return ""; }
  const k = stackOf(c).length;
  return `<div class="pickbar swapbar" role="status"><span>Swap <b>${esc(c.name||"Unnamed card")}</b>${k>1?` <b>×${k}</b>`:""} <span class="hint">(${esc(locShort(c))})</span>: tap the card or empty pocket to trade places with. Other pages and binders work too.</span><button class="btn sm" type="button" id="swapCancel">Cancel</button></div>`;
}
/* Swap with…: two whole pockets trade places (every copy in each), or a pocket moves to an empty one.
   One request moves them all (POST /api/cards/place), and Undo sends the old places back. */
const stackOf = c => c.binderId && c.page && c.slot && binderById(c.binderId) && !isCase(binderById(c.binderId)) ? stackAt(c.binderId, c.page, c.slot) : [c];
async function swapWith(target){
  const a = S.cards.find(c=>c.id===S.swap?.id); S.swap = null;
  if(!a) return renderMain();
  if(target.id===a.id){ renderMain(); return toast("That's the same card. Swap with… again to pick another."); }
  const loc = c => ({binderId:c.binderId||null, page:c.page||null, slot:c.slot||null});
  const b = target.id ? S.cards.find(c=>c.id===target.id) : null;
  const sideA = stackOf(a), sideB = b ? stackOf(b) : [];
  if(sideB.some(c=>c.id===a.id)){ renderMain(); return toast("Those are in the same pocket. Swap with… again to pick another."); }
  const locA = loc(a), locB = b ? loc(b) : {binderId:target.binderId, page:target.page, slot:target.slot};
  const moves = [...sideA.map(c=>({id:c.id, ...locB})), ...sideB.map(c=>({id:c.id, ...locA}))];
  const before = [...sideA, ...sideB].map(c=>({id:c.id, ...loc(c)}));
  if(!(await sendPlaces(moves))) return renderMain();
  render();
  const name = (c, side) => (c.name || "Unnamed card") + (side.length>1 ? ` ×${side.length}` : "");
  toast(b ? `Swapped ${name(a, sideA)} and ${name(b, sideB)}` : `Moved ${name(a, sideA)} to ${locText(locB)}`, {label:"Undo", run:() => void undoPlaces(before, b ? "Swapped back" : "Moved back")});
}
/* ---------- move to binder ----------
   Press and hold, then Move: the selected cards go to a binder, after its last card or from a
   pocket you pick (cards in the way shift along to the next empty pocket). The pockets they
   leave stay empty. Saved all at once (POST /api/cards/place), with Undo. */
let moveTo = {bid:null, at:"end", page:1, slot:1};
const placeOf = c => {
  const b = binderById(c.binderId);
  if(isCase(b)) return {id:c.id, binderId:b.id, page:null, slot:null};
  const inB = !!(b && c.page && c.slot); return {id:c.id, binderId:inB?c.binderId:null, page:inB?c.page:null, slot:inB?c.slot:null};
};
/* pockets per page, or null for a display case (move.js puts cards in it with no pocket) */
const movePockets = b => isCase(b) ? null : pocketsOf(b);
/* whether a unit of selected cards may go in with the cards in a pocket: they are all copies of its first card */
const joinsStack = (unitIds, occIds) => {
  const by = id => S.cards.find(c=>c.id===id), lead = by(unitIds[0]);
  return !!lead && occIds.every(id => { const o = by(id); return !!o && window.BinderStack.same(lead, o); });
};
/* a pocket's selected copies move together as one unit */
const moveUnits = list => window.BinderStack.units(list).map(u=>u.map(c=>c.id));
function movePlan(bid, list, at){
  const b = binderById(bid);
  return window.BinderMove.plan(movePockets(b), cardsIn(bid), moveUnits(list), at, {joins:joinsStack});
}
function moveModal(ids){
  if(!mayEdit()) return;
  const list = ids.map(id=>S.cards.find(c=>c.id===id)).filter(c=>c && held(c))
    .sort((a,b)=> SORTS.loc(a) < SORTS.loc(b) ? -1 : SORTS.loc(a) > SORTS.loc(b) ? 1 : 0);
  if(!list.length) return toast("Sold and traded cards can't be moved to a binder.");
  const bs = sortedBinders(); if(!bs.length) return toast("Make a binder first, with + New binder.");
  moveTo.bid = window.BinderMove.target(bs.map(b=>b.id), S.binderId, moveTo.bid);
  const one = list.length===1, what = one ? esc(list[0].name||"Unnamed card") : `${list.length} cards`;
  $("#modalRoot").innerHTML = `<div class="modal" data-mclose><div class="mcard narrow" role="dialog" aria-modal="true" aria-labelledby="mvTitle">
    <h2 id="mvTitle">Move ${what}</h2>
    <p class="lead">${one?"It goes":"They go"} in the binder you choose. The pocket${one?"":"s"} ${one?"it leaves stays":"they leave stay"} empty.</p>
    <div class="form" style="grid-template-columns:1fr"><div class="field"><label for="mv_binder">${binderWord()}</label><select id="mv_binder">${bs.map(b=>binderOpt(b, moveTo.bid, ` · ${cardsIn(b.id).length} card${cardsIn(b.id).length===1?"":"s"}`)).join("")}</select></div></div>
    <fieldset class="sortopts" id="mvAt" style="margin-top:12px"><legend class="sr-only">Where in the binder</legend>
      <label><input type="radio" name="mvat" value="end" ${moveTo.at==="end"?"checked":""}><span id="mvEnd">At the end</span></label>
      <label><input type="radio" name="mvat" value="at" ${moveTo.at==="at"?"checked":""}>In a pocket I choose</label>
    </fieldset>
    <div class="form" id="mvSpot"></div>
    <p class="sortsum" id="mvPrev" aria-live="polite" style="margin-top:10px"></p>
    <div class="mfoot"><button class="btn" type="button" data-mclose>Cancel</button><button class="btn primary" type="button" id="mvGo">Move</button></div>
  </div></div>`;
  const at = () => moveTo.at==="at" ? {page:moveTo.page, slot:moveTo.slot} : null;
  const spotFields = () => {
    const b = binderById(moveTo.bid), n = pocketsOf(b), mp = maxPage(b.id) + 1;
    $("#mvAt").hidden = isCase(b);
    if(isCase(b)){ $("#mvSpot").hidden = true; return; }
    moveTo.page = Math.min(Math.max(1, moveTo.page|0), mp); moveTo.slot = Math.min(Math.max(1, moveTo.slot|0), n);
    $("#mvSpot").hidden = moveTo.at!=="at";
    $("#mvSpot").innerHTML = `<div class="field"><label for="mv_page">Page</label><select id="mv_page" class="mono">${Array.from({length:mp},(_,i)=>`<option value="${i+1}" ${moveTo.page===i+1?"selected":""}>${i+1}</option>`).join("")}</select></div>
      <div class="field"><label for="mv_slot">Pocket</label><select id="mv_slot" class="mono">${Array.from({length:n},(_,i)=>{ const l = stackAt(b.id, moveTo.page, i+1); return `<option value="${i+1}" ${moveTo.slot===i+1?"selected":""}>${i+1}${l.length?` · ${esc(l[0].name||"Unnamed card")}${l.length>1?` ×${l.length}`:""}`:" · empty"}</option>`; }).join("")}</select></div>`;
  };
  const show = () => {
    const b = binderById(moveTo.bid), p = movePlan(b.id, list, at()), first = p.moves[0];
    if(isCase(b)){ $("#mvPrev").innerHTML = `${one?"Goes in":"Go in"} the display case <b>${esc(b.name)}</b>. It has no pages or pockets, so nothing else moves.`; return; }
    const e = window.BinderMove.end(pocketsOf(b), cardsIn(b.id), list.map(c=>c.id));
    $("#mvEnd").textContent = `At the end (Page ${e.page} · #${e.slot})`;
    const mv = new Set(list.map(c=>c.id)), occ = moveTo.at==="at" ? stackAt(b.id, first.page, first.slot).filter(x=>!mv.has(x.id)) : [];
    const there = occ[0], k = p.shifted, joined = !!there && joinsStack(moveUnits(list)[0], occ.map(x=>x.id));
    const shift = !k ? "" : there && !joined
      ? ` ${esc(there.name||"The card there")} ${k>1?`and the ${k===2?"card":`${k-1} cards`} after it shift`:"shifts"} along, up to the next empty pocket.`
      : ` ${k} card${k===1?" shifts":"s shift"} along to make room, up to the next empty pocket.`;
    $("#mvPrev").innerHTML = `${one?"Goes in":"Go in"} <b>${esc(b.name)} · Page ${first.page} · Pocket ${first.slot}</b>${joined?` with the ${occ.length===1?"copy":`${occ.length} copies`} there`:""}${one?"":" onward"}.${shift}`;
  };
  $("#mv_binder").onchange = e => { moveTo.bid = e.target.value; spotFields(); show(); };
  $("#mvAt").onchange = e => { moveTo.at = e.target.value; spotFields(); show(); };
  $("#mvSpot").onchange = e => { if(e.target.id==="mv_page"){ moveTo.page = +e.target.value; spotFields(); } else moveTo.slot = +e.target.value; show(); };
  $("#mvGo").onclick = async () => {
    const b = binderById(moveTo.bid), go = $("#mvGo"); if(!b) return;
    const p = movePlan(b.id, list, at()), first = p.moves[0];
    const moves = p.moves.map(m=>({id:m.id, binderId:b.id, page:m.page, slot:m.slot}));
    const before = moves.map(m=>placeOf(S.cards.find(c=>c.id===m.id)));
    go.disabled = true;
    try{ await window.ledgerApi.call("POST", "api/cards/place", {moves}); }
    catch(err){ go.disabled = false; return toast(err?.message || "Couldn't move. Check your connection and try again."); }
    applyPlaces(moves); closeModal(); if(S.pick) endPick(); render();
    const where = isCase(b) ? b.name : `${b.name} · Page ${first.page} · Pocket ${first.slot}`;
    toast(`${one ? `Moved ${list[0].name||"the card"} to` : `Moved ${list.length} cards to`} ${where}${one||isCase(b)?"":" onward"}${p.shifted?` (${p.shifted} shifted along)`:""}`, {label:"Undo", run:() => void undoPlaces(before)});
  };
  spotFields(); show();
  setTimeout(()=> $("#mv_binder")?.focus(), 30);
}
function applyPlaces(moves){ for(const m of moves){ const c = S.cards.find(x=>x.id===m.id); if(c) Object.assign(c, {binderId:m.binderId, page:m.page, slot:m.slot}); } }
async function undoPlaces(before, said = "Moved back"){
  try{ await window.ledgerApi.call("POST", "api/cards/place", {moves:before}); applyPlaces(before); render(); toast(said); }
  catch(err){ toast(err?.message || "Couldn't undo the move."); }
}

/* ---------- arrange a binder ----------
   Every pocket of a binder in order, page by page, empty pockets too. Drag a card (or an empty
   pocket) by its handle, or move it one place with ↑ ↓, until the list matches the real binder;
   Save puts every card in its new page and pocket at once (POST /api/binders/:id/arrange). */
let ARR = null; // {bid, n, rows:[cardId|null], orig:[...], with: Map(cardId → the other copies in its pocket), sig}
function arrangeFromData(b){
  const n = pocketsOf(b), mp = maxPage(b.id), rows = [], follow = new Map(), extra = [], BS = window.BinderStack;
  // each row is a pocket, led by its top copy; the other copies of that card ride along (follow)
  for(let p=1;p<=mp;p++) for(let s=1;s<=n;s++){
    const list = stackAt(b.id, p, s);
    if(!list.length){ rows.push(null); continue; }
    const [main, ...others] = BS.units(list);
    rows.push(main[0].id); follow.set(main[0].id, main.slice(1).map(c=>c.id));
    extra.push(...others); // a different card sharing the pocket (older data) gets a pocket of its own at the end
  }
  // cards with no pocket, or in a pocket past the page size, go at the end too
  const placed = new Set([...follow.entries()].flatMap(([id, f]) => [id, ...f]));
  extra.push(...BS.units(cardsIn(b.id).filter(c => !placed.has(c.id) && !extra.some(u => u.some(x => x.id===c.id)))));
  for(const u of extra){ rows.push(u[0].id); follow.set(u[0].id, u.slice(1).map(c=>c.id)); }
  while(rows.length % n) rows.push(null);
  return {bid:b.id, n, rows, orig:rows.slice(), with:follow, sig:[...follow].map(([id, f]) => id+":"+f.join(",")).join("|")};
}
const arrDirty = () => !!ARR && ARR.rows.join() !== ARR.orig.join();
/* how many cards move: a pocket's copies count together with it */
const arrMoved = () => !ARR ? 0 : ARR.rows.reduce((t, id, i) => t + (id && ARR.orig.indexOf(id)!==i ? 1 + (ARR.with.get(id)?.length || 0) : 0), 0);
const arrPlace = (i, n) => ({page:Math.floor(i/n)+1, slot:i%n+1});
function renderArrange(m, b){
  if(ADRAG) return; // a live update mid-drag waits for the drop
  const fresh = arrangeFromData(b);
  if(!ARR || ARR.bid!==b.id || ARR.n!==fresh.n || (!arrDirty() && (ARR.orig.join()!==fresh.rows.join() || ARR.sig!==fresh.sig))) ARR = fresh;
  const viewer = !canEdit();
  m.innerHTML = `<div class="arrview">
    <div class="arrbar">
      <p class="hint">${viewer ? "You have view-only access, so the order can't be saved." : `<b>Type to place</b>: type each card's name in the order it sits in your binder. Or drag a card by <span class="arrgrip" aria-hidden="true">⠿</span> (or use ↑ ↓), or tap two cards to swap them. Empty pockets move too. Nothing is saved until you press Save.`}</p>
      <div class="arracts"><button class="btn sm primary" type="button" id="arrType" title="Type each card's name in pocket order">Type to place</button><button class="btn sm" type="button" id="arrAddPage">Add a page</button><button class="btn sm" type="button" id="arrReset">Reset</button><button class="btn sm primary" type="button" id="arrSave">Save</button></div>
    </div>
    <div id="arrPlace"></div>
    <ol class="arrlist" id="arrList" aria-label="Pockets of ${esc(b.name)} in order"></ol>
  </div>`;
  renderArrList(); renderPlace();
}
function renderArrList(focus){
  const list = $("#arrList"); if(!list || !ARR) return;
  const n = ARR.n; let h = "";
  ARR.rows.forEach((id,i) => {
    const {page, slot} = arrPlace(i, n);
    if(slot===1) h += `<li class="arrpage" aria-hidden="true">Page ${page}</li>`;
    const c = id ? S.cards.find(x=>x.id===id) : null, was = id ? ARR.orig.indexOf(id) : -1;
    const moved = id && was!==i, from = moved ? arrPlace(was, n) : null;
    h += `<li class="arrrow${id?"":" empty"}${moved?" moved":""}${ARR.sel===i?" selected":""}${c?.placeholder?" ph":""}" data-i="${i}" data-arr="${esc(id||"")}">
      <span class="arrpos mono">#${slot}</span>
      ${c ? (shown(c)?`<img class="thumb" src="${imgURL(shown(c))}" alt="" loading="lazy">`:`<span class="thumb"></span>`) : `<span class="thumb emptythumb"></span>`}
      <span class="arrname">${c ? `<b>${esc(c.name||"Unnamed card")}${ARR.with.get(id)?.length ? ` ×${ARR.with.get(id).length+1}` : ""}</b><span class="hint">${esc(metaLine(c))}${c.placeholder?" · placeholder":""}${moved?` · was p${from.page} #${from.slot}`:""}</span>` : `<span class="hint">Empty pocket</span>`}</span>
      <button class="btn sm ghost arrbtn" type="button" data-arrmove="-1" aria-label="Move ${esc(c?.name||"empty pocket")} up" ${i===0?"disabled":""}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg></button>
      <button class="btn sm ghost arrbtn" type="button" data-arrmove="1" aria-label="Move ${esc(c?.name||"empty pocket")} down" ${i===ARR.rows.length-1?"disabled":""}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
      <span class="arrhandle" aria-hidden="true" title="Drag">⠿</span></li>`;
  });
  list.innerHTML = h;
  const moved = arrMoved(), dirty = arrDirty(), viewer = !canEdit();
  const save = $("#arrSave"); save.disabled = !dirty || viewer; save.textContent = dirty ? `Save${moved?` · ${moved} card${moved===1?"":"s"} move`:""}` : "Save";
  $("#arrReset").disabled = !dirty;
  if(focus!=null) list.querySelector(`.arrrow[data-i="${focus.i}"] [data-arrmove="${focus.d}"]`)?.focus();
}
/* tap one row, then another: they trade places (tap the same row again to let go) */
function arrTap(i){
  if(!ARR) return;
  if(ARR.place) placeStop();
  if(ARR.sel==null){ ARR.sel = i; return renderArrList(); }
  const j = ARR.sel; ARR.sel = null;
  if(j!==i) [ARR.rows[i], ARR.rows[j]] = [ARR.rows[j], ARR.rows[i]];
  renderArrList();
}
function arrMove(i, d){
  ARR.sel = null; if(ARR.place) placeStop();
  const j = i + d; if(!ARR || j<0 || j>=ARR.rows.length) return;
  [ARR.rows[i], ARR.rows[j]] = [ARR.rows[j], ARR.rows[i]];
  renderArrList({i:j, d});
}
async function arrSave(){
  if(!arrDirty()) return;
  const b = binderById(ARR.bid); if(!b) return;
  const save = $("#arrSave"); save.disabled = true;
  const before = cardsIn(b.id).map(c=>({id:c.id, page:c.page, slot:c.slot}));
  const moves = ARR.rows.flatMap((id,i) => id ? [id, ...(ARR.with.get(id) || [])].map(x => ({id:x, ...arrPlace(i, ARR.n)})) : []);
  try{
    const r = await window.ledgerApi.call("POST", `api/binders/${encodeURIComponent(b.id)}/arrange`, {moves});
    arrApply(moves); ARR.orig = ARR.rows.slice(); renderArrList();
    toast(`Saved ${b.name}: ${r.moved} card${r.moved===1?"":"s"} moved`, {label:"Undo", run:() => void arrUndo(b, before, moves)});
  }catch(e){ save.disabled = false; toast(e?.code==="conflict" ? "The binder changed meanwhile (a card was added, moved or removed), so nothing moved. Tap Reset to start from how it is now." : e?.message || "Couldn't save the new order. Try again."); }
}
/* the new places, seen at once (before the live update arrives) */
function arrApply(moves){ for(const m of moves){ const c = S.cards.find(x=>x.id===m.id); if(c){ c.page = m.page; c.slot = m.slot; } } }
async function arrUndo(b, before, after){
  const old = new Map(before.filter(m=>m.page && m.slot).map(m=>[m.id, m]));
  const moves = after.map(m => old.get(m.id) || m);
  try{
    await window.ledgerApi.call("POST", `api/binders/${encodeURIComponent(b.id)}/arrange`, {moves});
    arrApply(moves); ARR = null; toast(`${b.name} is back the way it was`); render();
  }catch(e){ toast(e?.message || "Couldn't undo it."); }
}
/* Type to place: go through the real binder pocket by pocket, typing each card's name (or number,
   or set) and picking the match; it goes in the next pocket. Cards not placed yet follow. */
function placeStart(){ if(!ARR) return; ARR.sel = null; ARR.place = {seq:[], base:ARR.rows.slice(), q:"", hi:0, last:""}; renderPlace(); }
function placeStop(){ if(ARR) ARR.place = null; renderPlace(); }
function placeRows(){
  const P = ARR.place, placed = new Set(P.seq.filter(Boolean));
  const rows = [...P.seq, ...P.base.filter(id => id && !placed.has(id))];
  while(rows.length < ARR.n || rows.length % ARR.n) rows.push(null);
  return rows;
}
const placeLeft = () => { const P = ARR.place, placed = new Set(P.seq.filter(Boolean)); return P.base.filter(id => id && !placed.has(id)); };
function placeMatches(){
  const q = ARR.place.q.trim(); if(!q) return [];
  const cards = placeLeft().map(id => S.cards.find(c => c.id===id)).filter(Boolean);
  return window.BinderSearch.search(cards, q, {limit:8, order:SORTS.loc}).map(r => r.card);
}
function renderPlace(){
  const box = $("#arrPlace"); if(!box) return;
  if(!ARR?.place){ box.innerHTML = ""; const t = $("#arrType"); if(t) t.hidden = false; return; }
  const t = $("#arrType"); if(t) t.hidden = true;
  if(!$("#arrQ")){
    box.innerHTML = `<div class="placebox">
      <div class="placehead"><span id="placeNext"></span><span class="hint" id="placeCount"></span></div>
      <input id="arrQ" type="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Type the card's name, number or set…">
      <div class="placeres" id="arrRes" role="listbox" aria-label="Matching cards"></div>
      <div class="placeacts"><button class="btn sm" type="button" id="arrSkip">Skip pocket</button><button class="btn sm" type="button" id="arrUndoLast">Undo last</button><button class="btn sm ghost" type="button" id="arrPlaceDone">Done</button><span class="hint" id="placeLast" aria-live="polite"></span></div>
    </div>`;
  }
  const P = ARR.place, next = arrPlace(P.seq.length, ARR.n), q = $("#arrQ");
  $("#placeNext").innerHTML = `Next pocket <b>Page ${next.page} · #${next.slot}</b>`;
  $("#placeCount").textContent = `${P.seq.filter(Boolean).length} placed · ${placeLeft().length} to go`;
  q.setAttribute("aria-label", `Card for page ${next.page}, pocket ${next.slot}`);
  if(q.value !== P.q) q.value = P.q;
  $("#arrUndoLast").disabled = !P.seq.length;
  $("#placeLast").textContent = P.last;
  renderPlaceRes();
  if(document.activeElement !== q) q.focus({preventScroll:true});
}
function renderPlaceRes(){
  const box = $("#arrRes"); if(!box || !ARR?.place) return;
  const P = ARR.place, m = placeMatches(); P.hi = Math.min(P.hi, Math.max(0, m.length-1));
  if(!P.q.trim()){ box.innerHTML = placeLeft().length ? "" : `<p class="hint">Every card is placed. Press Save.</p>`; return; }
  if(!m.length){ box.innerHTML = `<p class="hint">No card left in this binder matches “${esc(P.q.trim())}”.</p>`; return; }
  box.innerHTML = m.map((c,k) => `<button type="button" class="placeopt${k===P.hi?" hi":""}" role="option" aria-selected="${k===P.hi}" data-place="${esc(c.id)}">${shown(c)?`<img class="thumb" src="${imgURL(shown(c))}" alt="" loading="lazy">`:`<span class="thumb"></span>`}<span class="arrname"><b>${esc(c.name||"Unnamed card")}</b><span class="hint">${esc(metaLine(c))} · now p${c.page||"?"} #${c.slot||"?"}</span></span></button>`).join("");
}
function placeCard(id){
  const P = ARR.place; if(!P) return;
  const c = id ? S.cards.find(x => x.id===id) : null, at = arrPlace(P.seq.length, ARR.n);
  P.seq.push(id || null); P.q = ""; P.hi = 0;
  P.last = c ? `${c.name||"Card"} → p${at.page} #${at.slot}` : `p${at.page} #${at.slot} left empty`;
  ARR.rows = placeRows(); renderArrList(); renderPlace();
}
function placeUndo(){
  const P = ARR.place; if(!P || !P.seq.length) return;
  const id = P.seq.pop(), c = id ? S.cards.find(x => x.id===id) : null;
  P.last = `Took back ${c ? c.name||"the card" : "the empty pocket"}`; P.q = ""; P.hi = 0;
  ARR.rows = placeRows(); renderArrList(); renderPlace();
}
document.addEventListener("keydown", e => {
  if(e.target.id!=="arrQ" || !ARR?.place) return;
  const m = placeMatches(), P = ARR.place;
  if(e.key==="ArrowDown" || e.key==="ArrowUp"){ e.preventDefault(); if(m.length){ P.hi = (P.hi + (e.key==="ArrowDown"?1:-1) + m.length) % m.length; renderPlaceRes(); } }
  else if(e.key==="Enter"){ e.preventDefault(); if(m[P.hi]) placeCard(m[P.hi].id); }
  else if(e.key==="Escape"){ e.preventDefault(); e.stopPropagation(); if(P.q){ P.q = ""; renderPlace(); } else placeStop(); }
}, true);

/* drag by the handle, with a mouse or a finger: the row moves through the list as the pointer does */
let ADRAG = null;
document.addEventListener("pointerdown", e => {
  const hd = e.target.closest("#arrList .arrhandle"); if(!hd || e.button>0) return;
  e.preventDefault();
  const li = hd.closest(".arrrow"); li.classList.add("dragging");
  ADRAG = {li, list:$("#arrList"), id:e.pointerId, y:e.clientY};
  try{ hd.setPointerCapture(e.pointerId); }catch(_){}
});
document.addEventListener("pointermove", e => {
  if(!ADRAG || e.pointerId!==ADRAG.id) return;
  e.preventDefault();
  const {li, list} = ADRAG, y = e.clientY;
  const rows = [...list.querySelectorAll(".arrrow:not(.dragging)")];
  const next = rows.find(r => { const rc = r.getBoundingClientRect(); return y < rc.top + rc.height/2; });
  if(next){ if(li.nextElementSibling!==next) list.insertBefore(li, next); }
  else if(rows.length && rows.at(-1).nextElementSibling!==li) rows.at(-1).after(li);
  if(y < 70) scrollBy(0, -14); else if(y > innerHeight-70) scrollBy(0, 14);
});
const arrDrop = e => {
  if(!ADRAG || e.pointerId!==ADRAG.id) return;
  const {list} = ADRAG; ADRAG = null;
  ARR.rows = [...list.querySelectorAll(".arrrow")].map(r => r.dataset.arr || null); ARR.sel = null; if(ARR.place) placeStop();
  renderArrList();
};
document.addEventListener("pointerup", arrDrop);
document.addEventListener("pointercancel", arrDrop);
addEventListener("beforeunload", e => { if((S.view==="arrange" && arrDirty()) || unsaved() || bbTyped() || (BULK.open && BULK.rows.length) || (CT.open && (CT.sides.front || CT.sides.back))){ e.preventDefault(); e.returnValue = ""; } });

/* ---------- sort a binder ----------
   Puts every card of a binder in order (release date or price) from page 1, pocket 1 with no
   gaps, after a preview. The server saves all the moves together; Undo sends the old places back.
   The binder's own layout is saved with the first sort (layout.js), and "My binder layout" puts
   it back, so the binder can go back and forth between its layout and a sorted order. */
const BINDER_ORDERS = [
  {k:"old", label:"Release date, oldest first"},
  {k:"new", label:"Release date, newest first"},
  {k:"high", label:"Price, highest first"},
  {k:"low", label:"Price, lowest first"}
];
function binderOrder(list, k){
  const cmp = (x,y) => x<y?-1:x>y?1:0;
  const byDate = k==="old" || k==="new", dir = k==="old" || k==="low" ? 1 : -1;
  const key = c => byDate ? (c.released || null) : valueOf(c);
  const tie = (a,b) => (byDate ? 0 : cmp(a.released||"9999", b.released||"9999")) || cmp(SORTS.set(a), SORTS.set(b)) || cmp(SORTS.name(a), SORTS.name(b)) || cmp(SORTS.loc(a), SORTS.loc(b));
  const known = list.filter(c=>key(c)!=null).sort((a,b)=> dir*cmp(key(a), key(b)) || tie(a,b));
  const rest = list.filter(c=>key(c)==null).sort((a,b)=> cmp(SORTS.loc(a), SORTS.loc(b)));
  return {order:[...known, ...rest], missing:rest.length};
}
const hasLayout = b => Array.isArray(b?.layout?.places) && b.layout.places.length > 0;
const layoutDate = b => { const d = new Date(b?.layout?.savedAt || ""); return isNaN(d) ? "earlier" : d.toLocaleDateString(undefined, {month:"short", day:"numeric", year:"numeric"}); };
/* A sort gives each pocket (a card, or the copies sharing a pocket) one pocket in the new order: it never
   stacks or unstacks cards. rows: one per pocket {c: the top copy, m: its new place, n: its copies}. */
function sortPlan(b, k){
  const n = pocketsOf(b), cards = cardsIn(b.id), units = window.BinderStack.units(cards);
  const unitOf = new Map(units.map(u=>[u[0].id, u]));
  const flat = placed => placed.flatMap(({c, m}) => unitOf.get(c.id).map(x=>({id:x.id, page:m.page, slot:m.slot})));
  let placed, missing, missingCards;
  if(k==="layout"){
    const r = window.BinderLayout.restore(n, cards, b.layout, units.map(u=>u.map(c=>c.id)));
    const at = new Map(r.moves.map(m=>[m.id, m]));
    placed = units.map(u=>({c:u[0], m:at.get(u[0].id)})).sort((x,y)=> x.m.page-y.m.page || x.m.slot-y.m.slot);
    missing = missingCards = r.added;
  } else {
    const o = binderOrder(units.map(u=>u[0]), k);
    placed = o.order.map((c,i)=>({c, m:{page:Math.floor(i/n)+1, slot:i%n+1}}));
    missing = o.missing;
    missingCards = placed.slice(placed.length - missing).reduce((t,x)=>t+unitOf.get(x.c.id).length, 0);
  }
  const moves = flat(placed), byId = new Map(cards.map(c=>[c.id, c]));
  const moved = moves.filter(m => byId.get(m.id).page!==m.page || byId.get(m.id).slot!==m.slot).length;
  return {n, order:placed.map(x=>x.c), rows:placed.map(x=>({c:x.c, m:x.m, n:unitOf.get(x.c.id).length})), moves, moved, missing, missingCards, cards:cards.length, pages:placed.length ? placed.at(-1).m.page : 0};
}
let sortK = "old";
function sortModal(id){
  const b = binderById(id); if(!b) return;
  const saved = hasLayout(b), atLayout = saved && window.BinderLayout.current(pocketsOf(b), cardsIn(b.id), b.layout, window.BinderStack.units(cardsIn(b.id)).map(u=>u.map(c=>c.id)));
  // The order the binder is in now, if it's one of the sorts (then it isn't saved as the layout unless asked).
  const sortedAs = BINDER_ORDERS.find(o => { const p = sortPlan(b, o.k); return !p.moved && p.missing < p.order.length; });
  const orders = [...(saved ? [{k:"layout", label:`My binder layout (saved ${layoutDate(b)})`}] : []), ...BINDER_ORDERS];
  let k = saved && !atLayout ? "layout" : sortK;
  // Save the layout with this sort: always when the binder is in its saved layout (that keeps cards
  // added since), by default when there's none yet, and only if asked when that would replace it.
  const autoSave = atLayout, offerSave = !atLayout;
  let save = autoSave || (!saved && !sortedAs);
  $("#modalRoot").innerHTML = `<div class="modal" data-mclose><div class="mcard narrow" role="dialog" aria-modal="true" aria-labelledby="sortTitle">
    <h2 id="sortTitle">Sort ${esc(b.name)}</h2>
    <p class="lead">Moves every card into the order you choose, from page 1, pocket 1 with no gaps, so you can rearrange the binder to match. A pocket's copies stay together. Your own layout is kept, so <i>My binder layout</i> can put it back any time. Nothing moves until you press Sort; Undo puts every card back.</p>
    <fieldset class="sortopts" id="sortOpts"><legend class="sr-only">Order</legend>${orders.map(o=>`<label><input type="radio" name="sortk" value="${o.k}" ${o.k===k?"checked":""}>${esc(o.label)}</label>`).join("")}</fieldset>
    <div id="sortSave"></div>
    <div id="sortPrev"></div>
    <div class="mfoot"><button class="btn" type="button" data-mclose>Cancel</button><button class="btn primary" type="button" id="sortGo">Sort binder</button></div>
  </div></div>`;
  const show = () => {
    const p = sortPlan(b, k), mine = k==="layout", byDate = k==="old" || k==="new";
    const what = byDate ? "release date" : "price";
    let rows = "", page = 0;
    p.rows.slice(0, 400).forEach(({c, m, n}) => {
      if(m.page!==page){ page = m.page; rows += `<li class="pg">Page ${page}</li>`; }
      const key = mine ? (c.page===m.page && c.slot===m.slot ? "stays" : c.page && c.slot ? `from p${c.page} #${c.slot}` : "")
        : byDate ? c.released : valueOf(c)!=null ? money(valueOf(c)) : null;
      rows += `<li class="${key==null?"none":""}"><span class="k">#${m.slot}</span><span class="nm">${esc(c.name||"Unnamed card")}${n>1?` <b>×${n}</b>`:""} <span class="hint">${esc(metaLine(c))}</span></span><span class="k">${esc(key ?? "no "+what)}</span></li>`;
    });
    const sum = mine
      ? (p.moved ? `<b>${p.moved} of ${p.cards} cards go back</b> to your layout.` : `<b>Already in your layout.</b>`) + (p.missingCards ? ` ${p.missingCards} card${p.missingCards===1?" was":"s were"} added since and go${p.missingCards===1?"es":""} after the last saved card.` : "")
      : (p.moved ? `<b>${p.moved} of ${p.cards} cards move</b>, across ${p.pages} page${p.pages===1?"":"s"}.` : `<b>Already in this order.</b>`) + (p.missingCards ? ` ${p.missingCards} card${p.missingCards===1?" has":"s have"} no ${what} and go${p.missingCards===1?"es":""} at the end, in their current order.${byDate?" Release dates are filled in overnight, or from Settings → Fill in missing details.":""}` : "");
    $("#sortPrev").innerHTML = `<p class="sortsum">${sum}</p><ol class="sortprev" aria-label="New order">${rows}</ol>`;
    $("#sortSave").innerHTML = mine ? "" : !offerSave
      ? `<p class="sortsum hint">Your binder layout is saved, so you can put it back after sorting.</p>`
      : `<label class="sortsave"><input type="checkbox" id="sortKeep" ${save?"checked":""}><span>${saved ? `Replace <i>My binder layout</i> (saved ${esc(layoutDate(b))}) with the current order` : sortedAs ? `Save the current order (${esc(sortedAs.label.toLowerCase())}) as <i>My binder layout</i>` : `Save the current layout as <i>My binder layout</i>, to put it back later`}</span></label>`;
    $("#sortGo").textContent = mine ? "Put back my layout" : "Sort binder";
    $("#sortGo").disabled = !p.moved;
  };
  $("#sortOpts").onchange = e => { k = e.target.value; if(k!=="layout") sortK = k; show(); };
  $("#sortSave").onchange = e => { if(e.target.id==="sortKeep") save = e.target.checked; };
  $("#sortGo").onclick = async () => {
    const p = sortPlan(b, k), go = $("#sortGo"), mine = k==="layout";
    const before = cardsIn(b.id).map(c=>({id:c.id, page:c.page, slot:c.slot}));
    go.disabled = true;
    try{
      const r = await window.ledgerApi.call("POST", `api/binders/${encodeURIComponent(b.id)}/arrange`, {moves:p.moves, ...(!mine && save ? {saveLayout:true} : {})});
      closeModal(); S.page = 1; persistNav(); render();
      const msg = mine ? `${b.name} is back in your layout: ${r.moved} card${r.moved===1?"":"s"} moved`
        : `Sorted ${b.name}: ${r.moved} card${r.moved===1?"":"s"} moved${r.layoutSaved && !autoSave ? ". Your layout is saved" : ""}`;
      toast(msg, {label:"Undo", run:() => void undoSort(b, before, p.moves)});
    }catch(e){ go.disabled = false; toast(e?.message || "Couldn't sort the binder. Try again."); }
  };
  show();
  setTimeout(()=> $("#sortOpts input:checked")?.focus(), 30);
}
async function undoSort(b, before, after){
  // Cards that had no page or pocket keep their new place.
  const old = new Map(before.filter(m=>m.page && m.slot).map(m=>[m.id, m]));
  const moves = after.map(m => old.get(m.id) || m);
  try{
    await window.ledgerApi.call("POST", `api/binders/${encodeURIComponent(b.id)}/arrange`, {moves});
    toast(`${b.name} is back the way it was`); render();
  }catch(e){ toast(e?.message || "Couldn't undo the sort."); }
}
function settingsModal(){
  const nc = S.cards.length, nb = S.binders.length, edit = canEdit();
  const scales = window.BinderCondition.scales(S.settings);
  const shares = Object.entries(window.BinderCondition.FACTORS).filter(([k])=>k!=="Near Mint").map(([k,f])=>`${k} ${Math.round(f*100)}%`).join(", ");
  $("#modalRoot").innerHTML = `<div class="modal" data-mclose><div class="mcard narrow" role="dialog" aria-modal="true" aria-label="Settings">
    <h2>Settings</h2><p class="lead">Totals are shown in Canadian dollars. ${edit?"Prices you log":"Prices logged"} in US dollars are converted with this rate.</p>
    ${edit?`<div class="field"><label for="s_rate">1 USD = ? CAD</label><input id="s_rate" class="mono" type="number" step="0.0001" min="0.5" max="3" value="${esc(S.settings.usdToCad)}"></div>`:`<p>1 USD = <b class="mono">${esc(S.settings.usdToCad)}</b> CAD</p>`}
    <p class="hint">${S.settings.usdToCadSource?`Updated every day from the ${esc(S.settings.usdToCadSource)}${S.settings.usdToCadDate?` (${esc(S.settings.usdToCadDate)})`:""}. It converts prices ${edit?"you log":"logged"} in US dollars; automatic prices are converted on the day they're logged.`:"It changes every total that includes a USD price."}</p>
    ${edit?`<div class="field"><label class="phswitch"><input type="checkbox" id="s_cond" role="switch" ${scales?"checked":""}><span><b>Scale prices by condition</b> <span class="hint">Automatic prices are for near-mint cards. On: ${esc(shares)}. Off: every raw card counts the full price. Applies for everyone, including guests' prices and price alerts. Prices you log and graded cards don't change.</span></span></label></div>`:`<p>Prices are scaled by condition: <b>${scales?"on":"off"}</b></p>`}
    <div class="mfoot">${edit?`<button class="btn" type="button" data-mclose>Cancel</button><button class="btn primary" type="button" id="sSave">Save</button>`:`<button class="btn" type="button" data-mclose>Close</button>`}</div>
    ${!edit?"":`<div class="sec" style="margin-top:18px;border-top:1px solid var(--line-2);padding-top:14px">
      <h3>Backups</h3>
      <p class="hint" style="margin:0 0 10px">A full backup is one file with every binder, card, price and photo. Keep one somewhere safe, or use it to move the ledger to another server.</p>
      <div class="links"><button class="btn sm" type="button" id="sBackup">Download full backup</button>${!S.me?.user || S.me.user.role==="admin"?`<span class="btn sm filebtn">Restore from backup…<input id="sRestore" type="file" accept=".json,application/json" aria-label="Restore from backup"></span>`:""}</div>
      <div id="sRestoreZone" style="margin-top:10px"></div>
    </div>`}
    ${updateAllHTML()}
    ${pricingSettingsHTML()}
    ${detailsSettingsHTML()}
    ${S.me?.user?`<div class="mfoot" style="justify-content:space-between;align-items:center;border-top:1px solid var(--line-2);padding-top:14px"><span class="hint">Signed in as <b>${esc(S.me.user.name)}</b> (${esc(S.me.user.username)}, ${esc(S.me.user.role)})</span><span style="display:flex;gap:8px">${S.me.user.role==="admin"?`<a class="btn sm" href="admin.html">Administration</a>`:""}${S.me.authEnabled?`<button class="btn sm" type="button" id="sSignOut">Sign out</button>`:""}</span></div>`:""}
    </div></div>`;
  /* what's saved is only what was changed here (settingssave.js) */
  const rateWas = $("#s_rate")?.value;
  const save = $("#sSave"); if(save) save.onclick = async () => {
    const {error, next, message} = window.BinderSettingsSave.plan(S.settings, {rate:rateWas, scales}, {rate:$("#s_rate").value, scales:$("#s_cond").checked});
    if(error) return toast(error);
    if(!next) return closeModal();
    if(await guard(()=> S.db.doc("settings/main").set(next))){ closeModal(); toast(message); }
  };
  const backup = $("#sBackup"); if(backup) backup.onclick = () => window.ledgerBackup?.download();
  const signOut = $("#sSignOut"); if(signOut) signOut.onclick = async () => { try{ await window.ledgerApi.call("POST","api/auth/logout"); }catch(_){} location.replace("login.html"); };
  if($("#sRestore")) $("#sRestore").onchange = e => {
    const f = e.target.files && e.target.files[0]; e.target.value = ""; if(!f) return;
    const zone = $("#sRestoreZone");
    zone.innerHTML = `<span class="confirm">${nc||nb?`Replace your ${nb} binder${nb===1?"":"s"} and ${nc} card${nc===1?"":"s"} with ${esc(f.name)}? The current ledger is kept on the server, in its backups folder.`:`Restore ${esc(f.name)}?`} <button class="btn sm danger solid" type="button" id="sRestoreYes">Restore</button><button class="btn sm" type="button" id="sRestoreNo">Cancel</button></span>`;
    $("#sRestoreNo").onclick = () => { zone.innerHTML = ""; };
    $("#sRestoreYes").onclick = async () => {
      zone.innerHTML = `<span class="progress">Restoring…</span>`;
      try{
        const r = await window.ledgerBackup.restore(f);
        closeModal(); S.binderId = null; S.page = 1; S.sel = null; persistNav();
        toast(`Restored ${r.binders} binder${r.binders===1?"":"s"}, ${r.cards} card${r.cards===1?"":"s"} and ${r.photos} photo${r.photos===1?"":"s"}${r.missingPhotos?`. ${r.missingPhotos} photo${r.missingPhotos===1?" was":"s were"} missing from the file`:""}`);
      }catch(err){ console.error(err); zone.innerHTML = `<span class="hint" style="color:var(--bad)">${esc(err?.message || "The restore didn't work.")} Nothing was changed.</span>`; }
    };
  };
}
function closeModal(){ $("#modalRoot").innerHTML=""; bulkLeft = null; lockPage(); }
/* the Close button, the backdrop and Escape */
function leaveModal(){
  if(modalBusy()) return;
  const left = bulkLeft; bulkLeft = null;
  if(left) left(); else closeModal();
}
/* a dialog that is saving (a counter running) can't be closed until it's done */
const modalBusy = () => !!document.querySelector("#modalRoot [aria-busy='true']");
/* while a dialog is saving, or Check centering is open, nothing behind can be reached, by keyboard either */
function lockPage(){ const on = modalBusy() || CT.open; document.querySelectorAll(".app,#tableRoot,#drawerRoot,#findRoot,#scanRoot,#lbRoot").forEach(el => { el.inert = on; }); }

/* ---------- page-photo import ---------- */
function solve(A,b){ const n=b.length; A=A.map((r,i)=>[...r,b[i]]);
  for(let i=0;i<n;i++){ let m=i; for(let r=i+1;r<n;r++) if(Math.abs(A[r][i])>Math.abs(A[m][i])) m=r; [A[i],A[m]]=[A[m],A[i]];
    for(let r=0;r<n;r++){ if(r===i) continue; const f=A[r][i]/A[i][i]; for(let k=i;k<=n;k++) A[r][k]-=f*A[i][k]; } }
  return A.map((r,i)=>r[n]/r[i]); }
function unitToQuad(q){ // maps unit square -> quad (TL,TR,BR,BL)
  const src=[[0,0],[1,0],[1,1],[0,1]], A=[], b=[];
  for(let i=0;i<4;i++){ const [x,y]=src[i],[u,v]=q[i]; A.push([x,y,1,0,0,0,-u*x,-u*y]); b.push(u); A.push([0,0,0,x,y,1,-v*x,-v*y]); b.push(v); }
  const h = solve(A,b); return (x,y)=>{ const w=h[6]*x+h[7]*y+1; return [(h[0]*x+h[1]*y+h[2])/w,(h[3]*x+h[4]*y+h[5])/w]; };
}
function importModal(){
  if(!mayEdit()) return;
  const b = curBinder();
  if(!b) return toast("Pick or create a binder first.");
  if(isCase(b)) return toast("A display case has no pages to photograph. Add each card's photo from its details, or import a binder page.");
  if(!S.db) return toast("Saving isn't available in this view.");
  const n = pocketsOf(b), cols = POCKETS[n].cols, rows = n/cols, mp = maxPage(b.id);
  const startPage = Math.min(S.page, mp+1);
  $("#modalRoot").innerHTML = `<div class="modal"><div class="mcard" role="dialog" aria-modal="true" aria-label="Import page photo">
    <h2>Import a page photo</h2>
    <p class="lead">Photograph one binder page, then drag the four yellow corners to the outer corners of the pocket grid. Each pocket becomes that card's photo in ${esc(b.name)}.</p>${envNotice("Choose photo")}
    <div class="opts" style="margin-top:0">
      <span class="btn filebtn">Choose photo<input id="ip_file" type="file" accept="image/*" aria-label="Choose photo"></span>
      <label>Page <input id="ip_page" class="mono" type="number" min="1" value="${startPage}" style="width:64px;border:1px solid var(--line);border-radius:6px;padding:5px 7px;background:var(--surface-2)"></label>
      <span class="hint">${n}-pocket layout (${cols} × ${rows})</span>
    </div>
    <div id="ip_stage" style="margin-top:12px"></div>
    <div class="opts" id="ip_opts" hidden>
      <label><input type="checkbox" id="ip_replace" checked> Replace photos cards already have</label>
      <label><input type="checkbox" id="ip_create" checked> Add entries for empty pockets</label>
      <label>Trim edges <input type="range" id="ip_trim" min="0" max="10" value="3" style="width:90px"></label>
    </div>
    <div id="ip_slices"></div>
    <div class="mfoot"><span class="progress" id="ip_prog" style="margin-right:auto"></span><button class="btn" type="button" data-mclose>Cancel</button><button class="btn" type="button" id="ip_split" disabled>Preview pockets</button><button class="btn primary" type="button" id="ip_save" disabled>Save photos</button></div>
  </div></div>`;
  let src=null, quad=null, slices=[], dispK=1;
  const stage = $("#ip_stage");
  $("#ip_file").onchange = async e => {
    const f = e.target.files[0]; if(!f) return;
    const url = URL.createObjectURL(f);
    const img = await new Promise((res,rej)=>{ const i=new Image(); i.onload=()=>res(i); i.onerror=rej; i.src=url; }).catch(()=>null);
    if(!img){ toast("That photo couldn't be opened."); return; }
    const k = Math.min(1, 2200/Math.max(img.naturalWidth,img.naturalHeight));
    src = document.createElement("canvas"); src.width=Math.round(img.naturalWidth*k); src.height=Math.round(img.naturalHeight*k);
    src.getContext("2d").drawImage(img,0,0,src.width,src.height); URL.revokeObjectURL(url);
    const W=src.width,H=src.height, ix=W*.08, iy=H*.12;
    quad=[[ix,iy],[W-ix,iy],[W-ix,H-iy],[ix,H-iy]];
    drawStage(); $("#ip_split").disabled=false; $("#ip_opts").hidden=false; $("#ip_slices").innerHTML=""; $("#ip_save").disabled=true;
  };
  function drawStage(){
    const maxW = Math.min(stage.clientWidth-20, 720), maxH = Math.max(320, window.innerHeight*.6);
    dispK = Math.min(maxW/src.width, maxH/src.height, 1);
    const cw = Math.round(src.width*dispK), ch = Math.round(src.height*dispK);
    stage.innerHTML = `<div class="stagewrap"><div class="stage" id="ip_st" style="width:${cw}px"><canvas width="${cw}" height="${ch}"></canvas><svg viewBox="0 0 ${cw} ${ch}" preserveAspectRatio="none"></svg>${["Top left","Top right","Bottom right","Bottom left"].map((l,i)=>`<div class="handle" data-h="${i}" tabindex="0" aria-label="${l} corner"><span>${l}</span></div>`).join("")}</div></div>`;
    stage.querySelector("canvas").getContext("2d").drawImage(src,0,0,cw,ch);
    placeHandles();
    stage.querySelectorAll(".handle").forEach(h => {
      h.addEventListener("pointerdown", ev => {
        ev.preventDefault(); h.setPointerCapture(ev.pointerId); const i=+h.dataset.h; const st=$("#ip_st").getBoundingClientRect();
        const mv = e2 => { const x=Math.min(Math.max(0,e2.clientX-st.left),st.width), y=Math.min(Math.max(0,e2.clientY-st.top),st.height); const s = src.width/st.width; quad[i]=[x*s,y*s]; placeHandles(); };
        const up = () => { h.removeEventListener("pointermove",mv); h.removeEventListener("pointerup",up); h.removeEventListener("pointercancel",up); };
        h.addEventListener("pointermove",mv); h.addEventListener("pointerup",up); h.addEventListener("pointercancel",up);
      });
      h.addEventListener("keydown", ev => { const d={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[ev.key]; if(!d) return; ev.preventDefault(); const i=+h.dataset.h, s=(ev.shiftKey?20:4)/dispK; quad[i]=[quad[i][0]+d[0]*s, quad[i][1]+d[1]*s]; placeHandles(); });
    });
  }
  function placeHandles(){
    const st=$("#ip_st"); if(!st) return; const k = st.getBoundingClientRect().width/src.width || dispK;
    st.querySelectorAll(".handle").forEach(h=>{ const [x,y]=quad[+h.dataset.h]; h.style.left=(x*k)+"px"; h.style.top=(y*k)+"px"; });
    const svg = st.querySelector("svg"); const vb = svg.viewBox.baseVal, s = vb.width/src.width;
    const map = unitToQuad(quad); let lines="";
    for(let c=0;c<=cols;c++){ const a=map(c/cols,0), z=map(c/cols,1); lines+=`<line x1="${a[0]*s}" y1="${a[1]*s}" x2="${z[0]*s}" y2="${z[1]*s}"/>`; }
    for(let r=0;r<=rows;r++){ const a=map(0,r/rows), z=map(1,r/rows); lines+=`<line x1="${a[0]*s}" y1="${a[1]*s}" x2="${z[0]*s}" y2="${z[1]*s}"/>`; }
    svg.innerHTML = `<g stroke="#F5C12E" stroke-width="2" fill="none" opacity=".95">${lines}</g>`;
  }
  $("#ip_split").onclick = () => {
    const map = unitToQuad(quad), trim = (+$("#ip_trim").value)/100;
    const sctx = src.getContext("2d"), sd = sctx.getImageData(0,0,src.width,src.height).data, SW=src.width, SH=src.height;
    const OW=420, OH=Math.round(420*88/63); slices=[];
    for(let r=0;r<rows;r++) for(let c=0;c<cols;c++){
      const out = document.createElement("canvas"); out.width=OW; out.height=OH; const octx=out.getContext("2d"); const od=octx.createImageData(OW,OH);
      for(let y=0;y<OH;y++){ const gy=(r + trim + (1-2*trim)*(y+.5)/OH)/rows;
        for(let x=0;x<OW;x++){ const gx=(c + trim + (1-2*trim)*(x+.5)/OW)/cols; const [sx,sy]=map(gx,gy);
          const ix=Math.min(SW-1,Math.max(0,sx|0)), iy=Math.min(SH-1,Math.max(0,sy|0)), si=(iy*SW+ix)*4, di=(y*OW+x)*4;
          od.data[di]=sd[si]; od.data[di+1]=sd[si+1]; od.data[di+2]=sd[si+2]; od.data[di+3]=255; } }
      octx.putImageData(od,0,0); slices.push({slot:r*cols+c+1, canvas:out, on:true});
    }
    renderSlices(); $("#ip_save").disabled=false;
  };
  function renderSlices(){
    const page = Math.max(1, +$("#ip_page").value||1);
    $("#ip_slices").innerHTML = `<p class="hint" style="text-align:center;margin:14px 0 0">Tap a pocket to skip it.</p><div class="slices" style="--cols:${cols}">${slices.map((s,i)=>{ const c = cardAt(b.id,page,s.slot); return `<button type="button" class="slice${s.on?"":" off"}" data-i="${i}"><img src="${s.canvas.toDataURL("image/jpeg",.7)}" alt="Pocket ${s.slot}"><span class="tag">${s.slot} · ${esc(c?(c.name||"Unnamed"):"new entry")}</span></button>`; }).join("")}</div>`;
  }
  $("#ip_slices").onclick = e => { const t=e.target.closest("[data-i]"); if(!t) return; const s=slices[+t.dataset.i]; s.on=!s.on; t.classList.toggle("off",!s.on); };
  $("#ip_page").onchange = () => { if(slices.length) renderSlices(); };
  $("#ip_save").onclick = async () => {
    const page = Math.max(1, +$("#ip_page").value||1), replace=$("#ip_replace").checked, create=$("#ip_create").checked;
    const todo = slices.filter(s=>s.on && (cardAt(b.id,page,s.slot) ? (replace || !cardAt(b.id,page,s.slot).imageId) : create));
    if(!todo.length) return toast("Nothing to save with those options.");
    $("#ip_save").disabled=true; $("#ip_split").disabled=true; let done=0;
    for(const s of todo){
      $("#ip_prog").textContent = `Saving ${done+1} of ${todo.length}…`;
      try{
        const blob = await new Promise(r=>s.canvas.toBlob(r,"image/jpeg",.86));
        const up = {id: await storePhoto(blob)};
        const c = cardAt(b.id,page,s.slot);
        if(c){ const old=c.imageId; await S.db.doc("cards/"+c.id).update({imageId:up.id, updatedAt:nowISO()}); if(old && !S.cards.some(x=>x.id!==c.id && x.imageId===old)){ try{ await delAsset(old);}catch(e){} } }
        else await S.db.collection("cards").doc(rid()).set({name:"", set:"", setCode:"", number:"", rarity:"", variant:"", language:"English", condition:"Near Mint", grader:"Raw", grade:"", artist:"", notes:"", status:"binder", owner:newCardOwner(b.id), prices:[], imageId:up.id, binderId:b.id, page, slot:s.slot, createdAt:nowISO(), updatedAt:nowISO()});
        done++;
      }catch(e){ if(e && e.code && e.code in {too_large:1,unsupported_type:1,quota_or_state:1,rate_limited:1}) uploadErr(e); else writeErr(e); break; }
    }
    closeModal(); S.page=page; S.view="pages"; persistNav(); render();
    toast(done===todo.length ? `Saved ${done} photo${done===1?"":"s"} to page ${page}` : `Saved ${done} of ${todo.length}. Try the rest again.`);
  };
}

/* ---------- CSV ---------- */
async function exportCSV(){
  const cols = ["Binder","Page","Pocket","Name","Set","Set code","Number","Rarity","Variant","Language","Condition","Graded by","Grade","Illustrator","Status","Owner","Placeholder","Value (CAD)","Value basis","Paid (CAD)","Sold for (CAD)","Price entries","Notes","Kind","Sealed type","TCGplayer product","PriceCharting product"];
  const q = v => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g,'""')}"` : s; };
  const rows = ledgerCards().sort((a,b)=> SORTS.loc(a)<SORTS.loc(b)?-1:1).map(c => {
    const lp = latestOf(c,["comp","market"]);
    return [binderById(c.binderId)?.name||"", c.page||"", c.slot||"", c.name, c.set, c.setCode, c.number, c.rarity, c.variant, c.language, c.condition, c.grader, c.grade, c.artist, (STATUSES.find(s=>s[0]===(c.status||"binder"))||[,""])[1], c.owner||"", c.placeholder?"yes":"", valueOf(c)?.toFixed(2)??"", lp?`${lp.type} ${lp.date} ${lp.where||""}`.trim():"", paidOf(c)?.toFixed(2)??"", soldOf(c)?.toFixed(2)??"", prices(c).map(p=>`${p.date} ${p.type} ${p.amount} ${p.currency}${p.where?" @"+p.where:""}`).join(" | "), c.notes, window.BinderSealed.isSealed(c)?"sealed":"", window.BinderSealed.isSealed(c)?window.BinderSealed.typeLabel(c.sealedType):"", window.BinderSealed.isSealed(c)?window.BinderSealed.ref(c.pricing):"", window.BinderSealed.isSealed(c)?window.BinderSealed.pcRef(c.pricing):""].map(q).join(",");
  });
  const csv = [cols.join(","), ...rows].join("\n");
  if(!S.downloads) return toast("Downloads aren't available in this view.");
  try{ await S.downloads.save({filename:`binder-ledger-${today()}.csv`, data:csv}); }
  catch(e){ if(e?.code!=="declined") toast("The export didn't download. Try again."); }
}

/* ---------- CSV import ---------- */
const norm = s => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"").replace(/[^a-z0-9]/g,"");
const CI_COLS = [
  {k:"binder", h:"Binder", a:["bindername"], d:"Binder or display case name, spelled as in the binder list. Leave blank for a card that isn't in a binder. A name that doesn't exist yet creates a new binder."},
  {k:"page", h:"Page", a:["pg","pageno","pagenumber"], d:"Whole number, 1 or more."},
  {k:"slot", h:"Pocket", a:["slot","pocketno","pocketnumber","position"], d:"Whole number from 1 to the binder's pockets per page. Leave Page and Pocket both blank to use the next empty pocket. Rows for the same card with the same page and pocket go in that pocket together, as copies. If the pocket already has the same card, the row is added as another copy (or overwrites one of them, if you chose Replace); if it has a different card, the imported card replaces it (you can change this in the import box)."},
  {k:"name", h:"Name", a:["cardname","pokemon","card"], req:true, d:"The Pokémon or card name, e.g. Umbreon VMAX."},
  {k:"set", h:"Set", a:["setname","expansion"], d:"Set name, e.g. Evolving Skies."},
  {k:"setCode", h:"Set code", a:["code","setabbr","setid"], d:"Short code, e.g. EVS, SVI, 30C."},
  {k:"number", h:"Number", a:["no","num","cardno","cardnumber","collectornumber"], d:"Collector number, e.g. 215/203."},
  {k:"rarity", h:"Rarity", a:[], d:"Any text. Standard names like Illustration Rare or Special Illustration Rare are matched regardless of capitals."},
  {k:"variant", h:"Variant", a:["variantstamp","stamp","finish"], d:"Reverse holo, stamp, alternate art…"},
  {k:"language", h:"Language", a:["lang"], d:LANGS.join(", ")+". Blank means English. EN, JP and KR also work."},
  {k:"condition", h:"Condition", a:["cond"], d:CONDITIONS.join(", ")+". Blank means Near Mint. NM, LP, MP, HP and DMG also work."},
  {k:"grader", h:"Graded by", a:["grader","gradingcompany","company"], d:GRADERS.join(", ")+". Blank means Raw."},
  {k:"grade", h:"Grade", a:["score"], d:"Number from 1 to 10, halves allowed (9.5). Only for graded cards."},
  {k:"artist", h:"Illustrator", a:["artist","illustratedby"], d:"The card's illustrator."},
  {k:"placeholder", h:"Placeholder", a:["proxy","wanted","needed","notowned"], d:"yes holds the pocket for a card you don't have yet: its price is tracked but not counted in your totals. Blank or no means you have it."},
  {k:"kind", h:"Kind", a:["itemkind"], d:"Sealed for a sealed product (booster box, ETB…); blank for a card."},
  {k:"sealedType", h:"Sealed type", a:["producttype"], d:"Booster box, Elite Trainer Box, Booster pack, Tin, Collection box or Other. Blank means Other."},
  {k:"tcgProduct", h:"TCGplayer product", a:["tcgplayerid"], d:"For sealed items: the TCGplayer set and product ids as set/product, like 23821/609716, so its daily price is found. Export fills it in."},
  {k:"pcProduct", h:"PriceCharting product", a:["pricechartingid"], d:"For sealed items: the PriceCharting product id, like 7012345, whose price is combined with TCGplayer's. Export fills it in."},
  {k:"owner", h:"Owner", a:["ownedby","whose","belongsto"], d:"Megan, Justin, Maiya or Both (Megan and Justin). Blank means not set."},
  {k:"status", h:"Status", a:["state"], d:STATUSES.map(s=>s[1]).join(", ")+". Blank means In binder. Short forms like listed, grading and sold work."},
  {k:"paid", h:"Paid", a:["paidcad","pricepaid","cost","boughtfor"], d:"What you paid, e.g. 12.50. Logged as an “I paid” price entry."},
  {k:"paidDate", h:"Paid date", a:["datepaid","boughton","purchasedate"], d:"YYYY-MM-DD. Blank means today."},
  {k:"paidWhere", h:"Paid where", a:["boughtfrom","boughtat"], d:"Shop, seller or site."},
  {k:"value", h:"Value", a:["valuecad","marketprice","marketvalue","price","currentvalue"], d:"What it's worth now, e.g. 18.50. Sets the card's value."},
  {k:"valueType", h:"Value type", a:["pricetype"], d:"Market price or Sold comp. Blank means Market price."},
  {k:"valueDate", h:"Value date", a:["pricedate","datevalued"], d:"YYYY-MM-DD. Blank means today."},
  {k:"valueWhere", h:"Value source", a:["valuewhere","pricesource","source"], d:"TCGplayer, eBay, PriceCharting…"},
  {k:"soldFor", h:"Sold for", a:["soldforcad","soldprice","saleprice"], d:"What you sold it for. Marks the card Sold."},
  {k:"soldDate", h:"Sold date", a:["datesold","saledate"], d:"YYYY-MM-DD. Blank means today."},
  {k:"soldWhere", h:"Sold where", a:["soldto","soldon","soldat"], d:"Buyer, shop or site."},
  {k:"currency", h:"Currency", a:["cur","ccy"], d:"CAD or USD, for Paid, Value and Sold for. Blank means CAD. One amount can override it, like US$20."},
  {k:"notes", h:"Notes", a:["note","comments"], d:"Anything else: centering, where you pulled it, trade notes."}
];
const CI_H = Object.fromEntries(CI_COLS.map(c=>[c.k,c.h]));
const CI_MAP = (()=>{ const m={}; CI_COLS.forEach(c=>[c.h,...c.a].forEach(x=>{ m[norm(x)] ??= c.k; })); return m; })();
const syn = pairs => { const m={}; for(const [v,keys] of pairs) for(const k of keys) m[norm(k)]=v; return m; };
const LANG_SYN = syn([["English",["English","en","eng"]],["Japanese",["Japanese","jp","ja","jpn","jap"]],["Korean",["Korean","kr","ko","kor"]],["Chinese (Traditional)",["Chinese (Traditional)","Traditional Chinese","tc","zh-tw","cht"]],["Chinese (Simplified)",["Chinese (Simplified)","Simplified Chinese","sc","zh-cn","chs"]],["Other",["Other"]]]);
const COND_SYN = syn([["Near Mint",["Near Mint","nm","mint","nm/m","nm-mt"]],["Lightly Played",["Lightly Played","lp","light play","excellent"]],["Moderately Played",["Moderately Played","mp","played"]],["Heavily Played",["Heavily Played","hp"]],["Damaged",["Damaged","dmg","dm","poor"]]]);
const GRADER_SYN = syn([["Raw",["Raw","ungraded","none","n/a"]],["PSA",["PSA"]],["CGC",["CGC"]],["BGS",["BGS","Beckett"]],["TAG",["TAG"]],["ACE",["ACE"]]]);
const OWNER_SYN = syn([["Megan",["Megan","m"]],["Justin",["Justin","j"]],["Maiya",["Maiya"]],["Both",["Both","shared","Megan and Justin","Justin and Megan","Megan & Justin","Justin & Megan"]]]);
const STATUS_SYN = syn([["binder",["In binder","binder","held","owned","collection"]],["listed",["Listed for sale","listed","for sale","selling"]],["grading",["Out for grading","grading","at grading","submitted"]],["sold",["Sold"]],["traded",["Traded","trade","traded away"]]]);
const VTYPE_SYN = syn([["market",["Market price","market","mkt"]],["comp",["Sold comp","comp","sold","last sold"]]]);
const CUR_SYN = syn([["CAD",["CAD","ca","cdn","c"]],["USD",["USD","us","u"]]]);
const ciQ = v => { const s = String(v ?? ""); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g,'""')}"` : s; };

function parseCSV(text){
  text = String(text).replace(/^﻿/,"");
  const first = text.split(/\r?\n/,1)[0] || "";
  const d = [",",";","\t"].map(c=>[c, first.split(c).length]).sort((a,b)=>b[1]-a[1])[0][0];
  const rows=[]; let row=[], f="", q=false, i=0;
  while(i<text.length){
    const ch = text[i];
    if(q){ if(ch==='"'){ if(text[i+1]==='"'){ f+='"'; i+=2; continue; } q=false; i++; continue; } f+=ch; i++; continue; }
    if(ch==='"' && !f.trim()){ f=""; q=true; i++; continue; }
    if(ch===d){ row.push(f); f=""; i++; continue; }
    if(ch==="\r"){ i++; continue; }
    if(ch==="\n"){ row.push(f); rows.push(row); row=[]; f=""; i++; continue; }
    f+=ch; i++;
  }
  if(f!=="" || row.length){ row.push(f); rows.push(row); }
  return {rows, unclosed:q};
}
function parseMoney(s){
  let cur = null;
  if(/US\s*\$|USD|^\s*U\$/i.test(s)) cur="USD"; else if(/CAD|CDN|C\s*\$|CA\s*\$/i.test(s)) cur="CAD";
  let t = s.replace(/[a-z$\s]/gi,"");
  if(/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g,"");
  else if(/^\d+,\d{1,2}$/.test(t)) return {err:`“${s}” uses a comma for decimals. Write it like 12.50.`};
  if(!/^(\d+(\.\d+)?|\.\d+)$/.test(t)) return {err:`“${s}” isn't an amount. Write it like 12.50.`};
  return {amount: Math.round(parseFloat(t)*100)/100, cur};
}
function parseDate(s){
  if(!s) return {v:null};
  const m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})(?:[ T].*)?$/);
  if(!m) return {err:`“${s}” isn't in YYYY-MM-DD form, like 2026-09-25.`};
  const y=+m[1], mo=+m[2], dd=+m[3], dt=new Date(Date.UTC(y,mo-1,dd));
  if(dt.getUTCFullYear()!==y || dt.getUTCMonth()!==mo-1 || dt.getUTCDate()!==dd) return {err:`${s} isn't a real date.`};
  const v = `${y}-${String(mo).padStart(2,"0")}-${String(dd).padStart(2,"0")}`;
  return {v, future: v > today()};
}
const toInt = s => /^\d+(\.0+)?$/.test(s) && +s >= 1 ? Math.round(+s) : null;
const dupKey = d => norm(d.name)+"|"+norm(d.number || d.set || d.setCode);

function ciValidate(P, o){
  const res = {fatal:null, notices:[], rows:[], newBinders:new Map(), header:[]};
  const all = P.rows;
  if(!all.length || all.every(r=>r.every(c=>!c.trim()))){ res.fatal = "That file is empty."; return res; }
  const hdr = all[0].map(h=>h.trim()); res.header = all[0];
  const idx = {}, ignored = [], dup = [];
  hdr.forEach((h,i)=>{ if(!h) return; const k = CI_MAP[norm(h)]; if(!k){ ignored.push(h); return; } if(k in idx){ dup.push(h); return; } idx[k]=i; });
  if(!("name" in idx)){ const seen = hdr.filter(Boolean).slice(0,6).join(", "); res.fatal = `There's no Name column. The first row has to be the column headings from the template${seen?` (this file starts with: ${seen})`:""}.`; return res; }
  if(P.unclosed) res.notices.push("A quote mark near the end of the file is never closed, so some rows may have merged into one. Look for a stray \" in a cell.");
  if(ignored.length) res.notices.push(`Ignored columns: ${ignored.join(", ")}. Only the template's columns are imported.`);
  if(dup.length) res.notices.push(`Repeated columns: ${dup.join(", ")}. The first of each is used.`);
  const bkeyOf = s => s.trim().toLowerCase().replace(/\s+/g," ");
  const exist = new Map(S.binders.map(b=>[bkeyOf(b.name||""), b]));
  const pocketsFor = k => k.startsWith("id:") ? pocketsOf(binderById(k.slice(3))) : res.newBinders.get(k).pockets;
  // the ledger's cards in each pocket, top copy first
  const existing = new Map();
  S.cards.slice().sort(window.BinderStack.order).forEach(c=>{ if(c.binderId && binderById(c.binderId) && !isCase(binderById(c.binderId)) && c.page && c.slot){ const k=`id:${c.binderId}|${c.page}|${c.slot}`; existing.set(k, [...(existing.get(k) || []), c]); } });
  // cards the person has (not ones only on the watchlist), for "this adds another copy"
  const have = new Set(ledgerCards().filter(c=>c.name).map(dupKey));
  const MAX = 2000; let count = 0;
  for(let i=1;i<all.length;i++){
    const raw = all[i]; if(raw.every(c=>!c.trim())) continue;
    if(++count > MAX) continue;
    const cell = k => k in idx ? String(raw[idx[k]] ?? "").trim() : "";
    const r = {line:i+1, raw, errors:[], warns:[], data:{}, prices:[], bkey:null, bname:"", page:null, slot:null, auto:false, isNew:false};
    const E = t => r.errors.push(t), W = t => r.warns.push(t), d = r.data;
    if(raw.length > hdr.length && raw.slice(hdr.length).some(c=>c.trim())) W("This row has more cells than there are headings. A comma inside a value may have split it; put that value in quotes.");
    d.name = cell("name"); if(!d.name) E("Name is blank.");
    for(const k of ["set","setCode","number","variant","artist","notes"]) d[k] = cell(k);
    const rar = cell("rarity"), rarHit = RARITIES.find(x=>norm(x)===norm(rar));
    d.rarity = rar ? (rarHit || rar) : "";
    if(rar && !rarHit) W(`Rarity “${rar}” isn't one of the standard names, so it's kept as written.`);
    const en = (k, table, def, label, allowed) => { const v = cell(k); if(!v) return def; const m = table[norm(v)]; if(m) return m; E(`${label} “${v}” isn't recognised. Use ${allowed}.`); return def; };
    d.language = en("language", LANG_SYN, "English", "Language", LANGS.join(", "));
    d.condition = en("condition", COND_SYN, "Near Mint", "Condition", "Near Mint, Lightly Played, Moderately Played, Heavily Played or Damaged");
    d.grader = en("grader", GRADER_SYN, "Raw", "Graded by", GRADERS.join(", "));
    d.owner = en("owner", OWNER_SYN, "", "Owner", "Megan, Justin, Maiya or Both");
    const phRaw = cell("placeholder");
    d.placeholder = /^(y|yes|true|1|x|✓)$/i.test(phRaw);
    if(phRaw && !d.placeholder && !/^(n|no|false|0)$/i.test(phRaw)) E(`Placeholder “${phRaw}” should be yes or no.`);
    const stRaw = cell("status");
    d.status = en("status", STATUS_SYN, "binder", "Status", STATUSES.map(s=>s[1]).join(", "));
    const g = cell("grade"); d.grade = "";
    if(g){
      const gn = g.replace(/^(psa|cgc|bgs|tag|ace)\s*/i,"");
      if(/^\d{1,2}(\.5)?$/.test(gn) && +gn>=1 && +gn<=10){ d.grade = String(+gn); if(d.grader==="Raw") W("Grade is filled in but Graded by is Raw. Set Graded by to PSA, CGC, BGS, TAG or ACE."); }
      else E(`Grade “${g}” should be a number from 1 to 10, like 9 or 9.5.`);
    } else if(d.grader!=="Raw") W(`Graded by is ${d.grader} but Grade is blank.`);
    const kindRaw = cell("kind"), typeRaw = cell("sealedType"), prodRaw = cell("tcgProduct"), prodPc = cell("pcProduct");
    if(norm(kindRaw)==="sealed"){
      const SL = window.BinderSealed;
      d.kind = "sealed";
      d.sealedType = typeRaw ? SL.typeOf(typeRaw) : "other";
      if(!d.sealedType){ E(`Sealed type “${typeRaw}” isn't recognised. Use ${SL.TYPES.map(t=>t.label).join(", ")}.`); d.sealedType = "other"; }
      if(prodRaw){
        const ref = SL.parseRef(prodRaw);
        if(!ref) E("TCGplayer product should look like 23821/609716 (the set's id, a slash, the product's id).");
        else d.pricing = SL.pricingFor({groupId:ref.groupId, productId:ref.productId, name:d.name, set:d.set}, nowISO());
      }
      if(prodPc){
        const pcId = SL.parsePcRef(prodPc);
        if(!pcId) E("PriceCharting product should be its id, a number like 7012345.");
        else if(!d.pricing) W("PriceCharting product ignored: a sealed item needs its TCGplayer product too.");
        else d.pricing.pair = SL.pcPairFor(pcId, nowISO());
      }
      // A sealed item has no condition, grade or other card-only details.
      const cardOnly = ["setCode","number","rarity","variant","artist","grade"].some(k=>d[k]) || !!cell("condition") || d.grader!=="Raw";
      for(const k of ["setCode","number","rarity","variant","artist","grade"]) d[k] = "";
      d.condition = ""; d.grader = "Raw"; d.placeholder = false;
      if(cardOnly) W("A sealed item has no set code, number, rarity, variant, condition, grade or illustrator, so those are left blank.");
    } else if(kindRaw && norm(kindRaw)!=="card") E(`Kind “${kindRaw}” should be Sealed, or blank for a card.`);
    else if(typeRaw || prodRaw || prodPc) W(`${[typeRaw&&CI_H.sealedType, prodRaw&&CI_H.tcgProduct, prodPc&&CI_H.pcProduct].filter(Boolean).join(" and ")} ignored: Kind isn't Sealed.`);
    const curRaw = cell("currency"), cur = curRaw ? CUR_SYN[norm(curRaw)] : "CAD";
    if(curRaw && !cur) E(`Currency “${curRaw}” isn't recognised. Use CAD or USD.`);
    const addP = (aK, dK, wK, type) => {
      const a = cell(aK), dt = cell(dK), wh = cell(wK);
      if(!a){ const extra = [dt&&CI_H[dK], wh&&CI_H[wK]].filter(Boolean); if(extra.length) W(`${CI_H[aK]} is blank, so ${extra.join(" and ")} ${extra.length>1?"are":"is"} ignored.`); return false; }
      const m = parseMoney(a); if(m.err){ E(`${CI_H[aK]}: ${m.err}`); return false; }
      const pd = parseDate(dt); if(pd.err){ E(`${CI_H[dK]}: ${pd.err}`); return false; }
      if(pd.future) W(`${CI_H[dK]} ${pd.v} is in the future.`);
      r.prices.push({id:rid(), at:nowISO(), type, amount:m.amount, currency:m.cur || cur || "CAD", date:pd.v || today(), where:wh, note:""});
      return true;
    };
    addP("paid","paidDate","paidWhere","paid");
    const vtRaw = cell("valueType"); let vt = "market";
    if(vtRaw){ vt = VTYPE_SYN[norm(vtRaw)]; if(!vt){ E(`Value type “${vtRaw}” isn't recognised. Use Market price or Sold comp.`); vt = "market"; } }
    addP("value","valueDate","valueWhere",vt);
    if(addP("soldFor","soldDate","soldWhere","mysale")){
      if(!stRaw) d.status = "sold";
      else if(!["sold","traded"].includes(d.status)){ W(`Sold for is filled in, so Status changes from ${(STATUSES.find(s=>s[0]===d.status)||[,""])[1]} to Sold.`); d.status = "sold"; }
    }
    let bn = cell("binder"), pg = cell("page"), sl = cell("slot");
    const goneToSales = ["sold","traded"].includes(d.status);
    if(goneToSales && (bn||pg||sl)){
      W(`Status is ${d.status==="sold"?"Sold":"Traded"}, so it isn't put in a binder: ${r.prices.some(p=>p.type==="mysale") ? "it goes to the Sales view" : "it goes under Not in a binder (there's no Sold for price to show it on the Sales view)"}.`);
      bn = pg = sl = "";
    }
    if(!bn){ if((pg||sl) && !goneToSales) W("Binder is blank, so Page and Pocket are ignored. The card goes under Not in a binder."); }
    else {
      const key = bkeyOf(bn), b = exist.get(key);
      if(b){ r.bkey = "id:"+b.id; r.bname = b.name; }
      else if(o.create){ r.bkey = "new:"+key; r.bname = bn.slice(0,40); r.isNew = true; if(!res.newBinders.has(r.bkey)) res.newBinders.set(r.bkey, {name:bn.slice(0,40), pockets:o.pockets}); }
      else E(`There's no binder called “${bn}”. Check the spelling against the binder list, or set “Binders that don't exist yet” to Create them.`);
      if(r.bkey && r.bkey.startsWith("id:") && isCase(binderById(r.bkey.slice(3)))){
        r.inCase = true;
        if(pg || sl) W(`${r.bname} is a display case, so Page and Pocket are ignored.`);
      }
      else if(r.bkey){
        const n = pocketsFor(r.bkey);
        if(!pg && !sl) r.auto = true;
        else if(!pg || !sl) E("Fill in both Page and Pocket, or leave both blank to use the next empty pocket.");
        else {
          const P1 = toInt(pg), S1 = toInt(sl);
          if(P1==null) E(`Page “${pg}” should be a whole number, 1 or more.`);
          if(S1==null) E(`Pocket “${sl}” should be a whole number, 1 or more.`);
          else if(S1 > n) E(`Pocket ${S1} doesn't exist in ${r.bname}. Its pages have ${n} pockets.`);
          r.page = P1; r.slot = S1;
        }
      }
    }
    if(d.name && have.has(dupKey(d))) W("Your ledger already has a card with this name and number. This adds another copy.");
    res.rows.push(r);
  }
  if(count > MAX) res.notices.push(`Only the first ${MAX} card rows were checked. Put the rest in a second file.`);
  if(!res.rows.length){ res.fatal = "The file has headings but no card rows."; return res; }
  window.BinderImportPockets.assign(res.rows, existing, {taken:o.taken, pocketsFor}, window.BinderStack.same);
  return res;
}

let CI = null;
function csvImportModal(){
  if(!mayEdit()) return;
  CI = {P:null, file:"", o:{create:true, taken:"replace", pockets:9}, res:null, filter:"all", busy:false, done:false};
  $("#modalRoot").innerHTML = `<div class="modal"><div class="mcard" id="ci_card" role="dialog" aria-modal="true" aria-label="Import cards from CSV">
    <h2>Import cards from CSV</h2>
    <p class="lead">Fill in the template in Excel, Numbers or Google Sheets, save it as CSV and choose it here. Every row is checked first, and nothing is saved until you press Import. The template's three example rows show the format; replace them with your cards.</p>
    <div class="drop" id="ci_drop">
      <button class="btn" type="button" id="ci_tpl"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v3h16v-3"/></svg>Download template</button>
      <span class="btn primary filebtn">Choose CSV file<input id="ci_file" type="file" accept=".csv,text/csv,.tsv,.txt" aria-label="Choose CSV file"></span>
      <span class="fname" id="ci_fname">or drop a .csv file here</span>
    </div>
    <details class="ci-guide"><summary>What goes in each column</summary><div class="tablewrap"><table><thead><tr><th>Column</th><th>What to put in it</th></tr></thead><tbody>${CI_COLS.map(c=>`<tr><td>${esc(c.h)}${c.req?` <span class="chip err">required</span>`:""}</td><td>${esc(c.d)}</td></tr>`).join("")}</tbody></table></div></details>
    <div class="ci-opts">
      <div class="field"><label for="ci_create">Binders that don't exist yet</label><select id="ci_create"><option value="1">Create them</option><option value="0">Flag as an error</option></select></div>
      <div class="field"><label for="ci_taken">If a pocket already has a different card</label><select id="ci_taken"><option value="replace" selected>Replace what's there</option><option value="next">Use the next empty pocket</option><option value="error">Flag as an error</option></select></div>
      <div class="field"><label for="ci_pockets">Pockets per page for new binders</label><select id="ci_pockets">${[4,9,12,16].map(p=>`<option value="${p}" ${p===9?"selected":""}>${p}-pocket</option>`).join("")}</select></div>
    </div>
    <div id="ci_res"></div>
    <div class="mfoot"><span class="progress" id="ci_prog" style="margin-right:auto"></span><button class="btn" type="button" id="ci_close">Cancel</button><button class="btn primary" type="button" id="ci_go" disabled>Import cards</button></div>
  </div></div>`;
  $("#ci_tpl").onclick = () => void ciTemplate();
  $("#ci_file").onchange = e => { const f = e.target.files[0]; if(f) ciLoad(f); e.target.value = ""; };
  const card = $("#ci_card"), drop = $("#ci_drop");
  card.addEventListener("dragover", e => { if([...(e.dataTransfer?.types||[])].includes("Files")){ e.preventDefault(); drop.classList.add("over"); } });
  card.addEventListener("dragleave", e => { if(!card.contains(e.relatedTarget)) drop.classList.remove("over"); });
  card.addEventListener("drop", e => { e.preventDefault(); drop.classList.remove("over"); const f = e.dataTransfer?.files?.[0]; if(f) ciLoad(f); });
  ["ci_create","ci_taken","ci_pockets"].forEach(id => $("#"+id).onchange = () => { CI.o = {create:$("#ci_create").value==="1", taken:$("#ci_taken").value, pockets:+$("#ci_pockets").value}; ciCheck(); });
  $("#ci_close").onclick = () => { if(!CI.busy) ciClose(); };
  $("#ci_go").onclick = () => void ciRun();
  $("#ci_res").onclick = e => { const f = e.target.closest("[data-cifilter]"); if(f){ CI.filter = f.dataset.cifilter; ciRenderRes(); return; } if(e.target.closest("#ci_fix")) ciFixFile(); };
}
async function ciLoad(f){
  if(CI.busy || CI.done) return;
  if(f.size > 5*1024*1024) return toast("That file is over 5 MB. Split it into smaller files.");
  let text; try{ text = await f.text(); }catch(e){ return toast("That file couldn't be read."); }
  CI.file = f.name; CI.P = parseCSV(text); CI.filter = "all";
  const fn = $("#ci_fname"); if(fn){ fn.textContent = f.name; fn.classList.add("has"); }
  ciCheck();
}
function ciCheck(){ if(!CI.P) return; CI.res = ciValidate(CI.P, CI.o); ciRenderRes(); }
function ciWhere(r){
  if(!r.bkey) return ["sold","traded"].includes(r.data?.status) && r.prices.some(p => p.type === "mysale") ? "Sales" : "Not in a binder";
  if(!r.page || !r.slot) return `${r.bname}${r.isNew?" (new)":""}`;
  return `${r.bname}${r.isNew?" (new)":""} · p${r.page} · #${r.slot}${r.auto?" · next empty":""}${r.replaceId?` · replaces ${r.replaceName}`:""}`;
}
function ciRowHTML(r){
  const st = r.saved ? `<span class="chip ok">Saved</span>` : r.replaced ? `<span class="chip">Skipped</span>` : r.errors.length ? `<span class="chip err">${r.failed?"Not saved":"Error"}</span>` : r.warns.length ? `<span class="chip warn">Warning</span>` : `<span class="chip ok">Ready</span>`;
  const iss = [...r.errors.map(t=>`<li class="e">${esc(t)}</li>`), ...r.warns.map(t=>`<li class="w">${esc(t)}</li>`)].join("");
  return `<tr><td class="r mono">${r.line}</td><td class="cellname"><b>${esc(r.data.name||"(no name)")}</b><span>${esc([r.data.setCode||r.data.set, r.data.number].filter(Boolean).join(" "))}</span></td><td class="mono">${esc(ciWhere(r))}</td><td>${st}${iss?`<ul class="ci-iss">${iss}</ul>`:""}</td></tr>`;
}
function ciRenderRes(){
  const R = CI.res, box = $("#ci_res"), go = $("#ci_go"); if(!box || !go) return;
  if(!R){ box.innerHTML = ""; go.disabled = true; return; }
  if(R.fatal){ box.innerHTML = `<div class="ci-notice bad">${esc(R.fatal)}</div>`; go.disabled = true; go.textContent = "Import cards"; return; }
  const rows = R.rows, nSkip = rows.filter(r=>r.replaced).length, nErr = rows.filter(r=>r.errors.length && !r.replaced).length, nWarn = rows.filter(r=>!r.errors.length && r.warns.length).length, nOk = rows.length - nErr - nSkip, nRep = rows.filter(r=>!r.errors.length && r.replaceId).length;
  const nb = new Set(rows.filter(r=>!r.errors.length && r.isNew).map(r=>r.bkey)).size;
  const list = CI.filter==="issues" ? rows.filter(r=>r.errors.length || r.warns.length) : rows;
  box.innerHTML = `${CI.stop?`<div class="ci-notice bad" role="alert">${esc(CI.stop)}</div>`:""}${R.notices.map(n=>`<div class="ci-notice">${esc(n)}</div>`).join("")}
    <div class="ci-sum">
      ${CI.done ? `<span class="chip ok">${rows.filter(r=>r.saved).length} saved</span>` : `<span class="chip ok">${nOk} ready</span>`}${nWarn?`<span class="chip warn">${nWarn} with warnings</span>`:""}${nErr?`<span class="chip err">${nErr} ${CI.done?"not imported":"with errors"}</span>`:""}${nRep && !CI.done?`<span class="chip warn">${nRep} replace${nRep===1?"s a card":" cards"}</span>`:""}${nSkip?`<span class="chip">${nSkip} skipped (same pocket as a later row)</span>`:""}${nb && !CI.done?`<span class="chip">${nb} new binder${nb===1?"":"s"}</span>`:""}
      <span class="seg" role="group" aria-label="Show rows"><button type="button" data-cifilter="all" aria-pressed="${CI.filter==="all"}">All ${rows.length}</button><button type="button" data-cifilter="issues" aria-pressed="${CI.filter==="issues"}">Problems ${nErr+nWarn+nSkip}</button></span>
    </div>
    ${nErr?`<div class="ci-fixrow"><span>${CI.done?`${nErr} row${nErr===1?"":"s"} weren't imported.`:`${nErr} row${nErr===1?"":"s"} with errors will be skipped.`} Fix ${nErr===1?"it":"them"} in your spreadsheet and import again.</span><button class="btn sm" type="button" id="ci_fix">Download rows to fix</button></div>`:""}
    <div class="ci-rows tablewrap"><table><thead><tr><th class="r">Row</th><th>Card</th><th>Goes to</th><th>Check</th></tr></thead><tbody>${list.map(ciRowHTML).join("") || `<tr><td colspan="4" class="empty-state">No problems found.</td></tr>`}</tbody></table></div>`;
  if(CI.done){ go.hidden = true; const cl = $("#ci_close"); if(cl){ cl.textContent = "Close"; cl.disabled = false; } return; }
  go.disabled = !nOk || CI.busy;
  go.textContent = nOk ? `Import ${nOk} card${nOk===1?"":"s"}` : "Import cards";
}
async function ciSave(filename, data){
  if(!S.downloads) return toast("Downloads aren't available in this view.");
  try{ await S.downloads.save({filename, data}); }
  catch(e){ if(e?.code!=="declined") toast("The file didn't download. Try again."); }
}
async function ciTemplate(){
  const H = CI_COLS.map(c=>c.h);
  const ex = [
    {"Binder":"Binder 1","Page":"1","Pocket":"1","Name":"Charizard ex","Set":"Obsidian Flames","Set code":"OBF","Number":"125/197","Rarity":"Double Rare","Language":"English","Condition":"Near Mint","Graded by":"Raw","Status":"In binder","Owner":"Both","Paid":"12.00","Paid date":"2026-06-14","Paid where":"Local card shop","Value":"18.50","Value type":"Market price","Value date":"2026-09-20","Value source":"TCGplayer","Currency":"CAD","Notes":"Example row. Replace with your own cards."},
    {"Binder":"Binder 1","Name":"Umbreon VMAX","Set":"Evolving Skies","Set code":"EVS","Number":"215/203","Rarity":"Secret Rare","Variant":"Alternate art","Language":"English","Condition":"Near Mint","Graded by":"PSA","Grade":"10","Status":"Listed for sale","Value":"1850.00","Value type":"Sold comp","Value date":"2026-09-18","Value source":"eBay","Currency":"USD","Notes":"Example row. Page and Pocket blank, so it goes in the next empty pocket."},
    {"Name":"Pikachu","Set":"Celebrations","Set code":"CEL","Number":"005/025","Rarity":"Holo Rare","Language":"English","Condition":"Lightly Played","Graded by":"Raw","Status":"Sold","Paid":"2.00","Paid date":"2026-03-02","Paid where":"Card show","Sold for":"8.00","Sold date":"2026-08-30","Sold where":"Facebook Marketplace","Currency":"CAD","Notes":"Example row. No binder, so it goes under Not in a binder."}
  ];
  const csv = [H.map(ciQ).join(","), ...ex.map(o=>H.map(h=>ciQ(o[h]??"")).join(","))].join("\r\n") + "\r\n";
  await ciSave("binder-ledger-import-template.csv", "﻿" + csv);
}
async function ciFixFile(){
  const bad = CI.res?.rows.filter(r=>r.errors.length && !r.replaced) || []; if(!bad.length) return;
  const w = CI.res.header.length;
  const lines = [[...CI.res.header, "Import problems"], ...bad.map(r=>[...Array.from({length:w},(_,i)=>r.raw[i]??""), r.errors.join(" ")])].map(a=>a.map(ciQ).join(","));
  await ciSave(`${(CI.file||"import").replace(/\.[^.]+$/,"")}-to-fix.csv`, "﻿" + lines.join("\r\n") + "\r\n");
}
async function ciRun(){
  if(!CI || CI.busy || CI.done || !CI.res || CI.res.fatal) return;
  if(!S.db) return toast("Saving isn't available in this view.");
  const rows = CI.res.rows.filter(r=>!r.errors.length); if(!rows.length) return;
  CI.busy = true;
  clearToast();
  const dlg = $("#ci_card"); dlg.setAttribute("aria-busy", "true"); dlg.tabIndex = -1; lockPage(); dlg.focus();
  ["ci_create","ci_taken","ci_pockets","ci_file","ci_go","ci_close"].forEach(id => { const el = $("#"+id); if(el) el.disabled = true; });
  const prog = t => { const p = $("#ci_prog"); if(p) p.textContent = t; };
  const B = window.BinderBulk, E = window.BinderImportErrors;
  let order = Math.max(0, ...S.binders.map(x=>x.order||0)), color = S.binders.length, stop = null, done = 0, replacedN = 0;
  /* each new binder and row is given its id and document once, so a retry can't save it twice */
  const binders = [...CI.res.newBinders].filter(([k])=>rows.some(r=>r.bkey===k)).map(([k, nb])=>({k, id:rid(), doc:{name:nb.name, color:BINDER_COLORS[color++ % BINDER_COLORS.length], pockets:nb.pockets, order:++order, createdAt:nowISO()}}));
  const ids = {}, noBinder = new Map();
  const bidOf = r => !r.bkey ? null : r.bkey.startsWith("id:") ? r.bkey.slice(3) : ids[r.bkey];
  const fail = (r, e) => { r.failed = true; r.errors.push(E.text(e)); };
  const save = r => {
    if(!r.put){
      const old = r.replaceId ? (S.cards.find(c=>c.id===r.replaceId) || r.replaceOld) : null;
      const keepImg = old && old.imageId && dupKey(old)===dupKey(r.data) ? old.imageId : null, bid = bidOf(r);
      r.put = {id:r.replaceId || rid(), oldImg:old?.imageId || null, doc:{...r.data, binderId:bid, page:bid?r.page:null, slot:bid?r.slot:null, imageId:keepImg, prices:r.prices, createdAt:old?.createdAt||nowISO(), updatedAt:nowISO()}};
    }
    return S.db.collection("cards").doc(r.put.id).set(r.put.doc);
  };
  async function saveAll(list){
    if(stop){ list.forEach(r=>fail(r, stop)); return; }
    const ready = [];
    for(const r of list){
      if(r.bkey && !bidOf(r)) fail(r, {code:"binder", cause:noBinder.get(r.bkey)});
      else ready.push(r);
    }
    const before = done;
    const res = await B.run(ready, save, {onProgress:(_n, _total, ok) => prog(`Saved ${before+ok} of ${rows.length}…`)});
    for(const r of res.saved){ r.saved = true; done++; if(r.replaceId) replacedN++; }
    for(const {id:r, error} of res.failed){ console.error(error); fail(r, error); }
    stop = res.stopped;
  }
  try{
    if(binders.length){
      prog(`Creating ${binders.length===1 ? binders[0].doc.name : `${binders.length} binders`}…`);
      const made = await B.run(binders, b => S.db.collection("binders").doc(b.id).set(b.doc), {concurrency:1});
      for(const b of made.saved) ids[b.k] = b.id;
      for(const {id:b, error} of made.failed){ console.error(error); noBinder.set(b.k, error); }
      stop = made.stopped;
    }
    prog(`Saving 1 of ${rows.length}…`);
    // Cards that replace one in a pocket are saved first, so the copies added after them find the pocket as it will be
    await saveAll(rows.filter(r=>r.replaceId));
    await saveAll(rows.filter(r=>!r.replaceId));
    // The replaced cards' photos go last, and only those no card still shows
    const oldImgs = rows.filter(r=>r.saved && r.put.oldImg && r.put.doc.imageId!==r.put.oldImg).map(r=>r.put.oldImg).filter(img=>!S.cards.some(c=>c.imageId===img));
    if(oldImgs.length){ prog("Removing old photos…"); await dropImages(oldImgs); }
  }finally{
    // whatever happens, the page is unlocked and the dialog can be closed
    CI.busy = false;
    $("#ci_card")?.removeAttribute("aria-busy"); lockPage();
    const cl = $("#ci_close"); if(cl){ cl.disabled = false; cl.textContent = "Close"; }
  }
  if(stop) CI.stop = E.stopText(stop);
  const failed = rows.filter(r=>r.failed).length, first = rows.find(r=>r.saved);
  if(first){ const bid = bidOf(first); if(bid){ S.binderId = bid; S.page = first.page || 1; S.view = "pages"; } else { S.binderId = "__loose"; S.view = "list"; } persistNav(); }
  const repTxt = replacedN ? ` (${replacedN} replaced)` : "";
  if(!failed && !CI.signedOut && $("#ci_card")){ closeModal(); render(); toast(`Imported ${done} card${done===1?"":"s"}${repTxt}`); return; }
  CI.done = true; CI.filter = failed ? "issues" : "all";
  prog(failed ? `Saved ${done} of ${rows.length}. ${failed} didn't save.` : `Saved ${done} card${done===1?"":"s"}.`);
  ciRenderRes(); render();
  $("#ci_close")?.focus();
  if(!$("#ci_card")) toast(CI.stop || (failed ? `Imported ${done}. ${failed} didn't save.` : `Imported ${done} card${done===1?"":"s"}`));
}
/* Closes the import dialog, going to the sign-in page if the session ended while it was open. */
function ciClose(){ if(CI.signedOut) location.assign("login.html"); else closeModal(); }
/* signed out during an import: stay, so the dialog can say which rows weren't saved */
window.addEventListener("binder:signedout", e => { if($("#ci_card") && (CI?.busy || CI?.signedOut)){ e.preventDefault(); CI.signedOut = true; } });

/* ---------- events ---------- */
function persistNav(){
  store.set("binder",S.binderId); store.set("page",S.page); store.set("view",S.view); store.set("scope",S.scope); store.set("sort",S.sort);
  if(binderById(S.binderId)){
    const recent = window.BinderList.visited(S.recentBinders, S.binderId);
    if(recent!==S.recentBinders){ S.recentBinders = recent; store.set("recentBinders", recent); }
  }
}
/* press and hold to select */
const HOLD_MS = 480;
let hold = null, suppressClick = false;
document.addEventListener("pointerdown", e => {
  suppressClick=false; if(e.button>0) return;
  const cd = e.target.closest("[data-card]"); if(!cd || cd.closest(".drawer") || S.mode!=="ready") return;
  const badge = e.target.closest(".flag:not(.placeholder),.chip:not(.placeholder)");
  clearTimeout(hold?.t);
  hold = {x:e.clientX, y:e.clientY, t:setTimeout(()=>{
    hold=null; suppressClick=true; const ids=idsOf(cd);
    if(!S.pick && badge && cd.contains(badge) && canEdit()) return statusHold([cd.dataset.card]); // the badge shows the top copy's status: only that copy changes
    if(S.pick){ togglePick(ids); renderMain(); } else startPick(ids);
  }, HOLD_MS)};
});
const cancelHold = () => { if(hold){ clearTimeout(hold.t); hold=null; } };
document.addEventListener("pointermove", e => { if(hold && Math.hypot(e.clientX-hold.x, e.clientY-hold.y) > 10) cancelHold(); });
document.addEventListener("pointerup", cancelHold);
document.addEventListener("pointercancel", cancelHold);
document.addEventListener("scroll", cancelHold, true);
/* swipe between pages */
let swipe = null, swipeEat = 0;
document.addEventListener("pointerdown", e => {
  swipe = null; if(e.pointerType==="mouse" || S.view==="list" || S.mode!=="ready") return;
  const pg = e.target.closest("#main .binder-page"); if(!pg) return;
  swipe = {x:e.clientX, y:e.clientY, t:Date.now(), id:e.pointerId};
});
document.addEventListener("pointerup", e => {
  const sw = swipe; swipe = null; if(!sw || sw.id!==e.pointerId) return;
  const dx = e.clientX-sw.x, dy = e.clientY-sw.y;
  if(Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy)*1.5 || Date.now()-sw.t > 800) return;
  const b = curBinder(); if(!b || isCase(b)) return;
  const mp = maxPage(b.id), dir = dx < 0 ? 1 : -1, np = S.page + dir;
  if(np < 1 || np > window.BinderAccess.lastPage(S.me, mp)) return;
  cancelHold(); swipeEat = Date.now(); S.page = np; persistNav(); renderMain();
  const pg = $("#main .binder-page"); if(pg) pg.classList.add(dir>0?"slide-l":"slide-r");
});
document.addEventListener("pointercancel", () => { swipe = null; });
document.addEventListener("click", e => { if(swipeEat && Date.now()-swipeEat < 450){ swipeEat=0; e.preventDefault(); e.stopPropagation(); } }, true);
document.addEventListener("contextmenu", e => { if(e.target.closest("#main [data-card]")) e.preventDefault(); });
function pickPending(){ return S.pickAt && Date.now()-S.pickAt < 60000; }
function photoNote(t){ const n=$("#imgNote"); if(n) n.textContent = t; }
function sniffType(u){
  if(u[0]===0xFF && u[1]===0xD8) return "image/jpeg";
  if(u[0]===0x89 && u[1]===0x50 && u[2]===0x4E && u[3]===0x47) return "image/png";
  if(u[0]===0x47 && u[1]===0x49 && u[2]===0x46) return "image/gif";
  if(u[0]===0x52 && u[1]===0x49 && u[2]===0x46 && u[3]===0x46 && u[8]===0x57 && u[9]===0x45 && u[10]===0x42 && u[11]===0x50) return "image/webp";
  if(/^ftyp(heic|heix|hevc|heim|heis|mif1|msf1)/.test(String.fromCharCode(...u.slice(4,12)))) return "image/heic";
  return "";
}
/* copy the picture's bytes straight away: some phones stop letting the page read a pasted or picked file once the event is over */
function snapshot(f){
  let p; try{ p = f.arrayBuffer ? f.arrayBuffer() : new Response(f).arrayBuffer(); }catch(e){ p = Promise.reject(e); }
  return p.then(buf => {
    const t = f.type && f.type!=="application/octet-stream" ? f.type : sniffType(new Uint8Array(buf.slice(0,16)));
    return new Blob([buf], {type: t || ""});
  }).catch(e => { console.error("couldn't copy the photo", e); return f; });
}
let lastTakeAt = 0;
function takePhotoFile(f, how){
  if(!f){ photoNote("No photo came back. Try again, or paste one in the box above."); return; }
  if(Date.now()-lastTakeAt < 800) return; lastTakeAt = Date.now();
  const target = S.photoFor ?? S.sel, key = S.photoFor ? S.photoForKey : S.draft?.key; S.pickAt = 0;
  S.photoFor = null; S.photoForKey = null; // used once: a later photo goes to the drawer open (or picked for) then
  const looksImg = !f.type || /^image\//.test(f.type) || f.type==="application/octet-stream" || /\.(jpe?g|png|gif|webp|hei[cf]|bmp|tiff?)$/i.test(f.name||"");
  if(!looksImg){ uploadErr({code:"notimage"}); photoNote("That file isn't a picture. Pick a JPG, PNG or screenshot."); return; }
  const snap = snapshot(f);
  photoNote(`Got the photo${how?` (${how})`:""}. Saving…`);
  setPhoto(snap, target, f, key);
}
document.addEventListener("click", e => { if(e.target.closest && e.target.closest("[data-pick]")){ S.photoFor = S.sel; S.photoForKey = S.draft?.key; S.pickAt = Date.now(); photoNote("Opening… If nothing opens, copy the picture and paste it in the box instead."); } });
/* catch the picker's result even if the drawer redrew while the phone's picker was open */
function watchPicker(){
  document.querySelectorAll("input[data-photo]").forEach(p => { if(p._w) return; p._w = 1; const h = () => { const f = p.files && p.files[0]; if(!f) return; takePhotoFile(f); try{ p.value = ""; }catch(_){} }; p.addEventListener("change",h); p.addEventListener("input",h); });
  const b = $("#photoPaste"), img = b && b.querySelector("img");
  if(img && !img._t){ img._t = 1; const src = img.currentSrc || img.src; resetPasteBox(); if(src) fromSrc(src).then(ok => { if(!ok) photoNote("That picture couldn't be read here. Save it to your photos and use Choose photo, or take a screenshot of it and paste that."); }); }
}
new MutationObserver(watchPicker).observe(document.body,{childList:true,subtree:true});
document.addEventListener("visibilitychange", () => {
  if(document.visibilityState!=="visible" || !S.pickAt) return; const at = S.pickAt;
  setTimeout(() => { if(S.pickAt!==at || S.photoBusy) return;
    const p = [...document.querySelectorAll("input[data-photo]")].find(x => x.files && x.files[0]);
    if(p){ takePhotoFile(p.files[0]); try{ p.value=""; }catch(_){} }
    else { S.pickAt = 0; photoNote("No photo came back. Try again, or copy the picture and paste it in the box above."); }
  }, 1200);
});
/* paste / drop */
function resetPasteBox(){ const b = $("#photoPaste"); if(b){ b.textContent = PASTE_PH; b.blur(); } }
function clipImageFile(dt){
  if(!dt) return null;
  const items = [...(dt.items||[])];
  const it = items.find(i => i.kind==="file" && /^image\//.test(i.type)) || items.find(i => i.kind==="file");
  let f = null; try{ f = it ? it.getAsFile() : null; }catch(_){}
  if(!f){ const fs = [...(dt.files||[])]; f = fs.find(x => /^image\//.test(x.type)) || fs[0] || null; }
  return f;
}
function imgSrcFromHtml(dt){ try{ const h = dt && dt.getData && dt.getData("text/html"); const m = h && h.match(/<img[^>]+src=["'](data:image\/[^"']+|blob:[^"']+)["']/i); return m ? m[1] : null; }catch(_){ return null; } }
async function fromSrc(src){ try{ const r = await fetch(src); const b = await r.blob(); if(!b.size) return false; S.photoFor = S.sel; S.photoForKey = S.draft?.key; takePhotoFile(b, "pasted"); return true; }catch(e){ console.error(e); return false; } }
document.addEventListener("paste", e => {
  if(!e.target.closest || !e.target.closest("#photoPaste")) return;
  const f = clipImageFile(e.clipboardData);
  if(f){ e.preventDefault(); S.photoFor = S.sel; S.photoForKey = S.draft?.key; takePhotoFile(f, "pasted"); resetPasteBox(); return; }
  const src = imgSrcFromHtml(e.clipboardData);
  if(src){ e.preventDefault(); resetPasteBox(); fromSrc(src); return; }
  /* let the phone paste it into the box: the watcher above picks up any picture that lands there */
  const txt = (() => { try{ return (e.clipboardData?.getData("text/plain")||"").trim(); }catch(_){ return ""; } })();
  setTimeout(() => { const b = $("#photoPaste"); if(!b || b.querySelector("img")) return; resetPasteBox();
    if(Date.now()-lastTakeAt < 1500) return;
    photoNote(/^https?:\/\//i.test(txt) ? "That's a link to a picture, not the picture. Open it, press and hold the picture, tap Copy, then paste here." : "There's no picture on your clipboard. Press and hold the picture itself and tap Copy, then paste here."); }, 450);
});
document.addEventListener("beforeinput", e => {
  if(!(e.target.closest && e.target.closest("#photoPaste"))) return;
  if(e.inputType==="insertFromPaste" || e.inputType==="insertReplacementText"){ const f = clipImageFile(e.dataTransfer); if(f){ e.preventDefault(); S.photoFor = S.sel; S.photoForKey = S.draft?.key; takePhotoFile(f, "pasted"); resetPasteBox(); } return; }
  e.preventDefault();
});
document.addEventListener("dragover", e => { const b=e.target.closest && e.target.closest("#photoPaste"); if(b){ e.preventDefault(); b.classList.add("over"); } });
document.addEventListener("dragleave", e => { const b=e.target.closest && e.target.closest("#photoPaste"); if(b) b.classList.remove("over"); });
document.addEventListener("drop", e => { const b=e.target.closest && e.target.closest("#photoPaste"); if(!b) return; e.preventDefault(); b.classList.remove("over"); const f=clipImageFile(e.dataTransfer); if(f){ S.photoFor=S.sel; S.photoForKey=S.draft?.key; takePhotoFile(f,"dropped"); } else toast("Drop a picture file here."); });
async function pasteFromClipboard(){
  S.photoFor = S.sel; S.photoForKey = S.draft?.key;
  try{
    const items = await navigator.clipboard.read();
    for(const it of items){ const t = it.types.find(x => /^image\//.test(x)); if(t){ const b = await it.getType(t); takePhotoFile(b.type ? b : new Blob([b],{type:t}), "pasted"); return; } }
    photoNote("There's no picture on your clipboard. Press and hold the picture itself and tap Copy, then tap Paste photo again.");
  }catch(e){ console.error(e); const b = $("#photoPaste"); if(b) b.focus(); photoNote("This view didn't let the button read your clipboard. Press and hold the box above and tap Paste instead."); }
}
document.addEventListener("click", e => {
  const t = e.target;
  if(suppressClick){ suppressClick=false; if(t.closest("[data-card]")){ e.preventDefault(); return; } }
  if(S.pick){
    if(t.closest("#pickCancel")) return endPick();
    const pa = t.closest("[data-pickall]"); if(pa){ const sc = pickScopes().buttons.find(x=>x.scope===pa.dataset.pickall); if(sc) togglePick(sc.ids); return renderMain(); }
    if(t.closest("#pickDel")){ S.pickConfirm=true; return renderMain(); }
    if(t.closest("#pickDelNo")){ S.pickConfirm=false; return renderMain(); }
    if(t.closest("#pickDelYes")) return void deletePicked();
    if(t.closest("#pickDup")) return void duplicatePicked();
    if(t.closest("#pickPh")) return void placeholderPicked();
    if(t.closest("#pickSwap")){ const [a, b] = pickUnits(); endPick(); S.swap = {id:a[0].id}; return void swapWith({id:b[0].id}); }
    if(t.closest("#pickSell")) return quickSellModal([...S.pick]);
    if(t.closest("#pickMove")) return moveModal([...S.pick]);
    if(t.closest("#pickOwner")) return ownerModal();
    if(t.closest("#pickWatch")) return watchModal([...S.pick]);
    if(t.closest("#pickStatus")) return statusModal([...S.pick]);
    if(t.closest("#pickPrice")) return guestPriceModal([...S.pick]);
    const pcd = t.closest("#main [data-card]");
    if(pcd){ togglePick(idsOf(pcd)); if(!S.pick.size) return endPick(); return renderMain(); }
    if(t.closest("#main [data-empty],#main [data-caseadd]")) return;
    if(t.closest("[data-binder],#btnAdd,#btnAddSealed,#btnImport")){ S.pick=null; S.pickConfirm=false; }
  }
  if(S.swap){
    if(t.closest("#swapCancel")){ S.swap = null; return renderMain(); }
    const sc = t.closest("#main [data-card]"), se = t.closest("#main [data-empty]"), sa = t.closest("#main [data-caseadd]");
    if(sc || se || sa){ e.preventDefault(); return void swapWith(sc ? {id:sc.dataset.card} : sa ? {binderId:curBinder().id, page:null, slot:null} : {binderId:curBinder().id, page:S.page, slot:+se.dataset.empty}); }
  }
  const cp = t.closest("[data-copy]"); if(cp && cp.dataset.copy!==S.sel){ openCard(cp.dataset.copy); return; }
  if(t.closest("#btnSwap")){ const c = selCard(); if(c){ if(!discardOk()) return; S.swap = {id:c.id}; if(PV.open || SV.open){ closeViews(); render(); } closeDrawer(); renderMain(); } return; }
  const ar = t.closest("#arrList .arrrow"); if(ar && !t.closest("button,.arrhandle")) return arrTap(+ar.dataset.i);
  if(t.closest("#vPages,#vList,#vArrange,[data-binder],#btnAdd,#btnScanCards,#btnAddSealed,#btnFind,#btnPricing,#btnSelling") && S.view==="arrange" && arrDirty() && !t.closest("#vArrange")){
    if(!confirm("Leave without saving the new order?")) return;
    ARR = null;
  }
  const tab = t.closest("[data-binder]");
  if(tab){
    const id = tab.dataset.binder, listed = BP.open;
    closeBinders(false);
    S.binderId=id; S.page=1; if(id==="__loose") S.view="list"; if(S.view==="arrange" && isCase(binderById(id))){ S.view="pages"; ARR=null; } persistNav(); render();
    if(listed) $("#btnBinders")?.focus({preventScroll:true});
    return;
  }
  if(t.closest("#btnBinders")) return openBinders();
  if(t.closest("#btnNewBinder") || t.closest("#btnFirstBinder")) return void newBinder();
  if(t.closest("#vArrange")){ if(isSpecial(S.binderId) || isCase(curBinder())) S.binderId = sortedBinders().find(b=>!isCase(b))?.id || null; S.view="arrange"; ARR = null; persistNav(); render(); return; }
  const am = t.closest("[data-arrmove]"); if(am){ const i = +am.closest(".arrrow").dataset.i; return arrMove(i, +am.dataset.arrmove); }
  if(t.closest("#arrSave")){ if(ARR?.place) ARR.place = null; renderPlace(); return void arrSave(); }
  if(t.closest("#arrType")) return placeStart();
  if(t.closest("#arrSkip")) return placeCard(null);
  if(t.closest("#arrUndoLast")) return placeUndo();
  if(t.closest("#arrPlaceDone")) return placeStop();
  const po = t.closest("[data-place]"); if(po) return placeCard(po.dataset.place);
  if(t.closest("#arrReset")){ const b = curBinder(); if(b){ ARR = arrangeFromData(b); renderArrList(); renderPlace(); } return; }
  if(t.closest("#arrAddPage")){ if(ARR){ if(ARR.place) placeStop(); ARR.rows.push(...Array(ARR.n).fill(null)); renderArrList(); $("#arrList")?.lastElementChild?.scrollIntoView({block:"center"}); } return; }
  if(t.closest("#vPages")){ if(isSpecial(S.binderId)) S.binderId = sortedBinders()[0]?.id || null; S.view="pages"; persistNav(); render(); return; }
  if(t.closest("#vList")){ if(S.binderId==="__sales" || S.binderId==="__watch") S.binderId = sortedBinders()[0]?.id || "__loose"; S.view="list"; persistNav(); render(); return; }
  if(t.closest("#btnPhotos")) return openViewer();
  if(t.closest("#btnTable")) return openTable();
  if(t.closest("#btnFind")) return openFind();
  if(t.closest("#btnPricing")) return PV.open ? closePricing() : openPricing();
  if(t.closest("#btnSelling")) return SV.open ? closeSelling() : openSelling();
  if(t.closest("#btnScanCards")){ const b = curBinder(); if(b) bulkOpen({kind:"binder", binderId:b.id}); return; }
  if(t.closest("#btnAdd")) return openNew();
  if(t.closest("#btnAddSealed")) return sealedModal();
  if(t.closest("#btnImport")) return importModal();
  if(t.closest("#btnCsvImport")) return csvImportModal();
  if(t.closest("#btnBulkBuy")) return bulkBuyModal();
  if(t.closest("#btnTrade")) return tradeModal();
  if(t.closest("#btnCenter")) return centerOpen(null);
  const dcen = t.closest("[data-center]"); if(dcen) return centerOpen(dcen.dataset.center);
  if(t.closest("#btnExport")) return void exportCSV();
  if(t.closest("#btnSettings") || t.closest("#btnFirstRestore") || t.closest("#btnPriceStatus")) return settingsModal();
  const ua = t.closest("[data-uall]"); if(ua) return void updateAll(ua.dataset.uall, ua);
  const rp = t.closest("[data-runprob]"); if(rp) return void runProblemAction(rp.dataset.runprob, rp);
  const pb = t.closest("[data-probs]"); if(pb) return void problemsAction(pb.dataset.probs);
  if(t.closest("#btnProblems")) return problemsModal();
  const fpb = t.closest("[data-fixpast]"); if(fpb) return fixPastModal(fpb.dataset.fixpast);
  const perr = t.closest("[data-pageerr]"); if(perr){ if(perr.dataset.pageerr==="reload") location.reload(); else { PAGE_ERRORS.length = 0; renderBanner(); } return; }
  const oc = t.closest("[data-openc]"); if(oc){ closeModal(); return openCard(oc.dataset.openc); }
  if(t.closest("#btnBinderSettings")){ const b=curBinder(); if(b) binderModal(b.id); return; }
  if(t.closest("#btnSortBinder")){ const b=curBinder(); if(b && !isCase(b)) sortModal(b.id); return; }
  if(t.closest("#btnChecks")) return checksModal();
  const pc = t.closest("[data-page]"); if(pc){ S.page=+pc.dataset.page; persistNav(); renderMain(); return; }
  const stp = t.closest("[data-step]"); if(stp){ S.page+= +stp.dataset.step; persistNav(); renderMain(); return; }
  const em = t.closest("[data-empty]"); if(em){ return openNew({binderId:curBinder().id, page:S.page, slot:+em.dataset.empty}); }
  if(t.closest("#main [data-caseadd]")) return openNew({binderId:curBinder().id});
  const sc = t.closest("[data-sort]"); if(sc){ const k=sc.dataset.sort; S.sort = {k, d: S.sort.k===k ? -S.sort.d : (k==="value"||k==="paid"?-1:1)}; persistNav(); renderMain(); return; }
  const scp = t.closest("[data-scope]"); if(scp){ S.scope=scp.dataset.scope; persistNav(); renderMain(); return; }
  if(t.closest("#btnFilt")){ S.filtOpen = !S.filtOpen; store.set("filtOpen", S.filtOpen); renderMain(); return; }
  if(t.closest("#filtClear")){ S.filt = {...window.BinderFilter.EMPTY}; store.set("filt", S.filt); renderMain(); return; }
  const us = t.closest("[data-unsell]"); if(us) return void undoSale(us.dataset.unsell);
  const ub = t.closest("[data-unbundle]"); if(ub) return void undoBundle(ub.dataset.unbundle);
  const ut = t.closest("[data-untrade]"); if(ut) return void undoTrade(ut.dataset.untrade, true);
  const sr = t.closest("[data-sale]"); if(sr){ return openCard(sr.dataset.sale); }
  const cd = t.closest("[data-card]"); if(cd && !t.closest(".drawer")){ return openCard(cd.dataset.card); }
  if(t.closest("[data-close]")){ if(discardOk()) closeDrawer(); return; }
  if(t.matches("[data-mclose]") || t.closest("button[data-mclose]")){ leaveModal(); return; }
  // drawer actions
  if(t.closest("#bigImg img, #bigImg [data-lbopen]")) return openViewer(S.sel);
  if(t.closest("#btnDel")){ S.confirm="delete"; $("#delZone").innerHTML=delZone(); return; }
  if(t.closest("#btnDelNo")){ S.confirm=null; $("#delZone").innerHTML=delZone(); return; }
  if(t.closest("#btnDelYes")) return void deleteCard();
  if(t.closest("#btnWatchSave")) return void saveWatch();
  if(t.closest("#btnWatchStop")) return void saveWatch(true);
  if(t.closest("#btnGotIt")) return void gotWatched();
  const rb = t.closest("[data-gpround]"); if(rb) return void roundGuestPrice(Number(rb.dataset.gpround));
  if(t.closest("#gpSave")) return void guestPricePicked(false);
  if(t.closest("#gpClear")) return void guestPricePicked(true);
  if(t.closest("#btnGpSave")) return void saveGuestPrice();
  if(t.closest("#btnGpClear")) return void saveGuestPrice(true);
  if(t.closest("#wmSave")) return void watchPicked(false);
  if(t.closest("#wmStop")) return void watchPicked(true);
  if(t.closest("#btnDup")) return void duplicateCard();
  if(t.closest("#btnCopyHere")) return void duplicateCard(true);
  if(t.closest("#idAll")){ closeModal(); return void saveCard("all"); }
  if(t.closest("#idOne")){ closeModal(); return void saveCard("one"); }
  if(t.closest("#btnQuickSell")){ if(unsaved()) return toast("Save or discard your changes first."); return quickSellModal([S.sel]); }
  if(t.closest("#btnAddPrice")) return void addPrice();
  const pe = t.closest("[data-pedit]"); if(pe){ S.editPrice=pe.dataset.pedit; S.confirm=null; refreshParts(selCard(),{price:true}); return; }
  if(t.closest("[data-pcancel]")){ S.editPrice=null; refreshParts(selCard(),{price:true}); return; }
  const ps = t.closest("[data-psave]"); if(ps) return void savePrice(ps.dataset.psave);
  const pd = t.closest("[data-pdel]"); if(pd){ S.confirm="p:"+pd.dataset.pdel; refreshParts(selCard(),{price:true}); return; }
  if(t.closest("[data-pdelno]")){ S.confirm=null; refreshParts(selCard(),{price:true}); return; }
  const py = t.closest("[data-pdelyes]"); if(py) return void delPrice(py.dataset.pdelyes);
  if(t.closest("#btnPasteImg")) return void pasteFromClipboard();
  const dp = t.closest("[data-dpick]"); if(dp){ const m = DL.res[+dp.dataset.dpick]; if(m) applyDetails(m); return; }
  if(t.closest("[data-dundo]")) return undoDetails();
  const pr = t.closest("[data-pr]"); if(pr) return void priceAction(pr.dataset.pr, selCard());
  const cd2 = t.closest("[data-cand]"); if(cd2){ const [from, i] = cd2.dataset.cand.split(":"); const c = selCard(); const list = from==="stored" ? (c?.pricing?.candidates||[]) : (Array.isArray(S.pickRes)?S.pickRes:[]); const x = list[+i]; if(x) priceAction("link", c, {source:x.source, id:x.id, url:x.url, title:x.title, set:x.set}); return; }
  const pc2 = t.closest("[data-pic]"); if(pc2 && !pc2.disabled){ const c = selCard(); if(c && S.sel!=="__new") updateCard(c.id, {imagePref: pc2.dataset.pic}).then(ok=>{ if(ok){ refreshParts(selCard()); renderMain(); } }); return; }
  if(t.closest("#btnRmImg")){ const c=selCard(); if(S.sel==="__new"){ S.draft = draftFromForm({imageId:null}); renderDrawer(true); } else updateCard(c.id,{imageId:null}).then(ok=>ok&&toast("Photo removed from card")); return; }
  if(t.closest("#btnMove")){ const c=selCard(); const bid=$("#m_binder").value; return void moveCard(c, bid||null, Math.max(1, +$("#m_page").value||1), +$("#m_slot").value); }
  if(t.closest("#btnFree")){ const bid=$("#m_binder").value; if(!bid) return; const f=firstFree(bid); $("#m_page").value=f.page; $("#m_slot").value=f.slot; updateMoveNote(); return; }
  if(t.closest("#btnTakeOut")){ const c=selCard(); return void moveCard(c, null); }
});
document.addEventListener("input", e => {
  if(e.target.id==="f_placeholder" && S.sel!=="__new") return;
  if(e.target.closest("#cardForm")){ S.dirty=true; syncSaveButton(); if(e.target.id==="f_name") $("#dTitle").textContent = e.target.value || "New card";
    if(e.target.classList.contains("autofilled")) e.target.classList.remove("autofilled");
    if(/^f_(name|number|set|setCode|language)$/.test(e.target.id)) scheduleLookup(); }
  if(e.target.id==="q"){ S.q=e.target.value; clearTimeout(S._qt); S._qt=setTimeout(renderMain,120); }
  if(e.target.id==="ff_vMin" || e.target.id==="ff_vMax"){ readFilters(); clearTimeout(S._qt); S._qt=setTimeout(renderMain,250); }
  if(e.target.id==="findQ"){ FIND.q=e.target.value; FIND.scanned=null; findRun(); }
  if(e.target.id==="arrQ" && ARR?.place){ ARR.place.q = e.target.value; ARR.place.hi = 0; renderPlaceRes(); }
  if(e.target.closest("#priceSec")) S.priceTouched=true;
  if(e.target.closest("#moveSec")){ S.moveTouched=true; updateMoveNote(); }
  if(e.target.closest("#watchSec")) S.watchTouched=true;
  if(e.target.closest("#gpSec")) S.gpTouched=true;
});
/* the drawer's Placeholder switch on a saved card: saves at once, without touching the form */
async function switchPlaceholder(box){
  const c = selCard(), on = box.checked; if(!c) return;
  if(W.onWatchlist(c)){ box.checked = !on; return toast("It's on your watchlist: tap I got it when you have it."); }
  if(!(await updateCard(c.id, {placeholder:on}))){ box.checked = !on; return; }
  box.defaultChecked = on; // saved: not a change to ask about when the drawer closes
  const qs = $("#btnQuickSell"); if(qs) qs.hidden = on;
  toast(on ? `${c.name||"Card"} is a placeholder: not counted in your totals` : `${c.name||"Card"} is counted in your totals now`);
}
document.addEventListener("change", e => {
  window.BinderWhere.toggle(e.target);
  if(e.target.closest("#filtPane") && e.target.type!=="number"){ readFilters(); renderMain(); }
  if(e.target.closest("#priceSec")) S.priceTouched=true;
  if(e.target.closest("#moveSec")) S.moveTouched=true;
  if(e.target.id==="f_placeholder" && S.sel!=="__new") return void switchPlaceholder(e.target);
  if(e.target.id==="f_status" && e.target.value==="sold"){
    // Sold is recorded with its price by Quick sell, which takes the card out of its binder.
    const c = selCard();
    if(c && held(c)){
      e.target.value = c.status || "binder";
      if(S.sel==="__new") return void toast("Save the card first, then use Quick sell.");
      const no = window.BinderStatus.cantSell(c); if(no) return void toast(no);
      if(unsaved()) return void toast("Save or discard your changes first, then choose Sold.");
      return void quickSellModal([c.id]);
    }
    if(c && c.status==="traded"){
      e.target.value = "traded";
      return void toast(window.BinderStatus.cantSell(c));
    }
  }
  if(e.target.closest("#cardForm")){ S.dirty=true; syncSaveButton(); }
  if(e.target.matches && e.target.matches("input[data-photo]")){ const f=e.target.files && e.target.files[0]; if(f){ takePhotoFile(f); try{ e.target.value=""; }catch(_){} } }
  if(e.target.id==="caseSort"){ S.caseSort = e.target.value; store.set("caseSort", S.caseSort); renderMain(); return; }
  if(e.target.id==="m_binder"){ const bid=e.target.value; const b=binderById(bid); $("#m_page").disabled=!bid; $("#m_slot").disabled=!bid;
    document.querySelectorAll("#moveSec [data-pocketf]").forEach(f=>f.hidden=isCase(b)); $("#btnFree").hidden = isCase(b);
    if(b && !isCase(b)){ const n=pocketsOf(b); $("#m_slot").innerHTML=Array.from({length:n},(_,i)=>`<option value="${i+1}">${i+1}</option>`).join(""); const f=firstFree(bid); $("#m_page").value=f.page; $("#m_slot").value=f.slot; }
    updateMoveNote(); }
});
document.addEventListener("submit", e => {
  // Enter in a read-only field still submits the form.
  if(e.target.id==="cardForm"){ e.preventDefault(); if(canEdit()) saveCard(); }
  if(e.target.id==="pickForm"){ e.preventDefault(); S.pickQ = $("#pickQ").value; const c = selCard(); if(c) pickSearch(c); }
});
document.addEventListener("toggle", e => { if(e.target.id==="autoLog") S.autoLogOpen = e.target.open; }, true);
const keyCtx = el => ({lightbox:LB.open, modal:!!$("#modalRoot").innerHTML, typing:isTyping(el), table:TB.open, pricing:PV.open, selling:SV.open});
document.addEventListener("pointerdown", () => pocketCancel(), true);
window.addEventListener("blur", () => pocketCancel());
document.addEventListener("keydown", e => {
  if(CT.open){ if(e.key==="Escape"){ e.preventDefault(); centerClose(); } return; }
  if(BULK.open){ if(e.key==="Escape"){ e.preventDefault(); bulkClose(); } return; }
  if(PK.pending && !window.BinderKeys.holds(e) && (FIND.open || BP.open || window.BinderKeys.shortcut(e) !== "pocket")) pocketCancel();
  if(FIND.open) return findKey(e);
  if(BP.open) return bpKey(e);
  const k = window.BinderKeys.shortcut(e);
  if(window.BinderKeys.allowed(k, keyCtx(e.target)) && keyShortcut(k, e)) return;
  if(LB.open){ if(e.key==="Escape"){ e.preventDefault(); closeViewer(); } else if(e.key==="ArrowLeft"||e.key==="ArrowRight"){ e.preventDefault(); lbGo(LB.i+(e.key==="ArrowLeft"?-1:1)); } else if(e.key==="Home"||e.key==="End"){ e.preventDefault(); lbGo(e.key==="Home"?0:LB.list.length-1); } return; }
  if(e.key==="Escape"){ if($("#modalRoot").innerHTML){ if($("#bb_card")){ if(bbDiscardOk()) bbClose(); } else if((!CI?.busy || !$("#ci_card")) && !modalBusy()){ if($("#ci_card")) ciClose(); else leaveModal(); } } else if(S.sel){ if(discardOk()) closeDrawer(); } else if(TB.open){ if(TB.pop) tbPopClose(true); else if(TB.colsOpen || TB.sortOpen){ TB.colsOpen = TB.sortOpen = false; tbPanes(); } else closeTable(); } else if(S.pick) endPick(); else if(S.swap){ S.swap = null; renderMain(); } else if(PV.open) closePricing(); else if(SV.open) closeSelling(); } });
/* a number key picks that pocket (two digits within PAUSE ms on 12- and 16-pocket pages); PK is the digit waiting for a second one */
const PK = {pending:null, timer:0};
function pocketCancel(){ clearTimeout(PK.timer); PK.timer = 0; PK.pending = null; }
/* the binder page the number keys work on, or null when they may not (el: where focus is) */
function pocketAt(el){
  const K = window.BinderKeys;
  if(FIND.open || BP.open || !K.allowed("pocket", keyCtx(el))) return null;
  const b = curBinder();
  if(!K.canExtend({view:S.view, hasBinder:!!b, isCase:isCase(b), special:isSpecial(S.binderId), swap:!!S.swap, mode:S.mode})) return null;
  const n = pocketsOf(b), filled = []; for(let s=1;s<=n;s++) if(stackAt(b.id, S.page, s).length) filled.push(s);
  return {b, n, filled};
}
function pocketKey(e){
  const at = pocketAt(e.target);
  if(!at){ pocketCancel(); return false; }
  const r = window.BinderKeys.pocketPress({d:window.BinderKeys.digit(e), add:e.shiftKey, n:at.n, filled:at.filled, bid:at.b.id, page:S.page, pending:PK.pending});
  pocketCancel();
  if(r.pending){ e.preventDefault(); PK.pending = r.pending; PK.timer = setTimeout(pocketTimeout, window.BinderKeys.PAUSE); return true; }
  if(r.slot==null) return false;
  e.preventDefault(); pocketGo(at.b, r.slot, r.add); return true;
}
function pocketTimeout(){
  const p = PK.pending; PK.timer = 0; PK.pending = null;
  const at = p && pocketAt(document.activeElement);
  if(!at) return;
  const s = window.BinderKeys.pocketDue({pending:p, n:at.n, filled:at.filled, bid:at.b.id, page:S.page});
  if(s != null) pocketGo(at.b, s, p.add);
}
function pocketGo(b, slot, add){
  const plan = window.BinderKeys.pocketPick({slot, add, bid:b.id, page:S.page, picking:!!S.pick});
  const base = plan.keep ? [...S.pick] : [];
  if(plan.start){ startPick([]); if(!S.pick) return; }
  S.kb = {...plan.kb, base};
  S.pick = new Set([...base, ...stackAt(b.id, S.page, slot).map(c => c.id)]);
  S.pickConfirm = false; renderMain();
  $(`#main .pocket[data-slot="${slot}"]`)?.focus();
}
/* a keyboard shortcut (public/keys.js) on the cards in view; true when it did something, so the key is used up */
function keyShortcut(k, e){
  if(k==="find"){ e.preventDefault(); openFind("any"); return true; }
  if(k==="pocket") return pocketKey(e);
  const K = window.BinderKeys;
  if(k!=="extend"){
    const t = K.target(S.pick?.size ? [...S.pick] : null, S.sel && S.sel!=="__new" && selCard() ? S.sel : null);
    if(!t) return false;
    const ids = t.ids;
    e.preventDefault();
    if(!mayEdit()) return true; // before an open card is closed
    if(k==="duplicate"){ if(t.picking) duplicatePicked(); else duplicateCard(); }
    else if(k==="status"){ if(t.picking) statusModal(ids); else statusHold(ids); }
    else if(k==="owner"){ if(!t.picking){ if(!discardOk()) return true; closeDrawer(); } ownerModal(ids); }
    return true;
  }
  const b = curBinder();
  if(!K.canExtend({view:S.view, hasBinder:!!b, isCase:isCase(b), special:isSpecial(S.binderId), swap:!!S.swap, mode:S.mode})) return false;
  const n = pocketsOf(b), cols = POCKETS[n].cols;
  const filled = []; for(let s=1;s<=n;s++) if(stackAt(b.id, S.page, s).length) filled.push(s);
  const focused = document.activeElement?.closest?.("#main .pocket[data-slot]"), selC = S.sel && S.sel!=="__new" ? selCard() : null;
  const plan = K.extend({key:e.key, filled, cols, bid:b.id, page:S.page, kb:S.kb, picking:!!S.pick, focused:focused ? +focused.dataset.slot : null,
    open:selC && selC.binderId===b.id && selC.page===S.page && filled.includes(selC.slot) ? selC.slot : null});
  if(!filled.length) return false;
  e.preventDefault();
  if(!plan) return true;
  const more = !!(S.kb && S.pick && S.kb.bid===b.id && S.kb.page===S.page), base = more ? S.kb.base : S.pick ? [...S.pick] : [];
  if(plan.start){ startPick([]); if(!S.pick) return true; }
  S.kb = {...plan.kb, base};
  S.pick = new Set([...S.kb.base, ...plan.slots.flatMap(s => stackAt(b.id, S.page, s).map(c => c.id))]);
  S.pickConfirm = false; renderMain();
  $(`#main .pocket[data-slot="${S.kb.cur}"]`)?.focus();
  return true;
}
function updateMoveNote(){
  const n=$("#moveNote"); if(!n) return; const c=selCard(); const bid=$("#m_binder").value;
  if(!bid){ n.textContent="The card stays in your ledger under “Not in a binder”."; return; }
  if(isCase(binderById(bid))){ n.textContent = c.binderId===bid ? "That's where it is now." : "It goes in the display case (no page or pocket)."; return; }
  const slot = +$("#m_slot").value, plan = singleMove(c, bid, Math.max(1,+$("#m_page").value||1), slot), k = plan.others.length, there = plan.others[0]?.name || "Another card";
  n.textContent = plan.kind==="here" ? "That's where it is now."
    : plan.kind==="empty" ? "That pocket is empty."
    : plan.kind==="join" ? `${k===1 ? "A copy" : `${k} copies`} of ${there} ${k===1?"is":"are"} in that pocket. It goes in with ${k===1?"it":"them"}.`
    : plan.kind==="swap" ? `${k>1 ? `${k} copies of ${there} are` : `${there} is`} in that pocket. They'll swap places.`
    : `${there} is in that pocket, and this card is one of several copies. Choose an empty pocket, or use Swap with… to swap the whole pocket.`;
}

/* ---------- the binder list ----------
   Every binder and display case, opened from the binder bar: searched, filtered by owner and sorted
   (public/binderlist.js). Choosing one is a [data-binder] click, as the bar's arrows are. */
/* key: the highlighted row, "group:binderId" */
const BP = {open:false, q:"", owner:null, key:null};
function openBinders(){
  if(BP.open) return;
  BP.open = true; BP.q = ""; BP.owner = null; BP.key = null;
  $("#binderRoot").innerHTML = `<div class="find bp" data-bp="backdrop">
    <div class="find-card" role="dialog" aria-modal="true" aria-label="Binders" tabindex="-1">
      <div class="find-bar">
        <label class="search"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="bpQ" type="search" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" aria-label="Find a binder" aria-describedby="bpNote" aria-controls="bpList"></label>
        <button type="button" class="btn ghost" data-bp="close">Close</button>
      </div>
      <div class="bp-tools">
        <div class="bp-owners" id="bpOwners" role="group" aria-label="Owner" hidden></div>
        <label class="bp-sort">Sort <select id="bpSort">${opt(window.BinderList.SORTS, S.binderSort)}</select></label>
        <button type="button" class="btn sm" id="bpNew" data-bp="new" hidden>+ New binder</button>
      </div>
      <p class="find-note hint" id="bpNote" aria-live="polite"></p>
      <div class="bp-list" id="bpList"></div>
    </div></div>`;
  document.documentElement.style.overflow = "hidden";
  $("#btnBinders")?.setAttribute("aria-expanded", "true");
  BACK_BINDERS.sync(true);
  bpRender();
  // Not on a touch screen: the keyboard would cover the list.
  const fine = window.matchMedia && matchMedia("(pointer: fine)").matches;
  $(fine ? "#bpQ" : "#binderRoot .find-card").focus({preventScroll:true});
  $("#bpList [aria-current]")?.scrollIntoView({block:"nearest"});
}
function closeBinders(restoreFocus=true){
  if(!BP.open) return;
  BP.open = false; $("#binderRoot").innerHTML = ""; document.documentElement.style.overflow = "";
  BACK_BINDERS.sync(false);
  const b = $("#btnBinders");
  b?.setAttribute("aria-expanded", "false");
  if(restoreFocus) b?.focus({preventScroll:true});
}
/* Redraws the owners, the note and the rows (never the search box), keeping the focus and the scroll. */
function bpRender(){
  if(!BP.open) return;
  const BL = window.BinderList, root = $("#binderRoot"), list = $("#bpList");
  const had = root.contains(document.activeElement) ? document.activeElement.id : "";
  const all = sortedBinders(), stats = binderStats(), edit = canEdit(), open = curBinder()?.id;
  const owners = BL.owners(all);
  if(owners.length < 2 || !owners.includes(BP.owner)) BP.owner = null;
  const who = (o, label) => `<button type="button" class="btn sm" id="bpo_${o===null?"all":"_"+esc(o)}" data-bp="owner"${o===null?"":` data-owner="${esc(o)}"`} aria-pressed="${BP.owner===o}">${esc(label)}</button>`;
  $("#bpOwners").hidden = owners.length < 2;
  $("#bpOwners").innerHTML = owners.length < 2 ? "" : who(null, "All") + owners.filter(Boolean).map(o => who(o, o)).join("") + (owners.includes("") ? who("", "Not set") : "");
  $("#bpNew").hidden = !edit;
  const gs = BL.groups(all, {query:BP.q, owner:BP.owner, sort:S.binderSort, stats, recent:S.recentBinders, current:open});
  const keys = gs.flatMap(g => g.items.map(b => `${g.key}:${b.id}`));
  BP.key = BL.highlighted(keys, {key:BP.key, query:BP.q, current:open});
  const note = !all.length ? "No binders yet." : gs.length ? "" : `No binder matches “${BP.q.trim()}”.`;
  if($("#bpNote").textContent !== note) $("#bpNote").textContent = note;
  const row = (g, b) => {
    const key = `${g.key}:${b.id}`, st = stats.get(b.id) || {n:0, owned:0, ph:0, value:0, pages:1};
    const meta = [`${st.n} card${st.n===1?"":"s"}`, isCase(b) ? "" : `${st.pages} page${st.pages===1?"":"s"}`,
      st.ph ? `${st.owned} of ${st.owned+st.ph} owned` : "", b.owner || "", b.hiddenFromGuests ? "Hidden from guests" : ""].filter(Boolean).join(" · ");
    return `<li class="bp-row${key===BP.key?" cur":""}" data-key="${esc(key)}"><button type="button" class="bp-main" id="bpr_${esc(key)}" ${b.id===open?`data-bp="close" aria-current="true"`:`data-binder="${esc(b.id)}"`}>${binderSwatch(b)}<span class="bp-txt"><b>${esc(b.name)}</b><span class="hint">${esc(meta)}</span></span>${st.value?`<span class="bp-val">${money(st.value)}</span>`:""}</button>${edit?`<button type="button" class="btn sm ghost" id="bpe_${esc(key)}" data-bp="edit" data-id="${esc(b.id)}" aria-label="Edit ${esc(b.name)}">Edit</button>`:""}</li>`;
  };
  const top = list.scrollTop;
  list.innerHTML = gs.map(g => `<section><h3>${g.label} <span class="count">${g.items.length}</span></h3><ul aria-label="${g.label}">${g.items.map(b => row(g, b)).join("")}</ul></section>`).join("");
  list.scrollTop = top;
  if(had && !root.contains(document.activeElement)) (document.getElementById(had) || $("#binderRoot .find-card")).focus({preventScroll:true});
}
function bpKey(e){
  if(e.key==="Escape"){ e.preventDefault(); return closeBinders(); }
  if(e.key==="Tab"){
    const f = [...$("#binderRoot .find-card").querySelectorAll("button,input,select")].filter(x => x.offsetParent);
    const i = f.indexOf(document.activeElement);
    if(e.shiftKey ? i<=0 : i<0 || i===f.length-1){ e.preventDefault(); f[e.shiftKey ? f.length-1 : 0]?.focus(); }
    return;
  }
  // In the search box and on a row's buttons; the Sort select keeps its own arrows.
  const on = e.target.closest?.(".bp-row");
  if((!on && e.target.id!=="bpQ") || e.isComposing) return;
  const rows = [...$("#bpList").querySelectorAll(".bp-row")];
  if(e.key==="ArrowDown" || e.key==="ArrowUp"){
    if(!rows.length) return;
    e.preventDefault();
    bpCur(window.BinderList.step(rows.map(r => r.dataset.key), on ? on.dataset.key : BP.key, e.key==="ArrowDown" ? 1 : -1));
    const to = rows.find(r => r.dataset.key===BP.key);
    if(on) to.querySelector(".bp-main").focus({preventScroll:true});
    to.scrollIntoView({block:"nearest"});
  } else if(e.key==="Enter" && !on){ e.preventDefault(); rows.find(r => r.dataset.key===BP.key)?.querySelector(".bp-main").click(); } // a focused button clicks itself
}
function bpCur(key){
  BP.key = key;
  $("#bpList").querySelectorAll(".bp-row").forEach(r => r.classList.toggle("cur", r.dataset.key===key));
}
$("#binderRoot").addEventListener("focusin", e => { const r = e.target.closest(".bp-row"); if(r) bpCur(r.dataset.key); });
$("#binderRoot").addEventListener("click", e => {
  const a = e.target.closest("[data-bp]"); if(!a) return;
  const k = a.dataset.bp;
  if(k==="backdrop"){ if(e.target===a) closeBinders(); return; }
  if(k==="close") return closeBinders();
  if(k==="owner"){ BP.owner = a.dataset.owner ?? null; BP.key = null; return bpRender(); }
  if(k==="edit"){ closeBinders(); return binderModal(a.dataset.id); }
  if(k==="new"){ closeBinders(); newBinder(); }
});
$("#binderRoot").addEventListener("input", e => {
  if(e.target.id!=="bpQ") return;
  BP.q = e.target.value; BP.key = null; bpRender(); $("#bpList").scrollTop = 0;
});
$("#binderRoot").addEventListener("change", e => {
  if(e.target.id!=="bpSort") return;
  S.binderSort = e.target.value; store.set("binderSort", S.binderSort); BP.key = null; renderTabs();
});

/* ---------- find a card ---------- */
/* Find (button, "/" or Ctrl+K, the last two on Any card): type a Pokémon name, set, set code or number; each match can be shown where
   it sits (binder page, Not in a binder, or Sales) or opened full screen. Matching is in search.js. */
/* mode "mine": your cards (search.js); "any": any card, from the card database (Any card, below) */
const FIND = {open:false, q:"", res:[], i:0, back:null, mode:"mine", any:{q:null, busy:false, error:"", more:false, seq:0, t:0}, look:null, scanned:null};
const FOUND_MS = 6000;
const reduceMotion = () => !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
const isTyping = t => !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
function whereIs(c){
  const b = binderById(c.binderId);
  if(b) return {kind:"binder", label:isCase(b) ? `${b.name} (display case)` : locText(c), act:isCase(b) ? "Show in case" : "Show in binder"};
  if(W.onWatchlist(c)) return {kind:"watch", label:"On your watchlist", act:"Show in watchlist"};
  if(saleInfo(c) && !looseCards().some(x=>x.id===c.id)) return {kind:"sales", label:"Sold", act:"Show in sales"};
  return {kind:"loose", label:"Not in a binder", act:"Show in list"};
}
function openFind(mode){
  if(FIND.open){ $("#findQ")?.focus(); return; }
  if(mode && mode!==FIND.mode){ FIND.mode = mode; FIND.look = null; FIND.i = 0; FIND.res = []; FIND.any.q = null; }
  FIND.open = true; FIND.back = document.activeElement;
  $("#findRoot").innerHTML = `<div class="find" data-find="backdrop">
    <div class="find-card" role="dialog" aria-modal="true" aria-label="Find a card">
      <div class="find-bar">
        <label class="search"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="findQ" type="search" value="${esc(FIND.q)}" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" aria-label="Find a card" aria-describedby="findNote" aria-controls="findList"></label>
        <button type="button" class="btn sm" data-find="scan" title="Scan a card with the camera" aria-label="Scan a card"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8a2 2 0 0 1 2-2h2l1.5-2h7L17 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.5"/></svg> Scan</button>
        <button type="button" class="btn ghost" data-find="close">Close</button>
      </div>
      <div class="find-modes"><div class="seg" role="group" aria-label="Look in">
        <button type="button" data-find="mode" data-mode="mine" title="The cards in your ledger">Your cards</button>
        <button type="button" data-find="mode" data-mode="any" title="Any Pokémon card, from the card database: its picture and today's prices, without adding it">Any card</button>
      </div>${findLangHTML("find")}</div>
      <div class="find-scan" id="findScan" hidden></div>
      <p class="find-note hint" id="findNote" aria-live="polite"></p>
      <ul class="find-list" id="findList" aria-label="Matching cards"></ul>
      <div class="find-look" id="findLook" hidden></div>
    </div></div>`;
  document.documentElement.style.overflow = "hidden";
  findRun();
  const q = $("#findQ"); q.focus(); q.select();
}
function closeFind(restoreFocus=true){
  if(!FIND.open) return;
  scanEnd(); FIND.scanned = null;
  FIND.open = false; FIND.look = null; clearTimeout(FIND.any.t); FIND.any.seq++; FIND.any.busy = false; $("#findRoot").innerHTML = ""; document.documentElement.style.overflow = "";
  const b = FIND.back; FIND.back = null;
  if(restoreFocus && b && document.contains(b)) try{ b.focus({preventScroll:true}); }catch(_){}
}
function findRun(){
  if(FIND.mode==="any") return anyRun();
  FIND.res = window.BinderSearch ? window.BinderSearch.search(S.cards.slice().sort(window.BinderStack.order), FIND.q, {limit:50, order:SORTS.loc, same:sameCopy}) : [];
  FIND.i = 0; findRender();
}
function findRender(){
  const list = $("#findList"), note = $("#findNote"); if(!list) return;
  document.querySelectorAll("#findRoot [data-mode]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.mode===FIND.mode)));
  const fl = document.querySelector("#findRoot [data-flang-in=find]"); if(fl) fl.hidden = FIND.mode!=="any";
  $("#findQ").placeholder = FIND.mode==="any" ? "Any card: name, set or number" : "Name, set, set code, number or illustrator";
  list.setAttribute("aria-label", FIND.mode==="any" ? "Cards in the card database" : "Matching cards");
  // Scan a card's panel is built once (scanOpen) and only shown or hidden here: re-rendering it would detach the camera's video.
  const scanning = SCAN.open; $("#findScan").hidden = !scanning;
  list.hidden = !!FIND.look || scanning; note.hidden = !!FIND.look || scanning; $("#findLook").hidden = !FIND.look || scanning;
  if(scanning) return scanSync();
  if(FIND.look) return lookRender();
  if(FIND.mode==="any") return anyRender();
  const q = FIND.q.trim(), n = FIND.res.length;
  const keys = window.matchMedia && matchMedia("(pointer: fine)").matches ? " · Enter shows it, Shift+Enter opens it full screen" : "";
  note.textContent = !q ? (S.cards.length ? `Type a Pokémon name, a set (Base Set), a set code (PBS), a number (7/15) or an illustrator (Arita). ${S.cards.length} cards to look through.` : "No cards yet.")
    : !n ? `No card matches “${q}”. Try fewer words, a set code like PBS, or a number like 7/15.`
    : `${n===50?"The best 50 matches":`${n} match${n===1?"":"es"}`}${keys}`;
  list.innerHTML = FIND.res.map(({card:c, copies}, k) => {
    const w = whereIs(c), pic = shown(c);
    const st = c.status && c.status!=="binder" && c.status!=="sold" ? ` · ${(STATUSES.find(x=>x[0]===c.status)||[,""])[1]}` : "";
    const meta = [c.set, [c.setCode, c.number].filter(Boolean).join(" ")].filter(Boolean).join(" · ") || "No set yet";
    return `<li class="find-item" id="fi${k}" data-fi="${k}">
      <button type="button" class="find-main" data-find="show" data-fi="${k}" aria-label="${esc(`${c.name||"Unnamed card"}, ${meta}, ${w.label}${copiesNote(copies)}. ${w.act}`)}">
        ${pic?`<img class="thumb" src="${imgURL(pic)}" alt="" loading="lazy">`:`<span class="thumb"></span>`}
        <span class="find-txt"><b>${esc(c.name||"Unnamed card")}</b><span class="mono">${esc(meta)}</span><span class="find-loc">${esc(w.label + st + copiesNote(copies))}</span></span>
      </button>
      <span class="find-acts"><button type="button" class="btn sm" data-find="show" data-fi="${k}">${esc(w.act)}</button><button type="button" class="btn sm" data-find="full" data-fi="${k}" ${pic?"":`disabled title="No picture of this card yet"`}>Full screen</button></span>
    </li>`;
  }).join("") + (q ? `<li class="find-other"><button type="button" class="btn sm" data-find="mode" data-mode="any">${n ? "Not one of yours? " : ""}Look up “${esc(q)}” in any card</button></li>` : "");
  findSync();
}
function findSync(){
  document.querySelectorAll("#findList .find-item").forEach((li,k) => li.classList.toggle("cur", k===FIND.i));
  const cur = document.getElementById("fi"+FIND.i); if(cur) cur.scrollIntoView({block:"nearest"});
}
function findAct(kind, k){
  const r = FIND.res[k]; if(!r) return;
  const c = S.cards.find(x=>x.id===r.card.id) || r.card;
  if(kind==="full" && shown(c)){
    const list = FIND.res.map(x=>S.cards.find(y=>y.id===x.card.id) || x.card).filter(x=>shown(x));
    closeFind(false); return openViewer(c.id, list);
  }
  if(unsaved()) return toast("Save or discard the card you're editing first.");
  closeFind(false);
  if(kind==="full") toast("No picture of this card yet, so here it is instead.");
  showCard(c.id);
}
/* Take the person to a card: its binder and page (or the list it's in), scrolled to and highlighted. */
function showCard(id){
  const c = S.cards.find(x=>x.id===id); if(!c) return toast("That card isn't in the ledger any more.");
  if(unsaved()) return toast("Save or discard the card you're editing first.");
  S.pick = null; S.pickConfirm = false;
  S.pricePick = null; S.pickRes = null; S.sel = null; S.draft = null; S.editPrice = null; S.confirm = null;
  const w = whereIs(c);
  if(w.kind==="binder"){ S.binderId = c.binderId; S.view = "pages"; S.page = c.page || 1; }
  else if(w.kind==="loose"){ S.binderId = "__loose"; S.view = "list"; S.scope = "binder"; S.q = ""; }
  else if(w.kind==="watch") S.binderId = "__watch";
  else S.binderId = "__sales";
  S.found = {id:c.id, until:Date.now()+FOUND_MS};
  closeViews(); if(TB.open) closeTable();
  persistNav(); render();
  const sel = CSS.escape(c.id), el = $(`#main [data-card="${sel}"], #main [data-stack~="${sel}"], #main [data-sale="${sel}"]`);
  if(el){ el.scrollIntoView({block:"center", behavior: reduceMotion() ? "auto" : "smooth"}); try{ el.focus({preventScroll:true}); }catch(_){} }
  clearTimeout(S._foundT);
  S._foundT = setTimeout(() => { S.found = null; document.querySelectorAll("#main .found").forEach(x=>x.classList.remove("found")); }, FOUND_MS);
  toast(`${c.name||"Card"}: ${w.label}`);
}
function findKey(e){
  if(e.key==="Escape"){ e.preventDefault(); if(SCAN.open) return scanClose(); return FIND.look ? lookBack() : closeFind(); }
  if(e.target.id!=="findQ") return;
  const n = FIND.res.length;
  if(e.key==="ArrowDown" || e.key==="ArrowUp"){ if(!n || FIND.look) return; e.preventDefault(); FIND.i = (FIND.i + (e.key==="ArrowDown" ? 1 : -1) + n) % n; return findSync(); }
  if(e.key==="Enter"){
    e.preventDefault();
    if(FIND.mode==="any"){ if(FIND.any.q!==FIND.q.trim() || FIND.any.busy){ clearTimeout(FIND.any.t); return anySearch(); } if(n) lookOpen(FIND.i); return; }
    if(n) findAct(e.shiftKey ? "full" : "show", FIND.i);
  }
}

/* ---------- any card ---------- */
/* Find a card → Any card: any card from the card database (TCGdex), found by name, set and number on
   the server (src/application/catalog/search-any-card.ts); choosing one shows its picture and details at once (/details), and today's prices for each printing,
   worked out as the daily update would, fill in a moment later. Nothing is saved until Add: with a binder open, Add to <binder> puts the card in its next empty pocket;
   otherwise Add to a binder opens the new card form filled in. */
function findMode(mode){
  const scanning = SCAN.open; if(scanning) scanClose(false);
  if(mode===FIND.mode && !FIND.look && !scanning) return;
  FIND.mode = mode; FIND.look = null; FIND.i = 0; FIND.res = [];
  // A search still on its way is for the other mode: it's dropped.
  clearTimeout(FIND.any.t); FIND.any.seq++; FIND.any.busy = false;
  if(mode==="any") FIND.any.q = null;
  findRun(); $("#findQ")?.focus();
}
function anyRun(){
  // A search still on its way is for earlier text: it's dropped.
  clearTimeout(FIND.any.t); FIND.any.seq++;
  FIND.look = null;
  if(!FIND.q.trim()){ FIND.any = {...FIND.any, q:"", busy:false, error:"", more:false}; FIND.res = []; return findRender(); }
  FIND.any.busy = true; findRender();
  FIND.any.t = setTimeout(anySearch, 350);
}
async function anySearch(){
  const q = FIND.q.trim(), seq = ++FIND.any.seq;
  if(!q) return;
  if(FIND.scanned?.partial) FIND.scanned = null;
  FIND.any.busy = true; findRender();
  try{
    const r = await window.ledgerApi.call("GET", "api/lookup/search?q=" + encodeURIComponent(q) + "&lang=" + FL.v);
    if(seq!==FIND.any.seq || !FIND.open || FIND.mode!=="any") return;
    FIND.any = {...FIND.any, q, busy:false, error:"", more:!!r.more}; FIND.res = r.hits || []; FIND.i = 0;
  }catch(err){
    if(seq!==FIND.any.seq || !FIND.open || FIND.mode!=="any") return;
    FIND.any = {...FIND.any, q, busy:false, error: err.message || "The card database didn't answer.", more:false}; FIND.res = [];
  }
  findRender();
}
const cardNo = window.BinderLookup.cardNo;
function anyRender(){
  const list = $("#findList"), note = $("#findNote"), q = FIND.q.trim(), n = FIND.res.length, a = FIND.any, sc = FIND.scanned;
  const special = window.BinderScan.scanNote(sc);
  if(special !== null){ note.classList.remove("err"); list.innerHTML = ""; note.textContent = special; return; }
  note.classList.toggle("err", !!a.error && !a.busy);
  const text = !q ? "Look up any Pokémon card, yours or not: type its name, and its set or number to narrow it (charizard base set 4, pikachu 58/102)" + (FL.v==="ja" ? "" : ", or the set code and number printed on the card (SCR 141)") + ". You'll see its picture and today's prices; nothing is added to your ledger."
    : a.busy && !n ? "Looking it up…"
    : a.error ? a.error
    : !n ? `No ${FL.v==="ja" ? "Japanese " : ""}card named “${q}” in ${FL.v==="ja" ? "TCGplayer's Japanese catalog" : "the card database"}. Check the spelling, or try just the Pokémon's name.`
    : `${a.more ? `The first ${n} cards` : `${n} card${n===1?"":"s"}`}${a.busy ? " · looking up…" : ""}. Choose one for its prices.`;
  // A scanned card: what was read comes first, and what to do when nothing matches it.
  note.textContent = !sc ? text : `${window.BinderScan.readLead(sc)}: ${sc.read}. ` + (!n && !a.busy && !a.error
    ? `No card with that number. If a digit is wrong, fix it in the box.${sc.lang && sc.lang!==FL.v ? ` It looks like a ${sc.lang==="ja" ? "Japanese" : "English"} card: try that language above.` : ""}`
    : text);
  list.innerHTML = FIND.res.map((c, k) => `<li class="find-item" id="fi${k}" data-fi="${k}">
      <button type="button" class="find-main" data-find="look" data-fi="${k}" aria-label="${esc(`${c.name}, ${c.set} ${cardNo(c)}. Show its prices`)}">
        ${c.thumb?`<img class="thumb" src="${esc(c.thumb)}" alt="" loading="lazy">`:`<span class="thumb"></span>`}
        <span class="find-txt"><b>${esc(c.name)}</b><span class="mono">${esc(`${c.set} · ${cardNo(c)}`)}</span></span>
      </button>
      <span class="find-acts"><button type="button" class="btn sm" data-find="look" data-fi="${k}">Prices</button></span>
    </li>`).join("");
  findSync();
}
async function lookOpen(k){
  const hit = FIND.res[k]; if(!hit) return;
  FIND.i = k;
  const look = FIND.look = {id:hit.id, hit, card:null, priced:false, picked:false, pi:0, error:"", priceError:"", scanned:!!FIND.scanned && !FIND.scanned.partial};
  findRender(); $("#findLook [data-find=back]")?.focus();
  // The prices are worked out meanwhile; the details come first.
  void lookPrices(look);
  try{
    const d = await window.ledgerApi.call("GET", "api/lookup/cards/" + encodeURIComponent(hit.id) + "/details");
    if(FIND.look===look && !look.card) look.card = d;
  }catch(err){
    if(FIND.look===look) look.error = err.message || "The card database didn't answer.";
  }
  lookRefresh(look);
}
async function lookPrices(look){
  look.priceError = "";
  try{
    // The whole card with its prices (src/application/catalog/show-any-card.ts); it replaces the details when it arrives.
    const card = await window.ledgerApi.call("GET", "api/lookup/cards/" + encodeURIComponent(look.id));
    if(FIND.look!==look) return;
    look.card = card; look.priced = true;
    look.pi = window.BinderLookup.printingAfterPrices(card.printings, look.pi, look.picked);
  }catch(err){
    if(FIND.look!==look) return;
    look.priceError = err.message || "The card database didn't answer.";
  }
  lookRefresh(look);
}
function lookRefresh(look){
  if(FIND.look!==look) return;
  if(window.BinderLookup.shouldHold(document.activeElement?.id, look.held)){ look.held = true; return; }
  const ae = document.activeElement, back = ae?.dataset?.find==="back", keep = ae?.dataset?.find==="watch" || ae?.dataset?.find==="watchsave" || ae?.dataset?.find==="watchcancel" ? ae.dataset.find : "";
  // A Watch threshold being typed survives an answer arriving: its text, focus and caret.
  const buy = ae?.id==="lw_buy" ? {v:ae.value, s:ae.selectionStart, e:ae.selectionEnd} : null;
  const typed = !buy && $("#lw_buy") ? $("#lw_buy").value : "";
  findRender();
  if(back) $("#findLook [data-find=back]")?.focus();
  if(keep) $(`#findLook [data-find=${keep}]`)?.focus();
  const inp = $("#lw_buy");
  if(inp && (buy || typed)){
    inp.value = buy ? buy.v : typed;
    if(buy){ inp.focus(); try{ inp.setSelectionRange(buy.s, buy.e); }catch{} }
  }
}
function lookBack(){
  FIND.look = null; findRender();
  const q = $("#findQ"); q?.focus(); findSync();
}
function lookRender(){
  const L = FIND.look, box = $("#findLook"), c = L.card, h = L.hit;
  const head = `<div class="look-top"><button type="button" class="btn ghost sm" data-find="back">← ${esc(FIND.res.length>1 ? "All results" : "Back")}</button><span class="hint">Nothing here is added to your ledger.</span></div>`;
  const priced = L.priced;
  if(!c){
    const fail = !!L.error; // the details failed: say so now, without waiting for the prices
    box.innerHTML = head + `<div class="look-main"><div class="look-pic">${h.thumb?`<img src="${esc(h.thumb)}" alt="">`:""}</div><div class="look-info"><h3>${esc(h.name)}</h3><p class="mono">${esc(`${h.set} · ${cardNo(h)}`)}</p>
      <p class="hint${fail?" err":""}" role="status">${esc(fail ? L.error : "Getting the card…")}</p>${fail?`<button type="button" class="btn sm" data-find="look" data-fi="${FIND.i}">Try again</button>`:""}</div></div>`;
    return;
  }
  const p = c.printings[L.pi] || c.printings[0];
  const lb = lookBinder(), tb = lookTarget(L);
  const addBtn = tb ? `<button type="button" class="btn primary sm look-add" data-find="add" title="${esc(isCase(tb) ? `Adds it to ${tb.name}` : `Adds it to the next empty pocket of ${tb.name}`)}"${L.adding?" disabled":""}>+ Add to ${esc(tb.name)}</button>` : `<button type="button" class="btn primary sm" data-find="add">+ Add to a binder</button>`;
  const addPick = S.binders.length ? `<span class="look-addto"><label for="lk_bin" class="sr-only">Binder to add it to</label><select id="lk_bin"${L.adding?" disabled":""}>${lb?"":`<option value=""${tb?"":" selected"}>New card form</option>`}${sortedBinders().map(b=>binderOpt(b, tb?.id)).join("")}</select>${addBtn}</span>` : addBtn;
  const srcs = x => [x.tcgplayer && `TCGplayer ${money(x.tcgplayer.usd,"USD")}`, x.pricecharting && x.pricecharting.usd!=null && `PriceCharting ${money(x.pricecharting.usd,"USD")}`].filter(Boolean).join(" · ") || "No prices";
  const meta = [c.set, c.setCode, cardNo(c)].filter(Boolean).join(" · ");
  const about = [c.rarity, c.artist && `Illus. ${c.artist}`, c.released && `Released ${dLabel(c.released)}`].filter(Boolean).join(" · ");
  const links = [p?.tcgplayer?.url && `<a href="${esc(p.tcgplayer.url)}" target="_blank" rel="noopener noreferrer">TCGplayer</a>`, p?.pricecharting && `<a href="${esc(p.pricecharting.url)}" target="_blank" rel="noopener noreferrer">PriceCharting</a>`, `<a href="${esc(window.BinderGoogle.priceUrl({name:c.name, set:c.set, number:cardNo(c), variant:p?.variant}))}" target="_blank" rel="noopener noreferrer">Google</a>`].filter(Boolean).join("");
  box.innerHTML = head + `<div class="look-main">
      <div class="look-pic">${c.image?`<img src="${esc(c.image)}" alt="${esc(c.name)}">`:`<span class="hint">No picture</span>`}</div>
      <div class="look-info">
        <h3>${esc(c.name)}</h3>
        <p class="mono">${esc(meta)}</p>
        ${about?`<p class="hint">${esc(about)}</p>`:""}
        ${priced ? `<div class="look-price"><span class="hint">Worth today${c.printings.length>1?` · ${esc(p.label)}`:""}</span><b>${p?.price ? money(p.price.cad) : "No price"}</b>${p?.price?`<span class="hint">${esc(p.price.summary)}</span>`:""}</div>`
          : `<div class="look-price">${L.priceError ? `<span class="hint err" role="status">${esc(`Couldn't get today's prices: ${L.priceError}`)}</span><button type="button" class="btn sm" data-find="lookprices">Try again</button>` : `<span class="hint" role="status">Getting today's prices…</span>`}</div>`}
        ${p?.leftOut?`<p class="hint">TCGplayer's price isn't counted: ${esc(p.leftOut)}.</p>`:""}
        ${L.scanned && c.printings.length>1 ? `<p class="hint">A photo can't tell holo from reverse holo: tap your printing below before adding.</p>` : ""}
        <div class="look-acts">${canEdit()?`${addPick}<button type="button" class="btn sm" data-find="watch" aria-expanded="${!!L.watch}">Watch price</button>`:""}<span class="look-links">${links}</span></div>
        ${L.watch && canEdit() ? `<div class="look-watch"><label for="lw_buy">Email me when it's at or below (CAD)</label><span class="look-watchrow"><input id="lw_buy" class="mono" inputmode="decimal" autocomplete="off" placeholder="${p?.price ? `now ${esc(money(p.price.cad))}` : "e.g. 5.00"}"><button type="button" class="btn sm primary" data-find="watchsave">Watch</button><button type="button" class="btn sm ghost" data-find="watchcancel">Cancel</button></span><span class="hint">${c.printings.length>1?`The ${esc(p.label)} printing goes`:"It goes"} on your Watchlist, not in a binder, and gets a price every day.</span></div>` : ""}
      </div>
    </div>
    ${c.printings.length>1?`<h4 class="look-h">Printings</h4><div class="look-prs" role="group" aria-label="Printings">${c.printings.map((x,i)=>`<button type="button" class="look-pr" data-find="pr" data-pi="${i}" aria-pressed="${i===L.pi}"><span class="lab">${esc(x.label[0].toUpperCase()+x.label.slice(1))}</span><b>${priced ? (x.price?money(x.price.cad):"—") : "…"}</b>${priced ? `<span class="src">${esc(srcs(x))}</span>` : ""}</button>`).join("")}</div>`
      : priced ? `<p class="hint look-src">${esc(srcs(p||{}))}</p>` : ""}
    ${priced && p?.pricecharting?.grades?.length?`<h4 class="look-h">Graded (PriceCharting)</h4><div class="look-grades">${p.pricecharting.grades.map(g=>`<span><span class="hint">${esc(g.label)}</span> <b>${money(g.cad)}</b></span>`).join("")}</div>`:""}
    ${(c.notes || []).map(t=>`<p class="hint">${esc(t)}</p>`).join("")}
    ${priced && c.rates ? `<p class="hint">In CAD at US$1 = ${money(c.rates.usd)}, the rate the last price update used.</p>` : ""}`;
}
/* The binder Add puts the card in: the one open, unless Pricing or the Selling view is on top of it. */
const lookBinder = () => window.BinderLookup.addTarget(S.binders, S.binderId, PV.open || SV.open);
/* The binder Add uses for this card: the one chosen in the chooser, else the default above. */
const lookTarget = L => window.BinderLookup.addTo(S.binders, S.binderId, PV.open || SV.open, L?.addTo);
async function lookAdd(){
  const look = FIND.look, c = look?.card; if(!c || !canEdit()) return;
  const p = c.printings[look.pi];
  const wasHeld = look.held; look.held = false;
  if(unsaved()){ if(wasHeld) lookRefresh(look); return toast("Save or discard the card you're editing first."); }
  const b = lookTarget(look);
  if(!b){
    closeFind(false);
    openNew();
    if(S.sel!=="__new" || !S.draft) return;
    S.draft = {...S.draft, ...window.BinderLookup.draftFields(c, p), language:window.BinderLanguage.label(c.id)};
    renderDrawer(true);
    return;
  }
  if(look.adding) return;
  look.adding = true; findRender();
  const spot = firstFree(b.id) || {page:null, slot:null}, id = rid();
  const ok = await guard(() => S.db.collection("cards").doc(id).set(window.BinderLookup.binderCard(c, p, {binderId:b.id, page:spot.page, slot:spot.slot}, newCardOwner(b.id), nowISO(), window.BinderLanguage.label(c.id))));
  if(!ok){ look.adding = false; if(FIND.look===look) findRender(); return; }
  closeFind(false);
  showCard(id);
  toast(`Added ${c.name} to ${locText(S.cards.find(x=>x.id===id) || {binderId:b.id, page:spot.page, slot:spot.slot})}. Looking up its price and picture…`, {label:"Edit", run:() => openCard(id)});
}
$("#findRoot").addEventListener("click", e => {
  e.stopPropagation();
  const hl = FIND.look;
  if(hl?.held && !window.BinderLookup.keepOnClick(holdKindOf(e.target.closest("[data-find], #lk_bin") || e.target))){ hl.held = false; setTimeout(() => lookRefresh(hl), 0); }
  const a = e.target.closest("[data-find]"); if(!a) return;
  const k = a.dataset.find;
  if(k==="backdrop"){ if(e.target===a) closeFind(); return; }
  if(k==="close") return closeFind();
  if(k==="scan") return scanOpen();
  if(k==="scanread") return void scanCapture();
  if(k==="scanclose") return scanClose();
  if(k==="show" || k==="full") return findAct(k, +a.dataset.fi);
  if(k==="mode") return findMode(a.dataset.mode);
  if(k==="lang") return setFindLang(a.dataset.flang);
  if(k==="look") return lookOpen(+a.dataset.fi);
  if(k==="back") return lookBack();
  if(k==="lookprices"){ if(FIND.look && !FIND.look.priced){ FIND.look.priceError = ""; void lookPrices(FIND.look); findRender(); } return; }
  if(k==="pr"){ if(FIND.look){ FIND.look.pi = +a.dataset.pi; FIND.look.picked = true; findRender(); $(`#findLook [data-pi="${a.dataset.pi}"]`)?.focus(); } return; }
  if(k==="add") return lookAdd();
  if(k==="watch" || k==="watchcancel"){ if(FIND.look){ FIND.look.watch = k==="watch" && !FIND.look.watch; findRender(); if(FIND.look.watch) $("#lw_buy")?.focus(); else $("#findLook [data-find=watch]")?.focus(); } return; }
  if(k==="watchsave") return void lookWatch();
});
/* ---------- scan a card ---------- */
/* Find a card → Scan: the camera (or a photo) shows a card. When Claude reading is on for this person (an editor, with an
   Anthropic key saved and readings left today) the whole card's photo, one JPEG at most 1568px across, goes to this server once
   per scan, which asks Claude (api/lookup/photo-reader) and keeps nothing; the panel stays open saying "Reading with Claude…".
   When Claude is off, used up, can't be reached, is too slow or reads nothing searchable, the card reader (Tesseract.js, vendored
   in public/vendor/ocr, see scripts/vendor-ocr.ts) reads the card's bottom strip of the same capture on this device. Its ~7 MB
   is preloaded as Scan opens only when Claude isn't on; otherwise it loads when the phone has to read. public/scan.js turns
   either reading into searches for Any card. The camera is off after reading, on Cancel, when Find a card closes and when the
   page is hidden. The panel is built once: findRender only shows or hides it. */
const SCAN = {open:false, stream:null, busy:false, status:"", lib:null, worker:null, gen:0, base:"", claude:null, label:"", claudeKnown:false, claudeReady:Promise.resolve(), auto:null};
/* Claude reading is on for this person: an editor, a key is saved, and readings are left today. */
const claudeOn = (st=SCAN) => window.BinderScan.claudeState(st.claude, canEdit())==="ready";
/* How long the page waits for Claude before the phone reads instead. */
const CLAUDE_WAIT_MS = 20000;
const SCAN_LINEUP_HAND = "Line the card up inside the outline, with its bottom edge in the highlighted strip, then tap Read card.";
const SCAN_LINEUP_AUTO = "Line the card up inside the outline, with its bottom edge in the highlighted strip. It's read once it's held steady, or tap Read card.";
const BULK_LINEUP_HAND = "Line a card up inside the outline, with its bottom edge in the highlighted strip, then tap Read card. The camera stays on for the next one.";
const BULK_LINEUP_AUTO = "Line a card up inside the outline, with its bottom edge in the highlighted strip. It's read once it's held steady (or tap Read card), and the camera stays on for the next one.";
/* Whether a card is read by itself once it fills the outline: the Auto-capture switch, remembered on this device. */
const autoOn = () => store.get("scanAuto", true) !== false;
const scanLineup = () => autoOn() ? SCAN_LINEUP_AUTO : SCAN_LINEUP_HAND;
const bulkLineup = () => autoOn() ? BULK_LINEUP_AUTO : BULK_LINEUP_HAND;
const scanAutoHTML = () => `<label class="scan-auto"><input type="checkbox" data-scanauto ${autoOn() ? "checked" : ""}> Auto-capture</label>`;
const AUTO_SEEN = "Hold still…";
/* Shows how close the picture is to being taken: the outline lights up and fills along its top edge, and a flash (and a buzz) says it was taken. */
function autoShow(frameEl, viewEl, {seen, progress, flash}){
  if(frameEl){ frameEl.classList.toggle("auto-seen", !!seen); frameEl.style.setProperty("--auto", String(progress || 0)); }
  if(flash && viewEl){
    viewEl.classList.add("auto-flash"); setTimeout(() => viewEl.classList.remove("auto-flash"), 200);
    try{ navigator.vibrate?.(30); }catch(_){}
  }
}
/* Watches the camera picture (video()) for a card lined up in the outline (frame()) and calls fire() when it has been held steady.
   live() says whether the scanner still wants it (else it stops), paused() whether to wait, onPhase({seen, progress, flash}) shows it, onSeen(seen) hears only when a card appears or leaves.
   Returns {stop, shot}: shot() says a picture was just taken by hand, so the next waits for the outline to clear. */
function autoWatch({video, frame, live, paused, fire, onPhase, onSeen}){
  const AC = window.BinderAutoCapture, BS = window.BinderScan;
  const cv = document.createElement("canvas"); cv.width = AC.SAMPLE.w; cv.height = AC.SAMPLE.h;
  const ctx = cv.getContext("2d", {willReadFrequently:true});
  let state = AC.start(), prev = null, timer = null, stopped = false, idle = false, was = false;
  const phase = p => { onPhase(p); if(p.seen !== was){ was = p.seen; onSeen(p.seen); } };
  const quiet = () => { if(!idle){ idle = true; phase({seen:false, progress:0}); } state = AC.pause(state); prev = null; };
  const tick = () => {
    if(stopped) return;
    try{
      if(!live()){ stop(); return; }
      const v = video(), f = frame();
      if(!v || !f || paused() || document.hidden || !v.videoWidth || !autoOn()) quiet();
      else{
        idle = false;
        const vr = v.getBoundingClientRect(), fr = f.getBoundingClientRect();
        const view = {w:vr.width, h:vr.height}, box = {x:fr.left-vr.left, y:fr.top-vr.top, w:fr.width, h:fr.height};
        const r = BS.cropRect({w:v.videoWidth, h:v.videoHeight}, view, {x:0, y:0, w:view.w, h:view.h}, {top:0, bottom:1});
        ctx.drawImage(v, r.sx, r.sy, r.sw, r.sh, 0, 0, cv.width, cv.height);
        const gray = AC.luma(ctx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height);
        const det = AC.findCard(gray, cv.width, cv.height, AC.outlineIn(view, box, cv.width, cv.height));
        const res = AC.step(state, det, AC.motion(prev, gray));
        state = res.state; prev = gray;
        phase({seen:res.seen, progress:res.progress, flash:res.fire});
        if(res.fire){ fire(); }
      }
    }catch(_){ stop(); return; }
    if(!stopped) timer = setTimeout(tick, AC.OPTS.everyMs);
  };
  const stop = () => { stopped = true; clearTimeout(timer); };
  timer = setTimeout(tick, AC.OPTS.everyMs);
  return {stop, shot(){ state = AC.afterShot(state); prev = null; }};
}
/* Stops the watcher in st, and takes the lit outline away. */
function autoEnd(st, frameSel, viewSel){
  st.auto?.stop(); st.auto = null;
  autoShow(document.querySelector(frameSel), document.querySelector(viewSel), {seen:false, progress:0});
}
/* The Auto-capture switch was changed in a scanner panel (st: SCAN or BULK). */
function autoSwitched(el, st, frameSel, viewSel, lineup, say){
  store.set("scanAuto", el.checked);
  if(!el.checked) autoShow(document.querySelector(frameSel), document.querySelector(viewSel), {seen:false, progress:0});
  if(st.stream){ st.base = lineup(); say(st.base); }
}
const SCAN_NOCAM = "The camera can't open here. Take or choose a photo of the card instead.";
function scanSay(t){ SCAN.status = t; const el = $("#scanStatus"); if(el) el.textContent = t; }
/* Who hears the reader's progress (its first-time loading, and each pass): {say, st} of the scanner that is reading, Find's or Scan cards'. */
let scanSayTo = null;
function scanSync(){
  const r = document.querySelector("#findScan [data-find=scanread]"); if(r) r.disabled = SCAN.busy || !SCAN.stream;
  const f = document.querySelector("#findScan [data-scanfile]"); if(f) f.disabled = SCAN.busy;
}
function scanStop(){
  if(SCAN.stream) SCAN.stream.getTracks().forEach(t => t.stop());
  SCAN.stream = null;
  const v = $("#scanVideo"); if(v) v.srcObject = null;
  scanCamInfoOff(v, $("#scanCamInfo"));
  autoEnd(SCAN, "#scanFrame", "#findScan .scan-view");
}
/* Everything the scan holds is let go: the camera and the reader's worker. */
function scanEnd(){
  SCAN.open = false; SCAN.busy = false; SCAN.gen++;
  scanStop();
  if(scanSayTo?.st===SCAN) scanSayTo = null;
  scanDropWorker();
}
function scanDropWorker(){
  const w = SCAN.worker; SCAN.worker = null;
  if(w) w.then(x => x.terminate(), () => {});
}
function scanClose(focus=true){
  SCAN.open = false; SCAN.busy = false; SCAN.gen++;
  scanStop();
  if(scanSayTo?.st===SCAN) scanSayTo = null;
  if(FIND.open){ findRender(); if(focus) $("#findQ")?.focus(); }
}
function scanOpen(){
  if(SCAN.open || !FIND.open || BULK.open) return;
  const panel = $("#findScan"); if(!panel) return;
  const cam = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.isSecureContext);
  SCAN.open = true; SCAN.busy = false; SCAN.label = ""; const gen = ++SCAN.gen;
  scanSayTo = {say:scanSay, st:SCAN};
  panel.innerHTML = `<div class="scan-view"><video id="scanVideo" playsinline muted autoplay></video><div class="scan-frame" id="scanFrame"><div class="scan-strip"></div></div></div>
    <p class="hint scan-caminfo" id="scanCamInfo" hidden></p>
    <p class="hint" id="scanStatus" aria-live="polite"></p>
    <p class="hint" id="scanClaudeNote" hidden></p>
    <div class="scan-acts"><button type="button" class="btn primary sm" data-find="scanread" disabled>Read card</button>${scanAutoHTML()}<span class="btn sm filebtn"><span id="scanFileText">Choose a photo</span><input data-scanfile type="file" accept="image/*" aria-label="Take or choose a photo of the card"></span><button type="button" class="btn sm ghost" data-find="scanclose">Cancel</button></div>`;
  findRender();
  // The reader starts loading while the card is lined up, unless Claude reads first: then it loads only when the phone has to read.
  const warm = () => scanEngine().then(() => { if(SCAN.open && gen===SCAN.gen && !SCAN.busy) scanSay(SCAN.base); }, scanEngineFailed);
  // Whether Claude reads first: asked once as Scan opens, and only of people who may use it. Any failure leaves Scan as it was.
  // SCAN.claudeReady settles when the answer is in (or failed), so a scan tapped before it waits a moment for it.
  scanCheckClaude(SCAN, () => SCAN.open && gen===SCAN.gen, text => {
    const n = $("#scanClaudeNote"); if(n){ n.textContent = text || ""; n.hidden = !text; }
    if(!claudeOn()) warm();
  });
  if(cam) void scanCamera(gen); else scanNoCamera();
}
function scanNoCamera(){
  const v = document.querySelector("#findScan .scan-view"); if(v) v.hidden = true;
  scanCamInfoOff($("#scanVideo"), $("#scanCamInfo"));
  const r = document.querySelector("#findScan [data-find=scanread]"); if(r) r.hidden = true;
  const sw = document.querySelector("#findScan [data-scanauto]")?.closest("label"); if(sw) sw.hidden = true;
  const t = $("#scanFileText"); if(t) t.textContent = "Take or choose a photo";
  SCAN.base = SCAN_NOCAM; scanSay(SCAN_NOCAM); scanSync();
}
/* Asks whether Claude reads this person's scans (api/lookup/photo-reader) into st; then(note) runs when the answer is in (note: what to say about it, or null), unless live() says the scanner has gone. */
function scanCheckClaude(st, live, then){
  st.claude = null; st.claudeKnown = false; st.claudeReady = Promise.resolve();
  if(canEdit() && window.ledgerApi) st.claudeReady = window.ledgerApi.call("GET", "api/lookup/photo-reader").then(r => {
    if(!live()) return;
    st.claudeKnown = true;
    st.claude = r && typeof r.available==="boolean" ? {available:r.available, readsLeft:+r.readsLeft || 0} : null;
    then(window.BinderScan.claudeNotice(window.BinderScan.claudeState(st.claude, canEdit())));
  }, () => { if(live()){ st.claudeKnown = true; then(null); } });
  else{ st.claudeKnown = true; then(null); }
}
/* Opens the back camera for both scanners: a sharp 4:3 picture, continuous focus and zoom where the browser allows (see BinderScan.cameraTune), the plain request when the browser rejects the sharp one. */
async function scanOpenCamera(){
  const BS = window.BinderScan; let stream;
  const asks = [BS.cameraAsk(), BS.cameraAsk(false), BS.cameraBasic()];
  for(let i = 0; ; i++){
    try{ stream = await navigator.mediaDevices.getUserMedia(asks[i]); break; }
    catch(err){ if(err?.name==="NotAllowedError" || err?.name==="SecurityError" || i===asks.length-1) throw err; }
  }
  const track = stream.getVideoTracks()[0];
  try{
    const tune = track && track.getCapabilities ? BS.cameraTune(track.getCapabilities() || {}, track.getSettings ? track.getSettings() : {}) : null;
    if(tune) await track.applyConstraints(tune);
  }catch(_){}
  return stream;
}
/* Shows the picture's actual size and zoom in el, and keeps it right when the camera changes size. */
function scanCamInfo(v, el, stream){
  if(!v || !el) return;
  const show = () => { const t = stream.getVideoTracks()[0], s = t && t.getSettings ? t.getSettings() : {}; const text = window.BinderScan.cameraNote(v.videoWidth, v.videoHeight, s.zoom); el.textContent = text; el.hidden = !text; };
  v.onresize = show; v.onloadedmetadata = show; show();
}
function scanCamInfoOff(v, el){
  if(v){ v.onresize = null; v.onloadedmetadata = null; }
  if(el){ el.textContent = ""; el.hidden = true; }
}
async function scanCamera(gen){
  scanSay("Opening the camera…");
  try{
    const stream = await scanOpenCamera();
    if(!SCAN.open || gen!==SCAN.gen){ stream.getTracks().forEach(t => t.stop()); return; }
    const v = $("#scanVideo"); if(!v){ stream.getTracks().forEach(t => t.stop()); return; }
    SCAN.stream = stream; v.srcObject = stream;
    try{ await v.play(); }catch(_){}
    scanCamInfo(v, $("#scanCamInfo"), stream);
    SCAN.base = scanLineup(); if(!SCAN.busy) scanSay(SCAN.base);
    scanSync();
    SCAN.auto?.stop();
    SCAN.auto = autoWatch({video: () => $("#scanVideo"), frame: () => $("#scanFrame"), live: () => SCAN.open && gen===SCAN.gen && !!SCAN.stream, paused: () => SCAN.busy, fire: () => void scanCapture(),
      onPhase: p => autoShow($("#scanFrame"), $("#scanFrame")?.parentElement, p),
      onSeen: seen => { if(SCAN.busy || !SCAN.stream) return; if(seen) scanSay(AUTO_SEEN); else if(SCAN.status===AUTO_SEEN) scanSay(SCAN.base); }});
  }catch(_){
    if(!SCAN.open || gen!==SCAN.gen) return;
    scanNoCamera();
  }
}
function scanEngineFailed(){
  if(!SCAN.open) return;
  toast("The card reader isn't installed on this server. Type the number instead.");
  scanClose();
}
function scanLoadLib(){
  if(window.Tesseract) return Promise.resolve();
  if(SCAN.lib) return SCAN.lib;
  return SCAN.lib = new Promise((ok, bad) => {
    const el = document.createElement("script");
    el.src = "vendor/ocr/tesseract.min.js";
    el.onload = () => ok();
    el.onerror = () => { SCAN.lib = null; el.remove(); bad(new Error("The card reader isn't installed.")); };
    document.head.appendChild(el);
  });
}
function scanProgress(m){
  const to = scanSayTo; if(!to || !m) return;
  const pct = Math.round((m.progress || 0) * 100);
  if(m.status==="loading tesseract core" || m.status==="loading language traineddata") to.say(`Getting the card reader ready (first time only)… ${pct}%`);
  else if(m.status==="recognizing text") to.say(to.st.label || "Reading…");
}
/* The reader's worker, made once (the promise is kept) and ended with the panel. URLs must be absolute: the worker resolves them itself. */
function scanEngine(){
  if(SCAN.worker) return SCAN.worker;
  const abs = p => new URL(p, document.baseURI).href;
  const p = SCAN.worker = (async () => {
    await scanLoadLib();
    const w = await window.Tesseract.createWorker("eng", 1, {workerPath:abs("vendor/ocr/worker.min.js"), corePath:abs("vendor/ocr/"), langPath:abs("vendor/ocr/lang"), workerBlobURL:false, gzip:true, logger:scanProgress});
    await w.setParameters({tessedit_char_whitelist:" 0123456789/ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-", tessedit_pageseg_mode:"11", user_defined_dpi:"300"});
    return w;
  })();
  p.catch(() => { if(SCAN.worker===p) SCAN.worker = null; });
  return p;
}
/* Reads the canvas as it is, and if no number comes out, again with light and dark swapped; the pass with a number wins. */
async function scanPasses(canvas, say, label){
  const ctx = canvas.getContext("2d", {willReadFrequently:true});
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height), orig = new Uint8ClampedArray(img.data);
  const worker = await scanEngine();
  const pass = async invert => {
    img.data.set(orig); window.BinderScan.toGray(img.data, invert); ctx.putImageData(img, 0, 0);
    say(label || "Reading…");
    const {data} = await worker.recognize(canvas);
    return window.BinderScan.read(data.text);
  };
  const first = await pass(false);
  if(first.number) return first;
  const second = await pass(true);
  return second.number ? second : first;
}
/* Claude reads the whole card's photo first (when there is one), then the phone reads the strip if Claude couldn't. {r, by, why}, or null when
   live() says the scanner has gone; throws when the phone can't read either. say(text) hears how it's going; st.label is what the phone's passes say. */
async function scanReadOne({strip, whole}, st, live, say){
  const got = await scanPhotoIfClaude(whole, live, st); if(!got) return null;
  let why = got.why;
  if(got.photo){
    st.label = ""; say("Reading with Claude…");
    const c = await scanAskClaude(got.photo, st); if(!live()) return null;
    if(c.r) return {r:c.r, by:"claude", why:""};
    why = c.why;
  }
  st.label = window.BinderScan.phoneStatus(why); say(st.label);
  const r = await scanPasses(strip, say, st.label);
  if(!live()) return null;
  return {r:{...r, read:[r.code, r.number].filter(Boolean).join(" ")}, by:"phone", why};
}
async function scanRead(grab, gen){
  SCAN.busy = true; scanSync();
  const live = () => SCAN.open && gen===SCAN.gen;
  let res;
  try{ res = await scanReadOne(grab, SCAN, live, scanSay); }
  catch(_){
    if(!live()) return;
    SCAN.busy = false;
    if(window.Tesseract) { toast("The card couldn't be read. Type the number instead."); scanClose(); }
    else scanEngineFailed();
    return;
  }
  if(res) scanResult(res.r, res.by, res.why);
}
/* One request to Claude, never thrown: {r, why} (see BinderScan.fromClaude). A late answer is dropped by the caller; the reading is still counted by the server. */
async function scanAskClaude(blob, st=SCAN){
  let res;
  try{
    res = await window.BinderScan.inTime(window.ledgerApi.call("POST", "api/lookup/photo-reader", blob, "image/jpeg"), CLAUDE_WAIT_MS);
  }catch(err){
    if(err?.code==="rate_limited" && st.claude) st.claude.readsLeft = 0;
    return {r:null, why:window.BinderScan.claudeWhy(err)};
  }
  if(st.claude && typeof res?.readsLeft==="number") st.claude.readsLeft = res.readsLeft;
  return window.BinderScan.fromClaude(res);
}
/* The canvas as a JPEG (a promise of a Blob, or null if the browser can't make one). */
function scanJpeg(canvas){
  return new Promise(ok => { try{ canvas.toBlob(b => ok(b), "image/jpeg", 0.85); }catch(_){ ok(null); } });
}
/* Whether the whole card's picture should be drawn now: Claude is on, or may turn out to be (an editor whose answer isn't in yet). */
const scanWantWhole = (st=SCAN) => claudeOn(st) || (canEdit() && !st.claudeKnown);
/* After the picture is drawn: waits (at most 3 s) for the answer on whether Claude reads, then makes the JPEG only if it does.
   {photo: the JPEG or null, why: what the note says if the phone has to read, "" when Claude was never in play}; null when the scan was closed meanwhile. */
async function scanPhotoIfClaude(whole, live, st=SCAN){
  if(whole && !st.claudeKnown) await window.BinderScan.inTime(st.claudeReady, 3000).catch(() => {});
  if(!live()) return null;
  if(whole && !st.claudeKnown) return {photo:null, why:"couldn't check whether Claude is available"};
  if(!whole || !claudeOn(st)) return {photo:null, why:window.BinderScan.phoneWhy(window.BinderScan.claudeState(st.claude, canEdit()))};
  const photo = await scanJpeg(whole);
  if(!live()) return null;
  return photo ? {photo, why:""} : {photo:null, why:"Claude unavailable: the photo couldn't be prepared"};
}
/* What the camera shows inside the outline, drawn now while it still shows the card: {strip: the bottom strip the phone reads, whole: the whole
   outline for Claude (a canvas) when it may be asked, else null}. */
function scanGrabVideo(v, f, st){
  const vr = v.getBoundingClientRect(), fr = f.getBoundingClientRect(), BS = window.BinderScan;
  const vid = {w:v.videoWidth, h:v.videoHeight}, view = {w:vr.width, h:vr.height}, frame = {x:fr.left-vr.left, y:fr.top-vr.top, w:fr.width, h:fr.height};
  const r = BS.cropRect(vid, view, frame, BS.STRIP);
  const strip = document.createElement("canvas");
  strip.width = 1600; strip.height = Math.max(1, Math.round(r.sh * 1600 / r.sw));
  const sctx = strip.getContext("2d"); sctx.imageSmoothingQuality = "high"; sctx.drawImage(v, r.sx, r.sy, r.sw, r.sh, 0, 0, strip.width, strip.height);
  let whole = null;
  if(scanWantWhole(st)){
    const w = BS.cropRect(vid, view, frame, {top:0, bottom:1});
    const d = BS.fitWithin(w.sw, w.sh, 1568);
    whole = document.createElement("canvas");
    whole.width = d.w; whole.height = d.h;
    const wctx = whole.getContext("2d"); wctx.imageSmoothingQuality = "high"; wctx.drawImage(v, w.sx, w.sy, w.sw, w.sh, 0, 0, d.w, d.h);
  }
  return {strip, whole};
}
/* The same for a photo chosen; throws when the photo can't be opened. */
async function scanGrabFile(file, st){
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const strip = document.createElement("canvas");
  strip.width = Math.max(1, Math.round(bmp.width * k)); strip.height = Math.max(1, Math.round(bmp.height * k));
  const sctx = strip.getContext("2d"); sctx.imageSmoothingQuality = "high"; sctx.drawImage(bmp, 0, 0, strip.width, strip.height);
  let whole = null;
  if(scanWantWhole(st)){
    const d = window.BinderScan.fitWithin(bmp.width, bmp.height, 1568);
    whole = document.createElement("canvas");
    whole.width = d.w; whole.height = d.h;
    const wctx = whole.getContext("2d"); wctx.imageSmoothingQuality = "high"; wctx.drawImage(bmp, 0, 0, d.w, d.h);
  }
  bmp.close();
  return {strip, whole};
}
async function scanCapture(){
  const v = $("#scanVideo"), f = $("#scanFrame");
  if(SCAN.busy || !SCAN.open || !v || !f || !v.videoWidth) return;
  const gen = SCAN.gen, grab = scanGrabVideo(v, f, SCAN);
  SCAN.busy = true; scanStop(); scanSay("Reading…"); scanSync();
  await scanRead(grab, gen);
}
async function scanFile(file){
  if(SCAN.busy || !SCAN.open) return;
  const gen = SCAN.gen;
  SCAN.busy = true; scanStop(); scanSay("Reading…"); scanSync();
  let grab;
  try{ grab = await scanGrabFile(file, SCAN); }
  catch(_){ if(gen!==SCAN.gen) return; SCAN.busy = false; scanSay("That photo couldn't be opened. Try another."); scanSync(); return; }
  if(!SCAN.open || gen!==SCAN.gen) return;
  await scanRead(grab, gen);
}
/* What was read goes in the Any card search box, and is searched unless there's no number to search for. */
function scanResult(r, by, why){
  clearTimeout(FIND.any.t); FIND.any.seq++;
  FIND.mode = "any"; FIND.look = null; FIND.res = []; FIND.i = 0; FIND.any = {...FIND.any, q:null, busy:false, error:"", more:false};
  FIND.q = r.box || r.queries[0] || "";
  const box = $("#findQ"); if(box) box.value = FIND.q;
  FIND.scanned = {read:r.read, lang:r.lang, partial:r.partial, by, why};
  scanClose(false);
  if(r.partial){
    if(box){ box.focus(); try{ box.setSelectionRange(FIND.q.length, FIND.q.length); }catch(_){} }
    return;
  }
  void scanSearch(r.queries);
}
/* Like anySearch, for each query in turn until one has hits; the box shows the one that answered. One hit opens that card. */
async function scanSearch(queries){
  const seq = ++FIND.any.seq;
  FIND.any.busy = true; findRender();
  const ans = await window.BinderScan.firstAnswer(queries, q => window.ledgerApi.call("GET", "api/lookup/search?q=" + encodeURIComponent(q) + "&lang=" + FL.v));
  if(seq!==FIND.any.seq || !FIND.open || FIND.mode!=="any") return;
  const used = ans.query, hits = ans.hits, more = ans.more, error = ans.error;
  FIND.q = used; const box = $("#findQ"); if(box) box.value = used;
  FIND.any = {...FIND.any, q:used, busy:false, error, more}; FIND.res = hits; FIND.i = 0;
  findRender();
  // One match, or the plain card among only its pattern versions, opens at once.
  const at = hits.length===1 ? 0 : BS().plainAt(hits);
  if(at>=0) void lookOpen(at);
}
document.addEventListener("visibilitychange", () => { if(document.hidden && SCAN.open) scanClose(false); });

/* ---------- scan several cards ---------- */
/* Scan cards (a binder's button next to + Add card, and each side of the Trade evaluator): the camera stays on while cards are scanned one
   after another. Each scan is a row in a list, read in the background one at a time (the same reading as Find a card → Scan, above), then
   searched; a row ends up found, to choose from, not found / not read (fix its search) or failed. Nothing is saved until Add, which puts the
   rows in a binder's pockets in scan order (full pockets skipped) or on the trade's side. The list's rules are in public/scanbatch.js. */
const BULK = {open:false, target:null, rows:[], busy:false, stream:null, gen:0, claude:null, label:"", status:"", base:"", claudeKnown:false, claudeReady:Promise.resolve(), start:null, adding:false, error:"", back:null, hidden:false, cam:false, auto:null};
const BULK_GRABS = new Map(); // row key -> the pictures taken, until it's read
const BS = () => window.BinderScanBatch;
const bulkIsBinder = () => BULK.target?.kind==="binder";
const bulkBinder = () => bulkIsBinder() ? binderById(BULK.target.binderId) : null;
const bulkWhere = () => bulkIsBinder() ? (bulkBinder()?.name || "the binder") : TR_NAME[BULK.target.side];
const bulkLive = gen => () => BULK.open && gen===BULK.gen;
function bulkSay(t){ BULK.status = t; const el = $("#bscanStatus"); if(el) el.textContent = t; }
/* Updates a row by its key without drawing; false when it has been removed. */
function bulkUpd(key, f){
  const i = BULK.rows.findIndex(r => r.key===key); if(i<0) return false;
  BULK.rows = BULK.rows.map((r, j) => j===i ? f(r) : r); return true;
}
function bulkOpen(target){
  if(BULK.open) return;
  if(FIND.open) closeFind(false);
  const b = target.kind==="binder" ? binderById(target.binderId) : null;
  if(target.kind==="binder" && !b) return;
  if(target.kind==="trade" && !trById(target.tradeId)) return;
  const cam = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.isSecureContext);
  const gen = ++BULK.gen;
  Object.assign(BULK, {open:true, target, rows:[], busy:false, stream:null, label:"", status:"", base:"", adding:false, error:"", hidden:false, cam, back:document.activeElement});
  BULK_GRABS.clear();
  const per = b && !isCase(b) ? pocketsOf(b) : null;
  BULK.start = per ? firstFree(b.id) : null;
  const title = target.kind==="binder" ? `Scan cards into ${b.name}` : `Scan cards for ${TR_NAME[target.side]}`;
  const camIcon = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8a2 2 0 0 1 2-2h2l1.5-2h7L17 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.5"/></svg>`;
  $("#scanRoot").innerHTML = `<div class="bscan" role="dialog" aria-modal="true" aria-labelledby="bscanTitle">
    <div class="bscan-head"><h2 id="bscanTitle">${esc(title)}</h2><button type="button" class="btn ghost sm" data-bscan="close" aria-label="Close the scanner">✕</button></div>
    <div class="bscan-body">
      <div class="bscan-cam" id="bscanCam">
        <div class="scan-view" id="bscanView"><video id="bscanVideo" playsinline muted autoplay></video><div class="scan-frame" id="bscanFrame"><div class="scan-strip"></div></div></div>
        <p class="hint scan-caminfo" id="bscanCamInfo" hidden></p>
        <p class="hint" id="bscanStatus" aria-live="polite"></p>
        <p class="hint" id="bscanClaudeNote" hidden></p>
        <div class="scan-acts"><button type="button" class="btn primary" data-bscan="read" disabled>${camIcon} Read card</button><button type="button" class="btn" data-bscan="camera" hidden>Turn the camera on</button>${scanAutoHTML()}<span class="btn filebtn"><span id="bscanFileText">Choose a photo</span><input data-bscanfile type="file" accept="image/*" aria-label="Take or choose a photo of a card"></span></div>
        ${target.kind==="trade" && target.side==="mine" ? "" : findLangHTML("scan") + bulkSetsHTML()}
        ${per ? `<div class="bscan-start"><span>Start at</span><label for="bscanPage">Page</label><input id="bscanPage" class="mono" inputmode="numeric" autocomplete="off" value="${BULK.start.page}"><label for="bscanSlot">Pocket</label><input id="bscanSlot" class="mono" inputmode="numeric" autocomplete="off" value="${BULK.start.slot}"><span class="hint">of ${per}</span></div><p class="hint err" id="bscanStartErr" hidden>Choose a page from 1 and a pocket from 1 to ${per}.</p>` : ""}
      </div>
      <div class="bscan-listwrap"><ol class="bscan-list" id="bscanList" aria-label="Scanned cards"></ol></div>
    </div>
    <div class="bscan-foot"><span class="hint" id="bscanCount" aria-live="polite"></span><span class="bscan-acts"><button type="button" class="btn ghost" data-bscan="close">Cancel</button><button type="button" class="btn primary" data-bscan="add" disabled></button></span></div>
  </div>`;
  document.documentElement.style.overflow = "hidden";
  scanSayTo = {say:bulkSay, st:BULK};
  SCANSETS.open = false; SCANSETS.error = "";
  bulkRender();
  bulkSetsRender(); void bulkSetsLoad();
  scanCheckClaude(BULK, bulkLive(gen), () => bulkNote());
  if(cam) void bulkCamera(gen); else bulkNoCamera();
  $("#scanRoot [data-bscan=read]")?.focus();
}
/* The Sets picker: the chips and the results are drawn again, the box never is. */
const bulkSetsHTML = () => `<div class="bscan-sets" id="bscanSets"><label for="bscanSetQ">Sets (optional)</label><div class="bscan-chips" id="bscanSetChips"></div><input id="bscanSetQ" type="text" autocomplete="off" spellcheck="false" enterkeyhint="done"><div class="bscan-setres" id="bscanSetRes" hidden></div></div>`;
const bulkSetsFound = () => window.BinderScanSets.match(SCANSETS.lists[FL.v] || [], $("#bscanSetQ")?.value || "", SCANSETS.chosen[FL.v]);
function bulkSetsRender(){
  const chips = $("#bscanSetChips"), res = $("#bscanSetRes"), q = $("#bscanSetQ"); if(!chips || !res || !q) return;
  const chosen = SCANSETS.chosen[FL.v], list = SCANSETS.lists[FL.v];
  chips.innerHTML = chosen.map(s => `<button type="button" class="btn sm" data-bscanset-del="${esc(s.id)}" aria-label="Remove ${esc(s.name)}">${esc(s.name)} ✕</button>`).join("");
  q.placeholder = chosen.length ? "Add another set" : "Every set. Type one to narrow it";
  res.hidden = !SCANSETS.open;
  if(!SCANSETS.open) return;
  const found = bulkSetsFound();
  res.innerHTML = SCANSETS.error ? `<span class="hint err" role="status">${esc(SCANSETS.error)}</span>`
    : chosen.length >= window.BinderScanSets.MAX ? `<span class="hint">At most ${window.BinderScanSets.MAX} sets. Remove one to add another.</span>`
    : !list ? `<span class="hint" role="status">Getting the sets…</span>`
    : !found.length ? `<span class="hint">No set by that name.</span>`
    : found.map(s => `<button type="button" data-bscanset-add="${esc(s.id)}"><b>${esc(s.name)}</b><span class="mono">${esc([s.code || s.id, s.total && `${s.total} cards`].filter(Boolean).join(" · "))}</span></button>`).join("");
}
/* The language's sets, asked for once; after a failure they're asked for again when the box is next focused. */
async function bulkSetsLoad(){
  const lang = FL.v;
  if(!$("#bscanSets") || SCANSETS.lists[lang] || SCANSETS.busy[lang]) return;
  SCANSETS.busy[lang] = true; SCANSETS.error = "";
  try{
    const r = await window.ledgerApi.call("GET", "api/lookup/sets?lang=" + lang);
    SCANSETS.lists[lang] = r.sets;
  }catch(err){
    SCANSETS.busy[lang] = false;
    if(lang!==FL.v) return;
    SCANSETS.error = `Couldn't get the sets: ${err.message || "the card database didn't answer."}`;
  }
  SCANSETS.busy[lang] = false;
  if(lang===FL.v) bulkSetsRender();
}
function bulkSetsOpen(open){
  if(SCANSETS.open===open) return;
  SCANSETS.open = open; bulkSetsRender();
}
function bulkSetsAdd(id){
  const set = (SCANSETS.lists[FL.v] || []).find(s => s.id===id); if(!set) return;
  scanSetsPick(window.BinderScanSets.add(SCANSETS.chosen[FL.v], set));
  const q = $("#bscanSetQ");
  if(q){ q.value = ""; q.focus({preventScroll:true}); }
  SCANSETS.open = false; bulkSetsRender();
}
function bulkSetsRemove(id){
  scanSetsPick(window.BinderScanSets.remove(SCANSETS.chosen[FL.v], id));
  bulkSetsRender();
  (document.querySelector("#bscanSetChips button") || document.querySelector("#scanRoot [data-bscan=close]"))?.focus({preventScroll:true});
}
/* What the scanner says about Claude, and how many readings are left today. */
function bulkNote(){
  const n = $("#bscanClaudeNote"); if(!n) return;
  const state = window.BinderScan.claudeState(BULK.claude, canEdit());
  const base = window.BinderScan.claudeNotice(state);
  const text = base ? (state==="ready" ? `${base} Each card you scan uses one reading; ${BULK.claude.readsLeft} ${BULK.claude.readsLeft===1 ? "is" : "are"} left today.` : base) : "";
  n.textContent = text; n.hidden = !text;
}
function bulkNoCamera(){
  BULK.cam = false;
  const v = $("#bscanView"); if(v) v.hidden = true;
  scanCamInfoOff($("#bscanVideo"), $("#bscanCamInfo"));
  const r = document.querySelector("#scanRoot [data-bscan=read]"); if(r) r.hidden = true;
  const c = document.querySelector("#scanRoot [data-bscan=camera]"); if(c) c.hidden = true;
  const sw = document.querySelector("#scanRoot [data-scanauto]")?.closest("label"); if(sw) sw.hidden = true;
  const t = $("#bscanFileText"); if(t) t.textContent = "Take or choose a photo";
  BULK.base = "The camera can't open here. Take or choose a photo of each card instead."; bulkSay(BULK.base); bulkSync();
}
async function bulkCamera(gen){
  bulkSay("Opening the camera…");
  try{
    const stream = await scanOpenCamera();
    if(!bulkLive(gen)()){ stream.getTracks().forEach(t => t.stop()); return; }
    const v = $("#bscanVideo"); if(!v){ stream.getTracks().forEach(t => t.stop()); return; }
    BULK.stream = stream; BULK.hidden = false; v.srcObject = stream;
    try{ await v.play(); }catch(_){}
    scanCamInfo(v, $("#bscanCamInfo"), stream);
    BULK.base = bulkLineup();
    bulkSay(BULK.base);
    bulkSync();
    BULK.auto?.stop();
    BULK.auto = autoWatch({video: () => $("#bscanVideo"), frame: () => $("#bscanFrame"), live: () => BULK.open && gen===BULK.gen && !!BULK.stream, paused: () => BULK.adding || BULK.rows.length >= BS().MAX, fire: () => bulkCapture(),
      onPhase: p => autoShow($("#bscanFrame"), $("#bscanView"), p),
      onSeen: seen => { if(seen && BULK.stream) bulkSay(AUTO_SEEN); else if(!seen && BULK.stream && BULK.status===AUTO_SEEN) bulkSay(BULK.base); }});
  }catch(_){
    if(!bulkLive(gen)()) return;
    bulkNoCamera();
  }
}
function bulkStopCamera(){
  if(BULK.stream) BULK.stream.getTracks().forEach(t => t.stop());
  BULK.stream = null;
  const v = $("#bscanVideo"); if(v) v.srcObject = null;
  scanCamInfoOff(v, $("#bscanCamInfo"));
  autoEnd(BULK, "#bscanFrame", "#bscanView");
}
function bulkSync(){
  const r = document.querySelector("#scanRoot [data-bscan=read]"); if(r && BULK.cam) r.disabled = !BULK.stream || BULK.adding;
  const c = document.querySelector("#scanRoot [data-bscan=camera]"); if(c) c.hidden = !(BULK.cam && BULK.hidden && !BULK.stream);
  const f = document.querySelector("#scanRoot [data-bscanfile]"); if(f) f.disabled = BULK.adding;
}
function bulkFull(){
  if(BULK.rows.length < BS().MAX) return false;
  toast(`A scan holds at most ${BS().MAX} cards. Add these first.`); return true;
}
function bulkCapture(){
  const v = $("#bscanVideo"), f = $("#bscanFrame");
  if(!BULK.open || BULK.adding || !v || !f || !v.videoWidth || !BULK.stream) return;
  if(bulkFull()) return;
  bulkQueue(scanGrabVideo(v, f, BULK));
  BULK.auto?.shot();
}
async function bulkFile(file){
  if(!BULK.open || BULK.adding || bulkFull()) return;
  const gen = BULK.gen;
  let grab;
  try{ grab = await scanGrabFile(file, BULK); }
  catch(_){ if(bulkLive(gen)()) bulkSay("That photo couldn't be opened. Try another."); return; }
  if(!bulkLive(gen)() || BULK.adding || bulkFull()) return;
  bulkQueue(grab);
}
function bulkQueue(grab){
  const r = BS().row(rid());
  BULK_GRABS.set(r.key, grab); BULK.rows = [...BULK.rows, r]; BULK.error = "";
  bulkSay("Got it. Line up the next card.");
  bulkRender();
  document.querySelector(`#bscanList [data-bscanrow="${r.key}"]`)?.scrollIntoView({block:"nearest"});
  void bulkPump();
}
/* The rows are worked on one at a time, in order: read, then searched, then (for a binder) its printings fetched. */
const bulkNeeds = r => r.state==="reading" || r.state==="searching" || (bulkIsBinder() && r.state==="found" && !r.printings && !r.dfail);
async function bulkPump(){
  if(BULK.busy) return;
  BULK.busy = true; const gen = BULK.gen, live = bulkLive(gen);
  try{
    for(;;){
      if(!live()) return;
      const row = BULK.rows.find(bulkNeeds); if(!row) return;
      if(row.state==="reading") await bulkReadRow(row, live);
      else if(row.state==="searching") await bulkSearchRow(row, live);
      else await bulkDetails(row, live);
      if(live()) bulkRender();
    }
  }finally{
    if(gen===BULK.gen){ BULK.busy = false; if(BULK.open && !BULK.rows.some(bulkNeeds) && BULK.base) bulkSay(BULK.stream || !BULK.cam ? BULK.base : "The camera is off."); }
  }
}
async function bulkReadRow(row, live){
  const grab = BULK_GRABS.get(row.key);
  let res = null;
  bulkSay(`Reading card ${BULK.rows.indexOf(row) + 1}…`);
  try{ res = grab ? await scanReadOne(grab, BULK, live, bulkSay) : null; }catch(_){ res = null; }
  if(!live()) return;
  BULK_GRABS.delete(row.key);
  bulkNote();
  const none = {read:"", lang:null, partial:true, box:"", queries:[]};
  bulkUpd(row.key, r => res ? BS().afterRead(r, res.r, res.by, res.why) : {...BS().afterRead(r, none, "phone", ""), error:"Couldn't read this card. Type its number in the box."});
}
async function bulkSearchRow(row, live){
  // The sets to look in, as chosen when the search starts.
  const t = BULK.target;
  const chosen = SCANSETS.chosen[FL.v];
  const scope = BS().widened(row, window.BinderScanSets.param(chosen)) || (t.kind==="trade" && t.side==="mine") ? [] : chosen;
  const ans = await bulkSearch(row, scope);
  if(!live()) return;
  const taken = row.state;
  bulkUpd(row.key, r => {
    if(r.state!==taken || r.queries!==row.queries) return r;
    const next = BS().afterSearch(r, ans, undefined, scope.length>0);
    if(next.state!=="none") return {...next, note:""};
    if(BULK.target.kind==="trade" && BULK.target.side==="mine") return {...next, note:bulkMineNote(next.box)};
    return {...next, note:scope.length ? `No match in ${window.BinderScanSets.where(scope)}. Check the box, or look in every set.` : ""};
  });
}
async function bulkSearch(row, scope){
  const t = BULK.target;
  if(t.kind==="trade" && t.side==="mine") return window.BinderScan.firstAnswer(row.queries, async q => ({hits:bulkMine(q, row)}));
  const lang = FL.v, sets = window.BinderScanSets.param(scope);
  return window.BinderScan.firstAnswer(row.queries, q => window.ledgerApi.call("GET", "api/lookup/search?q=" + encodeURIComponent(q) + "&lang=" + lang + sets));
}
/* My cards for sale that match, for the trade's "I give" side: not the copies already in the trade, nor the ones other rows have taken. */
/* My cards for sale, in order. */
function bulkForSale(){
  return S.cards.filter(c => owned(c) && window.BinderTrade.offered(c, c.binderId ? binderById(c.binderId) : null)).sort(window.BinderStack.order);
}
/* The ids of my cards already in the trade's "I give" side or taken by a scan row (other than `row`). */
function bulkGone(row){
  const t = trById(BULK.target.tradeId);
  const gone = new Set((t?.mine.items || []).map(it => it.cardId).filter(Boolean));
  BULK.rows.forEach(r => { if(r!==row && r.pick?.card) gone.add(r.pick.card.id); });
  return gone;
}
function bulkMine(q, row){
  const gone = bulkGone(row);
  const mine = bulkForSale().filter(c => !gone.has(c.id));
  return window.BinderSearch.search(mine, q, {limit:6, order:SORTS.loc, same:sameCopy});
}
function bulkMineNote(q){
  const notSale = S.cards.filter(c => owned(c) && !window.BinderTrade.offered(c, c.binderId ? binderById(c.binderId) : null));
  return window.BinderSearch.search(notSale, q, {limit:1, order:SORTS.loc, same:sameCopy}).length ? "You have it, but it isn't listed for sale." : "Not among your cards for sale.";
}
async function bulkDetails(row, live){
  const id = row.pick?.id;
  try{
    const d = await window.ledgerApi.call("GET", "api/lookup/cards/" + encodeURIComponent(id) + "/details");
    if(!live()) return;
    bulkUpd(row.key, r => r.pick?.id===id ? {...r, card:d, printings:Array.isArray(d.printings) ? d.printings : [], pi:0} : r);
  }catch(err){
    if(!live()) return;
    bulkUpd(row.key, r => ({...r, state:"failed", dfail:true, error:err.message || "The card database didn't answer."}));
  }
}
/* A row's match as the list shows it. */
function bulkInfo(h){
  if(h.card){ const c = h.card, pic = shown(c); return {id:c.id, name:c.name || "Unnamed card", set:c.set || "", no:[c.setCode, c.number].filter(Boolean).join(" "), thumb:pic ? imgURL(pic) : ""}; }
  return {id:h.id, name:h.name, set:h.set || "", no:cardNo(h), thumb:h.thumb || ""};
}
function bulkSpots(){
  const b = bulkBinder(); if(!b) return null;
  const per = isCase(b) ? null : pocketsOf(b);
  if(per && !BULK.start) return null;
  return BS().pockets(per, (p, s) => !!cardAt(b.id, p, s), BULK.start, BULK.rows.length);
}
const spotText = sp => sp.page ? `Page ${sp.page} · Pocket ${sp.slot}` : "";
function bulkRow(r, i, spot){
  const k = esc(r.key), dis = BULK.adding ? " disabled" : "";
  let info = "", body = "";
  const every = r.scoped && (r.state==="choose" || r.state==="none") ? `<button type="button" class="btn sm bscan-every" data-bscan="every" data-bscanrow="${k}"${dis}>Look in every set</button>` : "";
  const hit = r.pick ? bulkInfo(r.pick) : null;
  const pic = (r.card?.image) || hit?.thumb || "";
  if(r.state==="reading" || r.state==="searching") body = `<span class="hint" role="status">${r.state==="reading" ? "Reading…" : `Looking for ${esc(r.box || r.queries[0] || "it")}…`}</span>`;
  else if(r.state==="found" && hit){
    const prs = r.printings || [];
    info = `<b>${esc(hit.name)}</b><span class="mono">${esc([hit.set, hit.no].filter(Boolean).join(" · "))}</span>`;
    if(bulkIsBinder()){
      if(!r.printings) body = `<span class="hint" role="status">Getting its printings…</span>`;
      else if(prs.length>1) body = `<label class="sr-only" for="bscanpr${i}">Printing of card ${i+1}</label><select id="bscanpr${i}" data-bscanpr="${k}"${dis}>${prs.map((p,j)=>`<option value="${j}"${j===r.pi?" selected":""}>${esc(p.label ? p.label[0].toUpperCase()+p.label.slice(1) : "Printing")}</option>`).join("")}</select>`;
      if(r.printings && prs.length>1) body += `<span class="hint">A photo can't tell printings apart: change it if yours isn't this one.</span>`;
      body += `<span class="bscan-spot">${spot ? (spot.page ? `→ ${esc(spotText(spot))}` : `→ ${esc(bulkBinder()?.name || "")}`) : ""}</span>`;
    }
    if(r.hits.length>1) body += `<button type="button" class="btn sm bscan-change" data-bscan="change" data-bscanrow="${k}" aria-label="Change the match for card ${i+1}"${dis}>Change</button>`;
    if(BS().canCopy(r, bulkIsBinder())) body += `<button type="button" class="btn sm bscan-copy" data-bscancopy="${k}" aria-label="Add another copy of card ${i+1}"${dis}>+1 copy</button>`;
    if(r.copy) body = `<span class="hint">Another copy</span>` + body;
  }
  else if(r.state==="choose") body = `<span class="hint">${esc(BS().chooseText(r))}</span><span class="bscan-hits">${r.hits.map((h,j)=>{ const x = bulkInfo(h); return `<button type="button" class="bscan-hit" data-bscanpick="${j}" data-bscanrow="${k}"${dis}>${x.thumb?`<img class="thumb" src="${esc(x.thumb)}" alt="" loading="lazy">`:`<span class="thumb"></span>`}<span><b>${esc(x.name)}</b><span class="mono">${esc([x.set, x.no].filter(Boolean).join(" · "))}</span></span></button>`; }).join("")}</span>${every}`;
  else{
    const msg = r.state==="failed" ? (r.error || "That didn't work.") : r.state==="unread" ? (r.error || window.BinderScan.scanNote({partial:true, why:r.why}) || "Couldn't read the card's number. Type it in the box.") : (r.note || "No card matches. Check the box and search again.");
    body = `<span class="hint err" role="status">${esc(msg)}</span>`;
    if(r.dfail) body += `<button type="button" class="btn sm" data-bscan="again" data-bscanrow="${k}"${dis}>Try again</button>`;
    else body += `<span class="bscan-fix"><label class="sr-only" for="bscanq${i}">Search for card ${i+1}</label><input id="bscanq${i}" data-bscanq="${k}" value="${esc(r.box)}" autocomplete="off" spellcheck="false" enterkeyhint="search"${dis}><button type="button" class="btn sm" data-bscan="retype" data-bscanrow="${k}"${dis}>${r.state==="failed" ? "Try again" : "Search"}</button></span>`;
    if(r.state==="none") body += every;
  }
  const lead = r.by && r.state!=="unread" ? `<span class="hint">${esc(window.BinderScan.readLead({by:r.by, why:r.why}))}${r.read ? `: ${esc(r.read)}` : ""}</span>` : "";
  return `<li class="bscan-row bscan-${r.state}" data-bscanrow="${k}"><span class="bscan-no">${i+1}</span>${pic ? `<img class="thumb" src="${esc(pic)}" alt="">` : `<span class="thumb"></span>`}<div class="bscan-info">${info}${body}${lead}</div><button type="button" class="btn ghost sm bscan-x" data-bscandel="${k}" aria-label="Remove card ${i+1}"${dis}>✕</button></li>`;
}
/* +1 copy: the same card again right after this row (for "I give", another of my copies for sale). */
function bulkCopy(key){
  if(BULK.adding || bulkFull()) return;
  const row = BULK.rows.find(r => r.key===key);
  if(!row || !BS().canCopy(row, bulkIsBinder())) return;
  let pick = null;
  const t = BULK.target;
  if(t.kind==="trade" && t.side==="mine"){
    pick = BS().copyPick(bulkForSale(), row.pick.card, sameCopy, bulkGone(null));
    if(!pick){ const m = BS().noCopyText(row.pick.card.name); bulkSay(m); toast(m); return; }
  }
  BULK.rows = BS().insertAfter(BULK.rows, key, BS().copyRow(row, rid(), pick));
  BULK.error = "";
  bulkRender();
  document.querySelector(`#bscanList [data-bscancopy="${CSS.escape(key)}"]`)?.focus({preventScroll:true});
}
/* The list and the footer are drawn again; the camera never is. What's typed in a row's box is kept. */
function bulkRender(){
  const list = $("#bscanList"); if(!list) return;
  const ae = document.activeElement, typing = ae?.dataset?.bscanq ? {key:ae.dataset.bscanq, s:ae.selectionStart, e:ae.selectionEnd} : null;
  const spots = bulkSpots();
  list.innerHTML = BULK.rows.map((r, i) => bulkRow(r, i, spots ? spots[i] : null)).join("");
  if(typing){ const el = list.querySelector(`[data-bscanq="${CSS.escape(typing.key)}"]`); if(el){ el.focus(); try{ el.setSelectionRange(typing.s, typing.e); }catch(_){} } }
  const bad = bulkIsBinder() && !isCase(bulkBinder()) && !BULK.start;
  const e = $("#bscanStartErr"); if(e) e.hidden = !bad;
  const c = BS().counts(BULK.rows), binder = bulkIsBinder();
  $("#bscanCount").textContent = BULK.error || BS().statusText(c);
  const add = document.querySelector("#scanRoot [data-bscan=add]");
  add.textContent = BULK.rows.length ? BS().addLabel(BULK.rows.length, bulkWhere()) : "Add cards";
  add.disabled = BULK.adding || bad || !BS().allReady(BULK.rows, binder);
  document.querySelectorAll("#scanRoot [data-bscan=close]").forEach(x => { x.disabled = BULK.adding; });
  bulkSync();
}
function bulkStartFromFields(){
  const b = bulkBinder(); if(!b || isCase(b)) return;
  BULK.start = BS().startPocket($("#bscanPage")?.value, $("#bscanSlot")?.value, pocketsOf(b));
  bulkRender();
}
function bulkRetype(key){
  const row = BULK.rows.find(r => r.key===key); if(!row) return;
  const box = document.querySelector(`#bscanList [data-bscanq="${CSS.escape(key)}"]`), text = box ? box.value : row.box;
  const next = BS().retype(row, text);
  if(next===row){ box?.focus(); return; }
  bulkUpd(key, () => ({...next, note:"", dfail:false}));
  bulkRender(); void bulkPump();
}
function bulkChoose(key, i){
  const row = BULK.rows.find(r => r.key===key); if(!row) return;
  const next = BS().choose(row, i); if(next===row) return;
  if(BULK.target.kind==="trade" && BULK.target.side==="mine" && BULK.rows.some(r => r!==row && r.pick?.card && r.pick.card.id===next.pick.card.id)) return toast("Another card in this scan already takes that copy.");
  bulkUpd(key, () => next);
  bulkRender(); void bulkPump();
}
function bulkRemove(key){
  if(BULK.adding) return;
  const i = BULK.rows.findIndex(r => r.key===key); if(i<0) return;
  BULK.rows = BULK.rows.filter(r => r.key!==key); BULK_GRABS.delete(key);
  bulkRender();
  (document.querySelectorAll("#bscanList .bscan-x")[Math.min(i, BULK.rows.length-1)] || document.querySelector("#scanRoot [data-bscan=read]"))?.focus();
}
async function bulkAdd(){
  if(BULK.adding) return;
  const binder = bulkIsBinder();
  if(binder && !canEdit()) return toast(window.BinderAccess.refusal(S.me));
  if(!BS().allReady(BULK.rows, binder)) return;
  if(binder) return bulkAddBinder();
  return bulkAddTrade();
}
async function bulkAddBinder(){
  const b = bulkBinder(); if(!b) return toast("That binder isn't here any more.");
  if(unsaved()) return toast("Save or discard the card you're editing first.");
  const spots = bulkSpots(); if(!spots) return;
  const rows = BULK.rows.slice(), gen = BULK.gen;
  BULK.adding = true; BULK.error = ""; bulkRender();
  let done = 0, firstId = null;
  for(let i=0; i<rows.length; i++){
    const row = rows[i], sp = spots[i], id = rid(), p = row.card.printings[row.pi];
    const ok = await guard(() => S.db.collection("cards").doc(id).set(window.BinderLookup.binderCard(row.card, p, {binderId:b.id, page:sp.page, slot:sp.slot}, newCardOwner(b.id), nowISO(), window.BinderLanguage.label(row.card.id))));
    if(!ok) break;
    if(BULK.gen!==gen) break;
    if(!firstId) firstId = id;
    done++;
    if(BULK.gen===gen) BULK.rows = BULK.rows.filter(r => r.key!==row.key);
  }
  if(BULK.gen!==gen) return;
  BULK.adding = false;
  if(done<rows.length){
    BULK.error = BS().partialText(done);
    return bulkRender();
  }
  bulkClose(false);
  if(firstId) showCard(firstId);
  toast(BS().addedText(done, b.name, isCase(b) ? "" : spotText(spots[0])));
}
function bulkAddTrade(){
  const {side, tradeId} = BULK.target, t = trById(tradeId);
  if(!t || !$("#tr_card")){ BULK.error = "That trade was closed."; toast("That trade was closed."); return bulkRender(); }
  if(TRADES.active!==t.id) trSwitch(t.id);
  const max = window.BinderTrades.MAX_SIDE_CARDS;
  const sp = BS().tradeSplit(BULK.rows, TR[side].items.length, max, row => side==="mine" && TR.mine.items.some(it => it.cardId===row.pick.card.id));
  for(const row of sp.add){
    if(side==="mine") trAddCard(row.pick.card.id, {focus:false}); else trAddLooked(row.pick, {focus:false});
  }
  BULK.rows = sp.left;
  const text = BS().tradeText(sp.add.length, sp.left.length, TR_NAME[side], sp.why, max);
  if(sp.left.length){ BULK.error = text; return bulkRender(); }
  bulkClose(false);
  toast(text);
}
function bulkClose(ask=true){
  if(!BULK.open || (ask && BULK.adding)) return;
  if(ask && BULK.rows.length && !confirm(`Discard ${BULK.rows.length} scanned ${BULK.rows.length===1 ? "card" : "cards"}?`)) return;
  bulkStopCamera();
  BULK.open = false; BULK.gen++; BULK.busy = false; BULK.rows = []; BULK.adding = false; BULK_GRABS.clear();
  if(scanSayTo?.st===BULK) scanSayTo = null;
  scanDropWorker();
  $("#scanRoot").innerHTML = ""; document.documentElement.style.overflow = FIND.open ? "hidden" : "";
  const b = BULK.back; BULK.back = null;
  if(b && document.contains(b)) try{ b.focus({preventScroll:true}); }catch(_){}
}
$("#scanRoot").addEventListener("click", e => {
  e.stopPropagation();
  const x = e.target.closest("[data-bscandel]"); if(x) return bulkRemove(x.dataset.bscandel);
  const cp = e.target.closest("[data-bscancopy]"); if(cp) return bulkCopy(cp.dataset.bscancopy);
  const pk = e.target.closest("[data-bscanpick]"); if(pk) return bulkChoose(pk.dataset.bscanrow, +pk.dataset.bscanpick);
  const sa = e.target.closest("[data-bscanset-add]"); if(sa) return bulkSetsAdd(sa.dataset.bscansetAdd);
  const sd = e.target.closest("[data-bscanset-del]"); if(sd) return bulkSetsRemove(sd.dataset.bscansetDel);
  const fl = e.target.closest("[data-flang]"); if(fl) return setFindLang(fl.dataset.flang);
  const a = e.target.closest("[data-bscan]"); if(!a) return;
  const k = a.dataset.bscan;
  if(k==="close") return bulkClose();
  if(k==="read") return bulkCapture();
  if(k==="add") return void bulkAdd();
  if(k==="retype") return bulkRetype(a.dataset.bscanrow);
  if(k==="again"){ bulkUpd(a.dataset.bscanrow, r => ({...r, state:"found", dfail:false, error:""})); bulkRender(); return void bulkPump(); }
  if(k==="camera"){ BULK.hidden = false; return void bulkCamera(BULK.gen); }
  if(k==="change" || k==="every"){
    if(BULK.adding) return;
    bulkUpd(a.dataset.bscanrow, r => k==="every" ? {...BS().widen(r, window.BinderScanSets.param(SCANSETS.chosen[FL.v])), note:""} : BS().reopen(r));
    bulkRender(); return void bulkPump();
  }
});
/* The Sets box opens its results as it's focused or typed in; Enter takes the first, Escape or leaving the block closes them. */
$("#scanRoot").addEventListener("focusin", e => {
  if(e.target.id!=="bscanSetQ") return;
  SCANSETS.open = true; bulkSetsRender(); void bulkSetsLoad();
});
$("#scanRoot").addEventListener("focusout", e => {
  const block = e.target.closest?.("#bscanSets");
  if(block && !block.contains(e.relatedTarget)) bulkSetsOpen(false);
});
/* Pressing a result keeps the box focused, so the results are still there for the tap. */
$("#scanRoot").addEventListener("pointerdown", e => { if(e.target.closest("[data-bscanset-add]")) e.preventDefault(); });
$("#scanRoot").addEventListener("change", e => {
  if(e.target.matches("[data-scanauto]")) return autoSwitched(e.target, BULK, "#bscanFrame", "#bscanView", bulkLineup, bulkSay);
  if(e.target.matches("[data-bscanfile]")){ const f = e.target.files && e.target.files[0]; try{ e.target.value = ""; }catch(_){} if(f) void bulkFile(f); return; }
  if(e.target.matches("[data-bscanpr]")){ bulkUpd(e.target.dataset.bscanpr, r => ({...r, pi:+e.target.value})); return; }
});
$("#scanRoot").addEventListener("input", e => {
  if(e.target.id==="bscanPage" || e.target.id==="bscanSlot") return bulkStartFromFields();
  if(e.target.matches("[data-bscanq]")) bulkUpd(e.target.dataset.bscanq, r => ({...r, box:e.target.value}));
  if(e.target.id==="bscanSetQ"){ SCANSETS.open = true; bulkSetsRender(); }
});
$("#scanRoot").addEventListener("keydown", e => {
  if(e.target.closest?.("#bscanSets") && e.key==="Escape" && SCANSETS.open){ e.preventDefault(); e.stopPropagation(); $("#bscanSetQ")?.focus(); bulkSetsOpen(false); return; }
  if(e.key==="Enter" && e.target.id==="bscanSetQ"){ e.preventDefault(); const first = bulkSetsFound()[0]; if(SCANSETS.open && first) bulkSetsAdd(first.id); return; }
  if(e.key==="Enter" && e.target.matches("[data-bscanq]")){ e.preventDefault(); bulkRetype(e.target.dataset.bscanq); }
});
/* Hidden pages turn the camera off (the rows stay); Turn the camera on brings it back. */
document.addEventListener("visibilitychange", () => {
  if(document.hidden && BULK.open && BULK.stream){ bulkStopCamera(); BULK.hidden = true; BULK.base = "The camera is off. Tap Turn the camera on to scan more."; bulkSay(BULK.base); bulkSync(); }
});

/* ---------- centering tool ----------
   Check centering: a photo of the front and one of the back, checked here on the device and never uploaded. The card's
   edge and printed frame are found (public/centering.js), graded against what the graders publish (gradescale.js) and
   looked over for wear (cardwear.js). Every line can be moved. Nothing is saved but a line added to a card's notes. */
const CT = {open:false, cardId:null, side:"front", sides:{front:null, back:null}, picking:{front:false, back:false}, busy:{front:"", back:""}, error:{front:"", back:""},
  adjust:"outer", view:"card", handle:null, step:"fine", gen:{front:0, back:0}, back:null, choices:{}, added:[], focus:null, shown:null, box:null, drag:null, raf:0, timer:{front:0, back:0}};
const CT_SIDES = ["front","back"], CT_NAME = {front:"Front", back:"Back"};
const CT_CORNERS = ["top left","top right","bottom right","bottom left"];
const CT_HANDLES = [...CT_CORNERS.map((name, i) => ({kind:"corner", i, name:`${name} corner`})), ...["top","right","bottom","left"].map((name, i) => ({kind:"edge", i, name:`${name} edge`}))];
const CT_ARROWS = {ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1]};
const CT_STEP = {fine:0.05, coarse:0.5};
const CT_PLACES = ["top edge","right edge","bottom edge","left edge","top left corner","top right corner","bottom right corner","bottom left corner","surface"];
const BACK_CENTER = BACK.layer("center", () => { if(!CT.open) return; centerClose(); if(CT.open) BACK_CENTER.sync(true); });
const ctCard = () => CT.cardId ? S.cards.find(c => c.id===CT.cardId) : null;
const ctPhoto = () => CT.sides[CT.side];
const ctCap = s => s.charAt(0).toUpperCase() + s.slice(1);

function centerOpen(cardId){
  if(CT.open || BULK.open) return;
  if(FIND.open) closeFind(false);
  Object.assign(CT, {open:true, cardId:cardId||null, side:"front", sides:{front:null, back:null}, picking:{front:false, back:false}, busy:{front:"", back:""}, error:{front:"", back:""},
    adjust:"outer", view:"card", handle:null, step:"fine", back:document.activeElement, choices:{}, added:[], focus:null, shown:null, box:null, drag:null});
  const c = ctCard();
  const seg = (name, label, list) => `<div class="seg" role="group" aria-label="${label}">${list.map(([v, t]) => `<button type="button" data-ct-${name}="${v}" aria-pressed="false">${t}</button>`).join("")}</div>`;
  $("#centerRoot").innerHTML = `<div class="ct" role="dialog" aria-modal="true" aria-labelledby="ctTitle">
    <div class="ct-head"><div><h2 id="ctTitle">Check centering</h2>${c ? `<span class="hint">${esc([c.name||"Unnamed card", metaLine(c)].filter(Boolean).join(" · "))}</span>` : ""}</div><button type="button" class="btn ghost" data-ct="close" aria-label="Close Check centering">✕</button></div>
    <div class="ct-body">
      <div class="ct-left">
        ${seg("side", "Side of the card", [["front","Front"],["back","Back"]])}
        <p class="ct-status" id="ctStatus" aria-live="polite"></p>
        <div id="ctPick"></div>
        <div id="ctWork" hidden>
          <div class="ct-tools">${seg("view", "View", [["card","Card"],["photo","Whole photo"],["close","Close-up"]])}${seg("adjust", "Lines to move", [["outer","Card edge"],["inner","Printed frame"]])}</div>
          <div class="ct-stage" id="ctStage">
            <canvas class="ct-canvas" id="ctCanvas" role="img" aria-label="The photo with the card's edge, the printed frame and any wear marked"></canvas>
            <div id="ctHandles">${CT_HANDLES.map((h, k) => `<button type="button" class="ct-h ct-${h.kind}" data-cth="${k}"><span></span></button>`).join("")}</div>
            <canvas class="ct-loupe" id="ctLoupe" aria-hidden="true" hidden></canvas>
          </div>
          <div class="ct-nudge">
            <label for="ctHandleSel">Handle</label><select id="ctHandleSel"></select>
            <span class="ct-arrows">${[["ArrowLeft","◀","left"],["ArrowUp","▲","up"],["ArrowDown","▼","down"],["ArrowRight","▶","right"]].map(([k, t, w]) => `<button type="button" class="btn" data-ct-nudge="${k}" aria-label="Move ${w}">${t}</button>`).join("")}</span>
            ${seg("step", "Nudge size", [["fine","Fine 0.05 mm"],["coarse","Coarse 0.5 mm"]])}
          </div>
          <div id="ctLines"></div>
          <div class="ct-acts">
            <button type="button" class="btn" data-ct="rotate">Rotate</button>
            <button type="button" class="btn" data-ct="replace">Replace photo</button>
            <button type="button" class="btn" data-ct="auto">Automatic edges</button>
            <button type="button" class="btn" data-ct="refind">Find the frame again</button>
          </div>
        </div>
      </div>
      <div class="ct-right">
        <section id="ctCentering"></section>
        <section id="ctGraders"></section>
        <section id="ctWear"></section>
        <section id="ctCheck"></section>
        ${ctSourcesHTML()}
      </div>
    </div>
    <div class="ct-foot"><span class="hint">Photos stay on this device.</span><span class="ct-acts"><button type="button" class="btn" data-ct="copy">Copy result</button>${c && canEdit() && S.db ? `<button type="button" class="btn primary" data-ct="notes">Add to this card's notes</button>` : ""}</span></div>
  </div>`;
  document.documentElement.style.overflow = "hidden";
  lockPage();
  BACK_CENTER.sync(true);
  ctRender();
  $("#centerRoot [data-ct=close]")?.focus();
}
function ctRelease(P){ if(P?.photo){ P.photo.width = P.photo.height = 0; } }
function centerClose(ask=true){
  if(!CT.open) return;
  if(ask && (CT.sides.front || CT.sides.back) && !confirm("Discard these photos and measurements?")) return;
  CT.open = false; CT.gen.front++; CT.gen.back++; CT.drag = null;
  for(const side of CT_SIDES){ clearTimeout(CT.timer[side]); ctRelease(CT.sides[side]); CT.sides[side] = null; }
  cancelAnimationFrame(CT.raf); CT.raf = 0;
  for(const cv of document.querySelectorAll("#centerRoot canvas")) cv.width = cv.height = 0;
  $("#centerRoot").innerHTML = ""; document.documentElement.style.overflow = FIND.open ? "hidden" : "";
  lockPage();
  BACK_CENTER.sync(false);
  const back = CT.back && document.contains(CT.back) ? CT.back : document.querySelector(`[data-center="${CSS.escape(CT.cardId||"")}"]`) || $("#btnCenter");
  CT.back = null;
  try{ back?.focus({preventScroll:true}); }catch(_){}
}
function ctSourcesHTML(){
  const G = window.BinderGradeScale;
  const limit = (v, row) => v!=null ? String(v) : row.f==null && row.b==null ? "no limit" : "not published";
  return `<details class="ct-sources"><summary>Where the figures come from</summary>
    <p>Read ${esc(G.AS_OF)}. Each figure is the most the larger border may be, out of the two together (55 means 55/45). Graders change their standards; check theirs before you send a card in.</p>
    <p>A photo can't prove a card is exactly 50/50, so the binder accepts up to ${50+G.EVEN}/${50-G.EVEN} where a grader asks for 50/50. Every grader is judged at the most off-centre part of the card, as PSA does.</p>
    <p>Some cards are uneven by design: e-Card sets have a deep left border, and EX Ruby &amp; Sapphire and EX Dragon a deep bottom border.</p>
    ${G.GRADERS.map(g => `<h4>${esc(g.id)}</h4><p class="hint">${esc(g.source)}.</p>${g.notes.map(n => `<p class="hint">${esc(n)}</p>`).join("")}
      <table class="ct-table"><thead><tr><th>Grade</th><th>Front</th><th>Back</th></tr></thead><tbody>${g.rows.map(r => `<tr><th scope="row">${esc(G.rowLabel(r))}</th><td>${limit(r.f, r)}</td><td>${limit(r.b, r)}</td></tr>`).join("")}</tbody></table>`).join("")}
  </details>`;
}

/* ---- the photos ---- */
const ctFrames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
function ctCanvasOf(w, h){ const cv = document.createElement("canvas"); cv.width = w; cv.height = h; return cv; }
const ctPixels = cv => cv.getContext("2d", {willReadFrequently:true}).getImageData(0, 0, cv.width, cv.height).data;
function ctTurn(cv){
  const out = ctCanvasOf(cv.height, cv.width), g = out.getContext("2d", {willReadFrequently:true});
  g.translate(out.width, 0); g.rotate(Math.PI/2); g.drawImage(cv, 0, 0);
  cv.width = cv.height = 0;
  return out;
}
/* What was chosen or added by hand on one side belongs to that photo. */
function ctForget(side){
  for(const k of Object.keys(CT.choices)) if(k.startsWith(side+":")) delete CT.choices[k];
  CT.added = CT.added.filter(a => a.side!==side);
}
async function ctLoad(side, source){
  const gen = ++CT.gen[side], stale = () => !CT.open || CT.gen[side]!==gen;
  CT.busy[side] = "Checking the photo…"; CT.error[side] = ""; CT.picking[side] = false; ctRender();
  try{
    const file = await source(), img = await decodeImage(file);
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    if(!w || !h) throw new Error("decode");
    const fit = window.BinderScan.fitWithin(w, h, 2400), cv = ctCanvasOf(fit.w, fit.h);
    cv.getContext("2d", {willReadFrequently:true}).drawImage(img, 0, 0, fit.w, fit.h);
    try{ img.close && img.close(); }catch(_){}
    if(stale()){ cv.width = cv.height = 0; return; }
    await ctDetect(side, cv, stale);
  }catch(e){
    console.warn("centering: the photo couldn't be opened", e);
    if(!stale()){ CT.error[side] = "That picture couldn't be opened. Use a JPG, PNG or WebP, or take a screenshot of it and choose that."; CT.picking[side] = !!CT.sides[side]; }
  }finally{
    if(!stale()){ CT.busy[side] = ""; ctRender(); }
  }
}
/* Finds the card in a photo (turning one that lies on its side) and looks it over. */
async function ctDetect(side, cv, stale, turn=true){
  const C = window.BinderCentering;
  await ctFrames(); if(stale()) return;
  let rgba = ctPixels(cv), found = C.detect(rgba, cv.width, cv.height);
  if(found.turned && turn){
    cv = ctTurn(cv); rgba = ctPixels(cv); found = C.detect(rgba, cv.width, cv.height);
  }
  if(!found.inner) found = {...found, ...C.findFrame(rgba, cv.width, cv.height, found.outer)};
  // a card still lying on its side (Rotate turns a quarter at a time) is as good as not found: no ratio for it
  const none = found.how==="none" || found.turned;
  const P = {photo:cv, rgba, w:cv.width, h:cv.height, how:none ? "none" : found.how, sideways:found.turned, rise:found.rise, outer:found.outer, inner:found.inner, axes:{...found.axes},
    missing:none ? [] : [...found.missing], doubt:none ? [] : [...found.doubt], weak:[...found.weak], sure:!none && found.sure, moved:false, framed:false, wear:null};
  P.auto = {outer:P.outer, inner:P.inner, axes:{...P.axes}, missing:[...P.missing], doubt:[...P.doubt], weak:[...P.weak], sure:P.sure};
  ctForget(side); ctRelease(CT.sides[side]); CT.sides[side] = P;
  if(CT.side===side){ CT.handle = null; CT.focus = null; CT.box = null; }
  ctWear(side, found.flat);
}
/* Whether the card's edges are known: found for certain, or put there or confirmed by the person. */
const ctKnown = P => !!P && (P.sure || P.moved);
/* Whether a side's frame line can be measured from: not missing, and not in doubt. */
const ctLineOk = (P, side) => !P.missing.includes(side) && !P.doubt.includes(side);
const ctAxes = P => ({x: P.axes.x && ctLineOk(P, "left") && ctLineOk(P, "right"), y: P.axes.y && ctLineOk(P, "top") && ctLineOk(P, "bottom")});
const ctMeasure = P => ctKnown(P) ? window.BinderCentering.measure(P.outer, P.inner, ctAxes(P)) : {x:null, y:null};
function ctWear(side, flat){
  const P = CT.sides[side]; if(!P) return;
  if(!ctKnown(P)){ P.wear = null; return; }
  const C = window.BinderCentering, H = C.toCard(P.outer);
  P.wear = window.BinderCardWear.check({flat: flat || C.warp(P.rgba, P.w, P.h, P.outer), innerMm: P.inner.map(p => C.project(H, p)), axes: ctAxes(P), pxPerMm: C.pxPerMm(P.outer), rise: P.rise, outer: P.outer});
}
/* The wear check again, shortly after the last move. */
function ctLater(side){
  clearTimeout(CT.timer[side]);
  CT.timer[side] = setTimeout(() => { if(!CT.open || !CT.sides[side]) return; ctWear(side); ctResults(); ctDraw(); }, 250);
}

/* ---- drawing ---- */
function ctRender(){
  if(!CT.open) return;
  const side = CT.side, P = ctPhoto(), picking = !P || CT.picking[side], busy = CT.busy[side];
  document.querySelectorAll("#centerRoot [data-ct-side]").forEach(b => b.setAttribute("aria-pressed", b.dataset.ctSide===side));
  $("#ctStatus").textContent = busy || CT.error[side];
  const pick = $("#ctPick"), work = $("#ctWork");
  pick.hidden = !!busy || !picking; work.hidden = !!busy || picking;
  if(!pick.hidden){
    const c = ctCard(), what = side==="front" ? "the front" : "the back";
    pick.innerHTML = `<div class="ct-pick">
      <span class="btn primary filebtn">Take photo<input type="file" accept="image/*" capture="environment" data-ct-file aria-label="Take a photo of ${what}"></span>
      <span class="btn filebtn">Choose photo<input type="file" accept="image/*" data-ct-file aria-label="Choose a photo of ${what}"></span>
      ${c?.imageId ? `<button type="button" class="btn" data-ct="cardphoto">Use this card's photo</button>` : ""}
      ${P ? `<button type="button" class="btn ghost" data-ct="keep">Keep this photo</button>` : ""}
    </div>
    <p class="hint">For ${what} of the card:</p>
    <ul class="ct-tips hint"><li>Take it out of its sleeve and lay it flat.</li><li>Put it on a plain, dark surface.</li><li>Shoot from straight above and fill the picture with the card.</li><li>Use good light and no flash.</li></ul>`;
  }
  ctControls(); ctLines(); ctResults(); ctSettle();
}
const ctQuad = P => CT.adjust==="outer" ? P.outer : P.inner;
/* The handles the chosen lines have: a frame edge needs its border, a frame corner both. */
function ctShown(k){
  const P = ctPhoto(), h = CT_HANDLES[k];
  if(CT.adjust==="outer") return true;
  if(h.kind==="corner") return P.axes.x && P.axes.y;
  return h.i%2 ? P.axes.x : P.axes.y;
}
const ctHandleName = k => `${CT.adjust==="outer" ? "Card edge" : "Printed frame"}, ${CT_HANDLES[k].name}`;
function ctControls(){
  const P = ctPhoto(); if(!P) return;
  for(const [name, value] of [["view", CT.view], ["adjust", CT.adjust], ["step", CT.step]]){
    document.querySelectorAll(`#centerRoot [data-ct-${name}]`).forEach(b => b.setAttribute("aria-pressed", b.getAttribute(`data-ct-${name}`)===value));
  }
  if(CT.handle!=null && !ctShown(CT.handle)) CT.handle = null;
  document.querySelectorAll("#ctHandles .ct-h").forEach(b => {
    const k = +b.dataset.cth;
    b.hidden = !ctShown(k); b.setAttribute("aria-label", ctHandleName(k)); b.classList.toggle("on", k===CT.handle); b.classList.toggle("frame", CT.adjust==="inner");
  });
  const sel = $("#ctHandleSel");
  sel.innerHTML = `<option value="">Choose a corner or edge</option>` + CT_HANDLES.map((h, k) => ctShown(k) ? `<option value="${k}">${esc(ctCap(h.name))}</option>` : "").join("");
  sel.value = CT.handle==null ? "" : String(CT.handle);
  const h = CT.handle==null ? null : CT_HANDLES[CT.handle];
  document.querySelectorAll("#centerRoot [data-ct-nudge]").forEach(b => {
    const across = b.dataset.ctNudge==="ArrowLeft" || b.dataset.ctNudge==="ArrowRight";
    b.disabled = !h || (h.kind==="edge" && (h.i%2 ? !across : across));
  });
}
function ctLines(){
  const P = ctPhoto(), box = $("#ctLines"); if(!P || !box) return;
  const had = document.activeElement && box.contains(document.activeElement) ? document.activeElement.getAttribute("data-ct-key") : null;
  const notes = [], found = !P.sideways && P.how!=="none";
  if(!ctKnown(P)) notes.push(found
    ? `<p class="ct-warn">${P.how==="cropped" ? "This picture looks cropped to the card. " : ""}Is this the card's edge? Check all four sides, and the frame lines too. <button type="button" class="btn sm" data-ct="edge" data-ct-key="edge">The edge is right</button></p>`
    : `<p class="ct-warn">${P.sideways ? "The card is lying on its side: tap Rotate until it stands upright." : "Couldn't find the card's edges. Drag the corners onto the card."}</p>`);
  if(ctKnown(P) || found){
    const right = s => `<button type="button" class="btn sm" data-ct-ok="${s}" data-ct-key="ok-${s}">It's right as it is</button>`;
    for(const s of P.missing) notes.push(`<p class="ct-warn">The ${s} frame line wasn't found: put it in place. ${right(s)}</p>`);
    for(const s of P.doubt.filter(x => !P.missing.includes(x))) notes.push(`<p class="ct-warn">The ${s} frame line may be wrong: check it in the close-up. ${right(s)}</p>`);
    for(const s of P.weak) notes.push(`<p class="ct-warn">Check the ${s} edge: it was hard to see.</p>`);
  }
  box.innerHTML = notes.join("") + [["x","left and right"],["y","top and bottom"]].map(([a, t]) => `<label class="ct-switch"><input type="checkbox" role="switch" data-ct-noborder="${a}" data-ct-key="nb-${a}" ${P.axes[a]?"":"checked"}><span>No printed border ${t}</span></label>`).join("");
  if(had) (box.querySelector(`[data-ct-key="${had}"]`) || box.querySelector("[data-ct-key]"))?.focus({preventScroll:true});
}
/* The part of the photo the stage shows. */
function ctViewBox(P){
  if(CT.view==="photo") return {x:0, y:0, w:P.w, h:P.h};
  const xs = P.outer.map(p => p[0]), ys = P.outer.map(p => p[1]), x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs)-x, h = Math.max(...ys)-y;
  if(CT.view==="card") return {x:x-w*0.08, y:y-h*0.08, w:w*1.16, h:h*1.16};
  const at = CT.focus || (CT.handle!=null ? window.BinderCentering.handleAt(ctQuad(P), CT_HANDLES[CT.handle]) : [x+w/2, y+h/2]);
  return {x:at[0]-w/8, y:at[1]-w/8, w:w/4, h:w/4};
}
/* The view is worked out again and drawn: after a change, or when a move ends (not during one, so nothing slides away). */
function ctSettle(){
  const P = ctPhoto(); if(!P || $("#ctWork")?.hidden) return;
  CT.box = ctViewBox(P); ctDraw();
}
function ctFrame(){
  if(CT.raf) return;
  CT.raf = requestAnimationFrame(() => { CT.raf = 0; if(!CT.open) return; ctDraw(); ctCentering(); ctGraders(); });
}
/* Where photo pixels fall on the stage. */
function ctPlace(cw, ch){
  const b = CT.box, k = Math.min(cw/b.w, ch/b.h);
  return {k, x:(cw - b.w*k)/2 - b.x*k, y:(ch - b.h*k)/2 - b.y*k};
}
function ctSize(cv, cw, ch){
  const d = window.devicePixelRatio || 1, W = Math.round(cw*d), H = Math.round(ch*d);
  if(cv.width!==W || cv.height!==H){ cv.width = W; cv.height = H; }
  const g = cv.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, cw, ch);
  return g;
}
function ctDraw(){
  const P = ctPhoto(), stage = $("#ctStage"); if(!P || !stage || !CT.box || !stage.clientWidth) return;
  const C = window.BinderCentering, cw = stage.clientWidth, ch = stage.clientHeight, v = ctPlace(cw, ch);
  const g = ctSize($("#ctCanvas"), cw, ch), at = p => [v.x + p[0]*v.k, v.y + p[1]*v.k];
  g.drawImage(P.photo, v.x, v.y, P.w*v.k, P.h*v.k);
  const path = (points, close) => { g.beginPath(); points.map(at).forEach((p, i) => i ? g.lineTo(...p) : g.moveTo(...p)); if(close) g.closePath(); };
  const stroke = (color, dash=[]) => { g.setLineDash(dash); g.lineWidth = 3.5; g.strokeStyle = "rgba(0,0,0,.65)"; g.stroke(); g.lineWidth = 1.5; g.strokeStyle = color; g.stroke(); g.setLineDash([]); };
  const accent = getComputedStyle(stage).getPropertyValue("--accent").trim() || "#F2B705";
  path(P.outer, true); stroke(accent, ctKnown(P) ? [] : [6,5]);
  for(let i=0;i<4;i++) if(i%2 ? P.axes.x : P.axes.y){ path([P.inner[i], P.inner[(i+1)%4]]); stroke("#27D3F5", ctLineOk(P, C.SIDES[i]) ? [] : [6,5]); }
  if(ctKnown(P)){
    const to = C.toPhoto(P.outer);
    for(const f of ctFindings(CT.side)){
      if(!f.marks.length || (f.level===0 && f.kind!=="mark" && f.key!==CT.shown)) continue;
      for(const m of f.marks){
        path([[m.x, m.y], [m.x+m.w, m.y], [m.x+m.w, m.y+m.h], [m.x, m.y+m.h]].map(p => C.project(to, p)), true);
        stroke("#FF453A", f.level===0 ? [4,3] : []);
      }
    }
  }
  const quad = ctQuad(P);
  document.querySelectorAll("#ctHandles .ct-h").forEach(b => {
    const h = CT_HANDLES[+b.dataset.cth], p = at(C.handleAt(quad, h));
    b.style.left = p[0]+"px"; b.style.top = p[1]+"px";
    // one off the stage can't be taken hold of; it stays reachable by keyboard and from the list
    b.classList.toggle("off", p[0]<0 || p[1]<0 || p[0]>cw || p[1]>ch);
    if(h.kind==="edge"){ const a = quad[h.i], z = quad[(h.i+1)%4]; b.firstElementChild.style.transform = `rotate(${Math.atan2(z[1]-a[1], z[0]-a[0])}rad)`; }
  });
  ctLoupe(v, cw);
}
/* 4 mm of the card around the chosen handle, in the corner away from it. */
function ctLoupe(v, cw){
  const P = ctPhoto(), loupe = $("#ctLoupe");
  loupe.hidden = CT.handle==null;
  if(loupe.hidden) return;
  const C = window.BinderCentering, p = C.handleAt(ctQuad(P), CT_HANDLES[CT.handle]), src = 4*C.localScale(P.outer, p), size = 132;
  loupe.classList.toggle("right", v.x + p[0]*v.k < cw/2);
  const g = ctSize(loupe, size, size);
  g.drawImage(P.photo, p[0]-src/2, p[1]-src/2, src, src, 0, 0, size, size);
  g.beginPath(); g.moveTo(size/2, 0); g.lineTo(size/2, size); g.moveTo(0, size/2); g.lineTo(size, size/2);
  g.lineWidth = 3; g.strokeStyle = "rgba(0,0,0,.55)"; g.stroke(); g.lineWidth = 1; g.strokeStyle = CT.adjust==="outer" ? "#F2B705" : "#27D3F5"; g.stroke();
}

/* ---- moving the lines ---- */
/* Frame lines the person has put right, or said are right, are neither missing nor in doubt. */
function ctSettled(P, sides){
  P.missing = P.missing.filter(s => !sides.includes(s));
  P.doubt = P.doubt.filter(s => !sides.includes(s));
}
/* The sides a handle moves: a corner takes two. */
const ctTouched = h => (h.kind==="corner" ? [h.i, (h.i+3)%4] : [h.i]).map(i => window.BinderCentering.SIDES[i]);
function ctSetQuad(h, quad){
  const P = ctPhoto(); if(quad===ctQuad(P)) return false;
  const sides = ctTouched(h);
  if(CT.adjust==="outer"){ P.outer = quad; P.moved = true; P.weak = P.weak.filter(s => !sides.includes(s)); }
  else{ P.inner = quad; P.framed = true; ctSettled(P, sides); }
  CT.focus = null;
  return true;
}
/* A move has ended. A frame looked for around an outline that wasn't sure isn't worth keeping: it's looked for again where the card is now. */
function ctMoved(){
  const P = ctPhoto();
  if(CT.adjust==="outer" && !P.sure && !P.framed) ctRefind();
  ctControls(); ctLines(); ctSettle(); ctResults(); ctLater(CT.side);
}
function ctRefind(){
  const P = ctPhoto(), f = window.BinderCentering.findFrame(P.rgba, P.w, P.h, P.outer);
  P.inner = f.inner; P.axes = {...f.axes}; P.missing = [...f.missing]; P.doubt = [...f.doubt]; P.framed = false; CT.focus = null;
}
function ctNudge(k, dir){
  const P = ctPhoto(), h = CT_HANDLES[k], C = window.BinderCentering;
  if(h.kind==="edge" && (h.i%2 ? !dir[0] : !dir[1])) return;
  if(ctSetQuad(h, C.nudge(ctQuad(P), h, dir, CT_STEP[CT.step], P.outer))){
    const p = C.handleAt(ctQuad(P), h), stage = $("#ctStage"), v = ctPlace(stage.clientWidth, stage.clientHeight), x = v.x+p[0]*v.k, y = v.y+p[1]*v.k;
    ctMoved();
    if(CT.view!=="close" && (x<0 || y<0 || x>stage.clientWidth || y>stage.clientHeight)) ctSettle();
  }
}
function ctChoose(k){
  if(CT.handle===k && !CT.focus) return;
  CT.handle = k; CT.focus = null; ctControls(); ctSettle();
}

/* ---- results ---- */
function ctFindings(side){
  const P = CT.sides[side]; if(!P) return [];
  const found = [...(P.wear?.findings || []), ...CT.added.filter(a => a.side===side)];
  return found.map(f => ({...f, key:`${side}:${f.id}`, level: CT.choices[`${side}:${f.id}`] ?? (f.counts ? f.level : 0)}));
}
function ctResult(){
  const G = window.BinderGradeScale, sides = {}, shares = {}, tols = {};
  let checked = false, unsure = false;
  const levels = [];
  for(const side of CT_SIDES){
    const P = CT.sides[side], m = P ? ctMeasure(P) : null;
    sides[side] = m;
    shares[side] = m && {x: m.x?.share ?? null, y: m.y?.share ?? null};
    tols[side] = m && {x: m.x?.tol ?? 0, y: m.y?.tol ?? 0};
    if(!P) unsure = true;
    if(P?.wear?.checked) checked = true;
    if(P && (!P.wear?.checked || P.wear.unsure.length || P.wear.quality.length)) unsure = true;
    levels.push(...ctFindings(side).map(f => f.level).filter(Boolean));
  }
  if(levels.length) checked = true;
  const graders = G.GRADERS.map(g => {
    const centering = G.centeringGrade(g.id, shares);
    const range = centering || checked ? G.estimate(g.id, {centering, levels, checked, unsure}) : null;
    return {id:g.id, centering, row:centering?.row || null, within:centering && G.centeringRange(g.id, shares, tols), range};
  });
  return {sides, shares, graders, levels, checked, unsure};
}
function ctCentering(){
  const box = $("#ctCentering"); if(!box) return;
  const pair = (P, m, axis, names) => {
    const v = m[axis], label = ctCap(names.join("/"));
    if(v) return `<li><span class="hint">${label}</span> <b>${ctCap(names[0])} ${v.a.toFixed(1)} · ${ctCap(names[1])} ${v.b.toFixed(1)}</b> <span class="hint">(±${v.tol.toFixed(1)})</span></li>`;
    const why = !ctKnown(P) ? `Card edges not ${P.how==="none" ? "set" : "confirmed"}: no ratio` : !P.axes[axis] ? "No printed frame: no ratio" : !ctAxes(P)[axis] ? "Frame line not set: no ratio" : "No border to measure: no ratio";
    return `<li><span class="hint">${label}</span> ${why}</li>`;
  };
  box.innerHTML = `<h3>Centering</h3>` + CT_SIDES.map(side => {
    const P = CT.sides[side];
    if(!P) return `<h4>${CT_NAME[side]}</h4><p class="hint">No photo of the ${side} yet.</p>`;
    const m = ctMeasure(P);
    return `<h4>${CT_NAME[side]}</h4><ul class="ct-ratios" data-ct-ratios="${side}">${pair(P, m, "x", ["left","right"])}${pair(P, m, "y", ["top","bottom"])}</ul>`;
  }).join("");
}
const CT_AXIS = {x:"left/right", y:"top/bottom"};
function ctGraders(){
  const box = $("#ctGraders"); if(!box) return;
  const G = window.BinderGradeScale;
  if(!CT.sides.front && !CT.sides.back){ box.innerHTML = `<h3>Graders</h3><p class="hint">Add a photo to see what each grader's centering figures allow.</p>`; return; }
  const R = ctResult(), one = !CT.sides.front ? "Back only" : !CT.sides.back ? "Front only" : "";
  const figure = (v, row) => v!=null ? `${v}` : row.f==null && row.b==null ? "no limit" : "not published";
  box.innerHTML = `<h3>Graders${one ? ` <span class="ct-tag">${one}</span>` : ""}</h3>
    <p class="hint">The binder's own estimate from photos. Graders publish no measurements for whitening, and a photo can't show everything.</p>
    <ul class="ct-graders">${R.graders.map(x => {
      const c = x.centering, lines = [];
      if(c){
        if(x.within && x.within.best.label!==x.within.worst.label) lines.push(`Within the measuring tolerance it could be ${esc(G.rowLabel(x.within.best))} or ${esc(G.rowLabel(x.within.worst))}.`);
        if(c.heldBy.length) lines.push(`Held back by ${c.heldBy.map(h => `the ${h.side}, ${CT_AXIS[h.axis]}: ${h.share.toFixed(1)}, limit ${h.limit}`).join("; ")}.`);
        if(!c.row.none) lines.push(`Limits for ${esc(G.rowLabel(c.row))}: front ${figure(c.row.f, c.row)}, back ${figure(c.row.b, c.row)}.`);
        if(c.row.sports) lines.push("* CGC states this figure for sports cards only.");
        const more = x.id==="PSA" && G.leeway(R.shares);
        if(more) lines.push(`PSA may allow about 5% more on the front, at its discretion: ${esc(more.label)} is possible.`);
      }
      return `<li data-ct-grader="${x.id}"><div class="ct-grow"><b>${x.id}</b><span>Centering allows <b>${c ? esc(G.rowLabel(c.row)) : "—"}</b></span><span class="ct-est">${x.range ? `${x.range.noCentering ? "Wear only" : "Estimate"} <b>${esc(G.rangeText(x.range))}</b>` : "No estimate"}</span></div>${lines.map(l => `<span class="hint">${l}</span>`).join("")}</li>`;
    }).join("")}</ul>`;
}
const CT_KIND = {whitening:"Whitening", blunt:"Blunt corner", mark:"Possible mark", added:"Added by you"};
const ctKindName = f => f.kind==="whitening" && !f.counts ? "Possible whitening" : CT_KIND[f.kind];
const ctFindingSize = f => f.kind==="whitening" ? (f.mm!=null ? `${f.mm.toFixed(1)} mm long` : `${f.area.toFixed(1)} mm²`) : f.kind==="blunt" ? `${f.mm.toFixed(1)} mm shorter than the others` : f.kind==="mark" ? `${f.mm.toFixed(1)} mm long` : "";
function ctWearList(){
  const box = $("#ctWear"); if(!box) return;
  const had = document.activeElement && box.contains(document.activeElement) ? document.activeElement.getAttribute("data-ct-key") : null;
  const sides = CT_SIDES.filter(s => CT.sides[s]), pick = $("#ctAddSel")?.value;
  if(!sides.length){ box.innerHTML = ""; return; }
  const list = sides.flatMap(side => ctFindings(side).map(f => ({side, f})));
  const none = !list.some(x => x.f.level) && sides.some(s => CT.sides[s].wear?.checked);
  const levels = f => [[0, f.counts ? "Not wear" : "Not counted"], [1,"Slight"], [2,"Moderate"], [3,"Heavy"]].map(([v, t]) => `<option value="${v}"${v===f.level?" selected":""}>${t}</option>`).join("");
  box.innerHTML = `<h3>Wear found</h3>${none ? `<p>${list.length ? "Nothing counted. Set a severity for anything below that is real wear." : `No wear found in the photo${sides.length>1?"s":""}.`}</p>` : ""}
    <ul class="ct-wear">${list.map(({side, f}) => { const what = `${CT_NAME[side]}: ${f.place}, ${ctKindName(f).toLowerCase()}`; return `<li><span class="ct-what"><b>${CT_NAME[side]}: ${esc(ctCap(f.place))}</b><span class="hint">${esc([ctKindName(f), ctFindingSize(f)].filter(Boolean).join(", "))}</span></span>${f.marks.length ? `<button type="button" class="btn sm" data-ct-show="${esc(f.key)}" data-ct-key="show-${esc(f.key)}" aria-label="Show ${esc(what)}">Show</button>` : ""}<select data-ct-level="${esc(f.key)}" data-ct-key="level-${esc(f.key)}" aria-label="Severity, ${esc(what)}">${levels(f)}</select></li>`; }).join("")}</ul>
    <div class="ct-add"><label for="ctAddSel">Add something I can see</label><select id="ctAddSel" data-ct-key="addsel">${sides.map(s => `<optgroup label="${CT_NAME[s]}">${CT_PLACES.map(p => `<option value="${s}|${p}">${CT_NAME[s]}: ${p}</option>`).join("")}</optgroup>`).join("")}</select><button type="button" class="btn" data-ct="add" data-ct-key="add">Add</button></div>`;
  if(pick && box.querySelector(`#ctAddSel option[value="${pick}"]`)) $("#ctAddSel").value = pick;
  if(had) box.querySelector(`[data-ct-key="${CSS.escape(had)}"]`)?.focus({preventScroll:true});
}
function ctCheckList(){
  const box = $("#ctCheck"); if(!box) return;
  const out = [];
  if(!CT.sides.front && !CT.sides.back){ box.innerHTML = ""; return; }
  for(const side of CT_SIDES){
    const P = CT.sides[side];
    if(!P){ out.push(`${CT_NAME[side]}: no photo, so nothing on it was checked.`); continue; }
    if(!P.wear){ out.push(`${CT_NAME[side]}: ${P.how==="none" ? "set" : "confirm"} the card's edges to check wear.`); continue; }
    for(const u of P.wear.unsure) out.push(`${CT_NAME[side]}: ${u.place}: ${u.why}.`);
    for(const q of P.wear.quality) out.push(`${CT_NAME[side]}: ${q}.`);
  }
  box.innerHTML = out.length ? `<h3>Couldn't check</h3><ul class="ct-unsure">${out.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : "";
}
function ctResults(){
  ctCentering(); ctGraders(); ctWearList(); ctCheckList();
  const none = !CT.sides.front && !CT.sides.back;
  document.querySelectorAll("#centerRoot [data-ct=copy], #centerRoot [data-ct=notes]").forEach(b => b.disabled = none);
}
const ctSummary = () => window.BinderGradeScale.summary(ctResult(), today());
async function ctCopy(){
  try{ await navigator.clipboard.writeText(ctSummary()); toast("Result copied"); }
  catch(e){ console.warn(e); toast("This view didn't let the page copy the result."); }
}
async function ctAddNotes(){
  const c = ctCard(); if(!c || !canEdit() || !S.db) return toast("Saving isn't available in this view.");
  const line = ctSummary(), join = old => old ? `${old.replace(/\n+$/, "")}\n${line}` : line;
  const field = S.sel===c.id ? $("#f_notes") : null;
  const typed = !!field && field.value !== field.defaultValue;
  const notes = join(typed ? field.value : c.notes || "");
  if(notes.length > 10000) return toast("This card's notes are full. Shorten them, then add the result.");
  if(typed){ field.value = notes; S.dirty = true; syncSaveButton(); return toast("Added to the notes you're editing. Save changes to keep it."); }
  if(await guard(() => S.db.doc("cards/"+c.id).update({notes, updatedAt:nowISO()}))) toast("Added to this card's notes");
}

/* ---- what's pressed ---- */
function ctShow(key){
  const side = key.slice(0, key.indexOf(":")), f = ctFindings(side).find(x => x.key===key), P = CT.sides[side];
  if(!f || !P || !f.marks.length) return;
  const C = window.BinderCentering, m = f.marks[0];
  CT.side = side; CT.picking[side] = false; CT.view = "close"; CT.handle = null; CT.shown = key;
  CT.focus = C.project(C.toPhoto(P.outer), [m.x + m.w/2, m.y + m.h/2]);
  ctRender();
  $("#ctStage")?.scrollIntoView({block:"nearest"});
}
function ctAction(k){
  const side = CT.side, P = ctPhoto();
  if(k==="close") return centerClose();
  if(k==="cardphoto"){ const c = ctCard(); if(!c?.imageId) return; return void ctLoad(side, async () => { const r = await fetch(imgURL(c.imageId)); if(!r.ok) throw new Error(`photo ${r.status}`); return r.blob(); }); }
  if(k==="keep"){ CT.picking[side] = false; return ctRender(); }
  if(k==="replace"){ CT.picking[side] = true; ctRender(); return $("#ctPick input")?.focus(); }
  if(k==="copy") return void ctCopy();
  if(k==="notes") return void ctAddNotes();
  if(k==="add"){
    const [s, place] = ($("#ctAddSel")?.value || "").split("|"); if(!place) return;
    CT.added.push({side:s, id:`added:${rid()}`, place, kind:"added", level:1, marks:[], counts:true});
    return ctResults();
  }
  if(!P) return;
  if(k==="edge"){ P.moved = true; ctWear(side); ctRender(); return $("#ctStage")?.scrollIntoView({block:"nearest"}); }
  if(k==="rotate"){
    const gen = ++CT.gen[side], stale = () => !CT.open || CT.gen[side]!==gen;
    CT.busy[side] = "Checking the photo…";
    const cv = ctTurn(P.photo); CT.sides[side] = null; ctRender();
    return void ctDetect(side, cv, stale, false).catch(e => { console.error(e); CT.error[side] = "The photo couldn't be checked."; }).finally(() => { if(!stale()){ CT.busy[side] = ""; ctRender(); } });
  }
  if(k==="auto"){
    Object.assign(P, {outer:P.auto.outer, inner:P.auto.inner, axes:{...P.auto.axes}, missing:[...P.auto.missing], doubt:[...P.auto.doubt], weak:[...P.auto.weak], sure:P.auto.sure, moved:false, framed:false});
    CT.focus = null; ctWear(side); return ctRender();
  }
  if(k==="refind"){ ctRefind(); ctWear(side); return ctRender(); }
}
$("#centerRoot").addEventListener("click", e => {
  e.stopPropagation();
  if(!CT.open) return;
  const b = e.target.closest("button"); if(!b) return;
  const d = b.dataset;
  if(d.ct) return ctAction(d.ct);
  if(d.ctSide){ if(CT.side!==d.ctSide){ CT.side = d.ctSide; CT.handle = null; CT.focus = null; ctRender(); } return; }
  if(d.ctView){ CT.view = d.ctView; CT.focus = null; ctControls(); return ctSettle(); }
  if(d.ctAdjust){ CT.adjust = d.ctAdjust; CT.handle = null; CT.focus = null; ctControls(); return ctSettle(); }
  if(d.ctStep){ CT.step = d.ctStep; return ctControls(); }
  if(d.ctNudge && CT.handle!=null) return ctNudge(CT.handle, CT_ARROWS[d.ctNudge]);
  if(d.ctOk){ const P = ctPhoto(); P.framed = true; ctSettled(P, [d.ctOk]); ctLines(); ctSettle(); ctResults(); return ctLater(CT.side); }
  if(d.ctShow) return ctShow(d.ctShow);
  if(d.cth!=null) return ctChoose(+d.cth);
});
$("#centerRoot").addEventListener("change", e => {
  if(!CT.open) return;
  const t = e.target;
  if(t.matches("[data-ct-file]")){ const f = t.files && t.files[0]; try{ t.value = ""; }catch(_){} if(f) void ctLoad(CT.side, async () => f); return; }
  if(t.id==="ctHandleSel"){ CT.handle = null; if(t.value!=="") return ctChoose(+t.value); ctControls(); return ctDraw(); }
  if(t.dataset.ctNoborder){
    const P = ctPhoto(), axis = t.dataset.ctNoborder, sides = axis==="x" ? ["left","right"] : ["top","bottom"];
    P.axes = {...P.axes, [axis]: !t.checked};
    ctSettled(P, sides);
    // a border that wasn't found has its lines at a stand-in place: they need putting right before they count
    if(!t.checked && !P.auto.axes[axis]) P.missing.push(...sides);
    ctControls(); ctLines(); ctSettle(); ctResults(); return ctLater(CT.side);
  }
  if(t.dataset.ctLevel){ CT.choices[t.dataset.ctLevel] = +t.value; ctResults(); return ctDraw(); }
});
$("#centerRoot").addEventListener("keydown", e => {
  const h = e.target.closest?.(".ct-h"), dir = CT_ARROWS[e.key];
  if(!CT.open || !h || !dir || e.ctrlKey || e.metaKey || e.altKey) return;
  e.preventDefault();
  const k = +h.dataset.cth, step = CT.step;
  if(CT.handle!==k) ctChoose(k);
  if(e.shiftKey) CT.step = "coarse";
  ctNudge(k, dir);
  CT.step = step; ctControls();
});
$("#centerRoot").addEventListener("focusin", e => {
  const h = e.target.closest?.(".ct-h");
  if(CT.open && h && !CT.drag) ctChoose(+h.dataset.cth);
});
$("#centerRoot").addEventListener("pointerdown", e => {
  const b = e.target.closest(".ct-h"); if(!CT.open || !b || e.button>0 || CT.drag) return;
  e.preventDefault();
  const stage = $("#ctStage"), k = +b.dataset.cth;
  CT.drag = {id:e.pointerId, x:e.clientX, y:e.clientY, k, quad:ctQuad(ctPhoto()), scale:ctPlace(stage.clientWidth, stage.clientHeight).k, moved:false};
  try{ b.setPointerCapture(e.pointerId); }catch(_){}
  b.focus({preventScroll:true});
  CT.handle = k; CT.focus = null; ctControls(); ctDraw();
});
$("#centerRoot").addEventListener("pointermove", e => {
  const d = CT.drag; if(!d || e.pointerId!==d.id) return;
  e.preventDefault();
  const h = CT_HANDLES[d.k], C = window.BinderCentering, move = h.kind==="corner" ? C.moveCorner : C.moveEdge;
  const dx = (e.clientX - d.x)/d.scale, dy = (e.clientY - d.y)/d.scale;
  if(!dx && !dy && !d.moved) return;
  if(ctSetQuad(h, move(d.quad, h.i, dx, dy))){ d.moved = true; ctFrame(); }
});
const ctDrop = e => {
  const d = CT.drag; if(!d || e.pointerId!==d.id) return;
  CT.drag = null;
  if(d.moved) return ctMoved();
  ctSettle();
};
$("#centerRoot").addEventListener("pointerup", ctDrop);
$("#centerRoot").addEventListener("pointercancel", ctDrop);
window.addEventListener("resize", () => { if(CT.open) ctDraw(); });

/* The binder chooser: a choice re-renders the button; prices arriving while it has focus wait until it's left. */
$("#findRoot").addEventListener("change", e => {
  if(e.target.matches("[data-scanauto]")) return autoSwitched(e.target, SCAN, "#scanFrame", "#findScan .scan-view", scanLineup, scanSay);
  if(e.target.matches("[data-scanfile]")){ const f = e.target.files && e.target.files[0]; try{ e.target.value = ""; }catch(_){} if(f) void scanFile(f); return; }
  if(e.target.id!=="lk_bin" || !FIND.look) return;
  FIND.look.addTo = e.target.value; FIND.look.held = false; findRender(); $("#lk_bin")?.focus();
});
const holdKindOf = el => window.BinderLookup.holdKind(el?.id, el?.dataset?.find);
$("#findRoot").addEventListener("focusout", e => {
  const look = FIND.look;
  if(!look?.held) return;
  const from = holdKindOf(e.target);
  if(from==="other") return;
  // Chooser to Add (or to nothing, as a tap on Add is on iOS) keeps the wait: a re-render would swallow the tap. The next click elsewhere, or leaving Add, shows what arrived.
  if(window.BinderLookup.keepAfterBlur(from, e.relatedTarget ? holdKindOf(e.relatedTarget) : "none")) return;
  look.held = false;
  setTimeout(() => lookRefresh(look), 0);
});
$("#findRoot").addEventListener("keydown", e => { if(e.key==="Enter" && e.target.id==="lw_buy"){ e.preventDefault(); void lookWatch(); } });
/* Any card → Watch price: the card (in the printing chosen) goes on the watchlist, watched to buy */
async function lookWatch(){
  const L = FIND.look, c = L?.card; if(!c || !canEdit() || !S.db) return;
  const buy = W.parsePrice($("#lw_buy")?.value);
  if(buy==null || Number.isNaN(buy)){ toast("Type the price you'd buy it at, like 5 or 4.50."); $("#lw_buy")?.focus(); return; }
  if(unsaved()) return toast("Save or discard the card you're editing first.");
  const fields = {...window.BinderLookup.draftFields(c, c.printings[L.pi]), language:window.BinderLanguage.label(c.id), condition:"Near Mint", grader:"Raw"};
  const id = rid();
  if(!(await guard(() => S.db.collection("cards").doc(id).set(W.watchlistCard(fields, buy, nowISO()))))) return;
  closeFind(false);
  S.binderId = "__watch"; S.found = {id, until:Date.now()+FOUND_MS}; persistNav(); render();
  toast(`Watching ${fields.name}: an email when it's ${money(buy)} or less. Its price comes in a moment.`);
}
$("#findRoot").addEventListener("pointermove", e => {
  const li = e.target.closest && e.target.closest(".find-item"); if(!li || e.pointerType!=="mouse") return;
  const k = +li.dataset.fi; if(k!==FIND.i){ FIND.i = k; document.querySelectorAll("#findList .find-item").forEach((x,j) => x.classList.toggle("cur", j===k)); }
});

/* ---------- pricing ---------- */
/* Pricing (button next to Find a card): what one binder, the loose cards or the whole collection was
   worth over a date range, with the List view's filters, a chart and the cards (or sets, binders,
   owners) that moved most. The numbers come from portfolio.js. */
const PV_KEEP = ["open","scope","range","from","to","filt","filtOpen","group","sort"];
const PV = {open:false, scope:"all", range:"30d", from:"", to:"", filtOpen:false, group:"card", sort:"change", all:false, hover:null,
  ...store.get("pv", {})};
PV.filt = {...window.BinderFilter.EMPTY, ...(PV.filt||{})};
const pvSave = () => store.set("pv", Object.fromEntries(PV_KEEP.map(k=>[k, PV[k]])));
const PV_STATUSES = STATUSES.filter(([k]) => k!=="sold" && k!=="traded");
const PV_GROUPS = [["card","Cards"],["set","Sets"],["binder","Binders"],["owner","Owners"]];
const PV_SORTS = [["change","Biggest move ($)"],["pct","Biggest move (%)"],["gain","Change: high to low"],["drop","Change: low to high"],["pctGain","%: high to low"],["pctDrop","%: low to high"],
  ["value","Value: high to low"],["valueLow","Value: low to high"],["start","Start: high to low"],["startLow","Start: low to high"]];
const PV_KEYS = {set: c => window.BinderFilter.setOf(c) || "No set", binder: c => binderById(c.binderId)?.name || "Not in a binder", owner: c => c.owner || "Not set"};
const dLabel = (d, year=true) => new Date(d+"T12:00:00Z").toLocaleDateString(undefined, {month:"short", day:"numeric", ...(year?{year:"numeric"}:{}), timeZone:"UTC"});
const pctText = p => p==null || !isFinite(p) ? "—" : (p>=0?"+":"−") + Math.abs(p).toFixed(1) + "%";
const tone = n => n>0.004 ? "pos" : n<-0.004 ? "neg" : "";
const pvValue = (c, p) => { const a = window.BinderCondition.adjust(c, p, S.settings); return a==null ? null : toCAD({...p, amount:a}); };

function openPricing(){ PV.open = true; PV.hover = null; pvSave(); if(SV.open){ SV.open = false; svSave(); } render(); window.scrollTo({top:0}); }
function closePricing(){ PV.open = false; PV.hover = null; pvSave(); render(); }

/* everything the view shows, for the current scope, range and filters */
function pvData(){
  if(PV.scope!=="all" && PV.scope!=="__loose" && !binderById(PV.scope)) PV.scope = "all";
  const base = PV.scope==="all" ? binderCards() : PV.scope==="__loose" ? looseCards() : cardsIn(PV.scope);
  const P = window.BinderPortfolio;
  const cards = base.filter(owned).filter(c => window.BinderFilter.match(c, PV.filt, valueOf(c)));
  const items = cards.map(c => ({card:c, hist:P.history(c, pvValue)}));
  const earliest = items.reduce((m,x) => x.hist.length && (!m || x.hist[0].date < m) ? x.hist[0].date : m, "");
  const r = P.range(PV.range, today(), {from:PV.from, to:PV.to}, earliest);
  const series = P.series(items.map(x=>x.hist), r.from, r.to);
  const rows = P.movers(items, r.from, r.to);
  return {base, cards, items, earliest, r, series, rows, ph: base.filter(c=>held(c) && c.placeholder).length};
}

function renderPricing(){
  const v = $("#pricingView"), btn = $("#btnPricing");
  if(btn) btn.setAttribute("aria-pressed", PV.open);
  BACK_VIEW.sync(PV.open || SV.open);
  $("#tabs").hidden = PV.open || SV.open; $("#sheet").hidden = PV.open || SV.open; v.hidden = !PV.open;
  if(!PV.open){ v.innerHTML = ""; return; }
  if(S.mode==="loading"){ v.innerHTML = `<div class="empty-state">Loading…</div>`; return; }
  const a = document.activeElement, keepId = a && a.id && v.contains(a) ? a.id : null;
  const D = pvData(), P = window.BinderPortfolio, {r, series, rows} = D;
  const start = series[0]?.value ?? 0, end = series[series.length-1]?.value ?? 0, change = end - start;
  const vals = series.map(x=>x.value), hi = Math.max(...vals), lo = Math.min(...vals);
  const hiAt = series.find(x=>x.value===hi), loAt = series.find(x=>x.value===lo);
  const nf = window.BinderFilter.count(PV.filt), priced = rows.length;
  const scopeOpts = [["all","All cards"], ...sortedBinders().map(b=>[b.id, b.name]), ...(looseCards().length || PV.scope==="__loose" ? [["__loose","Not in a binder"]] : [])];
  const ranges = P.RANGES.map(([k,l,,title]) => `<button type="button" data-pvrange="${k}" aria-pressed="${PV.range===k}"${title?` title="${esc(title)}"`:""}>${l}</button>`).join("");
  const custom = PV.range==="custom" ? `<span class="pv-dates"><label class="sr-only" for="pv_from">From</label><input id="pv_from" type="date" class="mono" value="${esc(r.from)}" max="${esc(today())}"><span>to</span><label class="sr-only" for="pv_to">To</label><input id="pv_to" type="date" class="mono" value="${esc(r.to)}" max="${esc(today())}"></span>` : "";
  const startsLate = D.earliest && D.earliest > r.from, yr = r.from.slice(0,4)!==r.to.slice(0,4);
  v.innerHTML = `
    <div class="pv-head">
      <div><h2>Pricing</h2><p class="hint">${esc(dLabel(r.from))} to ${esc(dLabel(r.to))} · in CAD, ${window.BinderCondition.scales(S.settings)?"at each card's condition":"at near-mint prices, not scaled by condition"}</p></div>
      <button class="btn" type="button" id="pvClose">‹ Back to binders</button>
    </div>
    <div class="listbar pv-bar" role="group" aria-label="What to show">
      <div class="field pv-scope"><label for="pv_scope" class="sr-only">Cards</label><select id="pv_scope" aria-label="Cards">${opt(scopeOpts, PV.scope)}</select></div>
      <div class="seg" role="group" aria-label="Date range">${ranges}</div>
      ${custom}
      <button class="btn sm${nf?" primary":""}" type="button" id="pvFilt" aria-expanded="${!!PV.filtOpen}" aria-controls="pvPane">Filters${nf?` · ${nf}`:""}</button>
    </div>
    ${PV.filtOpen ? filterPane(D.base.filter(owned), PV.filt, "pf", "pvPane", PV_STATUSES) : ""}
    ${!D.cards.length ? `<div class="empty-state">${D.base.length ? "No cards match. Try fewer filters." : "No cards here yet."}</div>`
    : !priced ? `<div class="empty-state">None of these ${D.cards.length} cards has a price yet.</div>`
    : `<div class="stats pv-stats">
      <div class="stat"><span class="k">Value ${r.to===today()?"now":"on "+esc(dLabel(r.to,yr))}</span><span class="v">${money(end)} <small>${priced}/${D.cards.length} priced</small></span></div>
      <div class="stat"><span class="k">Change since ${esc(dLabel(r.from,yr))}</span><span class="v ${tone(change)}">${signed(change)} <small>${pctText(start>0 ? change/start*100 : null)}</small></span></div>
      <div class="stat"><span class="k">High</span><span class="v">${money(hi)} <small>${esc(dLabel(hiAt.date,yr))}</small></span></div>
      <div class="stat"><span class="k">Low</span><span class="v">${money(lo)} <small>${esc(dLabel(loAt.date,yr))}</small></span></div>
    </div>
    <figure class="pv-chart" id="pvChart" aria-label="Total value from ${esc(dLabel(r.from))} to ${esc(dLabel(r.to))}"></figure>
    <p class="hint pv-note">Each day counts these cards at that day's prices; a card priced only later counts at its first price before then. ${startsLate?`Price history starts ${esc(dLabel(D.earliest))}. `:""}Daily prices are kept for 30 days, then one a week.${D.ph?` ${D.ph} placeholder${D.ph===1?"":"s"} not counted.`:""} Sold and traded cards aren't counted.</p>
    ${pvTable(rows)}`}`;
  pvChart(series);
  if(keepId){ const el = document.getElementById(keepId); if(el) try{ el.focus({preventScroll:true}); }catch(_){} }
}

function pvTable(rows){
  const P = window.BinderPortfolio, isCard = PV.group==="card";
  let list = isCard ? P.sortRows(rows, PV.sort) : P.sortRows(P.groups(rows, PV_KEYS[PV.group]), PV.sort);
  const total = list.length, cut = isCard && !PV.all && total > 50;
  if(cut) list = list.slice(0, 50);
  const head = `<div class="listbar pv-tbar">
      <div class="seg" role="group" aria-label="Show by">${PV_GROUPS.map(([k,l])=>`<button type="button" data-pvgroup="${k}" aria-pressed="${PV.group===k}">${l}</button>`).join("")}</div>
      <div class="field"><label for="pv_sort" class="sr-only">Sort by</label><select id="pv_sort" aria-label="Sort by">${opt(PV_SORTS, PV.sort)}</select></div>
      <span class="hint">${isCard ? `${total} priced card${total===1?"":"s"}` : `${total} ${PV_GROUPS.find(g=>g[0]===PV.group)[1].toLowerCase()} · tap one to see its cards`}</span></div>`;
  const nums = x => `<td class="r mono">${money(x.start)}</td><td class="r mono">${money(x.end)}</td><td class="r mono ${tone(x.change)}">${signed(x.change)}</td><td class="r mono ${tone(x.change)} hide-sm">${pctText(x.pct)}</td>`;
  const body = list.map(x => isCard
    ? `<tr data-pvcard="${esc(x.card.id)}" tabindex="0"><td>${shown(x.card)?`<img class="thumb" src="${imgURL(shown(x.card))}" alt="" loading="lazy">`:`<span class="thumb"></span>`}</td><td class="cellname"><b>${esc(x.card.name||"Unnamed card")}</b><span>${esc([metaLine(x.card), locShort(x.card)].filter(Boolean).join(" · "))}</span></td>${nums(x)}</tr>`
    : `<tr data-pvkey="${esc(x.key)}" tabindex="0"><td class="cellname" colspan="2"><b>${esc(x.key)}</b><span>${x.n} card${x.n===1?"":"s"}</span></td>${nums(x)}</tr>`).join("");
  const by = P.sortColumn(PV.sort);
  const th = (col, l, cls="") => { const on = by && by.col===col;
    return `<th class="r${cls}"${on?` aria-sort="${by.dir>0?"ascending":"descending"}"`:""}><button type="button" data-pvsort="${col}" title="Sort by ${l==="%"?"% change":l.toLowerCase()}">${l}${on?(by.dir>0?" ▲":" ▼"):""}</button></th>`; };
  return `${head}<div class="tablewrap"><table class="pv-table"><thead><tr><th></th><th>${isCard?"Card":PV_GROUPS.find(g=>g[0]===PV.group)[1].replace(/s$/,"")}</th>${th("start","Start")}${th("end","End")}${th("change","Change")}${th("pct","%"," hide-sm")}</tr></thead><tbody>${body}</tbody></table></div>
    ${cut?`<p class="pv-more"><button class="btn sm" type="button" id="pvAll">Show all ${total}</button></p>`:""}`;
}

/* round step for the value axis */
function niceStep(span){ const p = Math.pow(10, Math.floor(Math.log10(span || 1))), f = span/p; return (f<=1?1:f<=2?2:f<=5?5:10) * p; }
function pvChart(series){
  const fig = $("#pvChart"); if(!fig) return;
  const W = Math.max(260, Math.round(fig.clientWidth || 600)), H = W < 500 ? 220 : 270, L = 8, R = 12, T = 48, B = 24; // T leaves room for the readout
  const vals = series.map(x=>x.value); let lo = Math.min(...vals), hi = Math.max(...vals);
  if(hi - lo < Math.max(1, hi*0.02)){ const pad = Math.max(1, hi*0.02); lo -= pad; hi += pad; }
  const step = niceStep((hi - lo) / 3); lo = Math.max(0, Math.floor(lo/step)*step); hi = Math.ceil(hi/step)*step;
  const ticks = []; for(let t = lo; t <= hi + step/2; t += step) ticks.push(t);
  const lbl = t => money(t).replace(/\.00$/,"");
  const yw = Math.max(...ticks.map(t=>lbl(t).length)) * 7 + 8, x0 = L + yw;
  const n = series.length, X = i => n<2 ? (x0 + W - R)/2 : x0 + i*(W - R - x0)/(n-1), Y = v => T + (hi - v)*(H - T - B)/((hi - lo) || 1);
  const pts = series.map((s,i)=>`${X(i).toFixed(1)},${Y(s.value).toFixed(1)}`);
  const xi = n<3 ? [...new Set([0, n-1])] : [0, Math.round((n-1)/2), n-1];
  const last = series[n-1], yr = series[0].date.slice(0,4)!==last.date.slice(0,4);
  fig.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="${esc(fig.getAttribute("aria-label"))}: ${esc(money(series[0].value))} to ${esc(money(last.value))}. Use the arrow keys to read each day.">
      ${ticks.map(t=>`<line class="grid" x1="${x0}" x2="${W-R}" y1="${Y(t).toFixed(1)}" y2="${Y(t).toFixed(1)}"/><text class="ylab" x="${x0-6}" y="${(Y(t)+4).toFixed(1)}" text-anchor="end">${esc(lbl(t))}</text>`).join("")}
      ${xi.map((i,k)=>`<text class="xlab" x="${X(i).toFixed(1)}" y="${H-6}" text-anchor="${k===0&&xi.length>1?"start":i===n-1&&xi.length>1?"end":"middle"}">${esc(dLabel(series[i].date, yr))}</text>`).join("")}
      ${n>1?`<polygon class="area" points="${x0},${Y(lo)} ${pts.join(" ")} ${X(n-1).toFixed(1)},${Y(lo)}"/><polyline class="line" points="${pts.join(" ")}"/>`:""}
      <circle class="end" cx="${X(n-1).toFixed(1)}" cy="${Y(last.value).toFixed(1)}" r="4"/>
      <g class="cross" id="pvCross" hidden><line id="pvCrossLine" y1="${T}" y2="${H-B}"/><circle id="pvCrossDot" r="4"/></g>
    </svg><div class="pv-tip" id="pvTip" hidden></div>`;
  const svg = fig.querySelector("svg"), tip = $("#pvTip");
  const show = i => {
    if(i==null){ $("#pvCross").setAttribute("hidden",""); tip.hidden = true; PV.hover = null; return; }
    i = Math.max(0, Math.min(n-1, i)); PV.hover = i;
    const s = series[i], x = X(i), y = Y(s.value), d = s.value - series[0].value;
    $("#pvCross").removeAttribute("hidden");
    $("#pvCrossLine").setAttribute("x1", x); $("#pvCrossLine").setAttribute("x2", x);
    $("#pvCrossDot").setAttribute("cx", x); $("#pvCrossDot").setAttribute("cy", y);
    tip.hidden = false; tip.textContent = "";
    const b = document.createElement("b"); b.textContent = money(s.value);
    const sm = document.createElement("span"); sm.textContent = `${dLabel(s.date)} · ${signed(d)}`;
    tip.append(b, sm);
    const tw = tip.offsetWidth; tip.style.left = Math.max(0, Math.min(W - tw, x - tw/2)) + "px";
  };
  const at = e => { const b = svg.getBoundingClientRect(), px = (e.clientX - b.left) * W / b.width; return n<2 ? 0 : Math.round((px - x0) / ((W - R - x0)/(n-1))); };
  svg.addEventListener("pointermove", e => show(at(e)));
  svg.addEventListener("pointerdown", e => show(at(e)));
  svg.addEventListener("pointerleave", e => { if(e.pointerType==="mouse") show(null); });
  svg.addEventListener("blur", () => show(null));
  svg.addEventListener("keydown", e => {
    const k = {ArrowLeft:-1, ArrowRight:1}[e.key];
    if(k){ e.preventDefault(); show(PV.hover==null ? (k<0 ? n-1 : 0) : PV.hover + k); }
    else if(e.key==="Home" || e.key==="End"){ e.preventDefault(); show(e.key==="Home" ? 0 : n-1); }
  });
  if(PV.hover!=null && PV.hover < n) show(PV.hover);
}
let pvResizeT;
window.addEventListener("resize", () => { if(!PV.open) return; clearTimeout(pvResizeT); pvResizeT = setTimeout(() => { if(PV.open && S.mode!=="loading") pvChart(pvData().series); }, 150); });

$("#pricingView").addEventListener("click", e => {
  const t = e.target;
  if(t.closest("#pvClose")) return closePricing();
  const rg = t.closest("[data-pvrange]");
  if(rg){ const k = rg.dataset.pvrange; if(k==="custom" && PV.range!=="custom"){ const D = pvData(); PV.from = D.r.from; PV.to = D.r.to; } PV.range = k; PV.hover = null; pvSave(); return renderPricing(); }
  if(t.closest("#pvFilt")){ PV.filtOpen = !PV.filtOpen; pvSave(); return renderPricing(); }
  if(t.closest("#pfClear")){ PV.filt = {...window.BinderFilter.EMPTY}; pvSave(); return renderPricing(); }
  const g = t.closest("[data-pvgroup]"); if(g){ PV.group = g.dataset.pvgroup; PV.all = false; pvSave(); return renderPricing(); }
  if(t.closest("#pvAll")){ PV.all = true; return renderPricing(); }
  const so = t.closest("[data-pvsort]"); if(so){ PV.sort = window.BinderPortfolio.columnSort(so.dataset.pvsort, PV.sort); pvSave(); renderPricing(); document.querySelector(`#pricingView [data-pvsort="${so.dataset.pvsort}"]`)?.focus({preventScroll:true}); return; }
  const cr = t.closest("[data-pvcard]"); if(cr) return openCard(cr.dataset.pvcard);
  const gr = t.closest("[data-pvkey]");
  if(gr){
    const k = gr.dataset.pvkey;
    if(PV.group==="binder") PV.scope = sortedBinders().find(b=>b.name===k)?.id || "__loose";
    else if(PV.group==="set") PV.filt = {...PV.filt, set: k==="No set" ? "" : k};
    else if(PV.group==="owner") PV.filt = {...PV.filt, owners: [OWNERS.find(o=>o[1]===k)?.[0] ?? ""]};
    PV.group = "card"; PV.hover = null; pvSave(); renderPricing(); window.scrollTo({top:0, behavior: reduceMotion() ? "auto" : "smooth"}); return;
  }
});
$("#pricingView").addEventListener("change", e => {
  const t = e.target;
  if(t.id==="pv_scope"){ PV.scope = t.value; PV.hover = null; }
  else if(t.id==="pv_sort") PV.sort = t.value;
  else if(t.id==="pv_from" || t.id==="pv_to"){ PV.from = $("#pv_from").value; PV.to = $("#pv_to").value; PV.hover = null; }
  else if(t.closest("#pvPane")) PV.filt = filtersFrom("pf", "pvPane");
  else return;
  pvSave(); renderPricing();
});
$("#pricingView").addEventListener("input", e => {
  if(e.target.id!=="pf_vMin" && e.target.id!=="pf_vMax") return;
  PV.filt = filtersFrom("pf", "pvPane"); pvSave(); clearTimeout(S._pvt); S._pvt = setTimeout(renderPricing, 250);
});
$("#pricingView").addEventListener("keydown", e => {
  const tr = e.target.closest && e.target.closest("tr[data-pvcard],tr[data-pvkey]");
  if(tr && (e.key==="Enter" || e.key===" ")){ e.preventDefault(); tr.click(); }
});

/* ---------- selling ---------- */
/* Selling (button next to Pricing): what sold over a date range, from one binder or all of them, with
   the Pricing view's filters (plus where it sold), the totals, a chart of what sold each day, week or
   month, and the sales added up by occasion, where, set, binder, owner or month. Numbers: selling.js. */
const SV_KEEP = ["open","scope","range","from","to","filt","filtOpen","group","sort"];
const SV = {open:false, scope:"all", range:"all", from:"", to:"", filtOpen:false, group:"card", sort:"latest", all:false, hover:null,
  ...store.get("sv", {})};
SV.filt = {...window.BinderFilter.EMPTY, where:"", ...(SV.filt||{})};
const svSave = () => store.set("sv", Object.fromEntries(SV_KEEP.map(k=>[k, SV[k]])));
const SV_STATUSES = STATUSES.filter(([k]) => k==="sold" || k==="traded");
const SV_GROUPS = [["card","Cards"],["occasion","Occasions"],["where","Where"],["set","Sets"],["binder","Binders"],["owner","Owners"],["month","Months"]];
const SV_SORTS = [["latest","Latest"],["sold","Highest sale"],["profit","Most profit"],["loss","Biggest loss"],["margin","Best margin"],["cards","Most cards"]];
/* the binder a card was sold from: where a quick sell took it from, or where it still is */
const svFrom = x => x.sale.from?.binderId || x.card.binderId || null;
const SV_KEYS = {
  ...window.BinderSelling.KEYS,
  set: x => window.BinderFilter.setOf(x.card) || "No set",
  binder: x => binderById(svFrom(x))?.name || "Not from a binder",
  owner: x => x.card.owner || "Not set"
};
const monthLabel = ym => new Date(ym+"-01T12:00:00Z").toLocaleDateString(undefined, {month:"short", year:"numeric", timeZone:"UTC"});
function svKeyLabel(group, key){
  if(group==="occasion"){ const [d, w] = key.split("|"); return `${w} · ${d ? dLabel(d) : "No date"}`; }
  if(group==="month") return key ? monthLabel(key) : "No date";
  return key;
}
const svNf = () => window.BinderFilter.count(SV.filt) + (SV.filt.where ? 1 : 0);
function closeViews(){ if(PV.open){ PV.open = false; pvSave(); } if(SV.open){ SV.open = false; svSave(); } }
function openSelling(){ SV.open = true; SV.hover = null; svSave(); if(PV.open){ PV.open = false; pvSave(); } render(); window.scrollTo({top:0}); }
function closeSelling(){ SV.open = false; SV.hover = null; svSave(); render(); }

/* everything the view shows, for the current scope, range and filters */
function svData(){
  if(SV.scope!=="all" && SV.scope!=="__loose" && !binderById(SV.scope)) SV.scope = "all";
  const L = window.BinderSelling;
  const all = salesList().map(({c, s}) => ({card:c, sale:s}));
  const base = SV.scope==="all" ? all : all.filter(x => SV.scope==="__loose" ? !binderById(svFrom(x)) : svFrom(x)===SV.scope);
  const matched = base.filter(x => window.BinderFilter.match(x.card, SV.filt, x.sale.soldCAD) && L.matchWhere(x.sale, SV.filt.where));
  const earliest = L.earliest(all);
  const r = window.BinderPortfolio.range(SV.range, today(), {from:SV.from, to:SV.to}, earliest);
  const rows = L.inRange(matched, r.from, r.to, SV.range==="all");
  const per = L.period(r.from, r.to);
  return {all, base, rows, r, per, series: L.series(rows, r.from, r.to, per), t: L.totals(rows), undated: rows.filter(x=>!L.isDate(x.sale.date)).length};
}

function renderSelling(){
  const v = $("#sellingView"), btn = $("#btnSelling");
  if(btn) btn.setAttribute("aria-pressed", SV.open);
  BACK_VIEW.sync(PV.open || SV.open);
  if(SV.open){ $("#tabs").hidden = true; $("#sheet").hidden = true; }
  v.hidden = !SV.open;
  if(!SV.open){ v.innerHTML = ""; return; }
  if(S.mode==="loading"){ v.innerHTML = `<div class="empty-state">Loading…</div>`; return; }
  const a = document.activeElement, keepId = a && a.id && v.contains(a) ? a.id : null;
  const D = svData(), {r, t} = D, nf = svNf();
  const scopeOpts = [["all","All sales"], ...sortedBinders().map(b=>[b.id, b.name]), ...(D.all.some(x=>!binderById(svFrom(x))) || SV.scope==="__loose" ? [["__loose","Not from a binder"]] : [])];
  const ranges = window.BinderPortfolio.RANGES.filter(([k]) => k!=="1d").map(([k,l]) => `<button type="button" data-svrange="${k}" aria-pressed="${SV.range===k}">${l}</button>`).join("");
  const custom = SV.range==="custom" ? `<span class="pv-dates"><label class="sr-only" for="sv_from">From</label><input id="sv_from" type="date" class="mono" value="${esc(r.from)}" max="${esc(today())}"><span>to</span><label class="sr-only" for="sv_to">To</label><input id="sv_to" type="date" class="mono" value="${esc(r.to)}" max="${esc(today())}"></span>` : "";
  const wheres = [...new Set(D.base.map(x=>window.BinderSelling.whereOf(x.sale)))].sort((x,y)=>x.localeCompare(y));
  const whereSel = `<div class="field"><label for="sf_where">Where</label><select id="sf_where"><option value="">Anywhere</option>${opt(wheres, SV.filt.where)}</select></div>`;
  const perWord = {day:"day", week:"week", month:"month"}[D.per];
  const best = t.best;
  v.innerHTML = `
    <div class="pv-head">
      <div><h2>Selling</h2><p class="hint">${esc(dLabel(r.from))} to ${esc(dLabel(r.to))} · in CAD</p></div>
      <button class="btn" type="button" id="svClose">‹ Back to binders</button>
    </div>
    <div class="listbar pv-bar" role="group" aria-label="What to show">
      <div class="field pv-scope"><label for="sv_scope" class="sr-only">Sold from</label><select id="sv_scope" aria-label="Sold from">${opt(scopeOpts, SV.scope)}</select></div>
      <div class="seg" role="group" aria-label="Date range">${ranges}</div>
      ${custom}
      <button class="btn sm${nf?" primary":""}" type="button" id="svFilt" aria-expanded="${!!SV.filtOpen}" aria-controls="svPane">Filters${nf?` · ${nf}`:""}</button>
    </div>
    ${SV.filtOpen ? filterPane(D.base.map(x=>x.card), SV.filt, "sf", "svPane", SV_STATUSES, {valueLabel:"Sold for (CAD)", extra:whereSel, n:nf}) : ""}
    ${!D.all.length ? `<div class="empty-state"><p>No sales yet.</p>${canEdit()?`<p class="hint">Press and hold a card in a binder, then tap Quick sell.</p>`:""}</div>`
    : !D.rows.length ? `<div class="empty-state">${D.base.length ? "No sales match. Try a longer date range or fewer filters." : "Nothing sold from here yet."}</div>`
    : `<div class="stats pv-stats">
      <div class="stat"><span class="k">Sold for</span><span class="v">${money(t.soldFor)} <small>${t.cards} card${t.cards===1?"":"s"} · ${t.sales} sale${t.sales===1?"":"s"}</small></span></div>
      <div class="stat"><span class="k">Profit</span><span class="v ${tone(t.profit)}">${signed(t.profit)} <small>${t.margin==null?"no cost":`${pctText(t.margin)} on ${money(t.cost)}`}</small></span></div>
      <div class="stat"><span class="k">Average per card</span><span class="v">${money(t.avg)}</span></div>
      ${best?`<div class="stat"><span class="k">Best sale</span><span class="v">${money(best.sale.soldCAD)} <small class="sv-best">${esc(best.card.name||"Unnamed card")}</small></span></div>`:""}
    </div>
    <figure class="pv-chart sv-chart" id="svChart" aria-label="What sold each ${perWord}, ${esc(dLabel(r.from))} to ${esc(dLabel(r.to))}"></figure>
    <p class="hint pv-note">Each bar is what sold that ${perWord}. Profit is against what you paid, or the market price when you hadn't logged one, as it was on the day you sold.${t.noCost?` ${t.noCost} card${t.noCost===1?" has":"s have"} neither, so ${t.noCost===1?"isn't":"aren't"} in the profit.`:""}${D.undated?` ${D.undated} sale${D.undated===1?" has":"s have"} no date, so ${D.undated===1?"isn't":"aren't"} in the chart.`:""}</p>
    ${svTable(D.rows)}`}`;
  svChart(D.series, D.per);
  if(keepId){ const el = document.getElementById(keepId); if(el) try{ el.focus({preventScroll:true}); }catch(_){} }
}

function svTable(rows){
  const L = window.BinderSelling, isCard = SV.group==="card";
  const sort = isCard && SV.sort==="cards" ? "sold" : SV.sort;
  let list = isCard ? L.sortRows(rows, sort) : L.sortRows(L.groups(rows, SV_KEYS[SV.group]), sort);
  const total = list.length, cut = !SV.all && total > 50;
  if(cut) list = list.slice(0, 50);
  const gName = SV_GROUPS.find(g=>g[0]===SV.group)[1];
  const head = `<div class="listbar pv-tbar">
      <div class="seg sv-groups" role="group" aria-label="Show by">${SV_GROUPS.map(([k,l])=>`<button type="button" data-svgroup="${k}" aria-pressed="${SV.group===k}">${l}</button>`).join("")}</div>
      <div class="field"><label for="sv_sort" class="sr-only">Sort by</label><select id="sv_sort" aria-label="Sort by">${opt(isCard ? SV_SORTS.filter(s=>s[0]!=="cards") : SV_SORTS, sort)}</select></div>
      <span class="hint">${isCard ? `${total} card${total===1?"":"s"} sold` : `${total} ${gName==="Where"?"places":gName.toLowerCase()} · tap one to see its sales`}</span></div>`;
  const marginOf = s => s.profit!=null ? window.BinderSelling.margin(s.profit, s.cost) : null;
  const nums = (sold, cost, profit, m) => `<td class="r mono">${money(sold)}</td><td class="r mono hide-sm">${cost==null?"—":money(cost)}</td><td class="r mono ${profit==null?"":tone(profit)}">${signed(profit)}</td><td class="r mono hide-sm ${profit==null?"":tone(profit)}">${pctText(m)}</td>`;
  const body = list.map(x => {
    if(isCard){
      const c = x.card, s = x.sale;
      const meta = [metaLine(c), window.BinderSelling.whereOf(s), s.bundle ? `bundle of ${s.bundle.count}` : s.trade ? (s.trade.with ? `trade with ${s.trade.with}` : "in a trade") : ""].filter(Boolean).join(" · ");
      return `<tr data-svcard="${esc(c.id)}" tabindex="0"><td class="mono sv-date">${esc(s.date ? dLabel(s.date) : "—")}</td><td class="hide-sm">${shown(c)?`<img class="thumb" src="${imgURL(shown(c))}" alt="" loading="lazy">`:`<span class="thumb"></span>`}</td><td class="cellname"><b>${esc(c.name||"Unnamed card")}</b><span>${esc(meta)}</span></td>${nums(s.soldCAD, s.profit==null?null:s.cost, s.profit, marginOf(s))}</tr>`;
    }
    const sub = [`${x.cards} card${x.cards===1?"":"s"}`, x.sales!==x.cards ? `${x.sales} sale${x.sales===1?"":"s"}` : "", SV.group!=="occasion" && SV.group!=="month" && x.last ? `last ${dLabel(x.last)}` : ""].filter(Boolean).join(" · ");
    return `<tr data-svkey="${esc(x.key)}" tabindex="0"><td class="cellname" colspan="3"><b>${esc(svKeyLabel(SV.group, x.key))}</b><span>${esc(sub)}</span></td>${nums(x.soldFor, x.cards>x.noCost?x.cost:null, x.cards>x.noCost?x.profit:null, x.margin)}</tr>`;
  }).join("");
  return `${head}<div class="tablewrap"><table class="pv-table sv-table"><thead><tr>${isCard?`<th>Date</th><th class="hide-sm"></th><th>Card</th>`:`<th colspan="3">${gName==="Where"?"Where":gName.replace(/s$/,"")}</th>`}<th class="r">Sold for</th><th class="r hide-sm">Cost</th><th class="r">Profit</th><th class="r hide-sm">Margin</th></tr></thead><tbody>${body}</tbody></table></div>
    ${cut?`<p class="pv-more"><button class="btn sm" type="button" id="svAll">Show all ${total}</button></p>`:""}`;
}

/* bars: what sold each day, week or month; point at, tap or arrow through them to read each one */
function svChart(series, per){
  const fig = $("#svChart"); if(!fig || !series.length) return;
  const W = Math.max(260, Math.round(fig.clientWidth || 600)), H = W < 500 ? 200 : 240, L = 8, R = 8, T = 48, B = 24;
  const top = Math.max(...series.map(x=>x.soldFor));
  const step = niceStep(Math.max(top, 1) / 3), hi = Math.max(step, Math.ceil(top/step)*step);
  const ticks = []; for(let v = 0; v <= hi + step/2; v += step) ticks.push(v);
  const lbl = v => money(v).replace(/\.00$/,"");
  const yw = Math.max(...ticks.map(v=>lbl(v).length)) * 7 + 8, x0 = L + yw;
  const n = series.length, slot = (W - R - x0) / n, gap = Math.min(Math.max(2, slot*0.25), 12), bw = Math.max(1, slot - gap);
  const X = i => x0 + i*slot + gap/2, Y = v => T + (hi - v)*(H - T - B)/hi, base = Y(0);
  const yr = series[0].start.slice(0,4)!==series[n-1].end.slice(0,4);
  const pLabel = (x, short) => per==="month" ? monthLabel(x.start.slice(0,7)) : per==="week" ? (short ? dLabel(x.start, yr) : `${dLabel(x.start, false)} – ${dLabel(x.end, yr)}`) : dLabel(x.start, short ? yr : true);
  const bar = (x, i) => { if(!(x.soldFor > 0)) return ""; const y = Y(x.soldFor), h = base - y, rr = Math.min(4, bw/2, h);
    return `<path class="bar" data-i="${i}" d="M${X(i).toFixed(1)},${base.toFixed(1)}V${(y+rr).toFixed(1)}q0,-${rr.toFixed(1)} ${rr.toFixed(1)},-${rr.toFixed(1)}h${(bw-2*rr).toFixed(1)}q${rr.toFixed(1)},0 ${rr.toFixed(1)},${rr.toFixed(1)}V${base.toFixed(1)}Z"/>`; };
  const xi = n<3 ? [...new Set([0, n-1])] : [0, Math.round((n-1)/2), n-1];
  fig.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="${esc(fig.getAttribute("aria-label"))}. Use the arrow keys to read each ${per}.">
      ${ticks.map(v=>`<line class="grid" x1="${x0}" x2="${W-R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="ylab" x="${x0-6}" y="${(Y(v)+4).toFixed(1)}" text-anchor="end">${esc(lbl(v))}</text>`).join("")}
      ${xi.map((i,k)=>`<text class="xlab" x="${(X(i)+bw/2).toFixed(1)}" y="${H-6}" text-anchor="${k===0&&xi.length>1?"start":i===n-1&&xi.length>1?"end":"middle"}">${esc(pLabel(series[i], true))}</text>`).join("")}
      <g class="bars">${series.map(bar).join("")}</g>
      <rect class="sv-sel" id="svSel" y="${T-4}" height="${(base-T+4).toFixed(1)}" width="${(slot).toFixed(1)}" rx="4" hidden/>
    </svg><div class="pv-tip" id="svTip" hidden></div>`;
  const svg = fig.querySelector("svg"), tip = $("#svTip"), sel = $("#svSel");
  const show = i => {
    svg.querySelectorAll(".bar.on").forEach(b=>b.classList.remove("on"));
    if(i==null){ sel.setAttribute("hidden",""); tip.hidden = true; svg.classList.remove("hov"); SV.hover = null; return; }
    i = Math.max(0, Math.min(n-1, i)); SV.hover = i;
    const s = series[i];
    sel.removeAttribute("hidden"); sel.setAttribute("x", (X(i)-gap/2).toFixed(1));
    svg.classList.add("hov"); svg.querySelector(`.bar[data-i="${i}"]`)?.classList.add("on");
    tip.hidden = false; tip.textContent = "";
    const b = document.createElement("b"); b.textContent = money(s.soldFor);
    const sm = document.createElement("span"); sm.textContent = pLabel(s, false);
    const sm2 = document.createElement("span"); sm2.textContent = s.cards ? `${s.cards} card${s.cards===1?"":"s"} · profit ${signed(s.profit)}` : "Nothing sold";
    tip.append(b, sm, sm2);
    const tw = tip.offsetWidth, cx = X(i) + bw/2; tip.style.left = Math.max(0, Math.min(W - tw, cx - tw/2)) + "px";
  };
  const at = e => { const b = svg.getBoundingClientRect(), px = (e.clientX - b.left) * W / b.width; return Math.floor((px - x0) / slot); };
  svg.addEventListener("pointermove", e => show(at(e)));
  svg.addEventListener("pointerdown", e => show(at(e)));
  svg.addEventListener("pointerleave", e => { if(e.pointerType==="mouse") show(null); });
  svg.addEventListener("blur", () => show(null));
  svg.addEventListener("keydown", e => {
    const k = {ArrowLeft:-1, ArrowRight:1}[e.key];
    if(k){ e.preventDefault(); show(SV.hover==null ? (k<0 ? n-1 : 0) : SV.hover + k); }
    else if(e.key==="Home" || e.key==="End"){ e.preventDefault(); show(e.key==="Home" ? 0 : n-1); }
  });
  if(SV.hover!=null && SV.hover < n) show(SV.hover);
}
let svResizeT;
window.addEventListener("resize", () => { if(!SV.open) return; clearTimeout(svResizeT); svResizeT = setTimeout(() => { if(SV.open && S.mode!=="loading"){ const D = svData(); svChart(D.series, D.per); } }, 150); });

$("#sellingView").addEventListener("click", e => {
  const t = e.target;
  if(t.closest("#svClose")) return closeSelling();
  const rg = t.closest("[data-svrange]");
  if(rg){ const k = rg.dataset.svrange; if(k==="custom" && SV.range!=="custom"){ const D = svData(); SV.from = D.r.from; SV.to = D.r.to; } SV.range = k; SV.hover = null; svSave(); return renderSelling(); }
  if(t.closest("#svFilt")){ SV.filtOpen = !SV.filtOpen; svSave(); return renderSelling(); }
  if(t.closest("#sfClear")){ SV.filt = {...window.BinderFilter.EMPTY, where:""}; svSave(); return renderSelling(); }
  const g = t.closest("[data-svgroup]"); if(g){ SV.group = g.dataset.svgroup; SV.all = false; svSave(); return renderSelling(); }
  if(t.closest("#svAll")){ SV.all = true; return renderSelling(); }
  const cr = t.closest("[data-svcard]"); if(cr) return openCard(cr.dataset.svcard);
  const gr = t.closest("[data-svkey]");
  if(gr){
    const k = gr.dataset.svkey, P = window.BinderPortfolio;
    if(SV.group==="occasion"){ const [d, w] = k.split("|"); SV.filt = {...SV.filt, where:w}; if(d){ SV.range = "custom"; SV.from = d; SV.to = d; } }
    else if(SV.group==="where") SV.filt = {...SV.filt, where:k};
    else if(SV.group==="month"){ if(k){ SV.range = "custom"; SV.from = k+"-01"; SV.to = P.addDays(window.BinderSelling.bucketOf(P.addDays(k+"-28", 7), "month"), -1); } }
    else if(SV.group==="binder") SV.scope = sortedBinders().find(b=>b.name===k)?.id || "__loose";
    else if(SV.group==="set") SV.filt = {...SV.filt, set: k==="No set" ? "" : k};
    else if(SV.group==="owner") SV.filt = {...SV.filt, owners: [OWNERS.find(o=>o[1]===k)?.[0] ?? ""]};
    SV.group = "card"; SV.hover = null; SV.all = false; svSave(); renderSelling(); window.scrollTo({top:0, behavior: reduceMotion() ? "auto" : "smooth"}); return;
  }
});
$("#sellingView").addEventListener("change", e => {
  const t = e.target;
  if(t.id==="sv_scope"){ SV.scope = t.value; SV.hover = null; }
  else if(t.id==="sv_sort") SV.sort = t.value;
  else if(t.id==="sv_from" || t.id==="sv_to"){ SV.from = $("#sv_from").value; SV.to = $("#sv_to").value; SV.hover = null; }
  else if(t.closest("#svPane")) SV.filt = {...filtersFrom("sf", "svPane"), where: $("#sf_where")?.value || ""};
  else return;
  svSave(); renderSelling();
});
$("#sellingView").addEventListener("input", e => {
  if(e.target.id!=="sf_vMin" && e.target.id!=="sf_vMax") return;
  SV.filt = {...filtersFrom("sf", "svPane"), where: $("#sf_where")?.value || ""}; svSave(); clearTimeout(S._svt); S._svt = setTimeout(renderSelling, 250);
});
$("#sellingView").addEventListener("keydown", e => {
  const tr = e.target.closest && e.target.closest("tr[data-svcard],tr[data-svkey]");
  if(tr && (e.key==="Enter" || e.key===" ")){ e.preventDefault(); tr.click(); }
});

/* ---------- full-screen photo viewer ---------- */
const LB = {open:false, list:[], i:0, fromDrawer:false, back:null, raf:0};
function photoScope(){
  if(S.mode==="loading") return [];
  if(S.view==="list" || S.binderId==="__loose"){ const m = new Map(S.cards.map(c=>[c.id,c])); return S.shown.map(id=>m.get(id)).filter(c=>c && shown(c)); }
  const b = curBinder(); if(!b) return [];
  if(isCase(b)) return caseCards(b).filter(c=>shown(c));
  return cardsIn(b.id).filter(c=>shown(c)).sort((x,y)=>(x.page||0)-(y.page||0) || (x.slot||0)-(y.slot||0));
}
function updatePhotosBtn(){
  const b = $("#btnPhotos"); if(!b) return;
  const n = photoScope().length;
  b.disabled = !n; b.querySelector(".cnt").textContent = n ? String(n) : "";
  b.title = n ? `Flip through ${n} photo${n===1?"":"s"} full screen` : "No card photos here yet";
}
const lbTrack = () => $("#lbTrack");
function lbCaption(c){
  const st = c.status && c.status!=="binder" ? (STATUSES.find(x=>x[0]===c.status)||[,""])[1] : "";
  const v = valueOf(c);
  return `<span class="n">${esc(c.name||"Unnamed card")}</span>
    <span class="m">${esc([metaLine(c), c.rarity].filter(Boolean).join(" · ") || "No set yet")}</span>
    <span class="m">${esc(c.id==="__new" ? "New card" : locShort(c))}${st?` · ${esc(st)}`:""}</span>
    ${v!=null?`<span class="v">${esc(money(v))}</span>`:""}`;
}
/* only: show just these cards (Find's matches) instead of the current binder's */
function openViewer(startId, only){
  let list = only && only.length ? only : photoScope();
  if(startId && !list.some(c=>c.id===startId)){ const c = selCard(); list = c && shown(c) ? [c] : list; }
  if(!list.length){ toast("No card photos here yet."); return; }
  let i = startId ? list.findIndex(c=>c.id===startId) : (S.view==="pages" && S.binderId!=="__loose" && !isCase(curBinder()) ? list.findIndex(c=>c.page===S.page) : 0);
  if(i<0) i = 0;
  Object.assign(LB, {open:true, list, i, fromDrawer: !!startId && !only, fromFind: !!only, back: document.activeElement});
  const n = list.length;
  const slides = list.map((c,k)=>`<div class="lb-slide" role="group" aria-roledescription="slide" aria-label="${k+1} of ${n}: ${esc(c.name||"Unnamed card")}"><img data-src="${esc(imgURL(shown(c)))}" alt="${esc(c.name||"Card")}" draggable="false"></div>`).join("");
  const thumbs = n>1 ? `<div class="lb-strip" id="lbStrip">${list.map((c,k)=>`<button type="button" class="lb-th" data-lbi="${k}" aria-label="Photo ${k+1}: ${esc(c.name||"Unnamed card")}"><img src="${esc(imgURL(shown(c)))}" alt="" loading="lazy" draggable="false"></button>`).join("")}</div>` : "";
  $("#lbRoot").innerHTML = `<div class="lb" role="dialog" aria-modal="true" aria-label="Card photos">
    <div class="lb-top"><span class="lb-count" id="lbCount" aria-live="polite"></span>
      <div class="lb-acts">${LB.fromFind?`<button type="button" class="lb-btn" data-lb="locate">Show in binder</button>`:""}${LB.fromDrawer?"":`<button type="button" class="lb-btn" data-lb="details">Card details</button>`}<button type="button" class="lb-btn" data-lb="close" aria-label="Close photos">✕ Close</button></div></div>
    <div class="lb-stage">
      <div class="lb-track" id="lbTrack" tabindex="-1">${slides}</div>
      ${n>1?`<button type="button" class="lb-nav prev" data-lb="prev" aria-label="Previous photo">‹</button><button type="button" class="lb-nav next" data-lb="next" aria-label="Next photo">›</button>`:""}
    </div>
    <div class="lb-cap" id="lbCap"></div>
    ${thumbs}</div>`;
  document.documentElement.style.overflow = "hidden";
  const tr = lbTrack();
  tr.addEventListener("scroll", () => { cancelAnimationFrame(LB.raf); LB.raf = requestAnimationFrame(lbSync); }, {passive:true});
  LB.last = -1; lbLoad(i);
  requestAnimationFrame(() => { tr.style.scrollBehavior="auto"; tr.scrollLeft = i * tr.clientWidth; lbSync(true); });
  const cl = $('#lbRoot [data-lb="close"]'); if(cl) cl.focus({preventScroll:true});
}
function lbLoad(i){
  document.querySelectorAll("#lbTrack img").forEach((im,k) => { if(Math.abs(k-i)<=2 && !im.getAttribute("src")) im.src = im.dataset.src; });
}
function lbSync(force){
  const tr = lbTrack(); if(!tr || !LB.open) return;
  const n = LB.list.length, i = Math.min(n-1, Math.max(0, Math.round(tr.scrollLeft / Math.max(1, tr.clientWidth))));
  if(i===LB.last && force!==true) return;
  LB.i = i; LB.last = i; lbLoad(i);
  const c = LB.list[i];
  $("#lbCount").textContent = `${i+1} / ${n}`;
  $("#lbCap").innerHTML = lbCaption(c);
  const lo = $('#lbRoot [data-lb="locate"]'); if(lo) lo.textContent = whereIs(c).act;
  const pv = $('#lbRoot [data-lb="prev"]'), nx = $('#lbRoot [data-lb="next"]');
  if(pv) pv.disabled = i<=0; if(nx) nx.disabled = i>=n-1;
  const strip = $("#lbStrip");
  if(strip){
    strip.querySelectorAll(".lb-th").forEach((b,k) => b.setAttribute("aria-current", k===i));
    const th = strip.children[i];
    if(th){ const l = th.offsetLeft - (strip.clientWidth - th.offsetWidth)/2; strip.scrollTo({left: Math.max(0,l), behavior: force===true ? "auto" : "smooth"}); }
  }
}
function lbGo(k){
  const tr = lbTrack(); if(!tr) return;
  k = Math.min(LB.list.length-1, Math.max(0, k)); lbLoad(k);
  const reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  tr.scrollTo({left: k * tr.clientWidth, behavior: reduce ? "auto" : "smooth"});
}
function closeViewer(){
  if(!LB.open) return;
  LB.open = false; $("#lbRoot").innerHTML = ""; document.documentElement.style.overflow = "";
  const b = LB.back; LB.list = []; if(b && document.contains(b)) try{ b.focus({preventScroll:true}); }catch(_){}
}
$("#lbRoot").addEventListener("click", e => {
  const t = e.target; e.stopPropagation();
  const a = t.closest("[data-lb]");
  if(a){ const k = a.dataset.lb;
    if(k==="close") return closeViewer();
    if(k==="prev") return lbGo(LB.i-1);
    if(k==="next") return lbGo(LB.i+1);
    if(k==="locate"){ const id = LB.list[LB.i]?.id; closeViewer(); if(id) showCard(id); return; }
    if(k==="details"){ const id = LB.list[LB.i]?.id; closeViewer(); if(id && S.cards.some(c=>c.id===id)) openCard(id); return; }
  }
  const th = t.closest("[data-lbi]"); if(th) return lbGo(+th.dataset.lbi);
});
$("#lbRoot").addEventListener("contextmenu", e => { if(e.target.closest(".lb-slide img")) e.preventDefault(); });
window.addEventListener("resize", () => { if(!LB.open) return; const tr = lbTrack(); if(tr){ tr.style.scrollBehavior="auto"; tr.scrollLeft = LB.i * tr.clientWidth; } });

/* ---------- table editor (table.js, expr.js) ----------
   Every card in one table, its details edited in the cells. The rows and their order are set when the
   table opens and when a filter, the expression or the sort changes; edits don't move rows, like a
   spreadsheet. A card shows when it matches the header filters and the expression (when it's on).
   The expression is edited as expr.text and used as expr.applied: typing doesn't filter until Apply. */
const TBL = window.BinderTable, EXPR = window.BinderExpr;
const TB_KEEP = ["filt","sort","cols","expr","saved"];
const TB = {open:false, rows:[], known:new Set(), html:new Map(), colsOpen:false, sortOpen:false, pop:null, stale:false,
  filt:{}, sort:[], cols:{}, expr:{text:"", applied:"", on:true, open:false}, saved:[], ast:null};
{ const s = store.get("table", {}); for(const k of TB_KEEP) if(s && s[k] && typeof s[k]==="object") TB[k] = s[k]; }
if(!Array.isArray(TB.sort)) TB.sort = TB.sort.k ? [TB.sort] : []; // saved before sorting by several columns
TB.expr = EXPR.fromSaved(TB.expr);
if(!Array.isArray(TB.saved)) TB.saved = [];
const tbSave = () => store.set("table", Object.fromEntries(TB_KEEP.map(k=>[k, TB[k]])));
const BACK_TABLE = BACK.layer("table", () => { if(TB.open) closeTable(); });
const tbCtx = {
  options:{language:LANGS, condition:CONDITIONS, grader:GRADERS, status:STATUSES, owner:OWNERS, sealedType:window.BinderSealed.TYPES.map(t=>[t.value, t.label])},
  location: locShort, binder: c => binderById(c.binderId)?.name || "Not in a binder", locKey: SORTS.loc,
  value: valueOf, paid: paidOf, money,
  picture: c => !shown(c) ? "No picture" : shown(c)===c.officialImageId ? "Official image" : "Your photo",
  match: c => { const p = c.pricing;
    if(!p) return {group:"Not looked up yet", text:"Not looked up yet"};
    if(p.source==="off") return {group:"Turned off", text:"Turned off"};
    if(isLinked(p)) return {group:SRC[p.source], text:`${SRC[p.source]}: ${p.title||p.id}${p.set?` · ${p.set}`:""}`};
    return {group:"No match yet", text:"No match yet"}; }
};
/* column widths in px; the name column stays in place while scrolling sideways */
const TB_W = {sealedType:140, name:190, set:170, setCode:90, number:100, rarity:150, variant:140, language:130, condition:145, grader:100, grade:70, artist:150, status:140, owner:100, placeholder:96, notes:280, location:150, released:100, picture:56, value:96, paid:96, match:240};
const tbW = k => k==="name" && window.matchMedia?.("(max-width:640px)").matches ? 150 : TB_W[k] || 120;
const tbRO = () => !S.db || !canEdit();
const tbCols = () => TBL.visible(TB.cols);
const tbCellId = (id, k) => `tc_${id}_${k}`;

function openTable(){
  if(unsaved()) return toast("Save or discard the card you're editing first.");
  if(S.sel) closeDrawer();
  if(S.pick) endPick();
  TB.open = true; TB.colsOpen = false; tbApply(); renderTable(true);
  setTimeout(()=>$("#tblWrap")?.focus({preventScroll:true}), 30);
}
function closeTable(){
  const a = document.activeElement; if(a && a.closest && a.closest("#tableRoot")) a.blur(); // saves the cell being edited
  TB.open = false; TB.colsOpen = false; renderTable(true);
  $("#btnTable")?.focus({preventScroll:true});
}
/* read the expression; one with a mistake doesn't filter until it's fixed */
function tbCompile(){ const r = EXPR.parse(TB.expr.applied); TB.ast = r.error ? null : r.ast; }
tbCompile();
const tbExprOn = () => !!(TB.expr.on && TB.ast);
const tbMatch = c => TBL.matches(c, TB.filt, tbCtx) && (!tbExprOn() || EXPR.test(TB.ast, c, tbCtx));
const tbLevels = () => TBL.levels(TB.sort);
/* which cards show, in order */
function tbApply(){
  const list = binderCards().filter(tbMatch);
  TB.rows = TBL.sort(list, TB.sort, tbCtx).map(c=>c.id);
  TB.known = new Set(binderCards().map(c=>c.id));
}
/* after a change: keep the rows (cards edited out of the filters stay until the filters change),
   drop deleted cards and add new ones that match */
function tbKeepRows(){
  const cards = binderCards(), ids = new Set(cards.map(c=>c.id));
  TB.rows = TB.rows.filter(id => ids.has(id));
  for(const c of cards) if(!TB.known.has(c.id) && tbMatch(c)) TB.rows.push(c.id);
  TB.known = ids;
}

function tbCell(c, col, ro){
  const v = TBL.raw(c, col, tbCtx), k = col.k, cls = `tk-${k}${col.mono?" mono":""}`;
  // A card-only column for a sealed item (or the sealed type of a card) has nothing to show or edit.
  if(!TBL.applies(c, col)) return `<td class="${cls} tro"><span class="hint">—</span></td>`;
  const a = `id="${tbCellId(c.id,k)}" data-tid="${esc(c.id)}" data-tk="${k}" aria-label="${esc(col.h)}: ${esc(c.name||"Unnamed card")}"`;
  if(TBL.locked(c, col)) return `<td class="${cls} tro" title="Set when it was added (its TCGplayer catalog)">${esc(TBL.label(col, v, tbCtx))}</td>`;
  if(col.edit==="select"){
    const list = tbCtx.options[k], known = list.some(o => String(Array.isArray(o)?o[0]:o)===String(v));
    return `<td class="${cls}"><select ${a} ${ro?"disabled":""}>${known?"":`<option value="${esc(v)}" selected>${esc(v)}</option>`}${opt(list, v)}</select></td>`;
  }
  if(col.edit==="bool") return `<td class="${cls} c"><input type="checkbox" ${a} ${v?"checked":""} ${ro?"disabled":""}></td>`;
  if(col.edit==="long") return `<td class="${cls}"><textarea ${a} rows="1" maxlength="${col.max}" ${ro?"readonly":""} spellcheck="true">${esc(v)}</textarea></td>`;
  if(col.edit) return `<td class="${cls}"><input ${a} value="${esc(v)}" maxlength="${col.max}" ${col.suggest?`list="tdl_${k}"`:""} ${ro?"readonly":""} autocomplete="off" spellcheck="false"></td>`;
  if(k==="picture") return `<td class="${cls}">${shown(c)?`<img class="thumb" src="${imgURL(shown(c))}" alt="${esc(tbCtx.picture(c))}" loading="lazy">`:`<span class="thumb" title="No picture"></span>`}</td>`;
  if(k==="match" && isLinked(c.pricing) && c.pricing.url) return `<td class="${cls} tro"><a href="${esc(c.pricing.url)}" target="_blank" rel="noopener">${esc(v)}</a></td>`;
  const txt = TBL.label(col, v, tbCtx);
  return `<td class="${cls} tro${col.num?" r":""}">${txt ? esc(txt) : `<span class="hint">—</span>`}</td>`;
}
function tbRow(c, cols, ro){
  return `<tr data-trow="${esc(c.id)}">${cols.map(col => col.k==="name"
    ? tbCell(c, col, ro).replace(/^(<td[^>]*>)/, `$1<div class="tname">`).replace(/<\/td>$/, `<button class="topen" type="button" data-topen="${esc(c.id)}" aria-label="Open ${esc(c.name||"card")}" title="Open the card: picture, prices, move"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg></button></div></td>`)
    : tbCell(c, col, ro)).join("")}</tr>`;
}
/* a dropdown filter's ticked values, as they read */
function tbPickText(col, f){
  if(!f) return "All";
  const lab = v => v==="" ? (col.edit==="select" ? TBL.label(col, "", tbCtx) || TBL.BLANK : TBL.BLANK) : col.edit==="select" ? TBL.label(col, v, tbCtx) : v;
  const names = f.in.map(lab);
  return (f.not ? "Not " : "") + (names.length > 2 ? `${names.length} values` : names.join(", "));
}
function tbFilterCtl(col){
  const lab = `aria-label="Filter ${esc(col.h)}"`;
  if(col.filter==="pick"){
    const f = TBL.filterOf(col, TB.filt[col.k]), txt = tbPickText(col, f);
    return `<button type="button" class="tfpick${f?.not?" not":""}" id="tf_${col.k}" data-tfp="${col.k}" aria-haspopup="dialog" aria-expanded="${TB.pop?.k===col.k}" aria-label="Filter ${esc(col.h)}: ${esc(txt)}" title="${esc(f ? (f.not?"Not: ":"")+f.in.map(v=>tbPickText(col,{in:[v]})).join(", ") : "Pick one or more")}"><span>${esc(txt)}</span></button>`;
  }
  const f = typeof TB.filt[col.k]==="string" ? TB.filt[col.k] : "", not = f.startsWith("!");
  return `<div class="tftext"><input id="tf_${col.k}" data-tf="${col.k}" type="search" ${lab} list="tdl__blank" value="${esc(f)}" placeholder="${col.filter==="num"?">10, 5-20…":"Filter…"}" autocomplete="off" spellcheck="false"><button type="button" class="tfnot" id="tfn_${col.k}" data-tfnot="${col.k}" aria-pressed="${not}" aria-label="Not: ${esc(col.h)} without this" title="Not: show the cards that don't match (or start the filter with !)">not</button></div>`;
}
function tbHead(cols){
  const lv = tbLevels();
  return `<tr>${cols.map(col => { const i = lv.findIndex(x => x.k===col.k), l = lv[i];
    const arrow = l ? `${l.d<0?" ▼":" ▲"}${lv.length>1?`<sup>${i+1}</sup>`:""}` : "";
    return `<th class="tk-${col.k}${TBL.filterOf(col, TB.filt[col.k])!=null?" on":""}" scope="col" style="width:${tbW(col.k)}px" aria-sort="${i===0?(l.d<0?"descending":"ascending"):"none"}"><button type="button" data-tsort="${col.k}" title="Sort by ${esc(col.h.toLowerCase())} (Shift+click: then by it)">${esc(col.h)}<span aria-hidden="true">${arrow}</span></button>${tbFilterCtl(col)}</th>`; }).join("")}</tr>`;
}
function tbLists(){
  const uniq = a => [...new Set(a.map(x=>String(x??"").trim()).filter(Boolean))].sort((x,y)=>x.localeCompare(y));
  const from = k => k==="rarity" ? uniq([...RARITIES, ...binderCards().map(c=>c.rarity)]) : uniq(binderCards().map(c=>c[k]));
  return TBL.COLUMNS.filter(c=>c.suggest).map(c => `<datalist id="tdl_${c.k}">${from(c.k).map(v=>`<option value="${esc(v)}">`).join("")}</datalist>`).join("")
    + `<datalist id="tdl__blank"><option value="${TBL.BLANK}"><option value="${TBL.FILLED}"></datalist>`;
}
function tbCount(){
  const n = TBL.count(TB.filt), x = tbExprOn(), el = $("#tblCount"), clr = $("#tblClear");
  const nAll = binderCards().length;
  if(el) el.textContent = `${TB.rows.length} of ${nAll} card${nAll===1?"":"s"}${n?` · ${n} filter${n===1?"":"s"}`:""}${x?" · expression":""}`;
  if(clr) clr.disabled = !n && !x;
  const xb = $("#tblExprBtn"); if(xb) xb.classList.toggle("on", x);
  const sb = $("#tblSortBtn"); if(sb) sb.classList.toggle("on", tbLevels().length > 1);
  tbxStatus();
}
function tbColsPane(){
  const box = col => `<label><input type="checkbox" data-tcol="${col.k}" ${tbCols().includes(col)?"checked":""}> ${esc(col.h)}</label>`;
  const extra = TBL.COLUMNS.filter(c=>c.optional), main = TBL.COLUMNS.filter(c=>!c.optional && !c.always);
  return `<div class="tblcols" id="tblCols" role="group" aria-label="Columns" ${TB.colsOpen?"":"hidden"}>
    <p class="hint">Card details</p>${main.map(box).join("")}
    <p class="hint">Off unless you turn them on</p>${extra.map(box).join("")}
    <button class="btn sm ghost" type="button" id="tblColsReset">Default columns</button></div>`;
}
/* the Sort pane: sort by, then by… each level its own way */
function tbSortPane(){
  const lv = tbLevels(), used = new Set(lv.map(l=>l.k));
  const dir = (k, d) => TBL.BY[k].num ? (d<0 ? "▼ High to low" : "▲ Low to high") : k==="location" ? (d<0 ? "▼ Last first" : "▲ First to last") : (d<0 ? "▼ Z to A" : "▲ A to Z");
  const row = (l, i) => `<li><span class="tsn">${i ? "then" : "by"}</span>
    <select id="tsl_${i}" data-tsl="${i}" aria-label="Sort level ${i+1}">${TBL.COLUMNS.filter(c => c.k===l.k || !used.has(c.k)).map(c=>`<option value="${c.k}" ${c.k===l.k?"selected":""}>${esc(c.h)}</option>`).join("")}</select>
    <button class="btn sm" type="button" id="tsd_${i}" data-tsd="${i}" aria-label="Sort level ${i+1}: ${dir(l.k, l.d).slice(2)}, change">${dir(l.k, l.d)}</button>
    <button class="btn sm ghost" type="button" id="tsu_${i}" data-tsu="${i}" aria-label="Move level ${i+1} up" ${i?"":"disabled"}>↑</button>
    <button class="btn sm ghost" type="button" id="tsx_${i}" data-tsx="${i}" aria-label="Remove level ${i+1}" ${lv.length>1 || l.k!=="location" ? "" : "disabled"}>✕</button></li>`;
  return `<div class="tblcols tblsort" id="tblSort" role="group" aria-label="Sort" ${TB.sortOpen?"":"hidden"}>
    <p class="hint">Sort by, then by</p><ol>${lv.map(row).join("")}</ol>
    <div class="tsacts"><button class="btn sm" type="button" id="tsAdd" data-tsadd ${used.size>=TBL.COLUMNS.length?"disabled":""}>+ Then by</button><button class="btn sm ghost" type="button" id="tsReset" data-tsreset>By location</button></div>
    <p class="hint tstip">Click a heading to sort by it; <b>Shift+click</b> adds it as the next level.</p></div>`;
}
function tbSortRedraw(){
  const a = document.activeElement, id = a && a.closest && a.closest("#tblSort") ? a.id : "";
  $("#tblSort").outerHTML = tbSortPane();
  const n = (id && document.getElementById(id)) || $("#tsAdd"); if(id) n?.focus({preventScroll:true});
}
function tbSortSet(lv){ TB.sort = lv; tbSave(); tbApply(); tbDraw(true); if($("#tblSort")) tbSortRedraw(); }
function tbSortClick(t){
  const lv = tbLevels(), el = t.closest("[data-tsd],[data-tsu],[data-tsx]"), i = el ? +(el.dataset.tsd ?? el.dataset.tsu ?? el.dataset.tsx) : -1;
  if(t.closest("[data-tsd]")){ lv[i].d = -lv[i].d; return tbSortSet(lv), true; }
  if(t.closest("[data-tsu]")){ if(i>0) [lv[i-1], lv[i]] = [lv[i], lv[i-1]]; return tbSortSet(lv), true; }
  if(t.closest("[data-tsx]")){ lv.splice(i, 1); return tbSortSet(lv), true; }
  if(t.closest("[data-tsadd]")){ const c = TBL.COLUMNS.find(c => !lv.some(l=>l.k===c.k)); if(c) lv.push({k:c.k, d:c.num?-1:1}); tbSortSet(lv); $(`#tsl_${lv.length-1}`)?.focus(); return true; }
  if(t.closest("[data-tsreset]")){ tbSortSet([]); return true; }
  return false;
}

/* a dropdown filter's list: tick any number of values, or turn it around to none of them */
function tbPopHTML(){
  const k = TB.pop.k, col = TBL.BY[k], f = TBL.filterOf(col, TB.filt[k]) || {in:[], not:false};
  const ch = TBL.choices(binderCards(), col, tbCtx);
  const list = [...ch, ...f.in.filter(v => !ch.some(x=>x.v===v)).map(v => ({v, label: tbPickText(col, {in:[v]}), n:0}))];
  const q = TBL.norm(TB.pop.q || "");
  return `<div class="tfpop" id="tfPop" role="dialog" aria-label="Filter ${esc(col.h)}">
    <div class="tfpop-h"><b>${esc(col.h)}</b><button class="btn ghost sm" type="button" data-tfpclose aria-label="Done">Done</button></div>
    <div class="tfseg" role="radiogroup" aria-label="Show the cards whose ${esc(col.h.toLowerCase())}">
      <label><input type="radio" id="tfpn_0" name="tfpnot" value="" data-tfpnot ${f.not?"":"checked"}> is any of</label>
      <label><input type="radio" id="tfpn_1" name="tfpnot" value="1" data-tfpnot ${f.not?"checked":""}> is none of</label></div>
    ${list.length > 8 ? `<input type="search" id="tfpQ" data-tfpq value="${esc(TB.pop.q||"")}" placeholder="Search ${esc(col.h.toLowerCase())}…" aria-label="Search the ${esc(col.h.toLowerCase())} values" autocomplete="off" spellcheck="false">` : ""}
    <div class="tfpop-list" id="tfpList">${list.map((x, i) => `<label class="tfpv" data-l="${esc(TBL.norm(x.label))}" ${q && !TBL.norm(x.label).includes(q) ? "hidden" : ""}><input type="checkbox" id="tfv_${i}" data-tfv="${esc(x.v)}" ${f.in.includes(x.v)?"checked":""}><span>${esc(x.label)}</span><small>${x.n}</small></label>`).join("") || `<p class="hint">No values yet.</p>`}</div>
    <div class="tfpop-f"><button class="btn sm ghost" type="button" data-tfpall>Tick all${list.length>8?" shown":""}</button><button class="btn sm ghost" type="button" data-tfpclear ${f.in.length?"":"disabled"}>Clear</button></div>
  </div>`;
}
function tbPopOpen(k){
  const w = $("#tblWrap"); TB.pop = {k, q:"", x:w.scrollLeft, y:w.scrollTop}; TB.colsOpen = TB.sortOpen = false; tbPanes();
  const box = $("#tfPopWrap"); box.innerHTML = tbPopHTML();
  const b = document.getElementById("tf_"+k), pop = $("#tfPop");
  if(b){ b.setAttribute("aria-expanded", true); const r = b.getBoundingClientRect(), w = Math.max(240, r.width);
    pop.style.minWidth = w+"px"; pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8))+"px"; pop.style.top = (r.bottom + 4)+"px";
    pop.style.maxHeight = Math.max(220, innerHeight - r.bottom - 16)+"px"; }
  ($("#tfpQ") || pop.querySelector("[data-tfv]") || pop.querySelector("button"))?.focus({preventScroll:true});
}
function tbPopClose(focus){
  if(!TB.pop) return; const k = TB.pop.k; TB.pop = null;
  const box = $("#tfPopWrap"); if(box) box.innerHTML = "";
  const b = document.getElementById("tf_"+k); if(b){ b.setAttribute("aria-expanded", false); if(focus) b.focus({preventScroll:true}); }
}
/* after a tick: the filter changes at once, the list stays open */
function tbPopSet(fn){
  const k = TB.pop.k, col = TBL.BY[k], f = TBL.filterOf(col, TB.filt[k]) || {in:[], not:false};
  const next = fn({in:[...f.in], not:f.not});
  if(next.in.length) TB.filt[k] = next; else delete TB.filt[k];
  tbSave(); tbApply(); tbDraw(true);
  const pop = $("#tfPop"), a = document.activeElement, id = a && pop?.contains(a) ? a.id : "", top = $("#tfpList")?.scrollTop;
  const style = pop?.getAttribute("style");
  pop.outerHTML = tbPopHTML(); const np = $("#tfPop"); np.setAttribute("style", style); if($("#tfpList")) $("#tfpList").scrollTop = top;
  ((id && document.getElementById(id)) || (a && pop?.contains(a) ? $("#tfPop [data-tfpclose]") : null))?.focus({preventScroll:true});
  document.getElementById("tf_"+k)?.setAttribute("aria-expanded", true);
}
function tbPopClick(t){
  if(t.closest("[data-tfpclose]")){ tbPopClose(true); return true; }
  if(t.closest("[data-tfpall]")){ const shown = [...$("#tfpList").querySelectorAll(".tfpv:not([hidden]) [data-tfv]")].map(x=>x.dataset.tfv); tbPopSet(f => ({...f, in:[...new Set([...f.in, ...shown])]})); return true; }
  if(t.closest("[data-tfpclear]")){ tbPopSet(f => ({...f, in:[]})); return true; }
  return false;
}
/* the Columns and Sort panes, and the filter list: one open at a time */
function tbPanes(){
  const c = $("#tblCols"), so = $("#tblSort");
  if(c){ c.hidden = !TB.colsOpen; $("#tblColsBtn").setAttribute("aria-expanded", TB.colsOpen); }
  if(so){ so.hidden = !TB.sortOpen; $("#tblSortBtn").setAttribute("aria-expanded", TB.sortOpen); }
}

/* ---------- the expression editor ---------- */
function tbExprPane(){
  const x = TB.expr, names = TBL.COLUMNS.map(c=>`<option value="${c.k}">${esc(c.h)}</option>`).join("");
  const ex = (src, what) => `<tr><td><button type="button" class="tbxex mono" data-tbxtry="${esc(src)}" title="Try it">${esc(src)}</button></td><td>${what}</td></tr>`;
  return `<section class="tbexpr" id="tbExpr" aria-label="Filter expression" ${x.open?"":"hidden"}>
    <div class="tbx-top"><label class="tbx-on"><input type="checkbox" id="tbxOn" ${x.on?"checked":""}> Filter with this expression</label><span class="tbx-status hint" id="tbxStatus" aria-live="polite"></span></div>
    <textarea id="tbxText" class="mono" rows="2" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="Expression" aria-describedby="tbxStatus" placeholder='set = "30th Celebration" and not owner in (Megan, Both)'>${esc(x.text)}</textarea>
    <div class="tbx-run"><button class="btn sm primary" type="button" id="tbxApply" title="Filter the table with this expression (Enter)">Apply</button><button class="btn sm ghost" type="button" id="tbxRevert" title="Go back to the expression the table is using">Revert</button></div>
    <div class="tbx-err" id="tbxErr" hidden></div>
    <div class="tbx-sug" id="tbxSug" role="group" aria-label="Suggestions"></div>
    <div class="tbx-build" role="group" aria-label="Add a condition">
      <span class="hint">Add</span>
      <label class="tbx-not"><input type="checkbox" id="tbxNot"> not</label>
      <select id="tbxF" aria-label="Column">${names}</select>
      <select id="tbxO" aria-label="Comparison"></select>
      <input id="tbxV" list="tbxVals" aria-label="Value" placeholder="Value" autocomplete="off" spellcheck="false"><datalist id="tbxVals"></datalist>
      <button class="btn sm" type="button" data-tbxadd="and">with and</button><button class="btn sm" type="button" data-tbxadd="or">with or</button>
    </div>
    <div class="tbx-acts">
      <button class="btn sm ghost" type="button" id="tbxFromHead" title="Move the header filters into the expression">Use the header filters</button>
      <button class="btn sm ghost" type="button" id="tbxClear">Clear</button>
      <span class="tbx-savewrap"><button class="btn sm ghost" type="button" id="tbxSaveBtn">Save as…</button><span id="tbxSaveForm" hidden><input id="tbxName" maxlength="40" placeholder="Name" aria-label="Name for this expression" autocomplete="off"><button class="btn sm" type="button" id="tbxSaveGo">Save</button></span></span>
      <span class="tbx-saved" id="tbxSaved"></span>
    </div>
    <details class="tbx-help"><summary>How to write an expression</summary><div class="tablewrap"><table><tbody>
      ${ex('owner = Megan', "is: as shown, or as stored (<b>status = sold</b>, <b>owner = \"Not set\"</b>, <b>location = \"Binder 1\"</b>)")}
      ${ex('owner != Megan', "isn't")}
      ${ex('notes ~ centering', "contains (<b>name:pika</b> works too); <b>!~</b> doesn't contain")}
      ${ex('value >= 10', "more or less: <b>&gt; &gt;= &lt; &lt;=</b> on value, paid, grade, card number, release date")}
      ${ex('released >= 2024-06', "release dates by as much as you give: a year, a month or a day")}
      ${ex('owner in (Megan, Both)', "any of; <b>not in ( … )</b> none of")}
      ${ex('notes is blank', "empty; <b>is not blank</b> filled in")}
      ${ex('grader != Raw and value > 50', "both (a space works too)")}
      ${ex('owner = Megan or owner = Both', "either (<b>and</b> goes before <b>or</b>; use brackets)")}
      ${ex('not (set = Promo or placeholder = yes)', "the opposite (<b>!</b> works too)")}
      ${ex('pikachu "full art"', "words on their own search the name, set, number, rarity, variant, illustrator, grade, owner and notes")}
    </tbody></table></div><p class="hint">Columns go by their heading or key (<b>set code</b> is <b>setcode</b>); quote values with spaces. Case and accents don't matter.</p></details>
  </section>`;
}
/* the editor's state: the mistake in what's being edited, and whether it's applied yet */
function tbxStatus(){
  const st = $("#tbxStatus"); if(!st) return;
  const x = EXPR.editState(TB.expr.text, TB.expr.applied), e = x.error, err = $("#tbxErr");
  const nAll = binderCards().length, of = n => `${n} of ${nAll} card${nAll===1?"":"s"}`;
  if(e){
    const t = TB.expr.text.trim(), a = Math.min(e.at, t.length), b = Math.max(a + 1, Math.min(e.end, t.length));
    err.hidden = false;
    err.innerHTML = `<code>${esc(t.slice(0, a))}<mark>${esc(t.slice(a, b) || " ")}</mark>${esc(t.slice(b))}</code><span>${esc(e.error)}</span>`;
  } else { err.hidden = true; err.innerHTML = ""; }
  if(x.dirty){
    const ast = e ? null : EXPR.parse(TB.expr.text).ast, n = ast ? binderCards().filter(c => EXPR.test(ast, c, tbCtx)).length : nAll;
    st.className = "tbx-status hint " + (e ? "err" : "pending");
    st.textContent = e ? "Not applied: fix the mistake to apply it." : !ast ? "Not applied yet: Apply to stop filtering with an expression." : `Not applied yet: ${of(n)} would match. Apply, or press Enter.`;
  } else {
    const n = TB.ast ? binderCards().filter(c => EXPR.test(TB.ast, c, tbCtx)).length : 0;
    st.className = "tbx-status hint" + (tbExprOn() ? " ok" : "");
    st.textContent = !TB.ast ? "Type an expression, or add conditions below, then Apply." : `${TB.expr.on ? "" : "Off · "}${of(n)} match${n===1?"es":""} it`;
  }
  const ap = $("#tbxApply"), rv = $("#tbxRevert");
  if(ap) ap.disabled = !x.canApply;
  if(rv) rv.hidden = !x.dirty;
  const fh = $("#tbxFromHead"); if(fh) fh.disabled = !TBL.count(TB.filt);
}
/* the suggestions for where the caret is */
function tbxSuggest(){
  const ta = $("#tbxText"), box = $("#tbxSug"); if(!ta || !box) return;
  const r = EXPR.suggest(ta.value, ta.selectionStart, binderCards(), tbCtx);
  TB.sug = r;
  box.innerHTML = r.items.map((x, i) => `<button type="button" class="tbxs${r.kind==="op"||r.kind==="join"?" mono":""}" data-tbxs="${i}" title="${esc(x.hint ? `${x.label}: ${x.hint}` : x.label)}">${esc(x.label)}${x.hint && r.kind!=="value" ? ` <small>${esc(x.hint)}</small>` : ""}</button>`).join("");
}
function tbxSaved(){
  const el = $("#tbxSaved"); if(!el) return;
  el.innerHTML = TB.saved.map((x, i) => `<span class="tbxchip"><button type="button" data-tbxload="${i}" title="${esc(x.text)}">${esc(x.name)}</button><button type="button" data-tbxdel="${i}" aria-label="Delete the saved expression ${esc(x.name)}">×</button></span>`).join("");
}
function tbxBuildOps(){
  const k = $("#tbxF").value, o = $("#tbxO"), cur = o.value;
  o.innerHTML = EXPR.opsFor(k).map(x => `<option value="${esc(x.v)}">${esc(x.hint)} (${esc(x.v.replace(/ \($/, ""))})</option>`).join("");
  if([...o.options].some(x=>x.value===cur)) o.value = cur;
  $("#tbxVals").innerHTML = EXPR.values(binderCards(), k, tbCtx).slice(0, 200).map(x=>`<option value="${esc(x.v)}">${esc(x.label)} (${x.n})</option>`).join("");
  tbxBuildVal();
}
function tbxBuildVal(){
  const op = $("#tbxO").value, v = $("#tbxV");
  v.hidden = /blank$/.test(op);
  v.placeholder = /in \($/.test(op) ? "Values, with commas" : "Value";
}
/* a and b joined by and / or, with brackets where or would bind wrongly */
function tbxJoin(a, b, how){
  a = a.trim(); if(!a) return b;
  const top = EXPR.parse(a).ast;
  return `${how==="and" && top?.type==="or" ? `(${a})` : a} ${how} ${b}`;
}
/* change the text being edited; the table keeps its filter until Apply */
function tbxEdit(text, caret){
  const ta = $("#tbxText"); TB.expr.text = text; tbSave();
  if(ta){ ta.value = text; const p = caret ?? text.length; ta.focus({preventScroll:true}); ta.setSelectionRange(p, p); }
  tbxSuggest(); tbxStatus();
}
/* filter with the expression (the one being edited, or text): false if it has a mistake */
function tbxApply(text){
  if(text != null) TB.expr.text = text;
  if(EXPR.parse(TB.expr.text).error){ tbxEdit(TB.expr.text); toast("Fix the mistake in the expression first."); return false; } // shown where it can be fixed
  TB.expr.applied = TB.expr.text = TB.expr.text.trim(); TB.expr.on = true;
  const ta = $("#tbxText"); if(ta && ta.value !== TB.expr.text) ta.value = TB.expr.text;
  const on = $("#tbxOn"); if(on) on.checked = true;
  tbCompile(); tbSave(); tbApply(); tbDraw(true); tbxSuggest();
  return true;
}
function tbxAdd(how){
  const k = $("#tbxF").value, op = $("#tbxO").value, raw = $("#tbxV").value.trim(), f = EXPR.fieldName(k);
  let term;
  if(/blank$/.test(op)) term = `${f} ${op}`;
  else if(/in \($/.test(op)){ const vs = raw.split(",").map(x=>x.trim()).filter(Boolean); if(!vs.length) return toast("Put the values in first, with commas between them."); term = `${f} ${op}${vs.map(EXPR.quote).join(", ")})`; }
  else { if(!raw && !["=","!="].includes(op)) return toast("Put a value in first."); term = `${f} ${op} ${EXPR.quote(raw)}`; }
  if($("#tbxNot").checked) term = `not ${/ or | and /.test(term) ? `(${term})` : term}`;
  tbxEdit(tbxJoin(TB.expr.text, term, how));
  $("#tbxV").value = ""; $("#tbxNot").checked = false;
}
function tbxClick(t){
  const sg = t.closest("[data-tbxs]");
  if(sg){ const x = TB.sug?.items[+sg.dataset.tbxs]; if(!x) return true;
    const ta = $("#tbxText"), v = ta.value, after = v.slice(TB.sug.to), pad = after && !/^\s/.test(after) && !/[\s(]$/.test(x.insert) ? " " : "";
    tbxEdit(v.slice(0, TB.sug.from) + x.insert + pad + after, TB.sug.from + x.insert.length); return true; }
  const ad = t.closest("[data-tbxadd]"); if(ad){ tbxAdd(ad.dataset.tbxadd); return true; }
  const tr = t.closest("[data-tbxtry]"); if(tr){ tbxEdit(tr.dataset.tbxtry); return true; }
  if(t.closest("#tbxApply")){ tbxApply(); return true; }
  if(t.closest("#tbxRevert")){ tbxEdit(TB.expr.applied); return true; }
  // these change what the table shows, so they apply at once
  // the header filters join the applied expression, which is turned on so they keep filtering: the
  // table shows the same cards if it was on (if it was off, its own conditions filter again too). An
  // edit not applied yet keeps waiting for Apply, with them added too.
  if(t.closest("#tbxFromHead")){ const add = EXPR.fromFilters(TB.filt); if(!add) return true;
    const was = TB.filt, edit = TB.expr.text, dirty = EXPR.editState(edit, TB.expr.applied).dirty, off = !TB.expr.on && !!TB.expr.applied.trim();
    TB.filt = {};
    if(!tbxApply(tbxJoin(TB.expr.applied, add, "and"))){ TB.filt = was; tbxEdit(edit); return true; }
    if(dirty) tbxEdit(tbxJoin(edit, add, "and"));
    toast(off ? "The header filters are in the expression now, and it's on again" : "The header filters are in the expression now");
    return true; }
  if(t.closest("#tbxClear")){ tbxApply(""); $("#tbxText").focus({preventScroll:true}); return true; }
  if(t.closest("#tbxSaveBtn")){ const fm = $("#tbxSaveForm"); if(!TB.expr.text.trim()) return toast("Write an expression to save first."), true; fm.hidden = !fm.hidden; if(!fm.hidden) $("#tbxName").focus(); return true; }
  if(t.closest("#tbxSaveGo")){ tbxSave(); return true; }
  const ld = t.closest("[data-tbxload]"); if(ld){ const x = TB.saved[+ld.dataset.tbxload]; if(x) tbxApply(x.text); return true; }
  const dl = t.closest("[data-tbxdel]"); if(dl){ const i = +dl.dataset.tbxdel, x = TB.saved[i]; if(!x) return true;
    TB.saved.splice(i, 1); tbSave(); tbxSaved(); toast(`Deleted ${x.name}`, {label:"Undo", run: () => { TB.saved.splice(i, 0, x); tbSave(); tbxSaved(); }}); return true; }
  return false;
}
function tbxSave(){
  const name = $("#tbxName").value.trim(), text = TB.expr.text.trim();
  if(!name) return toast("Give it a name.");
  if(!text) return toast("Write an expression to save first.");
  const i = TB.saved.findIndex(x => norm(x.name)===norm(name));
  if(i>=0) TB.saved[i] = {name, text}; else TB.saved.push({name, text});
  TB.saved = TB.saved.slice(-30); tbSave(); tbxSaved();
  $("#tbxName").value = ""; $("#tbxSaveForm").hidden = true; $("#tbxSaveBtn").focus();
  toast(`Saved ${name}`);
}
function tbxToggle(open){
  TB.expr.open = open; tbSave();
  const p = $("#tbExpr"), b = $("#tblExprBtn"); if(!p) return;
  p.hidden = !open; b.setAttribute("aria-expanded", open);
  if(open){ tbxSuggest(); $("#tbxText").focus({preventScroll:true}); }
}

/* keep the cell (or filter) being typed in, with what's typed, across a redraw */
function tbKeepFocus(fn){
  const a = document.activeElement, id = a && a.closest && a.closest("#tableRoot") && a.id ? a.id : "";
  let st = null; if(id) try{ st = {v:a.value, typed: "defaultValue" in a && a.value!==a.defaultValue, s:a.selectionStart, e:a.selectionEnd}; }catch(_){ st = {v:a.value}; }
  fn();
  if(!id) return; const n = document.getElementById(id); if(!n || n===a) return;
  if(st.typed) n.value = st.v;
  n.focus({preventScroll:true}); try{ if(st.s!=null) n.setSelectionRange(st.s, st.e); }catch(_){}
}
function renderTable(full){
  const root = $("#tableRoot");
  BACK_TABLE.sync(TB.open);
  document.documentElement.classList.toggle("tblopen", TB.open);
  $("#btnTable")?.setAttribute("aria-pressed", TB.open);
  if(!TB.open){ root.innerHTML = ""; return; }
  if(full || !$("#tblGrid")){
    root.innerHTML = `<div class="tbl" role="dialog" aria-modal="true" aria-labelledby="tblTitle">
      <div class="tblbar">
        <div class="tbltitle"><h2 id="tblTitle">All cards</h2><span class="hint" id="tblCount" aria-live="polite"></span></div>
        <div class="tblacts">
          <button class="btn sm" type="button" id="tblClear">Clear filters</button>
          <button class="btn sm tbtoggle" type="button" id="tblExprBtn" aria-expanded="${!!TB.expr.open}" aria-controls="tbExpr" title="Filter with an expression: and, or, not, brackets">Expression</button>
          <span class="tblcolwrap"><button class="btn sm tbtoggle" type="button" id="tblSortBtn" aria-expanded="${TB.sortOpen}" aria-controls="tblSort" title="Sort by several columns">Sort</button>${tbSortPane()}</span>
          <span class="tblcolwrap"><button class="btn sm" type="button" id="tblColsBtn" aria-expanded="${TB.colsOpen}" aria-controls="tblCols">Columns</button>${tbColsPane()}</span>
          <button class="btn ghost" type="button" id="tblClose" aria-label="Close the table">✕</button>
        </div>
      </div>
      <p class="tblhint hint">${tbRO() ? "View only: you can look and filter, but not change cards." : "Changes save when you leave a cell.<span class=\"kbdhint\"> <b>Enter</b> saves and goes down, <b>Esc</b> puts the cell back, <b>Alt+Enter</b> starts a new line in notes.</span> ↗ opens the card."}</p>
      ${tbExprPane()}
      <div class="tblwrap" id="tblWrap" tabindex="-1"><table class="tgrid" id="tblGrid"><thead id="tblHead"></thead><tbody id="tblBody"></tbody></table></div>
      <div id="tblLists"></div>
      <div id="tfPopWrap"></div>
    </div>`;
    TB.html.clear(); TB.headHTML = null; TB.pop = null;
    $("#tblWrap").addEventListener("scroll", e => { const w = e.currentTarget; // the list stays by its heading until the table really moves
      if(TB.pop && Math.abs(w.scrollLeft - TB.pop.x) + Math.abs(w.scrollTop - TB.pop.y) > 40 && !window.matchMedia?.("(max-width:640px)").matches) tbPopClose(); }, {passive:true});
    tbxBuildOps(); tbxSaved(); if(TB.expr.open) tbxSuggest();
  } else tbKeepRows();
  tbDraw();
}
/* the header row: only headers that changed are redrawn; the filter being typed in keeps its box */
function tbDrawHead(cols){
  const thead = $("#tblHead"), html = tbHead(cols);
  if(TB.headHTML === html && thead.firstChild) return;
  TB.headHTML = html;
  const old = thead.firstElementChild, a = document.activeElement;
  if(!old || !old.contains(a)){ thead.innerHTML = html; return; }
  const tmp = document.createElement("thead"); tmp.innerHTML = html; const fresh = tmp.firstElementChild;
  if(fresh.children.length !== old.children.length){ a.blur(); thead.innerHTML = html; return; }
  [...old.children].forEach((th, i) => { const n = fresh.children[i]; if(th.outerHTML === n.outerHTML) return;
    if(!th.contains(a)) return th.replaceWith(n.cloneNode(true));
    th.className = n.className; th.setAttribute("aria-sort", n.getAttribute("aria-sort"));
    const was = th.querySelectorAll("button, input"), now = n.querySelectorAll("button, input");
    was.forEach((el, j) => { const f = now[j]; if(!f) return;
      if(el!==a){ if(el.outerHTML!==f.outerHTML) el.replaceWith(f.cloneNode(true)); return; }
      if(el.tagName==="BUTTON"){ for(const at of f.attributes) el.setAttribute(at.name, at.value); el.innerHTML = f.innerHTML; } }); });
}
/* draw the header and rows; only rows that changed are redrawn, and never the cell being edited */
function tbDraw(rebuild){
  const cols = tbCols(), ro = tbRO(), grid = $("#tblGrid"), body = $("#tblBody");
  grid.style.width = cols.reduce((s,c)=>s+tbW(c.k), 0) + "px";
  tbDrawHead(cols);
  $("#tblLists").innerHTML = tbLists();
  const byId = new Map(S.cards.map(c=>[c.id,c]));
  const html = new Map(TB.rows.map(id => [id, tbRow(byId.get(id), cols, ro)]));
  const now = [...body.children].map(tr => tr.dataset.trow).filter(Boolean);
  const skip = new Set();
  if(rebuild || now.join() !== TB.rows.join()){
    tbKeepFocus(() => { body.innerHTML = TB.rows.length ? TB.rows.map(id=>html.get(id)).join("") : `<tr><td class="empty-state" colspan="${cols.length}">${ledgerCards().length?"No cards match these filters.":"No cards yet."}</td></tr>`; });
  } else {
    const a = document.activeElement;
    for(const tr of [...body.children]){
      const id = tr.dataset.trow, h = html.get(id); if(TB.html.get(id) === h) continue;
      const tmp = document.createElement("tbody"); tmp.innerHTML = h; const fresh = tmp.firstElementChild;
      if(!tr.contains(a)){ tr.replaceWith(fresh); continue; }
      [...tr.children].forEach((td, i) => { const n = fresh.children[i]; if(!n) return; if(td.contains(a)){ TB.stale = true; skip.add(id); } else if(td.outerHTML !== n.outerHTML) td.replaceWith(n.cloneNode(true)); });
    }
  }
  TB.html = html; for(const id of skip) TB.html.set(id, null); // the cell being edited is redrawn when it's left
  tbCount();
}

/* save one cell */
async function tbCommit(el){
  const id = el.dataset.tid, col = TBL.BY[el.dataset.tk], c = S.cards.find(x=>x.id===id);
  if(!c || !col?.edit || tbRO() || !TBL.applies(c, col) || TBL.locked(c, col)) return;
  const put = cur => { if(col.edit==="bool") el.checked = !!cur[col.k]; else el.value = String(TBL.raw(cur, col, tbCtx) ?? ""); };
  const r = TBL.parse(col, col.edit==="bool" ? el.checked : el.value, tbCtx);
  if(r.error){ toast(r.error); put(c); return; }
  if(!TBL.changed(c, col, r.value)){ put(c); return; }
  const before = col.edit==="bool" ? !!c[col.k] : (c[col.k] ?? ""), name = c.name || "Card";
  el.closest("td")?.classList.add("saving");
  const ok = await guard(() => S.db.doc("cards/"+id).update({[col.k]: r.value, updatedAt: nowISO()}));
  const live = document.getElementById(el.id) || el;
  live.closest("td")?.classList.remove("saving"); el.closest("td")?.classList.remove("saving");
  if(!ok){ const cur = S.cards.find(x=>x.id===id); if(cur && live===el) put(cur); return; }
  if(col.edit!=="bool" && col.edit!=="select"){ if(live!==el || document.activeElement!==el) live.value = r.value; live.defaultValue = r.value; }
  const td = live.closest("td"); if(td){ td.classList.add("saved"); setTimeout(()=>td.classList.remove("saved"), 1200); }
  toast(`Saved ${col.k==="name" ? "the name" : col.h.toLowerCase()} of ${col.k==="name" ? before || "the card" : name}`, {label:"Undo", run: async () => { if(await updateCard(id, {[col.k]: before})) toast("Put back"); }});
}
/* Enter: the same column in the next row (Shift+Enter: the row above) */
function tbStep(el, d){
  const i = TB.rows.indexOf(el.dataset.tid), next = TB.rows[i+d]; if(i<0 || !next) return false;
  const n = document.getElementById(tbCellId(next, el.dataset.tk)); if(!n) return false;
  n.focus({preventScroll:true}); n.closest("td")?.scrollIntoView({block:"nearest", inline:"nearest"});
  if(n.tagName==="INPUT" && n.type!=="checkbox") n.select();
  return true;
}

function tbClick(e){
  const t = e.target; e.stopPropagation();
  if(TB.pop && !t.closest("#tfPop") && !t.closest(`#tf_${TB.pop.k}`)) tbPopClose();
  if(TB.pop && tbPopClick(t)) return;
  if((TB.colsOpen || TB.sortOpen) && !t.closest(".tblcolwrap")){ TB.colsOpen = TB.sortOpen = false; tbPanes(); }
  if(t.closest("#tblClose")) return closeTable();
  if(t.closest("#tblColsBtn")){ TB.colsOpen = !TB.colsOpen; TB.sortOpen = false; return tbPanes(); }
  if(t.closest("#tblSortBtn")){ TB.sortOpen = !TB.sortOpen; TB.colsOpen = false; tbPanes(); if(TB.sortOpen) $("#tsl_0")?.focus(); return; }
  if(t.closest("#tblSort") && tbSortClick(t)) return;
  if(t.closest("#tblExprBtn")) return tbxToggle(!TB.expr.open);
  if(t.closest("#tbExpr") && tbxClick(t)) return;
  if(t.closest("#tblColsReset")){ TB.cols = {}; tbSave(); $("#tblCols").outerHTML = tbColsPane(); return tbDraw(true); }
  if(t.closest("#tblClear")){ TB.filt = {}; TB.expr.on = false; const on = $("#tbxOn"); if(on) on.checked = false; tbSave(); tbApply(); return tbDraw(true); }
  const pk = t.closest("[data-tfp]");
  if(pk){ if(TB.pop?.k===pk.dataset.tfp) return tbPopClose(true); return tbPopOpen(pk.dataset.tfp); }
  const nt = t.closest("[data-tfnot]");
  if(nt){ const inp = document.getElementById("tf_"+nt.dataset.tfnot), v = inp.value;
    inp.value = v.startsWith("!") ? v.slice(1) : "!" + v; tbFilter(inp, true); if(inp.value==="!") inp.focus(); return; }
  const so = t.closest("[data-tsort]");
  if(so){ const k = so.dataset.tsort, lv = tbLevels(), i = lv.findIndex(l => l.k===k), first = TBL.BY[k]?.num ? -1 : 1;
    if(e.shiftKey){ if(i>=0) lv[i].d = -lv[i].d; else lv.push({k, d:first}); return tbSortSet(lv); }
    if(i===0){ lv[0].d = -lv[0].d; return tbSortSet(lv); } // flip the first level, keep the rest
    return tbSortSet([{k, d:first}]); }
  const op = t.closest("[data-topen]"); if(op){ const a = document.activeElement; if(a && a.closest("#tableRoot")) a.blur(); return openCard(op.dataset.topen); }
}
let tbFiltT = 0;
function tbFilter(el, now){
  const k = el.dataset.tf; if(el.value) TB.filt[k] = el.value; else delete TB.filt[k];
  tbSave(); clearTimeout(tbFiltT);
  const go = () => { tbApply(); tbDraw(true); };
  if(now) go(); else tbFiltT = setTimeout(go, 200);
}
function tbKey(e){
  const t = e.target;
  if(e.key==="Escape"){
    e.stopPropagation();
    if(TB.pop){ if(t.id==="tfpQ" && t.value){ t.value = ""; TB.pop.q = ""; $("#tfpList").querySelectorAll(".tfpv").forEach(l => l.hidden = false); return; } return tbPopClose(true); }
    if(TB.colsOpen){ TB.colsOpen = false; tbPanes(); $("#tblColsBtn").focus(); return; }
    if(TB.sortOpen){ TB.sortOpen = false; tbPanes(); $("#tblSortBtn").focus(); return; }
    if(t.id==="tbxName"){ $("#tbxSaveForm").hidden = true; $("#tbxSaveBtn").focus(); return; }
    if(t.closest(".tbexpr")){ t.blur(); $("#tblWrap")?.focus({preventScroll:true}); return; }
    if(t.dataset.tk && "defaultValue" in t && t.tagName!=="SELECT" && t.type!=="checkbox" && t.value!==t.defaultValue){ e.preventDefault(); t.value = t.defaultValue; return; }
    if(t.dataset.tk || t.dataset.tf){ t.blur(); $("#tblWrap")?.focus({preventScroll:true}); return; }
    return closeTable();
  }
  if(e.key==="Enter" && t.id==="tbxText"){ e.preventDefault(); if(EXPR.editState(TB.expr.text, TB.expr.applied).dirty) tbxApply(); return; } // spaces and lines are the same in an expression
  if(e.key==="Enter" && t.id==="tbxName"){ e.preventDefault(); return tbxSave(); }
  if(e.key==="Enter" && t.id==="tbxV"){ e.preventDefault(); return tbxAdd("and"); }
  if(e.key==="Enter" && t.id==="tfpQ"){ e.preventDefault(); return $("#tfpList").querySelector(".tfpv:not([hidden]) [data-tfv]")?.focus(); }
  if(e.key==="Enter" && t.dataset.tk && !e.ctrlKey && !e.metaKey){
    if(t.tagName==="TEXTAREA" && e.altKey){ e.preventDefault(); t.setRangeText("\n", t.selectionStart, t.selectionEnd, "end"); return; }
    if(t.tagName==="SELECT" && !e.shiftKey && !e.altKey) return; // let Enter open the list
    e.preventDefault();
    if(!tbStep(t, e.shiftKey ? -1 : 1)) t.blur();
  }
}
$("#tableRoot").addEventListener("click", tbClick);
$("#tableRoot").addEventListener("keydown", tbKey);
$("#tableRoot").addEventListener("input", e => {
  e.stopPropagation(); const t = e.target;
  if(t.dataset.tf && t.tagName==="INPUT") return tbFilter(t);
  if(t.id==="tbxText"){ TB.expr.text = t.value; tbSave(); tbxSuggest(); return tbxStatus(); }
  if(t.id==="tfpQ" && TB.pop){ TB.pop.q = t.value; const q = TBL.norm(t.value); $("#tfpList").querySelectorAll(".tfpv").forEach(l => l.hidden = !!q && !l.dataset.l.includes(q)); }
});
/* the caret moved: suggest for where it is now */
for(const ev of ["click","keyup"]) $("#tableRoot").addEventListener(ev, e => { if(e.target.id==="tbxText" && !(ev==="keyup" && e.key.length===1)) tbxSuggest(); });
$("#tableRoot").addEventListener("change", e => {
  e.stopPropagation(); const t = e.target;
  if(t.dataset.tk) return void tbCommit(t);
  if(t.dataset.tfv!=null && TB.pop){ const v = t.dataset.tfv, on = t.checked; return tbPopSet(f => ({...f, in: on ? [...new Set([...f.in, v])] : f.in.filter(x=>x!==v)})); }
  if(t.dataset.tfpnot!=null && TB.pop) return tbPopSet(f => ({...f, not: t.value==="1"}));
  if(t.dataset.tsl!=null){ const lv = tbLevels(), i = +t.dataset.tsl; lv[i] = {k:t.value, d: TBL.BY[t.value].num ? -1 : 1}; return tbSortSet(lv); }
  if(t.id==="tbxOn"){ TB.expr.on = t.checked; tbSave(); tbApply(); return tbDraw(true); }
  if(t.id==="tbxF") return tbxBuildOps();
  if(t.id==="tbxO") return tbxBuildVal();
  if(t.dataset.tcol){ TB.cols[t.dataset.tcol] = t.checked; tbSave(); tbDraw(true); }
});
$("#tableRoot").addEventListener("focusout", e => { if(TB.stale && e.target.dataset?.tk){ TB.stale = false; setTimeout(() => { if(TB.open && $("#tblGrid")) tbDraw(); }, 0); } });

/* ---------- boot ---------- */
function pickDefaults(){
  if(S.mode!=="nodb" && !got.b) return;
  if(!isSpecial(S.binderId) && !binderById(S.binderId)){ const sb = sortedBinders(); S.binderId = (sb.find(b=>/^binder\s*1$/i.test((b.name||"").trim())) || sb[0])?.id || (looseCards().length?"__loose":null); }
}
let got = {b:false,c:false};
/* an alert email's "Open your watchlist" link (…/#watchlist) */
function openFromHash(){ if(location.hash==="#watchlist"){ S.binderId = "__watch"; persistNav(); history.replaceState(history.state, "", location.pathname + location.search); } }
openFromHash();
addEventListener("hashchange", () => { openFromHash(); render(); });
async function boot(){
  render();
  const [db, assets, downloads] = await Promise.all([
    window.claude?.use?.("db") ?? null, window.claude?.use?.("assets") ?? null, window.claude?.use?.("downloads") ?? null
  ].map(p => Promise.resolve(p).catch(()=>null)));
  S.db=db; S.assets=assets; S.downloads=downloads;
  askAccount();
  if(!db){ S.mode="nodb"; pickDefaults(); render(); return; }
  const done = () => { if(got.b && got.c && S.mode==="loading"){ S.mode="ready"; } pickDefaults(); render(); trStart(); };
  const onErr = e => { console.error(e); if(e?.code==="revoked"||e?.code==="not_granted"){ S.mode="nodb"; render(); } };
  db.collection("binders").onSnapshot(s => { S.binders = s.docs.map(d=>({id:d.id, ...d.data()})); got.b=true; done(); }, onErr);
  db.collection("cards").onSnapshot(s => { S.cards = s.docs.map(d=>({id:d.id, ...d.data()})); got.c=true; trPrune(); if(S.sel && S.sel!=="__new" && !S.cards.some(c=>c.id===S.sel)) { S.sel=null; } done(); if($("#chkCard")) renderChecks(); }, onErr);
  db.doc("settings/main").onSnapshot(s => { S.settings = {usdToCad:1.37, ...(s.exists ? s.data() : {})}; if(S.mode==="ready") render(); trRefresh(); }, onErr);
  db.doc("settings/details").onSnapshot(s => { S.detailsRun = s.exists ? s.data() : {}; const sd=$("#sDetails"); if(sd) sd.outerHTML = detailsSettingsHTML(); const ua=$("#sUpdateAll"); if(ua) ua.outerHTML = updateAllHTML(); }, onErr);
  loadRounding(); document.addEventListener("visibilitychange", () => { if(document.visibilityState==="visible") loadRounding(); });
  db.doc("settings/pricing").onSnapshot(s => { S.pricing = s.exists ? s.data() : {}; if(S.mode==="ready"){ renderBanner(); renderStats(); const sp=$("#sPricing"); if(sp){ sp.outerHTML = pricingSettingsHTML(); scrollRunLog($("#sPricing")); } const ua=$("#sUpdateAll"); if(ua) ua.outerHTML = updateAllHTML(); } }, onErr);
}
boot();
})();
