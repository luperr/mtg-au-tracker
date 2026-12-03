/**
 * Store scraper orchestrator.
 *
 * For each store with scraperEnabled = true:
 *   1. Build the in-memory card matching index (once, shared across all stores)
 *   2. Open a transaction, and inside it:
 *      a. Delete existing store_prices and unmatched_cards for this store
 *      b. Run the store's scraper (async generator)
 *      c. Match each ScrapedCard to a Scryfall printing
 *      d. Bulk-insert matched prices into store_prices
 *      e. Upsert today's snapshot into price_history (insert, on conflict do nothing)
 *      f. Log unmatched cards to unmatched_cards for review
 *
 * Step 2 is one transaction so a store either replaces its data completely or
 * keeps yesterday's — see runStore() for what went wrong when it wasn't.
 *
 * Run manually:
 *   docker compose run --rm dev pnpm --filter @mtg-au/scraper scrape:stores
 */

import { fileURLToPath } from "url";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "../lib/db.js";
import { BATCH_SIZE, STORE_CONCURRENCY } from "../lib/config.js";
import { todayISO, matchRate, mapWithConcurrency } from "../lib/utils.js";
import { CardMatcher } from "../matching/card-matcher.js";
import { MtgMateScraper } from "./mtgmate.js";
import { CardtasticScraper } from "./cardtastic.js";
import { ShopifyScraper } from "./shopify.js";
import { CrystalCommerceScraper } from "./crystalcommerce.js";
import { shopifyStores, crystalCommerceStores } from "./stores.config.js";
import { seedStores } from "../seed.js";
import { refreshCardPrices } from "../market/refresh-card-aggregates.js";
import { rebuildCardListings } from "../market/card-listings.js";
import type { BaseScraper } from "./base-scraper.js";
import type { ScrapedCard } from "@mtg-au/shared";
import { logger } from "../lib/logger.js";

const log = logger.child({ component: "run-all" });

// ── Scraper registry ──────────────────────────────────────────────────────────
// To add a Shopify or CrystalCommerce store, add an entry to stores.config.ts.
// Scrapers for bespoke platforms are registered here manually.
export const SCRAPERS: Record<string, () => BaseScraper> = {
  mtg_mate: () => new MtgMateScraper(),
  cardtastic: () => new CardtasticScraper(),
  ...Object.fromEntries(
    shopifyStores().map((config) => [config.id, () => new ShopifyScraper(config)])
  ),
  ...Object.fromEntries(
    crystalCommerceStores().map((config) => [config.id, () => new CrystalCommerceScraper(config)])
  ),
};

// ── Per-store run ─────────────────────────────────────────────────────────────

type StoreHealth = {
  storeId: string;
  total: number;
  matched: number;
  issue: "ok" | "zero_products" | "zero_matched" | "low_match_rate" | "error";
};

/** A store matching fewer than this percentage of its listings is flagged. */
const LOW_MATCH_RATE_PERCENT = 50;

function classifyStoreHealth(total: number, matched: number): StoreHealth["issue"] {
  if (total === 0) return "zero_products";
  if (matched === 0) return "zero_matched";
  if (matchRate(matched, total) < LOW_MATCH_RATE_PERCENT) return "low_match_rate";
  return "ok";
}

