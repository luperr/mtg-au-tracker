import type { ScrapedCard } from "@mtg-au/shared";
import { describe, it, expect, beforeEach } from "vitest";
import { CardMatcher } from "./card-matcher.js";

// ─── Fixture data ─────────────────────────────────────────────────────────────
//
// A minimal in-memory card catalogue used across all tests.
// Real Scryfall IDs are not required — we only test matching logic.

const LIGHTNING_BOLT_M10_NF = {
  id: "lb-m10-nf",
  setCode: "m10",
  setName: "Magic 2010",
  collectorNumber: "149",
  isFoil: false,
  cardName: "Lightning Bolt",
};
const LIGHTNING_BOLT_M10_F = {
  id: "lb-m10-f",
  setCode: "m10",
  setName: "Magic 2010",
  collectorNumber: "149",
  isFoil: true,
  cardName: "Lightning Bolt",
};
// A second set printing of Lightning Bolt (e.g. M11)
const LIGHTNING_BOLT_M11_NF = {
  id: "lb-m11-nf",
  setCode: "m11",
  setName: "Magic 2011",
  collectorNumber: "149",
  isFoil: false,
  cardName: "Lightning Bolt",
};
// A borderless variant (high collector number) in the same set
const TARMOGOYF_FST_NF = {
  id: "tgoyf-fst-nf",
  setCode: "fst",
  setName: "Future Sight",
  collectorNumber: "153",
  isFoil: false,
  borderColor: null,
  frameEffects: [] as string[],
  cardName: "Tarmogoyf",
};
const TARMOGOYF_FST_BORDERLESS = {
  id: "tgoyf-fst-brd",
  setCode: "fst",
  setName: "Future Sight",
  collectorNumber: "310",
  isFoil: false,
  borderColor: "borderless",   // enables byTreatment("borderless") filter
  frameEffects: [] as string[],
  cardName: "Tarmogoyf",
};
// DFC card
const DELVER_ISD_NF = {
  id: "delver-isd-nf",
  setCode: "isd",
  setName: "Innistrad",
  collectorNumber: "51",
  isFoil: false,
  cardName: "Delver of Secrets // Insectile Aberration",
};
const DELVER_ISD_F = {
  id: "delver-isd-f",
  setCode: "isd",
  setName: "Innistrad",
  collectorNumber: "51",
  isFoil: true,
  cardName: "Delver of Secrets // Insectile Aberration",
};

const ALL_ENTRIES = [
  LIGHTNING_BOLT_M10_NF,
  LIGHTNING_BOLT_M10_F,
  LIGHTNING_BOLT_M11_NF,
  TARMOGOYF_FST_NF,
  TARMOGOYF_FST_BORDERLESS,
  DELVER_ISD_NF,
  DELVER_ISD_F,
];

// ─── Setup ────────────────────────────────────────────────────────────────────

let matcher: CardMatcher;

beforeEach(() => {
  matcher = new CardMatcher();
  matcher.buildForTesting(ALL_ENTRIES);
});

// ─── Level 0 — set + collector + foil ─────────────────────────────────────────

