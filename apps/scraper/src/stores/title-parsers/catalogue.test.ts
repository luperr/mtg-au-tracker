import { describe, expect, it } from "vitest";
import { parseCatalogueTitle } from "./catalogue.js";
import type { ShopifyProduct } from "../shopify-types.js";

function product(title: string): ShopifyProduct {
  return { id: 1, title, handle: "sample", product_type: "Singles", tags: [], options: [], variants: [] };
}

describe("retailer title regressions", () => {
  it("keeps the real name, set and foil of Urban Empire's alternate-name printing", () => {
    expect(parseCatalogueTitle(product("Khan, Engineered Evil - Sheoldred, the Apocalypse (Borderless Foil) - Star Trek: Stardates (SDS)"), "collector-set-title"))
      .toMatchObject({ cardName: "Sheoldred, the Apocalypse", setCode: "sds", collectorNumber: null,
        titleFinish: "foil", treatment: "borderless" });
  });

  it("extracts HOKO's named treatment and set without inventing a collector number", () => {
    expect(parseCatalogueTitle(product("Cecil, Dark Knight (Borderless) Final Fantasy Magic: The Gathering NM"), "collector-set-title"))
      .toMatchObject({ cardName: "Cecil, Dark Knight", setName: "Final Fantasy",
        collectorNumber: null, titleFinish: "nonfoil", treatment: "borderless" });
  });

  it("does not substitute English artwork for HOKO's Japanese alternate artwork", () => {
    expect(parseCatalogueTitle(product("Abrade (JP Alternate Art) Secrets of Strixhaven Magic: The Gathering NM"), "collector-set-title")).toMatchObject({ cardName: "Abrade", setName: "Secrets of Strixhaven" });
  });
});


describe("additional Shopify retailer formats", () => {
  it.each([
    ["[Foil] Arcane Signet (P30M #1P)", "Arcane Signet", "p30m", "1P", null, "foil"],
    ["Magic The Gathering - Spectator Seating R 0664 CMM Borderless", "Spectator Seating", "cmm", "664", null, null],
    ["MTG Planar Nexus Commander: Modern Horizons 3 #0080 Extended Art Regular", "Planar Nexus", null, "80", "Commander: Modern Horizons 3", null],
    ["Stonecoil Serpent R Throne of Eldraine 235 NM", "Stonecoil Serpent", null, "235", "Throne of Eldraine", null],
    ["The Legend of Yangchen (Borderless) 354 M TLA - NM", "The Legend of Yangchen", "tla", "354", null, null],
    ["Field of Souls VOC-86/5075 (The List Reprints)", "Field of Souls", null, "VOC-86", "The List Reprints", null],
    ["Plains 0253 253 (Teenage Mutant Ninja Turtles) - Full Art Foil", "Plains", null, "253", "Teenage Mutant Ninja Turtles", "foil"],
    ["Samut Tyrant of Naktamun 220 (Promo Pack: Reality Fracture)", "Samut Tyrant of Naktamun", null, "220p", "Reality Fracture Promos", null],
    ["Buried Alive [MH3 - 273]", "Buried Alive", "mh3", "273", null, null],
    ["Bloodfell Caves 259/291 (Foundations) - Foil", "Bloodfell Caves", null, "259", "Foundations", "foil"],
    ["Watery Grave 306 (Star Trek) - Foil", "Watery Grave", null, "306", "Star Trek", "foil"],
    ["Metallic Mimic (Borderless) 16 Mythic | Teenage Mutant Ninja Turtles Source Material", "Metallic Mimic", null, "16", "Teenage Mutant Ninja Turtles Source Material", null],
    ["Lifestream's Blessing (Surge Foil) [FINAL FANTASY Commander]", "Lifestream's Blessing", null, null, "FINAL FANTASY Commander", "foil"],
    ["Heroic Intervention 79 (Marvel Universe Eternal-Legal) - Borderless Foil", "Heroic Intervention", null, "79", "Marvel Universe Eternal-Legal", "foil"],
    ["MTG - Training Center 358/361 - Commander Legends Rare English NM", "Training Center", null, "358", "Commander Legends", null],
  ])("parses %s", (title, cardName, setCode, collectorNumber, setName, titleFinish) => {
    expect(parseCatalogueTitle(product(title!), "retailer-catalogue")).toMatchObject({ cardName, setCode, collectorNumber, setName, titleFinish });
  });
  it("rejects sealed products", () => {
    expect(parseCatalogueTitle(product("Magic Collector Booster Box"), "retailer-catalogue")).toBeNull();
  });
});