export async function runStore(
  storeId: string,
  scraper: BaseScraper,
  matcher: CardMatcher,
): Promise<StoreHealth> {
  const today = todayISO();

  log.info({ store: storeId }, "Starting store scrape");

  type PriceRow = typeof schema.storePrices.$inferInsert;
  type HistoryRow = typeof schema.priceHistory.$inferInsert;
  type UnmatchedRow = typeof schema.unmatchedCards.$inferInsert;

  let matched = 0;
  let unmatched = 0;
  let total = 0;
  let totalConfidence = 0;
  const byMatchType: Record<string, number> = {};

  /**
   * The delete and every insert run in one transaction, so a store either
   * replaces its prices completely or leaves yesterday's in place.
   *
   * Previously the delete was committed up front and rows were flushed
   * incrementally, which meant any mid-run failure published a partial
   * catalogue as if it were complete — a scraper that aborted at page 101 of
   * 446 still left 34,000 rows behind, and the web app served them.
   *
   * Rows are still flushed in BATCH_SIZE chunks rather than accumulated and
   * written at the end: buffering a whole store would hold ~100k rows per
   * scraper in Node's heap, and with STORE_CONCURRENCY stores in flight that is
   * enough to OOM the container. Postgres holds the uncommitted rows instead.
   */
  const exactPrinting = scraper instanceof MtgMateScraper || scraper instanceof ShopifyScraper && scraper.requiresExactPrinting;
  await db.transaction(async (tx) => {
    // Retain disappeared listings as unavailable, with their last observed price/date.
    // Sources seen again are covered by this scrape's match or unmatched record.
    await tx.execute(sql`CREATE TEMP TABLE previous_store_listings ON COMMIT DROP AS SELECT * FROM store_prices WHERE store_id = ${storeId}`);
    // Clear stale data from previous runs. Rolled back with everything else if
    // the scrape fails.
    await tx.delete(schema.storePrices).where(eq(schema.storePrices.storeId, storeId));
    await tx.delete(schema.unmatchedCards).where(eq(schema.unmatchedCards.storeId, storeId));
    log.debug({ store: storeId }, "Cleared existing prices and unmatched cards");

    const priceBatch: PriceRow[] = [];
    const historyBatch: HistoryRow[] = [];
    const unmatchedBatch: UnmatchedRow[] = [];

    async function flushPrices(): Promise<void> {
      if (priceBatch.length === 0) return;
      await tx.insert(schema.storePrices).values(priceBatch);
      priceBatch.length = 0;
    }

    async function flushHistory(): Promise<void> {
      if (historyBatch.length === 0) return;
      await tx.insert(schema.priceHistory).values(historyBatch).onConflictDoNothing();
      historyBatch.length = 0;
    }

    async function flushUnmatched(): Promise<void> {
      if (unmatchedBatch.length === 0) return;
      await tx.insert(schema.unmatchedCards).values(unmatchedBatch);
      unmatchedBatch.length = 0;
    }

    for await (const card of scraper.scrapeAll()) {
      total++;
      const result = exactPrinting ? matcher.match(card, true) : matcher.match(card);

      byMatchType[result.matchType] = (byMatchType[result.matchType] ?? 0) + 1;

      if (result.printingId) {
        priceBatch.push(buildPriceRow(storeId, card, result.printingId));
        historyBatch.push(buildHistoryRow(storeId, card, result.printingId, today));
        totalConfidence += result.confidence;
        matched++;
      } else {
        unmatchedBatch.push(buildUnmatchedRow(storeId, card));
        unmatched++;
      }

      // Flush price and history batches together to keep them in sync
      if (priceBatch.length >= BATCH_SIZE) {
        await flushPrices();
        await flushHistory();
      }
      // Unmatched rows were previously held until the end of the run. A store
      // that matches nothing would then buffer its entire catalogue.
      if (unmatchedBatch.length >= BATCH_SIZE) {
        await flushUnmatched();
      }
    }

    // A new strict store returning no verifiable printing must not replace its inventory.
    if (exactPrinting && matched === 0) throw new Error(`No verified printings for ${storeId}; inventory retained`);

    // Final flush
    await flushPrices();
    await flushHistory();
    await flushUnmatched();
    await tx.execute(sql`
      INSERT INTO store_prices (printing_id, store_id, price_aud, shipping_aud, price_type, condition, in_stock, url, scraped_at)
      SELECT DISTINCT ON (old.printing_id, old.price_type, old.condition)
        old.printing_id, old.store_id, old.price_aud, old.shipping_aud, old.price_type, old.condition, false, old.url, old.scraped_at
      FROM previous_store_listings old
      WHERE NOT EXISTS (SELECT 1 FROM store_prices fresh WHERE fresh.store_id = old.store_id
        AND fresh.printing_id = old.printing_id AND fresh.price_type = old.price_type
        AND fresh.condition IS NOT DISTINCT FROM old.condition)
        AND NOT EXISTS (SELECT 1 FROM store_prices fresh WHERE fresh.store_id = old.store_id
          AND fresh.url = old.url AND fresh.price_type = old.price_type
          AND fresh.condition IS NOT DISTINCT FROM old.condition)
        AND NOT EXISTS (SELECT 1 FROM unmatched_cards rejected WHERE rejected.store_id = old.store_id
          AND rejected.source_url = old.url)
      ORDER BY old.printing_id, old.price_type, old.condition, old.scraped_at DESC
    `);
  });

  const rate = matchRate(matched, total);
  const issue = classifyStoreHealth(total, matched);

  if (issue !== "ok") {
    log.error({ store: storeId, total, matched, match_rate: rate, issue }, "Store health check failed");
  }

  log.info(
    {
      store: storeId, total, matched, unmatched, match_rate: rate,
      avg_confidence: matched > 0 ? +(totalConfidence / matched).toFixed(3) : 0,
      by_match_type: byMatchType,
    },
    "Store scrape complete",
  );

  return { storeId, total, matched, issue };
}

// ── Row builders ──────────────────────────────────────────────────────────────

function buildPriceRow(
  storeId: string,
  card: ScrapedCard,
  printingId: string,
): typeof schema.storePrices.$inferInsert {
  return {
    printingId,
    storeId,
    priceAud: card.price,
    priceType: card.priceType,
    condition: card.condition,
    inStock: card.inStock,
    url: card.sourceUrl,
  };
}

function buildHistoryRow(
  storeId: string,
  card: ScrapedCard,
  printingId: string,
  recordedAt: string,
): typeof schema.priceHistory.$inferInsert {
  return {
    printingId,
    storeId,
    priceAud: card.price,
    priceType: card.priceType,
    recordedAt,
  };
}

