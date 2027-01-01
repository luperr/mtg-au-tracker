import { sql } from "../db/client.js";
import { logger } from "../utils.js";
import { MAX_SEARCH_OFFSET, SEARCH_MIN_QUERY_LENGTH, SEARCH_FUZZY_MIN_SIMILARITY } from "../config.js";
import { DEFAULT_TREATMENT, FACET_KEYS, priceFilterApplies, type FacetKey, type SearchState, type SearchView } from "./params.js";
import { SEARCH_V2_PAGE_SIZE, type Facets, type SearchTile, type SearchV2Result, type UnlistedCard } from "./types.js";

/**
 * v2 search — listing-grained, with filters, facets and three view modes.
 *
 * Unlike searchCards(), this reads listings live, from card_listings: store_prices
 * in card order (market/card-listings.ts), so one card's listings are a few
 * contiguous pages rather than one seek each on the ~40 IOPS disks. What keeps it
 * bounded is the name query: it is mandatory, and it is resolved against the trigram
 * indexes on cards.name and printings.flavor_name and capped *before* any join, so the listings read are only
 * those of at most SEARCH_V2_CARD_CAP cards, reached through
 * card_listings_card_printing_idx. Filter-only browsing (no q) would scan the whole
 * table and is deliberately not supported until it has been measured.
 *
 * One statement returns tiles and facets together so that listing set is read once:
 * `listings` is MATERIALIZED and every later CTE — the filtered tiles and each facet
 * group — reads it from memory.
 */

/**
 * Most cards whose listings we consider. Lower than SEARCH_CANDIDATE_CAP because
 * each card here fans out to all its printings' listings, not one row. Ranked like
 * searchCards() so the cap keeps the best name matches.
 */
export const SEARCH_V2_CARD_CAP = 500;

type Fragment = ReturnType<typeof sql>;

/** A v2 search slower than this logs at warn. */
const SLOW_SEARCH_MS = 2000;

/**
 * listings column each facet filters and groups on, the column that labels it, and a
 * value never offered as an option (the default treatment — see DEFAULT_TREATMENT).
 */
const FACET_COLUMNS: Record<FacetKey, { value: string; label: string; omit?: string }> = {
  store: { value: "store_id", label: "store_name" },
  set: { value: "set_code", label: "set_name" },
  condition: { value: "condition_key", label: "condition_key" },
  finish: { value: "finish", label: "finish" },
  treatment: { value: "treatment", label: "treatment", omit: DEFAULT_TREATMENT },
};

/** What one tile is, per view. */
const GROUP_KEY: Record<SearchView, string> = {
  card: "card_id",
  printing: "printing_id",
  listings: "listing_id",
};

function emptyFacets(): Facets {
  return Object.fromEntries(FACET_KEYS.map((k) => [k, []])) as unknown as Facets;
}

/**
 * Escape LIKE metacharacters so a query is matched literally. Unescaped, `_` matches
 * any character and `%%%` matches every card — the cap bounds it, but it still costs
 * the full 500-card read for a nonsense query.
 */
export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => "\\" + c);
}

/**
 * The price range, whatever the view. Every facet count respects it — it isn't a
 * facet, so there is no "all filters except its own" for it.
 */
function priceRange({ price: { min, max } }: SearchState) {
  return sql`${min === null ? sql`TRUE` : sql`price >= ${min}`} AND ${max === null ? sql`TRUE` : sql`price <= ${max}`}`;
}

/** AND of every facet filter, optionally leaving one facet's own filter out. Price is separate. */
function facetPredicate(state: SearchState, except?: FacetKey) {
  return FACET_KEYS.filter((k) => k !== except && state.filters[k].length > 0).reduce(
    (acc, k) => sql`${acc} AND ${sql(FACET_COLUMNS[k].value)} = ANY(${state.filters[k]})`,
    sql`TRUE`,
  );
}

/** Every active filter, price included — what a tile has to pass. */
function filterPredicate(state: SearchState, except?: FacetKey) {
  return sql`${facetPredicate(state, except)} AND ${priceFilterApplies(state) ? priceRange(state) : sql`TRUE`}`;
}

/**
 * Tile order. Every variant ends on the group key so ties can't reorder between
 * page requests; before that, price → store → condition as the spec'd tiebreaks.
 */
