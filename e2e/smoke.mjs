// Browser smoke test. Start the app on an empty data directory first:
//   DATA_DIR=$(mktemp -d) AUTH=off PRICE_UPDATES=off npm start
//   BASE_URL=http://localhost:4100/ npm run test:e2e
// It creates a binder and cards, prices, moves and sells one, finds it with Find ("/" opens Any card; it switches to Your cards), checks live
// updates between two tabs, the Pricing and Selling views, open trades as tabs (kept on the server), a backup download, a display case (the
// card moved in and back out), editing in the Table, the phone layout, and a guest from the QR
// code looking through the cards listed for sale on a phone, and a large CSV import.
import { chromium } from 'playwright';

const BASE = process.env.BASE_URL || 'http://localhost:4100/';
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const fail = (m) => {
  throw new Error(m);
};
// Switch to a binder from the binder list.
const openBinder = async (page, name) => {
  await page.locator('#btnBinders').click();
  await page.locator('.bp-main').filter({ hasText: name }).first().click();
};
const errors = [];
const watch = (page) => {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  watch(page);
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Create your first binder' }).click();
  await page.locator('#b_name').fill('Trade binder');
  await page.getByRole('button', { name: 'Create binder' }).click();
  await page.getByText('Trade binder created').waitFor();

  // Add a card in pocket 1.
  await page.locator('[data-empty="1"]').click();
  await page.locator('#f_name').fill('Charizard ex');
  await page.locator('#f_setCode').fill('OBF');
  await page.locator('#f_number').fill('125/197');
  await page.locator('#btnSave').click();
  await page.getByText('Added Charizard ex').waitFor();

  // A second tab sees it live.
  const other = await ctx.newPage();
  watch(other);
  await other.goto(BASE);
  await other.locator('[data-card]').filter({ hasText: 'Charizard ex' }).waitFor();

  // Price it.
  await page.locator('#n_amount').fill('18.50');
  await page.getByRole('button', { name: 'Add entry' }).click();
  await page.getByText('Price added').waitFor();
  await other.locator('.pocket .price', { hasText: '$18.50' }).waitFor();

  // Upload a photo through the file picker (a 1x1 PNG).
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.locator('#photoPicker').setInputFiles({ name: 'card.png', mimeType: 'image/png', buffer: png });
  await page.getByText('Photo saved').waitFor();
  const src = await page.locator('#bigImg img').getAttribute('src');
  if (!/^blob\/[a-f0-9]{32}$/.test(src || '')) fail(`photo src ${src}`);
  const img = await page.request.get(new URL(src, BASE).href);
  if (!img.ok()) fail('photo not served');

  // Add a price, My sale: recorded like Quick sell, with an Undo.
  await page.locator('#n_type').selectOption('mysale');
  await page.locator('#n_amount').fill('25');
  await page.getByRole('button', { name: 'Add entry' }).click();
  await page.getByText(/Sold Charizard ex for \$25\.00/).waitFor();
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByText(/back in Trade binder/).waitFor();

  // My sale on a placeholder is refused: nothing is recorded and the card isn't sold.
  const ledger = async () => (await page.request.get(new URL('api/data', BASE).href)).json();
  const tradeBinder = (await ledger()).binders[0].id;
  const ghost = { binderId: tradeBinder, page: 1, slot: 9, name: 'Mew', set: 'Base Set', number: '8/102', placeholder: true };
  const ghostUrl = new URL('api/docs/cards/e2e-ghost', BASE).href;
  if (!(await page.request.put(ghostUrl, { data: ghost })).ok()) fail('adding a placeholder');
  await page.locator('[data-card="e2e-ghost"]').click();
  await page.locator('#n_type').selectOption('mysale');
  await page.locator('#n_amount').fill('25');
  await page.getByRole('button', { name: 'Add entry' }).click();
  await page.getByText("A placeholder can't be sold.").waitFor();
  const kept = (await ledger()).cards.find((c) => c.id === 'e2e-ghost');
  if (kept.status === 'sold' || kept.sale || kept.prices?.length) fail(`My sale changed a placeholder: ${JSON.stringify(kept)}`);
  await page.locator('#n_amount').fill('');
  await page.keyboard.press('Escape');
  if (!(await page.request.delete(ghostUrl)).ok()) fail('removing the placeholder');
  await page.locator('[data-card="e2e-ghost"]').waitFor({ state: 'detached' });

  // Choosing Sold in the editor opens Quick sell instead of just setting the status.
  await page.locator('[data-card]').filter({ hasText: 'Charizard ex' }).first().click();
  await page.locator('#f_status').selectOption('sold');
  await page.locator('#qs_go').waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.locator('[data-card]').filter({ hasText: 'Charizard ex' }).first().click();

  // Quick sell.
  await page.locator('#btnQuickSell').click();
  await page.locator('[data-qsamt]').fill('30');
  await page.locator('#qs_go').click();
  await page.getByText(/Sold Charizard ex for \$30\.00/).waitFor();
  await page.locator('#bchip_sales').click();
  await page.locator('.salestbl').getByText('Charizard ex').waitFor();

  // Undo puts it back in the binder.
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByText(/back in Trade binder/).waitFor();

  // Find it by set code and number: Show in binder highlights its pocket; Full screen opens the viewer.
  await page.locator('#bchip_sales').click();
  await page.keyboard.press('/');
  await page.locator('[data-find="mode"][data-mode="any"][aria-pressed="true"]').waitFor(); // "/" opens Any card (AB#581)
  await page.locator('[data-find="mode"][data-mode="mine"]').click();
  await page.locator('#findQ').fill('obf 125');
  await page.locator('.find-item').filter({ hasText: 'Charizard ex' }).waitFor();
  await page.getByRole('button', { name: 'Show in binder', exact: true }).click();
  await page.locator('.pocket.found').filter({ hasText: 'Charizard ex' }).waitFor();
  await page.getByRole('button', { name: /Find a card/ }).click();
  await page.locator('#findQ').fill('charizard');
  await page.getByRole('button', { name: 'Full screen', exact: true }).click();
  await page.locator('#lbCap').getByText('Charizard ex').waitFor();
  await page.keyboard.press('Escape');

  // Pricing shows the binder's value over the chosen range; a card row opens its details.
  await page.getByRole('button', { name: 'Pricing' }).click();
  await page.locator('#pv_scope').selectOption({ label: 'Trade binder' });
  await page.locator('[data-pvrange="90d"]').click();
  await page.locator('.pv-stats').getByText('$18.50').first().waitFor();
  await page.locator('#pvChart svg').waitFor();
  await page.locator('[data-pvcard]').filter({ hasText: 'Charizard ex' }).click();
  await page.locator('#dTitle', { hasText: 'Charizard ex' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Back to binders' }).click();
  await page.locator('#sheet').waitFor();

  // Full backup downloads with the card and photo in it.
  await page.getByRole('button', { name: 'Settings' }).click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download full backup' }).click()]);
  const text = await (await import('node:fs')).promises.readFile(await dl.path(), 'utf8');
  const backup = JSON.parse(text);
  if (Object.keys(backup.cards).length !== 1 || Object.keys(backup.assets).length !== 1) fail('backup contents');
  await page.keyboard.press('Escape');

  // A display case: no pages or pockets. Move the card in from its details, find it there, and
  // move it back to the binder with Move.
  await page.locator('#btnNewBinder').click();
  await page.locator('input[name=bkind][value=case]').check();
  await page.locator('#b_name').fill('Show case');
  await page.getByRole('button', { name: 'Create display case' }).click();
  await page.getByText('Show case created').waitFor();
  await page.locator('[data-caseadd]').waitFor();
  await openBinder(page, 'Trade binder');
  await page.locator('[data-card]').filter({ hasText: 'Charizard ex' }).click();
  await page.locator('#m_binder').selectOption({ label: 'Show case' });
  await page.locator('#btnMove').click();
  await page.getByText('Moved to Show case').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.casegrid [data-card]').filter({ hasText: 'Charizard ex' }).waitFor();
  await page.keyboard.press('/');
  await page.locator('[data-find="mode"][data-mode="any"][aria-pressed="true"]').waitFor(); // "/" opens Any card (AB#581)
  await page.locator('[data-find="mode"][data-mode="mine"]').click();
  await page.locator('#findQ').fill('charizard');
  await page.getByRole('button', { name: 'Show in case', exact: true }).click();
  await page.locator('.casegrid .pocket.found').filter({ hasText: 'Charizard ex' }).waitFor();
  const inCase = page.locator('.casegrid [data-card]').filter({ hasText: 'Charizard ex' });
  const at = await inCase.boundingBox();
  await page.mouse.move(at.x + 20, at.y + 20);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await page.locator('#pickMove').click();
  await page.locator('#mv_binder').selectOption({ label: 'Trade binder · 0 cards' });
  await page.locator('#mvGo').click();
  await page.getByText(/Moved Charizard ex to Trade binder · Page 1 · Pocket 1/).waitFor();
  await openBinder(page, 'Trade binder');
  await page.locator('.pocket[data-card]').filter({ hasText: 'Charizard ex' }).waitFor();

  // Table: edit a card's owner and notes in the cells, filter by a header, and the other tab follows.
  await page.locator('#btnTable').click();
  const row = page.locator('#tblBody tr').filter({ has: page.locator('input[value="Charizard ex"]') });
  await row.locator('select[data-tk="owner"]').selectOption('Megan');
  await page.getByText('Saved owner of Charizard ex').waitFor();
  await row.locator('textarea[data-tk="notes"]').fill('Centering 60/40');
  await row.locator('textarea[data-tk="notes"]').press('Enter');
  await page.getByText('Saved notes of Charizard ex').waitFor();
  await page.locator('#tf_owner').click();
  await page.locator('#tfPop label', { hasText: 'Megan' }).locator('input').check();
  await page.locator('#tblCount', { hasText: '1 of' }).waitFor();
  await page.locator('#tfPop input[data-tfpnot][value="1"]').check(); // is none of
  await page.locator('#tblCount', { hasText: /^\d+ of/ }).filter({ hasNotText: /^1 of/ }).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#tblClear').click();
  // An expression filters too, and says what's wrong with one it can't read.
  await page.locator('#tblExprBtn').click();
  // It filters when applied, not while it's being typed.
  await page.locator('#tbxText').fill('owner = Megan and setcode = OBF');
  await page.locator('#tbxStatus', { hasText: 'Not applied yet' }).waitFor();
  if (await page.locator('#tblCount', { hasText: 'expression' }).count()) fail('the expression filtered before Apply');
  await page.locator('#tbxApply').click();
  await page.locator('#tblCount', { hasText: /^1 of .*expression/ }).waitFor();
  await page.locator('#tbxText').fill('owner = ');
  await page.locator('#tbxErr', { hasText: 'Put a value after =' }).waitFor();
  if (!(await page.locator('#tbxApply').isDisabled())) fail('Apply should be off for an expression with a mistake');
  await page.locator('#tblCount', { hasText: /^1 of .*expression/ }).waitFor(); // still the applied one
  await page.locator('#tbxClear').click();
  await page.locator('#tblExprBtn').click();
  await page.locator('#tblClose').click();
  await other.locator('[data-card]').filter({ hasText: 'Charizard ex' }).click();
  await other.locator('#f_owner').filter({ has: other.locator('option[value="Megan"]:checked') }).waitFor();
  if ((await other.locator('#f_notes').inputValue()) !== 'Centering 60/40') fail('notes from the table');
  await other.keyboard.press('Escape');

  // Several copies in one pocket: add a Pikachu to pocket 2, then another copy of it in the same pocket.
  await page.locator('[data-empty="2"]').click();
  await page.locator('#f_name').fill('Pikachu');
  await page.locator('#f_number').fill('58/102');
  await page.locator('#btnSave').click();
  await page.getByText('Added Pikachu').waitFor();
  await page.locator('#btnCopyHere').click();
  if (!(await page.locator('input[name=dupwhere][value=here]').isChecked())) fail('Add a copy here should choose the same pocket');
  await page.getByRole('button', { name: 'Make 1 copy' }).click();
  await page.locator('.pocket .stackn', { hasText: '×2' }).waitFor();
  await page.locator('.copies li').nth(1).waitFor();
  if ((await page.locator('.copies li').count()) !== 2) fail('the copies list should have 2 rows');
  await page.locator('.copies [data-copy]:not(.here)').click(); // tapping a copy opens it
  await page.locator('.copies .copyrow.here').waitFor();
  await page.keyboard.press('Escape');

  // Phone layout: no sideways scrolling, and press-and-hold selection has buttons.
  const phone = await browser.newContext({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true });
  const p = await phone.newPage();
  watch(p);
  await p.goto(BASE);
  await p.locator('[data-card]').first().waitFor();
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (overflow > 1) fail(`phone layout scrolls sideways by ${overflow}px`);
  // The ×2 badge fits on the pocket, tapping it opens the copies list, and nothing scrolls sideways.
  const badge = p.locator('.pocket .stackn', { hasText: '×2' });
  await badge.waitFor();
  const stackOverlap = await p.evaluate(() => {
    const b = document.querySelector('.pocket .stackn')?.getBoundingClientRect();
    const pr = document.querySelector('.pocket .stackn')?.parentElement?.querySelector('.price')?.getBoundingClientRect();
    return b && pr ? b.right > pr.left && b.left < pr.right && b.bottom > pr.top && b.top < pr.bottom : false;
  });
  if (stackOverlap) fail('the ×2 badge overlaps the price');
  await badge.tap();
  await p.locator('.copies li').nth(1).waitFor();
  const copiesOverflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (copiesOverflow > 1) fail(`phone copies list scrolls sideways by ${copiesOverflow}px`);
  await p.keyboard.press('Escape');
  await p.locator('#btnTable').click();
  await p.locator('#tblBody select[data-tk="owner"]').first().waitFor();
  const tblOverflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (tblOverflow > 1) fail(`phone table scrolls the page sideways by ${tblOverflow}px`);
  await p.locator('#tblClose').click();
  await p.getByRole('button', { name: 'Pricing' }).click();
  await p.locator('#pvChart svg').waitFor();
  const pvOverflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (pvOverflow > 1) fail(`phone Pricing view scrolls sideways by ${pvOverflow}px`);

  // Selling: sell the card again, then see it by occasion and as a card, on a computer and a phone.
  await page.locator('[data-card]').filter({ hasText: 'Charizard ex' }).click();
  await page.locator('#btnQuickSell').click();
  await page.locator('[data-qsamt]').fill('30');
  await page.locator('#qs_go').click();
  await page.getByText(/Sold Charizard ex for \$30\.00/).waitFor();
  await page.getByRole('button', { name: 'Selling' }).click();
  await page.locator('[data-svrange="30d"]').click();
  await page.locator('.pv-stats').getByText('$30.00').first().waitFor();
  await page.locator('#svChart svg').waitFor();
  await page.locator('[data-svgroup="occasion"]').click();
  await page.locator('[data-svkey]').filter({ hasText: 'Card show' }).click();
  await page.locator('#svFilt', { hasText: 'Filters · 1' }).waitFor();
  await page.locator('[data-svcard]').filter({ hasText: 'Charizard ex' }).click();
  await page.locator('#dTitle', { hasText: 'Charizard ex' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Back to binders' }).click();
  await p.getByRole('button', { name: 'Selling' }).click();
  await p.locator('#svChart svg').waitFor();
  const svOverflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (svOverflow > 1) fail(`phone Selling view scrolls sideways by ${svOverflow}px`);

  // Open trades: two at once as tabs, kept on the server (they survive a reload), and the same on a phone.
  await page.locator('#btnTrade').click();
  await page.locator('#tr_card').waitFor();
  await page.locator('#tr_customer').fill('Ash');
  await page.locator('[data-tradd="dealer"]').click();
  await page.locator('[data-trf="name"]').first().fill('Pikachu');
  await page.locator('#tr_new').click();
  await page.locator('[data-tradd="mine"]').click();
  await page.locator('[data-trf="name"]').first().fill('Raichu');
  await page.getByRole('tab', { name: /Ash/ }).waitFor();
  await page.getByRole('tab', { name: /Trade 2/ }).waitFor();
  await page.getByRole('tab', { name: /Ash/ }).click();
  if ((await page.locator('[data-trf="name"]').first().inputValue()) !== 'Pikachu') fail("Ash's trade lost its card when switching tabs");
  await page.locator('#tr_status', { hasText: 'Saved' }).waitFor();
  await page.reload();
  await page.locator('#btnTrade').click();
  await page.getByRole('tab', { name: /Ash/ }).waitFor();
  await page.getByRole('tab', { name: /Trade 2/ }).waitFor();
  await page.getByRole('tab', { name: /Trade 2/ }).click();
  page.once('dialog', (d) => d.accept()); // it has a card, so discarding it asks first
  await page.locator('#tr_clear').click();
  await page.getByRole('tab', { name: /Trade 2/ }).waitFor({ state: 'detached' });
  // A trade kept unsaved before a reload is sent once the page is up, without the dialog being opened.
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const m = JSON.parse(localStorage.getItem('bl:trades'));
    const ash = m.trades.find((t) => t.customer === 'Ash');
    m.trades.push({ ...ash, id: 'e2e-offline', n: 9, customer: 'Offline', version: 0 });
    m.pending = [...(m.pending || []), 'e2e-offline'];
    localStorage.setItem('bl:trades', JSON.stringify(m));
  });
  await page.reload();
  await page.waitForFunction(async () => (await (await fetch('api/open-trades')).json()).trades.some((t) => t.id === 'e2e-offline'), null, { timeout: 15000 });
  await page.locator('#btnTrade').click();
  await page.getByRole('tab', { name: /Offline/ }).waitFor();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('tab', { name: /Offline/ }).click();
  await page.locator('#tr_clear').click();
  await page.getByRole('tab', { name: /Offline/ }).waitFor({ state: 'detached' });
  // A card of mine sold meanwhile (here a change from elsewhere) leaves the open trade without reopening the dialog.
  const hidden = { name: 'Trade shelf', pockets: 9 };
  if (!(await page.request.put(new URL('api/docs/binders/e2e-trade', BASE).href, { data: hidden })).ok()) fail('making the trade binder');
  const bulb = { binderId: 'e2e-trade', page: 1, slot: 1, name: 'Bulbasaur', set: 'Base Set', number: '44/102', condition: 'Near Mint', status: 'listed' };
  if (!(await page.request.put(new URL('api/docs/cards/e2e-bulb', BASE).href, { data: bulb })).ok()) fail('adding a card to give');
  await page.locator('[data-trq="mine"]').fill('Bulbasaur');
  await page.locator('[data-trpick]').first().waitFor();
  // hiding the binder from guests takes its cards out of the next search
  if (!(await page.request.put(new URL('api/docs/binders/e2e-trade', BASE).href, { data: { ...hidden, hiddenFromGuests: true } })).ok()) fail('hiding the trade binder');
  await page.locator('[data-trq="mine"]').fill('Bulbasau');
  await page.locator('[data-trq="mine"]').fill('Bulbasaur');
  await page.locator('.tr-none').waitFor();
  if (await page.locator('[data-trpick]').count()) fail('a card in a binder hidden from guests was offered in a trade');
  if (!(await page.request.put(new URL('api/docs/binders/e2e-trade', BASE).href, { data: hidden })).ok()) fail('showing the trade binder');
  await page.locator('[data-trq="mine"]').fill('Bulbasau');
  await page.locator('[data-trq="mine"]').fill('Bulbasaur');
  await page.locator('[data-trpick]').first().waitFor();
  // a search keeps its results when another trade was in front meanwhile
  await page.locator('#tr_new').click();
  await page.getByRole('tab', { name: /Trade 2/ }).waitFor();
  await page.getByRole('tab', { name: /Ash/ }).click();
  if ((await page.locator('[data-trq="mine"]').inputValue()) !== 'Bulbasaur') fail("Ash's trade lost its search when switching tabs");
  await page.locator('[data-trpick]').first().waitFor({ timeout: 3000 });
  await page.getByRole('tab', { name: /Trade 2/ }).click();
  await page.locator('#tr_clear').click(); // empty, so no question
  await page.getByRole('tab', { name: /Trade 2/ }).waitFor({ state: 'detached' });
  // Switching trades while a dealer's card is being looked up still looks up the new trade's search, and a change from elsewhere starts no lookup.
  const lookups = [];
  const SEARCH = '**/api/lookup/search**';
  await page.route(SEARCH, async (route) => {
    const q = new URL(route.request().url()).searchParams.get('q');
    lookups.push(q);
    await new Promise((r) => setTimeout(r, q === 'Pikachu' ? 2500 : 300)); // Pikachu's answer comes in late
    await route.fulfill({ json: { hits: [{ name: q, set: 'Base Set', number: '4/102' }] } });
  });
  const dealer = page.locator('[data-trq="dealer"]');
  const hit = (name) => page.locator('[data-trlook]', { hasText: name });
  await page.locator('#tr_new').click();
  await page.getByRole('tab', { name: /Trade 2/ }).waitFor();
  await dealer.fill('Charizard');
  await hit('Charizard').waitFor();
  await page.getByRole('tab', { name: /Ash/ }).click();
  const late = page.waitForResponse((r) => r.url().includes('api/lookup/search?q=Pikachu'));
  await dealer.fill('Pikachu');
  await page.waitForTimeout(600); // past the debounce, so the lookup is running
  if (!lookups.includes('Pikachu')) fail("Ash's dealer card wasn't being looked up");
  await page.getByRole('tab', { name: /Trade 2/ }).click();
  await hit('Charizard').waitFor({ timeout: 2000 });
  await (await late).finished();
  await page.waitForTimeout(100);
  if (!(await hit('Charizard').count()) || (await hit('Pikachu').count())) fail("a late answer for another trade's search replaced this trade's results");
  const before = lookups.length;
  const trade2 = await page.getByRole('tab', { name: /Trade 2/ }).getAttribute('data-trtab');
  const [ash] = (await (await page.request.get(new URL('api/open-trades', BASE).href)).json()).trades;
  const elsewhere = { baseVersion: 0, customer: 'Brock', dealer: { ...ash.dealer, items: [] }, mine: { ...ash.mine, items: [] } };
  if (!(await page.request.put(new URL(`api/open-trades/${trade2}`, BASE).href, { data: elsewhere })).ok()) fail('changing the trade from elsewhere');
  await page.getByRole('tab', { name: /Brock/ }).waitFor();
  await page.waitForTimeout(600);
  if (lookups.length !== before) fail('a change from elsewhere looked the card up again');
  if (!(await hit('Charizard').count())) fail('a change from elsewhere lost the search results');
  await page.unroute(SEARCH);
  page.once('dialog', (d) => d.accept()); // it has a customer now, so discarding it asks first
  await page.locator('#tr_clear').click();
  await page.getByRole('tab', { name: /Brock/ }).waitFor({ state: 'detached' });
  await dealer.fill('');
  await page.locator('[data-trpick]').first().click();
  await page.locator('[data-trlist="mine"] .tr-item').waitFor();
  if (!(await page.request.put(new URL('api/docs/cards/e2e-bulb', BASE).href, { data: { ...bulb, status: 'sold' } })).ok()) fail('selling the card');
  await page.locator('[data-trlist="mine"] .tr-item').waitFor({ state: 'detached', timeout: 8000 });
  await page.keyboard.press('Escape');
  await p.getByRole('button', { name: 'Back to binders' }).click();
  await p.locator('#btnTrade').click();
  await p.locator('#tr_card').waitFor();
  await p.getByRole('tab', { name: /Ash/ }).waitFor(); // from the server: the phone never made it
  const tradeOverflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (tradeOverflow > 1) fail(`phone Trade evaluator scrolls sideways by ${tradeOverflow}px`);
  await p.locator('#tr_new').tap();
  await p.getByRole('tab', { name: /Trade 2/ }).tap();
  const small = await p.evaluate(() => [...document.querySelectorAll('.tr-tab, #tr_new')].filter((b) => b.getBoundingClientRect().height < 40).length);
  if (small) fail('phone trade tabs are smaller than 40px');
  await p.getByRole('tab', { name: /Ash/ }).tap();
  p.once('dialog', (d) => d.accept()); // Ash's trade has a card, so discarding it asks first
  await p.locator('#tr_clear').tap();
  await p.getByRole('tab', { name: /Ash/ }).waitFor({ state: 'detached' });
  await p.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  // View-only: no control that changes the ledger. The smoke server has sign-in off, so who is asking
  // is answered here: this checks the page, not the server's refusals.
  const viewerContext = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  const v = await viewerContext.newPage();
  watch(v);
  await v.route('**/api/auth/me', (route) => route.fulfill({ json: { authEnabled: true, user: { username: 'v', name: 'V', role: 'viewer' } } }));
  const shelf = { name: 'View shelf', pockets: 9 };
  if (!(await page.request.put(new URL('api/docs/binders/e2e-view', BASE).href, { data: shelf })).ok()) fail('making the view-only binder');
  const seen = { binderId: 'e2e-view', page: 1, slot: 1, name: 'Eevee', set: 'Base Set', number: '51/102', condition: 'Near Mint', status: 'binder', prices: [{ type: 'market', amount: 2.5, currency: 'CAD', date: '2026-10-01' }] };
  if (!(await page.request.put(new URL('api/docs/cards/e2e-eevee', BASE).href, { data: seen })).ok()) fail('adding the view-only card');
  await v.goto(BASE);
  await v.getByText('You have view-only access.').waitFor();
  await v.locator('#btnBinders').tap();
  await v.locator('.bp-main').filter({ hasText: 'View shelf' }).tap();
  await v.locator('[data-card="e2e-eevee"]').waitFor();
  const offered = async (selectors) => {
    for (const s of selectors) if (await v.locator(s).filter({ visible: true }).count()) fail(`a view-only person is offered ${s}`);
  };
  await offered(['#btnImport', '#btnCsvImport', '#btnBulkBuy', '#btnNewBinder', '#btnBinderSettings', '#btnScanCards', '#btnAdd', '#btnAddSealed', '#vArrange', '.pchip.new', '[data-empty]', '[data-rename]']);
  await v.locator('#btnBinders').tap(); // the list offers a view-only person nothing to change
  await offered(['[data-bp="edit"]', '#bpNew']);
  await v.locator('.bp-main[aria-current="true"]').tap(); // the open binder's row only closes the list
  if (await v.locator('.modal, .bp').count()) fail('tapping the open binder did not just close the list for a view-only person');
  await v.locator('[data-card="e2e-eevee"]').tap();
  await v.locator('#cardForm').waitFor();
  await offered(['#btnSave', '#btnDel', '#btnDup', '#btnQuickSell', '#photoPicker', '#btnMove', '#btnAddPrice', '#btnGpSave', '#btnWatchSave', '[data-pr]', '[data-pedit]']);
  if (!(await v.locator('#f_name').evaluate((el) => el.readOnly))) fail('a view-only person can type in a card');
  const sideways = () => v.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if ((await sideways()) > 1) fail('a view-only card on a phone scrolls sideways');
  await v.locator('.drawer [data-close]').tap();
  // press and hold still selects, to see what cards are worth together
  await v.locator('[data-card="e2e-eevee"]').dispatchEvent('pointerdown', { button: 0 });
  await v.locator('.pickbar').waitFor();
  await v.locator('[data-card="e2e-eevee"]').dispatchEvent('pointerup');
  const actions = await v.locator('.pickbar button').evaluateAll((bs) => bs.filter((b) => !b.dataset.pickall && b.id !== 'pickCancel').map((b) => b.id));
  if (actions.length) fail(`a view-only selection offers ${actions.join(', ')}`);
  await v.locator('#pickCancel').tap();
  await v.locator('#btnSettings').tap();
  await v.locator('#sSignOut').waitFor();
  await offered(['#sSave', '#sBackup', '#s_rate']);
  if ((await v.locator('#sSignOut').evaluate((b) => typeof b.onclick)) !== 'function') fail('Sign out does nothing for a view-only person');
  if ((await sideways()) > 1) fail('view-only settings on a phone scroll sideways');
  await viewerContext.close();
  for (const doc of ['cards/e2e-eevee', 'binders/e2e-view']) if (!(await page.request.delete(new URL(`api/docs/${doc}`, BASE).href)).ok()) fail(`removing ${doc}`);

  // Asking who is looking fails once: the page says so, offers no changes, and asks again.
  const flakyContext = await browser.newContext({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true });
  const f = await flakyContext.newPage();
  watch(f);
  let asked = 0;
  await f.route('**/api/auth/me', (route) => (asked++ ? route.continue() : route.fulfill({ status: 503, json: { error: 'Try later' } })));
  await f.goto(BASE);
  const unknown = f.getByText("Couldn't check what your account may change");
  await unknown.waitFor();
  if (await f.locator('#btnImport').isVisible()) fail('editing was offered before the page knew who is looking');
  if ((await f.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) > 1) fail('the account banner makes the phone layout scroll sideways');
  await unknown.waitFor({ state: 'detached', timeout: 5000 });
  await f.locator('#btnImport').waitFor({ state: 'visible', timeout: 5000 });
  await flakyContext.close();

  // Guests: list a card for sale, turn guest viewing on, and look at it from the QR code's link on a phone.
  const showBinder = { name: 'Show binder', pockets: 9 };
  const made = await page.request.put(new URL('api/docs/binders/e2e-guest', BASE).href, { data: showBinder });
  if (!made.ok()) fail(`making a binder: ${made.status()}`);
  const listed = await page.request.put(new URL('api/docs/cards/e2e-listed', BASE).href, { data: { binderId: 'e2e-guest', page: 1, slot: 5, name: 'Pikachu', set: 'Base Set', number: '58/102', status: 'listed', condition: 'Near Mint', prices: [{ type: 'market', amount: 4.2, currency: 'CAD', date: '2026-10-01' }] } });
  if (!listed.ok()) fail(`listing a card: ${listed.status()}`);
  await page.goto(new URL('admin.html#guests', BASE).href);
  await page.getByRole('button', { name: 'Turn guest viewing on' }).click();
  await page.getByText('Guest viewing is on').first().waitFor();
  const guestUrl = await page.locator('#guestUrl').textContent();
  const g = await (await browser.newContext({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true })).newPage();
  watch(g);
  await g.goto(guestUrl);
  await g.locator('#gName').fill('Ash Ketchum');
  await g.locator('#gContact').fill('604-555-0199');
  await g.getByRole('button', { name: 'See the cards' }).click();
  await g.locator('.gcard').filter({ hasText: 'Pikachu' }).filter({ hasText: '$5' }).waitFor();
  if ((await g.locator('.gcard').count()) !== 1) fail('guest sees cards that are not listed for sale');
  await g.locator('#gQuery').fill('58/102');
  await g.locator('.gcard').filter({ hasText: 'Pikachu' }).click();
  await g.locator('#lbCap').getByText('Pikachu').waitFor();
  await g.locator('#lbCap').getByText('Show binder · Page 1 · Pocket 5').waitFor();
  await g.getByRole('button', { name: 'Close full screen' }).click();
  // Filters: narrow by price (nothing matches), clear from the empty state, then filter again and clear from the panel.
  await g.locator('#gQuery').fill('');
  await g.locator('#gFiltBtn').click();
  await g.locator('#gfPMin').fill('10');
  await g.getByText('No cards match these filters.').waitFor();
  await g.locator('#gFiltBtn').filter({ hasText: 'Filters · 1' }).waitFor();
  const gFiltOverflow = await g.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (gFiltOverflow > 1) fail(`phone guest page with filters open scrolls sideways by ${gFiltOverflow}px`);
  await g.locator('.empty-state [data-gclear]').click();
  await g.locator('.gcard').filter({ hasText: 'Pikachu' }).waitFor();
  // One set, one year and no more: nothing to choose, so those fields stay hidden; price shows at 16px.
  if (await g.locator('[data-gff="set"]').isVisible()) fail('the Set filter shows with a single set');
  if (await g.locator('[data-gff="year"]').isVisible()) fail('the Released filter shows with fewer than two years');
  const priceSize = await g.locator('#gfPMin').evaluate(el => getComputedStyle(el).fontSize);
  if (priceSize !== '16px') fail(`phone price filter is ${priceSize}, not 16px (iOS zooms in below that)`);
  // The price filter goes by what the guest sees: $5, though the market value is $4.20.
  await g.locator('#gfPMin').fill('5');
  await g.locator('#gCount').filter({ hasText: '1 of 1 card match' }).waitFor();
  await g.locator('#gFilters [data-gclear]').click();
  await g.locator('#gFiltBtn').filter({ hasText: /^Filters$/ }).waitFor();
  // Type, category and HP: two more listed cards give each filter something to choose.
  const typed = { 'e2e-fire': { slot: 6, name: 'Charmander', types: ['Fire'], hp: 70 }, 'e2e-water': { slot: 7, name: 'Lapras', types: ['Water'], hp: 130 } };
  for (const [id, card] of Object.entries(typed)) {
    const put = await page.request.put(new URL(`api/docs/cards/${id}`, BASE).href, { data: { binderId: 'e2e-guest', page: 1, status: 'listed', category: 'Pokémon', prices: [], ...card } });
    if (!put.ok()) fail(`listing ${card.name}: ${put.status()}`);
  }
  await g.locator('#gfType option[value="Water"]').waitFor({ state: 'attached' });
  await g.locator('#gfType').selectOption('Fire');
  await g.locator('#gCount').filter({ hasText: '1 of 3 cards match' }).waitFor();
  await g.locator('#gfType').selectOption('');
  await g.locator('#gfHMin').fill('100');
  await g.locator('#gCount').filter({ hasText: '1 of 3 cards match' }).waitFor();
  const typeOverflow = await g.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (typeOverflow > 1) fail(`phone guest page with type and HP filters scrolls sideways by ${typeOverflow}px`);
  await g.locator('#gFilters [data-gclear]').click();
  await g.locator('#gFiltBtn').filter({ hasText: /^Filters$/ }).waitFor();
  for (const id of Object.keys(typed)) {
    const gone = await page.request.delete(new URL(`api/docs/cards/${id}`, BASE).href);
    if (!gone.ok()) fail(`removing ${id}: ${gone.status()}`);
  }
  await g.locator('.gcard').filter({ hasText: 'Lapras' }).waitFor({ state: 'detached' });
  await g.locator('.gcard').filter({ hasText: 'Charmander' }).waitFor({ state: 'detached' });
  await g.locator('#gFiltBtn').click();
  // The Binders view: the card in its pocket, and nothing else.
  await g.locator('[data-gview="binders"]').click();
  const pocket = g.locator('#gBinderView .pocket[data-gi]');
  await pocket.first().waitFor();
  if ((await pocket.count()) !== 1) fail('the binder view shows more than the cards for sale');
  if ((await pocket.locator('.slotno').textContent()) !== '5') fail('the binder view puts the card in the wrong pocket');
  await pocket.click();
  await g.locator('#lbCap').getByText('Pikachu').waitFor();
  await g.getByRole('button', { name: 'Close full screen' }).click();
  const gOverflow = await g.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (gOverflow > 1) fail(`phone guest page scrolls sideways by ${gOverflow}px`);
  // Hide from guests: the binder leaves the Binders view and the card loses its place, still listed.
  const hid = await page.request.put(new URL('api/docs/binders/e2e-guest', BASE).href, { data: { ...showBinder, hiddenFromGuests: true } });
  if (!hid.ok()) fail(`hiding a binder: ${hid.status()}`);
  await g.getByText('None of the cards for sale are in a binder right now.').waitFor();
  await g.locator('[data-gview="all"]').click();
  await g.locator('.gcard').filter({ hasText: 'Pikachu' }).click();
  await g.locator('#lbCap').getByText('Pikachu').waitFor();
  if ((await g.locator('#lbCap .loc').count()) !== 0) fail('a hidden binder still shows where the card is');
  await g.getByRole('button', { name: 'Close full screen' }).click();
  if ((await g.request.get(new URL('api/guest/cards', BASE).href)).status() !== 200) fail('guest card list');
  // Details are optional: sign out, then look with both fields empty.
  await g.locator('#gSignout').click();
  await g.locator('#gName').fill('');
  await g.locator('#gContact').fill('');
  await g.getByRole('button', { name: 'See the cards' }).click();
  await g.locator('.gcard').first().waitFor();
  if ((await g.locator('#gWho').textContent()) !== 'Looking as a guest') fail('a guest with no details is not shown as a guest');

  // A CSV import of more rows than the server takes at once: it slows down and saves every one.
  await page.goto(BASE);
  await page.locator('#btnCsvImport').click();
  const rows = Array.from({ length: 130 }, (_, i) => `Import card ${i + 1},${i + 1}/130`);
  await page.locator('#ci_file').setInputFiles({ name: 'many.csv', mimeType: 'text/csv', buffer: Buffer.from(['Name,Number', ...rows].join('\n')) });
  const appInert = () => page.evaluate(() => document.querySelector('.app').inert);
  await page.getByRole('button', { name: 'Import 130 cards' }).click();
  // the import locks the page behind it, by keyboard too
  await page.locator('#ci_card[aria-busy="true"]').waitFor();
  await page.keyboard.press('Escape');
  if (!(await page.locator('#ci_card').isVisible())) fail('Escape closed the import while it was saving');
  if (!(await appInert())) fail('the page behind the import is not inert');
  for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
  if (await page.evaluate(() => !!document.activeElement?.closest('.app'))) fail('Tab reached the page behind the import');
  await page.getByText('Imported 130 cards').waitFor({ timeout: 90000 });
  if (await appInert()) fail('the page stayed inert after the import');
  const saved = Object.values((await (await page.request.get(new URL('api/data', BASE).href)).json()).cards).filter((c) => c.name.startsWith('Import card ')).length;
  if (saved !== 130) fail(`the import saved ${saved} of 130 rows`);

  // Actions on many selected cards: a counter that can't be closed, a few cards at a time, then it closes itself.
  const cardsNow = async () => Object.values((await (await page.request.get(new URL('api/data', BASE).href)).json()).cards);
  const imported = async () => (await cardsNow()).filter((c) => c.name.startsWith('Import card '));
  const hold = async (on, locator, dy = 10) => {
    let box = null;
    for (let i = 0; !box && i < 50; i++) {
      await locator.waitFor();
      box = await locator.boundingBox(); // null if the list was redrawn in between
    }
    await on.mouse.move(box.x + 20, box.y + dy);
    await on.mouse.down();
    await on.waitForTimeout(700);
    await on.mouse.up();
  };
  const selectImported = async () => {
    await page.reload();
    await page.locator('#vList').click();
    await page.locator('[data-scope="all"]').click();
    await page.locator('#q').fill('Import card');
    await page.getByText('130 shown').waitFor();
    await hold(page, page.locator('#main [data-card]').first());
    await page.locator('[data-pickall="all"]').click();
    await page.getByText('130 selected').waitFor();
  };
  await selectImported();
  await page.locator('#pickStatus').click();
  await page.locator('[data-setstatus="grading"]').click();
  await page.locator('#stAskYes').click();
  const counter = page.locator('#bulkProg');
  await counter.filter({ hasText: /Saving \d+ of 130/ }).waitFor();
  await page.keyboard.press('Escape');
  if (!(await counter.isVisible())) fail('Escape closed the counter while cards were saving');
  if (!(await appInert())) fail('the page behind the counter is not inert');
  for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  if (!(await page.locator('#bulkTitle').isVisible())) fail('the keyboard replaced the counter while cards were saving');
  if (await page.evaluate(() => !!document.activeElement?.closest('.app'))) fail('Tab reached the page behind the counter');
  await counter.waitFor({ state: 'detached', timeout: 90000 });
  await page.getByText('130 cards out for grading').waitFor();
  if (await appInert()) fail('the page stayed inert after the cards were saved');
  if ((await imported()).filter((c) => c.status === 'grading').length !== 130) fail('not every card went out for grading');
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByText('Undone: 130 cards are as they were').waitFor({ timeout: 90000 });
  if ((await imported()).some((c) => c.status !== 'binder')) fail('Undo left cards out for grading');
  // Quick sell them as one bundle, then undo it from Sales: the same counter and lock.
  await selectImported();
  await page.locator('#pickSell').click();
  await page.locator('[data-qsmode="bundle"]').click();
  await page.locator('#qs_split').selectOption('even');
  await page.locator('#qs_btotal').fill('130');
  await page.locator('#qs_go').click();
  await counter.filter({ hasText: /Selling \d+ of 130/ }).waitFor();
  await page.keyboard.press('Escape');
  if (!(await counter.isVisible())) fail('Escape closed the counter while cards were selling');
  if (!(await appInert())) fail('the page behind Quick sell is not inert');
  await counter.waitFor({ state: 'detached', timeout: 120000 });
  await page.getByText(/^Sold 130 cards together for \$130\.00/).waitFor();
  if ((await imported()).filter((c) => c.status === 'sold' && c.sale?.bundle).length !== 130) fail('not every card was sold');
  await page.locator('#bchip_sales').click();
  await page.locator('[data-unbundle]').first().click();
  await counter.filter({ hasText: /Putting back \d+ of 130/ }).waitFor();
  if (!(await appInert())) fail('the page behind the bundle Undo is not inert');
  await page.getByText('The 130 cards from the bundle are back').waitFor({ timeout: 120000 });
  if ((await imported()).some((c) => c.status === 'sold' || c.sale)) fail('the bundle Undo left cards sold');
  await selectImported();
  await page.locator('#pickDel').click();
  await page.locator('#pickDelYes').click();
  await page.getByText('Deleted 130 cards').waitFor({ timeout: 90000 });
  if ((await imported()).length) fail('Delete left cards behind');

  // The counter on a phone, with no sideways scrolling.
  await p.goto(BASE);
  await p.locator('[data-card]').first().waitFor();
  await p.locator('#main [data-card]').first().scrollIntoViewIfNeeded();
  const held = await p.locator('#main [data-card]').first().boundingBox();
  await p.mouse.move(held.x + 20, held.y + 20);
  await p.mouse.down();
  await p.waitForTimeout(700);
  await p.mouse.up();
  await p.locator('#pickDup').tap();
  await p.locator('#dupGo').tap();
  await p.getByText(/^Made 1 copy of 1 card/).waitFor();
  const bulkOverflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (bulkOverflow > 1) fail(`phone selection scrolls sideways by ${bulkOverflow}px`);

  // Bulk buy on a phone, with a card the server refuses. Its own page: the refusal is logged with console.error.
  const bb = await phone.newPage();
  bb.on('pageerror', (e) => errors.push(e.message));
  const bought = [1, 2, 3].map((n) => ({ id: `e2e-bb${n}`, name: `Bulk mon ${n}`, number: `${n}/99` }));
  for (const [i, c] of bought.entries()) {
    const put = await page.request.put(new URL(`api/docs/cards/${c.id}`, BASE).href, { data: { binderId: 'e2e-trade', page: 2, slot: i + 1, name: c.name, number: c.number, placeholder: true } });
    if (!put.ok()) fail(`adding a placeholder: ${put.status()}`);
  }
  const boughtCards = async () => (await cardsNow()).filter((c) => c.name.startsWith('Bulk mon'));
  const refuse = (route) => route.fulfill({ status: 400, json: { code: 'invalid_argument', error: 'Refused for the test' } });
  const bbSideways = () => bb.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const fillRows = async (list) => {
    await bb.locator('#btnBulkBuy').click();
    await bb.locator('#bb_scope').selectOption('');
    for (const [i, c] of list.entries()) {
      await bb.locator('[data-bbf="name"]').nth(i).fill(c.name);
      await bb.locator('[data-bbf="number"]').nth(i).fill(c.number);
      await bb.locator('[data-bbf="price"]').nth(i).fill('2');
    }
    await bb.locator('#bb_go').click();
  };
  await bb.goto(BASE);
  await bb.locator('[data-card]').first().waitFor();
  // all refused: Back returns to the form as typed
  await bb.route('**/api/cards/e2e-bb*/prices', refuse);
  await fillRows(bought);
  await bb.getByRole('button', { name: 'Back', exact: true }).click();
  if ((await bb.locator('[data-bbf="name"]').first().inputValue()) !== 'Bulk mon 1') fail('Back lost the typed rows');
  if ((await bb.locator('[data-bbf="price"]').nth(2).inputValue()) !== '2') fail('Back lost a typed price');
  if (await bb.evaluate(() => document.querySelector('.app').inert)) fail('the page stayed inert after Back');
  bb.once('dialog', (d) => d.accept());
  await bb.locator('#bb_cancel').click();
  await bb.unroute('**/api/cards/e2e-bb*/prices');
  // one refused: the counter says so, and Try again finishes it
  await bb.route('**/api/cards/e2e-bb2/prices', refuse);
  await fillRows(bought);
  await bb.locator('#bulkProg', { hasText: "Recorded 2 of 3. 1 didn't save: Refused for the test" }).waitFor();
  if ((await bbSideways()) > 1) fail('the phone Bulk buy counter scrolls sideways');
  await bb.unroute('**/api/cards/e2e-bb2/prices');
  await bb.getByRole('button', { name: 'Try the 1 again' }).tap();
  await bb.getByText(/^3 cards bought for/).waitFor();
  if ((await boughtCards()).some((c) => c.placeholder)) fail('Bulk buy left a placeholder');
  // the toast's Undo doesn't replace another dialog: what's typed there stays, and Undo is still offered after
  await bb.locator('#btnBulkBuy').click();
  await bb.locator('[data-bbf="name"]').first().fill('Typed meanwhile');
  await bb.getByRole('button', { name: 'Undo' }).tap();
  await bb.getByText('Close the open dialog first').waitFor();
  if ((await bb.locator('[data-bbf="name"]').first().inputValue()) !== 'Typed meanwhile') fail('the toast Undo replaced the open dialog');
  bb.once('dialog', (d) => d.accept());
  await bb.locator('#bb_cancel').click();
  await bb.getByRole('button', { name: 'Undo' }).tap();
  await bb.getByText('Undone: 3 cards are placeholders again').waitFor();
  if ((await boughtCards()).some((c) => !c.placeholder || c.prices?.length)) fail('the Bulk buy Undo did not restore the placeholders');

  // Check centering on a phone: a drawn card's front is measured, moving the frame changes the ratio, nothing scrolls sideways.
  const ct = await phone.newPage();
  watch(ct);
  await ct.goto(BASE);
  const drawn = await ct.evaluate(() => {
    const cv = document.createElement('canvas');
    cv.width = 900;
    cv.height = 1200;
    const g = cv.getContext('2d');
    g.fillStyle = '#2a2c30';
    g.fillRect(0, 0, 900, 1200);
    const k = 1000 / 88;
    g.translate((900 - 63 * k) / 2, 100);
    g.scale(k, k);
    g.fillStyle = '#f0cd3c';
    g.beginPath();
    g.roundRect(0, 0, 63, 88, 3);
    g.fill();
    g.fillStyle = '#325a8c';
    g.fillRect(3.4, 3, 57, 82);
    return cv.toDataURL('image/png').split(',')[1];
  });
  await ct.locator('#btnCenter').tap();
  await ct.getByLabel('Choose a photo of the front').setInputFiles({ name: 'front.png', mimeType: 'image/png', buffer: Buffer.from(drawn, 'base64') });
  const ratio = ct.locator('[data-ct-ratios="front"] li').first();
  await ratio.filter({ hasText: /Left \d/ }).waitFor();
  const measured = await ratio.innerText();
  if (!/Left (56\.[5-9]|57\.[0-2]) · Right/.test(measured)) fail(`Check centering measured ${measured}`);
  await ct.getByRole('button', { name: 'Printed frame', exact: true }).tap();
  await ct.getByRole('button', { name: 'Coarse 0.5 mm' }).tap();
  await ct.locator('#ctHandleSel').selectOption({ label: 'Left edge' });
  await ct.getByRole('button', { name: 'Move right' }).tap();
  if ((await ratio.innerText()) === measured) fail('nudging the printed frame did not change the ratio');
  const ctSideways = await ct.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll('.ct, .ct-body')].map((e) => e.scrollWidth - e.clientWidth)));
  if (ctSideways > 1) fail(`phone Check centering scrolls sideways by ${ctSideways}px`);
  ct.once('dialog', (d) => d.accept());
  await ct.getByRole('button', { name: 'Close Check centering' }).tap();
  await ct.locator('.ct').waitFor({ state: 'detached' });

  if (errors.length) fail(`page errors:\n${errors.join('\n')}`);
  console.log('Binder smoke test passed');
} finally {
  await browser.close();
}
