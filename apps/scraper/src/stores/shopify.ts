/**
 * Generic Shopify scraper for Australian MTG stores.
 *
 * Any store running Shopify can be added by creating a registry entry with a
 * `shopify` block in stores.config.ts — no scraper code changes needed.
 *
 * Drives 38 AU stores — see shopifyStores() in stores.config.ts for the live list.
 *
 * Strategy:
 *   Cursor-walk the Storefront GraphQL API — see shopify-graphql.ts for why
 *   products.json can no longer be used. `scrapeAll()` picks the most precise
 *   source a store's catalogue size allows, falling back only when Shopify's own
 *   25,000-item pagination limit says it must. Each product arrives in the same
 *   shape the REST endpoint returned:
 *     - title: The card name (may include set in parentheses or after a dash)
 *     - tags: Array of strings — may include set names, colours, etc.
 *     - options: Named option axes (Condition, Finish / Foil, etc.)
 *     - variants: One per condition+foil combo — each has price + stock status
 *
 * Parsing strategy:
 *   Title parsing is dialect-specific — see title-parsers/. `mapProduct()` picks
 *   a parser based on `config.titleFormat` (default: standard.ts's SKU + title
 *   fallback chain), then builds ScrapedCard variants from the parsed result:
 *     - Condition + foil: read from variant option values (option1/option2 keyed by
 *       option axis name). Falls back to splitting variant.title on " / ".
 *     - Stock: variant.available (no counts: they need an inventory scope).
 *     - Only NM variants are emitted.
 */

import { type ScrapedCard, normaliseCondition, extractTreatment } from "@mtg-au/shared";
import { BaseScraper } from "./base-scraper.js";
import type { ShopifyStoreConfig } from "./stores.config.js";
import type { ShopifyOption, ShopifyProduct, ShopifyVariant, DialectTitleResult } from "./shopify-types.js";
import {
  COLLECTION_QUERY,
  PRODUCTS_QUERY,
  PRODUCT_TYPE_QUERY,
  GRAPHQL_PAGE_SIZE,
  GRAPHQL_VARIANT_LIMIT,
  PAGINATION_LIMIT,
  PaginationLimitError,
  buildProductQuery,
  dominantProductType,
  parseCollectionPage,
  parseProductsPage,
  storefrontUrl,
  type CollectionResponse,
  type GraphQLProductsPage,
  type ProductTypeResponse,
  type StorefrontResponse,
} from "./shopify-graphql.js";
import { parseSkuData } from "./sku-parser.js";
import { parseStandardTitle } from "./title-parsers/standard.js";
import { parseAllInTitleFormat } from "./title-parsers/all-in-title.js";
import { parseDotSeparatedTitle } from "./title-parsers/dot-separated.js";
import { parseFlagPrefixTitle } from "./title-parsers/flag-prefix.js";
import { parseSetSlashCollectorTitle } from "./title-parsers/set-slash-collector.js";
import { logger } from "../lib/logger.js";
import { ART_CARD } from "../matching/card-matcher.js";
import { OTHER_LANGUAGE, unpadCollector } from "../lib/utils.js";

// Gameology encodes foil in tags: "Printing_Non-Foil" or "Printing_Foil".
// Mega Games (and others) use plain "Foil" / "Non-Foil" tags.
//
// TODO(future-store): plain "Foil" tag is safe here only because every store that
// uses it (Good Games, Ronin, Plenty of Games) also has Format A SKUs, so skuFoil
// is always non-null and tagFoil is never reached in the ?? chain.  If a future
// store has (a) no/null-foil SKU AND (b) uses "Foil" as a catalog-wide tag (not
// a per-product indicator), it will be mis-classified.  Such a store sets
// `ignoreFoilTags` (Arcane Alfred tags a product "Foil" if any variant is).
function extractFoilFromTags(tags: string[]): boolean | null {
  for (const tag of tags) {
    const lower = tag.toLowerCase();
    if (lower === "printing_non-foil" || lower === "printing_nonfoil" || lower === "non-foil" || lower === "nonfoil") return false;
    if (lower === "printing_foil" || lower === "foil") return true;
  }
  return null;
}

// ── Variant option parsing ────────────────────────────────────────────────────
// Map option axes by name to find which optionN slot holds Condition / Foil.
// Falls back to splitting variant.title on " / " if no named axes match.

interface ParsedVariant {
  condition: string;
  isFoil: boolean;
  finish: "nonfoil" | "foil" | "etched";
}

