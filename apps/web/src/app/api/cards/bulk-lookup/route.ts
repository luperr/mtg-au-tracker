import { NextRequest, NextResponse } from "next/server";
import sql from "@/lib/db";
import { withApiGuard } from "@/lib/api-helpers";
import { createRateLimiter } from "@/lib/rate-limit";
import { MAX_BULK_CARDS, MAX_CARD_QTY, RATE_LIMIT_BULK_LOOKUP_PER_MINUTE } from "@/lib/config";

const checkRateLimit = createRateLimiter(RATE_LIMIT_BULK_LOOKUP_PER_MINUTE, 60 * 1000);

// ── Types ─────────────────────────────────────────────────────────────────────

/** Structured card input — set+collector gives an exact Scryfall printing match */
export type BulkLookupInput = {
  name: string;
  setCode?: string;       // e.g. "drc"
  collectorNumber?: string; // e.g. "144"
  qty?: number;           // for display; buy list adds one item per line
};

export type BulkLookupResult = {
  inputName: string;
  qty: number;
  cardId: string | null;
  cardSlug: string | null;
  cardName: string | null;
  imageUri: string | null;
  cheapest: {
    printingId: string;
    setName: string;
    setCode: string;
    rarity: string;
    isFoil: boolean;
    storeId: string;
    storeName: string;
    priceAud: number;
    shippingAud: number | null;
    condition: string | null;
    url: string | null;
  } | null;
};

// ── Shared result row shape from DB ──────────────────────────────────────────

type ResultRow = {
  card_id: string;
  card_slug: string | null;
  card_name: string;
  image_uri: string | null;
  printing_id: string;
  set_name: string;
  set_code: string;
  rarity: string;
  is_foil: boolean;
  store_id: string;
  store_name: string;
  price_aud: string;
  shipping_aud: string | null;
  condition: string | null;
  url: string | null;
};

function rowToResult(inputName: string, qty: number, row: ResultRow): BulkLookupResult {
  return {
    inputName,
    qty,
    cardId: row.card_id,
    cardSlug: row.card_slug,
    cardName: row.card_name,
    imageUri: row.image_uri,
    cheapest: {
      printingId: row.printing_id,
      setName: row.set_name,
      setCode: row.set_code,
      rarity: row.rarity,
      isFoil: row.is_foil,
      storeId: row.store_id,
      storeName: row.store_name,
      priceAud: parseFloat(row.price_aud),
      shippingAud: row.shipping_aud ? parseFloat(row.shipping_aud) : null,
      condition: row.condition,
      url: row.url,
    },
  };
}

// ── Lookup helpers ────────────────────────────────────────────────────────────

/**
 * The cheapest in-stock sell listing of one printing (set code + collector number)
 * or of any printing of a card name, or null. Set codes are stored lowercase
 * (Scryfall's), so the column is compared directly to keep printings_set_code_idx
 * usable. The image is the card's denormalised primary_image_uri, the art search shows.
 */
async function cheapestListing(
  by: { setCode: string; collectorNumber: string } | { name: string },
): Promise<ResultRow | null> {
  const where = "name" in by
    ? sql`c.name ILIKE ${by.name}`
    : sql`p.set_code = ${by.setCode.toLowerCase()} AND p.collector_number = ${by.collectorNumber}`;
  const rows = await sql<ResultRow[]>`
    SELECT
      c.id AS card_id,
      c.slug AS card_slug,
      c.name AS card_name,
      c.primary_image_uri AS image_uri,
      p.id AS printing_id,
      p.set_name,
      p.set_code,
      p.rarity,
      p.is_foil,
      s.id AS store_id,
      s.name AS store_name,
      sp.price_aud,
      sp.shipping_aud,
      sp.condition,
      sp.url
    FROM printings p
    JOIN cards c ON c.id = p.card_id
    JOIN card_listings sp ON sp.card_id = p.card_id AND sp.printing_id = p.id
      AND sp.in_stock = true
      AND sp.price_type = 'sell'
    JOIN stores s ON s.id = sp.store_id
    WHERE ${where}
    ORDER BY sp.price_aud::numeric ASC
    LIMIT 1
  `;
  return rows[0] ?? null;
}

/** The specific printing, falling back to the cheapest of the same name when it has no price. */
async function lookupBySetCollector(
  inputName: string,
  qty: number,
  setCode: string,
  collectorNumber: string
): Promise<BulkLookupResult> {
  const row = await cheapestListing({ setCode, collectorNumber });
  return row ? rowToResult(inputName, qty, row) : lookupByName(inputName, qty);
}

/** Name match (ILIKE) — when no set/collector is given, or as the fallback above. */
async function lookupByName(inputName: string, qty: number): Promise<BulkLookupResult> {
  const row = await cheapestListing({ name: inputName.trim() });
  if (row) return rowToResult(inputName, qty, row);
  return { inputName, qty, cardId: null, cardSlug: null, cardName: null, imageUri: null, cheapest: null };
}

// ── Route handler ─────────────────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  return withApiGuard(request, checkRateLimit, "bulk-lookup", async (request) => {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const b = body as Record<string, unknown>;
    if (!Array.isArray(b.cards)) {
      return NextResponse.json({ error: "Expected { cards: BulkLookupInput[] }" }, { status: 400 });
    }
    const cards = (b.cards as BulkLookupInput[]).slice(0, MAX_BULK_CARDS);

    if (cards.length === 0) {
      return NextResponse.json({ results: [] });
    }

    const results: BulkLookupResult[] = await Promise.all(
      cards.map((card) => {
        const qty = Math.max(1, Math.min(card.qty ?? 1, MAX_CARD_QTY));
        if (card.setCode && card.collectorNumber) {
          return lookupBySetCollector(card.name, qty, card.setCode, card.collectorNumber);
        }
        return lookupByName(card.name, qty);
      })
    );
    return NextResponse.json({ results });
  });
}
