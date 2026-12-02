"use client";

import { useState, useMemo } from "react";
import type { ReactNode } from "react";
import type { CardRow, PrintingWithPrices } from "@/lib/db";
import { PricesTable } from "./PricesTable";
import { ColorSymbols } from "@/app/ColorSymbols";
import { TrendBadge } from "@/app/TrendBadge";
import { fmtAUD } from "@/lib/utils";
import { MTG_CARD_ASPECT_RATIO } from "@/lib/config";
import { CardImage } from "@/app/CardImage";
import { useWantList, toWantListItem } from "@/app/WantListContext";
import { findWantedItem } from "@/lib/want-list-item";
import { track } from "@/lib/analytics";
import { selectPrintings } from "@/lib/printing-selection";

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function CardDetailView({
  card,
  cardSlug,
  printings,
  trend,
  chart,
  audPerUsd,
  initialPrintingId,
  initialStock,
}: {
  card: CardRow;
  cardSlug: string;
  printings: PrintingWithPrices[];
  trend: "up" | "down" | "neutral" | null;
  /** Streamed in separately — see PriceChartSection. */
  chart: ReactNode;
  audPerUsd: number;
  initialPrintingId: string | null;
  initialStock: "in" | "out" | "all";
}) {
  const defaultPrinting = printings.find((p) => p.imageUri && !p.isFoil) ?? printings.find((p) => p.imageUri) ?? null;
  const initialPrinting = printings.find((p) => p.id === initialPrintingId) ?? defaultPrinting;
  const [selectedPrintingId, setSelectedPrintingId] = useState(initialPrintingId);
  const [displayPrinting, setDisplayPrinting] = useState(initialPrinting);
  const [flipped, setFlipped] = useState(false);

  function handleHoverPrinting(printing: PrintingWithPrices | null) {
    setDisplayPrinting(printing ?? defaultPrinting);
    setFlipped(false);
  }

  function clearPrintingSelection() {
    setSelectedPrintingId(null);
    const url = new URL(window.location.href);
    url.searchParams.delete("printing");
    window.history.replaceState(null, "", url);
  }

  const { items, addItem, removeItem } = useWantList();
  const wanted = findWantedItem(items, card.id, selectedPrintingId);
  function toggleWanted() {
    if (wanted) { removeItem(wanted.id); return; }
    const candidates = selectPrintings(printings, selectedPrintingId);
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

  const snapshot = useMemo(() => {
    const selected = selectPrintings(printings, selectedPrintingId);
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
      scrymarket: median(inStockPrices),
      usd: usdPrices.length > 0 ? Math.min(...usdPrices) : null,
    };
  }, [printings, selectedPrintingId]);


  return (
    <div className="lg:grid lg:grid-cols-[220px_1fr] lg:gap-8 lg:items-start">

      {/* Left: sticky card image */}
      <div className="lg:sticky lg:top-4 max-w-[200px] mx-auto lg:max-w-none mb-6 lg:mb-0">
        <div className="relative">
          {shownImage ? (
            <CardImage
              key={shownImage}
              uri={shownImage}
              finish={displayPrinting?.finish}
              alt={card.name}
              // 200px on phones, the 220px column from lg up. Only the initial image is the LCP;
              // hovering rows remounts this (key) and mustn't preload each printing at high priority.
              width={220}
              priority={shownImage === initialPrinting?.imageUri}
              className="w-full rounded-xl object-cover shadow-2xl shadow-black/60 transition-opacity duration-150"
            />
          ) : (
            <div
              className="w-full rounded-xl bg-muted border border-subtle flex items-center justify-center text-cream-dim/50 text-sm"
              style={{ aspectRatio: MTG_CARD_ASPECT_RATIO }}
            >
              No image
            </div>
          )}
          <button type="button" onClick={toggleWanted} disabled={!printings.length} aria-pressed={Boolean(wanted)}
            aria-label={wanted ? "Remove from want list" : "Add to want list"}
            title={wanted ? "Remove from want list" : "Add to want list"}
            className="absolute bottom-3 right-3 w-11 h-11 rounded-full bg-black/80 text-white shadow-lg flex items-center justify-center hover:text-price focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
            <svg viewBox="0 0 24 24" width="24" height="24" fill={wanted ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z" />
            </svg>
          </button>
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
            <h1 className="text-2xl sm:text-3xl font-bold text-cream mb-1">{card.name}</h1>
            <div className="flex items-center gap-2">
              <span className="text-cream-dim">{card.type_line}</span>
              <div className="flex items-center gap-1">
                <ColorSymbols colors={card.colors} size={16} />
              </div>
            </div>
          </div>

          {snapshot && (
            <div className="sm:shrink-0 rounded-lg border border-subtle bg-surface px-4 py-2.5">
              {/* Top row: USD ref price + trend badge */}
              <div className="flex items-center justify-between gap-3 mb-2">
                {snapshot.usd != null ? (
                  <span className="text-xs text-cream-dim/50" title={`US$${snapshot.usd.toFixed(2)} × ${audPerUsd.toFixed(4)}`}>
                    {fmtAUD(snapshot.usd * audPerUsd)} <span className="text-[10px]">USD ref</span>
                  </span>
                ) : <span />}
                <TrendBadge trend={trend} />
              </div>
              {/* Price row */}
              <div className="flex gap-4 text-xs">
                <div className="text-center">
                  <div className="text-cream-dim/60 mb-0.5">Low</div>
                  <div className="text-green-400 font-semibold">{fmtAUD(snapshot.low)}</div>
                </div>
                <div className="text-center">
                  <div className="text-cream-dim/60 mb-0.5">Scrymarket</div>
                  <div className="text-price font-semibold">{fmtAUD(snapshot.scrymarket)}</div>
                </div>
                <div className="text-center">
                  <div className="text-cream-dim/60 mb-0.5">High</div>
                  <div className="text-cream-dim font-semibold">{fmtAUD(snapshot.high)}</div>
                </div>
              </div>
            </div>
          )}
        </div>

        {printings.length === 0 ? (
          <p className="text-cream-dim/50">No printings found for this card.</p>
        ) : (
          <PricesTable
            initialStock={initialStock}
            printings={printings}
            defaultPrinting={defaultPrinting}
            onHoverPrinting={handleHoverPrinting}
            selectedPrintingId={selectedPrintingId}
            onClearPrinting={clearPrintingSelection}
            cardId={card.id}
            cardSlug={cardSlug}
            cardName={card.name}
          />
        )}
        {chart}
      </div>
    </div>
  );
}
