import { sql } from "./client.js";
import {
  SEARCH_PAGE_SIZE,
  SEARCH_MIN_QUERY_LENGTH,
  SEARCH_CANDIDATE_CAP,
  SEARCH_FUZZY_MIN_SIMILARITY,
} from "../config.js";

// ─── Types ────────────────────────────────────────────────────────────────────

export type CardSearchResult = {
  id: string;
  slug: string | null;
  name: string;
  type_line: string;
  colors: string[];
  printing_count: number;
  /**
   * Cheapest in-stock sell price, read off the denormalised card row. Was
   * cards.scrymarket_price (a median), whose only writer — computeScrymarketPrices()
   * — is behind the paused MARKET_STATS_ENABLED, so every search row rendered
   * "no prices" while the card page showed real ones. This column is maintained by
   * refreshCardPrices() at the end of every store scrape, outside that gate.
   * It is a "from $X" floor, not a market price.
   */
  cheapest_price_aud: string | null;
  trend: "up" | "down" | "neutral" | null;
  image_uri: string | null;
};

/** One page of ranked search results, plus what the UI needs to explain them. */
export type CardSearchPage = {
  results: CardSearchResult[];
  /** Matches found. A floor, not an exact count, when `capped` is true. */
  totalCount: number;
  /** True when the candidate cap bound, so totalCount understates the real total. */
  capped: boolean;
  /**
   * True when the literal pass found nothing and these rows come from the fuzzy
   * fallback — the UI uses it to offer "showing results for …" rather than
   * silently returning cards the user did not type.
   */
  fuzzy: boolean;
};

export type CardRow = {
  id: string;
  slug: string | null;
  name: string;
  mana_cost: string | null;
  type_line: string;
  oracle_text: string | null;
  colors: string[];
};

export type PrintingRow = {
  language?: string;
  id: string;
  set_code: string;
  set_name: string;
  collector_number: string;
  rarity: string;
  is_foil: boolean;
  finish: string;
  border_color: string | null;
  frame_effects: string[];
  image_uri: string | null;
  image_uri_back: string | null;
  scryfall_uri: string;
  usd_price: string | null;
  released_at: string | null;
  flavor_name: string | null;
  store_id: string | null;
  store_name: string | null;
  price_aud: string | null;
  shipping_aud: string | null;
  condition: string | null;
  in_stock: boolean | null;
  store_url: string | null;
};

export type CardMetadata = {
  id: string;
  slug: string | null;
  name: string;
  type_line: string;
  cheapest_price: string | null;
  store_count: number;
  cheapest_store: string | null;
  image_uri: string | null;
};

export type StoreRow = {
  id: string;
  name: string;
  base_url: string;
  logo_url: string | null;
};

export type PrintingWithPrices = {
  /** The printing's own name when it is a reskin (Scryfall's flavor_name). */
  displayName?: string;
  id: string;
  setCode: string;
  setName: string;
  collectorNumber: string;
  rarity: string;
  language?: string;
  isFoil: boolean;
  finish: "nonfoil" | "foil" | "etched";
  borderColor: string | null;
  frameEffects: string[];
  imageUri: string | null;
  imageUriBack: string | null;
  scryfallUri: string;
  usdPrice: string | null;
  releasedAt: string | null;
  prices: {
    storeId: string;
    storeName: string;
    priceAud: string;
    shippingAud: string | null;
    condition: string | null;
    inStock: boolean;
    url: string | null;
  }[];
};

// ─── Queries ──────────────────────────────────────────────────────────────────

export const PAGE_SIZE = SEARCH_PAGE_SIZE;

/**
 * Ranked card search.
 *
 * Two passes, never one query with an OR. Pass 1 is a literal substring match; pass 2
 * is a trigram fuzzy match that runs *only* when pass 1 found nothing. Keeping them
 * separate means the common case stays a single index scan, and a typo-match can never
 * outrank a card the user literally typed.
 *
 * Ranking, cap and paging all live in the same CTE for a reason: the candidate cap has
 * to be applied to an ordered set, or the 2,000 rows kept differ between the request
 * for page 1 and the request for page 2, and infinite scroll silently duplicates and
 * drops cards. Ordering inside the CTE also means the cap keeps the *best* matches.
 *
 * `printings` is never touched before the LIMIT — it is only reached by the join in
 * the final SELECT, which resolves cheapest_printing_id for the 20 rows of one page.
 * Joining it earlier is what used to seq-scan ~148k printings and spill ~20MB to a
 * disk sort to return 20 rows.
 */
