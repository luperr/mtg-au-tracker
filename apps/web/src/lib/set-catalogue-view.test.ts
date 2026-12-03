import { describe, expect, it } from "vitest";
import type { SetCard } from "./set-catalog.js";
import { coveragePercent, filterCatalogue, summarizeSetMarket } from "./set-catalogue-view.js";

const cards: SetCard[] = [
  { collectorNumber: "6", name: "Captain Benjamin Sisko", flavorName: "Benjamin Sisko, Emissary", rarity: "rare", colours: ["W"], typeLine: "Creature", imageUri: null },
  { collectorNumber: "60", name: "Télescope", flavorName: null, rarity: "rare", colours: [], typeLine: "Artifact", imageUri: null },
  { collectorNumber: "106a", name: "Defiant", flavorName: null, rarity: "common", colours: [], typeLine: "Artifact", imageUri: null },
  { collectorNumber: "30", name: "Unavailable", flavorName: null, rarity: "mythic", colours: [], typeLine: "Artifact", imageUri: null },
];

describe("set catalogue search and market overview", () => {
  it("searches names and matches collector numbers without partial number matches", () => {
    expect(filterCatalogue(cards, " telescope ")).toEqual([cards[1]]);
    expect(filterCatalogue(cards, "#006")).toEqual([cards[0]]);
    expect(filterCatalogue(cards, "106A")).toEqual([cards[2]]);
    expect(filterCatalogue(cards, "#999")).toEqual([]);
  });

  it("finds a card by the name printed on it as well as its oracle name", () => {
    expect(filterCatalogue(cards, "emissary")).toEqual([cards[0]]);
    expect(filterCatalogue(cards, "captain benjamin")).toEqual([cards[0]]);
  });

  it("sums only available prices and reports the highest market low and fewest sellers", () => {
    const offers = new Map([
      ["6", { price: 40.10, sellerCount: 3, href: "/cards/captain-benjamin-sisko?printing=sisko-soa" }],
      ["60", { price: 0.20, sellerCount: 1 }],
      ["106a", { price: 2.37, sellerCount: 1, href: "/cards/defiant?printing=defiant-soa" }],
    ]);
    expect(summarizeSetMarket(cards, offers)).toEqual({
      available: 3,
      lowestCombinedCents: 4267,
      mostExpensive: { name: "Benjamin Sisko, Emissary", price: 40.10, sellerCount: 3, href: "/cards/captain-benjamin-sisko?printing=sisko-soa" },
      fewestSellers: { name: "Defiant", price: 2.37, sellerCount: 1, href: "/cards/defiant?printing=defiant-soa" },
      fewestSellersTies: 2,
    });
  });

  it("takes the link of the tied card it actually reports", () => {
    const offers = new Map([
      ["6", { price: 1.00, sellerCount: 1, href: "/cards/sisko-soa?printing=cheap-soa" }],
      ["106a", { price: 9.00, sellerCount: 1, href: "/cards/defiant-soa?printing=dear-soa" }],
    ]);
    const market = summarizeSetMarket(cards.slice(0, 3), offers);
    expect(market.fewestSellersTies).toBe(2);
    expect(market.fewestSellers).toEqual({ name: "Defiant", price: 9, sellerCount: 1, href: "/cards/defiant-soa?printing=dear-soa" });
  });

  it("does not round a nearly complete set up to 100%", () => {
    expect(coveragePercent(5741, 5742).label).toBe("99.9%");
    expect(coveragePercent(42, 42).label).toBe("100%");
    expect(coveragePercent(0, 0).label).toBe("0%");
  });
});
