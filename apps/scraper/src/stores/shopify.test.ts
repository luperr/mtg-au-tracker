import { describe, it, expect } from "vitest";
import { isTokenOrEmblem, mapProduct } from "./shopify.js";
import type { ShopifyStoreConfig } from "./stores.config.js";
import { CardMatcher } from "../matching/card-matcher.js";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function product(title: string, product_type = "") {
  return { id: 1, title, handle: "", product_type, tags: [], options: [], variants: [] };
}

// ─── isTokenOrEmblem ──────────────────────────────────────────────────────────

describe("isTokenOrEmblem", () => {
  it("returns false for a normal card", () => {
    expect(isTokenOrEmblem(product("Lightning Bolt"))).toBe(false);
  });

  it("returns true when title contains 'token'", () => {
    expect(isTokenOrEmblem(product("Elemental Token"))).toBe(true);
  });

  it("returns true when title contains 'emblem'", () => {
    expect(isTokenOrEmblem(product("Garruk Emblem"))).toBe(true);
  });

  it("is case-insensitive for token", () => {
    expect(isTokenOrEmblem(product("TOKEN CREATURE"))).toBe(true);
  });

  it("is case-insensitive for emblem", () => {
    expect(isTokenOrEmblem(product("EMBLEM: Liliana"))).toBe(true);
  });

  it("returns true when product_type is 'token'", () => {
    expect(isTokenOrEmblem(product("Llanowar Elves", "token"))).toBe(true);
  });

  it("returns true when product_type is 'Token' (case-insensitive)", () => {
    expect(isTokenOrEmblem(product("Llanowar Elves", "Token"))).toBe(true);
  });

  // DFC regression — the bug we fixed
  it("returns false for DFC card with // in title", () => {
    expect(isTokenOrEmblem(product("Delver of Secrets // Insectile Aberration"))).toBe(false);
  });

  it("returns false for another DFC card", () => {
    expect(isTokenOrEmblem(product("Commit // Memory"))).toBe(false);
  });

  it("returns false for a card whose name contains 'token' as a substring but not a word", () => {
    // 'tokenization' should not match \btoken\b
    expect(isTokenOrEmblem(product("Tokenization"))).toBe(false);
  });
});

describe("mapProduct — art cards", () => {
  it("skips an art card whose title the parser would strip to the real card's name", () => {
    const config: ShopifyStoreConfig = { id: "s", baseUrl: "https://s.example", collectionHandle: null, titleFormat: "all-in-title" };
    expect(mapProduct(arcaneProduct("Lightning Bolt (Art Series)", ["Normal"]), config)).toEqual([]);
  });
});

describe("Shopify printing identity", () => {
  it("keeps GUF's location stock on the Japanese printing and separates same-name variants", () => {
    const setName = "Secrets of Strixhaven Mystical Archive";
    const config: ShopifyStoreConfig = { id: "guf", baseUrl: "https://guf.example", collectionHandle: null, locationVariants: true };
    const variants = [
      { id: 1, title: "Bendigo", sku: "SOA-116-JA-NF-1", price: "32.90", available: false },
      { id: 2, title: "Geelong", sku: "SOA-116-JA-NF-2", price: "32.90", available: true },
      { id: 3, title: "Bendigo", sku: "SOA-51-EN-NF-1", price: "5.00", available: true },
    ].map((variant) => ({ ...variant, inventory_quantity: 0, option1: variant.title, option2: null, option3: null }));
    const cards = mapProduct({ ...product(`Crop Rotation [${setName}]`), variants }, config);
    const matcher = new CardMatcher();
    const entry = { cardName: "Crop Rotation", setCode: "soa", setName, isFoil: false };
    matcher.buildForTesting([
      { ...entry, id: "english", collectorNumber: "51", language: "en" },
      { ...entry, id: "japanese", collectorNumber: "116", language: "ja" },
    ]);
    expect(cards.map((card) => [matcher.match(card).printingId, card.price, card.inStock])).toEqual([
      ["japanese", "32.90", true],
      ["english", "5.00", true],
    ]);
    expect(matcher.match({ ...cards[0], collectorNumber: "51" }).printingId).toBeNull();
  });

  it("extracts a Japanese artwork title with or without a Shopify SKU", () => {
    const config: ShopifyStoreConfig = { id: "s", baseUrl: "https://s.example", collectionHandle: null };
    for (const sku of ["MTG-SOA-116-OPGHCYS0EQ", ""]) {
      const listing = arcaneProduct("Crop Rotation (JP Alternate Art) - Secrets of Strixhaven Mystical Archive", ["Normal"]);
      listing.variants[0].sku = sku;
      expect(mapProduct(listing, config)).toEqual([expect.objectContaining({
        rawName: "Crop Rotation", language: "ja", finish: "nonfoil",
        setName: "Secrets of Strixhaven Mystical Archive",
      })]);
    }
  });
});

