# Scrymarket — Project Guide

## What this project does

Tracks Australian Dollar (AUD) prices for Magic: The Gathering singles.
It imports all card data from Scryfall (the authoritative MTG card database), scrapes Australian stores and eBay AU for current prices, and serves those prices through a Next.js web UI.

The goal: a self-hosted, self-sustaining price tracker for AU MTG players to compare what stores charge vs eBay market prices — with future B2B dashboards for stores to see demand analytics.

---

## Technology stack

| Layer | Tech |
|---|---|
| Language | TypeScript everywhere (strict mode) |
| Package manager | pnpm (monorepo with workspaces) |
| Database | PostgreSQL 16 via Docker |
| ORM | Drizzle ORM (type-safe SQL, no magic) |
| Scraper runtime | Node.js with `tsx` for dev, compiled JS for prod |
| HTML scraping | Cheerio (jQuery-style DOM parsing) |
| Scheduling | `node-cron` (pinned to `Australia/Sydney` timezone) |
| Web app | Next.js 15 (App Router) |
| Analytics | Umami (self-hosted, custom events) |
| Deployment | Images built+pushed to GHCR by GitHub Actions; server pulls via Docker Compose on Proxmox LXC, public via Cloudflare tunnel |

---

## Monorepo structure

```
mtg-au-tracker/
├── apps/
│   ├── scraper/          ← Data collection service
│   └── web/              ← Next.js front-end
├── packages/
│   └── shared/           ← TypeScript types and utilities used by both apps
├── docs/                 ← Ops and deployment docs
├── docker-compose.yml    ← Dev environment (scraper + web + postgres + tunnel)
├── docker-compose.prod.yml ← Production environment
├── .env.example          ← Copy to .env, fill in real values
└── package.json          ← Root workspace scripts
```

---

## packages/shared — Shared types and utilities

Everything here is pure TypeScript with no runtime dependencies. Both `apps/scraper` and `apps/web` import from `@mtg-au/shared`.

The DB row shapes are **not** here — `apps/scraper/src/lib/schema.ts` is the single source
of truth for those, and the web app types its queries at the call site. Shared holds only
what both apps genuinely need.

### `packages/shared/src/types/scraper.ts`
The scraper contract:
- **`ScrapedCard`** — Raw data extracted from a store before it's matched to Scryfall. Has `rawName`, `setCode`/`setName`/`collectorNumber` (each may be null), `price`, `priceType` (sell/buylist), `condition`, `isFoil`, optional `finish` and `treatment`, `inStock`, `sourceUrl`, optional `shippingCost`.
- **`StoreScraper`** — Interface all store scrapers implement. One method: `scrapeAll()`, an async generator of `ScrapedCard`.

`MatchResult` is **not** here — it lives in `apps/scraper/src/matching/card-matcher.ts`,
since only the scraper matches.

### `packages/shared/src/utils/matching.ts`
Pure functions for name matching:
- **`normalizeName(name)`** — Lowercases, strips accents, removes punctuation, collapses spaces.
- **`stripVariant(name)`** — Removes variant/treatment suffixes from a card name.
- **`levenshteinDistance(a, b)`** — Edit distance for fuzzy matching.
- **`normalizeSetName(name)`** — Same idea for set names.
- **`extractTreatment(text)`** — Canonical treatment (`borderless` / `showcase` / `extendedart` / `fullart`) from a title or tag.

### `packages/shared/src/utils/condition.ts`
`CARD_CONDITIONS` + `CardCondition`, `isKnownCondition()`, and `normaliseCondition()` —
maps the many store spellings of NM/LP/MP/HP/DMG onto one vocabulary.

### `packages/shared/src/utils/currency.ts`
`getAudPerUsd()` fetches the **live** USD→AUD rate from the Frankfurter API (free, no key,
ECB-sourced), falling back to the `AUD_USD_RATE` env var (default 0.65) if the fetch fails.
It takes an optional `RequestInit` so callers can add framework caching; the web app wraps
it in `apps/web/src/lib/exchange-rate.ts` with `next: { revalidate }` for hourly caching.
`AUD_USD_RATE` is absent from `.env.example` deliberately — it is only the failure fallback.

### `packages/shared/src/constants.ts`
`TREND_UP_THRESHOLD` / `TREND_DOWN_THRESHOLD` — the ±1% band shared by the scraper's trend
computation and the web `TrendBadge`, so both agree on what counts as a move.

### `packages/shared/src/utils/logger.ts`
`createLogger(service)` — pino, pretty-printed in dev via a `pino-pretty` transport, plain
NDJSON to stdout in production for Promtail → Loki.

---

## apps/scraper — The data collection service

Runs as a long-lived Docker service. Stores are scraped `STORE_CONCURRENCY` at a time
(`runAllStores()`), so one slow store doesn't hold up the rest. CrystalCommerce stores (1.5–4h)
run in a separate lane beside that pool rather than taking a slot, and `refreshCardPrices()`
runs after each lane — so search prices from the fast stores don't wait on The Games Cube. Three cron jobs (all
`Australia/Sydney` timezone):
- **3 AM daily** → Scryfall bulk import (refreshes all card/printing data)
- **5 AM daily** → Store scrapers (Shopify + MTG Mate)
- **6 AM daily** → eBay AU price import
- **7 AM daily** → Market stats — **currently paused**, see below

Also runs an initial Scryfall import on startup if the DB is empty.

**Card-row aggregates are not part of the paused market stats.**
`refreshCardPrices()` runs at the end of `runAllStores()` (the 5 AM store cron, and
`run-store.ts`), `refreshCardFacets()` at the end of the Scryfall import (3 AM). Both
live in `apps/scraper/src/market/refresh-card-aggregates.ts`, both are outside
`MARKET_STATS_ENABLED`, and neither reads `price_history` — one sequential scan plus a
hash aggregate to ~33k groups, measured 3.4s and 4.4s. Two things about them are
load-bearing and easy to undo by accident: every UPDATE is qualified with
`IS DISTINCT FROM` so an unchanged night rewrites no tuples, and `cards.updated_at`
is written **only** by `refreshCardPrices()`, **only** for the rows it actually
changed. The sitemap publishes that column as `<lastmod>`, so it has to mean "this
page's content moved", not "a job ran" — a card's page is its Scryfall data plus its
prices, so a price move belongs there and an unchanged card must not be stamped. The
Scryfall import maintains the same column for card-data changes via a `setWhere` on
its upsert; before that it stamped all ~33k cards nightly, so the sitemap claimed
every card changed every day. The `primary_image_uri`
aggregate orders by `released_at DESC, id` — without the `id` tiebreaker, same-day
printings (showcase / borderless / extended art all ship on one date) make the chosen
image vary run to run, which defeats the `IS DISTINCT FROM` guard. Failure in either
pass is logged, never thrown: the prices and card data are already committed, and a
stale aggregate beats a run marked failed.

Note the out-of-stock cleanup moved here too. Nulling the price of a card no store
stocks used to live inside the paused pass, which is why cards nobody stocks still
show a price and a working add-to-want-list button; `refreshCardPrices()` resets them.

**Market stats are paused — except `set_card_daily`.** `computeMarketStats()` returns
immediately unless `MARKET_STATS_ENABLED=true`. `refreshSetCardDaily()` is deliberately
**outside** that gate and runs every night from the 7 AM cron, because the card detail
price chart reads the table it maintains; leaving it gated is why `set_card_daily` sat
empty in production while the docs described it as the fast path. It is also the only
pass written incrementally, so it is not what saturated the disks.

