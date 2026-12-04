/**
 * Grand J Games scraper — https://grandjgames.com
 *
 * A BigCommerce store, scraped from its category pages, 100 products each.
 *
 * The catch: BigCommerce stops any category listing at 10,000 products — later
 * pages come back 200 and empty — and the MTG singles category is several times
 * that. Each sort order is its own 10,000-product window, though, so the scrape
 * is the union of several sorts of that category plus its per-set
 * subcategories (recent sets only), deduped on product id.
 *
 * Coverage is therefore incomplete: a product no window reaches is missed. Each
 * run logs what every window added, so watch new_products per window.
 *
 * Out of bounds, per robots.txt: /search.php and faceted URLs (_bc_fsnf=1),
 * which is where an in-stock or price filter would live.
 *
 * Data notes:
 *   - One product per printing and finish. No condition is listed; NM is assumed.
 *   - Titles come in several shapes — see parseTitle().
 *   - Tokens, art cards and promos that don't name their set are skipped.
 */

import * as cheerio from "cheerio";
import { extractTreatment, isKnownCondition, normaliseCondition, type ScrapedCard } from "@mtg-au/shared";
import { BaseScraper, ChallengeDetectedError } from "./base-scraper.js";
import { ART_CARD } from "../matching/card-matcher.js";
import { logger } from "../lib/logger.js";
import { finishFromText, parsePrice, unpadCollector } from "../lib/utils.js";
import { GRANDJ_MAX_FAILED_PAGES, GRANDJ_MAX_PAGES, GRANDJ_PAGE_SIZE } from "../lib/config.js";
import { storeBaseUrl } from "./stores.config.js";

const log = logger.child({ component: "grandjgames" });

const GRANDJ_BASE_URL = storeBaseUrl("grand_j_games");
const SINGLES_PATH = "/tcgs/magic-the-gathering/magic-the-gathering-singles/";

/** Sort orders walked over the singles category. Each reaches a different 10,000. */
const SORTS = ["alphaasc", "alphadesc", "pricedesc", "priceasc", "newest", "bestselling"];

type SkipReason = "art" | "token" | "language" | "unrecognised";

type CardIdentity = Pick<ScrapedCard, "rawName" | "setCode" | "setName" | "collectorNumber">;

type ParsedTitle =
  | (CardIdentity & Pick<ScrapedCard, "condition" | "isFoil" | "finish" | "treatment">)
  | { skip: SkipReason };

type ListedProduct =
  | { productId: string; card: ScrapedCard }
  | { productId: string; card: null; skip: SkipReason; title: string };

// "[DFT-0387](R) Afterburner Expert (Extended Art) (Foil)"
const BRACKETED = /^\[([A-Z0-9]{2,6})-([A-Z]?\d{1,4}[a-z]?)\]\s*(?:\([A-Z]\))?\s*(.+)$/;
// "2X2-238M Karador, Ghost Chieftain" — the capital after the number is the rarity
const DASHED = /^([A-Z0-9]{2,6})-(\d{1,4}[a-z]?)[A-Z]?\s+(.+)$/;
// "The List - Paradox Haze-071U (Foil)". The number is the original printing's,
// not The List's, so it is dropped.
const THE_LIST = /^The List - (.+?)-\d{1,4}[A-Z]?((?:\s*\([^)]*\))*)$/;
// "THBTOK-002 Human Soldier Token", "ZNRART-079 Orah, Skyclave Hierophant Art Card"
const TOKEN = /\btoken\b|^[A-Z0-9]{3,4}TOK-/i;
const ART = /^[A-Z0-9]{3,4}ART-/;
const OTHER_LANGUAGE = /^(japanese|jp|chinese|korean|german|french|italian|spanish|russian|portuguese)$/i;

// Mystical Archive alternate arts are Japanese printings, which the Scryfall
// import leaves out. By name they would land on the ordinary English one.
const JAPANESE_ART_SETS = new Set(["sta", "soa"]);

/** The parenthesised groups at the end of a title: "X (Borderless) (Foil)" → both. */
function trailingGroups(text: string): string[] {
  const tail = /(?:\s*\([^)]*\))+$/.exec(text);
  return tail ? [...tail[0].matchAll(/\(([^)]*)\)/g)].map((m) => m[1].trim()) : [];
}

function identify(title: string): CardIdentity | null {
  const list = THE_LIST.exec(title);
  if (list) {
    return { rawName: list[1] + list[2], setCode: null, setName: "The List", collectorNumber: null };
  }
  const numbered = BRACKETED.exec(title) ?? DASHED.exec(title);
  if (!numbered) return null;
  return {
    rawName: numbered[3],
    setCode: numbered[1].toLowerCase(),
    setName: null,
    collectorNumber: unpadCollector(numbered[2]),
  };
}

export function parseTitle(title: string): ParsedTitle {
  if (ART_CARD.test(title) || ART.test(title)) return { skip: "art" };
  if (TOKEN.test(title)) return { skip: "token" };

  const identity = identify(title);
  if (!identity) return { skip: "unrecognised" };

  // Finish comes from the trailing groups alone: real names contain "Foil".
  const groups = trailingGroups(identity.rawName);
  if (groups.some((g) => OTHER_LANGUAGE.test(g))) return { skip: "language" };
  if (JAPANESE_ART_SETS.has(identity.setCode ?? "") && groups.some((g) => /^alternate art$/i.test(g))) {
    return { skip: "language" };
  }

  const variant = groups.join(" ");
  const finish = finishFromText(variant) ?? "nonfoil";

  return {
    ...identity,
    condition: groups.map(normaliseCondition).find(isKnownCondition) ?? "NM",
    isFoil: finish !== "nonfoil",
    finish,
    treatment: extractTreatment(variant),
  };
}

