/**
 * Scraper service entry point — runs as a long-lived process.
 *
 * Schedules:
 *   3 AM daily → Scryfall bulk import (refreshes card/printing data + USD prices)
 *   5 AM daily → Store scrapers → writes to store_prices + price_history
 *   6 AM daily → eBay AU import → writes to store_prices + price_history
 *   7 AM daily → Market stats computation (scrymarket prices, movers, set values)
 *
 * On startup: if the cards table is empty, runs the Scryfall import immediately
 * so the service is usable without a manual bootstrap step.
 */

import cron from "node-cron";
import { count } from "drizzle-orm";
import { db, schema } from "./lib/db.js";
import { CRON_TIMEZONE, CRON_SCRYFALL, CRON_STORES, CRON_EBAY, CRON_MARKET } from "./lib/config.js";
import { runScryfallImport } from "./scryfall/bulk-import.js";
import { runAllStores } from "./stores/run-all.js";
import { runEbayImport } from "./ebay/ebay-import.js";
import { computeMarketStats, refreshSetCardDaily } from "./market/compute-market-stats.js";
import { logger } from "./lib/logger.js";

const log = logger.child({ component: "scheduler" });

/** Run one scheduled job, logging its start and any failure; a failed job never stops the service. */
async function runLogged(started: string, failed: string, job: () => Promise<unknown>): Promise<void> {
  log.info(started);
  try {
    await job();
  } catch (err) {
    log.error({ err }, failed);
  }
}

async function main(): Promise<void> {
  log.info("Scrymarket scraper service starting");

  // Bootstrap: run Scryfall import if DB is empty
  const [{ value: cardCount }] = await db
    .select({ value: count() })
    .from(schema.cards);

  if (Number(cardCount) === 0) {
    log.info("Database is empty — running initial Scryfall import");
    await runScryfallImport();
  } else {
    log.info({ card_count: Number(cardCount) }, "Database has cards — skipping bootstrap");
  }

  const cronOptions = { timezone: CRON_TIMEZONE };

  cron.schedule(CRON_SCRYFALL, () =>
    runLogged("Scryfall cron — running Scryfall import", "Scryfall import failed", runScryfallImport), cronOptions);

  cron.schedule(CRON_STORES, () =>
    runLogged("Stores cron — running store scrapers", "Store scrape failed", runAllStores), cronOptions);

  cron.schedule(CRON_EBAY, () =>
    runLogged("eBay cron — running eBay AU import", "eBay import failed", runEbayImport), cronOptions);

  cron.schedule(CRON_MARKET, async () => {
    // set_card_daily first, and deliberately outside the MARKET_STATS_ENABLED gate:
    // it is the one incremental pass, and the card detail price chart reads it.
    // computeMarketStats() below still self-gates, so the expensive whole-table
    // pass stays paused.
    await runLogged("Market cron — refreshing set_card_daily", "set_card_daily refresh failed", refreshSetCardDaily);
    await runLogged("Market cron — computing market stats", "Market stats computation failed", computeMarketStats);
  }, cronOptions);

  log.info(
    { scryfall: CRON_SCRYFALL, stores: CRON_STORES, ebay: CRON_EBAY, market: CRON_MARKET, tz: CRON_TIMEZONE },
    "Cron jobs scheduled. Service running.",
  );
}

main().catch((err) => {
  log.fatal({ err }, "Fatal startup error");
  process.exit(1);
});