// ─── mapProduct — Arcane Alfred (set-slash-collector dialect, finish from
// the "Treatment" option) ─────────────────────────────────────────────────────

const arcaneConfig: ShopifyStoreConfig = {
  id: "arcane_alfred",
  baseUrl: "https://www.arcanealfred.com.au",
  collectionHandle: null,
  titleFormat: "set-slash-collector",
  ignoreFoilTags: true,
};

function arcaneProduct(title: string, finishes: string[], product_type = "Land", tags: string[] = []) {
  return {
    id: 1,
    title,
    handle: "test",
    product_type,
    tags,
    options: [{ name: "Condition", values: ["Near Mint"] }, { name: "Treatment", values: finishes }],
    variants: finishes.map((finish, i) => ({
      id: i, title: `Near Mint / ${finish}`, price: "2.00", sku: "B61B091C-48B4-46F3-94CA-2C941170B5F9",
      available: true, inventory_quantity: 0, option1: "Near Mint", option2: finish, option3: null,
    })),
  };
}

describe("mapProduct — Arcane Alfred titles", () => {
  it("reads set and collector from the title and finish from the Treatment option", () => {
    const cards = mapProduct(arcaneProduct("Shipwreck Marsh FRA/401", ["Regular", "Foil", "Etched"]), arcaneConfig);
    expect(cards.map((c) => [c.rawName, c.setCode, c.collectorNumber, c.finish, c.isFoil])).toEqual([
      ["Shipwreck Marsh", "fra", "401", "nonfoil", false],
      ["Shipwreck Marsh", "fra", "401", "foil", true],
      ["Shipwreck Marsh", "fra", "401", "etched", true],
    ]);
  });

  // The store tags a product "Foil" when any of its variants is foil.
  it("ignores a product-level Foil tag in favour of each variant's Treatment", () => {
    const cards = mapProduct(arcaneProduct("Forest FRA/395", ["Regular", "Foil"], "Basic Land — Forest", ["Foil", "Land"]), arcaneConfig);
    expect(cards.map((c) => c.finish)).toEqual(["nonfoil", "foil"]);
  });

  // Tokens and emblems aren't imported from Scryfall; this store puts the full type line in product_type.
  it("skips a token or emblem whose title doesn't say so", () => {
    expect(mapProduct(arcaneProduct("Treasure TFRA/15", ["Regular"], "Token Artifact — Treasure"), arcaneConfig)).toEqual([]);
    expect(mapProduct(arcaneProduct("Ajani, Adversary of Tyrants TMKM/20", ["Regular"], "Emblem — Ajani"), arcaneConfig)).toEqual([]);
  });

  it("skips a product whose title isn't a single's", () => {
    expect(mapProduct(arcaneProduct("Foundations Play Booster", ["Regular"], "Booster"), arcaneConfig)).toEqual([]);
  });
});

// ─── mapProduct — Mega Games title parsing (exercises the standard-dialect
// dispatch path end-to-end, including tag/SKU foil resolution) ───────────────

const megaConfig: ShopifyStoreConfig = {
  id: "mega_games",
  baseUrl: "https://www.megagames.com.au",
  collectionHandle: "mtg-singles",
};

function megaProduct(title: string, sku: string, tags: string[] = [], available = true) {
  return {
    id: 1,
    title,
    handle: "test",
    product_type: "Single Cards",
    tags,
    options: [{ name: "Title", values: ["Default Title"] }],
    variants: [{ id: 1, title: "Default Title", price: "5.00", sku, available, inventory_quantity: 1, option1: "Default Title", option2: null, option3: null }],
  };
}

