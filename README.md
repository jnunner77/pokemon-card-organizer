# Pokémon Binder Ledger

Every pocket, what's in it, and what it's worth. A self-hosted app for Pokémon cards in
binders: where each card sits, a high-resolution picture of it, and a price log that keeps
its value current on its own, in Canadian dollars.

It started as a claude.ai artifact; this is the same ledger as a small web app with its own
server, so it can update prices every day and keep your data on your own server.

## Automatic prices and pictures

Every morning (after 5:00 in your time zone, catching up if the server was off) the ledger:

1. **Matches each card** to its product on [PriceCharting](https://www.pricecharting.com), through
   its official API, and to the [TCGplayer](https://www.tcgplayer.com) product the
   [TCGdex](https://tcgdex.dev) card database names for it (see *New cards fill themselves in*). A
   card is linked to a PriceCharting product on its own only when exactly one product in its
   language (English, or "Pokemon Japanese …" for a Japanese card) has the same number, name, set
   and variant; otherwise its drawer lists the likely products for you to
   pick (or search for). Typos, "VSTAR"/"V Star" spellings and promos filed under other sets are
   handled, and a variant (a pattern, stamp, 1st Edition…) is matched to its own product
   (*Lapras [Master Ball]*). A *Holo* card is the product without a bracket (PriceCharting lists holo
   rares that way), never *[Reverse Holo]*, and a *Reverse Holo* card is never the holo. A ball
   pattern matches only the same ball (*Poke Ball* is PriceCharting's *[Ball]*, never *[Master
   Ball]*), and a stamp only the same stamp. A card linked to another printing's or ball's product
   before this was checked is matched again. A card
   PriceCharting had no certain match for is searched again a week later. One priced from
   TCGplayer that was missed because its Variant names a stamp every copy has (*30th Anniversary*
   on 30th Celebration cards), before such stamps were matched to the plain product, is searched
   at the next price update instead, once.
2. **Logs today's market price** in CAD, worked out from PriceCharting's ungraded price (recent
   eBay sales), TCGplayer's market price (recent TCGplayer sales), converted at the Bank of Canada's daily
   US$ to CA$ rate. PriceCharting and TCGplayer are the only price sources: Cardmarket was dropped
   as one, and past daily prices that included it keep it in their working until they age out or
   are rebuilt. By default it's a **blend**, as apps
   like Collectr do (see [How a card's daily price is worked out](#how-a-cards-daily-price-is-worked-out)).
   A **graded card** (its *Graded by* and *Grade* set) is valued at PriceCharting's price for its
   grader and grade instead (Grade 7, 8, 9, 9.5, PSA 10, BGS 10, CGC 10, SGC 10, TAG 10, ACE 10…),
   or the nearest grade PriceCharting has; when PriceCharting has no graded price for it, it gets
   the ungraded price, and its drawer says so. When PriceCharting doesn't answer for its product, or
   is paused, a graded card's last price stays until PriceCharting answers, rather than the
   ungraded one being logged.
   TCGplayer's prices come from TCGdex's free API, refreshed daily, for the
   card's own variant: TCGdex lists each card's regular, reverse holo and holo printings, patterns
   (Poké Ball, Master Ball, Cosmos…), stamps, 1st Edition and Shadowless separately, each with its
   own TCGplayer product. The card's **Variant** picks one ("Master Ball",
   "1st Edition Shadowless", "Pokemon Together Stamp"); a variant TCGdex doesn't list, or lists
   without a price, is never given another printing's price. TCGplayer's own catalog stands in
   for TCGplayer's price when TCGdex has none (see *TCGplayer's own catalog* below). The entry says
   which source it came from
   and keeps every price. If a source has no match, no price or doesn't answer, the others are
   used, and a card the card database prices is priced even before it's matched on PriceCharting.
   Each day adds one entry; the last
   30 days are kept, and older automatic entries are thinned to one a week (the last of each
   week) for the Pricing view's longer ranges. Prices you log yourself (what you paid, sales,
   listings, your own market prices) are never changed.
3. **Downloads the official picture**, the largest available: the card's TCGplayer product's
   (717×1000; also on days TCGplayer has no price for it, and the one TCGplayer's own catalog finds
   for a card TCGdex doesn't know), else TCGdex's own (600×825), which the TCGplayer product's
   replaces once there is one. One that won't download gives way to the next, so a card isn't left
   without a picture when TCGdex has none (it has no Trainer Gallery pictures, like Lost Origin's
   Snorlax TG10). A pattern or stamped variant gets its own TCGplayer product's picture, which
   shows it. A picture a card already has from pokemontcg.io (used until October 2026) or from
   PriceCharting (before it was read through its API) is kept. The picture is shown instead of
   your photo. Your photos are kept; each card has an *Official image / Your
   photo* switch.

Each card's drawer shows its PriceCharting and TCGplayer products, a 30-day price chart, and
*Update now*, *Change match* (search PriceCharting, or take the TCGplayer product TCGdex names),
*Don't use TCGplayer* (or PriceCharting) for that card, *Use TCGplayer's price* (ignore PriceCharting's
for that card; *Use both prices again* undoes it), and *Turn off*. **Settings** shows the last
run (updated, needing a match, problems), and *Update all cards* (below) starts one now, with
*Stop the update* while one is running.

When an update goes wrong, a **red banner** across the top of the binder (and of Administration →
Prices, and a failing check on the Overview) says what happened, which card it stopped at, and
shows the update's log, with *Start it again* (or *Stop the update*), *Copy log* and *Dismiss*:

- **Interrupted:** the server restarted, was updated or crashed during it. A crash's error is
  written to the log before the server stops, and a server that was killed outright is noticed
  when it starts again. Either way an update can be started again straight away. After a
  restart or an update the daily run starts again by itself; after a crash it waits to be
  started, so a run that crashes the server doesn't do it all day.
- **Stuck:** no card finished for 10 minutes (a site that never answers). It names the card and
  what it was doing (asking PriceCharting, the card databases, downloading the picture); stop it
  and start it again.
- **Failed:** the update ended with an error partway; the cards before it were priced.

The *Prices updated* figure turns red too (*Interrupted 24/40*, *Stuck 24/40*). The banner stays
until someone dismisses it, turning amber once a later update has gone through, so a problem in
the night isn't missed. The log is read from the server's daily log files, so it's there after a
restart.

On the first real run against a 122-card collection, 120 cards were matched, priced and
pictured automatically in under 5 minutes; the other two needed a choice (a card recorded
under the wrong set, and a promo only priced as a holo). Automatic prices were a median 7%
from the prices logged by hand a week earlier.

### The sources

No site's pages are read: every price comes from an API.

- **PriceCharting** needs a subscription. Paste its API token (PriceCharting's *Subscription*
  page → *API/Download*) under **Administration → Prices → PriceCharting**; the server checks it
  with PriceCharting before saving it. It's kept in a file of its own on the server, apart from
  the ledger (`SECRETS_DIR`, its own volume in Docker), and is never shown again, logged, or put in
  backups or exports. PriceCharting's API allows one call a second and blocks, then revokes, an
  account that makes more, so every call goes through a guard:
  - **one at a time, 1.25 s apart**, retries included, whether from the daily update, *Change
    match* or checking the token;
  - **too many requests (429): every call stops** for 10 minutes (or as long as PriceCharting's
    *Retry-After* asks), logged as an error, remembered across a restart;
  - **a breaker:** 5 calls failing in a row (after their retries) stop calls for 10 minutes;
  - **a daily budget** of 2000 calls (`PRICECHARTING_DAILY_LIMIT`; a 122-card binder needs about
    250): a warning at 80%, an error and no more calls until the next day (UTC) at 100%, counted
    across restarts;
  - **recent answers reused** for 10 minutes, so the same product or search isn't asked twice in a
    row (forgotten when the token is removed or PriceCharting's data purged);
  - **retries only when it's busy or unreachable** (408, 425, 5xx, no answer): twice more, with
    growing waits and its *Retry-After* (in seconds or as a date), within 90 seconds; never for an
    answer that won't change (400, 401, 403, 404).

  While PriceCharting is paused, the update prices from TCGplayer and asks it again
  afterwards by itself. *Administration → Prices* shows the calls made today against the budget,
  and a red notice while it's paused and why. If it stops accepting the token,
  that update stops asking it, prices every card from TCGplayer, and *Recent
  updates* says why. Without a token, prices come from TCGplayer only. Guests may
  see PriceCharting's values: the owner has PriceCharting's written permission. When the subscription ends, *Purge
  PriceCharting data* on the same page removes the token and everything that came from
  PriceCharting, as its terms ask: cards' PriceCharting matches, its prices in the daily price log
  (each day PriceCharting set or was part of is worked out again from the other sources, or
  removed when there were none) and its
  pictures (the next update downloads others). Prices you logged yourself stay; copies of the
  ledger on the server keep PriceCharting's prices until they age out.
- **The price guide:** each update downloads PriceCharting's whole Pokémon price guide (the
  subscription's *API/Download* CSV, about 95,000 products) in **one call**, through the same
  guard, and prices every PriceCharting card from it, and matches new cards against it, instead of
  one call per card (a search and a product each). It's downloaded at most once a day (it takes
  PriceCharting about half a minute to send); a product it doesn't have, a card added during the
  day, and *Change match* still ask the API, and if the download fails each card is asked about on
  its own as before. Graded prices and release dates are read from it when the subscription
  includes those columns; a graded card whose product has no graded prices in the guide is asked
  about on its own, so it still gets the price for its grade when PriceCharting's API has one. Purging PriceCharting forgets it.
- **TCGplayer's own catalog** from [tcgcsv.com](https://tcgcsv.com), a free public copy of
  TCGplayer's catalog API (sets, products, prices, pictures), refreshed daily, with no key. It fills
  what TCGdex doesn't have: a card TCGdex has no TCGplayer price for (Lost Origin's
  Trainer Gallery *Snorlax TG10*), a card TCGdex doesn't know at all, its picture, and its blank
  rarity and release date. The card is found in its set (by the set's name or code, or TCGdex's
  name for it, or a set that starts or ends with it, like *Lost Origin Trainer Gallery* for a TG card
  filed under *Lost Origin*, or *Scarlet & Violet 151* for *151*) by number, name and variant: a
  Poké Ball card gets TCGplayer's *Eevee (Poke Ball Pattern)*, never the regular card's price, and
  a regular common never its reverse holo's. When it isn't certain (two products fit), it's left
  alone. That product becomes the card's TCGplayer match. Only the sets the cards need are
  downloaded, each at most once a day, one at a time and a quarter second apart; after failing
  three times in a row it isn't asked again until the next update. A new card whose regular
  TCGplayer product TCGdex names isn't looked for there just for its picture.
  **Japanese cards** (language *Japanese*) are priced and pictured the same way from TCGplayer's
  Japanese catalog (tcgcsv.com's *Pokemon Japan*, with English product names, like *Pokemon Card
  151* for set code *SV2a*): the US$ price is converted to CAD at the Bank of Canada's rate, and
  only blank fields are filled, so prices and pictures you entered stay. A Japanese card is only
  ever matched to Japanese products (on TCGplayer and on PriceCharting's *Pokemon Japanese …*
  sets), and an English card (or one with no language) never is, even when the numbers agree.
  **Japanese cards also get their details** (set, set code, rarity, illustrator and release date,
  plus category, Pokémon type and HP from TCGdex's Japanese catalog) filled in like English ones, and can be looked up by their English name alone ("Pikachu"; a
  number like 25/165 or a set code like SV2a narrows it): the *Add card* form does it when the
  card's Language is Japanese, and *Find a card* → **Any card** and the Trade dealer's side have an
  **English / Japanese** choice (kept in the browser). A Japanese card is never given an English
  match, nor an English card a Japanese one. The server keeps a compact index of TCGplayer's
  Japanese catalog (about 460 sets and 40,000 cards) in `japanese-cards.json`: it's built once,
  about ten minutes of downloads, one set a second, after the first start (until then Japanese
  lookups, fill-ins and the Add card form's lookup wait and say how far it is, "120 of 462 sets"; Any card search
  already works on the sets indexed so far; English ones are unaffected), and then refreshed
  once a day around 21:00 UTC, downloading only the sets whose *modifiedOn* changed plus ten of the
  oldest as a safety net. The illustrator comes from TCGdex's Japanese catalog. Japanese Any card
  prices are TCGplayer's only (PriceCharting isn't asked there); the daily update still prices
  Japanese ledger cards as above.
  There are no Cardmarket prices for them and no Japanese master sets. Cards in Korean,
  Chinese or other languages aren't looked up in TCGplayer's catalog; PriceCharting matching
  for them is unchanged (it can still match the English product). When the Japanese catalog
  doesn't answer, the update logs it and carries on with the other cards.
- **TCGdex** is a free public API with no key. When tcgcsv.com is busy and asks for more than a
  few seconds' wait, it's left for that card until the next update rather than holding it up.
