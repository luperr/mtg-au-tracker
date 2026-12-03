import { describe, expect, it } from "vitest";
import { cardNames } from "./card-names";

describe("cardNames", () => {
  it("leads with the name printed on the card and keeps the oracle name beneath", () => {
    expect(cardNames("Empress Galina", "Empress Sato, Terran Tyrant")).toEqual({
      primary: "Empress Sato, Terran Tyrant",
      secondary: "Empress Galina",
    });
  });

  it("leaves an ordinary printing with one name", () => {
    expect(cardNames("Lightning Bolt")).toEqual({ primary: "Lightning Bolt", secondary: null });
    expect(cardNames("Lightning Bolt", null)).toEqual({ primary: "Lightning Bolt", secondary: null });
    expect(cardNames("Lightning Bolt", "   ")).toEqual({ primary: "Lightning Bolt", secondary: null });
  });

  it("does not repeat the name when a printing's alternate name matches it", () => {
    expect(cardNames("Ghidorah, King of the Cosmos", "Ghidorah, King of the Cosmos")).toEqual({
      primary: "Ghidorah, King of the Cosmos",
      secondary: null,
    });
  });

  it("trims a padded alternate name", () => {
    expect(cardNames("Illuna, Apex of Wishes", "  Ghidorah, King of the Cosmos ").primary)
      .toBe("Ghidorah, King of the Cosmos");
  });
});