describe("Level 0 — set_collector", () => {
  it("requires exact identifiers for strict stores and refuses mismatched finish or Scryfall ID", () => {
    const card = {
      rawName: "Lightning Bolt", setCode: "m10", setName: null, collectorNumber: "0149",
      isFoil: false, price: "1.00", priceType: "sell" as const, condition: "NM",
      inStock: true, sourceUrl: "https://example.com",
    };
    expect(matcher.match(card, true).printingId).toBe("lb-m10-nf");
    expect(matcher.match({ ...card, collectorNumber: null }, true).printingId).toBe("lb-m10-nf");
    expect(matcher.match({ ...card, rawName: "Tarmogoyf", setCode: "fst", collectorNumber: null }, true).printingId).toBeNull();
    expect(matcher.match({ ...card, rawName: "Tarmogoyf", setCode: "fst", collectorNumber: null, treatment: "borderless" }, true).printingId).toBe("tgoyf-fst-brd");
    expect(matcher.match({ ...card, finish: "etched" }, true).printingId).toBeNull();
    expect(matcher.match({ ...card, scryfallId: "incorrect-id" }, true).printingId).toBeNull();
  });

  it("matches nonfoil via set+collector+foil", () => {
    const result = matcher.match({
      rawName: "Lightning Bolt",
      setCode: "m10",
      collectorNumber: "149",
      isFoil: false,
      price: "1.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result.matchType).toBe("set_collector");
    expect(result.printingId).toBe("lb-m10-nf");
    expect(result.confidence).toBe(1.0);
  });

  it("matches foil via set+collector+foil", () => {
    const result = matcher.match({
      rawName: "Lightning Bolt",
      setCode: "m10",
      collectorNumber: "149",
      isFoil: true,
      price: "3.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result.matchType).toBe("set_collector");
    expect(result.printingId).toBe("lb-m10-f");
  });

  it("rejects a listing when its collector number does not identify the printing", () => {
    const result = matcher.match({
      rawName: "Lightning Bolt",
      setCode: "m10",
      collectorNumber: "999",
      isFoil: false,
      price: "1.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result.matchType).toBe("unmatched");
  });

  // Raptor listed "Strike It Rich (Retro Frame) 12 Foil Uncommon Modern Horizons 2 NM/M";
  // MH2 #12 is Esper Sentinel. The collector number must not win over the name.
  describe("name cross-check", () => {
    const ESPER_SENTINEL_MH2_F = {
      id: "esper-mh2-f", setCode: "mh2", setName: "Modern Horizons 2",
      collectorNumber: "12", isFoil: true, cardName: "Esper Sentinel",
    };
    const STRIKE_IT_RICH_MH2_F = {
      id: "sir-mh2-f", setCode: "mh2", setName: "Modern Horizons 2",
      collectorNumber: "141", isFoil: true, cardName: "Strike It Rich",
    };
    const base = {
      price: "12.00", priceType: "sell" as const, condition: "NM",
      inStock: true, sourceUrl: "https://example.com", setName: null,
    };

    beforeEach(() => {
      matcher.buildForTesting([ESPER_SENTINEL_MH2_F, STRIKE_IT_RICH_MH2_F]);
    });

    it("rejects a set+collector hit whose name is a different card", () => {
      const result = matcher.match({
        ...base, rawName: "Strike It Rich", setCode: "mh2", collectorNumber: "12", isFoil: true,
      });
      expect(result.printingId).toBe("sir-mh2-f");
      expect(result.matchType).not.toBe("set_collector");
    });

    // Flavour-name-only titles ("Godzilla, King of the Monsters" for Zilortha) name no
    // card in the index, so the collector number is the only evidence left.
    it("keeps a disputed hit when the name identifies no other card", () => {
      const result = matcher.match({
        ...base, rawName: "Sentinel of Esper, the Watcher", setCode: "mh2", collectorNumber: "12", isFoil: true,
      });
      expect(result.printingId).toBe("esper-mh2-f");
      expect(result.matchType).toBe("set_collector");
      expect(result.confidence).toBeLessThan(1);
    });

    it("still accepts a hit with a small typo in the name", () => {
      const result = matcher.match({
        ...base, rawName: "Esper Sentinal", setCode: "mh2", collectorNumber: "12", isFoil: true,
      });
      expect(result.matchType).toBe("set_collector");
      expect(result.printingId).toBe("esper-mh2-f");
    });

    it("accepts a hit whose listing prefixes a flavour name to the real name", () => {
      const result = matcher.match({
        ...base, rawName: "Sentinel of Esper, the Watcher Esper Sentinel", setCode: "mh2", collectorNumber: "12", isFoil: true,
      });
      expect(result.matchType).toBe("set_collector");
      expect(result.printingId).toBe("esper-mh2-f");
    });

    it("ignores 'foil' injected into the listing name", () => {
      const result = matcher.match({
        ...base, rawName: "Esper Foil Sentinel", setCode: "mh2", collectorNumber: "12", isFoil: true,
      });
      expect(result.matchType).toBe("set_collector");
      expect(result.printingId).toBe("esper-mh2-f");
    });

    it("accepts a DFC hit listed by front face only", () => {
      const result = matcher.match({
        ...base, rawName: "Delver of Secrets", setCode: "isd", collectorNumber: "51", isFoil: false,
      });
      expect(result.matchType).toBe("set_collector");
      expect(result.printingId).toBe("delver-isd-nf");
    });

    it("accepts a DFC hit listed by full name", () => {
      const result = matcher.match({
        ...base, rawName: "Delver of Secrets // Insectile Aberration", setCode: "isd", collectorNumber: "51", isFoil: false,
      });
      expect(result.matchType).toBe("set_collector");
      expect(result.printingId).toBe("delver-isd-nf");
    });
  });
});

// ─── Level 1 — exact (name + set + foil) ──────────────────────────────────────

describe("Level 1 — exact", () => {
  it("leaves same-set artwork unmatched when no treatment distinguishes it", () => {
    const result = matcher.match({
      rawName: "Tarmogoyf",
      setCode: "fst",
      collectorNumber: null,
      isFoil: false,
      price: "50.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result).toMatchObject({ matchType: "unmatched", printingId: null });
  });

  it("resolves set from set name index when setCode not provided", () => {
    const result = matcher.match({
      rawName: "Lightning Bolt",
      setCode: null,
      setName: "Magic 2010",
      collectorNumber: null,
      isFoil: false,
      price: "1.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
    });
    // Should resolve "Magic 2010" → "m10" and find a single m10 nonfoil
    expect(result.matchType).toBe("exact");
    expect(result.printingId).toBe("lb-m10-nf");
    expect(result.confidence).toBe(1.0);
  });
});

// ─── Level 2 — name + foil ────────────────────────────────────────────────────

describe("Level 2 — name_foil", () => {
  it("matches single foil candidate across all sets at confidence 0.85", () => {
    // Only one foil Lightning Bolt in our index (m10)
    const result = matcher.match({
      rawName: "Lightning Bolt",
      setCode: null,
      collectorNumber: null,
      isFoil: true,
      price: "3.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result.matchType).toBe("name_foil");
    expect(result.printingId).toBe("lb-m10-f");
    expect(result.confidence).toBe(0.85);
  });

  it("leaves multiple foil reprints unmatched when the set is missing", () => {
    const matcher2 = new CardMatcher();
    matcher2.buildForTesting([
      LIGHTNING_BOLT_M10_F,
      { ...LIGHTNING_BOLT_M10_F, id: "lb-m11-f", setCode: "m11" },
    ]);
    const result = matcher2.match({
      rawName: "Lightning Bolt",
      setCode: null,
      collectorNumber: null,
      isFoil: true,
      price: "3.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result).toMatchObject({ matchType: "unmatched", printingId: null });
  });
});

// ─── Level 3 — name only ──────────────────────────────────────────────────────

describe("Level 3 — name_only", () => {
  it("does not pick an arbitrary nonfoil reprint by name", () => {
    const result = matcher.match({
      rawName: "Lightning Bolt",
      setCode: null,
      collectorNumber: null,
      isFoil: false,
      price: "1.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result).toMatchObject({ matchType: "unmatched", printingId: null });
  });

  it("rejects a foil listing if only nonfoil printings exist", () => {
    const result = matcher.match({
      rawName: "Tarmogoyf",
      setCode: null,
      collectorNumber: null,
      isFoil: true,
      price: "100.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result).toMatchObject({ matchType: "unmatched", printingId: null }); // multiple nonfoil tarmogoyf candidates
  });
});

// ─── Level 4 — front-face DFC ─────────────────────────────────────────────────

describe("Level 4 — front_face", () => {
  it("matches DFC by front face name alone at confidence 0.85 when single printing", () => {
    const singleMatcher = new CardMatcher();
    singleMatcher.buildForTesting([DELVER_ISD_NF]);
    const result = singleMatcher.match({
      rawName: "Delver of Secrets",
      setCode: null,
      collectorNumber: null,
      isFoil: false,
      price: "5.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result.matchType).toBe("front_face");
    expect(result.printingId).toBe("delver-isd-nf");
    expect(result.confidence).toBe(0.85);
  });

  it("narrows to correct printing via finish when both foil and nonfoil DFC exist", () => {
    // ALL_ENTRIES has DELVER_ISD_NF and DELVER_ISD_F.
    // Finish narrowing resolves to 1 → confidence 0.85.
    const result = matcher.match({
      rawName: "Delver of Secrets",
      setCode: null,
      collectorNumber: null,
      isFoil: false,
      price: "5.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result.matchType).toBe("front_face");
    expect(result.printingId).toBe("delver-isd-nf");
    expect(result.confidence).toBe(0.85);
  });

  it("prefers foil DFC when isFoil matches", () => {
    const result = matcher.match({
      rawName: "Delver of Secrets",
      setCode: null,
      collectorNumber: null,
      isFoil: true,
      price: "10.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result.matchType).toBe("front_face");
    expect(result.printingId).toBe("delver-isd-f");
  });

  it("leaves same-name front faces unmatched when multiple variants remain", () => {
    const matcher2 = new CardMatcher();
    matcher2.buildForTesting([
      DELVER_ISD_NF,
      { ...DELVER_ISD_NF, id: "delver-inr-nf", setCode: "inr" },
    ]);
    const result = matcher2.match({
      rawName: "Delver of Secrets",
      setCode: null,
      collectorNumber: null,
      isFoil: false,
      price: "5.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result).toMatchObject({ matchType: "unmatched", printingId: null });
  });
});

// ─── Level 5 — fuzzy ──────────────────────────────────────────────────────────

describe("Level 5 — fuzzy", () => {
  it("matches at confidence 0.8 for 1 typo", () => {
    const result = matcher.match({
      rawName: "Lighning Bolt",   // missing 't' in lightning
      setCode: "m10",
      collectorNumber: null,
      isFoil: false,
      price: "1.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result.matchType).toBe("fuzzy");
    expect(result.confidence).toBeCloseTo(0.8);
  });

  it("matches at confidence 0.6 for 2 typos", () => {
    const result = matcher.match({
      rawName: "Lghtning Blt",   // two missing characters
      setCode: "m10",
      collectorNumber: null,
      isFoil: false,
      price: "1.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result.matchType).toBe("fuzzy");
    expect(result.confidence).toBeCloseTo(0.6);
  });
});

// ─── Level 6 — unmatched ──────────────────────────────────────────────────────

describe("Level 6 — unmatched", () => {
  it("returns unmatched for a completely unknown card name", () => {
    const result = matcher.match({
      rawName: "Zzzyxxx Unknown Card Name",
      setCode: null,
      collectorNumber: null,
      isFoil: false,
      price: "1.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result.matchType).toBe("unmatched");
    expect(result.printingId).toBeNull();
    expect(result.confidence).toBe(0);
  });

  // Art Series cards aren't imported from Scryfall, so any name match is the real card.
  describe("art cards", () => {
    const listing = {
      setCode: null, collectorNumber: null, isFoil: false, price: "0.50", priceType: "sell" as const,
      condition: "NM", inStock: true, sourceUrl: "https://example.com",
    };

    it.each([
      ["name", { rawName: "Lightning Bolt (Art Series)", setName: null }],
      ["set name", { rawName: "Lightning Bolt", setName: "Art Series: Magic 2010" }],
      ["art card", { rawName: "Lightning Bolt Art Card (Gold-Stamped Signature)", setName: null }],
    ])("rejects an art card identified by its %s", (_label, fields) => {
      const result = matcher.match({ ...listing, ...fields });
      expect(result.matchType).toBe("unmatched");
      expect(result.printingId).toBeNull();
    });
  });
});

// ─── Treatment filtering ──────────────────────────────────────────────────────

describe("treatment filtering", () => {
  it("does not prefer standard art when another printing also fits", () => {
    const result = matcher.match({
      rawName: "Tarmogoyf",
      setCode: "fst",
      collectorNumber: null,
      isFoil: false,
      price: "50.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result).toMatchObject({ matchType: "unmatched", printingId: null });
  });

  it("filters to borderless via treatment field, confidence 1.0", () => {
    const result = matcher.match({
      rawName: "Tarmogoyf",
      setCode: "fst",
      collectorNumber: null,
      isFoil: false,
      treatment: "borderless",
      price: "80.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result.printingId).toBe("tgoyf-fst-brd"); // borderColor: "borderless"
    expect(result.confidence).toBe(1.0); // set + treatment narrowed to 1
  });

  it("filters to borderless via treatment field", () => {
    const result = matcher.match({
      rawName: "Tarmogoyf",
      setCode: "fst",
      collectorNumber: null,
      isFoil: false,
      treatment: "borderless",
      price: "80.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result.printingId).toBe("tgoyf-fst-brd");
    expect(result.confidence).toBe(1.0);
  });

  it("handles showcase treatment via frameEffects", () => {
    const matcher2 = new CardMatcher();
    matcher2.buildForTesting([
      { id: "card-regular", setCode: "neo", setName: "Kamigawa: Neon Dynasty", collectorNumber: "100", isFoil: false, frameEffects: [], borderColor: null, cardName: "Invoke Calamity" },
      { id: "card-showcase", setCode: "neo", setName: "Kamigawa: Neon Dynasty", collectorNumber: "380", isFoil: false, frameEffects: ["showcase"], borderColor: null, cardName: "Invoke Calamity" },
    ]);
    const result = matcher2.match({
      rawName: "Invoke Calamity",
      setCode: "neo",
      collectorNumber: null,
      isFoil: false,
      treatment: "showcase",
      price: "10.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result.printingId).toBe("card-showcase");
    expect(result.confidence).toBe(1.0);
  });

  it("handles extendedart treatment via frameEffects", () => {
    const matcher2 = new CardMatcher();
    matcher2.buildForTesting([
      { id: "card-regular", setCode: "mh3", setName: "Modern Horizons 3", collectorNumber: "50", isFoil: false, frameEffects: [], borderColor: null, cardName: "Flare of Cultivation" },
      { id: "card-ea", setCode: "mh3", setName: "Modern Horizons 3", collectorNumber: "280", isFoil: false, frameEffects: ["extendedart"], borderColor: null, cardName: "Flare of Cultivation" },
    ]);
    const result = matcher2.match({
      rawName: "Flare of Cultivation (Extended Art)",
      setCode: "mh3",
      collectorNumber: null,
      isFoil: false,
      treatment: "extendedart",
      price: "25.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result.printingId).toBe("card-ea");
    expect(result.confidence).toBe(1.0);
  });

  it("rejects a treatment that disagrees with all matching printings", () => {
    const result = matcher.match({
      rawName: "Tarmogoyf",
      setCode: "fst",
      collectorNumber: null,
      isFoil: false,
      treatment: "showcase", // no showcase tarmogoyf exists in fixture
      price: "50.00",
      priceType: "sell",
      condition: "NM",
      inStock: true,
      sourceUrl: "https://example.com",
      setName: null,
    });
    expect(result).toMatchObject({ matchType: "unmatched", printingId: null });
  });
});


describe("localized listings without collector numbers", () => {
  const card: ScrapedCard = { rawName: "Crop Rotation", setName: "Mystical Archive", setCode: null, collectorNumber: null,
    language: "ja", finish: "nonfoil", isFoil: false, condition: "NM", price: "33.17", priceType: "sell", inStock: true, sourceUrl: "https://example.test" };
  it("matches only an unambiguous Japanese printing, never English or another finish", () => {
    const m = new CardMatcher();
    const entry = { id: "jp", cardName: "Crop Rotation", setCode: "soa", setName: "Mystical Archive", collectorNumber: "116", isFoil: false, language: "ja" };
    m.buildForTesting([entry, { ...entry, id: "en", language: "en", collectorNumber: "51" }]);
    expect(m.match(card).printingId).toBe("jp");
    m.buildForTesting([entry, { ...entry, id: "ambiguous", collectorNumber: "117" }]);
    expect(m.match(card).printingId).toBeNull();
    m.buildForTesting([{ ...entry, language: "en" }]);
    expect(m.match(card).printingId).toBeNull();
  });

  it("requires the declared special treatment when several Japanese foils share a name", () => {
    const matcher = new CardMatcher();
    const entry = { cardName: "Crop Rotation", setCode: "soa", setName: "Mystical Archive", isFoil: true, language: "ja" };
    matcher.buildForTesting([
      { ...entry, id: "regular-foil", collectorNumber: "116" },
      { ...entry, id: "silver-scroll", collectorNumber: "181", promoTypes: ["silverscroll"] },
    ]);
    const foil = { ...card, finish: "foil" as const, isFoil: true };
    expect(matcher.match(foil).printingId).toBeNull();
    expect(matcher.match({ ...foil, treatment: "silverscroll" }).printingId).toBe("silver-scroll");
    expect(matcher.match({ ...foil, collectorNumber: "116", treatment: "silverscroll" }).printingId).toBeNull();
  });
});