async function runSearchPass(
  query: string,
  offset: number,
  mode: "literal" | "fuzzy",
): Promise<{ rows: (CardSearchResult & { total_count: number })[] }> {
  const match =
    mode === "literal"
      ? sql`c.name ILIKE ${"%" + query + "%"}`
      : // `<%` is what the GIN index can answer; the explicit word_similarity floor is
        // what makes the cutoff deterministic instead of dependent on a server GUC.
        sql`${query} <% c.name AND word_similarity(${query}, c.name) >= ${SEARCH_FUZZY_MIN_SIMILARITY}`;

  const rows = await sql<(CardSearchResult & { total_count: number })[]>`
    WITH cand AS MATERIALIZED (
      SELECT
        c.id, c.slug, c.name, c.type_line, c.colors, c.price_trend,
        c.cheapest_price_aud, c.cheapest_printing_id, c.printing_count, c.primary_image_uri,
        CASE
          WHEN lower(c.name) = lower(${query})                            THEN 0
          WHEN lower(c.name) LIKE lower(${query}) || '%'                  THEN 1
          WHEN strpos(' ' || lower(c.name), ' ' || lower(${query})) > 0   THEN 2
          ELSE 3
        END AS tier,
        word_similarity(${query}, c.name) AS sim
      FROM cards c
      WHERE ${match}
      ORDER BY tier, sim DESC, length(c.name), c.name, c.id
      LIMIT ${SEARCH_CANDIDATE_CAP}
    ),
    ranked AS (
      SELECT *, COUNT(*) OVER ()::int AS total_count FROM cand
    ),
    page AS (
      SELECT * FROM ranked
      ORDER BY tier, sim DESC, length(name), name, id
      LIMIT ${PAGE_SIZE} OFFSET ${offset}
    )
    SELECT
      p.id,
      p.slug,
      p.name,
      p.type_line,
      p.colors,
      p.total_count,
      p.printing_count,
      -- The art that actually carries the price, falling back to the card's primary
      -- image when nothing is in stock (or the id is stale between a Scryfall import
      -- and the next refreshCardPrices()). Joined here, against the 20-row page, so
      -- it costs 20 primary-key lookups — the two subqueries this replaced scanned
      -- printings per result row, which is what migration 0017 exists to avoid.
      COALESCE(cheap.image_uri, p.primary_image_uri) AS image_uri,
      p.cheapest_price_aud::text AS cheapest_price_aud,
      p.price_trend AS trend
    FROM page p
    LEFT JOIN printings cheap ON cheap.id = p.cheapest_printing_id
    ORDER BY p.tier, p.sim DESC, length(p.name), p.name, p.id
  `;

  return { rows };
}

/**
 * @param forceFuzzy - page 2+ of a search whose first page already fell through to the
 *   fuzzy pass. The caller has to say so: deciding per-page would let a query with 5
 *   literal matches fall into fuzzy at offset 20 and append junk to real results.
 */
export async function searchCards(
  query: string,
  offset = 0,
  forceFuzzy = false,
): Promise<CardSearchPage> {
  const trimmed = query.trim();
  const empty: CardSearchPage = { results: [], totalCount: 0, capped: false, fuzzy: false };
  if (trimmed.length < SEARCH_MIN_QUERY_LENGTH) return empty;

  if (forceFuzzy) {
    const { rows: fuzzyRows } = await runSearchPass(trimmed, offset, "fuzzy");
    if (fuzzyRows.length === 0) return { ...empty, fuzzy: true };
    const total = fuzzyRows[0]?.total_count ?? 0;
    return {
      results: fuzzyRows.map(({ total_count: _total, ...card }) => card),
      totalCount: total,
      capped: total >= SEARCH_CANDIDATE_CAP,
      fuzzy: true,
    };
  }

  let fuzzy = false;
  let { rows } = await runSearchPass(trimmed, offset, "literal");

  // Only the first page can decide the literal pass found nothing. A later page coming
  // back empty means the caller walked off the end, not that the query needs rescuing.
  if (rows.length === 0 && offset === 0) {
    ({ rows } = await runSearchPass(trimmed, offset, "fuzzy"));
    fuzzy = rows.length > 0;
  }

  if (rows.length === 0) return { ...empty, fuzzy };

  const totalCount = rows[0]?.total_count ?? 0;
  return {
    results: rows.map(({ total_count: _total, ...card }) => card),
    totalCount,
    capped: totalCount >= SEARCH_CANDIDATE_CAP,
    fuzzy,
  };
}

export async function getCardTrend(cardId: string): Promise<"up" | "down" | "neutral" | null> {
  const rows = await sql<{ trend: string | null }[]>`
    SELECT price_trend AS trend FROM cards WHERE id = ${cardId}
  `;
  return (rows[0]?.trend ?? null) as "up" | "down" | "neutral" | null;
}

export async function getCard(slug: string): Promise<CardRow | null> {
  const rows = await sql<CardRow[]>`
    SELECT id, slug, name, mana_cost, type_line, oracle_text, colors
    FROM cards
    WHERE slug = ${slug} OR id = ${slug}
  `;
  return rows[0] ?? null;
}

