import { describe, it, expect, vi } from "vitest";
import {
  GrandJGamesScraper,
  parseProductPage,
  parseSubcategories,
  parseTitle,
} from "./grandjgames.js";
import { ChallengeDetectedError } from "./base-scraper.js";
import { GRANDJ_MAX_FAILED_PAGES, GRANDJ_MAX_PAGES } from "../lib/config.js";

const SINGLES = "/tcgs/magic-the-gathering/magic-the-gathering-singles/";

// Trimmed from a real category page: the price appears twice per card, and
// menu <article>s sit outside the grid.
function card(opts: { id: string; title: string; price?: string; was?: string; outOfStock?: boolean }): string {
  const price = opts.price ?? "1.50$ AUD";
  const button = opts.outOfStock
    ? `<a href="https://grandjgames.com/p${opts.id}/" class="button button--outstock card-figcaption-button" data-product-id="${opts.id}">Out of stock</a>`
    : `<button class="button" data-product-id="${opts.id}">Add to Cart</button>`;
  return `
  <li class="product"><article class="card  _border ">
    <figure class="card-figure"><a class="button quickview" data-product-id="${opts.id}">Quick view</a></figure>
    <h3 class="card-title"><a href="https://grandjgames.com/p${opts.id}/" data-instantload >${opts.title}</a></h3>
    <span data-product-rrp-with-tax class="price price--rrp"></span>
    <span data-product-non-sale-price-with-tax class="price price--non-sale">${opts.was ?? ""}</span>
    <span data-product-price-with-tax class="price price--withTax price--main">${price}</span>
    ${button}
    <span data-product-price-with-tax class="price price--withTax price--main">${price}</span>
  </article></li>`;
}

// Pages link a next page unless `last` says otherwise, as every page but the last does.
function page(cards: string[], links: string[] = [], last = false): string {
  const nav = links.map((l) => `<a href="https://grandjgames.com${l}">x</a>`).join("");
  const grid = cards.length ? `<ul class="productGrid">${cards.join("")}</ul>` : "";
  const next = last ? "" : `<li class="pagination-item pagination-item--next"><a href="?page=2">Next</a></li>`;
  return `${nav}<div id="product-listing-container">${grid}<ul class="pagination-list">${next}</ul></div><article class="menu"><a data-product-id="9">x</a></article>`;
}

describe("parseTitle", () => {
  it("reads the bracketed shape", () => {
    expect(parseTitle("[DFT-0387](R) Afterburner Expert (Extended Art) (Foil)")).toEqual({
      rawName: "Afterburner Expert (Extended Art) (Foil)",
      setCode: "dft",
      setName: null,
      collectorNumber: "387",
      condition: "NM",
      isFoil: true,
      finish: "foil",
      treatment: "extendedart",
    });
  });

  it("keeps the real name after a flavour name", () => {
    expect(parseTitle("[SDS-0019](M) Janeway, Cracked Mirror - Isshin, Two Heavens as One (Borderless)")).toMatchObject({
      rawName: "Janeway, Cracked Mirror - Isshin, Two Heavens as One (Borderless)",
      setCode: "sds",
      collectorNumber: "19",
      finish: "nonfoil",
      treatment: "borderless",
    });
  });

  it.each([
    ["2X2-238M Karador, Ghost Chieftain", "2x2", "238", "Karador, Ghost Chieftain"],
    ["LCI-0114C Primordial Gnawer (Foil)", "lci", "114", "Primordial Gnawer (Foil)"],
    ["10E-025R Kjeldoran Royal Guard", "10e", "25", "Kjeldoran Royal Guard"],
  ])("reads the dash shape: %s", (title, setCode, collectorNumber, rawName) => {
    expect(parseTitle(title)).toMatchObject({ setCode, collectorNumber, rawName });
  });

  it("drops The List's number, which is the original printing's", () => {
    expect(parseTitle("The List - Paradox Haze-071U (Foil)")).toMatchObject({
      rawName: "Paradox Haze (Foil)", setCode: null, setName: "The List", collectorNumber: null, isFoil: true,
    });
    expect(parseTitle("The List - Painful Lesson (BBD)-154C")).toMatchObject({ rawName: "Painful Lesson (BBD)" });
  });

  it.each([
    ["CMR-001R Lavinia, Foil to Conspiracy", { isFoil: false }], // finish from trailing groups, not the name
    ["[MH2-0001](R) Example (Etched Foil)", { finish: "etched", isFoil: true }],
    ["[DFT-0001](R) Example (LP)", { condition: "LP" }],
  ])("reads the variant groups of %s", (title, want) => {
    expect(parseTitle(title)).toMatchObject(want);
  });

  it.each([
    ["(ACR) 01-ACR Copy Token", "token"],
    ["(FDN) 03-FDN//26-FDN Human // Copy Double-Sided Token", "token"],
    ["THBTOK-002 Human Soldier Token", "token"],
    ["ZNRART-079 Orah, Skyclave Hierophant Art Card", "art"],
    ["ZNRART-043 Sea Gate Banneret Art Card (Signature Art Card) (Gold Stamped)", "art"],
    ["[DFT-0001](R) Example (Japanese)", "language"],
    ["STA-067U Divine Gambit (Alternate Art) (Foil)", "language"],
    ["[SOA-0174](M) Jeska's Will (Alternate Art) (Silver Scroll Foil)", "language"],
    ["30th Anniversary Promos - Wood Elves-005P (Foil)", "unrecognised"],
    ["Planeswalker Stamped - Temple Garden", "unrecognised"],
  ])("skips %s as %s", (title, skip) => {
    expect(parseTitle(title)).toEqual({ skip });
  });
});

