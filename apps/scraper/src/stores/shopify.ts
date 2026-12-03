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
 *     - Stock: variant.available boolean, or fall back to inventory_quantity > 0.
 *     - Only NM variants are emitted.
 */

import { type ScrapedCard, normaliseCondition, extractTreatment } from "@mtg-au/shared";
import { BaseScraper, RetryableHttpError } from "./base-scraper.js";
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
import { parseCatalogueTitle, variantLanguage } from "./title-parsers/catalogue.js";
import { parseSkuData } from "./sku-parser.js";
import { parseStandardTitle } from "./title-parsers/standard.js";
import { parseAllInTitleFormat } from "./title-parsers/all-in-title.js";
import { parseFlagPrefixTitle } from "./title-parsers/flag-prefix.js";
import { parseSetSlashCollectorTitle } from "./title-parsers/set-slash-collector.js";
import { logger } from "../lib/logger.js";
import { ART_CARD } from "../matching/card-matcher.js";

export { parseProductTitle, isSkippedVariant } from "./title-parsers/standard.js";
export { parseSkuData } from "./sku-parser.js";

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
const CONDITION_AXES = ["condition", "conditions"];
const FOIL_AXES = ["finish", "foil", "treatment", "printing", "style"];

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
    if (parts.length >= 1) conditionRaw = parts[0];
    if (parts.length >= 2) foilRaw = parts[1].toLowerCase();
  }

  // With a Language axis, the finish can be the third component of the variant title.
  if (!foilRaw && options.some((option) => /^language$/i.test(option.name))) {
    foilRaw = variant.title.split(/\s*\/\s*/).at(-1)?.toLowerCase() ?? "";
  }

  // Some stores encode foil in the condition string: "Near Mint Foil"
  // Strip the foil suffix and treat as isFoil=true
  const foilSuffix = /\s+foil$/i;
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

// ── Stock check ───────────────────────────────────────────────────────────────
// Shopify `available` is the most reliable field; fall back to inventory_quantity.

