// The rows one scraped listing becomes: its current price, its daily history
// snapshot, or an unmatched record. Shared by the store scrapers (run-all.ts)
// and the eBay import, so a ScrapedCard maps to the same columns from both.

import type { ScrapedCard } from "@mtg-au/shared";
import type { schema } from "./db.js";

export function buildPriceRow(
  storeId: string,
  card: ScrapedCard,
  printingId: string,
): typeof schema.storePrices.$inferInsert {
  return {
    printingId,
    storeId,
    priceAud: card.price,
    shippingAud: card.shippingCost ?? null,
    priceType: card.priceType,
    condition: card.condition,
    inStock: card.inStock,
    url: card.sourceUrl,
    variantId: card.variantId ?? null,
    stockQty: card.stockQty ?? null,
  };
}

export function buildHistoryRow(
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

export function buildUnmatchedRow(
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