const FOIL_KEYWORDS = ["foil", "etched", "galaxy foil", "gilded foil", "surge foil", "rainbow foil", "textured foil"];
const NON_FOIL_KEYWORDS = ["non-foil", "nonfoil", "non foil", "regular"];
const FINISH_ONLY_TITLES = new Set([...FOIL_KEYWORDS, ...NON_FOIL_KEYWORDS]);
const CONDITION_AXES = ["condition", "conditions"];
const FOIL_AXES = ["finish", "foil", "treatment", "printing"];

function parseVariant(variant: ShopifyVariant, options: ShopifyOption[]): ParsedVariant {
  // Build a name→optionN value map for this variant
  const optionValues: Record<string, string> = {};
  const slots: Array<string | null> = [variant.option1, variant.option2, variant.option3];
  for (let i = 0; i < options.length; i++) {
    const axisName = options[i].name.toLowerCase();
    const value = slots[i];
    if (value) optionValues[axisName] = value;
  }

  // Find condition from recognised axis names
  let conditionRaw = "";
  for (const axis of CONDITION_AXES) {
    if (optionValues[axis]) {
      conditionRaw = optionValues[axis];
      break;
    }
  }

  // Find foil status from recognised axis names
  let foilRaw = "";
  for (const axis of FOIL_AXES) {
    if (optionValues[axis]) {
      foilRaw = optionValues[axis].toLowerCase();
      break;
    }
  }

  // If no named axes matched (e.g. only axis is "Title"), try splitting variant.title.
  // Shopify's own "Default Title" / "Default" means a single-variant product with no
  // condition options — treat it as NM non-foil (condition is implied by the listing).
  if (!conditionRaw && !foilRaw) {
    if (variant.title === "Default Title" || variant.title === "Default") {
      return { condition: "NM", isFoil: false, finish: "nonfoil" };
    }
    const parts = variant.title.split(/\s*\/\s*/);
    // A lone finish with no condition ("Non-Foil", "Foil", "Surge Foil") is a store
    // that lists only NM and varies by finish alone — The Games District since
    // Dec 2026. Read as a condition it matches nothing, and every variant is dropped
    // as not-NM. Exact match only, so "Lightly Played Foil" still isn't taken as NM.
    if (parts.length === 1 && FINISH_ONLY_TITLES.has(parts[0].toLowerCase())) {
      foilRaw = parts[0].toLowerCase();
    } else {
      if (parts.length >= 1) conditionRaw = parts[0];
      if (parts.length >= 2) foilRaw = parts[1].toLowerCase();
    }
  }

  // Some stores encode foil in the condition string: "Near Mint Foil"
  // Strip the foil suffix and treat as isFoil=true
  const foilSuffix = /\s+(?:-\s+)?foil$/i; // "Near Mint Foil", "Near Mint - Foil"
  let foilFromCondition = false;
  if (foilSuffix.test(conditionRaw)) {
    conditionRaw = conditionRaw.replace(foilSuffix, "").trim();
    foilFromCondition = true;
  }

  // If still nothing, default to NM non-foil and let downstream matching handle it
  const condition = conditionRaw ? normaliseCondition(conditionRaw) : "NM";
  const isFoil = foilFromCondition || (foilRaw
    ? FOIL_KEYWORDS.some((k) => foilRaw.includes(k)) && !NON_FOIL_KEYWORDS.some((k) => foilRaw.includes(k))
    : false);
  const finish: "nonfoil" | "foil" | "etched" =
    isFoil && foilRaw.includes("etched") ? "etched" : isFoil ? "foil" : "nonfoil";

  return { condition, isFoil, finish };
}

/** The variant id a cart permalink takes (`/cart/<id>:<qty>`); null if the global id didn't parse. */
function variantIdOf(variant: ShopifyVariant): number | null {
  return variant.id > 0 ? variant.id : null;
}

// Tokens, emblems, and double-faced tokens are not in our printings DB.
// Note: we do NOT reject on "//" — DFC cards (e.g. "Delver of Secrets // Insectile Aberration")
// legitimately contain "//" in their title. Double-faced tokens are caught by the \btoken\b check.
export function isTokenOrEmblem(product: ShopifyProduct): boolean {
  const lower = product.title.toLowerCase();
  if (/\btoken\b/.test(lower)) return true;
  if (/\bemblem\b/.test(lower)) return true;
  // "Token" alone, or a full type line ("Token Creature — Beast", "Emblem — Ajani").
  if (/^(token|emblem)\b/i.test(product.product_type)) return true;
  return false;
}