The one pass still behind the flag is `computeScrymarketPrices()`. It reads the whole of
`price_history` and saturates the production disks for hours — one run was measured still
going 5h42m in, with every other query on the box stalled behind it. While paused,
`cards.scrymarket_price` and `cards.price_trend` go stale, which means the search page
price and both trend badges freeze. Re-enabling needs it reworked to be incremental first;
`refreshSetCardDaily()` is already written that way, it is not.

The two other passes that used to live here — `computeMarketMovers()` and
`updateSetValues()` — were deleted with the /sets pages that were their only readers. Their
`market_movers` table and `sets.set_value_aud` column still exist but have no writer; both
are marked ORPHANED in `schema.ts` and are slated for a drop migration.

The flag gates the function rather than the cron registration, because the eBay
import calls it too (`ebay-import.ts`). Running the script by hand
(`pnpm --filter @mtg-au/scraper exec tsx src/market/compute-market-stats.ts`) still
executes regardless — that's a deliberate human decision to pay the IO cost.

### `apps/scraper/src/lib/schema.ts`
Drizzle ORM schema — **source of truth for DB structure**.

Tables:
- **`cards`** — One row per unique MTG game object (oracle_id). ~32,330 rows. Carries
  six denormalised search columns (migrations 0017, 0018): `cheapest_price_aud`,
  `cheapest_printing_id`, `in_stock_store_count`, `printing_count`,
  `primary_image_uri`, `facets text[]`. `cheapest_printing_id` names the printing
  `cheapest_price_aud` came from, so the search row can show the art that carries
  the price rather than the newest one; it is deliberately not an FK, since the
  Scryfall import rewrites `printings` nightly and a dangling id simply falls back
  to `primary_image_uri`.
  They exist so search never reaches `printings` or `store_prices` before its LIMIT —
  computing "from $X" live costs ~800-1000 random reads per 20-result page on a disk
  that does ~40 IOPS, and `store_prices` is rewritten by every scrape so it is cold
  every morning. Written by `refreshCardPrices()` / `refreshCardFacets()`; rebuildable
  at any time with `pnpm --filter @mtg-au/scraper refresh:card-aggregates`.
- **`printings`** — One row per physical card version. ~141,656 rows. Has `card_id` FK, set code, foil flag, USD reference price, `released_at`, `language`, and `flavor_name` (the name printed on a reskin, null for a normal printing).
- **`stores`** — Australian retailers + eBay AU, including `flat_shipping_aud`. Seeded from `STORE_REGISTRY` (`apps/scraper/src/stores/stores.config.ts`).
- **`store_prices`** — Current prices from stores/eBay. Overwritten each scrape run. **Writers
  only**: the scrapers and the eBay swap write here, and the web app never reads it.
- **`card_listings`** — `store_prices` plus `card_id`, **physically ordered by card**, and what the
  web app reads (search, card page, optimiser, import, printing picker). `store_prices` is written
  store by store, so one card's listings sat on ~36 scattered pages. Measured on the dev DB, a
  "dragon" search touched 6,815 pages, which in card order is 703 contiguous ones (~10×, and
  sequential rather than one seek each). It's rebuilt wholesale and swapped in by
  `rebuildCardListings()` (`market/card-listings.ts`) after each scrape lane, after `run-store.ts`
  and after the eBay import: `CREATE TABLE … AS SELECT … ORDER BY` into `_next` (not CREATE +
  INSERT, which backfills later rows into earlier pages and runs twice as slow), then a rename swap
  under a 2s `lock_timeout` with retries, serialised by an advisory lock. **It never throws**: on
  failure the old copy keeps serving. ~3.5s and ~400MB of WAL per rebuild on the dev DB. Rebuild by
  hand with `pnpm --filter @mtg-au/scraper rebuild:card-listings`. Never update it in place: an
  in-place `DELETE` + `INSERT` puts rows back in scattered free space, which is what it exists to
  undo. Don't make it `UNLOGGED` to save the WAL: Postgres empties unlogged tables after a crash,
  which would leave the site with no listings until the next rebuild. A stress harness (2026-11-22)
  ran ~6k requests across 50+ rebuilds, concurrent rebuilds, simulated store and eBay writers, and
  killed rebuilds, with zero failed requests and invariants intact. A swap costs a direct reader at
  most ~21ms.
