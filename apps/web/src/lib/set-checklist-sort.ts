import type { SetCard } from "./set-catalog.js";
import { cardNames } from "./card-names.js";

export const CHECKLIST_SORTS = [
  { key: "collector", label: "Collector number" },
  { key: "name", label: "Card name" },
  { key: "rarity", label: "Rarity" },
  { key: "colour", label: "Colours" },
  { key: "type", label: "Type" },
  { key: "price", label: "Price" },
] as const;

export type ChecklistSort = (typeof CHECKLIST_SORTS)[number]["key"];
export type SortDirection = "asc" | "desc";

const alphabetic = new Intl.Collator("en-AU", { numeric: true, sensitivity: "base" });
const rarityOrder = new Map(["common", "uncommon", "rare", "mythic", "special", "bonus"].map((rarity, index) => [rarity, index]));
const colourOrder = ["W", "U", "B", "R", "G"];

function colourKey(colours: string[]) {
  return colourOrder.map((colour, index) => colours.includes(colour) ? String(index) : "").join("");
}

/** Missing prices and unknown rarities sit last in both directions. */
function compareOptional(a: number | undefined, b: number | undefined, direction: number) {
  if (a === undefined) return b === undefined ? 0 : 1;
  if (b === undefined) return -1;
  return (a - b) * direction;
}

export function orderChecklist<T extends SetCard>(
  cards: T[],
  sort: ChecklistSort,
  direction: SortDirection,
  prices: ReadonlyMap<string, number>,
  priceKey: (card: T) => string = (card) => card.collectorNumber,
): T[] {
  if (sort === "collector") return direction === "asc" ? cards : [...cards].reverse();
  const sign = direction === "asc" ? 1 : -1;
  const colourKeys = sort === "colour"
    ? new Map(cards.map((card) => [card.collectorNumber, colourKey(card.colours)]))
    : null;
  // Sort by the name shown, so a reskinned entry files under the name the viewer reads.
  const shownName = (card: SetCard) => cardNames(card.name, card.flavorName).primary;

  return [...cards].sort((a, b) => {
    let order = 0;
    switch (sort) {
      case "name":
        order = alphabetic.compare(shownName(a), shownName(b)) * sign;
        break;
      case "rarity":
        order = compareOptional(rarityOrder.get(a.rarity), rarityOrder.get(b.rarity), sign);
        break;
      case "colour": {
        const keyA = colourKeys?.get(a.collectorNumber) ?? "";
        const keyB = colourKeys?.get(b.collectorNumber) ?? "";
        order = (keyA.length - keyB.length || keyA.localeCompare(keyB)) * sign;
        break;
      }
      case "type":
        order = alphabetic.compare(a.typeLine, b.typeLine) * sign;
        break;
      case "price":
        order = compareOptional(prices.get(priceKey(a)), prices.get(priceKey(b)), sign);
        break;
    }
    return order || alphabetic.compare(shownName(a), shownName(b)) || alphabetic.compare(a.collectorNumber, b.collectorNumber);
  });
}