/**
 * "Daze (Borderless) (SOA #80) (Japanese)", or a Mystical Archive "(JP Alternate Art)" —
 * either would price the English printing.
 */
function isForeignTitle(title: string): boolean {
  return /\b(?:JP|Japanese) Alternate Art\b/i.test(title) ||
    OTHER_LANGUAGE.test(/\(([^()]+)\)$/.exec(title.trim())?.[1] ?? "");
}

/**
 * Moon MTG names the printing in the variant, under a bare card-name title:
 * "M3C 32 Foil", "PLST CSP-111", "10E 240 [LP]". The condition is read on its own, so a
 * played card is never taken as NM because the rest of its title is unusual.
 */
const VARIANT_PRINTING = /^([A-Z0-9]{3,6}) ((?:[A-Z0-9]+-)?\d+[A-Za-z★]?)(?= |$)/;
const VARIANT_CONDITION = /\[([A-Z]+)\]$/;

// ── Product → ScrapedCard[] ───────────────────────────────────────────────────

// Dialects that produce a full DialectTitleResult, and may reject a listing:
// Cherry's playsets are priced per four cards; on a store-wide walk with no
// product-type filter, an Arcane Alfred title without its code is sealed product.
const DIALECT_PARSERS: Partial<Record<NonNullable<ShopifyStoreConfig["titleFormat"]>, (p: ShopifyProduct) => DialectTitleResult | null>> = {
  "flag-prefix": parseFlagPrefixTitle,
  "set-slash-collector": parseSetSlashCollectorTitle,
  "dot-separated": parseDotSeparatedTitle,
};

export function mapProduct(product: ShopifyProduct, config: ShopifyStoreConfig): ScrapedCard[] {
  const baseUrl = config.baseUrl;
  // The title parsers strip "(Art Series)" off the name, so check before they run.
  if (isTokenOrEmblem(product) || ART_CARD.test(product.title) || isForeignTitle(product.title)) return [];

  let cardName: string;
  let collectorNumber: string | null;
  let setName: string | null;
  let setCode: string | null = null;
  let titleFoil: boolean | null = null; // non-null overrides variant foil detection
  let titleFinish: DialectTitleResult["titleFinish"] = null;
  let dialectTreatment: string | null = null;
  let skuFoil: boolean | null = null;

  const parseDialect = config.titleFormat ? DIALECT_PARSERS[config.titleFormat] : undefined;
  if (parseDialect) {
    // A null result means the listing isn't a single and is skipped.
    const dialect = parseDialect(product);
    if (dialect === null) return [];
    cardName = dialect.cardName;
    setCode = dialect.setCode;
    setName = dialect.setName;
    collectorNumber = dialect.collectorNumber;
    titleFoil = dialect.titleFoil;
    titleFinish = dialect.titleFinish;
    dialectTreatment = dialect.treatment;
  } else if (config.titleFormat === "all-in-title") {
    const parsed = parseAllInTitleFormat(product);
    cardName = parsed.cardName;
    collectorNumber = parsed.collectorNumber;
    setName = parsed.setName;
    titleFoil = parsed.titleFoil;
  } else {
    const parsed = parseStandardTitle(product);
    if (parsed === null) return [];
    cardName = parsed.cardName;
    setCode = parsed.setCode;
    collectorNumber = parsed.collectorNumber;
    setName = parsed.setName;
    skuFoil = parsed.skuFoil;
    titleFinish = parsed.titleFinish;
    // A title that names its finish also settles whether the card is foil.
    if (parsed.titleFinish !== null) titleFoil = true;
  }

  const tagFoil = config.ignoreFoilTags ? null : extractFoilFromTags(product.tags);
  const treatment = dialectTreatment ?? extractTreatment(product.title);

  const sourceUrl = `${baseUrl}/products/${product.handle}`;
  const results: ScrapedCard[] = [];

  // Location-variant stores (e.g. GUF) encode store branches as variants instead
  // of condition/foil. Collapse each unique foil type into one entry, taken from its
  // first in-stock branch (else its first branch); condition is implied NM.
  if (config.locationVariants) {
    type FinishKey = "nonfoil" | "foil" | "etched";
    const groups = new Map<FinishKey, ShopifyVariant>();
    for (const variant of product.variants) {
      const priceNum = parseFloat(variant.price);
      if (isNaN(priceNum) || priceNum <= 0) continue;
      const skuData = parseSkuData(variant.sku);
      const isFoil = skuData.isFoil ?? /\bfoil\b/i.test(variant.title);
      const isEtched = /\betched\b/i.test(variant.title);
      const finishKey: FinishKey = isEtched ? "etched" : isFoil ? "foil" : "nonfoil";
      const existing = groups.get(finishKey);
      if (!existing || (!existing.available && variant.available)) groups.set(finishKey, variant);
    }
    for (const [finishKey, variant] of groups) {
      results.push({
        rawName: cardName,
        setCode,
        setName,
        collectorNumber,
        price: variant.price,
        priceType: "sell",
        condition: "NM",
        isFoil: finishKey !== "nonfoil",
        finish: finishKey,
        treatment,
        inStock: variant.available,
        sourceUrl,
        variantId: variantIdOf(variant),
      });
    }
    return results;
  }

  for (const variant of product.variants) {
    const priceNum = parseFloat(variant.price);
    if (isNaN(priceNum) || priceNum <= 0) continue;

    const { condition, isFoil: variantFoil, finish: variantFinish } = parseVariant(variant, product.options);
    const bracketed = VARIANT_CONDITION.exec(variant.title);
    if (condition !== "NM" || (bracketed && normaliseCondition(bracketed[1]) !== "NM")) continue;
    const printing = VARIANT_PRINTING.exec(variant.title);

    // skuFoil comes from the first variant's SKU. Re-read it per variant: a product
    // can hold both finishes (The Games District lists NF and FO variants under one
    // product), and the first variant's finish would otherwise stamp them all.
    // Only where the standard parser found a SKU finish at all, so dialect stores
    // with opaque SKUs are untouched.
    const variantSkuFoil = skuFoil === null ? null : (parseSkuData(variant.sku).isFoil ?? skuFoil);
    const isFoil = titleFoil ?? (variantSkuFoil ?? tagFoil ?? variantFoil);
    // For all-in-title stores, etched finish is declared in the title via
    // "(Foil Etched)" treatment rather than a variant option.
    const titleEtched = config.titleFormat === "all-in-title" &&
      /\bFoil\s+Etched\b|\bEtched\s+Foil\b/i.test(product.title);
    const finish: "nonfoil" | "foil" | "etched" =
      titleFinish ?? (titleEtched ? "etched" : (variantFinish === "etched" ? "etched" : isFoil ? "foil" : "nonfoil"));

    results.push({
      rawName: cardName,
      setCode: printing?.[1].toLowerCase() ?? setCode,
      setName,
      collectorNumber: printing ? unpadCollector(printing[2]) : collectorNumber,
      price: priceNum.toFixed(2),
      priceType: "sell",
      condition,
      isFoil,
      finish,
      treatment,
      inStock: variant.available,
      sourceUrl,
      variantId: variantIdOf(variant),
    });
  }

  return results;
}