- **`price_history`** — Daily snapshots. Append-only.
- **`unmatched_cards`** — Scraped listings that couldn't be matched to a Scryfall printing. **Current run only** — every writer clears its own rows before inserting (`run-all.ts` per store, `ebay-import.ts` for `ebay_au`). An unmatched listing names no printing, so nothing in the UI can reach it; it's only useful for debugging the run that produced it. The eBay path used to append without ever deleting, which is how the table reached 14.4M rows / 3.4GB.
- **`ebay_search_log`** — Tracks when each card name was last searched on eBay + result count. Drives tiered eBay scheduler.
- **`scraper_cache`** — Probe-cache state for the discover-then-probe scrapers (MTG Mate set codes, CrystalCommerce category slugs). One row per cache key holding the hits from the last full scan. Lives here rather than in JSON files on the scraper's disk: it was the only local state the container had, and losing it forces a full CrystalCommerce sweep (1.5–4h).
- **`card_searches`** — Append-only log of user search queries. `card_id` FK populated from top search result. Powers demand-gap analytics (cards searched but not in stock anywhere).
- **`set_card_daily`** — Pre-aggregated cheapest non-foil sell price per (set, card, day), built nightly from `price_history` by `refreshSetCardDaily()`. Backs the card detail price chart — see [The card price chart reads pre-aggregated data](#the-card-price-chart-reads-pre-aggregated-data). Exists because `price_history` carries no `set_code`, so answering "cheapest per card per day, per set" live meant scanning all ~18GB of it per request. Foils and basic lands are filtered at build time. Pruned to `SET_CARD_DAILY_RETENTION_DAYS` (default 365) on each refresh; without that it grows ~29k rows/day forever.
- **`market_movers`** — **Orphaned.** Fed the /sets top-movers leaderboard; that page and its writer are gone. Slated for a drop migration.

### `apps/scraper/src/stores/shopify.ts` + `stores.config.ts`
Generic Shopify scraper — one class drives all Shopify-based stores via config. Reads the
**Storefront GraphQL API** (`/api/2025-01/graphql.json`), which every store exposes
unauthenticated — no token or per-store credential. SKU-based matching significantly improves
match rates. `goodgames.ts` was replaced by this.

**`products.json` is gone and must not come back.** Shopify caps pagination of any array at
25,000 objects and enforces it on the *offset*: `limit × page` may not exceed 25,000, so
`limit=250&page=101` is HTTP 400 and no page size or parallelism reaches product 25,001. 13 of
33 stores are over that line (the largest holds 151,141 products). Until commit `10ca01a` the
400 was swallowed into "no more products" and those stores silently published a truncated
catalogue — Cardhouse held 22,355 printings of a 133,202-product store.

`scrapeAll()` picks the most precise source the catalogue size allows, each fallback triggered
by Shopify's own pagination-limit error rather than a configured threshold:

1. **The collection** — names exactly the products we want, keeps out-of-stock listings. Works
   until the collection passes 25,000 items.
2. **Top-level `products(query:)`**, filtered to `available_for_sale:true` + the store's
   `productType` (auto-detected from the collection, since the value varies: "MTG Single",
   "Single Cards", "TCG Singles").
3. **Keyset windows by `created_at`** when even that overflows. The query sorts by creation
   date, so the last product seen is the watermark the next window resumes from.

A large store therefore ends up with the union of the partial collection walk and every in-stock
product beyond it. Measured: Cardhouse 41,210 printings (was 22,355), Plenty of Games 50,223
(was 23,681), The Games District 35,035 products where `products.json` failed outright.

**Traps, all verified against live stores:**
- `collection.products(filters:[{available:true}])` applies the filter only *within* the first
  25,000 items — it returns a subset while looking like it succeeded (3,009 of 18,432 on The
  Games District). Never use it; the unfiltered collection at least fails loudly.
- Search fields `price:`, `vendor:`, `sku:` and `updated_at:` are **accepted and silently
  ignored** — `price:>=1000000` returns the entire catalogue. Only `created_at:`, `tag:`,
  `title:` and `product_type:` actually filter. Check a filter changes the result set, not just
  that it doesn't error.
- Filtering by `product_type` alone is not enough for small stores: Gameology's type is a
  generic "Single Cards" that includes Pokémon, which drops its match rate to 45.7%. That is
  why the collection is tried first.
- `quantityAvailable` needs an inventory scope we don't have; `inventory_quantity` is set to 0
  and `isInStock()` reads `availableForSale` instead.

`stores.config.ts` is the single source of truth for store registration — see [Adding a new Shopify store scraper](#adding-a-new-shopify-store-scraper) below. `shopifyStores()` derives the active Shopify store list (currently 38) from `STORE_REGISTRY`; `seedStores()` (`apps/scraper/src/seed.ts`) and the web app's shipping fallback (`apps/web/src/lib/store-shipping.ts`) derive from the same file, so a store exists in exactly one place.

### `apps/scraper/src/stores/crystalcommerce.ts`
Generic CrystalCommerce scraper — one class drives all stores on the CrystalCommerce
platform (Rails), config-driven the same way `shopify.ts` is. First store on it: The Games Cube —
enabled.

CrystalCommerce has no products API, so this is HTML scraping via Cheerio. Every MTG singles
category is linked from the homepage nav mega-menu (~437 for The Games Cube), so category
discovery is a single request. Each category is then paged through with
`?filtered=1&filter_by_stock=in-stock` — out-of-stock listings have no price worth keeping and
dropping them roughly halves the pages. `ProbeCache` (same pattern as MTG Mate) then means daily
runs only revisit categories that had stock, with a full rescan every `CC_FULL_SCAN_DAYS`
(default 7) to pick up restocks and new sets.
Cache row: `scraper_cache."crystalcommerce-{storeId}-categories"`.

**It's a big job, and there is no bulk shortcut.** 30 products/page is a hard cap (`per_page`
and `limit` are ignored) and The Games Cube stocks ~93k listings, so a full sweep is ~3,500
pages at ~2.3s of server TTFB each. Ruled out: `.json`/`.xml` on catalog routes → 415,
`/products.json` and Google-feed paths → 404, `Accept: application/json` → 500, and
`/products/multi_search` returns out-of-stock printings with no in-stock filter (3MB for 5 card
names — heavier than browsing). Unlike MTG Mate there is no "one request per set" endpoint, so
the only lever is parallelism via `CC_CONCURRENCY`.

Measured full run at concurrency 3: **88 min**, 3,483 pages, 93,223 listings, 90.2% match rate,
zero fetch failures. Like-for-like against the same checkpoint, that's **1.65x** faster than
sequential — well short of 3x, because the store's per-request latency roughly doubles under
parallel load (it is Passenger-worker-bound, not bandwidth-bound).

**Runtime is not stable — expect 1.5–4h.** A second run the same night took **4h14m**: the first
351 categories finished in 67 min at ~1.3s/page, then the last 44 took 187 min at ~33s/page. The
store starts stalling connections under sustained scraping, and because those pages time out and
then *succeed* on retry, nothing is logged as an error. Watch `secs_per_page` and `retries` in
the progress log — that's what makes the degradation visible. If it's climbing, the store is
telling us to back off: lower `CC_CONCURRENCY`, don't retry harder.

**Don't raise `CC_CONCURRENCY` above 3 without re-measuring.** 4-wide benchmarked faster in
isolation but returned a 503 — the store sheds load. Given latency scales with concurrency,
expect diminishing returns rather than a linear win. If 503s appear at 3, drop to 2.

Set name comes from the product's category, not the card. Finish/treatment come from `" - "`
title suffixes drawn from a fixed vocabulary (`- Foil`, `- Foil - Borderless`, `- Extended Art`);
only known suffixes are stripped, since real card names contain dashes too. Non-English variants
are skipped, as are variant rows whose first field isn't a real condition (the aggregate
"All variants" row). The platform drops connections under load, so pages retry 3× with
2s/5s/10s backoff, on top of `BaseScraper`'s own retry of transient HTTP statuses.

Category discovery keeps **leaf categories only**. The mega-menu also links its grouping levels
(`magic_singles-standard` next to `magic_singles-standard-bloomburrow`), and an intermediate node
lists every product under all its children — scraping one blows through `maxPagesPerCategory` and
duplicates every leaf's listings. Any slug that is a strict `-`-boundary prefix of another is
dropped. Hitting the page cap now logs a warning rather than truncating silently.

Categories are streamed through a `CC_CONCURRENCY`-wide pool (`mapConcurrentStream`), not fixed
chunks, so a 25-page category doesn't stall the 1-page ones beside it. The cache keeps categories
that had stock **plus any whose pages exhausted their retries** — a failed category isn't known to
be empty, and pruning it would drop a whole set from prices until the next full scan.

Add a CrystalCommerce store with a `crystalCommerce: { categoryPrefix, maxPagesPerCategory }`
block in `STORE_REGISTRY` — no scraper code changes.

### `apps/scraper/src/stores/mtgmate.ts`
MTG Mate HTML scraper.

### `apps/scraper/src/stores/cardtastic.ts`
Cardtastic — a bespoke ASP.NET WebForms store, registered by hand in `run-all.ts` like MTG Mate.
`category-single-cards-15.aspx` is a grid of ~186 per-set subcategories; each is paged with
`?page=N` (24/page, total from the hidden `lblRecCount`). ~28.6k products, ~1,290 pages,
sequential. Titles are bare card names, so set comes from the category and everything else
from nothing. **Non-foil only:** the listing price is the product's "Regular" option even when
the product page defaults to Foil, and the foil price is only reachable by a WebForms
postback per product. Alternate arts are separate same-named products in the same set and
match by name + set.

### `apps/scraper/src/scryfall/bulk-import.ts`
Downloads Scryfall's "default_cards" bulk data (~300MB JSON), transforms all cards, batch-upserts into `cards` and `printings`. Safe to rerun.

### `apps/scraper/src/matching/card-matcher.ts`
Matches scraped card names to Scryfall printings via in-memory index:
1. **Level 0** — collector number match. Confidence: 1.0.
2. **Exact match** — normalised name + resolved set code. Confidence: 1.0.
3. **Name-only match** — normalised name, ignores set. Confidence: 0.8.
4. **Fuzzy match** — Levenshtein distance ≤ 2. Confidence: 0.6–0.8.
5. **Unmatched** — Saved to `unmatched_cards` for review.

Also maintains `setNameIndex` built from DB — resolves store set names ("FINAL FANTASY") to Scryfall set codes ("fin") automatically.

### `apps/scraper/src/ebay/`
Full eBay AU import pipeline:
- `oauth.ts` — Client Credentials token
- `browse-client.ts` — Browse API search with rate limiting (500ms) + retry (3x with 5s/15s/30s backoff)
- `transform.ts` — Parses messy eBay titles into `ScrapedCard` objects
- `ebay-import.ts` — Orchestrates: search → parse → match → upsert. Quota-filling approach: always searches `EBAY_DAILY_TARGET` (default 4500) stalest cards per run.

