import type { SetCard, SetMarketOffer } from "./set-catalog.js";
import { cardNames } from "./card-names.js";

export const GALLERY_DENSITIES = [
  { value: "large", label: "Large", columns: 3, grid: "grid-cols-3", sizes: "(min-width: 1024px) 320px, 31vw" },
  { value: "medium", label: "Medium", columns: 5, grid: "grid-cols-4 sm:grid-cols-5", sizes: "(min-width: 1024px) 190px, (min-width: 640px) 19vw, 23vw" },
  { value: "compact", label: "Compact", columns: 7, grid: "grid-cols-5 sm:grid-cols-7", sizes: "(min-width: 1024px) 132px, (min-width: 640px) 13vw, 19vw" },
] as const;

export const DEFAULT_GALLERY_DENSITY = GALLERY_DENSITIES[1];

export type GalleryDensity = (typeof GALLERY_DENSITIES)[number];

const percentageFormat = new Intl.NumberFormat("en-AU", { maximumFractionDigits: 1 });

export function coveragePercent(count: number, total: number) {
  const percent = total ? count * 100 / total : 0;
  return {
    percent,
    label: `${percentageFormat.format(count === total && total > 0 ? 100 : Math.min(percent, 99.9))}%`,
  };
}

export function filterCatalogue(cards: SetCard[], search: string) {
  const normalized = search.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  if (!normalized) return cards;
  const withoutPadding = (value: string) => value.replace(/^0+(?=\d)/, "");
  const collector = withoutPadding(normalized.replace(/^#\s*/, ""));
  const matchesName = (card: SetCard) => [card.name, card.flavorName ?? ""].some((name) =>
    name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().includes(normalized));
  return cards.filter((card) => withoutPadding(card.collectorNumber.toLowerCase()) === collector ||
    (!normalized.startsWith("#") && matchesName(card)));
}

type MarketCard = SetMarketOffer & { name: string };

export function summarizeSetMarket(cards: SetCard[], offers: ReadonlyMap<string, SetMarketOffer>) {
  let lowestCombinedCents = 0;
  let mostExpensive: MarketCard | null = null;
  let fewestSellers: MarketCard | null = null;
  let fewestSellersTies = 0;
  for (const card of cards) {
    const offer = offers.get(card.collectorNumber);
    if (!offer) continue;
    const name = cardNames(card.name, card.flavorName).primary;
    lowestCombinedCents += Math.round(offer.price * 100);
    if (!mostExpensive || offer.price > mostExpensive.price) mostExpensive = { ...offer, name };
    if (!fewestSellers || offer.sellerCount < fewestSellers.sellerCount) {
      fewestSellers = { ...offer, name };
      fewestSellersTies = 1;
    } else if (offer.sellerCount === fewestSellers.sellerCount) {
      fewestSellersTies++;
      if (offer.price > fewestSellers.price) fewestSellers = { ...offer, name };
    }
  }
  return { available: offers.size, lowestCombinedCents, mostExpensive, fewestSellers, fewestSellersTies };
}
