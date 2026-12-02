import { describe, expect, it } from "vitest";
import { findWantedItem, toWantListItem } from "./want-list-item.js";

function saved(printingMode: "any" | "exact") {
  return toWantListItem({ printingId: "foil-alt", storeId: "old-store", storeName: "Old store", priceAud: 5,
    url: "https://old.example/card", setName: "Set", setCode: "set", rarity: "rare", isFoil: true,
    shippingAud: null, condition: "NM", imageUri: null },
    { cardId: "card", cardSlug: "card", cardName: "Card" }, { printingMode });
}

describe("want-list indicators", () => {
  it("recognizes an exact printing across stores and on the general card page", () => {
    const item = saved("exact");
    expect(findWantedItem([item], "card", "foil-alt")).toBe(item);
    expect(findWantedItem([item], "card")).toBe(item);
    expect(findWantedItem([item], "card", "standard")).toBeUndefined();
    expect(findWantedItem([item], "other-card", "foil-alt")).toBeUndefined();
  });
  it("recognizes any-printing wants on all variants, including legacy saved items", () => {
    const item = saved("any");
    expect(findWantedItem([item], "card", "standard")).toBe(item);
    const legacy = { ...item, printingMode: undefined };
    expect(findWantedItem([legacy], "card", "standard")).toBe(legacy);
  });
});