describe("mapProduct — Mega Games titles", () => {
  it("extracts card name, set, and collector from standard title with Format C SKU", () => {
    const cards = mapProduct(megaProduct(
      "Prismari Charm (Foil) #0211 M U [SOS]",
      "SOS-U-M-0211-F",
      ["Uncommon", "Foil", "Magic Single Cards", "Secrets of Strixhaven", "SOS"],
    ), megaConfig);
    expect(cards).toHaveLength(1);
    expect(cards[0].rawName).toBe("Prismari Charm");
    expect(cards[0].setCode).toBe("sos");
    expect(cards[0].collectorNumber).toBe("211");
    expect(cards[0].isFoil).toBe(true);
  });

  it("extracts from title when SKU is absent (no-SKU product)", () => {
    const cards = mapProduct(megaProduct(
      "Blazing Firesinger // Seething Song #0109 R U [SOS]",
      "",
      ["Uncommon", "Non-Foil", "Magic Single Cards", "Secrets of Strixhaven", "SOS"],
    ), megaConfig);
    expect(cards).toHaveLength(1);
    expect(cards[0].rawName).toBe("Blazing Firesinger // Seething Song");
    expect(cards[0].setCode).toBe("sos");
    expect(cards[0].collectorNumber).toBe("109");
    expect(cards[0].isFoil).toBe(false);
  });

  it("extracts foil from 'Foil' tag for no-SKU product", () => {
    const cards = mapProduct(megaProduct(
      "Lorehold Charm (Foil) #0200 M U [SOS]",
      "",
      ["Uncommon", "Foil", "Magic Single Cards", "Secrets of Strixhaven", "SOS"],
    ), megaConfig);
    expect(cards).toHaveLength(1);
    expect(cards[0].isFoil).toBe(true);
    expect(cards[0].rawName).toBe("Lorehold Charm");
  });

  it("uses rightmost bracket as set code for two-bracket titles (no-SKU)", () => {
    const cards = mapProduct(megaProduct(
      "Scour for Scrap #0073 Bu U [EOE] [EOS]",
      "",
      ["Uncommon", "Non-Foil", "Magic Single Cards"],
    ), megaConfig);
    expect(cards).toHaveLength(1);
    expect(cards[0].rawName).toBe("Scour for Scrap");
    expect(cards[0].setCode).toBe("eos");
    expect(cards[0].collectorNumber).toBe("73");
  });

  it("uses rightmost bracket as set code for two-bracket titles (with Bu SKU)", () => {
    const cards = mapProduct(megaProduct(
      "Stock Up (Japanese Borderless) #0089 Bu U [SOS] [SOA]",
      "SOA-U-Bu-0089-N",
      ["Uncommon", "Non-Foil", "Magic Single Cards"],
    ), megaConfig);
    expect(cards).toHaveLength(1);
    expect(cards[0].rawName).toBe("Stock Up");
    expect(cards[0].setCode).toBe("soa");
    expect(cards[0].collectorNumber).toBe("89");
    expect(cards[0].isFoil).toBe(false);
  });

  it("strips Borderless parenthetical entirely from card name", () => {
    const cards = mapProduct(megaProduct(
      "Repel Calamity (Japanese Borderless) #0073 W U [SOS] [SOA]",
      "SOA-U-W-0073-N",
      ["Uncommon", "Non-Foil"],
    ), megaConfig);
    expect(cards).toHaveLength(1);
    expect(cards[0].rawName).toBe("Repel Calamity");
  });

  it("handles empty parens in title", () => {
    const cards = mapProduct(megaProduct(
      "Godless Shrine () #0280 L R [EOE]",
      "",
      ["Rare", "Non-Foil"],
    ), megaConfig);
    expect(cards).toHaveLength(1);
    expect(cards[0].rawName).toBe("Godless Shrine");
    expect(cards[0].collectorNumber).toBe("280");
    expect(cards[0].setCode).toBe("eoe");
  });

  it("handles DFC card names", () => {
    const cards = mapProduct(megaProduct(
      "Studious First-Year // Rampant Growth (Foil) #0162 G C [SOS]",
      "SOS-C-G-0162-F",
      ["Common", "Foil"],
    ), megaConfig);
    expect(cards).toHaveLength(1);
    expect(cards[0].rawName).toBe("Studious First-Year // Rampant Growth");
    expect(cards[0].setCode).toBe("sos");
    expect(cards[0].collectorNumber).toBe("162");
    expect(cards[0].isFoil).toBe(true);
  });

  it("full art product with SKU is not skipped (hasSkuMatch overrides isSkippedVariant)", () => {
    const cards = mapProduct(megaProduct(
      "Plains (Full Art) #0267 L C [SOS]",
      "SOS-C-L-0267-N",
      ["Common", "Full Art", "Non-Foil"],
    ), megaConfig);
    expect(cards).toHaveLength(1);
    expect(cards[0].rawName).toBe("Plains");
    expect(cards[0].setCode).toBe("sos");
    expect(cards[0].collectorNumber).toBe("267");
  });
});
