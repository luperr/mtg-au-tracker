import { describe, expect, it } from "vitest";
import { cardNames } from "./card-names.js";

describe("cardNames", () => {
  it("leads with the printed name of a reskin", () => {
    expect(cardNames("Zilortha, Strength Incarnate", "Godzilla, King of the Monsters"))
      .toEqual({ primary: "Godzilla, King of the Monsters", secondary: "Zilortha, Strength Incarnate" });
  });

  it("shows one name for a normal printing", () => {
    for (const flavorName of [undefined, null, "", "Lightning Bolt"]) {
      expect(cardNames("Lightning Bolt", flavorName)).toEqual({ primary: "Lightning Bolt", secondary: null });
    }
  });
});
