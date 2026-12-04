export type VariantTag =
  | "standard"
  | "foil"
  | "etched"
  | "borderless"
  | "borderless-foil"
  | "showcase"
  | "extendedart"
  | "fullart"
  | "showcase-foil" | "showcase-etched" | "extendedart-foil" | "extendedart-etched"
  | "fullart-foil" | "fullart-etched" | "borderless-etched"
  | "alternate-name" | "alternate-name-foil" | "alternate-name-etched";

export const VARIANT_LABELS: Record<VariantTag, string> = {
  standard:        "Standard",
  foil:            "Foil",
  etched:          "Etched",
  borderless:      "Borderless",
  "borderless-foil": "Borderless Foil",
  showcase:        "Showcase",
  extendedart:     "Extended Art",
  fullart:         "Full Art",
  "showcase-foil": "Showcase Foil", "showcase-etched": "Showcase Etched Foil",
  "extendedart-foil": "Extended Art Foil", "extendedart-etched": "Extended Art Etched Foil",
  "fullart-foil": "Full Art Foil", "fullart-etched": "Full Art Etched Foil",
  "borderless-etched": "Borderless Etched Foil",
  "alternate-name": "Alternate Name", "alternate-name-foil": "Alternate Name Foil", "alternate-name-etched": "Alternate Name Etched Foil",
};

export const VARIANT_ORDER: VariantTag[] = [
  "standard", "foil", "etched", "borderless", "borderless-foil",
  "showcase", "showcase-foil", "showcase-etched", "extendedart", "extendedart-foil", "extendedart-etched",
  "fullart", "fullart-foil", "fullart-etched", "borderless-etched",
  "alternate-name", "alternate-name-foil", "alternate-name-etched",
];

type VariantSource = {
  displayName?: string;
  finish: string;
  borderColor: string | null | undefined;
  frameEffects: string[];
};

export function getVariantTags(p: VariantSource): Set<VariantTag> {
  const treatments: VariantTag[] = [];
  if (p.displayName) treatments.push("alternate-name");
  if (p.borderColor === "borderless") treatments.push("borderless");
  if (p.frameEffects.includes("showcase")) treatments.push("showcase");
  if (p.frameEffects.includes("extendedart")) treatments.push("extendedart");
  if (p.frameEffects.includes("fullart")) treatments.push("fullart");
  if (!treatments.length) return new Set([p.finish === "etched" ? "etched" : p.finish === "foil" ? "foil" : "standard"]);
  return new Set(treatments.map((treatment) =>
    (p.finish === "nonfoil" ? treatment : treatment + "-" + p.finish) as VariantTag));
}

export function variantBadge(p: VariantSource): string | null {
  const tag = [...getVariantTags(p)][0];
  return tag === "standard" ? null : VARIANT_LABELS[tag];
}

type LenientVariantSource = {
  finish?: string | null;
  borderColor?: string | null;
  frameEffects?: string[] | null;
};

/**
 * Like variantBadge, but defaults missing fields (for callers with optional
 * WantListItem-style data) and falls back to "Foil" when the printing is
 * foil but has no special-treatment badge to show instead.
 */
export function variantBadgeWithFoil(p: LenientVariantSource): string | null {
  const source: VariantSource = {
    finish: p.finish ?? "nonfoil",
    borderColor: p.borderColor ?? null,
    frameEffects: p.frameEffects ?? [],
  };
  return variantBadge(source) ?? (source.finish === "foil" ? "Foil" : null);
}