function isInStock(variant: ShopifyVariant): boolean {
  if (typeof variant.available === "boolean") return variant.available;
  return variant.inventory_quantity > 0;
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

// ── Product → ScrapedCard[] ───────────────────────────────────────────────────

// Dialects that produce a full DialectTitleResult, and may reject a listing:
// Cherry's playsets are priced per four cards; on a store-wide walk with no
// product-type filter, an Arcane Alfred title without its code is sealed product.
const DIALECT_PARSERS: Partial<Record<NonNullable<ShopifyStoreConfig["titleFormat"]>, (p: ShopifyProduct) => DialectTitleResult | null>> = {
  "flag-prefix": parseFlagPrefixTitle,
  "set-slash-collector": parseSetSlashCollectorTitle,
};

export function mapProduct(product: ShopifyProduct, config: ShopifyStoreConfig): ScrapedCard[] {
  const baseUrl = config.baseUrl;

  if (config.productTypes && !config.productTypes.includes(product.product_type)) return [];
  // The title parsers strip "(Art Series)" off the name, so check before they run.
  if (isTokenOrEmblem(product) || ART_CARD.test(product.title)) return [];

  let cardName: string;
  let collectorNumber: string | null;
  let setName: string | null;
  let setCode: string | null = null;
  let titleFoil: boolean | null = null; // non-null overrides variant foil detection
  let titleFinish: DialectTitleResult["titleFinish"] = null;
  let dialectTreatment: string | null = null;
  let skuFoil: boolean | null = null;

  const parseDialect = config.titleFormat ? DIALECT_PARSERS[config.titleFormat] : undefined;
  const catalogue = parseCatalogueTitle(product, config.titleFormat);
  if (!catalogue && (config.titleFormat === "retailer-catalogue" || config.titleFormat === "pipe-printing" || config.titleFormat === "variant-code" || config.titleFormat === "bracket-code")) return [];
  if (catalogue) {
    ({ cardName, setCode, setName, collectorNumber, titleFoil, titleFinish } = catalogue);
    dialectTreatment = catalogue.treatment;
  } else if (parseDialect) {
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
  // of condition/foil. Collapse each unique foil type into one entry; condition is
  // implied NM; inStock = true if any branch has stock.
  if (config.locationVariants) {
    type FinishKey = "nonfoil" | "foil" | "etched";
    const groups = new Map<string, ScrapedCard>();
    for (const variant of product.variants) {
      const priceNum = parseFloat(variant.price);
      if (isNaN(priceNum) || priceNum <= 0) continue;
      const skuData = parseSkuData(variant.sku);
      const isFoil = skuData.isFoil ?? (treatment === "silverscroll" || /\bfoil\b/i.test(variant.title));
      const isEtched = /\betched\b/i.test(variant.title);
      const finishKey: FinishKey = isEtched ? "etched" : isFoil ? "foil" : "nonfoil";
      const language = variantLanguage(product, variant);
      const variantSet = skuData.setCode ?? setCode;
      const variantCollector = skuData.collectorNumber ?? collectorNumber;
      const key = JSON.stringify([variantSet, variantCollector, language, finishKey]);
      const existing = groups.get(key);
      if (!existing) {
        groups.set(key, {
          rawName: cardName,
          setCode: variantSet,
          setName,
          collectorNumber: variantCollector,
          language,
          price: variant.price,
          priceType: "sell",
          condition: "NM",
          isFoil: finishKey !== "nonfoil",
          finish: finishKey,
          treatment,
          inStock: variant.available,
          sourceUrl,
        });
      } else {
        existing.inStock ||= variant.available;
      }
    }
    return [...groups.values()];
  }

  for (const variant of product.variants) {
    const priceNum = parseFloat(variant.price);
    if (isNaN(priceNum) || priceNum <= 0) continue;

    if (config.strictMatching && variant.currencyCode !== undefined && variant.currencyCode !== "AUD") {
      throw new Error(`${config.id}: expected AUD price, got ${variant.currencyCode}`);
    }

    const { condition, isFoil: variantFoil, finish: variantFinish } = parseVariant(variant, product.options);
    if (condition !== "NM") continue;

    const variantSku = parseSkuData(variant.sku);
    const scryfallSku = config.titleFormat === "pipe-printing"
      ? /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?::(foil|etched))?$/i.exec(variant.sku ?? "")
      : null;
    if (config.titleFormat === "pipe-printing" && !scryfallSku) continue;
    const isFoil = titleFoil ?? (treatment === "silverscroll" || (config.strictMatching
      ? variantSku.isFoil ?? (variantFoil || tagFoil === true)
      : skuFoil ?? tagFoil ?? variantFoil));
    // For all-in-title stores, etched finish is declared in the title via
    // "(Foil Etched)" treatment rather than a variant option.
    const titleEtched = config.titleFormat === "all-in-title" &&
      /\bFoil\s+Etched\b|\bEtched\s+Foil\b/i.test(product.title);
    const skuFinish = scryfallSku ? (scryfallSku[2]?.toLowerCase() as "foil" | "etched" | undefined) ?? "nonfoil" : null;
    if (skuFinish && titleFinish && skuFinish !== titleFinish) continue;
    const finish: "nonfoil" | "foil" | "etched" =
      skuFinish ?? titleFinish ?? (titleEtched ? "etched" : (variantFinish === "etched" ? "etched" : isFoil ? "foil" : "nonfoil"));

    results.push({
      rawName: cardName,
      language: variantLanguage(product, variant),
      ...(scryfallSku ? { scryfallId: scryfallSku[1].toLowerCase() } : {}),
      setCode: config.strictMatching ? variantSku.setCode ?? setCode : setCode ?? variantSku.setCode,
      setName,
      collectorNumber: config.strictMatching ? variantSku.collectorNumber ?? collectorNumber : collectorNumber ?? variantSku.collectorNumber,
      price: priceNum.toFixed(2),
      priceType: "sell",
      condition,
      isFoil: finish !== "nonfoil",
      finish,
      treatment,
      inStock: isInStock(variant),
      sourceUrl: config.strictMatching ? `${sourceUrl}?variant=${variant.id}` : sourceUrl,
    });
  }

  return results;
}

// ── Scraper class ─────────────────────────────────────────────────────────────

function inspectStorefrontThrottle(result: unknown): void {
  const { errors } = result as { errors?: { message?: string; extensions?: { code?: string } }[] };
  if (errors?.length && errors.every((error) =>
    error.extensions?.code === "THROTTLED" || /^throttled$/i.test(error.message ?? ""))) {
    throw new RetryableHttpError(429, "Shopify Storefront GraphQL");
  }
}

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

  get requiresExactPrinting(): boolean {
    return this.config.strictMatching === true;
  }

  constructor(private config: ShopifyStoreConfig) {
    super();
    const { collectionHandle, collectionHandles } = config;
    if ((collectionHandle === undefined) === (collectionHandles === undefined)) {
      throw new Error(`${config.id}: configure exactly one collection scope`);
    }
    const handles = collectionHandles ?? (collectionHandle == null ? [] : [collectionHandle]);
    if ((collectionHandles && handles.length === 0) || handles.length > 100 ||
      new Set(handles).size !== handles.length || handles.some((handle) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(handle))) {
      throw new Error(`${config.id}: invalid or duplicate Shopify collection handle`);
    }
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
    }, inspectStorefrontThrottle);
    this.requests++;
    return dominantProductType(response, handle);
  }

  /** Fetch one cursor page. Throws — see shopify-graphql.ts on why not null. */
  private async fetchProducts(query: string, cursor: string | null): Promise<GraphQLProductsPage> {
    const response = await this.postJson<StorefrontResponse>(storefrontUrl(this.config.baseUrl), {
      query: PRODUCTS_QUERY,
      variables: { query, cursor, pageSize: GRAPHQL_PAGE_SIZE, variantLimit: GRAPHQL_VARIANT_LIMIT },
    }, inspectStorefrontThrottle);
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
    if (this.config.collectionHandles) {
      for (const collection of this.config.collectionHandles) yield* this.walkCollection(collection);
      this.reportRunHealth("collection");
      return;
    }
    if (handle == null) {
      this.log.info({ api: "storefront-products" }, "Starting Shopify scrape of the whole in-stock catalogue");
      for (const type of this.config.productTypes ?? [null]) yield* this.walkByCreationDate(type);
      this.reportRunHealth(this.config.productTypes ? "product-type" : "store-wide");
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
    if (this.config.strictMatching && !this.config.productTypes?.every(Boolean)) {
      throw new Error(`${this.config.id}: cannot safely broaden the collection without verified product types`);
    }
    const productTypes = this.config.productTypes ?? [await this.detectProductType(handle)];
    this.log.info({ api: "storefront-products", product_types: productTypes }, "Scraping by product type");

    for (const type of productTypes) yield* this.walkByCreationDate(type);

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
      if (++window > 100) throw new Error(`${this.config.id}: catalogue exceeded the window limit`);
      this.lastCreatedAt = null;
      try {
        yield* this.walkQuery(buildProductQuery(productType, since));
        return;
      } catch (err) {
        if (!(err instanceof PaginationLimitError)) throw err;

        const watermark = this.lastCreatedAt;
        if (watermark === null) throw new Error(`${this.config.id}: missing creation-date watermark`);
        if (since !== null && watermark <= since) {
          // Shopify batches can contain more than 25k products in one second.
          // Overlapping title prefixes plus their complement cover the full query;
          // emit() de-duplicates overlaps. A capped partition still fails safely.
          const base = buildProductQuery(productType, since);
          const prefixes = [..."abcdefghijklmnopqrstuvwxyz0123456789"].map((letter) => `title:${letter}*`);
          this.log.info({ partitions: prefixes.length + 1 }, "Splitting tied creation dates by title prefix");
          for (const prefix of prefixes) yield* this.walkQuery(`${base} AND ${prefix}`);
          yield* this.walkQuery(`${base} AND ${prefixes.map((prefix) => `-${prefix}`).join(" AND ")}`);
          return;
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
    const cursors = new Set<string>();

    while (true) {
      if (++page > PAGINATION_LIMIT) throw new Error(`${this.config.id}: pagination safety limit reached`);
      const response = await this.postJson<CollectionResponse>(storefrontUrl(this.config.baseUrl), {
        query: COLLECTION_QUERY,
        variables: {
          handle,
          cursor,
          pageSize: GRAPHQL_PAGE_SIZE,
          variantLimit: GRAPHQL_VARIANT_LIMIT,
        },
      }, inspectStorefrontThrottle);
      this.requests++;
      const result = parseCollectionPage(response, handle);

      yield* this.emit(result);

      if (!result.hasNextPage) break;
      if (result.cursor === null) {
        throw new Error(
          `${this.config.id}: collection reported more pages but returned no cursor at page ${page}`,
        );
      }
      if (cursors.has(result.cursor)) throw new Error(`${this.config.id}: repeated Shopify cursor at page ${page}`);
      cursors.add(result.cursor);
      cursor = result.cursor;
    }
  }

  /** Cursor-paginate one query to exhaustion, yielding cards as they arrive. */
  private async *walkQuery(query: string): AsyncGenerator<ScrapedCard> {
    let cursor: string | null = null;
    let page = 0;
    const cursors = new Set<string>();

    while (true) {
      if (++page > PAGINATION_LIMIT) throw new Error(`${this.config.id}: pagination safety limit reached`);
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
      if (cursors.has(result.cursor)) throw new Error(`${this.config.id}: repeated Shopify cursor at page ${page}`);
      cursors.add(result.cursor);
      cursor = result.cursor;
    }

    this.log.debug({ query, pages: page, total_products: this.totalProducts }, "Query walked");
  }

  /** Map one page to cards, skipping products already emitted this run. */
  private *emit(result: GraphQLProductsPage): Generator<ScrapedCard> {
    if (result.truncatedVariantProducts && (this.config.strictMatching || this.config.collectionHandles)) {
      throw new Error(`${this.config.id}: incomplete Shopify variant page`);
    }
    this.truncatedVariants += result.truncatedVariantProducts;
    // Recorded even for products skipped as duplicates: the watermark tracks how
    // far the sorted walk reached, not how much of it was new.
    if (result.lastCreatedAt !== null) this.lastCreatedAt = result.lastCreatedAt;

    for (const product of result.products) {
      if (!product.id) throw new Error(`${this.config.id}: invalid Shopify product ID`);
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
