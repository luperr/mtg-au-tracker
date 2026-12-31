import { describe, it, expect } from "vitest";
import { parseDotSeparatedTitle } from "./dot-separated.js";
import type { ShopifyProduct } from "../shopify-types.js";

const product = (title: string, tags = ["cond-nm", "game-mtg"]): ShopifyProduct => ({
  id: 1, title, handle: "h", product_type: "Magic: The Gathering single", tags, options: [], variants: [],
});
const parse = (title: string, tags?: string[]) => parseDotSeparatedTitle(product(title, tags));

// Fixtures are real titles from the live store.
describe("dot-separated (Cards on Cards on Cards)", () => {
  it("reads name and set", () => {
    expect(parse("Scalding Tarn (Extended Art) · Modern Horizons 2")).toMatchObject({
      cardName: "Scalding Tarn", setName: "Modern Horizons 2", collectorNumber: null, titleFoil: false, titleFinish: "nonfoil",
    });
  });

  it("reads the collector number on either side of the treatment", () => {
    expect(parse("Shang-Chi, Master of Kung Fu (Borderless) (0396) · Marvel Super Heroes · Foil")).toMatchObject({
      cardName: "Shang-Chi, Master of Kung Fu", setName: "Marvel Super Heroes", collectorNumber: "396", titleFinish: "foil",
    });
    expect(parse("Thor, God of Thunder (0338) (Borderless) · Marvel Super Heroes · Foil")).toMatchObject({
      cardName: "Thor, God of Thunder", collectorNumber: "338",
    });
  });

  it("tells etched from other foils", () => {
    expect(parse("Tide Shaper (Retro Frame) (394) · Modern Horizons 2 · Etched Foil")?.titleFinish).toBe("etched");
    expect(parse("Flame of Anor (Borderless) · The Hobbit · Surge Foil")?.titleFinish).toBe("foil");
  });

  it("doesn't take a finish for the set when the set is missing", () => {
    expect(parse("Underworld Breach · Foil")).toMatchObject({ cardName: "Underworld Breach", setName: null, titleFoil: true });
    expect(parse("Ouroboroid")).toMatchObject({ cardName: "Ouroboroid", setName: null, titleFoil: false });
  });

  it("keeps both faces of a double-faced card", () => {
    expect(parse("Shrouded Shepherd // Cleave Shadows · Wilds of Eldraine · Foil")?.cardName).toBe("Shrouded Shepherd // Cleave Shadows");
  });

  it("drops the collector number from // titles, where it may be a token's", () => {
    expect(parse("Spirit // Cat (0001) Doubled-Sided · Foundations")?.collectorNumber).toBeNull();
    expect(parse("Bilbo, Luckwearer // Burglar's Plot (32) · The Hobbit")).toMatchObject({
      cardName: "Bilbo, Luckwearer // Burglar's Plot", collectorNumber: null,
    });
  });

  it("skips graded, signed and art cards", () => {
    expect(parse("Rodolf Duskbringer (signed by artist Billy Christian) · PSA 10 graded")).toBeNull();
    expect(parse("Zoyowa Lava-Tongue (Special) · Art Series: The Lost Caverns of Ixalan")).toBeNull();
  });

  it("skips anything not tagged Near Mint, including bundles", () => {
    expect(parse("Scalding Tarn · Modern Horizons 2", ["cond-lp"])).toBeNull();
    expect(parse("Basic land bundle: Swamp", ["game-mtg"])).toBeNull();
  });
});
