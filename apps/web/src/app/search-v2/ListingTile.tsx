"use client";

import { BuyLink } from "@/app/BuyLink";
import { SetSymbol } from "@/app/SetSymbol";
import { useWantList, toWantListItem } from "@/app/WantListContext";
import { MTG_CARD_ASPECT_RATIO } from "@/lib/config";
import { facetValueLabel, DEFAULT_TREATMENT, type SearchView } from "@/lib/search-v2/params";
import type { SearchTile, UnlistedCard } from "@/lib/search-v2/types";
import { cardHref, fmtAUD } from "@/lib/utils";
import { cardNames } from "@/lib/card-names";
import { track } from "@/lib/analytics";
import { findWantedItem } from "@/lib/want-list-item";
import { CardImage } from "@/app/CardImage";
import { HeartIcon } from "@/app/HeartIcon";

/**
 * Adds the tile's own listing — the cheapest one in its group — straight from the
 * row, with no follow-up fetch: the query already returned everything a want-list
 * item needs. A card-view tile stands for the card, so it's added unlocked (any
 * printing); printing and listing tiles name a printing, so they lock to it.
 */
function AddToWantListButton({ tile, view }: { tile: SearchTile; view: SearchView }) {
  const { addItem, removeItem, items } = useWantList();
  const wanted = findWantedItem(items, tile.card_id, view === "card" ? null : tile.printing_id);
  const added = Boolean(wanted);

  function handleClick() {
    if (wanted) {
      removeItem(wanted.id);
      track("want-list-edit", { action: "remove", source: "search-v2" });
      return;
    }
    addItem(toWantListItem(
      {
        printingId: tile.printing_id,
        setName: tile.set_name,
        setCode: tile.set_code,
        rarity: tile.rarity,
        isFoil: tile.is_foil,
        finish: tile.finish,
        borderColor: tile.border_color,
        frameEffects: tile.frame_effects,
        imageUri: tile.image_uri,
        priceAud: tile.price,
        shippingAud: tile.shipping_aud ? parseFloat(tile.shipping_aud) : null,
        condition: tile.condition,
        url: tile.url,
        storeId: tile.store_id,
        storeName: tile.store_name,
      },
      { cardId: tile.card_id, cardSlug: tile.slug, cardName: tile.name },
      { printingMode: view === "card" ? "any" : "exact" },
    ));
    track("want-list-add", { card: tile.name, source: "search-v2" });
  }

  return (
    <button
      onClick={handleClick}
      aria-pressed={added}
      aria-label={added ? "Remove from want list" : "Add to want list"}
      title={added ? "Remove from want list" : "Add to want list"}
      className={`w-9 h-9 sm:w-7 sm:h-7 rounded flex items-center justify-center text-sm transition-colors shrink-0 ${
        added ? "bg-price/20 text-price" : "bg-muted text-cream-dim/40 hover:bg-price/20 hover:text-price"
      }`}
    >
      <HeartIcon filled={added} />
    </button>
  );
}

/**
 * Tile width per breakpoint, matching the grid in SearchV2 (2 / 3 / 4–5 columns). Max-widths
 * one below Tailwind's sm (640) and lg (1024) min-widths, so the two agree at the boundary.
 */
const TILE_SIZES = "(max-width: 639px) 50vw, (max-width: 1023px) 33vw, 20vw";