// ── Scraper class ─────────────────────────────────────────────────────────────

type ScrapeSource = "collection" | "product-type" | "store-wide";
type HealthHint = { cause: string; hint: string };

// What an empty run most likely means, by where the products came from.
const COLLECTION_HINTS: { noProducts: HealthHint; noCards: HealthHint } = {
  noProducts: { cause: "empty_collection_or_bad_product_type", hint: "check collection handle or store availability" },
  noCards: { cause: "handle_returns_wrong_product_type", hint: "collection handle may point to wrong product type" },
};
const HEALTH_HINTS: Record<ScrapeSource, typeof COLLECTION_HINTS> = {
  "collection": COLLECTION_HINTS,
  "product-type": COLLECTION_HINTS,
  "store-wide": {
    noProducts: { cause: "empty_store", hint: "store has no in-stock products, or is unreachable" },
    noCards: { cause: "title_format_changed", hint: "titles no longer fit the configured titleFormat" },
  },
};

export class ShopifyScraper extends BaseScraper {
  private readonly log;

  constructor(private config: ShopifyStoreConfig) {
    super();
    this.log = logger.child({ component: "shopify", store: config.id });
  }

  // Running totals for one scrapeAll(), reset at the start of each run so a
  // reused instance doesn't report the previous run's figures.
  private totalProducts = 0;
  private totalCards = 0;
  private truncatedVariants = 0;
  private requests = 0;
  /** Creation date of the last product seen, for resuming past the limit. */
  private lastCreatedAt: number | null = null;
  /**
   * Product ids already yielded this run.
   *
   * Each fallback tier re-walks products the previous tier already emitted
   * before it discovered it had overflowed, and a store that changes underneath
   * a multi-window walk can return one twice. A duplicate here becomes a
   * duplicate row in store_prices, which has no unique constraint to catch it.
   */
  private readonly seen = new Set<number>();