describe("parseProductPage", () => {
  it("reads grid products only, with the sale price and stock", () => {
    const { products, hasNext } = parseProductPage(page([
      card({ id: "1", title: "[DFT-0118](R) Count on Luck", price: "1.00$ AUD", was: "2.00$ AUD" }),
      card({ id: "2", title: "[ECC-0001](M) Ashling, the Limitless (Borderless) (Foil)", outOfStock: true }),
    ]));
    expect(hasNext).toBe(true);
    expect(products.map((p) => p.productId)).toEqual(["1", "2"]);
    expect(products[0].card).toMatchObject({ price: "1.00", inStock: true, sourceUrl: "https://grandjgames.com/p1/" });
    expect(products[1].card).toMatchObject({ price: "1.50", inStock: false });
  });

  it("tells an empty category from a page that isn't one", () => {
    expect(parseProductPage(page([], [], true))).toEqual({ products: [], hasNext: false });
    expect(() => parseProductPage("<h1>Down for maintenance</h1>")).toThrow("Not a category listing");
  });
});

describe("parseSubcategories", () => {
  it("keeps direct set subcategories, once each", () => {
    expect(parseSubcategories(page([], [SINGLES, `${SINGLES}trk-star-trek/`, `${SINGLES}trk-star-trek/`, `${SINGLES}?page=2`, `${SINGLES}a/b/`])))
      .toEqual([`${SINGLES}trk-star-trek/`]);
  });
});

describe("GrandJGamesScraper", () => {
  function scraper(fetchHtml: (url: URL) => string) {
    const s = new GrandJGamesScraper();
    const spy = vi.fn(async (url: string) => fetchHtml(new URL(url)));
    (s as unknown as { fetchHtml: unknown }).fetchHtml = spy;
    return { s, urls: () => spy.mock.calls.map(([u]) => new URL(u)) };
  }
  async function collect(s: GrandJGamesScraper) {
    const names: string[] = [];
    for await (const c of s.scrapeAll()) names.push(c.rawName);
    return names;
  }

  it("unions the windows and subcategories, yielding each product once", async () => {
    const { s } = scraper((u) => {
      if (Number(u.searchParams.get("page")) > 1) return page([]);
      const cards = [card({ id: "1", title: "DFT-001C Shared" })];
      if (u.searchParams.get("sort") === "alphadesc") cards.push(card({ id: "2", title: "DFT-002C From Desc" }));
      if (u.pathname !== SINGLES) cards.push(card({ id: "3", title: "TRK-003C From Set" }));
      return page(cards, [`${SINGLES}trk-star-trek/`]);
    });
    expect(await collect(s)).toEqual(["Shared", "From Desc", "From Set"]);
  });

  it("stops at a short last page without requesting the empty one after it", async () => {
    const { s, urls } = scraper((u) => {
      const p = Number(u.searchParams.get("page"));
      return page([card({ id: `${u.pathname}${u.searchParams.get("sort")}${p}`, title: `DFT-00${p}C N${p}` })], [], p === 2);
    });
    await collect(s);
    expect(Math.max(...urls().map((u) => Number(u.searchParams.get("page") ?? 0)))).toBe(2);
  });

  it("never requests past the page cap", async () => {
    const { s, urls } = scraper((u) =>
      page([card({ id: `${u.searchParams.get("page")}`, title: "DFT-001C X" })]));
    await collect(s);
    expect(Math.max(...urls().map((u) => Number(u.searchParams.get("page"))))).toBe(GRANDJ_MAX_PAGES);
  });

  it("skips a failed page without ending the window", async () => {
    const { s } = scraper((u) => {
      const p = u.searchParams.get("page");
      if (u.searchParams.get("sort") === "alphaasc" && p === "2") throw new Error("HTTP 500");
      return Number(p) <= 3 ? page([card({ id: `${u.searchParams.get("sort")}${p}`, title: `DFT-00${p}C N${p}` })]) : page([]);
    });
    expect((await collect(s)).slice(0, 2)).toEqual(["N1", "N3"]);
  });

  it("drops a subcategory whose first page fails, and carries on", async () => {
    const dead = `${SINGLES}dead/`;
    const { s, urls } = scraper((u) => {
      if (u.pathname === dead) throw new Error("HTTP 404");
      if (Number(u.searchParams.get("page")) > 1) return page([]);
      const id = u.pathname === SINGLES ? "1" : "2";
      return page([card({ id, title: `DFT-00${id}C N${id}` })], [dead, `${SINGLES}live/`]);
    });
    expect(await collect(s)).toEqual(["N1", "N2"]);
    expect(urls().filter((u) => u.pathname === dead)).toHaveLength(1);
  });

  it("abandons the run when too many pages fail", async () => {
    const { s, urls } = scraper((u) => {
      if (!u.search) return page([]); // subcategory discovery
      throw new Error("HTTP 500");
    });
    await expect(collect(s)).rejects.toThrow("abandoning");
    expect(urls().filter((u) => u.search).length).toBe(GRANDJ_MAX_FAILED_PAGES + 1);
  });

  it("fails rather than publishing nothing when a first page is empty", async () => {
    await expect(collect(scraper(() => page([])).s)).rejects.toThrow("no products");
  });

  it("stops at once on a refusal, without the browser", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 403 })));
    try {
      await expect(collect(new GrandJGamesScraper())).rejects.toBeInstanceOf(ChallengeDetectedError);
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
