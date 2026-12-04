import { describe, expect, it } from "vitest";
import { mapEntry } from "./mtgmate.js";
import { CardMatcher } from "../matching/card-matcher.js";

const entry = { uuid: "fixture", name: "Crop Rotation (輪作)", price: 4200, set_name: "Mystical Archive",
  set_code: "soa", rarity: "rare", quantity: 0, finish: "Nonfoil", condition: "Regular",
  link_path: "/cards/Crop_Rotation/SOA/116:ja" };
describe("MTG Mate localized printings", () => {
  it("preserves Japanese language, collector number, finish, price and stock", () => {
    expect(mapEntry(entry)).toMatchObject({ language: "ja", collectorNumber: "116", finish: "nonfoil", isFoil: false,
      price: "42.00", inStock: false, sourceUrl: "https://www.mtgmate.com.au/cards/Crop_Rotation/SOA/116:ja" });
    expect(mapEntry({ ...entry, finish: "Foil", price: 27000, quantity: 2, link_path: "/cards/Crop_Rotation/SOA/181:foil:ja" }))
      .toMatchObject({ language: "ja", collectorNumber: "181", finish: "foil", isFoil: true, price: "270.00", inStock: true });
    expect(mapEntry({ ...entry, link_path: "/cards/Crop_Rotation/SOA/51" }).language).toBe("en");
  });
  it("cannot fall back to the English artwork when Japanese identifiers are missing", () => {
    const m = new CardMatcher();
    const base = { id: "english", cardName: "Crop Rotation", setCode: "soa", setName: "Mystical Archive",
      collectorNumber: "51", isFoil: false, language: "en" };
    m.buildForTesting([base]);
    expect(m.match(mapEntry(entry), true).printingId).toBeNull();
    m.buildForTesting([base, { ...base, id: "japanese", collectorNumber: "116", language: "ja" }]);
    expect(m.match(mapEntry(entry), true).printingId).toBe("japanese");
  });
});