  /**
   * Which productType identifies this store's singles.
   *
   * Discovered once per run from the store's existing collectionHandle rather
   * than configured per store: the value differs across stores ("MTG Single",
   * "Single Cards", "TCG Singles") and the collection already names exactly the
   * products we want.
   */
  private async detectProductType(handle: string): Promise<string> {
    const response = await this.postJson<ProductTypeResponse>(storefrontUrl(this.config.baseUrl), {
      query: PRODUCT_TYPE_QUERY,
      variables: { handle, pageSize: GRAPHQL_PAGE_SIZE },
    });
    this.requests++;
    return dominantProductType(response, handle);
  }

  /** Fetch one cursor page. Throws — see shopify-graphql.ts on why not null. */
  private async fetchProducts(query: string, cursor: string | null): Promise<GraphQLProductsPage> {
    const response = await this.postJson<StorefrontResponse>(storefrontUrl(this.config.baseUrl), {
      query: PRODUCTS_QUERY,
      variables: { query, cursor, pageSize: GRAPHQL_PAGE_SIZE, variantLimit: GRAPHQL_VARIANT_LIMIT },
    });
    this.requests++;
    return parseProductsPage(response, query);
  }

  /**
   * Scrape a store, preferring the most precise source that fits.
   *
   *   1. The collection itself — names exactly the products we want, and keeps
   *      out-of-stock listings, so it is a like-for-like replacement for the old
   *      REST path. Works until the collection passes 25,000 items.
   *   2. The top-level query filtered by productType and in-stock — the only
   *      thing that can read a larger catalogue, at the cost of approximating
   *      "MTG single" by product type.
   *   3. The same, partitioned by creation date, when even that exceeds 25,000.
   *
   * Each fallback is triggered by Shopify's own pagination-limit error rather
   * than a configured threshold, so a store moves between tiers on its own as
   * its catalogue grows.
   *
   * A store configured with no collection sells nothing but singles, so it skips
   * straight to tier 3 with no product-type filter.
   */
  async *scrapeAll(): AsyncGenerator<ScrapedCard> {
    this.totalProducts = 0;
    this.totalCards = 0;
    this.truncatedVariants = 0;
    this.requests = 0;
    this.lastCreatedAt = null;
    this.seen.clear();

    const handle = this.config.collectionHandle;
    if (handle === null) {
      this.log.info({ api: "storefront-products" }, "Starting Shopify scrape of the whole in-stock catalogue");
      yield* this.walkByCreationDate(this.config.productType ?? null);
      this.reportRunHealth("store-wide");
      return;
    }

    try {
      this.log.info({ api: "storefront-collection" }, "Starting Shopify scrape");
      yield* this.walkCollection(handle);
      this.reportRunHealth("collection");
      return;
    } catch (err) {
      if (!(err instanceof PaginationLimitError)) throw err;
      this.log.info(
        { limit: PAGINATION_LIMIT },
        "Collection exceeds the pagination limit — falling back to the product-type query",
      );
    }

    // The collection walk got through 25,000 products before it hit the wall.
    // Those are real listings and are kept — they stay in `seen` so the wider
    // query below doesn't re-yield them as duplicate rows. A large store
    // therefore ends up with the union: that first slice, including its
    // out-of-stock listings, plus every in-stock product found below.
    const productType = await this.detectProductType(handle);
    this.log.info({ api: "storefront-products", product_type: productType }, "Scraping by product type");

    yield* this.walkByCreationDate(productType);

    this.reportRunHealth("product-type");
  }