eBay prices are replaced **per card, inside a transaction** — `atomicSwapCardPrices()` deletes
that card's `ebay_au` rows and inserts the fresh ones in one statement pair, so readers never
see a zero-price window. The site reads `card_listings`, so eBay changes reach it when the import
finishes and rebuilds that table, not card by card during the run. An interrupted run therefore leaves already-processed cards fresh and
the rest merely stale; re-run to finish the remainder. (This used to be a delete-everything-then-
repopulate run, which is where the "re-run to repopulate" advice came from.)

**eBay API quota notes:**
- ~5,000 calls/day on production app key. Resets midnight Pacific time.
- `REQUEST_DELAY_MS = 500` in `browse-client.ts`. On 429, retries 3x with 5s/15s/30s backoff.
- `EBAY_DAILY_TARGET` (default 4500) is the per-run search budget, deliberately under the cap.

---

## apps/web — Next.js front-end

### Search page (`apps/web/src/app/page.tsx`)
- `/` with no query is the landing page (search box + a stats line: scraped store count, cards
  available, countdown to the next 5 AM store scrape); a query under 3
  characters gets a prompt; anything else renders search v2 below. There is no other search
  page and no toggle — the old card-grained results (`SearchResults.tsx`) were removed when v2
  became the only search. Roll back by pinning the previous image (`./scripts/deploy.sh main-<sha>`).
  The stats line replaces the old notices strip (`LandingNotices`/`notices.ts`, deleted): its
  hand-pinned promo line and auto-generated changelog line now live only on `/changelog`. The
  countdown hour is mirrored in `lib/scrape-schedule.ts` — retime it with `SCRAPE_CRON_STORES`.
- `/api/search` and `searchCards()` (the old denormalised-column search) survive only for the
  contact form's card lookup.
- Drag-to-search: drag any Scryfall card image onto the app

### Set catalogues (`apps/web/src/app/sets/`, `apps/web/src/lib/set-catalog.ts`, `set-catalogue-view.ts`)
Browse Sets lists Scryfall sets grouped by parent, with type filters and release/name/size sort.
Each `/sets/[code]` page is a checklist of the set: list or gallery view, three gallery densities
(medium default), name/collector search, sorting by name, rarity, actual card colour, type or best
price (store-scoped when a store is selected), and display preferences saved across sets.
Catalogue entries are separate per collector number and finish; finish-level prices are sorted
before pagination. Coverage and market statistics still count collector numbers once, taking the
cheapest finish for each. `set-catalogue-entries.ts` builds stable finish keys shared by list and
gallery rows, so links and wishlist hearts stay attached to their exact printing.
- Coverage and the market overview are computed from `card_listings` for the set's collector
  numbers only; `summarizeSetMarket()` (pure, unit-tested) sums the available prices and picks the
  highest-price card and the fewest-seller card.
- Market links carry `?printing=`: the printing is the one behind the cheapest in-stock offer for
  that collector number, ordered by offer price then English then non-foil. That is what makes a
  Japanese or alternate-art printing open its own version rather than the card page's default.
  Ties keep the link of the card actually reported.
- Entries show the name printed on them, with the oracle name beneath (see `cardNames()` below).
  Search matches either name and the name sort uses the shown one, so a reskin is found and filed
  under the name a collector reads.
- `getScryfallChecklist()` caches the Scryfall checklist with request spacing and falls back to
  tracked printings (coverage marked unverified) when Scryfall is unavailable.

### Search v2 (`apps/web/src/app/search-v2/`, `apps/web/src/lib/search-v2/`)
Listing-grained search with a filter sidebar (store, set, condition, finish, treatment, price), sort and three views (`view=card|printing|listings`).
- Loki `component="search-v2"` logs `ms` per query (warn above 2s). Umami `card-search` fires
  only when `page.tsx` judges the query new (the same `LAST_QUERY_COOKIE` test as the
  `card_searches` log), and `search-refine` from `navigate()` via `describeRefinement()`.
  `source: "search-v2"` stays that name for report continuity; events before 2026-11 also
  carry `search: "v1"|"v2"`.
- All state is URL params (`params.ts`). Cookies carry the rest: `search_view` (last view),
  `search_filters` (store/condition/finish/treatment/price carried into the next search —
  used only when the URL names no filter; set is deliberately not sticky), `search_sidebar`
  (desktop sidebar collapsed), `search_last_q` (so `card_searches` logs each query once).
- **It reads listings live, from `card_listings`** (card-ordered `store_prices`), which the old
  search's denormalised columns exist to avoid.
  The bound is the name query: mandatory (≥3 chars) and capped at `SEARCH_V2_CARD_CAP` cards
  before any join. Don't add filter-only browsing without measuring it on prod disks.
- One statement returns tiles and facet counts; `listings` is MATERIALIZED so it is read once.
  Each facet group applies every filter except its own.
- In-stock listings only. There is no stock filter until stores expose per-store quantities.
- Controls reuse the card page's vocabulary — `Dropdown`, `OptionItem`, `pillClass()` from
  `app/Dropdown.tsx` — so keep new filter UI on those rather than native inputs.
- Finish filters on `printings.finish` (the printing id already carries it — no `store_prices.finish`).
  Treatment filters on `printings.treatment`, derived at Scryfall import by `deriveTreatment()`.

### Card detail page (`apps/web/src/app/cards/[slug]/page.tsx`)
- Two-column layout: sticky card image + info/table/chart
- **A printing's own name leads.** Reskins (Star Trek, Godzilla, Jurassic World, Final Fantasy, Secret Lair) print their own name — Scryfall's `flavor_name`, stored on `printings.flavor_name` by the import — while the card keeps its oracle name. `cardNames()` (`lib/card-names.ts`) returns that pair; the card page titles the *selected* printing's name with the oracle name beneath, and the variants gallery, set catalogues, search results and want-list rows do the same. It is presentation only: ids, slugs, URLs, matching and aggregation stay on the oracle card. Search matches either name, and `import:flavor-names` backfills the column from Scryfall (`has:flavorname`) so it is populated without waiting for the nightly import. The want list asks `/api/cards/printing-names` for the names of the printings it is showing, because Optimise moves items between printings and a stored name would go stale. Where the column is still null (a migration before the first import) the card page falls back to `getPrintingNames`.
- Card pages use hourly ISR (`revalidate = 3600`, empty `generateStaticParams` for on-demand generation). Never read `searchParams` on this server page: `PrintingParam` reads printing/stock in a small client Suspense boundary. The URL determines the selected printing once in `CardDetailView`, which passes scoped printings and a removable chip to the table. Invalid/stale printing IDs show a fallback notice. JSON-LD and the canonical describe the whole card.
- Market snapshot: Low / High AUD, USD reference and trend badge; wishlist heart below it
- Prices table: flat rows (printing × store), filter dropdowns, pagination
- Set symbols: Scryfall SVGs tinted by rarity, `❖` fallback for missing
- Row hover changes card image to that printing's art
- Price history chart: an exact printing selection loads its own daily minimum sell prices from `price_history`, preserving the finish suffix. Without a selection, area chart (overall) + line chart **per set** use `set_card_daily`, streamed behind `<Suspense>` via `PriceChartSection.tsx` and cached with the page. Selected history loads separately in `PrintingPriceHistory` from `/api/cards/price-history`, hourly cached by card ID and full printing ID with ownership validation. Loading/errors never substitute overall prices for a selected printing.

