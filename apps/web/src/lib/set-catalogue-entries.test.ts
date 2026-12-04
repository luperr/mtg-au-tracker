import { describe, expect, it } from "vitest";
import type { SetCard } from "./set-catalog.js";
import { expandCatalogueFinishes } from "./set-catalogue-entries.js";
import { orderChecklist } from "./set-checklist-sort.js";
import { summarizeSetMarket } from "./set-catalogue-view.js";

const deepSpace: SetCard = { collectorNumber: "479", name: "Deep Space 9", flavorName: null,
  rarity: "mythic", colours: [], typeLine: "Artifact", imageUri: null };
const other: SetCard = { ...deepSpace, collectorNumber: "509", name: "Death Is Irrelevant" };

describe("catalogue finish entries", () => {
  it("keeps the same collector number's foil and non-foil at their own price positions", () => {
    const entries = expandCatalogueFinishes([deepSpace, other], [
      { collectorNumber: "479", finish: "nonfoil", price: "93.75" },
      { collectorNumber: "479", finish: "foil", price: "110.71" },
      { collectorNumber: "509", finish: "foil", price: "111.00" },
    ]);
    const prices = new Map(entries.map((entry) => [entry.entryKey, entry.price!]));
    const ordered = orderChecklist(entries, "price", "desc", prices, (entry) => entry.entryKey);
    expect(ordered.map((entry) => [entry.collectorNumber, entry.finish, entry.price])).toEqual([
      ["509", "foil", 111], ["479", "foil", 110.71], ["479", "nonfoil", 93.75],
    ]);
    expect(new Set(entries.map((entry) => entry.entryKey)).size).toBe(3);
  });

  it("sorts all finishes before pagination, including a foil from beyond the first page", () => {
    const cards = Array.from({ length: 31 }, (_, index) => ({ ...deepSpace, collectorNumber: String(index + 1) }));
    const entries = expandCatalogueFinishes(cards, [
      ...cards.map((card) => ({ collectorNumber: card.collectorNumber, finish: "nonfoil" as const, price: "1.00" })),
      { collectorNumber: "31", finish: "foil", price: "110.71" },
    ]);
    const prices = new Map(entries.map((entry) => [entry.entryKey, entry.price!]));
    const page = orderChecklist(entries, "price", "desc", prices, (entry) => entry.entryKey).slice(0, 30);
    expect(page[0]).toMatchObject({ collectorNumber: "31", finish: "foil", price: 110.71 });
  });

  it("keeps foil-only and untracked entries, with unavailable finishes last in either price direction", () => {
    const entries = expandCatalogueFinishes([deepSpace, other], [
      { collectorNumber: "479", finish: "foil", price: "110.71" },
      { collectorNumber: "479", finish: "etched", price: null },
    ]);
    expect(entries.map((entry) => entry.finish)).toEqual(["foil", "etched", null]);
    const prices = new Map([["479:foil", 110.71]]);
    for (const direction of ["asc", "desc"] as const) {
      expect(orderChecklist(entries, "price", direction, prices, (entry) => entry.entryKey)[0].finish).toBe("foil");
    }
  });

  it("does not inflate collector-based market availability or combined cost", () => {
    const cards = [deepSpace];
    const entries = expandCatalogueFinishes(cards, [
      { collectorNumber: "479", finish: "nonfoil", price: "93.75" },
      { collectorNumber: "479", finish: "foil", price: "110.71" },
    ]);
    expect(entries).toHaveLength(2);
    expect(cards).toEqual([deepSpace]);
    const market = summarizeSetMarket(cards, new Map([["479", { price: 93.75, sellerCount: 4 }]]));
    expect(market.available).toBe(1);
    expect(market.lowestCombinedCents).toBe(9375);
  });
});