  /**
   * Walk the in-stock catalogue in creation-date order, resuming past the
   * pagination limit.
   *
   * PRODUCTS_QUERY sorts by `created_at`, so when a window hits the 25,000-item
   * ceiling the last product seen is a watermark: the next window asks for
   * `created_at >= watermark` and carries on. That is one wasted request per
   * window rather than the repeated full-window probing a bisecting search
   * needs — and bisection searches badly here anyway, because catalogues cluster
   * in recent dates, so a midpoint split spends many rounds on empty halves.
   *
   * `>=` rather than `>` so products sharing the watermark second are not
   * skipped; `seen` absorbs the resulting overlap.
   */
  private async *walkByCreationDate(productType: string | null): AsyncGenerator<ScrapedCard> {
    let since: number | null = null;
    let window = 0;

    while (true) {
      window++;
      this.lastCreatedAt = null;
      try {
        yield* this.walkQuery(buildProductQuery(productType, since));
        return;
      } catch (err) {
        if (!(err instanceof PaginationLimitError)) throw err;

        const watermark = this.lastCreatedAt;
        // No watermark, or one that hasn't moved, means the next window would
        // repeat this one forever. That implies >25,000 in-stock products share
        // a single creation second, which no query can page through.
        if (watermark === null || (since !== null && watermark <= since)) {
          throw new Error(
            `${this.config.id}: cannot page past the ${PAGINATION_LIMIT}-item limit — ` +
              `creation-date watermark did not advance past ` +
              `${since === null ? "the start" : new Date(since).toISOString()}`,
          );
        }

        this.log.info(
          { window, resume_from: new Date(watermark).toISOString() },
          "Window hit the pagination limit — resuming from the last creation date",
        );
        since = watermark;
      }
    }
  }

  /** Cursor-walk the configured collection, yielding cards as they arrive. */
  private async *walkCollection(handle: string): AsyncGenerator<ScrapedCard> {
    let cursor: string | null = null;
    let page = 0;

    while (true) {
      page++;
      const response = await this.postJson<CollectionResponse>(storefrontUrl(this.config.baseUrl), {
        query: COLLECTION_QUERY,
        variables: {
          handle,
          cursor,
          pageSize: GRAPHQL_PAGE_SIZE,
          variantLimit: GRAPHQL_VARIANT_LIMIT,
        },
      });
      this.requests++;
      const result = parseCollectionPage(response, handle);

      yield* this.emit(result);

      if (!result.hasNextPage) break;
      if (result.cursor === null) {
        throw new Error(
          `${this.config.id}: collection reported more pages but returned no cursor at page ${page}`,
        );
      }
      cursor = result.cursor;
    }
  }

  /** Cursor-paginate one query to exhaustion, yielding cards as they arrive. */
  private async *walkQuery(query: string): AsyncGenerator<ScrapedCard> {
    let cursor: string | null = null;
    let page = 0;

    while (true) {
      page++;
      const result: GraphQLProductsPage = await this.fetchProducts(query, cursor);

      yield* this.emit(result);

      if (!result.hasNextPage) break;

      // hasNextPage is true but there is no cursor to advance with: continuing
      // would refetch page 1 forever. Bail loudly instead of looping.
      if (result.cursor === null) {
        throw new Error(
          `${this.config.id}: Storefront API reported more pages but returned no cursor at page ${page} of "${query}"`,
        );
      }
      cursor = result.cursor;
    }

    this.log.debug({ query, pages: page, total_products: this.totalProducts }, "Query walked");
  }

  /** Map one page to cards, skipping products already emitted this run. */
  private *emit(result: GraphQLProductsPage): Generator<ScrapedCard> {
    this.truncatedVariants += result.truncatedVariantProducts;
    // Recorded even for products skipped as duplicates: the watermark tracks how
    // far the sorted walk reached, not how much of it was new.
    if (result.lastCreatedAt !== null) this.lastCreatedAt = result.lastCreatedAt;

    for (const product of result.products) {
      if (this.seen.has(product.id)) continue;
      this.seen.add(product.id);
      this.totalProducts++;

      const cards = mapProduct(product, this.config);
      this.totalCards += cards.length;
      for (const card of cards) {
        yield card;
      }
    }
  }

  private reportRunHealth(source: ScrapeSource): void {
    const hints = HEALTH_HINTS[source];
    if (this.truncatedVariants > 0) {
      this.log.warn(
        { products: this.truncatedVariants, variant_limit: GRAPHQL_VARIANT_LIMIT },
        "Some products have more variants than we request — raise GRAPHQL_VARIANT_LIMIT",
      );
    }

    if (this.totalProducts === 0) {
      this.log.error(
        { store: this.config.id, likely_cause: hints.noProducts.cause },
        `Store returned zero products — ${hints.noProducts.hint}`,
      );
    } else if (this.totalCards === 0) {
      this.log.error(
        { store: this.config.id, total_products: this.totalProducts, likely_cause: hints.noCards.cause },
        `Store returned products but zero cards were parsed — ${hints.noCards.hint}`,
      );
    }

    this.log.info(
      {
        total_products: this.totalProducts,
        total_cards: this.totalCards,
        requests: this.requests,
        source,
      },
      "Shopify scrape complete",
    );
  }
}
