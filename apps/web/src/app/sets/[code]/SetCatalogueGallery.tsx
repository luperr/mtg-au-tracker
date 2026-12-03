import { CardImage } from "@/app/CardImage";
import { SetSymbol } from "@/app/SetSymbol";
import type { CardNames } from "@/lib/card-names";
import type { SetCard } from "@/lib/set-catalog";
import type { WantListItem } from "@/lib/want-list-item";
import type { GalleryDensity } from "@/lib/set-catalogue-view";
import { fmtAUD } from "@/lib/utils";
import { variantBadgeWithFoil } from "@/lib/variant-utils";
import { CatalogueWishlistButton } from "./CatalogueWishlistButton";

type GalleryEntry = {
  card: SetCard;
  entryKey: string;
  /** The entry's shown name and, for a reskin, the oracle name beneath it. */
  names: CardNames;
  href: string;
  imageUri: string | null;
  price: number | null;
  storeName: string | null;
  /** Other tracked stores with this printing in stock, and their cheapest price. */
  otherStores: number;
  otherMin: number | null;
  wishlistItem: WantListItem | null;
};

export function SetCatalogueGallery({ entries, filtered, density, setName, setCode }: {
  entries: GalleryEntry[]; filtered: boolean; density: GalleryDensity; setName: string; setCode: string;
}) {
  return (
    <ul aria-label="Set catalogue gallery" className={`grid ${density.grid} gap-x-2 gap-y-4 sm:gap-x-3 sm:gap-y-6`}>
      {entries.map(({ card, entryKey, names, href, imageUri, price, storeName, otherStores, otherMin, wishlistItem }) => {
        const badge = wishlistItem && variantBadgeWithFoil(wishlistItem);
        return (
          <li key={entryKey} className="group flex min-w-0 flex-col rounded-lg border border-subtle bg-surface p-2 hover:border-accent-border">
            <a href={href} className="relative block overflow-hidden rounded-lg bg-muted focus-visible:outline-2 focus-visible:outline-accent">
              <CardImage uri={imageUri} alt={names.primary} foil={wishlistItem?.isFoil} sizes={density.sizes} className="block w-full" />
              {!imageUri && <span className="absolute inset-0 grid place-items-center px-1 text-center text-xs text-cream-dim">Artwork unavailable</span>}
            </a>
            <a href={href} className="mt-1.5 break-words text-xs font-medium leading-tight text-cream hover:text-accent-light sm:text-sm">
              {names.primary}
            </a>
            {names.secondary && (
              <span className="break-words text-[11px] leading-tight text-cream-dim">{names.secondary}</span>
            )}
            <div className="mt-1 flex min-w-0 items-center gap-1 text-[11px] text-cream-dim">
              <SetSymbol setCode={setCode} setName={setName} rarity={card.rarity} size={12} />
              <span className="truncate" title={setName}>{setName}</span><span className="shrink-0">#{card.collectorNumber}</span>
            </div>
            {badge && <span className="mt-1 w-fit rounded bg-muted px-1.5 py-px text-[10px] text-cream-dim">{badge}</span>}
            {/* Same footer as a search tile: price, store, then other stores — with the heart in
                the bottom corner, so a long store name wraps without moving it. */}
            <div className="mt-auto flex items-end justify-between gap-1 pt-3">
              <div className="min-w-0">
                {price !== null && <div className="text-sm font-semibold text-price tabular-nums">{fmtAUD(price)}</div>}
                <a href={href} className="block break-words text-xs leading-tight text-cream-dim [overflow-wrap:anywhere] hover:text-accent-light">
                  {price !== null && storeName ? storeName : filtered ? "Unavailable here" : "No in-stock listing"}
                </a>
                {otherStores > 0 && (
                  <div className="text-[10px] text-cream-dim/60">
                    +{otherStores} more {otherStores === 1 ? "store" : "stores"}
                    {otherMin !== null && <> from {fmtAUD(otherMin)}</>}
                  </div>
                )}
              </div>
              <CatalogueWishlistButton item={wishlistItem} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