/** `priority`: an above-the-fold tile, loaded at once rather than lazily. */
export function ListingTile({ tile, view, query, priority = false }: { tile: SearchTile; view: SearchView; query: string; priority?: boolean }) {
  const href = (tile.in_stock === false ? ((url: string) => url + (url.includes("?") ? "&" : "?") + "stock=out") : ((url: string) => url))(cardHref(tile.slug, tile.card_id, { q: query, printing: view === "card" ? undefined : tile.printing_id }));
  const onCardClick = () => track("card-click", { card: tile.name, source: "search-v2" });
  // A reskin tile leads with the name printed on it, like the card page and catalogues.
  const names = cardNames(tile.name, tile.flavor_name);
  const badges = [
    tile.in_stock === false && "Out of stock",
    tile.language && tile.language !== "en" && tile.language.toUpperCase(),
    tile.finish !== "nonfoil" && facetValueLabel("finish", tile.finish),
    tile.treatment !== DEFAULT_TREATMENT && facetValueLabel("treatment", tile.treatment),
    view === "listings" && tile.condition,
  ].filter(Boolean) as string[];

  return (
    <div className="flex flex-col rounded-lg overflow-hidden border border-subtle bg-surface hover:border-accent transition-colors group">
      <a href={href} onClick={onCardClick} className="block w-full overflow-hidden">
        {tile.image_uri ? (
          <CardImage
            uri={tile.image_uri}
            foil={tile.is_foil}
            alt={tile.name}
            sizes={TILE_SIZES}
            priority={priority}
            className="w-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
          />
        ) : (
          <div className="w-full bg-muted flex items-center justify-center text-cream-dim/30 text-xs" style={{ aspectRatio: MTG_CARD_ASPECT_RATIO }}>
            No image
          </div>
        )}
      </a>

      <div className="px-2 pt-1.5 pb-2 flex flex-col gap-1 flex-1">
        <a href={href} onClick={onCardClick} className="text-xs font-medium text-cream line-clamp-2 sm:line-clamp-none sm:truncate hover:text-accent-light transition-colors" title={names.primary}>
          {names.primary}
        </a>
        {names.secondary && <span className="text-[11px] leading-tight text-cream-dim line-clamp-1" title={names.secondary}>{names.secondary}</span>}

        <div className="flex items-center gap-1 text-[11px] text-cream-dim min-w-0">
          <SetSymbol setCode={tile.set_code} setName={tile.set_name} rarity={tile.rarity} size={12} />
          <span className="truncate" title={tile.set_name}>{tile.set_name}</span>
          <span className="shrink-0 text-cream-dim/50">#{tile.collector_number}</span>
        </div>

        {badges.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {badges.map((b) => (
              <span key={b} className={`text-[10px] px-1.5 py-px rounded ${b === "Out of stock" ? "bg-red-950 text-red-200" : "bg-muted text-cream-dim"}`}>{b}</span>
            ))}
          </div>
        )}

        <div className="mt-auto flex items-end justify-between gap-1 pt-1">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-price tabular-nums">{fmtAUD(tile.price)}</div>
            <div className="text-xs sm:text-[11px] text-cream-dim truncate">
              {tile.url ? (
                <BuyLink
                  href={tile.url}
                  storeId={tile.store_id}
                  card={tile.name}
                  price={tile.price}
                  source="search-v2"
                  printingId={tile.printing_id}
                  className="inline-block py-1.5 sm:py-0 hover:text-accent transition-colors"
                >
                  {tile.store_name} ↗
                </BuyLink>
              ) : tile.store_name}
            </div>
            {tile.other_stores ? (
              <div className="text-[10px] text-cream-dim/60">
                +{tile.other_stores} more {tile.other_stores === 1 ? "store" : "stores"}
                {tile.other_min !== null && <> from {fmtAUD(tile.other_min)}</>}
              </div>
            ) : null}
          </div>
          <AddToWantListButton tile={tile} view={view} />
        </div>
      </div>
    </div>
  );
}

/** "2026-11-13" → "13 Nov 2026". Formatted as UTC so the day can't shift with the viewer's zone. */
function fmtReleaseDate(date: string): string {
  return new Date(date).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** A matched card no store has in stock — same frame as ListingTile, minus price and buy link. */
export function UnlistedTile({ card, query }: { card: UnlistedCard; query: string }) {
  const href = cardHref(card.slug, card.card_id, { q: query });
  const onCardClick = () => track("card-click", { card: card.name, source: "search-v2" });
  const names = cardNames(card.name, card.flavor_name);

  return (
    <div className="flex flex-col rounded-lg overflow-hidden border border-subtle bg-surface hover:border-accent transition-colors group">
      <a href={href} onClick={onCardClick} className="block w-full overflow-hidden">
        {card.image_uri ? (
          <CardImage
            uri={card.image_uri}
            alt={card.name}
            sizes={TILE_SIZES}
            className="w-full object-cover opacity-70 group-hover:opacity-100 group-hover:scale-[1.02] transition duration-200"
          />
        ) : (
          <div className="w-full bg-muted flex items-center justify-center text-cream-dim/30 text-xs" style={{ aspectRatio: MTG_CARD_ASPECT_RATIO }}>
            No image
          </div>
        )}
      </a>

      <div className="px-2 pt-1.5 pb-2 flex flex-col gap-1 flex-1">
        <a href={href} onClick={onCardClick} className="text-xs font-medium text-cream line-clamp-2 sm:line-clamp-none sm:truncate hover:text-accent-light transition-colors" title={names.primary}>
          {names.primary}
        </a>
        {names.secondary && <span className="text-[11px] leading-tight text-cream-dim line-clamp-1" title={names.secondary}>{names.secondary}</span>}

        {card.set_code && card.set_name && (
          <div className="flex items-center gap-1 text-[11px] text-cream-dim min-w-0">
            <SetSymbol setCode={card.set_code} setName={card.set_name} rarity={card.rarity ?? undefined} size={12} />
            <span className="truncate" title={card.set_name}>{card.set_name}</span>
          </div>
        )}

        <div className="mt-auto pt-1 text-[11px] text-cream-dim/70">
          {card.upcoming && card.released_at ? `Releases ${fmtReleaseDate(card.released_at)}` : "No listings"}
        </div>
      </div>
    </div>
  );
}