function buildUnmatchedRow(
  storeId: string,
  card: ScrapedCard,
): typeof schema.unmatchedCards.$inferInsert {
  return {
    storeId,
    rawName: card.rawName,
    rawSetName: card.setName,
    rawPrice: card.price,
    sourceUrl: card.sourceUrl,
  };
}

// ── Main ──────────────────────────────────────────────────────────────────────

export async function runAllStores(): Promise<void> {
  await seedStores();
  log.info("Building card matcher index");
  const matcher = new CardMatcher();
  await matcher.build();

  const enabledStores = await db
    .select()
    .from(schema.stores)
    .where(eq(schema.stores.scraperEnabled, true));

  if (enabledStores.length === 0) {
    log.info("No stores with scraperEnabled = true — done");
    return;
  }

  // CrystalCommerce stores take 1.5–4h (HTML, 30 products/page, no bulk endpoint)
  // against minutes for everything else, so they get their own lane beside the
  // pool instead of a pool slot. In a slot, one would hold a third of the pool for
  // hours and hold back the search price refresh until it finished.
  const longIds = new Set(crystalCommerceStores().map((c) => c.id));
  const longStores = enabledStores.filter((s) => longIds.has(s.id));
  const poolStores = enabledStores.filter((s) => !longIds.has(s.id));

  log.info(
    { stores: poolStores.map((s) => s.id), long_stores: longStores.map((s) => s.id), concurrency: STORE_CONCURRENCY },
    "Starting store scrapes",
  );

  // Publish each committed store without waiting for every other store in its lane.
  // Chain refreshes across both lanes so table rebuilds cannot run concurrently.
  let refreshChain = Promise.resolve();
  const scrapeAndPublish = async (storeId: string): Promise<StoreHealth> => {
    const health = await scrapeStore(storeId, matcher);
    if (health.issue !== "error") {
      refreshChain = refreshChain.then(() => refreshPrices(`store:${storeId}`));
      await refreshChain;
    }
    return health;
  };

  const [poolHealth, longHealth] = await Promise.all([
    mapWithConcurrency(poolStores, STORE_CONCURRENCY, (store) => scrapeAndPublish(store.id))
      .then((health) => { logLaneDone("pool", health); return health; }),
    // One at a time: each CrystalCommerce store already runs CC_CONCURRENCY requests wide.
    mapWithConcurrency(longStores, 1, (store) => scrapeAndPublish(store.id))
      .then((health) => {
        if (health.length > 0) logLaneDone("long", health);
        return health;
      }),
  ]);

  logLaneDone("all", [...poolHealth, ...longHealth]);
}

/**
 * Runs one store end to end. Safe to run many at once: `matcher` is read-only once
 * built, each store writes only its own store_id rows, and BaseScraper's rate limiter
 * is per-instance so every store keeps its own pacing against its own host.
 *
 * Errors are caught, never rethrown, so one failure can't abort the others via
 * mapWithConcurrency's fail-fast.
 */
async function scrapeStore(storeId: string, matcher: CardMatcher): Promise<StoreHealth> {
  const factory = SCRAPERS[storeId];
  if (!factory) {
    log.warn({ store: storeId }, "No scraper registered for store — skipping");
    return { storeId, total: 0, matched: 0, issue: "error" };
  }

  const scraper = factory();
  try {
    return await runStore(storeId, scraper, matcher);
  } catch (err) {
    log.error({ err, store: storeId }, "Fatal error scraping store");
    return { storeId, total: 0, matched: 0, issue: "error" };
  } finally {
    await scraper.close();
  }
}

function logLaneDone(lane: string, health: StoreHealth[]): void {
  const unhealthy = health.filter((h) => h.issue !== "ok");
  log.info(
    { lane, total_stores: health.length, unhealthy_count: unhealthy.length, unhealthy: unhealthy.map((h) => ({ store: h.storeId, issue: h.issue })) },
    lane === "all" ? "All stores done" : "Store lane done",
  );
}

/**
 * store_prices has just been rewritten, so the card-row price aggregates the search
 * page reads are now stale by exactly one scrape. Runs after each committed store, so
 * prices reach search without waiting for the rest of either lane.
 * Deliberately not inside computeMarketStats() and not behind MARKET_STATS_ENABLED —
 * it reads store_prices, never price_history, which is what that flag holds back.
 *
 * Failure here must not fail the scrape: the prices themselves are committed and
 * correct, and a stale aggregate is a far smaller problem than a run marked failed.
 */
async function refreshPrices(reason: string): Promise<void> {
  try {
    await refreshCardPrices();
  } catch (err) {
    log.error({ err, reason }, "Card price aggregate refresh failed — search prices are stale until the next run");
  }
  // What the site reads listings from. Never throws; on failure the previous copy keeps serving.
  await rebuildCardListings(reason);
}

// Only run when invoked directly (pnpm scrape:stores), not when imported by index.ts
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runAllStores().catch((err) => {
    log.error({ err }, "Store scrape run failed");
    process.exit(1);
  });
}
