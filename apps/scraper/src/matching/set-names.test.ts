import { describe, expect, it } from "vitest";
import { normalizeSetName } from "@mtg-au/shared";
import { resolveSetName } from "./set-names.js";

const index = new Map(
  Object.entries({
    fin: "Final Fantasy", leg: "Legends", m15: "Magic 2015", mic: "Midnight Hunt Commander",
    ncc: "New Capenna Commander", trc: "Star Trek Commander", sds: "Stardates", pip: "Fallout",
    ltc: "Tales of Middle-earth Commander", ltr: "The Lord of the Rings: Tales of Middle-earth",
    tle: "Avatar: The Last Airbender Eternal", mar: "Marvel Universe", pfra: "Reality Fracture Promos",
    plst: "The List", med: "Mythic Edition", rna: "Ravnica Allegiance", piko: "Ikoria: Lair of Behemoths Promos",
    pstx: "Strixhaven: School of Mages Promos", sta: "Strixhaven Mystical Archive", tmc: "Teenage Mutant Ninja Turtles Eternal", "40k": "Warhammer 40,000 Commander",
  }).map(([code, name]) => [normalizeSetName(name), code]),
);

describe("resolveSetName", () => {
  it.each([
    ["FINAL FANTASY", "fin"],
    ["Commander: Star Trek", "trc"],
    ["Commander: Innistrad: Midnight Hunt", "mic"],
    ["Commander: The Lord of the Rings: Tales of Middle-earth", "ltc"],
    ["Commander: Streets of New Capenna", "ncc"],
    ["Teenage Mutant Ninja Turtles: Commander", "tmc"],
    ["Universes Beyond: Fallout", "pip"],
    ["Universes Beyond: The Lord of the Rings: Tales of Middle-earth", "ltr"],
    ["Universes Beyond: Warhammer 40,000", "40k"],
    ["Star Trek: Stardates", "sds"],
    ["Avatar: The Last Airbender: Eternal-Legal", "tle"],
    ["Marvel Universe Eternal-Legal", "mar"],
    ["Promo Pack: Reality Fracture", "pfra"],
    ["The List Reprints", "plst"],
    ["Magic 2015 (M15)", "m15"],
    ["Mythic Edition: Ravnica Allegiance", "med"],
    ["Promo Pack: Ikoria", "piko"],
    ["[Promo Pack: Reality Fracture Promos]", "pfra"],
    ["Promo Pack: Strixhaven", "pstx"],
    ["Strixhaven: Mystical Archives", "sta"],
  ])("resolves %s", (name, code) => {
    expect(resolveSetName(name, index)).toBe(code);
  });

  it("leaves an unknown set unresolved rather than shrinking it to a real one", () => {
    expect(resolveSetName("Marvel Legends", index)).toBeNull();
    expect(resolveSetName("Prerelease Cards", index)).toBeNull();
    expect(resolveSetName("Foil - Commander: Final Fantasy", index)).toBeNull();
  });
});