- **pokemontcg.io is no longer used** (since October 2026): it failed about one request in three
  (500 and 502 answers, often asking for a minute's wait), and only added slightly larger pictures
  (733×1024 against TCGplayer's 717×1000), a few blank details and TCGplayer prices that TCGdex and
  TCGplayer's own catalog already give.
- **Pace:** an update moves to the next card after one second; each source keeps its
  own pace on top (PriceCharting 1.25 s between calls, tcgcsv.com ¼ s), and the price guide spares
  most PriceCharting calls.
- Links saved before PriceCharting was read through its API (by page address) are moved to their
  API product at the next update; one PriceCharting no longer has is matched again.

## Update all cards

The daily update logs every card's price and looks for what cards are missing, but some things
are only tried again once a week (a card the databases didn't have). **Settings → Update all
cards** does it now, for every card, all at once or one kind:

- **Everything:** looks every card up again in the card database (TCGdex), even the ones asked
  about this week, then logs today's price and downloads its picture.
- **Prices:** logs today's price for every card, nothing else (no lookups, no pictures).
- **Pictures:** downloads a picture for each card without an official one, or with TCGdex's smaller
  one (TCGplayer's product picture replaces it). It logs no price, and doesn't count as the day's
  price update.
- **Details:** looks every card with a blank set, set code, rarity, illustrator, release date or
  category up again in TCGdex. What you typed is never replaced.

Each button says how many cards it covers, shows its progress while it runs (with *Stop the
update*), and Settings says how the last picture update went (*4 pictured · 1 still without a
picture*). A card still blank afterwards is one the databases can't place by itself: its name or
number is off, or several cards match (see Cards to check); its drawer has the Google searches.

## New cards fill themselves in

Adding a card only needs its **name and number**:

- As you type them in *Add card*, the empty **Set, Set code, Rarity and Illustrator** fields are
  filled from [TCGdex](https://tcgdex.dev), a free, open card database, and marked so you can see
  (and *Undo*) what was filled. When several cards have that name and number (a number without the
  set size, like `51` instead of `51/162`), you pick yours from pictures. What you type is never
  replaced.
- As soon as the card is saved (from the form, a CSV import or the API) the server fills whatever
  is still empty and then looks up its **price and official picture**, so the card is complete
  within seconds instead of the next morning.
- *Settings → Update all cards → Details* does the same for cards already in the
  ledger (illustrators, for instance), and the daily price run fills blanks too. Cards looked up
  are asked about again after a week, in case TCGdex has added them.
- A lookup also saves the card's **category** (Pokémon, Trainer or Energy), a Pokémon's **types**
  and its **HP** from TCGdex. Nobody types these, so they follow the matched card and change if the
  match does. After an update that adds them, cards already looked up are looked up once more.
- What TCGdex leaves blank for a card it found (a rarity or release date) is filled at the next
  price update from TCGplayer's own catalog and the card's PriceCharting product. Older rarity
  names are put in the binder's words ("Rare Ultra" becomes Ultra Rare). Again, nothing you typed
  is replaced.

On a 122-card collection, looking every card up added 108 illustrators; the cards not found
were from the *Trading Card Game Classic* box, a brand-new promo, and a misspelled name.
Only English cards are looked up.

### Search Google for what's still missing

When the databases and price sites come up empty, the card's drawer offers a Google search for
exactly what's missing, naming the card as you have it (name, set, number, variant, a language
other than English, and the grade of a graded card), opening in a new tab:

- **No picture:** *Search Google Images* in the empty picture box (and *Find photo on Google* next to
  the photo buttons). Save the picture you find and add it with *Choose photo*, or copy it and paste it.
- **No price:** *Search Google for its price* under Current value. *Look up prices* always has
  *Google* next to TCGplayer, PriceCharting and eBay.
- **Blank details:** under Number, *Missing rarity, illustrator* (whichever of set, set code,
  rarity and illustrator are blank) with *Search Google* for them.

Each one goes away once the card has it.

## Cards to check

Each night (and once after an update) every card is checked against TCGdex. A **To check** count
in the summary bar opens the list, flagged pockets show a **!**, and the nightly report
(`status.txt`) lists them so the *attention* alert fires until they're dealt with:

- **Filed under another set**: the set it's filed under is one TCGdex knows, but the card's name
  and number belong to another (Bill 118/130 filed under Base Set is from Base Set 2). One tap
  files it under the right set, with your own label for that set when another card has one. Your
  own naming (PBS, "Scarlet & Violet Base") is never flagged, and nor is a promo filed under the
  set it came with. Until it's dealt with (filed under the right set, or *Ignore*), the card gets
  no prices or picture from that match: a card that only shares its number would be priced
  instead.
- **Name may be misspelled**: not found, but a card with that number has a close name in the same
  set (Mega Eelktross EX → Mega Eelektross ex). One tap renames it, keeping how you write "EX";
  its details, price and picture then fill in.
- **Several cards match**: pick yours from pictures.
- **Not in the card database**: TCGdex doesn't have it (Classic box cards, brand-new promos).
  *Ignore* it if it's right; it comes back only if its name or number changes, and it's checked
  again weekly in case TCGdex adds it.
- **No certain price match**: open it and choose the product.
- **Price sources disagree**: one of its prices is more than 3 times another and at least US$5
  apart (PriceCharting US$8.50, TCGplayer US$310), which usually means one of its matches is
  another printing or set. It stays flagged until its matches change, or you tap *The prices are
  right* (the blend already leaves out a source too far from PriceCharting's price).
  *Fix past daily prices…* cleans up the days already logged (below).

### How a card's daily price is worked out

*Administration → Prices → How a card's daily price is worked out* chooses the method; daily
prices use it from the next update, and *Rebuild past daily prices…* works the past ones out
again with it.

- **PriceCharting is the anchor** (eBay sold prices: what collectors pay each other); TCGplayer
  when PriceCharting has no price that day. A source further from it than the
  **tolerance** (25%) is taken to be another card's price.
- **Blended** (the default): the weighted average of the sources, **PriceCharting 50%,
  TCGplayer 50%**. A source left out gives its weight to PriceCharting; one with no
  price that day shares its weight among the others. PriceCharting US$100, TCGplayer US$110
  → US$105; PriceCharting US$102.71, TCGplayer US$352.67 (another card's) →
  US$102.71.
- **Highest**: the highest source, unless it's more than the tolerance from PriceCharting; then
  PriceCharting's price.
- **PriceCharting first**: PriceCharting's price, else TCGplayer's.
- **TCGplayer's price for one card**: a card's drawer has *Use TCGplayer's price* for the cards
  where TCGplayer is more accurate. On a day TCGplayer has a price, that is the card's price,
  whatever the method and tolerance (both prices are still kept on the entry, whose note says
  PriceCharting's wasn't used); on a day it has none, PriceCharting's is used. *Use both prices
  again* puts the card back on the method. The choice stays through *Change match*, *Turn off* and
  a match found again, and *Rebuild past daily prices* and *Fix past daily prices* follow it. Graded
  cards stay at PriceCharting's price for their grade, sealed items aren't affected, and a
  TCGplayer price left out because TCGdex's card is another set than PriceCharting's product is
  still left out.
- A **graded card** is always PriceCharting's price for its grade.
- **PriceCharting knows every set and variant; the card databases don't.** TCGplayer's
  prices come through TCGdex, which has subsets of them. So when a card has a
  PriceCharting product, they count only when TCGdex's card is from the same set as PriceCharting's
  product (a reprint sub-set like the 30th Classic Collection counts as 30th Celebration) and, for
  a product of a variant beyond the plain printings (a stamp, a Poké Ball pattern), the card is
  priced for that variant. Otherwise PriceCharting's price stands alone, and the day's note says
  why (*TCGplayer left out: the card database's card is from Paldea Evolved,
  PriceCharting's product from 30th Celebration*). The rebuild applies this to past days too.
  A stamp every copy of a card has (*30th Anniversary* on 30th Celebration cards) doesn't make it
  another variant, so it's matched to PriceCharting's plain product unless PriceCharting lists the
  stamped one.

The weights and the tolerance can be changed there too. Each daily price's note shows the working
(*blend of PriceCharting US$100.00 (50%), TCGplayer US$110.00 (50%)*,
or what was left out and why), and the card's drawer says which method is used.

**Rebuild past daily prices…** shows what would change first (how many daily prices on how many
cards, the collection's value before and after, the cards that change most), takes a copy of the
ledger (under *Backups*, to undo it by restoring), then works every automatic daily price out
again from the sources' prices it kept, at its own day's rate. Graded prices, prices you logged
yourself, and daily prices from before each source's price was kept stay as they are.

**Fixing past daily prices.** When a source was matched to the wrong card for a while (a 30th
Celebration reprint priced as its Aquapolis or Paldea Evolved original), *Fix past daily prices…*
in the card's price log (or in *Cards to check*) takes it out of the card's history: untick the
sources that were wrong, and each daily price is worked out again from the ones left (by the
price method below) at that day's rate, or removed when none is left. It shows each day's before and after first,
and *Undo* puts them back. Prices you logged yourself are never changed; a single daily price can
also be deleted with its ✕.

How a card is matched in TCGdex: by its name and number, then the set size ("149/147") and the set
it's filed under. When it's filed under a set TCGdex knows, that set's cards come first, then the
same name in its **reprint sub-sets** (30th Classic Collection, Celebrations Classic Collection,
Trainer Galleries, Galarian Gallery), whose cards keep the printed number of the card they
reprint: a 30th Celebration Lugia 149/147 is the Classic Collection's, not Aquapolis's. TCG
Pocket's digital cards are never matched. A match you chose is kept; automatic ones made before
these rules are looked up once more.

Nothing is changed by itself: what you typed only changes when you tap a fix. A card TCGdex
doesn't have, but that a price site matched (for certain, or as you chose), isn't flagged: the
price site confirms its name and number.

### Details from the price match

Every price update also reads the card's PriceCharting product, when it has one: its set (and
release date, when PriceCharting gives one). The TCGplayer product only gives a price to compare.
They fill the card's empty fields, after TCGdex has filled what it knows (so
Classic box cards and new promos get a set too).
When you chose the product yourself and the card is filed under a different set, the card takes
the product's set: you said that product is your card.

Choosing a product that names a variant, like *Rayquaza [Ball]* or *Lapras [Reverse Holo]*, puts
that variant (*Ball*, *Reverse Holo*) in the card's **Variant / stamp** straight away, on whichever
site you chose it. A variant you already typed that agrees with it (*Reverse holo*) stays as you
wrote it; choosing a plain product leaves the field as it is. An open card shows the new value at
once, and anything you were typing in it is kept.

## Condition and value

Automatic prices are near-mint market prices. A raw card's value is that price times its
condition's share, the upper end of the usual ranges: **Near Mint 100%, Lightly Played 85%,
Moderately Played 60%, Heavily Played 35%, Damaged 15%** (a blank condition counts as Near Mint).
It's the value everywhere: pocket prices, the List view, totals, sorting by price, quick-sell
profit and CSV export. The card drawer shows both ("Lightly Played 85% of $10.00 near mint").
Prices you log yourself are what that copy is worth and stay as entered, and a graded card is
priced for its grade (PriceCharting's price for it, see above), so neither is adjusted
(`public/condition.js`).

*Settings → Scale prices by condition* turns this on or off. It's on until someone turns it off, and
it's shared: everyone using the ledger, guests' pages included, sees the same prices, and open pages
update without reloading. Off, every raw card counts the full near-mint price wherever its value is
used (selling, trades, guests' prices and price watch alerts too), and card details and the Pricing
view say so. Logged prices, graded cards and prices set for guests are the same either way, and no
stored price is changed, so turning it back on brings the condition's share back. Editors and
administrators can change it; view-only people see whether it's on. Switching it changes values, so
a price watch can be reached at the next check.

## Owner

Each card's details have an **Owner**: Megan, Justin, Maiya or Both (Megan and Justin's). A card you add starts as its
binder's owner, or Justin's when the binder has none or the card isn't in a binder (change it before
saving if it isn't); cards imported from CSV without an owner, and older cards, are blank until you set it.

Binders and display cases have an owner too: chosen in *New binder* or the binder's settings (**Edit**
in the binder list, or *Rename / edit binder*), and the one picked for a [master set](#master-sets) is kept on its binder. It's only the
starting owner for cards added to it (with *+ Add card*, an empty pocket, or photos of a page);
changing it doesn't change the cards already in it. It's saved with *Save changes*, copied by *Duplicate*, and has its own
*Owner* column in CSV import and export.

On binder pages and in display cases, a dot in the bottom-right corner of each card shows its owner: red for
Justin, green for Maiya, half red and half blank for Both, and none for Megan or when no owner is set. A pocket
with several copies shows the top copy's dot. Hovering the dot names the owner.

## Filters

*Filters* in the List view narrows the cards shown (in this binder, or *All cards*): by **owner**
(tick any of Megan, Justin, Maiya, Both, Not set), **set**, **rarity**, **illustrator**, **status**, **placeholders**
(*Placeholders only* for the cards you still need, *No placeholders* for the rest), **release year**
(from / to) and **value** in CAD (min / max). Cards with no release date or value are left out when
those filters are set. The count and total value of what's shown sit next to the button, and filters are remembered
on this device until *Clear filters*.

To change many cards at once, filter, press and hold a row, *Select all*, then use the selection's
buttons. *Owner* sets the owner of every selected card; for example, to make everything that isn't
*Both* Justin's, tick Megan and Not set, select all, and choose Justin. When more than one card
would change, it asks first (*Set 3* or *Back*). The selection bar shows the selected cards' total
value (CAD, each copy counted) next to the count, updating as you select and deselect, and says
how many selected cards are unpriced and how many aren't counted (placeholders, sold
or traded cards and watchlist-only cards, as in *Est. value held*).

*Status*, *Owner*, *Watch*, *Placeholder*/*Owned*, *Delete*, *Duplicate*, undoing a status change, *Quick
sell*, *Bulk buy* and their *Undo* save a few cards at a time behind a counter ("Saving 120 of 312…"), waiting
when the server says to. The counter can't be closed while it runs, nothing on the page behind it can be
reached, and it closes by itself when every card is saved. If some aren't, it says how many and why, those
cards stay selected, and *Try the 12 again* sends just those (*Price* works the same way). If none of a
*Quick sell* or *Bulk buy* saved, *Back* returns to what you typed.

In a binder's pages, the selection bar has *Select page* (every card on the page you're looking at, every copy
of a stacked pocket) and *Select binder* (every card in the binder, on every page); each becomes *Clear page* /
*Clear binder* once everything it covers is selected. The selection stays as you flip or swipe to other pages,
and the bar says how many selected cards are on other pages ("12 selected · 9 on other pages"). When the whole
binder fits on the page there is just *Select all*. The list view, display cases and the watchlist keep a single
*Select all* for what's shown.

## Table

*Table* (above the pages, next to *Photos*) opens every card (all binders, display cases and loose
cards) in one table, to change their details like a spreadsheet: owner, notes, name, set, set code,
number, rarity, variant, language, condition, grader, grade, illustrator, status and placeholder.
A sealed item (see [Sealed product](#sealed-product)) has blank cells for the card-only columns, and
an editable *Sealed type* column that's off until you turn it on.

- **Locked headers:** the header row and the card's name stay in place while you scroll down or across.
- **Dropdowns** for owner, status, condition, language and graded by, and a tick box for placeholder;
  set, set code, rarity, variant and illustrator suggest the values your cards already use.
- **Saving:** a change saves when you leave the cell, with *Undo*. **Enter** saves and goes down a row
  (Shift+Enter: up), **Esc** puts the cell back, **Alt+Enter** starts a new line in notes. A card
  can't be left without a name.
- **Filters in each header:** tick one or more values (with how many cards have it, and *(blank)*;
  long lists have a search box, *Tick all* and *Clear*), and choose **is any of** or **is none of** to
  keep or leave out the ticked ones. Or type to match part of the name, number or notes (*(blank)* and
  *(not blank)* work there too); **not** next to the box (or a leading **!**, like `!promo`) shows the
  cards that don't match. Filters combine, the count of cards shown is at the top, and *Clear filters*
  shows them all again (and turns the expression off). Rows stay put while you edit, until you change
  a filter or the sort.
- **Sorting:** click a header to sort by it, again to flip it; **Shift+click** another header to sort
  by it next, for ties (the headers show ▲1, ▼2…). *Sort* lists the levels to change the column, flip
  it (A to Z, low to high), move it up or remove it, or add *Then by*, without a keyboard too.
- **Expression:** *Expression* opens a filter you write, for anything the headers can't say, like
  `set = "30th Celebration" and not owner in (Megan, Both) and (value > 10 or grader != Raw)`:
  - comparisons: `=` and `!=` (as shown or as stored: `status = sold`, `owner = "Not set"`,
    `location = "Binder 1"`, `released = 2026`), `~` contains and `!~` doesn't (`name:pika` works
    too), `> >= < <=` on value, paid, grade, card number and release date (`released >= 2024-06`),
    `in (a, b)` and `not in (a, b)`, `is blank` and `is not blank`;
  - `and` (or just a space), `or`, `not` (or `!`) and brackets; `and` goes before `or`;
  - a word on its own (`pikachu`, or `"full art"`) searches the name, set, number, rarity, variant,
    illustrator, grade, owner and notes. Columns go by their heading or key; case and accents don't
    matter.

  Write it, then **Apply** (or press **Enter**) to filter the table with it: typing, picking a
  suggestion, adding a condition or trying an example only changes the text, so the table stays put
  while you edit. Until it's applied the editor says so, with how many cards it would match, and
  *Revert* goes back to the applied one. As you type, it suggests the columns, the comparisons that
  suit the column, and the values your cards have; tap one to put it in. A mistake is pointed out
  (what's wrong and where) and can't be applied until it's fixed. *Add* builds a condition from a
  column, comparison and value, joined *with and* or *with or* (tick *not* for the opposite).
  *Use the header filters* moves the header filters into the expression, *Clear* stops filtering
  with it, *Save as…* keeps it under a name to use again (tap it to apply it; × deletes it), and
  *How to write an expression* has examples to try. The expression and the header filters both have
  to match; untick *Filter with this expression* to set it aside.
- **Columns:** Location and Released are shown to read but not edit. Picture, value, paid and the
  PriceCharting / TCGplayer match are off unless you turn them on in *Columns*.
- **↗** next to a name opens the card's details (picture, prices, moving it).

Columns, filters, the sort, the expression and saved expressions are remembered on this device. View-only accounts can look and filter,
but not edit.

## Pricing

*Pricing* (next to *Find a card*) shows what your cards are worth over time, for **All cards**, one
binder, or the cards not in a binder:

- **Date range:** 1D (since yesterday: what the latest daily price update changed), 7D, 30D, 90D,
  1Y, All (from the first price), or *Custom* from / to dates.
- **Filters:** owner, set, rarity, illustrator, status, release year and value, like the List view's (kept
  separately, and remembered on this device).
- **Value** at the end of the range, the **change** since its start ($ and %), and the high and
  low, with a chart of the total; point at (or tap, or use the arrow keys on) the chart to read any day.
- **What moved:** the cards with the biggest moves, or added up by *Sets*, *Binders* or *Owners*,
  sorted by the biggest move ($ or %), or by change, %, value or start value, high to low or low
  to high (cards with no start price, so no %, go last). Pick it in *Sort by*, or click the
  *Start*, *End*, *Change* or *%* heading, and again to flip it; ▼ is high to low, ▲ low to high.
  Tap a card to open it; tap a set, binder or owner to see just its cards.

Each day counts the cards you have now at that day's prices (their condition-adjusted value, unless
that's turned off in Settings, as everywhere else). A card priced only later in the range counts at its first price before then, so
the line shows prices moving rather than cards being added. Placeholders and sold or traded cards
aren't counted. Daily prices are kept for 30 days and one a week before that, so ranges longer than
a month are weekly at their start.

## Selling

*Selling* (next to *Pricing*) is the overview of everything you've sold, from **all binders** or the
cards sold from one binder:

- **Date range:** 7D, 30D, 90D, 1Y, All (the default, from your first sale), or *Custom* from / to dates.
- **Filters:** owner, set, rarity, illustrator, status (sold or traded), release year and **sold for** in CAD, like
  the Pricing view's, plus **where** it sold. Kept separately and remembered on this device.
- **Totals:** what it all sold for (cards and sales: a bundle is one sale), the **profit** and margin on
  what the cards cost, the average per card and the best sale.
- **Chart:** what sold each day (ranges up to a month), week (up to six months) or month; point at
  (or tap, or use the arrow keys on) a bar to read its total, cards and profit.
- **Sales by** *Cards*, *Occasions* (where and when: the card show on the 27th, eBay on the 3rd),
  *Where*, *Sets*, *Binders* (sold from), *Owners* or *Months*, sorted by latest, highest sale, most
  profit, biggest loss, best margin or most cards. Tap a card to open it; tap an occasion, place, set,
  binder, owner or month to see just its sales.

Profit is what each card sold for against what you paid for it, or its market price when you hadn't
logged a paid price, as it was on the day you sold it (the same profit as the Sales view). Cards with
neither are counted in what sold but not in the profit.

## Price watches and alerts

Watch a card for a price, and get an email when it gets there: a **buy** price (at or below it) for a
card you want, and a **sell** price (at or above it) for one you have. Buy and sell alerts come as
**separate emails** ("Buy alert: …" in green, "Sell alert: …" in amber), each listing every card that
reached its price, with its value, your price, how far past it is, and links to its TCGplayer and
PriceCharting products and an eBay search.

- **A card you have:** its details have a *Watch price* section, with *Buy at or below* (to buy another
  copy) and *Sell at or above*. Or press and hold cards, select more, and tap **Watch** to give them
  all the same prices (a blank box stops watching that side).
- **A card you don't have:** *Find a card* → **Any card**, choose it (and its printing), tap **Watch
  price** and type the price you'd buy it at. It goes on the **Watchlist**, not in a binder: it gets a
  price every day like a placeholder, but isn't in any binder, total, the List's *All cards*, the
  Table, Pricing, Bulk buy or the CSV export. *Find a card* finds it, *On your watchlist*. Once you
  get it, **I got it: add to my cards** in its details makes it yours (no longer watched to buy), ready
  to put in a binder under *Location*; moving it into a binder straight away makes it a placeholder
  there, still watched.
- **The Watchlist** view lists every watched card and every card on the watchlist, the ones that
  reached a price first (*Buy now*, *Sell now*), then the closest. Watched cards have a mark on their
  pocket (a star once a price is reached) and *Watching* in the List view. The alert emails' *Open your
  watchlist* link opens it.

The value compared is the one the binder shows: the latest market price or sold comp, a played card's
automatic price adjusted for its condition (unless that's turned off in Settings), and a graded card's price for its grade. Watches are
checked after each price update and a card's *Update now*, and every hour (so a price logged by hand
counts too), and an alert is sent **once** when a card reaches its price, and again only after its
value has moved back past it and reaches it again (or its price is changed). An email that couldn't
be sent is logged as an error (Problems) and tried again at the next check. Prices are daily
market values, so a card's value reaching $5 means it's worth that now, not that someone is selling
one for $5.

**Setting up the emails** (*Administration → Alerts*, administrators only): alerts are sent through a
Gmail account with an **app password**, which is free. Turn on 2-Step Verification in your Google
Account, then *Security → 2-Step Verification → App passwords*, make one and paste its 16 letters,
with the Gmail address and who the alerts go to (the Gmail address itself by default, or up to five
addresses). Saving sends a test email first, so an address and password Gmail refuses aren't saved;
*Send test email* sends another, and *Turn off* removes the settings and the password (watches stay).
The app password is kept in a file of its own in `SECRETS_DIR` (like PriceCharting's token): never
shown again, logged, or put in backups or exports. The server needs to reach `smtp.gmail.com` on
port 465.

## Placeholders

A **placeholder** holds a pocket for a card you don't have yet: it sits in its pocket (dimmed, with a
dashed outline and a *Placeholder* label), keeps getting its daily price so you know what it costs,
but its value isn't counted in any total and it can't be quick sold. The summary bar says how many
placeholders aren't counted.

- **Card details:** the *Placeholder* switch saves straight away; tick it when adding a card too.
- **Press and hold** a card (select mode): *Placeholder* marks the selected cards, and *Owned*
  switches them back when they all are placeholders.
- **CSV:** a *Placeholder* column (yes/no) on import and export.

## Bulk buy

**Bulk buy** (at the top, next to *Import CSV*) records a stack of cards bought together (16 cards at
a card show) against the [placeholders](#placeholders) waiting for them:

1. **Look in** picks where the placeholders are: the binder or display case you opened it from (it
   starts there), another one, or *All binders and cases* (the cards in no binder too). Only
   placeholders there are filled.
2. Type each card's **name and number**; a new row opens as you go (**Enter** moves along). As soon as
   both are in, the row shows the placeholder it found: its picture, set, variant and pocket. Case
   and accents don't matter, `51` finds *51/162* and *051/162* (but `51/162` never *51/165*), and
   *Pikachu* finds *Pikachu ex* when no card is called just Pikachu.
3. When several placeholders fit (a regular, reverse holo and Poké Ball copy, or the same number in
   two sets), the row asks **which one** you bought. Copies of the same printing aren't asked about:
   the first free pocket is filled. Two rows for the same card fill two placeholders.
4. Enter what you paid for each card, then the **tax** for the whole purchase at the end, with the
   currency, date and (optionally) where. The tax is shared across the cards **in proportion to their
   prices**, to the cent, and each row shows its price, its share of the tax and the two together;
   the total shows the subtotal, tax (and its rate) and total.
5. A card with **no placeholder** is **flagged in red** and **not entered**: no placeholder in your
   binders, its placeholder is in another binder than the one you're looking in (the row says which),
   already owned (not a placeholder), or every placeholder for it already taken by the rows above. Its price still counts for sharing out the tax, so the other cards only get their own share.
6. *Record* switches every matched placeholder to owned and logs an **I paid** price of its price plus
   its tax share (noted *Bulk buy of 16: $10.00 + $1.19 tax*), a few cards at a time behind the counter (with
   *Try again* for any that don't save), with **Undo**. Flagged
   cards are listed afterwards: one whose placeholder is in another binder can be filled by another
   bulk buy looking there, and one with no placeholder added with *+ Add card* if you're keeping it.

Closing it with cards typed asks first. View-only accounts don't see it.

## Trade evaluator

**Trade** (at the top, next to *Bulk buy*) works out a trade with a dealer before you agree to it:
two of your cards for one of theirs and cash, a graded card for a stack of yours, or any mix.
Nothing in the ledger changes until you record it (step 4). You can have [several trades open at once](#several-trades-at-once).

1. **Dealer gives** and **I give** each take cards and cash.
   - **Your cards:** type part of a name, set or number under *I give* and pick it (Enter takes the
     first). It comes with its price for guests when you've set one (the note under it shows its
     market value too), otherwise its current value (a graded card's is its grade's price), its grade
     and where it is. Only your cards listed for sale are offered, and not ones in a binder or
     display case hidden from guests. Several copies of one card (same printing, variant, language and
     grade) show once, at the first copy's place, with "· 4 copies"; once you add it to the trade,
     the next copy comes up.
   - **The dealer's cards:** type part of any card's name, set or number under *Dealer gives* (the
     same card database as *Find a card → Any card*, so it doesn't have to be in your ledger) and pick
     it. The regular printing is chosen first, even when it has no price. Its value is today's price
     for its printing (pick another printing, like a reverse holo or a 1st Edition, and the value
     follows). Pick the grader and type the grade (PSA, 10) and the value becomes PriceCharting's
     price for that grade, or the nearest grade it has (it says which); when there's no graded
     price, it says so and you put in the value. A value you type in yourself stays until you change
     the grade or printing again. *+ Type in a card* takes a card by hand: name, grader, grade and
     value.
   - *+ Type in a card* works on your side too, for a card that isn't in the ledger.
   - **Scan cards** on either side scans a stack of cards (see *Scan several cards* under *Find a card*) onto
     that side. Under *Dealer gives* they are found in the card database, as when you type them in
     (the **Sets** picker narrows them the same way); under *I give* they are matched against your
     cards for sale, one copy each (a copy already in the trade, or in another row, isn't matched
     again, and a card you own that isn't for sale says so). **+1 copy** on a found row adds the
     same card again right after it (under *I give*, another of your copies for sale, or it says
     there is none). **Add N cards to Dealer gives / I give** puts them in the trade, priced as
     cards typed in.
   - Card lookups need the server to reach the card database (and `CARD_LOOKUPS` on); without them,
     type the dealer's cards in.
2. **Trade %:** when the dealer takes your cards at a percentage ("80%"), put it in *Dealer takes my
   cards at*; *Dealer's cards count at* does the same for theirs (a dealer selling at 110%). It
   applies to cards, never to cash. A card can have its own percentage (high-end cards at 85%, the
   rest at 70%); blank uses its side's.
3. The **breakdown** shows each side's cards' market value, trade %, trade value, cash and total in
   trade, then:
   - the **cash that evens it** at those percentages and who adds it, with a button that puts it in
     that side's cash;
   - what you **gain or give up in market value** (the dealer's cards and cash against yours, and as a
     percentage of what you give), within a dollar or half a percent called about even;
   - the rate your cards **effectively go at** (what you get for them, counting the dealer's cards at
     market), and what the dealer's cards cost you as a percentage of theirs.
   A card with no value yet is flagged and not counted.

4. **Record trade…** once it's agreed. Each card you get has its own **Goes to**: a binder's next
   empty pocket, a display case, the pocket of its placeholder (offered first when you have one for
   it, as *Bulk buy* finds them), or *Not in a binder for now*. Every card needs a value first.
   Recording it, all at once or not at all:
   - adds the dealer's cards to your ledger (or fills their placeholders), each with a **Paid** price
     of its share, by value, of what you gave for them (your cards' value plus the cash you gave,
     less the cash you got; *Paid where* Trade) and its value in the trade as its market price;
     looked-up cards fill in their details and picture like any new card;
   - marks your cards **Traded**, out of their binders (their pockets stay empty), each sold for its
     share, by value, of what you got (the dealer's cards' value plus the cash you got, less the
     cash you gave), with its profit;
   - shows the trade on the **Sales** view as one group: what you gave and got, your cards with their
     profit, and the cards you got with what each cost. Its **Undo** (or the one on the toast) puts
     your cards back where they were, removes the cards you got and makes filled placeholders
     placeholders again. A trade where you give only cash is there too, with no sale.

Values are in CAD. A card of yours sold or traded since is dropped from every open trade.

### Several trades at once

While you help one customer, another can be waiting: every open trade is a **tab** above the two
sides, showing the customer's name (or *Trade 1*, *Trade 2*…) and a short summary (*Empty*,
*3 cards · $40.00 cash*). **+ New trade** opens another, up to 10 at once. Tabs work with the arrow
keys (Left and Right wrap round), Home and End, and on a phone they scroll sideways. Each trade keeps
its own cards, cash, percentages and search.

- **Customer (optional)**, up to 40 characters, names the tab and fills *Traded with* when you
  record the trade.
- **Discard trade** (it replaces *Start over*) closes the open trade; it asks first unless the trade
  is empty. Discarding the last one leaves an empty *Trade 1*.
- **Record trade…** closes the trade's tab, and the dialog then shows another open trade if there is
  one.
- **Saved on the server** for editors and administrators, about a second after each change, so a
  trade started on one device shows on your others and an open dialog follows changes made there.
  The line at the bottom says *Saved* or *Saving…*.
- **If the server can't be reached,** the trade is kept on this device, its tab shows a dot and the
  line says *Not saved yet*; it saves by itself once the server answers, even after reloading the
  page.
- **If your account can't save it** (it was made view-only, or you were signed out), the trade
  stays on this device and the line says so; it isn't sent again until you change it or the server
  reconnects, and once the account is known to be view-only it's kept in this browser only. It
  saves after signing in again as someone who can edit.
- **Changed on another device meanwhile:** the trade shows that device's version with a note and
  **Keep mine**, which saves your version instead. A trade recorded or discarded on another device
  closes its tab with a message.
- **View-only accounts** can work trades out too, but theirs stay in this browser only, and they
  can't record them.
- A trade kept in this browser by an earlier version becomes an open trade.

## Check centering

**Check centering**, at the top of the page or in a card's details (not for sealed products),
measures a card from a photo of its front and one of its back, looks it over for wear, and compares
it with what PSA, TAG, CGC, BGS, SGC and ACE publish, to help you decide whether it's worth
grading. View-only accounts can use it too. **The photos are checked on your device and are never
uploaded or saved**; closing the screen forgets them.

- **Photograph the card** with **Take photo** (the phone's camera) or **Choose photo**; from a
  card's details you can also start from **Use this card's photo**. Take it out of its sleeve and
  lay it flat on a plain, dark surface, shoot from straight above, fill the picture with the card,
  and use good light with no flash. **Rotate** turns a photo a quarter turn and looks it
  over afresh: severities you chose and wear you added on that side are cleared, as are its border
  settings.
- **Check the lines.** The card's edge and the printed frame are found for you. Choose **Card
  edge** or **Printed frame** and drag any of the four corners or edges; with a keyboard, use the
  arrow keys on a handle (Shift for bigger steps) or the nudge buttons (0.05 mm or 0.5 mm). A
  magnifier follows the handle, **Close-up** zooms in, and **Automatic edges** puts everything
  back. When the card or a frame line isn't found, the page says so and gives no ratio for it until
  you set it (or say it's right as it is). When it isn't sure of what it found (a picture already
  cropped to the card, say, or a line that may not be the frame), it shows the line dashed and asks
  you to confirm it first; an edge that was hard to see is pointed out until you move it or say it's
  right. Turn on **No printed border** for left and right, or top
  and bottom, on full-art and borderless cards; what you set there stays, even when the frame is
  looked for again, until you use **Automatic edges**, a new photo or **Rotate**.
- **Centering** is shown as left/right and top/bottom percentages for each side, with a measuring
  tolerance, taken at the most off-centre part of the card. For each grader you see the best grade
  the centering allows, what holds it back, and its figures for that grade (**not published** where
  a grader gives none). CGC's figures marked * are for sports cards only. A side or direction that
  wasn't measured doesn't hold a grade back, and each grader's entry says what is missing.
- **Wear:** whitening on the edges and corners and corners blunter than the others are listed and
  marked on the picture. Change a severity or set it to **Not wear**, and add anything you can see
  yourself. Possible surface marks, and possible whitening (on an edge partly too light to judge, a
  corner beside one, or a light line all along an edge), count only once you give them a severity. Borders too light to
  check, a light table, glare, low resolution, blur and a tilted photo are listed under
  **Couldn't check** rather than passed as clean.
- **The estimate is a range, and it's the binder's own.** Graders publish no measurements for
  whitening, and a photo can't show everything (dents, print lines and surface scratches are often
  invisible), so treat it as a guide, never a grade.
- **Keep the result** with **Copy result**, or, from a card, **Add to this card's notes** (editors).

The figures were read on 2026-12-30: ACE's from its own grading scale, TAG's Pristine and score
bands from TAG and its other limits second-hand, PSA's from GameStop's copy of PSA's standards, and
CGC's, BGS's and SGC's second-hand (blakecrosley.com, quoting the graders). **Where the figures come
from** on the screen shows them all. Graders change their standards, so check theirs before you send
a card in. A photo can't prove a card is exactly 50/50, so up to 51/49 is accepted where a grader
asks for 50/50.

## Master sets

A **master set** is every card of one set in every variant. *+ New binder → Master set…* makes one
as a new binder of [placeholders](#placeholders), to fill as you buy the cards:

1. Pick the **set** (*151*, *Ascended Heroes*, *Base Set*; suggestions as you type, from
   [TCGdex](https://tcgdex.dev)'s English sets), its **owner** (kept on the binder, so cards you add
   to it later start as theirs) and the pockets per page; the binder is
   named *151 master set* unless you name it yourself.
2. *Find cards* lists every card in it, trainers, energy and secret rares included, with its sub-sets
   after it (Lost Origin's Trainer Gallery, Crown Zenith's Galarian Gallery, Hidden Fates' Shiny
   Vault, Celebrations' Classic Collection), in number order, once per **variant**: the regular card,
   holo, reverse holo, 1st Edition, Shadowless, and the set's reverse holo patterns (Poké Ball,
   Master Ball, the other balls, Energy symbol, Team Rocket).
3. It's **checked against TCGplayer's own catalog** (tcgcsv.com, see *The sources*), set by set and
   sub-set by sub-set (TCGplayer's *Generations: Radiant Collection* for the RC cards TCGdex keeps
   in Generations): a printing TCGplayer lists that TCGdex doesn't is added from TCGplayer, marked
   *from TCGplayer* and matched to its TCGplayer product, so it's priced and pictured as that
   printing. TCGdex leaves out the reverse holos of the whole Black & White, XY and Sun & Moon eras
   (Hidden Fates, Shining Legends and Dragon Majesty too), a few cards (Shrouded Fable's reverse holo
   Energies) and the plain copies TCGplayer lists of some holo rares (named *Non-Holo*): about 4,600
   printings across 62 sets, all added from TCGplayer (checked against all 174 sets both have, in
   October 2026). The preview says how many were added, or, in red, when TCGplayer couldn't be
   asked (try again later to check). Trainer kits can't be checked (TCGplayer sells both halves as
   one set).
4. **Promo printings** (store and event stamps like GameStop, Pokémon Center and Player Rewards,
   Cosmos holos from blisters, metal cards) are left out unless you tick them (151 is 360
   placeholders, or 382 with them). TCG Pocket's digital cards and jumbo cards are never included.
5. *Create binder* puts one placeholder per variant in the new binder, page 1 pocket 1 onwards, with
   its name, set, set code, number, rarity, variant, illustrator, release date, language and owner
   filled in, and already matched to its TCGdex card.

Master sets are of whole sets only. A Pokémon's master set (every card of it across every set) was
tried and dropped: the card databases miss too many of a Pokémon's promo and special printings
(Prize Pack and Battle Academy stamps, blister Cosmos holos, store exclusives) for it to be complete.

Placeholders get their prices and pictures by themselves straight afterwards, one card at a time
(a few hundred cards take a while; PriceCharting's daily budget may leave some for the next day).
When you buy one, open it and switch *Placeholder* off (or select several and choose *Owned*, or
record a stack of them with [Bulk buy](#bulk-buy)), and
change anything that differs (its condition, a grade). Cards you don't collect can be deleted like any
other card.

## Change a binder's pockets per page

A binder's settings (**Edit** in the binder list, or *Rename / edit binder*) choose its **pockets per page**: 4, 9, 12 or 16, and
whether to **Hide from guests** (see [Guests from a QR code](#guests-from-a-qr-code)). Changing the pockets
keeps every card in the same order, empty pockets included: the pockets are counted from page 1,
pocket 1 and laid out again on pages of the new size, so going from 9 to 4 puts pockets 5–8 of page
1 on page 2 and pocket 9 on page 3, and 4 back to 9 puts them back. The page you're on follows its
cards (page 8 of a 4-pocket binder becomes page 4 of 9). *My binder layout* moves the same way. A
binder whose cards were left in pockets past its page by an older version gets its order back the
next time its settings are saved (a sort fixes it too, since it moves every card). Its empty pockets
come back as they were for a 9-pocket binder; one that started at 12 or 16 pockets may need its gaps
checked.

## Delete a binder

A binder's or display case's settings (**Edit** in the binder list, or *Rename / edit binder*) always offer **Delete binder** (or
**Delete display case**), whether or not it holds cards. For an empty one it asks once. For one with
cards it asks *Delete IR and its 12 cards (3 placeholders)?*, and says their price history and
photos go too, that sold and traded cards stay in Sales, and that it can't be undone; *Keep* backs
out. Confirming deletes the binder and every card in it as one change (all of it or none), and
other open pages drop them too. Photos only those cards used are deleted with them. If a card was
added to the binder or moved out of it after the confirmation appeared, nothing is deleted: it says
the binder changed and asks again with the new count. People with view-only access can't delete.

## Arrange a binder by hand

*Arrange* (next to *Pages* and *List*) lists every pocket of the binder in order, page by page,
empty pockets included. Drag a card by its handle (mouse or finger), or move it one place with
↑ ↓, until the list matches where the cards really are; moved cards show where they were. *Save*
puts every card in its new page and pocket at once, with *Undo*; *Reset* starts again from the
binder as it is; *Add a page* adds empty pockets at the end. Leaving with unsaved changes asks
first, and if the binder changed meanwhile (a card added in another tab), nothing moves. Tapping
one row and then another swaps them in the list.

**Type to place** is the quick way through a whole binder: it shows the next pocket (Page 1 · #1
first); type part of the card's name, number or set, pick the match (Enter or a tap) and it goes in
that pocket, ready for the next one. *Skip pocket* leaves a gap, *Undo last* takes the last one
back, and cards not placed yet follow. *Save* stores it all at once.

**Quick swap:** *Swap with…* in a card's drawer (under Location), then tap another card or an
empty pocket, on any page or in any binder, and they trade places straight away, with *Undo*.
With exactly two cards or pockets selected (press and hold), *Swap* does the same. A pocket with
several copies swaps as a whole (see [Several copies in one pocket](#several-copies-in-one-pocket)).
*Escape* or *Cancel* stops.

**Move to another binder:** press and hold a card (or select several), then *Move*. Pick the
binder (it starts on the one you're in); the cards go **at the end**, after its last card, or **in a pocket you choose**, where any
card in the way shifts along to the next empty pocket (only as far as it has to). The pockets they
leave stay empty, so nothing else in the old binder moves. Everything moves at once, with *Undo*.
A selected pocket's copies move together, and cards landing on a pocket that holds copies of the
same card go in with them instead of shifting them.

## Several copies in one pocket

A real binder pocket often holds more than one copy of the same card. A pocket here can too: each
copy stays its own card (its own condition, grade, owner, status, prices, sale and placeholder
switch), and a pocket still refuses a *different* card. Totals, Pricing, Selling, the List view, the
Table, CSV export and backups count every copy, with no change to the data. *N of M pockets filled*
counts pockets (with the number of cards after it when they differ).

- **The same card** means the same printing: the same name, number, set, variant and language.
  Case, accents and punctuation don't matter, 51 and 051/162 are the same number, a blank set matches
  any set, and a blank language counts as English. Condition, grade, owner, status and price may
  differ between copies.
- **Adding copies:** *Add a copy here* in a card's details (under *Location*), or *Duplicate* and
  choose *In the same pocket* (the other choice, *In the next empty pockets*, is how Duplicate always
  worked, and the dialog remembers your last choice). Moving a card into a pocket that holds the same
  card, from its details or from *Move*, puts it with the copies there.
- **What you see:** the top copy (a held card before a sold one, a real card before a placeholder, then
  the oldest) with a **×N** badge and a stacked edge. Tap it to open the top copy; its details list
  **every copy in the pocket** (condition or grade, owner, status, value), and tapping a copy opens it.
  Selecting a pocket (press and hold) selects all its copies.
- **Status:** press and hold a stacked pocket's status badge to change the top copy's status. To change
  every copy's, press and hold the pocket's picture (it selects all its copies), then *Status*.
- **Moving:** moving one copy out of a pocket leaves the others where they are. *Swap with…*, *Move* of
  a selected pocket, *Sort*, *Arrange*, *Type to place* and *My binder layout* move a pocket's copies
  together, and Sort never stacks or unstacks cards. A different card can't land in an occupied pocket:
  from a stack, choose an empty pocket, or use *Swap with…* to swap the whole pocket. Moving a lone card
  onto a different card swaps them, as before.
- **Undoing a sale or a trade** puts a copy back in its pocket when the pocket is empty or holds the
  same card; when a different card has taken it, it goes in the binder's next empty pocket, as before.
- **Editing a copy's name, set, number, variant or language** so it's no longer the same card as the
  others asks whether to change every copy in the pocket or move this one to the next empty pocket.
- **Different cards** in one pocket (older data, or a Table edit) show a red **≠N** badge, and the
  pocket's details say which copy to move out. Nothing moves or deletes them by itself, and *Arrange*
  lists the extra cards at the end so saving separates them.
- **CSV import:** rows for the same card with the same page and pocket go in that pocket together,
  and an export of a stacked pocket imports back the same way. If the pocket already has the same
  card, a row is added as another copy (under *Replace what's there*, row by row it overwrites the
  copies, with extra rows added as copies); a different card follows *If a pocket already has a
  different card*.
- **API:** the server enforces it too. Saving a sold or traded card takes it out of its binder
  (its pocket is remembered as the sale's `from`), and moving one into a binder answers 409. Saving
  a card (PUT or PATCH) into a pocket that holds a different card, moving cards
  (`POST /api/cards/place`), a sale's undo and a sort that would put different cards in one
  pocket answer 409 (400 for a sort) and change nothing.
  A card can only be put in a binder that exists: saving a new card, or moving one (PUT, PATCH or
  the fields of `POST /api/cards/:id/prices`), into a binder that isn't there answers 409 and saves
  nothing. A card already pointing at a missing binder still loads and can be edited, moved to an
  existing binder or taken out of every binder.

## Display cases

A **display case** is storage with no pages or pockets, like the case you take to card shows. Make
one with *+ New binder* and choose *Display case* as its type (a binder or case can change type
while it's empty, and either can be deleted with its cards, see [Delete a binder](#delete-a-binder)).
It has an outlined swatch, and it works like a binder everywhere else: List view, filters,
totals, Find (*Show in case*), quick sell, Pricing and Selling.

- **Its cards** show together as one grid, by price (high to low), name, set and number, or newest
  release (*Show by*). There are no empty pockets: *+ Add card* at the end of the grid adds one.
- **Moving cards in:** press and hold cards in a binder (or select several), then *Move* and pick the
  case; or choose it under *Location* in a card's details. Nothing else moves, and *Undo* puts them
  back in their pockets. Moving a card from the case to a binder works the same way, at the end or in
  a pocket you choose. *Swap with…* trades places with a card in a case too.
- A card's location is just the case's name. *Arrange*, *Sort* and *Import page photo* are for
  binders only. In a CSV import, a row naming a case goes in it, and its Page and Pocket are ignored.

## Sealed product

**+ Add sealed** (in the header, next to *+ Add card*) tracks the sealed product you own: booster
boxes, Elite Trainer Boxes, booster packs, tins and collection boxes. They sit in your binder
beside your cards, with what you paid and what they're worth now. View-only accounts don't see the
button (nor any other control that changes the ledger: see *People and administration*).

- **Adding one:** choose the *Language* (English or Japanese). The *Set* is optional: start typing
  it (TCGplayer's sets, newest first) to search just that set, with optionally some words of the
  product's *Name* (like "booster box"), or leave it blank and type words of the name to search
  every set (`GET /api/sealed/search`). Each word has to be in the product's name or its set's name
  or code, in any order, so "greninja" finds the Greninja box whatever set TCGplayer filed it
  under. Then *Find*. Pick the product from the list (its picture, type and set are shown; a
  one-set search also shows TCGplayer's current price, and an every-set search shows it once you
  pick the product), then set its *Type*, *Paid (CAD) per item* and date, the *Owner* and *How many*. They go
  in a display case, the one called *Sealed* by default (created the first time if you don't have
  one). Two boxes are two rows, one per item.
- **Searching every set:** the server keeps an index of TCGplayer's sealed products (English and
  Japanese each), built in the background: a few minutes of downloads per language at one set a
  second, starting five minutes after the server first starts. After that it's refreshed daily
  around 21:00 UTC, downloading only the sets that changed. Until the first build finishes, an
  every-set search shows what's there so far and says how far along it is ("120 of 230 sets");
  picking a set searches it straight away meanwhile.
- **What shows:** sealed items appear in their case, the List view and the Table with the set and
  type, what was paid and the current value. The card-only details (set code, number, rarity,
  variant, condition, grade, illustrator, placeholder) are hidden in the item's details and blank
  in the Table; the *Sealed type* column there (off until turned on under *Columns*) can be edited.
  Its language is set when it's added.
- **Prices:** every day the server prices each item at TCGplayer's market price for its product
  (US dollars, converted to CAD like cards). It never matches by name or asks TCGdex or the
  graders; *Update now* in its details asks again. An item whose product has no market price yet
  shows "no price yet" and is priced once it has one.
- **PriceCharting too:** product names differ between the two sites, so nothing is matched
  automatically. In the item's details, under *Automatic price*, *Choose PriceCharting product*
  searches PriceCharting (pre-filled with the item's name, its set when the name doesn't include
  it, and "Japanese" for Japanese items) and lists only products without a card number, with
  boxes, ETBs, packs and tins first. Pick one and it's saved on every held item with the same
  TCGplayer product (sold and traded items are left alone), and the item is priced straight away.
  From then on the daily update and *Update now* log one price combining TCGplayer's and
  PriceCharting's by the price method set under Administration → Prices (blend, highest or
  PriceCharting first), as for cards; each source's price is kept in the entry and shown in the
  latest-price line. If PriceCharting isn't set up, is paused or failing, no longer has the
  product or has no price for it, the item is priced from TCGplayer alone and says why under its
  PriceCharting product; if TCGplayer has no price, PriceCharting's alone is used. *Change
  PriceCharting product* picks another, and *Don't use PriceCharting* stops using it. Without a
  PriceCharting token (Administration → Prices) the details say it isn't set up and there's
  nothing to choose. Purging PriceCharting's data removes these products and its prices from
  sealed items' entries, and *Fix past daily prices* re-prices sealed entries by the method.
- **Totals, selling and trading:** sealed items count in the binder and collection value and paid
  totals, and can be sold (*Quick sell*), listed, traded or moved like cards.
- **Left alone:** sealed items aren't in *Cards to check*, auto-fill, *Fill in missing details*,
  master sets or the Google fill-in (it searches for the picture and price with "pokemon sealed").
- **CSV:** export and import have *Kind* (`sealed`, or blank for a card), *Sealed type* and
  *TCGplayer product* (the set and product ids, like `23651/565606`) and *PriceCharting product*
  (its id, like `7012345`) columns. A sealed row with its product is priced from the next update;
  one without it isn't priced.
- **Not yet:** opening a sealed item into its cards.

## Sort a binder by release date or price, and back

*Sort* (next to *Rename / edit binder*) puts every card of the binder in order, from page 1,
pocket 1 with no gaps, so you can rearrange the real binder to match:

- **Release date**, oldest or newest first. Each card gets its set's release date along with
  its other details, from TCGdex for English cards and from TCGplayer's Japanese catalog for
  Japanese cards (shown read-only as *Released* in the card drawer, and as a sortable column in the
  List view). A promo filed under a set by name, like *Crown Zenith*, takes that
  set's date rather than the start of its promo series. The update that added release dates
  backfills them by itself a minute after the server starts; the daily run and *Fill in missing
  details* fill any still missing.
- **Price**, highest or lowest first, by each card's current value.

A preview shows the new order page by page before anything moves (a pocket with several copies is
one row, with ×N, and its copies stay together). Cards with no release date
or price go at the end in their current order. All the moves are saved together, and *Undo* in
the message afterwards puts every card back.

**Your own layout is kept.** The first sort saves where every card was (gaps included) as the
binder's *My binder layout*, and the Sort dialog then offers it next to release date and price,
so you can go back and forth between your layout and, say, price order as often as you like.
Cards added since it was saved go after its last card; cards removed since are skipped. Sorting
again never replaces the saved layout by itself: tick *Replace My binder layout* in the dialog
when you've rearranged the binder and want to keep the new layout instead.

## Everything else

- **Binders and pages** with 4, 9, 12 or 16 pockets per page, drawn like the real thing.
  Swipe between pages on a phone. Or a [display case](#display-cases), with no pages or pockets.
- **Switching binders**: the bar over the binder shows the one that's open (colour, name and number
  of cards) with **‹** and **›** for the previous and next, *Not in a binder*, *Sales*, *Watchlist*
  and *+ New binder*. Tap the open binder for the list of every binder and display case, each with
  its cards, pages, owner, how many are owned when it has placeholders, its value and whether it's
  hidden from guests. Type to narrow it by name or owner (accents and case don't matter), pick an
  owner when binders have different ones, and sort by order added, A to Z, most cards or highest
  value: the device remembers the sort, and **‹** and **›** follow it. With 9 or more binders the last
  few you opened are at the top. **Edit** on a row renames, changes or deletes that binder without
  opening it. Arrow keys, Enter and Escape work in the list, and the phone's Back closes it.
- **Cards** with set, number, rarity, variant, language, condition, grading, illustrator,
  status (in binder, listed, out for grading, sold, traded) and notes.
  A pocket shows its card's variant under the name, so a set's 1st Edition, Shadowless and
  reverse holo copies can be told apart.
  Tap a card to open its details; the phone's Back gesture (or the browser's Back button) closes
  them and keeps you on the binder. Closing them with something you haven't saved (a detail, a
  price you're adding or editing, a move you're setting up) asks first, whether by Back, ✕,
  tapping outside, Escape or opening another card, and so does leaving the page. Back also closes
  the binder list, and the Pricing and Selling views, returning to the binders instead of leaving the page.
- **Find a card** (the *Find a card* button, or press `/` or Ctrl+K (⌘K), which open it on **Any card**): type a Pokémon name, set name, set code,
  set number or illustrator, in any combination ("pikachu m22", "base set 2 118", "7/15",
  "pikachu kodama"). Cards with a blank illustrator can be filled in with *Settings → Update all
  cards → Details*. Each match shows
  where it is; **Show in binder** turns to its binder and page and highlights the pocket (loose
  cards are highlighted in their list; sold cards open on the Sales view), and **Full screen** opens
  it in the photo viewer,
  flipping through all the matches. Copies of one card (same printing, variant, language and grade)
  show once, at the first copy's place, with "· 4 copies"; sold or traded copies and placeholders or
  watchlist entries are listed apart. Arrow keys and Enter (Shift+Enter for full screen) work too.
- **Scan a card** (the **Scan** button in *Find a card*): opens the phone's back camera with a
  card-shaped outline. Line the card up inside it, with its bottom edge in the highlighted strip, and
  tap **Read card**, or just hold it steady: with **Auto-capture** on (the default; the switch is
  remembered on this device) the picture is taken by itself once the card's four edges sit on the
  outline and it has stayed still for about a second, with the outline lighting up and filling as it
  gets there, then a flash. Each capture uses a Claude reading just as a tap does, and a plain,
  contrasting surface under the card helps it see the edges. What was read goes in the *Any card*
  search box: one match opens that card, several show the list (when they are only a card and its
  pattern versions, the plain card opens, with *All results* to pick another). If a digit was
  misread, fix it in the box. If no number was read, the box gets what was read and a note asks you
  to type the number. A photo can't tell holo from reverse holo, so check the printing (the regular
  one is shown first) before adding. Language marks (EN), regulation marks, rarity letters and
  copyright years are ignored, Japanese set codes (SV2a) are read, and the search uses the English
  or Japanese choice beside the box. The camera is asked for its sharpest 4:3 picture, keeps
  focusing and zooms in to 2× where the browser allows it, so hold the card about 15 cm away; the
  small line under the camera shows the picture's size and zoom (like "Camera 3024 × 4032 · 2×
  zoom"). Where the camera can't be opened (it needs https or localhost, and permission), **Take or
  choose a photo** reads a whole photo of the card instead. The camera turns off on Cancel, after
  reading, when Find a card closes and when the page is hidden.
  **Claude reads first.** When an administrator has saved an Anthropic API key (*Administration →
  Scan*), the daily limit isn't 0 and readings are left today, an editor's scan sends the photo of the
  whole card (one JPEG, at most 1568 px across and 2 MB) to the binder's server, which asks Claude
  (Claude Sonnet 5.5 by default; the model is chosen under *Administration → Scan*) for the card's name, set code, number and
  language. The panel says "Reading with Claude…" for a few seconds, then what Claude read goes in
  the box and is searched, and the note begins "Read by Claude". The scan panel says that card photos
  are sent to Anthropic and that the binder doesn't keep them.
  **The phone is the backup.** When Claude is off, used up for today, can't be reached, doesn't answer
  within 20 seconds, refuses the key, or reads nothing searchable, the phone (Tesseract.js, which the
  binder serves itself) reads the bottom strip of the same capture, and the note begins "Read on the
  phone (why)". It is one Claude call per scan, and a Claude reading whose number matches no card
  doesn't fall back to the phone; typing in the box or scanning again starts over. Viewers and guests,
  and anyone when no key is saved or the limit is 0, use the phone only, and the photo is never
  uploaded. The phone's reader (about 7 MB) loads when Scan opens in that case, and otherwise only
  when the phone has to read, with its progress shown.
  Every editor scan uses a reading: about $0.01 each, capped at 100 a day by default
  (`CARD_READER_DAILY_LIMIT`, counted across restarts, so at most about $1 a day) until an
  administrator sets another limit under *Administration → Scan*. Running out of the day's readings is what
  switches Scan to the phone.
  **Administration → Scan** (administrators only) is where the key is entered: make one on the Claude
  Console's API keys page (it starts with `sk-ant-`), paste it and save. Anthropic checks it first, so
  a key it refuses isn't saved. The tab then shows only whether a key is saved and when, the model in
  use and today's readings out of the daily limit, with a note that scan photos are sent to
  Anthropic. The key is kept in a file of its own in `SECRETS_DIR` (like PriceCharting's token): never
  shown again, logged, or put in backups or exports. *Remove key* turns Claude reading off.
  **The daily limit** is changed in the same tab, with no restart: *Daily limit* takes a whole number
  from 0 to 10000 (0 turns reading with Claude off, raising it turns it back on) and applies from
  the next scan, and the tab says whether the limit in effect was set there or is the server's
  default (`CARD_READER_DAILY_LIMIT`). Lowering it below today's count stops readings until the next
  UTC day; the count isn't reset. *Use the server's default* clears the saved limit. It is saved in
  `admin.json`, so it survives restarts and restoring a backup, and each change is written to the
  admin log. The API is `PUT /api/admin/card-reader/limit` with `{ "limit": 250 }` or
  `{ "limit": null }` (administrators only; anything else is a 400). With a limit above 0, the form
  also shows the most a day could cost at that limit with the model in use.
  **The model** is chosen in the same tab, with no restart: *Model* offers Claude Haiku 5.5 (under
  $0.001 a reading), Claude Sonnet 5.5 (about $0.01), Claude Opus 5.5 (about $0.02) and Claude Fable
  5.2 (about $0.04); the costs are rough. It applies from the next scan, and the tab says whether the
  model in use was set there or is the server's default (`CARD_READER_MODEL`). *Use the server's
  default* clears the saved choice. It is saved in `admin.json` like the limit and each change is
  written to the admin log. The API is `PUT /api/admin/card-reader/model` with
  `{ "model": "claude-haiku-5-5" }` or `{ "model": null }` (administrators only; a model that isn't
  on the list is a 400). Every listed model reads a card; a refusal, or an answer that runs out of
  room, falls back to the phone as before.
- **Scan several cards** (**Scan cards**, next to *+ Add card* on a binder or display case; editors
  only): opens a full-screen scanner that keeps the camera on. Each tap of **Read card** (or each
  photo chosen) adds a row to the list at once ("Reading…") and the next card can be lined up straight
  away; the rows are read one at a time, in order, the same way as *Scan a card* (Claude first, the
  phone as the backup). With **Auto-capture** on (the default, remembered on this device) each card
  is added by itself once it fills the outline and is held steady; the scanner then waits for the
  outline to clear before it takes the next one, so lift the card away and put the next one in. **Read
  card** still works at any time, and each capture uses one Claude reading as before. The camera is set up the same way (sharp 4:3 picture, continuous focus, 2×
  zoom where supported, with the size and zoom shown under it), and the zoom is set again after
  **Turn the camera on**. Each row ends up as the card found (picture, name, set and number), several
  matches to tap one of, no match or no number read (a search box in the row with what was read:
  change it and press Enter or *Search*), or failed (*Try again*), and **✕** removes a row. In a
  binder the cards go in **Start at Page / Pocket** (the binder's first empty pocket to begin with,
  change it if you like) and the pockets after it, in the order you scanned them: pockets that
  already hold a card are skipped, and cards past the last page go on new pages. Each row shows the
  pocket it will go in and, for a card with several printings, a chooser (a photo can't tell
  printings apart). It starts on the card's regular printing when there is one, else holo, else
  reverse holo, before any pattern or stamp, whether or not that one has a price.
  **Sets** (optional): type part of a set's name, id or code and tap it, up to ten sets, each
  removable; with none chosen every set is searched. The sets offered follow **English** /
  **Japanese**, and the choice is kept on the device for each language. Cards are then looked up
  only in those sets and their sub-sets, which makes the search quicker and surer (reading the
  photo and fetching a card's details take as long as before). A card that isn't in them says so,
  and **Look in every set** on its row searches all of them for that card; the search never widens
  by itself. When the number read isn't in the chosen sets and only the name matches, the card is
  offered to tap, never picked for you. You can change the sets part way: cards already found stay
  as they are. When the only matches are a card and its pattern versions (as with Japanese Poké Ball
  cards), the plain one is picked, with **Change** to pick another. **+1 copy** on a found row adds
  the same card again right after it, for several of the same card in a row: in a binder each copy
  takes the next free pocket and starts with the original's printing; copies count toward the 50
  cards. In a display case the cards just go in the case. Nothing is saved until **Add N cards to**
  the binder, which is available once every row is found; afterwards the binder turns to the first
  card's page. If one card can't be added, the ones before it stay added and the rest stay in the
  list to try again. A scan holds at most 50 cards. Cancel, ✕ or Escape ask before throwing away a
  list, and so does leaving the page; when the page is hidden the camera turns off and the rows
  stay, with **Turn the camera on**. With Claude on, each card uses one reading, and the scanner
  says how many are left today.
- **Look up any card** (*Find a card* → **Any card**, or *Look up … in any card* under your own
  matches): any Pokémon card, yours or not, from the TCGdex card database (or, with **Japanese** chosen beside the search box, TCGplayer's Japanese catalog), by its name with its set
  or number to narrow it ("charizard base set 4", "pikachu 58/102", "SWSH050"), or, in English, by the set code and number printed on it ("SCR 141", or
  TCGdex's set id, "sv07 141" or "SV7 141"; the Trade dealer's side finds cards the same way). Choose one to see
  its picture, set, number, rarity and illustrator at once, with **Add** and **Watch price** ready;
  what it's worth today in CAD fills in a moment later (a printing chosen meanwhile stays; the
  regular printing is shown first, even when it has no price), worked out as
  the daily update would price it (see *How a card's daily price is worked out*), for each of its
  printings (regular, reverse holo, patterns, stamps, 1st Edition…), with TCGplayer's
  and PriceCharting's prices, PriceCharting's graded prices, and links to its products. Nothing is
  added to the ledger. A chooser beside **Add** starts on the binder or display case you have open
  and lists the others in the sidebar's order: **Add to `<binder>`** puts the card, in the printing
  chosen, in the chosen binder's next empty pocket (a display case just takes it) and shows it
  there, with *Edit* in the message to change its condition and the rest. Outside a binder the
  chooser starts on *New card form*, and **Add to a binder** opens a new card filled in with it;
  choosing a binder adds the card straight into it. Each card starts on the default again. Each card
  looked at is one PriceCharting call; once the day's calls pass three quarters of its budget,
  lookups leave PriceCharting out (and say so), keeping the rest for the daily update. While the
  results show, the top one's card (and, for a printing TCGdex has no TCGplayer price for, its
  TCGplayer set) is fetched ahead, never PriceCharting, so choosing it is quicker.
  When TCGplayer's own catalog (tcgcsv.com) doesn't answer, the card says which printings have no
  TCGplayer price because of it. Turned off with `CARD_LOOKUPS=off`.
- **Your photos**: choose, take, browse, paste or drop one; or photograph a whole binder page
  and slice it into one photo per pocket. Flip through pictures full screen.
- **Duplicate** a card (in its details) or several (press and hold to select): choose how many
  copies, 1 to 50 in all (fewer of each when several are selected). Each copy goes in the next
  empty pocket after its card, or *In the same pocket*, with the same details, photo and market
  prices; what you paid, listings and sales stay with the original. One copy opens it; several
  leave the original open and say where they went.
- **Quick status**, to list cards for sale fast: press and hold a card's status badge (*Listed*,
  *Grading*… on a pocket, or the status in the List view) and tap its new status, or press and hold
  a card, select more, and tap *Status*. One card saves straight away; several are confirmed first
  (*Change 3* or *Back*), then saved with *Undo*. *Sold* opens Quick sell, so the price is
  recorded; choosing *Sold* in a card's Status field does the same. Placeholders can't be listed,
  graded, sold or traded, and cards sold with Quick sell keep their sale (undo it to change them);
  it says which were left as they were.
- **Price for guests**, to sell at your own price: press and hold a card, select more (or *Select
  all*), tap *Price*, type an amount like `3` or `2.50` and *Save*. Guests then see that price (to the
  cent) instead of the market value, and sort by it; their page updates live. A blank box or *Use
  market price* clears it. Guests only see *Listed* cards, so when some selected cards aren't
  listed, the dialog offers *Also list them for sale* (ticked; placeholders and sold cards stay as
  they are). A card's details have a *Price for guests* section too. Under the box, *Round up to
  $1* and *Round up to $5* fill it with the amount rounded up to the next dollar or to the next
  step (with $5, prices end in 0 or 5): 12.30 becomes 13.00 or 15.00. A blank box starts from the
  card's market value; with several cards selected and a blank box, each card gets its own market
  value rounded. Nothing is saved until *Save*. An administrator picks the step and whether it
  rounds up (the default) or down under Administration → Prices. The market price is still
  tracked: your pockets, totals, watches and Pricing keep using it, and the List view shows the
  guest price next to the value. While it saves, the dialog counts the cards saved and can't be
  saved again or closed. It closes by itself when all are done; if some didn't save, those stay
  selected and *Try the N again* sends just them.
- **Keyboard shortcuts**, on a computer: Shift+arrow keys select cards on a binder page (they
  extend from the focused pocket, or the open card), a pocket's number picks its cards (on 12- and
  16-pocket pages type both digits, like 1 then 2 for pocket 12) and Shift with a number adds that
  pocket to the selection, Ctrl+D (⌘D) duplicates the selected cards or
  the open one, Ctrl+O (⌘O) sets the owner, Ctrl+S (⌘S) the status, and `/` or Ctrl+K (⌘K) finds
  any card. Ctrl+F and Ctrl+number stay the browser's own find and tab switching. Shortcuts are
  ignored while you're typing in a field or a dialog is open (number keys also do nothing in the
  table, pricing or selling views, or in the display case), and every action also has its button, so touch screens lose nothing.
- **Quick sell** one or many cards (press and hold to select), with profit against what you
  paid (or the market price). A **Sales** view totals it, and a sale can be undone.
  **Sold and traded cards leave their binder:** their pocket is free for another card, and the
  Sales view is the only place that shows them (not a binder, display case, *Not in a binder* or the
  Table). *Find a card* still finds them and opens them on the Sales view. The binder, page and
  pocket they left are remembered, so *Selling* still counts a sale under the binder it came from
  and *Undo* puts the card back in its pocket. *Add a price → My sale* records a sale like Quick
  sell (price, profit, where from), with an *Undo* in the message. *My sale* is refused on
  placeholders, watchlist cards and traded cards, as they can't be sold. A sold or traded card with no
  sale price stays under *Not in a binder*. Cards sold before this update leave their binders when
  the server starts, and when you restore a copy or a full backup.
  Several cards sold together for one price (3 cards for $18) are a **bundle**: choose *One price
  for all*, enter the total, and it's split across the cards by market value, evenly or by hand
  (to the cent; Sell waits until the shares add up). Each card gets its own sale price and profit,
  and the Sales view keeps the bundle together under one row, whose *Undo* puts every card back.
- **Where** a price came from, a card sold or was bought (*Add a price*, Quick sell, Bulk buy) is a
  dropdown of the usual places (eBay, Card show, PriceCharting…); *Custom…* shows a field to type
  any other place.
- **CSV import and export**, with a template, per-row checks and a "rows to fix" file. Rows for
  the same card in one pocket go in together as copies. A row whose Status is Sold or Traded isn't
  put in a binder: the preview says it goes to the Sales view when the row has a Sold for price,
  and under Not in a binder otherwise. The *Kind*, *Sealed type*, *TCGplayer product* and
  *PriceCharting product* columns carry sealed product (see [Sealed product](#sealed-product)).
  A large import slows down when the server asks it to, and the page behind is locked while it saves. A row the server refuses shows the
  server's reason (also in the rows-to-fix file) while the other rows still import. A view-only or
  signed-out account, a blocked network or a server that can't save stops the import and says so.
- **Full backups** with photos: *Settings → Download full backup* / *Restore from backup*.
  The server also keeps the ledger as it was at the start of each of the last 14 days.
- **Live updates** between every open tab and device.

## Guests from a QR code

Let people at a card show (or anyone you hand the code to) look through what's for sale on their
own phone, without an account:

1. *Settings → Administration → Guests*: **Turn guest viewing on** and **Print** the QR code (or
   copy its link).
2. A guest scans it and can give their **name** and a **phone number or email** (both optional: the
   page says they're only used to follow up if the guest asks about a card, and are never shared),
   then sees every card
   marked **Listed for sale**: its picture, name, set, number, rarity, variant, language,
   condition or grade, illustrator, release year and **market value rounded up to the dollar**, or
   the price you set for guests (shown to the cent, like $2.50).
   They can search like *Find a card* (name, set, set code, number or illustrator), sort by price,
   name or set date, and open **Filters** to narrow the cards by set, Pokémon type, category
   (Pokémon, Trainer or Energy), release year, price, HP, rarity,
   variant, language, condition or grade and illustrator (a card of two types shows under either; each choice shows how many cards have it; a
   choice you picked stays listed, with 0, if its last card sells while you look; filters combine
   with the search and the sort, and **Clear filters** starts over). The price filter goes by the
   price the guest sees. They tap a card to flip through them all full screen (swipe, or the arrow
   keys), just the filtered ones when filters are on. The *Binders* view isn't filtered, and nothing
   about who owns a card is shown.
   Their page updates live: a card you list shows up, and one you delist or sell disappears
   (from full screen too), within a second, as does a new price.
   Tapping a card shows **where it is**: *Trade binder · Page 2 · Pocket 3*, or the display case's
   name and *(display case)*, and nothing for a card in no binder.
   The **Binders** view next to *All cards* lists each binder and display case holding cards for
   sale, in your binder order and colour. A binder shows its pages that hold a card for sale, with
   their real page numbers (‹ ›, or tap a page's number), only those cards in their pockets with
   the pocket's number (×2 when copies share it); every other pocket looks empty, whatever you
   keep in it. A display case shows its cards for sale in one grid, highest price first. Tapping a
   card opens full screen on it and flips through that binder's cards in page and pocket order.
3. Nothing else in the ledger reaches a guest: not what you paid, sales, notes, owner, the
   binder's owner, binders you hide from guests, anything about cards that aren't for sale (not
   even which pockets they're in), its price log or any other card or picture.

A binder's or display case's settings have **Hide from guests**: guests still see its cards for
sale in their list, but not the binder, its name or where those cards are. Its cards aren't
offered under *I give* in the Trade evaluator either.

Guests are signed out after **15 minutes without use** and can sign in again. Several can look
at once, but no two at the same time with the same name or the same phone number or email; giving
the same name and contact again carries on where that guest was (another device is signed out).
Guests who give no details never clash, and show as "Looking as a guest" on their page and
"Anonymous" in Administration.

The Guests page shows who's looking now (with *End*), and a **guest log** of every visit: name
(*Anonymous* if none), phone or email, when they signed in, were last active and how the visit ended.
The log also keeps the guest's IP address and browser. *New QR code* makes
codes already printed or shared stop working; turning guest viewing off signs every guest out.
Guests' names and contacts are never in the ledger's copies or full backup downloads; only the
server's own archives hold them (see *Data*). *Clear the log* deletes them.

## People and administration

Everyone signs in with a username and password. Roles: **administrator** (everything,
including Administration), **editor** (changes the ledger) and **viewer** (looks only).
Viewers see the cards, prices and totals, the Table, Pricing, Selling, Find a card and the CSV
export, and can work out trades in their own browser; they can open a card's details and select
cards to see what they're worth together. The page offers them no control that changes the ledger:
no adding, importing, editing, moving, deleting or binder buttons, no Arrange view, and a card's
details are read-only. If the page can't check what your account may change (the server
didn't answer), it keeps those controls hidden, says so, and tries again until it gets an answer.
*Settings → Administration* (administrators only) has:

- **Overview:** checks of whether the server is ready for the public internet and healthy:
  sign-in, administrators, password rules, lockouts, HTTPS and proxy set-up, rate limits,
  daily copies and an off-server backup, log files and errors, the daily price update, the
  exchange rate and disk space. Anything not passing says what to do.
- **People:** add people with a temporary password (they choose their own on first sign-in),
  change roles, set passwords, deactivate, sign out everywhere, remove. One active administrator
  always remains.
- **Sign-in:** session length (unused, and at most), shortest password, lockout threshold.
- **API tokens:** for scripts and assistants (`Authorization: Bearer binder_…`); a token acts as
  one person, read-only or read & write, never with administrator rights, and always expires.
- **Sessions:** who is signed in where; end any session.
- **Guests:** guest viewing on/off, the QR code, guests looking now and the guest log (see
  [Guests from a QR code](#guests-from-a-qr-code)).
- **Backups:** full backup download; copies on the server (daily, thinning out to weekly and
  monthly) and snapshots, each downloadable or restorable; how long copies are kept.
- **Prices:** daily schedule (on/off, hour), update now, recent runs with their problems, and the
  rounding for prices you set (step in CAD, up or down).
- **Security:** blocked addresses (unblock), limits, recent security events.
- **Problems:** every warning and error since they were last marked as seen, repeats grouped
  ("12× PriceCharting answered 500"), with *Include ones already seen* (the last two weeks) and
  *Copy*.
- **Logs:** requests, sign-ins, administration, security, prices and backups, filtered by level
  and category, with a file per day to download.

### Nothing fails quietly

Everything the server logs as a warning or an error (requests that fail, price sites, backups,
sign-in, security, and errors in the pages themselves) shows up for administrators straight away:

- a **red banner** (amber when there are only warnings) at the top of the binder and of
  Administration, with the newest problems, *Show all*, *Copy*, *Mark as seen* and a link to the
  Logs page;
- a **count in the binder's header** (*3 errors*) until they're marked as seen;
- the **Problems** list, which keeps them across restarts (read from the daily log files).

An error in a page (a script error, a promise that failed) is shown on that page in red, with
*Reload the page*, and reported to the server, where it's logged and joins the problems (at most
30 a minute, so a page stuck in a loop can't flood the log). The page checks for new problems
every minute.

### Recovering on its own

One fault doesn't take the binder down or lose data, and what the server did about it shows in
the problems banner:

- **Background jobs** (the daily update's schedule and its stuck-run watchdog, housekeeping, the
  status file, saving sessions, closing idle guest visits, security sweeps, filling in new cards,
  live-update connections) catch and log their own errors and keep running.
- **A save that fails** (a full disk) changes nothing, in memory or on disk; the person is told
  *Couldn't save the ledger … Nothing was changed* and it's logged as an error. A daily copy that
  can't be taken doesn't stop the change itself.
- **A damaged ledger file** (`db.json` cut short by a full disk or a crash) is kept aside as
  `db.json.damaged-<time>` and the newest copy in `backups/` that reads is loaded, with an error
  saying which copy and that later changes are missing. If no copy reads either, the server
  doesn't start (rather than start empty), leaving the file where it is to be rescued.
- **Other damaged files** are kept aside the same way: `admin.json` (default settings),
  `guests.json` (guest viewing closed, new QR code), `sessions.json` (everyone signs in again).
  A damaged `auth.json` stops the server with a clear message instead of starting without its
  people (or creating `admin` again).
- **A crash** is logged with its error before the server stops; Docker starts it again
  (`restart: unless-stopped`).
- **In the page**, each part of the screen draws on its own, so one that fails is shown in red
  while the rest still work; the live connection reconnects by itself (*Reconnecting…*) and
  reloads what it missed.

## Security on the public internet

- **Sign-in:** scrypt password hashes in `auth.json` (never in responses, the ledger's copies or
  full backup downloads; only in the server's archives, readable by the owner alone); at least
  10 characters, not the username, not a common password; after 5 wrong passwords a username is
  locked for 1 minute, then 2, 4 … up to a day. Sessions are random tokens stored as hashes, end
  after two weeks unused and 30 days at most, and end when the password changes or the person is
  deactivated. Cookies are HttpOnly, SameSite and Secure over HTTPS.
- **Rate limits** per address and per person (with tighter ones before signing in, for
  sign-in attempts and for backups, restores and price-site searches), with `Retry-After`.
  Addresses that keep going over the limits, failing sign-in or probing for API paths are
  blocked for 15 minutes, then 30, 60 … up to a day for repeat offenders. Live-update
  connections are capped. `SECURITY_ALLOWLIST` exempts trusted addresses. Signed-in guests have
  limits each (requests and live-update connections) instead of their address's, and guest
  sign-in a looser one per address, so a venue's shared Wi-Fi isn't blocked.
  Administrators signed in on the website (not with sign-in turned off) are never rate limited or blocked, even from a blocked
  address, so big jobs (deleting hundreds of cards, backups) aren't interrupted; their sign-in
  attempts are limited like everyone's, and API tokens keep their limits.
- **Requests:** changes from other websites are refused; bodies are size-limited; uploads are
  checked by their bytes; slow requests are dropped (header and request timeouts).
- **Browser:** strict Content Security Policy, HSTS over HTTPS, no framing, nosniff,
  same-origin referrers; API responses never cached.
- **Price sites** are retried with exponential backoff (honouring `Retry-After`), and a site
  that fails five cards in a row is left alone for the rest of that run.
- **Backups:** a copy of the ledger every day, kept 14 days, then one a week for 8 weeks and one
  a month for 12 months; deleted pictures are kept at least 400 days, and for as long as any kept
  copy refers to them, so any copy restores completely.
- **Container:** read-only file system apart from the data volume, no Linux capabilities,
  unprivileged user, memory and process limits.

## Monthly traffic limit

On the server it shares with Boards, the binder lets in only its administrators once the server has
sent its monthly limit of traffic (20 GiB by default). Everyone else, guests and API tokens
included, is turned away, and signed-out visitors get a small sign-in page, until the next month or
until the limit is lifted in Boards (**Project settings → Traffic**). It isn't a maximum bill:
refusals and the sign-in page still use billed traffic. A server without the counter has no cutoff.
Details in [`deploy/README.md`](deploy/README.md#monthly-traffic-limit).

## Running it

```bash
npm install
BINDER_PASSWORD='a long password' npm start   # http://localhost:4100, sign in as "admin"
AUTH=off npm start              # no sign-in at all (only on your own computer)
```

`npm start` and `npm run dev` first copy Scan a card's reader (Tesseract.js and its English data, dev dependencies) into `public/vendor/ocr` (not committed; the Docker image does it in a build stage). Without it the binder still starts, and Scan says the reader isn't installed.

The server has no runtime dependencies, only Node's built-in modules: `npm install` is for the
development tools and the card reader. The guest QR code is drawn by the app's own encoder, and the
Archivo and JetBrains Mono fonts are in `public/fonts/` with their licences, so the pages need
nothing from other sites.

To host it for free, see [`deploy/README.md`](deploy/README.md) (recommended: next to Boards on
the existing free Google Cloud VM, at `binder.nunner.duckdns.org`).

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4100` | HTTP port |
| `DATA_DIR` | `./data` | Ledger, photos, daily copies |
| `BINDER_PASSWORD` | | Creates the first administrator, `admin`, on the very first start (otherwise a setup code is printed in the log) |
| `AUTH` | | `off`: no sign-in at all, only for your own computer |
| `SECURITY_ALLOWLIST` | | IPs or IPv4 ranges never rate limited or blocked |
| `TRAFFIC_DIR` | _(unset)_ | Folder with the server's traffic count (`usage.json`); past its limit only administrators are let in (see [Monthly traffic limit](#monthly-traffic-limit)) |
| `TZ` | `America/Vancouver` | Calendar for the price log and the daily run |
| `PRICE_UPDATE_HOUR` | `5` | Daily update starts after this hour |
| `PRICECHARTING_DAILY_LIMIT` | `2000` | Most PriceCharting API calls a day (UTC), counted across restarts |
| `CARD_READER_MODEL` | `claude-sonnet-5-5` | The server's default for the Claude model that reads scanned cards first, used until an administrator chooses one under *Administration → Scan*; one of `claude-haiku-5-5`, `claude-sonnet-5-5`, `claude-opus-5-5` or `claude-fable-5-2`, anything else stops the server starting; the phone reads them when Claude can't |
| `CARD_READER_DAILY_LIMIT` | `100` | The server's default for the most readings with Claude a day (UTC), used until an administrator sets one under Administration → Scan; counted across restarts; about $0.01 each, and each editor's scan uses one. `0` turns reading with Claude off; anything but a whole number stops the server starting |
| `PRICE_UPDATES` | `on` | `off` turns automatic prices and pictures off |
| `CARD_LOOKUPS` | `on` | `off` turns card details lookups (TCGdex) off, and *Find a card*'s Any card |
| `TRUST_PROXY` | _(unset)_ | Set behind a reverse proxy (`1`) |
| `EVENT_LOG` | _(unset)_ | `1` writes every binder, card or setting saved or deleted to the log |

## Data

`DATA_DIR` holds `db.json` (binders, cards and their price logs, settings), `assets/` (your
photos and the official pictures; deleted ones in `assets/.trash` for at least 400 days, and while
any kept copy refers to them), `backups/`
(daily, weekly and monthly copies, snapshots, and the ledger before every restore), `logs/` (a
file per day, two weeks), `admin.json` (backup retention, price schedule, where price alerts are
emailed from and to), `auth.json` and
`sessions.json` (people, password hashes, API token hashes and sessions; never in responses),
`guests.json` (guest viewing on/off, the QR code's key and the guest log), `japanese-cards.json` (the index of TCGplayer's Japanese catalog, about 2-3 MB; rebuilt if it's deleted or damaged, and not part of backups), `sealed-products-en.json` and `sealed-products-ja.json` (the index of TCGplayer's sealed products, small; rebuilt if deleted or damaged, and not part of backups), `open-trades.json` (trades
being put together, with their customers' names; readable only by the server), `status.txt` (the
Overview's checks and the cards that need a person, rewritten every five minutes for the server's
nightly job) and `offsite.json` (written by that job after it copies a backup off the server). The Gmail app password for price
alerts, like PriceCharting's token, is a file in `SECRETS_DIR` instead (`gmail-app-password`).

What each kind of backup holds:

- **The ledger's copies** (Administration → Backups: daily, weekly, monthly, snapshots) and **full
  backup downloads** hold binders, cards, settings and (downloads only) photos. They never contain
  accounts, password or token hashes, sessions, guests' names and contacts, or open trades; restoring
  one leaves the open trades alone.
- **The server's archives** (`deploy/backup.sh`, and the copies the nightly job puts in Cloud
  Storage) hold the whole data volume except secrets, so they do contain `auth.json`,
  `sessions.json`, `guests.json` and `open-trades.json`: that's what lets a server be restored with its accounts. The
  archives and their folder are readable only by the owner, and the Cloud Storage bucket is
  private.

To restore without a browser, stop the app and run `npm run import-backup -- backup.json`.

## Development

```bash
npm run dev          # restarts on changes
npm run typecheck    # tsc -b: also refuses an import that breaks the layers (below)
npm test             # every suite, with node --test
npm run test:unit    # only the layers' suites (fast)
npm run check        # typecheck and test together
DATA_DIR=$(mktemp -d) AUTH=off PRICE_UPDATES=off npm start &
BASE_URL=http://localhost:4100/ npm run test:e2e    # browser smoke test
```

The server runs on plain Node 22.18 or later, which runs the TypeScript directly (no build step,
no loader).

### Architecture

The server is an onion architecture, like Boards: the collection's rules in the
centre, everything else (the JSON file, HTTP, the price sites) plugged in from outside. Each layer
in `src/` is its own TypeScript project that may only import the layers inside it, so
`npm run typecheck` fails if a layer reaches outward, or if the inner three use Node's APIs.

- `src/shared/`: `Result` (errors as data), branded ids, `assertNever`.
- `src/domain/`: the binders, cards and settings (`Card`, `Binder` and `Setting` aggregates), the
  rules for what a document may hold (`ledger/check-document.ts`, kept loose so fields the rules
  don't know are never dropped), changing a card's price entries one by one against its list as it
  is now (`cards/price-entries.ts`, with `public/priceops.js` working out what the page changed),
  sorting a binder (`ledger/arrange.ts`), moving cards (`ledger/place.ts`), when two cards are the
  same card (`cards/identity.ts`) and so may share a pocket (`ledger/pockets.ts`), and recording or
  undoing a trade with a dealer (`ledger/trade.ts`), deleting a binder with its cards
  (`ledger/delete-binder.ts`); photos (`photos/`:
  a picture's type from its bytes, ids, the trash that keeps a deleted photo while any copy of the
  ledger refers to it) and backups (`backups/`: retention, the copies' names and kinds, the full
  backup format and what makes one restorable); people and sign-in (`accounts/`: roles, usernames,
  what makes a password acceptable, lockouts that double each time, sessions, API tokens, and the
  account book that always keeps an administrator who can sign in), guests (`guests/`: names and
  contacts, visits and the guest log, and what guests see of a card, and where it is) and Administration (`admin/`:
  the settings' rules and defaults, the overview checks, status.txt's lines, the log's levels,
  categories and hidden secrets, problems grouped since last seen, PriceCharting's token format and
  the page errors' 30-a-minute limit); the cards that need a person are `cards/attention.ts`; price watches (when a buy or sell price is reached, emailed once per crossing) are `cards/watch.ts`, and a card's value as the binder shows it `cards/value.ts`; price alert settings are `admin/alerts.ts`; and
  what the card databases say about cards (`catalog/`: names, numbers and rarities however they're
  written, a card's printings and their own prices on TCGdex, matching a card to TCGdex by name,
  number, set size and the set it's filed under (reprint sub-sets, promos, TCG Pocket left out),
  what a lookup fills and records on the card, which cards want one, searching any card, and master
  sets: each card's variants, promo printings, the printings only TCGplayer lists and the
  placeholder cards), prices (`pricing/`: which product on a price site is a card, what TCGdex's,
  TCGplayer's and PriceCharting's answers mean for it, graded prices, prices that disagree, what
  choosing a product changes on a card, how one card is priced and which picture it gets, a day's
  automatic entries and thinning old ones, the run's progress and problems, leaving a failing site
  alone, rebuilding past prices and removing PriceCharting's data), and open trades (`open-trades/`: a trade being put together, its customer
  and both sides, the lowest free number of 1 to 10, at most 10 open, and a version that rises
  with every change). No Node APIs; time is passed in.
- `src/application/`: one use case per action (`ledger/`: save, merge or delete a document, change
  price entries, sort a binder, delete a binder with its cards (`POST /api/binders/:id/delete`;
  `DELETE /api/docs/binders/:id` answers 409 while the binder still holds cards; its 409 for a
  changed binder includes `cards`, the number it holds now), move cards, read the ledger; `photos/`: upload, delete, show;
  `backups/`: download and restore a full backup, list, snapshot, download, restore and delete kept
  copies, change retention, the hourly housekeeping; `accounts/`: sign in, change your password,
  set up the first administrator, sign out, `IdentifyCaller` (who is behind a session cookie or API
  token), and administering people, sign-in settings, sessions and API tokens; `guests/`: a guest
  signing in and out, who a guest is, the cards and pictures they see, and Administration → Guests;
  `admin/`: the overview and status.txt, the price schedule and method, PriceCharting's token,
  problems, logs and page errors; `alerts/`: checking the price watches and the buy and sell alert
  emails, and Administration → Alerts (the Gmail account, a test email); `catalog/`: look a card up, choose its match, fill one card or
  every card in (Fill in missing details), a new or changed card filling itself in and the watch
  that queues them one at a time, the look-up-again after an update, search and show any card, and
  list, preview and make master sets; `pricing/`: search for a card's product, choose one (or turn
  pricing or a price site off), price a card now, and the daily price and picture update: run it
  (and the daily check that starts it), stop it, notice it stalled, write down a restart or crash
  and recover from one, dismiss its problem, read its log, rebuild past prices, remove
  PriceCharting's data and price any card today, with ports for the price sources, their failures
  as data and TCGplayer's catalog asked about cards; `open-trades/`: list, save and discard open trades), ports for the clock, the unit of work, events, the server log
  (`logging.ts`, used by every layer above the domain), the photo store, the kept copies, password
  hashing, random secrets, the account and guest files, the QR code, the live updates' feed of ledger changes, admin.json, the token file, the
  disk and the daily update, the card database (TCGdex), TCGplayer's catalog, the cards' changes and
  a scheduler for work done in the background, and who may do what (`access.ts`). An outside source
  that doesn't answer rejects with `SourceUnavailable`, which the use cases turn into a `Result` error.
  `traffic/` holds the port for the server's monthly traffic limit.
  Replacing the whole ledger (a restore) goes only through the `WholeLedger` port, which keeps a
  before-restore copy first.
- `src/infrastructure/`: `json-store/store.ts` (the ledger file, daily copies and the change feed
  to open pages), a unit of work over it (`unit-of-work.ts`: all or nothing, one at a time, and run
  again if the store changed meanwhile), its repositories, the photo files (`photos/`), the kept
  copies (`backups/`), `auth.json` and `sessions.json` with scrypt password hashing (`accounts/`),
  `guests.json`, the page's condition rules and the built-in QR code encoder (`guests/`), `open-trades.json` (`open-trades/`; written
  directly, not through the unit of work, which is for changes to the ledger), `admin.json`, PriceCharting's
  token file, status.txt, offsite.json and the disk (`admin/`), the server log with its daily files
  (`logging/logger.ts`), email through Gmail's SMTP server with Node's own TLS (`alerts/smtp-mailer.ts`), random secrets (`node-secrets.ts`), TCGdex over its API and tcgcsv.com
  (`catalog/`, each remembering its answers for a while), requests to other sites with retries
  (`http/get.ts`), the cards' changes from the store
  (`json-store/card-changes.ts`), Node's timers (`node-scheduler.ts`), the price sources (`pricing/`:
  PriceCharting's API, its guard and price guide download, TCGdex's prices, the Bank of Canada's
  rate, cards' official pictures, and `public/blend.js` run as the server's price method), the traffic
  counter's `usage.json` (`traffic/`), and in-memory versions for
  tests (`memory/`; wrong-password counts and the setup code are only ever kept in memory).
- `src/presentation/`: the ledger's, photos', backups', sign-in and people's, guests',
  Administration's and the card lookups' routes (`ledger/`, `photos/`, `backups/`, `accounts/`,
  `guests/`, `admin/`: the overview, prices and PriceCharting token, problems, logs and the pages'
  error reports; `alerts/`: Administration → Alerts; `catalog/`: card details, Fill in missing details, Any card and master sets, all
  answering 503 when `CARD_LOOKUPS=off`; `pricing/`: a card's price links, `/api/pricing/search`,
  `/api/pricing/link/:id` and `/api/pricing/refresh/:id`; and the update's: `/api/pricing/run`,
  `/stop`, `/dismiss` and `/log`, `/api/admin/pricing/rebuild` and `/purge-pricecharting`; `live/`:
  the live updates on `/api/events`; Administration → Security) on `node:http`, with hand-written checks
  of each request and an exhaustive switch from error codes to HTTP statuses; the guest page's live
  updates (`guests/feed.ts`). Open trades (`open-trades/`) are for editors and administrators
  only (view-only people get 403, signed-out visitors and guests 401): `GET /api/open-trades` lists
  them, `PUT /api/open-trades/:id` creates or replaces one (`{baseVersion, customer, dealer,
  mine}`; 409 `trade_changed` when another device saved first, 410 `trade_closed` when it was
  recorded or discarded meanwhile, 409 `too_many_trades` for an 11th), and `DELETE
  /api/open-trades/:id` discards one (204 even if already gone). Recording a trade with
  `openTradeId` closes that open trade too. Every change reaches other open pages of editors and
  administrators on `/api/events` as `{"type":"openTrade","id":…,"trade":{…}|null}`.
- `src/compose.ts` wires the layers together and `src/main.ts` starts the server, building the
  store and the rest it hands over: within `src/`, they are the only files that know the concrete
  classes. `scripts/import-backup.ts` restores through the same use case as the page.

Every request goes through the pipeline in `src/presentation/http/pipeline/`: the request log and
security headers, who is calling (`IdentifyCaller` and `IdentifyGuest`), the rate limits and
temporary blocks (`security.ts`, not applied to signed-in administrators), the closed page and
refusals past the monthly traffic limit (`closed.ts`), which pages need signing
in (`gate.ts`), the cross-site check, the routes, and the pages and fonts from `public/`
(`static-files.ts`). `TRUST_PROXY` says how many reverse proxies to believe (`client-address.ts`).

- `public/`: `admin.html`/`admin.js` (Administration), `login.html`/`login.js` (sign-in),
  `guest.html`/`guest.js` (the guest page), `closed.html`/`closed.js` (the sign-in page past the
  monthly traffic limit).
- `public/`: the page. `app.js` is the ledger UI; `search.js` matches cards for Find (tested in
  `tests/app/search.test.ts`); `watch.js` is the price watches and the Watchlist; `portfolio.js` and `selling.js` work out the Pricing and Selling views'
  numbers; `binderlist.js` summarises, searches, groups and orders the binders for the binder bar and list (tested in `tests/app/binderlist.test.ts`); `back.js` makes Back close a card's details, the binder list and the Pricing and Selling views (tested in `tests/app/back.test.ts`); `centering.js`, `gradescale.js` and `cardwear.js` are Check centering's measuring, graders' tables and wear checks (tested in `tests/app/centering.test.ts`, `gradescale.test.ts` and `cardwear.test.ts`); `sealed.js` holds the sealed product types, new sealed items and the CSV's *TCGplayer product* cell (tested in `tests/app/sealed.test.ts`); `stack.js` is the page's copy of the same-card rule and groups a pocket's copies (tested in `tests/app/stack.test.ts`), and `importpockets.js` works out which pocket each CSV row goes in; `importerrors.js` words why a row didn't save or the import stopped (tested in `tests/app/importerrors.test.ts`); `runtime.js` connects it to the server.

Tests: everything runs on node:test. `tests/<layer>/` holds the tests for `src/` (the domain
without fakes, use cases with the in-memory adapters); `tests/app/` holds the suites that drive the
whole app over HTTP or load the page's scripts from `public/` the way the page does, through the
helpers in `tests/app/support/` (`expect` matchers and a `request(app)` client). TCGdex's and
tcgcsv.com's answers recorded in `tests/fixtures/` keep them offline.
