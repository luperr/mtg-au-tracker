import type { SetCard, SetCatalogueFinish } from "./set-catalog.js";

export type CatalogueCard = SetCard & {
  entryKey: string;
  finish: SetCatalogueFinish["finish"] | null;
  price: number | null;
};

export const catalogueEntryKey = (collectorNumber: string, finish: string | null) => `${collectorNumber}:${finish ?? "unknown"}`;

/** Keep checklist identity intact for coverage, but browse every tracked finish. */
export function expandCatalogueFinishes(cards: SetCard[], finishes: SetCatalogueFinish[]): CatalogueCard[] {
  const byCollector = new Map<string, Map<SetCatalogueFinish["finish"], string | null>>();
  for (const entry of finishes) {
    const group = byCollector.get(entry.collectorNumber) ?? new Map();
    group.set(entry.finish, entry.price);
    byCollector.set(entry.collectorNumber, group);
  }
  return cards.flatMap<CatalogueCard>((card) => {
    const tracked = byCollector.get(card.collectorNumber);
    if (!tracked?.size) return [{ ...card, entryKey: catalogueEntryKey(card.collectorNumber, null), finish: null, price: null }];
    return (["nonfoil", "foil", "etched"] as const).filter((finish) => tracked.has(finish)).map((finish) => ({
      ...card, finish, entryKey: catalogueEntryKey(card.collectorNumber, finish),
      price: tracked.get(finish) == null ? null : Number(tracked.get(finish)),
    }));
  });
}