/**
 * Products on one category page, and whether it links a next page. Throws when
 * the page isn't a category listing at all, which must not be mistaken for the
 * end of the category.
 */
export function parseProductPage(html: string): { products: ListedProduct[]; hasNext: boolean } {
  // The nav ahead of the listing is over half of each ~870KB page. Skip parsing it.
  const start = html.indexOf('id="product-listing-container"');
  if (start === -1) throw new Error("Not a category listing page");
  const $ = cheerio.load(html.slice(start));

  const products: ListedProduct[] = [];
  // Other <article>s on the page (menus) sit outside the grid.
  $("ul.productGrid article").each((_, el) => {
    const $card = $(el);
    const $link = $card.find(".card-title a").first();
    const title = $link.text().trim();
    const sourceUrl = $link.attr("href");
    const productId = $card.find("[data-product-id]").first().attr("data-product-id");
    // The price appears twice (grid and bulk-order views); on sale items this is the sale price.
    const price = parsePrice($card.find("[data-product-price-with-tax]").first().text());
    if (!title || !sourceUrl || !productId || !price) return;

    const parsed = parseTitle(title);
    if ("skip" in parsed) {
      products.push({ productId, card: null, skip: parsed.skip, title });
      return;
    }
    products.push({
      productId,
      card: {
        ...parsed,
        price,
        priceType: "sell",
        inStock: $card.find(".button--outstock").length === 0,
        sourceUrl,
      },
    });
  });
  // The pagination sits after the grid, inside the slice.
  return { products, hasNext: $(".pagination-item--next").length > 0 };
}

const SUBCATEGORY = new RegExp(`^${SINGLES_PATH}[^/]+/$`);

/** Paths of the per-set subcategories linked from the singles category page. */
export function parseSubcategories(html: string): string[] {
  const $ = cheerio.load(html);
  const paths = $(`a[href*="${SINGLES_PATH}"]`)
    .map((_, el) => new URL($(el).attr("href")!, GRANDJ_BASE_URL).pathname)
    .get();
  return [...new Set(paths)].filter((path) => SUBCATEGORY.test(path));
}

export class GrandJGamesScraper extends BaseScraper {
  private pages = 0;
  private failedPages = 0;
  private seen = new Set<string>();

  protected override readonly browserFallback = false;

  /** One page, or null if it failed and was skipped. */
  private async loadPage(url: string): Promise<ReturnType<typeof parseProductPage> | null> {
    this.pages++;
    try {
      return parseProductPage(await this.fetchHtml(url));
    } catch (err) {
      if (err instanceof ChallengeDetectedError) throw err;
      this.failedPages++;
      log.warn({ url, err: String(err), failed_pages: this.failedPages }, "Giving up on page");
      if (this.failedPages > GRANDJ_MAX_FAILED_PAGES) {
        throw new Error(`Grand J Games: ${this.failedPages} pages failed — abandoning the run`);
      }
      return null;
    }
  }

  private async *walk(path: string, sort: string): AsyncGenerator<ScrapedCard> {
    const skipped: Record<string, number> = {};
    const unrecognised: string[] = [];
    let newProducts = 0;
    let newInStock = 0;
    let hitCap = false;

    for (let page = 1; page <= GRANDJ_MAX_PAGES; page++) {
      const loaded = await this.loadPage(`${GRANDJ_BASE_URL}${path}?sort=${sort}&limit=${GRANDJ_PAGE_SIZE}&page=${page}`);
      if (loaded === null) {
        // Likely a dead link: don't spend requests, or the failure limit, on the rest of it.
        if (page === 1 && path !== SINGLES_PATH) break;
        continue;
      }
      const { products, hasNext } = loaded;
      if (products.length === 0) {
        if (page === 1 && path === SINGLES_PATH) {
          throw new Error(`Grand J Games: no products on the first page of ${sort}`);
        }
        break;
      }
      hitCap = page === GRANDJ_MAX_PAGES;

      for (const product of products) {
        if (this.seen.has(product.productId)) continue;
        this.seen.add(product.productId);
        if (product.card === null) {
          skipped[product.skip] = (skipped[product.skip] ?? 0) + 1;
          if (product.skip === "unrecognised" && unrecognised.length < 5) unrecognised.push(product.title);
          continue;
        }
        newProducts++;
        if (product.card.inStock) newInStock++;
        yield product.card;
      }
      // The last page: saves requesting the empty one after it. A full page goes
      // on regardless, so a theme change that drops the link can't end a walk early.
      if (!hasNext && products.length < GRANDJ_PAGE_SIZE) break;
    }

    log.info(
      { path, sort, hit_cap: hitCap, new_products: newProducts, new_in_stock: newInStock, skipped, unrecognised },
      "Grand J Games window done",
    );
  }

  async *scrapeAll(): AsyncGenerator<ScrapedCard> {
    const startedAt = Date.now();

    const subcategories = parseSubcategories(await this.fetchHtml(`${GRANDJ_BASE_URL}${SINGLES_PATH}`));

    // Sequential, at BaseScraper's 500ms pacing.
    for (const sort of SORTS) yield* this.walk(SINGLES_PATH, sort);
    for (const path of subcategories) yield* this.walk(path, "alphaasc");

    log.info(
      {
        products_seen: this.seen.size,
        subcategories: subcategories.length,
        pages: this.pages,
        failed_pages: this.failedPages,
        elapsed_min: +((Date.now() - startedAt) / 60_000).toFixed(1),
      },
      "Grand J Games scrape complete",
    );
  }
}