function orderBy(state: SearchState) {
  const tail = sql`store_id, condition_rank, group_key`;
  switch (state.sort) {
    case "price_desc": return sql`price DESC, ${tail}`;
    case "name":       return sql`COALESCE(flavor_name, name), price, ${tail}`;
    case "set":        return sql`released_at DESC, set_code, collector_number, price, ${tail}`;
    default:           return sql`price, ${tail}`;
  }
}

export async function searchListings(state: SearchState): Promise<SearchV2Result> {
  const empty: SearchV2Result = {
    tiles: [], counts: { card: 0, printing: 0, listings: 0 },
    capped: false, fuzzy: false, topCardId: null, facets: emptyFacets(),
    unlisted: [], unlistedCount: 0,
  };
  if (state.q.length < SEARCH_MIN_QUERY_LENGTH) return empty;

  const offset = Math.min((state.page - 1) * SEARCH_V2_PAGE_SIZE, MAX_SEARCH_OFFSET);
  const groupKey = sql(GROUP_KEY[state.view]);
  const q = state.q;

  // Same ranking as searchCards(), so the cap keeps the best name matches.
  // The name that matched: one printed on a reskin, or the card's own.
  const hit = sql`COALESCE(c.matched_flavor, c.name)`;
  const nameRank = sql`
    CASE
      WHEN lower(${hit}) = lower(${q})                          THEN 0
      WHEN lower(${hit}) LIKE lower(${escapeLike(q)}) || '%'    THEN 1
      WHEN strpos(' ' || lower(${hit}), ' ' || lower(${q})) > 0 THEN 2
      ELSE 3
    END,
    word_similarity(${q}, ${hit}) DESC, length(${hit}), c.name, c.id`;

  /**
   * One candidate pass: cards whose name matches, then cards reached only through a reskin's
   * printed name ("Godzilla" → Zilortha). Two indexed scans rather than one OR across both
   * tables, which neither trigram index could serve.
   */
  const candidates = (matches: (column: Fragment) => Fragment, guard: Fragment) => sql`
      SELECT c.id, c.slug, c.name, c.matched_flavor, row_number() OVER (ORDER BY ${nameRank}) AS rnk
      FROM (
        SELECT c.id, c.slug, c.name, NULL::text AS matched_flavor
        FROM cards c
        WHERE ${matches(sql`c.name`)}
        UNION ALL
        SELECT c.id, c.slug, c.name, r.flavor_name
        FROM (
          SELECT DISTINCT ON (p.card_id) p.card_id, p.flavor_name
          FROM printings p
          WHERE p.flavor_name IS NOT NULL AND ${matches(sql`p.flavor_name`)}
          ORDER BY p.card_id, word_similarity(${q}, p.flavor_name) DESC, p.flavor_name
        ) r
        JOIN cards c ON c.id = r.card_id
        WHERE NOT (${matches(sql`c.name`)})
      ) c
      WHERE ${guard}
      ORDER BY ${nameRank}
      LIMIT ${SEARCH_V2_CARD_CAP + 1}`;
  const literal = candidates((column) => sql`${column} ILIKE ${"%" + escapeLike(q) + "%"}`, sql`TRUE`);
  const similar = candidates(
    (column) => sql`${q} <% ${column} AND word_similarity(${q}, ${column}) >= ${SEARCH_FUZZY_MIN_SIMILARITY}`,
    sql`NOT EXISTS (SELECT 1 FROM lit)`,
  );

  // count(*) in listings view: each listing is its own tile, so DISTINCT is wasted work.
  const tileCount = state.view === "listings" ? sql`count(*)` : sql`count(DISTINCT ${groupKey})`;

  const facetQueries = FACET_KEYS.map((k) => sql`
    SELECT ${k}::text AS facet, ${sql(FACET_COLUMNS[k].value)}::text AS value,
           max(${sql(FACET_COLUMNS[k].label)})::text AS label, ${tileCount}::int AS count
    FROM listings
    WHERE ${filterPredicate(state, k)}
      ${FACET_COLUMNS[k].omit ? sql`AND ${sql(FACET_COLUMNS[k].value)} <> ${FACET_COLUMNS[k].omit}` : sql``}
    GROUP BY 2
  `);
  const facetUnion = facetQueries.slice(1).reduce((acc, f) => sql`${acc} UNION ALL ${f}`, facetQueries[0]);

  // "+N more stores from $X" only means something when a tile groups several listings.
  const others = state.view === "listings"
    ? sql`NULL::int AS other_stores, NULL::numeric AS other_min`
    : sql`
        (SELECT count(DISTINCT f.store_id) FROM filtered f
          WHERE f.${groupKey} = pg.group_key AND f.store_id <> pg.store_id)::int AS other_stores,
        (SELECT min(f.price) FROM filtered f
          WHERE f.${groupKey} = pg.group_key AND f.store_id <> pg.store_id) AS other_min`;

  const started = performance.now();
  const [row] = await sql<{
    tiles: SearchTile[] | null;
    facets: { facet: FacetKey; value: string; label: string; count: number }[] | null;
    counts: SearchV2Result["counts"];
    unlisted: UnlistedCard[] | null;
    unlisted_count: number;
    cand_count: number;
    fuzzy: boolean;
    top_card_id: string | null;
  }[]>`
    -- Two candidate passes, as in searchCards(): a literal substring match, and a
    -- trigram fuzzy match that only runs when the literal pass found no card at all.
    -- The NOT EXISTS is uncorrelated, so Postgres evaluates it once as a one-time
    -- filter and skips the fuzzy scan entirely whenever lit has rows. Deciding on
    -- *cards* rather than on this page's tiles keeps every page and every filter
    -- combination of one query in the same mode.
    WITH lit AS MATERIALIZED (${literal}),
    fz AS MATERIALIZED (${similar}),
    cand AS (
      SELECT * FROM lit UNION ALL SELECT * FROM fz
    ),
    listings AS MATERIALIZED (
      SELECT
        sp.id::text AS listing_id,
        c.id AS card_id, c.slug, c.name, c.matched_flavor, p.flavor_name,
        p.id AS printing_id, p.set_code, p.set_name, p.collector_number, p.rarity,
        p.is_foil, p.finish, p.treatment, p.border_color, p.frame_effects, p.image_uri, p.released_at,
        sp.price_aud::numeric AS price, sp.shipping_aud, sp.condition, sp.url,
        sp.store_id, s.name AS store_name,
        -- Unnormalised and missing conditions share one bucket, so the facet has a
        -- value to filter on instead of NULL (which = ANY can never match).
        CASE WHEN sp.condition IN ('NM','LP','MP','HP','DMG') THEN sp.condition ELSE 'unknown' END AS condition_key,
        CASE sp.condition WHEN 'NM' THEN 0 WHEN 'LP' THEN 1 WHEN 'MP' THEN 2 WHEN 'HP' THEN 3 WHEN 'DMG' THEN 4 ELSE 5 END AS condition_rank
      FROM cand c
      JOIN printings p ON p.card_id = c.id
      -- In stock only: an out-of-stock listing is a price nobody can pay. A stock
      -- filter can come back once stores expose quantities rather than a flag.
      JOIN card_listings sp ON sp.card_id = p.card_id AND sp.printing_id = p.id AND sp.price_type = 'sell' AND sp.in_stock
      JOIN stores s ON s.id = sp.store_id
      WHERE c.rnk <= ${SEARCH_V2_CARD_CAP}
    ),
    filtered AS (
      SELECT *, ${groupKey} AS group_key FROM listings WHERE ${filterPredicate(state)}
    ),
    winners AS (
      SELECT DISTINCT ON (group_key) *
      FROM filtered
      -- Searched by a printed name, a card shows the printing that carries it if one is in
      -- stock ("Godzilla" should show Godzilla); otherwise its cheapest listing.
      ORDER BY group_key, (flavor_name = matched_flavor) IS TRUE DESC, price, store_id, condition_rank, listing_id
    ),
    pg AS (
      SELECT *, row_number() OVER (ORDER BY ${orderBy(state)}) AS ord
      FROM winners
      ORDER BY ord
      LIMIT ${SEARCH_V2_PAGE_SIZE} OFFSET ${offset}
    ),
    tiles AS (
      SELECT pg.*, ${others} FROM pg
    ),
    -- Matched cards with nothing in stock — mostly sets still in preview, which are in
    -- the DB weeks before any store lists them. Filters don't apply: they describe
    -- listings, and these have none.
    unlisted AS MATERIALIZED (
      SELECT c.id, c.slug, c.name, c.matched_flavor, c.rnk
      FROM cand c
      WHERE c.rnk <= ${SEARCH_V2_CARD_CAP}
        AND NOT EXISTS (SELECT 1 FROM listings l WHERE l.card_id = c.id)
    ),
    unlisted_page AS (
      SELECT u.*, np.flavor_name, np.set_code, np.set_name, np.rarity, np.image_uri, np.released_at
      FROM (SELECT * FROM unlisted ORDER BY rnk LIMIT ${SEARCH_V2_PAGE_SIZE}) u
      -- Newest printing: for an upcoming card, the set it's about to release in.
      LEFT JOIN LATERAL (
        SELECT p.flavor_name, p.set_code, p.set_name, p.rarity, p.image_uri, p.released_at
        FROM printings p
        WHERE p.card_id = u.id
        ORDER BY p.released_at DESC, p.is_foil, p.id
        LIMIT 1
      ) np ON TRUE
    )
    SELECT
      (SELECT json_agg(json_build_object(
          'key', group_key, 'card_id', card_id, 'slug', slug, 'name', name,
          'flavor_name', flavor_name, 'matched_flavor', matched_flavor,
          'printing_id', printing_id, 'set_code', set_code, 'set_name', set_name,
          'collector_number', collector_number, 'rarity', rarity, 'is_foil', is_foil,
          'finish', finish, 'treatment', treatment, 'border_color', border_color,
          'frame_effects', frame_effects, 'image_uri', image_uri, 'price', price,
          'shipping_aud', shipping_aud, 'condition', condition,
          'url', url, 'store_id', store_id, 'store_name', store_name,
          'other_stores', other_stores, 'other_min', other_min
        ) ORDER BY ord) FROM tiles) AS tiles,
      (SELECT json_agg(f ORDER BY f.facet, f.count DESC, f.label) FROM (${facetUnion}) f) AS facets,
      -- Tile counts for every view, so the view tabs can show what each would give.
      -- One pass: price only applies outside card view, so it's a FILTER on the others.
      (SELECT json_build_object(
          'card', count(DISTINCT card_id),
          'printing', count(DISTINCT printing_id) FILTER (WHERE ${priceRange(state)}),
          'listings', count(*) FILTER (WHERE ${priceRange(state)})
        ) FROM listings WHERE ${facetPredicate(state)}) AS counts,
      (SELECT json_agg(json_build_object(
          'card_id', id, 'slug', slug, 'name', name,
          'flavor_name', flavor_name, 'matched_flavor', matched_flavor, 'set_code', set_code, 'set_name', set_name,
          'rarity', rarity, 'image_uri', image_uri, 'released_at', released_at,
          -- Sydney's date, not the server's: a set releases on the AU calendar day.
          'upcoming', released_at > (now() AT TIME ZONE 'Australia/Sydney')::date
        ) ORDER BY rnk) FROM unlisted_page) AS unlisted,
      (SELECT count(*)::int FROM unlisted) AS unlisted_count,
      (SELECT count(*)::int FROM cand) AS cand_count,
      EXISTS (SELECT 1 FROM fz) AS fuzzy,
      (SELECT id FROM cand ORDER BY rnk LIMIT 1) AS top_card_id
  `;

  // Latency per query — v2 reads listings live (card_listings),
  // which the old search's denormalised columns avoid. Grafana: component="search-v2".
  const ms = Math.round(performance.now() - started);
  const log = { component: "search-v2", q: state.q, view: state.view, page: state.page, ms, cards: row?.cand_count ?? 0, fuzzy: row?.fuzzy ?? false };
  if (ms > SLOW_SEARCH_MS) logger.warn(log, "slow v2 search");
  else logger.info(log, "v2 search");

  const facets = emptyFacets();
  for (const f of row?.facets ?? []) facets[f.facet].push({ value: f.value, label: f.label, count: f.count });

  return {
    // json numerics arrive as JS numbers already; Number() covers a driver that sends strings.
    tiles: (row?.tiles ?? []).map((t) => ({
      ...t,
      price: Number(t.price),
      other_min: t.other_min === null ? null : Number(t.other_min),
    })),
    counts: row?.counts ?? empty.counts,
    capped: (row?.cand_count ?? 0) > SEARCH_V2_CARD_CAP,
    fuzzy: row?.fuzzy ?? false,
    topCardId: row?.top_card_id ?? null,
    facets,
    unlisted: row?.unlisted ?? [],
    unlistedCount: row?.unlisted_count ?? 0,
  };
}