### Want List (`apps/web/src/app/want-list/WantListView.tsx`)
- Route: `/want-list`, context: `src/app/WantListContext.tsx`, badge: `src/app/WantListBadge.tsx`
- **One view.** Cards are grouped by the store they're bought from (`listStores()`), each with its
  qty stepper, printing button + padlock (`PrintingPicker`), buy link and remove in place. A sticky summary holds
  the total and the **Optimise** button — the optimiser only runs when pressed (the user wants it
  on a button, not automatic). Optimise moves every card to its planned listing at once
  (`applyPlan()`), with **Undo** back to the list before the first run — runs that only change
  prefs or postage keep that original; store-count chips and "Don't use this store" re-run it.
  A run's answer is dropped if the list changed while it ran (the edit wins; the page asks for
  another run), and only the latest run's answer is applied. The header totals are summed from
  the same store groups the page lists (`withPlan()` + `listTotals()`), so cards a plan left
  where they were still count. Until it runs, or once the list or prefs change, totals are an
  estimate (flat postage per store, eBay's per listing, no thresholds) marked with `~`.
- **An item is a want plus the listing it's bought from.** `qty` (absent = 1) and `printingMode`
  (`"exact"` | `"any"`, absent = any — the padlock, unlocked by default; picking a printing from
  the dropdown locks it) say what the user wants; the listing is where it was added
  until Optimise moves it, and is the `current` the plan's savings are measured against
  (re-priced server-side). There is no finish pref — finish comes with the printing a card is
  locked to. Where a card is added from decides the lock: a card-level "+" (search results,
  search v2's card view) adds it unlocked; a printing or listing "+" (card-page price rows,
  search v2's printing and listings views) locks it. Import is one step (paste/upload → Import → on the list), keeps qty, and brings
  everything in unlocked even when lines name a set, since Arena/MTGO exports always do. It merges
  by card: repeated lines add up, and a card already on the list (at any listing) isn't added
  again — it's raised to the imported count if short.
- Prefs: conditions (a checklist, NM by default, at least one ticked; listings with no or an
  unrecognised condition always pass and are flagged), max stores (capped at `MAX_STORES_CAP`,
  the same limit the API enforces — a saved value above it is dropped), and "Buy from" — a
  checklist of every store, eBay included, all ticked, saved as the *unticked* ids
  (`excludeStores`) so a store added later starts ticked. localStorage `scrymarket_optimiser_prefs`;
  per-store postage edits stay in `scrymarket_shipping_overrides`.
- **Exclude sets** (`excludeSets`): set codes the optimiser won't pick for an "any printing"
  card — a card locked to a printing keeps it. The picker lists set *families* from `/api/sets`
  (`lib/sets.ts`, cached an hour; grouping in `lib/set-families.ts` follows `parent_set_code`
  all the way up, so TMNT is `tmt` plus `tmc`, `pza`, tokens, art series). Ticking a family
  saves all its codes; at most `MAX_EXCLUDED_SETS`.
- Umami: `optimise-run` (one per run, since every run is applied; `version: "v2"`, kept so history separates from the
  old optimiser), `optimise-undo`, `optimise-pref`, `optimise-alt`, `optimise-exclude-store`,
  `optimise-line-mode`, `optimise-unlock-all`.
- There is no flag or old version to fall back to: the user base doesn't warrant one. Roll back a
  bad release by pinning the previous image (`./scripts/deploy.sh main-<sha>`).
- **Optimiser engine** (`lib/optimiser/`, `POST /api/optimize`). Seeds → local search → B&B under
  `OPTIMIZE_DEADLINE_MS`, all integer cents, with per-line qty, "exact"/"any"
  printing, prefs (allowed conditions, excluded stores — eBay included — and max stores), stock caps,
  free-shipping thresholds, alternatives per store count, and the user's current listings re-priced
  server-side so "savings" is like for like (`null` when it isn't). Prefs filter in JS, not SQL,
  because current listings at excluded stores still need pricing. Stock, Shopify variant ids and
  thresholds read as null until the scrapers and `stores` carry them. Loki
  `component="api-optimize"` logs `ms` per run (warn above 2s).

### `apps/web/src/app/BuyLink.tsx` + `apps/web/src/lib/affiliate.ts`
Single component for all outbound store buy links. Owns:
- Umami `store-click` event tracking (passes `store`, `card`, `price`, `source`)
- Correct `rel="noopener noreferrer"` and new-tab behaviour
- Affiliate rewriting via `applyAffiliateParams()` in `lib/affiliate.ts` — extend per store
  when more deals are set up, no call-sites change

**eBay Partner Network is live.** `ebay_au` links get `mkevt`/`mkcid`/`mkrid`/`siteid`/
`campid`/`toolid` merged onto the stored `itemWebUrl` (which often already has its own query
string, hence merge rather than replace), plus a `customid` of `${source}-${printingId}` so
EPN reports attribute revenue per card and per surface.

`EBAY_AFFILIATE_CAMPAIGN_ID` is **runtime** config, not `NEXT_PUBLIC_*`. Next inlines
`NEXT_PUBLIC_` vars at build time, and prod images are built by CI and only pulled on the
server — a build-time id would need a rebuild to rotate. So the root layout (a server
component) reads it and passes it through `AffiliateContext` to the client components that
render links. Unset campaign id = links render exactly as they did before, so the whole
feature is off by default and reversible by unsetting one variable.

The `/about` store grid is a server component and calls `applyAffiliateParams()` directly.
Disclosure copy (an EPN requirement) lives on `/about`, `/disclaimer` and `/faq`.

Rejected: setting `X-EBAY-C-ENDUSERCTX: affiliateCampaignId=…` on the Browse API call to
store `itemAffiliateWebUrl` in the DB. It is eBay's blessed route, but it bakes the campaign
id into millions of stored rows, doesn't retro-fix existing rows, and gives no per-surface
`customid`. Keep it as the fallback if eBay ever stops honouring hand-built parameters.

### Analytics (`apps/web/src/lib/analytics.ts`, `apps/web/src/app/Analytics.tsx`)
Umami custom events. **`AnalyticsEvents` in `analytics.ts` is the event catalogue** — every
name and payload is typed there, and `track()` is the only way to send one; don't call
`window.umami` directly.
- `data-domains` limits reporting to `scrymarket.au`, so dev and contributors' builds send
  nothing. Without it, any build on any host reported into the production site — the likely
  source of `search: "v1"` events arriving after v1 was deleted. To test events locally, temporarily add `localhost` to
  `ANALYTICS_DOMAINS` in `lib/config.ts`.
- The script loads `afterInteractive`, after hydration, so events fired from mount effects
  (`card-search`) used to be silently dropped. `track()` queues them (capped at 20) and
  `Analytics.tsx` flushes on the script's `onLoad`.
- Renaming an event or a `source` value splits its Umami history at the deploy — add a field instead.

### Card images (`app/CardImage.tsx`, `app/api/scryfall-image/`, `lib/card-image.ts`)
Card art is **never hotlinked from Scryfall**. `CardImage` (and `CardThumb` and the want
list's hover preview, built on it) renders through Next's image optimizer, which resizes to the rendered width and
serves WebP from `/_next/image`. Cloudflare caches that at the AU edge, through a **Cache Rule**
on `/_next/image`: it has no file extension, so without the rule Cloudflare passes it through
and every image hits the home server. Hotlinked, a search tile was an 80–160KB JPEG behind a
0.5–1.2s first byte from Scryfall's CDN; resized it's ~18–55KB, served from Melbourne.
- The optimizer reads originals through `/api/scryfall-image/<path>`, not from
  `cards.scryfall.io`. Next 15's remote fetch sends Node's default User-Agent and can't be
  configured, and Scryfall rejects that with 400 `generic_user_agent`. The route accepts only
  `CARD_IMAGE_PATH` and remembers upstream misses for 10 minutes. Every server-side Scryfall
  fetch in web goes through `fetchScryfall()` (`lib/scryfall.ts`), which sends the one
  `SCRYFALL_USER_AGENT` (`@mtg-au/shared`, also used by the scraper).
  `images.localPatterns` limits the optimizer to this route.
- **The proxy rate-limits only outside callers** (`cf-connecting-ip` present). The optimizer's
  in-process request carries none of the viewer's headers, so limiting it would put every viewer
  in one bucket and break images site-wide.
- A URL that isn't on `cards.scryfall.io` (e.g. `errors.scryfall.com/soon.jpg`) renders
  `unoptimized` rather than failing. Thumbnails resize from Scryfall's `small` rendition.
- **Foil is marked by `CardImage` itself.** Pass `foil={printing.isFoil}` (true for etched too)
  and it lays the `.foil-sheen` over the art, so every surface — search tiles, the card page,
  want-list thumbnails and its hover preview — marks foils the same way. Name the finish with the
  surface's own badge (`variantBadgeWithFoil()`), not on the art. The art always sits in a
  `.card-art` box that takes the caller's `className`/`style`; the `<img>` fills it.
- Give `sizes` for art that scales with the layout (tiles), or a fixed `width` in CSS px
  (thumbnails, the card page, popups) so only the 1x/2x files are listed. Use `priority` only for
  what's on screen at load: the first results row and the card page's *initial* image.
- Widths are few on purpose (`imageSizes` / `deviceSizes`, capped at 488, Scryfall "normal").
  Resized images are cached a year (`minimumCacheTTL`; the URLs are versioned) in an LRU capped at
  400MB (`maximumDiskCacheSize`), inside prod's 512m tmpfs.

### `apps/web/src/lib/store-shipping.ts`
`getStoreShippingRates()` — flat-rate postage per store (AUD), keyed by `store_id`, read from `stores.flat_shipping_aud` (seeded from `STORE_REGISTRY` in `stores.config.ts`) and cached in memory for an hour. Fallback when a store_prices row doesn't supply `shipping_aud`. eBay is `null` (per-item shipping).

---

## Database setup

### First-time setup
```bash
cp .env.example .env
# Edit .env with real values

docker compose up db -d
docker compose run --rm scraper pnpm --filter @mtg-au/scraper db:migrate
docker compose run --rm scraper pnpm --filter @mtg-au/scraper seed
docker compose up -d
# Scryfall import runs automatically on first boot (~10-15 min)
```

### Useful DB commands
```bash
# All run via docker compose:
docker compose run --rm scraper pnpm --filter @mtg-au/scraper db:generate   # after schema changes
docker compose run --rm scraper pnpm --filter @mtg-au/scraper db:migrate    # apply pending migrations
```

---

## Environment variables

See `.env.example` for all variables. Key ones:

| Variable | Purpose | Default |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://mtg:changeme@localhost:5432/mtg_tracker` |
| `SCRYFALL_BULK_URL` | Scryfall bulk data API endpoint | `https://api.scryfall.com/bulk-data` |
| `SCRAPE_CRON_SCRYFALL` | Cron for Scryfall import | `0 3 * * *` |
| `SCRAPE_CRON_STORES` | Cron for store scrapers | `0 5 * * *` |
| `EBAY_CLIENT_ID` / `EBAY_CLIENT_SECRET` | eBay API credentials | — |
| `EBAY_DAILY_TARGET` | Max eBay searches per daily run | `4500` |
| `MARKET_STATS_ENABLED` | Set to `true` to un-pause the nightly market stats job (does **not** gate `set_card_daily`) | unset (paused) |
| `SET_CARD_DAILY_RETENTION_DAYS` | Days of `set_card_daily` to keep before pruning | `365` |
| `STORE_CONCURRENCY` | Stores scraped in parallel by `runAllStores()` | `3` |
| `CC_CONCURRENCY` | CrystalCommerce categories in flight (do not exceed 3) | `3` |
| `CC_FULL_SCAN_DAYS` | Days between full CrystalCommerce category rescans | `7` |
| `USER_AGENT` | HTTP User-Agent for scraping | `Scrymarket/1.0` |
| `SCRYFALL_OUTPUT_DIR` | Where the Scryfall bulk file downloads to | `/tmp/mtg-scraper` |
| `MTGMATE_FULL_SCAN_DAYS` | Days between full MTG Mate set-code rescans | `7` |
| `EBAY_AFFILIATE_CAMPAIGN_ID` | EPN campaign id for outbound eBay links. Unset = no affiliate params | unset (off) |
| `EBAY_AFFILIATE_ROTATION_ID` | EPN rotation id for the eBay AU site | `705-53470-19255-0` |
| `CLOUDFLARE_TUNNEL_TOKEN` | Token for `cloudflared` tunnel service | — |
| `IMAGE_REGISTRY` | Registry+namespace for prod images (ECR-swap lever) | `ghcr.io/luperr` |
| `IMAGE_TAG` | Which prod image to run; `main-<sha>` to pin/rollback | `latest` |

---

## Deployment

Images are **built and pushed to GHCR by GitHub Actions** (`.github/workflows/deploy-images.yml`)
on every merge to `main` — the server never builds. Deploying is a pull:

```bash
# On the server (repo checkout at /opt/mtg-au-tracker):
./scripts/deploy.sh                 # deploy :latest
./scripts/deploy.sh main-abc1234    # pin/rollback to a specific image tag
```

`deploy.sh` runs `git pull` (refreshes the compose file and the script itself — migrations
are baked into the image, not read from the checkout) → `docker compose pull` → `db:migrate`
(before restart) → `up -d`. The old web serves against the new schema during that window, so
migrations must be backward-compatible with the running release.

`docker-compose.prod.yml` references images via
`${IMAGE_REGISTRY:-ghcr.io/luperr}/scrymarket-{web,scraper}:${IMAGE_TAG:-latest}`, with
`pull_policy: always` so a failed pull fails the deploy instead of silently building on the
server; the `build:` blocks remain only as an emergency fallback. This is deliberately AWS-ready: the
image is the deploy artifact, migrations are a discrete command, and `IMAGE_REGISTRY` makes
GHCR→ECR a config swap. Full runbook: `docs/prod-release.md`.

### Changelog flags

Every PR must carry a changelog flag as a line in at least one commit message, or the
`Changelog flag` check (`.github/workflows/changelog.yml`) fails:

```
changelog: "Added Example Games."   ← becomes a /changelog entry on merge
no-changelog                        ← infra, refactors, internal fixes
```

Both are lowercase, case-sensitive and must start a line; the quotes are required. Anything
else — including an unquoted `changelog: ...` line — is ordinary commit prose.

While the PR is open, the check joins the flags from its commits into one entry (dated in
Sydney time), prepends it to `apps/web/src/app/changelog/entries.json` and commits that to the
PR branch as `github-actions[bot]`, so the entry ships with the merge — `main` is protected, so
the bot can't commit there afterwards. The entry is rebuilt from the base branch's file on each
push, so rewording a flag replaces it rather than adding a second. Pull before pushing again
after the bot commits. That bot commit is made with `GITHUB_TOKEN`, so it triggers no
workflows — CI's last result is for the commit before it. Editing `entries.json` directly in
the PR also satisfies the check. **Fork PRs** get a read-only token, so the bot can't commit
there: the check passes if the fork's `entries.json` already carries the entry, and otherwise
fails naming the entry to add. Keep the trigger `pull_request` — `pull_request_target` would
hand fork code a write token. Two open PRs with entries will conflict on `entries.json`;
the second to merge needs a rebase and the check re-run. Write entries for users, not
developers — new stores, features they'll see, fixes to things they'd have noticed.

---

## Adding a new Shopify store scraper

Any AU MTG store running Shopify can be added with a config change only — no new scraper code.

1. **`apps/scraper/src/stores/stores.config.ts`** — add one entry to `STORE_REGISTRY`:
   ```ts
   {
     id: "store_id", name: "Store Name", baseUrl: "https://store.com.au", scraperEnabled: true, logoUrl: null,
     flatShippingAud: 6.50, // null if postage varies per item
     shopify: { collectionHandle: "magic-the-gathering-singles" },
   }
   ```
   This one entry drives the scraper (via `shopifyStores()`), the DB seed, and the web app's shipping fallback — no other files to edit.
2. Seed the DB: `docker compose run --rm scraper pnpm --filter @mtg-au/scraper seed`
3. Test: `docker compose run --rm scraper pnpm --filter @mtg-au/scraper scrape:stores`

To find the collection handle, browse to `/collections.json` on the store's domain and look for the MTG singles collection slug.

A store that sells **only** MTG singles and files them in per-set collections with no umbrella
one (Arcane Alfred) takes `collectionHandle: null`. Shopify's virtual `all` collection is not
exposed to the Storefront API, so the scraper skips the collection tier and walks the whole
in-stock catalogue with no `product_type` filter — which matters when, as there, `product_type`
holds each card's type line rather than a "singles" label.

## Adding a new CrystalCommerce store scraper

Same deal for stores on CrystalCommerce (Rails — check for `crystalcommerce` in the page source,
or a `_secure_frontend_session_id` cookie). Add one `STORE_REGISTRY` entry:

```ts
{
  id: "store_id", name: "Store Name", baseUrl: "https://store.com.au", scraperEnabled: true, logoUrl: null,
  flatShippingAud: 6.50,
  crystalCommerce: { categoryPrefix: "magic_singles", maxPagesPerCategory: 25 },
}
```

`categoryPrefix` is the category-slug prefix for MTG singles — find it by looking at any singles
product URL (`/catalog/magic_singles-standard-bloomburrow/card_name/693640` → `magic_singles`).

---

## What's been built

- [x] pnpm monorepo with scraper, web, and shared packages
- [x] Docker Compose dev + prod environments
- [x] PostgreSQL schema via Drizzle ORM
- [x] Scryfall bulk import (~32k cards, ~141k printings)
- [x] Card matcher with exact / name-only / fuzzy / collector-number matching
- [x] eBay AU import pipeline (OAuth → Browse API → title parser → DB)
- [x] Generic Shopify scraper — 38 AU stores, config-driven
- [x] Generic CrystalCommerce scraper — config-driven, The Games Cube
- [x] MTG Mate HTML scraper
- [x] Next.js web UI — search, card detail, price history charts
- [x] Want List with per-store postage editing and Branch-and-Bound optimiser
- [x] BuyLink component — centralised tracking, eBay Partner Network affiliate links live
- [x] Umami analytics — typed event catalogue in `apps/web/src/lib/analytics.ts`
- [x] `card_searches` table — demand analytics foundation (search query + top card ID)
- [x] Cloudflare tunnel for public access (no open ports)
- [x] Security headers (CSP, X-Frame-Options, etc.) via Next.js config
- [x] Cron jobs pinned to Australia/Sydney timezone

## Roadmap

Phases are gated — nothing from Phase N+1 starts until Phase N exit criteria are met.

### Phase 1 — Stability & Foundations
*Must be done before any new features ship.*

- [x] Fix DFC bug — Shopify scraper now ingests DFC cards (removed `//` rejection); front-face fallback index in card-matcher; `image_uri_back` stored in `printings`; flip button on card detail page (2026-03-31)
- [x] `price_history` table partitioning by month — monthly RANGE partitions 2025–2028 + DEFAULT catch-all. Add new year's partitions before 2029.
- [x] Wire `pino` structured logging to scraper and web — structured JSON to stdout, Promtail ships to Loki with `service`, `component`, `level`, `store` labels
- [x] Add DB indexes on FK columns (`printing_id`, `store_id`) on `store_prices` and `price_history`
- [ ] Add UNIQUE constraints to `price_history` and `store_prices` — deferred; delete-then-insert pattern is sufficient guard for now
- [x] Vitest unit tests — 405 tests across card-matcher (all 6 match levels), normalizeName, Scryfall transform, eBay title parser, Shopify parser. Co-located `.test.ts` files, `pnpm test` from repo root (2026-04-02)
- [x] Pin `:latest` image tags in docker-compose — `cloudflared`, `postgres`, `promtail` pinned; `deploy.sh` pulls every service. `cadvisor` isn't in this repo. Promtail is EOL — migrating to Grafana Alloy is still open

### Phase 2 — Observability & Data Quality
*Visibility before growth.*

- [x] Deploy Prometheus + Grafana + Pushgateway on monitoring LXC (`vmbr2`) — live on vmbr2, scrapes cAdvisor at `10.10.20.10:8080`
- [ ] `prom-client` gauges: `cards_scraped`, `match_rate`, `scrape_duration_seconds` — per-store match rate would catch silent regressions. **Not started** — there is no `prom-client` dependency in the repo; this was ticked in error.
- [x] MTG Mate set code cache — valid codes live in `scraper_cache`, full rescan every `MTGMATE_FULL_SCAN_DAYS` (~30 min → ~3 min)
- [x] Live AUD/USD rate — `getAudPerUsd()` reads the Frankfurter API (ECB, free, no key); `AUD_USD_RATE` is now only the fetch-failure fallback
- [x] eBay atomic swap — done differently and better than planned: `atomicSwapCardPrices()` does a per-card DELETE+INSERT inside `db.transaction()`, so there is no zero-price window and no staging table
- [x] Scryfall import streaming — reads Scryfall's `jsonl_download_uri`, gunzips through `pipeline()` to disk, then parses one line at a time via `createInterface`. No whole-file parse
- [ ] Scryfall import — batch the upserts. Parsing streams, but `importData()` still accumulates every card and printing in memory before writing, which is what actually sets the heap floor now
- [x] GitHub Actions CI — `.github/workflows/ci.yml` runs typecheck (both workspaces), `pnpm test`, and a Docker build of each image on every PR. `pnpm audit` is still not wired in
- [ ] Proxmox network hardening — move Docker LXC to vmbr1 (Services VLAN), SSH hardening + fail2ban, 2FA

### Phase 3 — Analytics & User Features
*Monetisation & engagement.*

- [ ] Demand-gap dashboard — cards searched but not in stock anywhere (`card_searches` + `store_prices`)
- [ ] B2B store dashboards — nightly ETL of Umami events into PG, Next.js dashboard behind auth
- [ ] Auth layer — NextAuth + GitHub/Google (required for B2B dashboards)
- [ ] Price alerts — email/push on threshold drop
- [ ] Rate limiting on all API routes — `@upstash/ratelimit` or Cloudflare rule
- [ ] Branding polish — favicon, OG images, CSP `unsafe-inline` cleanup (see Branding section below)

### Phase 4 — Scale
*Only when Proxmox constrains you.*

- [ ] AWS ECS + RDS deployment
- [ ] Replace `node-cron` with BullMQ — retry, concurrency, per-job visibility
- [ ] Public API for AU MTG prices — rate-limited, community goodwill + discovery
- [ ] Additional AU stores — Hareruya AU, Nerd Cave, etc. (pure config if Shopify)
- [ ] Per-card OG images — card art + price snapshot for social sharing / SEO

### Deliberately out of scope
Deck builder integration, international price comparison, MTG Arena/MTGO pricing, social features, mobile app, ML price prediction. None of these strengthen the core value prop before it's fully locked in.

---

## Key design decisions

**Why separate Card and Printing tables?**
"Lightning Bolt" has been printed in 20+ sets. We store it once as a Card, then once per physical version as a Printing. Store prices attach to Printings because prices differ between sets.

**Why Drizzle over Prisma?**
Drizzle produces plain SQL, is fast, and keeps the schema in TypeScript with no code generation step at runtime.

**Why async generators for scrapers?**
`scrapeAll()` returns `AsyncGenerator<ScrapedCard>` so the orchestrator processes results incrementally rather than waiting for a full scrape to finish.

**Why per-card delete-then-insert for eBay prices?**
`store_prices` has no unique constraint on `(printing_id, store_id, price_type)`, so a refresh is
a delete followed by an insert. Doing that for the whole store at once opens a window where eBay
has no prices at all, and an interrupted run leaves it that way until tomorrow. Scoping the pair
to one card and wrapping it in a transaction removes the window entirely, at the cost of many
small transactions instead of one big one — a trade worth making when the run takes hours and can
be interrupted.

**Why Cloudflare tunnel instead of open ports?**
Zero inbound ports exposed. All public traffic goes Cloudflare edge → encrypted tunnel → Docker container. No firewall rules to manage, free TLS, DDoS protection included.

**Why Branch-and-Bound for the optimiser?**
The Want List optimiser solves an Uncapacitated Facility Location Problem: which subset of flat-rate stores minimises total cost (cards + postage)? 2^N enumeration works for small N but B&B prunes subtrees using an optimistic lower bound (open all undecided stores at $0 flat fee), making it fast in practice. Stores are sorted cheapest-flat-rate-first to produce tight upper bounds early.

**Why store `card_id` on `card_searches` from the top search result?**
The demand-gap report needs to join user searches against store inventory. At search time, the top result is the most likely intended card. Null is used when no results are returned. This is a best-effort attribution — accurate enough for aggregate demand analytics.

### The card price chart reads pre-aggregated data

The now-deleted `/sets/[setCode]` pages used to aggregate `price_history` live on every
request. Because `price_history` has no `set_code`, filtering to one set meant scanning all
seven monthly partitions — ~18GB. The database lives on a ZFS mirror of USB-attached
spinning disks (~40 IOPS; moving it to the NVMe isn't possible on this hardware), so each
of those took minutes, and requests arrived faster than they drained: a dozen backends
piling up on the same scan drove host-wide IO pressure to 96% and load to 25.

The fix was to compute the aggregate once a night into `set_card_daily` and read that
instead. The set pages are gone, but **the card detail price chart inherited the same
table**, and that is now the sole reason `set_card_daily` and its nightly refresh exist —
do not assume they went away with /sets.

Consequences worth remembering:
- **`price_history` is still the source of truth.** `set_card_daily` is a derived cache and
  can be rebuilt by truncating it — `refreshSetCardDaily()` backfills every missing date
  (`pnpm --filter @mtg-au/scraper refresh:set-card-daily`), bounded by
  `SET_CARD_DAILY_RETENTION_DAYS`. Budget hours for a rebuild from empty: on prod that is
  ~162 dates of ~764k rows each. It resumes from `MAX(recorded_at)` if interrupted.
- **It backfills one `recorded_at` per statement, on purpose.** Each is pruned to a single
  partition and driven by `price_history_recorded_at_idx`. A single whole-table statement
  would be the multi-hour scan this change exists to avoid.
- **The newest existing date is always recomputed**, since the nightly task can run while a
  store scrape is still writing that day's rows.
- **The card detail chart is the only reader.** Its query used to read `price_history`
  directly with no date bound at all: 49 partitions probed (43 of them empty, pre-created
  through 2028), **126,262 physical reads and 109s** for a 100-printing card on a cold
  cache. Against `set_card_daily` the same chart costs **732 buffers, 1.8ms**. The series
  are per-set rather than per-printing because that is the grain this table holds, and
  foils are excluded for the same reason.
- **The chart is also streamed rather than awaited.** `page.tsx` renders from `printings` +
  `store_prices` (3ms warm) and the chart arrives behind a `<Suspense>` boundary
  (`PriceChartSection.tsx`), so a slow history query can never again hold the whole page.
- **Anything new that needs per-set history should extend this table, not re-query
  `price_history`.** The exact-printing chart is the narrow exception: it probes the
  `printing_id` indexes for one ID including its finish, guarded by card ownership.
  Measured for Riker #519 foil: 20 raw rows, 15ms execution. Never expand this query
  to all printings of a card; retain `set_card_daily` for the overall/per-set view.

---

## Infrastructure — Proxmox

**Current setup**: Docker running inside an LXC on Proxmox.

**Postgres is tuned for a disk that can't seek.** The database lives on `lpool` — a ZFS
mirror of two USB-attached spinning drives (~40 IOPS), and moving it to the idle NVMe
isn't possible on this hardware. Every Postgres setting in `docker-compose.prod.yml` is
there to keep pages in RAM rather than to spend CPU. Until 2026-08-17 it ran on stock
defaults: `shared_buffers=128MB` against a ~20GB database, a **40% cache hit rate**
(healthy is 95–99%), and 5.9GB of the container's 7.6GB unused.

`random_page_cost` (4) and `effective_io_concurrency` (1) are deliberately left alone —
both are honest values for a single spinning mirror, and lowering either pushes the
planner toward more random IO, which is exactly the resource in short supply.

**When a query is slow here, suspect physical reads before suspecting the plan.** The
card detail page was taking 228s on a *correctly indexed* query — `printings_card_id_idx`
existed and was being used. It was slow purely because tens of thousands of scattered
blocks each cost a seek. Check `pg_statio_user_tables` cache hit rate before rewriting SQL.

**Planned network architecture**:
- `vmbr0` VLAN 10 (Management): Proxmox UI (8006), SSH — LAN only
- `vmbr1` VLAN 20 (Services): Docker LXC — internet via Cloudflare tunnel only
- `vmbr2` VLAN 30 (Monitoring): future Prometheus/Grafana/Pushgateway LXC

**Pending infra tasks**:
- [ ] SSH hardening + fail2ban on Proxmox host
- [ ] Create vmbr1, move Docker LXC off management VLAN
- [ ] Enable Proxmox 2FA
- [ ] Add monitoring LXC (vmbr2) with Prometheus + Grafana + Pushgateway

---

## Branding — post-alpha nice-to-haves

- **Favicon** — currently an emoji (🃏). Replace with proper SVG/PNG
- **OG image** — functional placeholder; polish with card art + logo lockup
- **Logo / wordmark** — SCRYMARKET uses Bitcount Prop Double font; consider proper SVG asset
- **Colour palette** — CSS vars (--cream, --accent, --price, --cta etc) not yet formally documented
- **CSP `unsafe-inline` cleanup** — move inline theme init script to `/public/theme-init.js`
- **Per-card OG images** — card detail pages with card art + price snapshot
