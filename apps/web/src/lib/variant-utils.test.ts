import { describe, expect, it } from "vitest";
import { getVariantTags, variantBadge } from "./variant-utils";

describe("precise printing treatments", () => {
  it("separates showcase finishes", () => {
    const printing = { borderColor: "black", frameEffects: ["showcase"], finish: "foil" };
    expect([...getVariantTags(printing)]).toEqual(["showcase-foil"]);
    expect(variantBadge(printing)).toBe("Showcase Foil");
    expect([...getVariantTags({ ...printing, finish: "nonfoil" })]).toEqual(["showcase"]);
    expect([...getVariantTags({ ...printing, finish: "etched" })]).toEqual(["showcase-etched"]);
  });
  it("identifies alternate names and preserves their finish", () => {
    expect([...getVariantTags({ displayName: "Ghidorah, King of the Cosmos", borderColor: "black", frameEffects: [], finish: "foil" })])
      .toEqual(["alternate-name-foil"]);
  });
});
