"use client";

import { useState, useMemo, useRef, useLayoutEffect, useCallback, Suspense } from "react";
import type { ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import type { CardRow, PrintingWithPrices } from "@/lib/db";
import { PricesTable } from "./PricesTable";
import { CardRules } from "./CardRules";
import { TrendBadge } from "@/app/TrendBadge";
import { fmtAUD } from "@/lib/utils";
import { MTG_CARD_ASPECT_RATIO } from "@/lib/config";
import { CardImage } from "@/app/CardImage";
import { useWantList, toWantListItem } from "@/app/WantListContext";
import { findWantedItem } from "@/lib/want-list-item";
import { track } from "@/lib/analytics";
import { resolvePrinting } from "@/lib/printing-selection";
import { cardNames } from "@/lib/card-names";
import { defaultPrinting as pickDefaultPrinting } from "@/lib/card-image";
import { pillClass } from "@/app/Dropdown";
import { PrintingPriceHistory } from "./PrintingPriceHistory";
import { variantBadgeWithFoil, VARIANT_LABELS } from "@/lib/variant-utils";

type CardParams = { printing: string | null; stock: "in" | "out" | "all" | null };

/** Only this tiny subtree reads the URL, leaving the server-rendered card cached. */
function PrintingParam({ onChange }: { onChange: (params: CardParams) => void }) {
  const params = useSearchParams();
  const printing = params.get("printing") || null;
  const rawStock = params.get("stock");
  const stock = rawStock === "in" || rawStock === "out" || rawStock === "all" ? rawStock : null;
  useLayoutEffect(() => {
    onChange({ printing, stock });
  }, [printing, stock, onChange]);
  return null;
}

export function CardDetailView({
  card,
  cardSlug,
  printings,
  trend,
  chart,
  audPerUsd,
}: {
  card: CardRow;
  cardSlug: string;
  printings: PrintingWithPrices[];
  trend: "up" | "down" | "neutral" | null;
  /** Streamed in separately — see PriceChartSection. */
  chart: ReactNode;
  audPerUsd: number;
}) {
  const [params, setParams] = useState<CardParams>({ printing: null, stock: null });
  const defaultPrinting = pickDefaultPrinting(printings);
  const selectedPrinting = resolvePrinting(printings, params.printing);
  const selectedPrintingId = selectedPrinting?.id ?? null;
  const scope = useMemo(() => selectedPrinting ? [selectedPrinting] : printings, [selectedPrinting, printings]);
  const [displayPrinting, setDisplayPrinting] = useState(defaultPrinting);
  const [flipped, setFlipped] = useState(false);
  const handleParams = useCallback((next: CardParams) => {
    setParams((current) => current.printing === next.printing && current.stock === next.stock ? current : next);
  }, []);
  useLayoutEffect(() => {
    setDisplayPrinting(selectedPrinting ?? defaultPrinting);
    setFlipped(false);
  }, [selectedPrinting, defaultPrinting]);
  const lightbox = useRef<HTMLDialogElement>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  function handleHoverPrinting(printing: PrintingWithPrices | null) {
    setDisplayPrinting(printing ?? selectedPrinting ?? defaultPrinting);
    setFlipped(false);
  }

  function clearPrintingSelection() {
    const url = new URL(window.location.href);
    url.searchParams.delete("printing");
    window.history.replaceState(null, "", url);
  }

  const { items, addItem, removeItem } = useWantList();
  const wanted = findWantedItem(items, card.id, selectedPrintingId);
  function toggleWanted() {
    if (wanted) { removeItem(wanted.id); return; }
    const candidates = scope;
    const offers = candidates.flatMap((printing) => printing.prices.filter((price) => price.inStock)
      .map((price) => ({ printing, price }))).sort((a, b) => Number(a.price.priceAud) - Number(b.price.priceAud));
    const printing = offers[0]?.printing ?? candidates[0];
    if (!printing) return;
    const price = offers[0]?.price;
    addItem(toWantListItem({ printingId: printing.id, setName: printing.setName, setCode: printing.setCode,
      rarity: printing.rarity, isFoil: printing.isFoil, finish: printing.finish,
      borderColor: printing.borderColor, frameEffects: printing.frameEffects, imageUri: printing.imageUri,
      storeId: price?.storeId ?? "", storeName: price?.storeName ?? "No current listing",
      priceAud: price ? Number(price.priceAud) : 0, shippingAud: price?.shippingAud ? Number(price.shippingAud) : null,
      condition: price?.condition ?? null, url: price?.url ?? null },
      { cardId: card.id, cardSlug, cardName: card.name }, { printingMode: selectedPrintingId ? "exact" : "any" }));
    track("want-list-add", { card: card.name, source: "card-detail" });
  }

  const shownImage = (flipped ? displayPrinting?.imageUriBack : displayPrinting?.imageUri) ?? null;
  // The title follows the printing the page is scoped to, not the card's oracle name: a
  // reskinned printing (Star Trek, Godzilla, ...) is what the viewer chose. Hovering a row
  // previews its art but doesn't retitle the page.
  const names = cardNames(card.name, (selectedPrinting ?? defaultPrinting)?.displayName);

  const snapshot = useMemo(() => {
    const selected = scope;
    const inStockPrices = selected
      .flatMap((p) => p.prices)
      .filter((p) => p.inStock)
      .map((p) => parseFloat(p.priceAud))
      .filter((n) => !isNaN(n));
    if (inStockPrices.length === 0) return null;
    const usdPrices = selected
      .filter((p) => !p.isFoil && p.usdPrice)
      .map((p) => parseFloat(p.usdPrice!))
      .filter((n) => !isNaN(n));
    return {
      low: Math.min(...inStockPrices),
      high: Math.max(...inStockPrices),
      usd: usdPrices.length > 0 ? Math.min(...usdPrices) : null,
    };
  }, [scope]);


  return (
    <div className="lg:grid lg:grid-cols-[220px_1fr] lg:gap-8 lg:items-start">
      <Suspense fallback={null}><PrintingParam onChange={handleParams} /></Suspense>

      {/* Left: sticky card image */}
      <div className="lg:sticky lg:top-4 max-w-[200px] mx-auto lg:max-w-none mb-6 lg:mb-0">
        <div className="relative">
          {shownImage ? (
            <>
              <button type="button" onClick={() => { lightbox.current?.showModal(); setLightboxOpen(true); }}
                aria-label={`View a larger image of ${card.name}`} aria-haspopup="dialog" title="View larger image"
                className="block w-full cursor-zoom-in rounded-xl border-0 bg-transparent p-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
                <CardImage
                  key={shownImage}
                  uri={shownImage}
                  foil={displayPrinting?.isFoil}
                  alt={card.name}
                  // 200px on phones, the 220px column from lg up. Only the initial image is the LCP;
                  // hovering rows remounts this (key) and mustn't preload each printing at high priority.
                  width={220}
                  priority={shownImage === (selectedPrinting ?? defaultPrinting)?.imageUri}
                  className="w-full rounded-xl object-cover shadow-2xl shadow-black/60 transition-opacity duration-150"
                />
              </button>
              <dialog ref={lightbox} aria-label={`${card.name} artwork`} onClose={() => setLightboxOpen(false)}
                onClick={(event) => { if (event.target === event.currentTarget) lightbox.current?.close(); }}
                className="group m-auto max-h-[95dvh] w-[min(30rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-subtle bg-surface p-0 text-cream shadow-2xl backdrop:bg-black/80">
                {lightboxOpen && (
                  <button type="button" aria-label="Close enlarged card" onClick={() => lightbox.current?.close()}
                    className="block w-full cursor-zoom-out border-0 bg-transparent p-0">
                      <CardImage uri={shownImage} foil={displayPrinting?.isFoil} alt={card.name} width={488}
                        className="block w-full rounded-xl" />
                  </button>
                )}
              </dialog>
            </>
          ) : (
            <div
              className="w-full rounded-xl bg-muted border border-subtle flex items-center justify-center text-cream-dim/50 text-sm"
              style={{ aspectRatio: MTG_CARD_ASPECT_RATIO }}
            >
              No image
            </div>
          )}
          {displayPrinting?.imageUriBack && (
            <button
              onClick={() => setFlipped((f) => !f)}
              title="Flip card"
              className="absolute right-3 bg-black/60 hover:bg-black/80 rounded-full p-1.5 text-white transition-colors"
              style={{ top: "15%" }}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M1 4v6h6"/>
                <path d="M23 20v-6h-6"/>
                <path d="M20.49 9A9 9 0 0 0 5.64 5.64L1 10m22 4-4.64 4.36A9 9 0 0 1 3.51 15"/>
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Right: card info + prices */}
      <div>
        {/* Title + type/color block left, market snapshot right */}
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-6">
          <div className="min-w-0">
            <CardRules card={card} printingId={displayPrinting?.id} flipped={flipped}
              title={names.primary} subtitle={names.secondary} />
            {displayPrinting && (
              <p className="mt-2 text-sm text-cream-dim">
                <a href={`/sets/${displayPrinting.setCode}`} className="text-accent-light hover:text-cream">{displayPrinting.setName} ↗</a>
                {` · #${displayPrinting.collectorNumber} · ${variantBadgeWithFoil(displayPrinting) ?? "Standard"}`}
              </p>
            )}
          </div>

          <div className="flex w-full shrink-0 items-center gap-3 sm:w-auto sm:flex-col sm:items-end sm:self-start">
            {snapshot && (
              <div className="flex-1 sm:flex-none sm:shrink-0 rounded-lg border border-subtle bg-surface px-4 py-2.5">
                {/* Top row: USD ref price + trend badge */}
                {(snapshot.usd != null || trend) && (
                  <div className="flex items-center justify-between gap-3 mb-2">
                    {snapshot.usd != null ? (
                      <span className="text-xs text-cream-dim/50" title={`US$${snapshot.usd.toFixed(2)} × ${audPerUsd.toFixed(4)}`}>
                        {fmtAUD(snapshot.usd * audPerUsd)} <span className="text-[10px]">USD ref</span>
                      </span>
                    ) : <span />}
                    <TrendBadge trend={trend} />
                  </div>
                )}
                {/* Price row */}
                <div className="flex justify-around gap-4 text-xs sm:justify-start">
                  <div className="text-center">
                    <div className="text-cream-dim/60 mb-0.5">Low</div>
                    <div className="text-green-400 font-semibold">{fmtAUD(snapshot.low)}</div>
                  </div>
                  <div className="text-center">
                    <div className="text-cream-dim/60 mb-0.5">High</div>
                    <div className="text-cream-dim font-semibold">{fmtAUD(snapshot.high)}</div>
                  </div>
                </div>
              </div>
            )}
            <button type="button" onClick={toggleWanted} disabled={!printings.length} aria-pressed={Boolean(wanted)}
              aria-label={wanted ? "Remove from want list" : "Add to want list"}
              title={wanted ? "Remove from want list" : "Add to want list"}
              className="w-11 h-11 shrink-0 rounded-full border border-subtle bg-surface text-cream shadow-lg flex items-center justify-center hover:text-price focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
              <svg viewBox="0 0 24 24" width="24" height="24" fill={wanted ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z" />
              </svg>
            </button>
          </div>
        </div>

        {params.printing && !selectedPrinting && (
          <p role="status" className="mb-3 text-sm text-cream-dim">The requested printing is no longer available. Showing all printings.</p>
        )}
        {printings.length === 0 ? (
          <p className="text-cream-dim/50">No printings found for this card.</p>
        ) : (
          <PricesTable
            key={`${selectedPrintingId ?? "all"}:${params.stock ?? "saved"}`}
            initialStock={params.stock}
            rememberFilters={!selectedPrinting}
            printings={scope}
            onHoverPrinting={handleHoverPrinting}
            scopeChip={selectedPrinting && (
              <button type="button" onClick={clearPrintingSelection} className={pillClass(true)}
                title="Show all printings" aria-label="Show all printings" data-selected-printing={selectedPrinting.id}>
                {selectedPrinting.setName} #{selectedPrinting.collectorNumber} · {variantBadgeWithFoil(selectedPrinting) ?? VARIANT_LABELS.standard} ×
              </button>
            )}
            cardId={card.id}
            cardSlug={cardSlug}
            cardName={card.name}
          />
        )}
        <PrintingPriceHistory cardId={card.id} printing={selectedPrinting ? {
          id: selectedPrinting.id,
          label: `${selectedPrinting.setName} #${selectedPrinting.collectorNumber} · ${variantBadgeWithFoil(selectedPrinting) ?? VARIANT_LABELS.standard}`,
        } : null}>{chart}</PrintingPriceHistory>
        <section className="mt-8 space-y-3" aria-label="All card variants">
          <h2 className="text-lg font-semibold text-cream">All printings and variants</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {printings.map((printing) => {
              const variantNames = cardNames(card.name, printing.displayName);
              return (
                <a key={printing.id} href={`/cards/${cardSlug}?printing=${encodeURIComponent(printing.id)}&stock=all`}
                  className="rounded-lg border border-subtle bg-surface p-2 hover:border-accent" aria-current={printing.id === selectedPrintingId ? "true" : undefined}>
                  <CardImage uri={printing.imageUri} alt={variantNames.primary} foil={printing.isFoil} sizes="(min-width: 1024px) 180px, 40vw" className="w-full rounded-lg" />
                  <span className="mt-1 block text-sm capitalize text-cream">{variantNames.primary}</span>
                  {variantNames.secondary && <span className="block text-xs text-cream-dim">{variantNames.secondary}</span>}
                  <span className="block text-xs text-cream-dim">{printing.setName} #{printing.collectorNumber}</span>
                  <span className="block text-xs text-accent-light">{variantBadgeWithFoil(printing) ?? "Standard"} · {(printing.language ?? "en").toUpperCase()}</span>
                </a>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