export async function getCardMetadata(slug: string): Promise<CardMetadata | null> {
  const rows = await sql<CardMetadata[]>`
    SELECT
      c.id,
      c.slug,
      c.name,
      c.type_line,
      (
        SELECT MIN(sp.price_aud::numeric)::text
        FROM card_listings sp
        WHERE sp.card_id = c.id AND sp.in_stock = true AND sp.price_type = 'sell'
      ) AS cheapest_price,
      (
        SELECT COUNT(DISTINCT sp.store_id)::int
        FROM card_listings sp
        WHERE sp.card_id = c.id AND sp.in_stock = true AND sp.price_type = 'sell'
      ) AS store_count,
      (
        SELECT s.name
        FROM card_listings sp
        JOIN stores s ON s.id = sp.store_id
        WHERE sp.card_id = c.id AND sp.in_stock = true AND sp.price_type = 'sell'
        ORDER BY sp.price_aud::numeric ASC
        LIMIT 1
      ) AS cheapest_store,
      (
        SELECT p.image_uri
        FROM printings p
        WHERE p.card_id = c.id AND p.is_foil = false AND p.image_uri IS NOT NULL
        ORDER BY p.released_at DESC
        LIMIT 1
      ) AS image_uri
    FROM cards c
    WHERE c.slug = ${slug} OR c.id = ${slug}
  `;
  return rows[0] ?? null;
}

export async function getStores(): Promise<StoreRow[]> {
  return sql<StoreRow[]>`
    SELECT id, name, base_url, logo_url
    FROM stores
    WHERE scraper_enabled = true
    ORDER BY
      CASE WHEN id = 'ebay_au' THEN 1 ELSE 0 END,
      name
  `;
}

/**
 * Cards with at least one in-stock sell listing somewhere — what the landing page shows
 * as "cards available". refreshCardPrices() nulls cheapest_price_aud for a card no store
 * stocks, so the predicate is the availability test, and cards_cheapest_price_idx is a
 * partial index on exactly this, keeping it an index-only count rather than a table scan.
 */
export async function getAvailableCardCount(): Promise<number> {
  const [row] = await sql<{ count: number }[]>`
    SELECT COUNT(*)::int AS count
    FROM cards
    WHERE cheapest_price_aud IS NOT NULL
  `;
  return row?.count ?? 0;
}

export async function getCardSlugsForSitemap(): Promise<{ slug: string; updated_at: Date }[]> {
  return sql<{ slug: string; updated_at: Date }[]>`
    SELECT slug, updated_at
    FROM cards
    WHERE slug IS NOT NULL
    ORDER BY name
  `;
}

export async function getPrintingsWithPrices(
  cardId: string
): Promise<PrintingWithPrices[]> {
  const rows = await sql<PrintingRow[]>`
    SELECT
      p.id,
      p.set_code,
      p.set_name,
      p.collector_number,
      p.flavor_name,
      p.rarity,
      p.language,
      p.is_foil,
      p.finish,
      p.border_color,
      p.frame_effects,
      p.image_uri,
      p.image_uri_back,
      p.scryfall_uri,
      p.usd_price,
      p.released_at::text AS released_at,
      sp.store_id,
      s.name AS store_name,
      sp.price_aud,
      sp.shipping_aud,
      sp.condition,
      sp.in_stock,
      sp.url AS store_url
    FROM printings p
    LEFT JOIN card_listings sp
      ON sp.card_id = p.card_id AND sp.printing_id = p.id AND sp.price_type = 'sell'
    LEFT JOIN stores s ON s.id = sp.store_id
    WHERE p.card_id = ${cardId}
    ORDER BY p.set_name, p.is_foil, sp.price_aud
  `;

  const map = new Map<string, PrintingWithPrices>();
  for (const row of rows) {
    if (!map.has(row.id)) {
      map.set(row.id, {
        id: row.id,
        setCode: row.set_code,
        setName: row.set_name,
        collectorNumber: row.collector_number,
        displayName: row.flavor_name ?? undefined,
        rarity: row.rarity,
        language: row.language ?? "en",
        isFoil: row.is_foil,
        finish: (row.finish as "nonfoil" | "foil" | "etched") ?? (row.is_foil ? "foil" : "nonfoil"),
        borderColor: row.border_color ?? null,
        frameEffects: row.frame_effects ?? [],
        imageUri: row.image_uri,
        imageUriBack: row.image_uri_back,
        scryfallUri: row.scryfall_uri,
        usdPrice: row.usd_price,
        releasedAt: row.released_at,
        prices: [],
      });
    }
    if (row.store_id && row.store_name && row.price_aud) {
      map.get(row.id)!.prices.push({
        storeId: row.store_id,
        storeName: row.store_name,
        priceAud: row.price_aud,
        shippingAud: row.shipping_aud ?? null,
        condition: row.condition,
        inStock: row.in_stock ?? false,
        url: row.store_url,
      });
    }
  }
  return Array.from(map.values());
}

/**
 * Demand log for the demand-gap report: the query and its top card (null when nothing
 * matched). Fire-and-forget — a failed insert must never fail the search.
 */
export function logCardSearch(query: string, cardId: string | null): void {
  sql`INSERT INTO card_searches (query, card_id) VALUES (${query}, ${cardId})`.execute().catch(() => {});
}
