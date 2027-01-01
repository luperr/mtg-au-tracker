"use client";

import { useState, useMemo, useLayoutEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import type { CardRow, PrintingWithPrices } from "@/lib/db";
import { PricesTable } from "./PricesTable";
import { ColorSymbols } from "@/app/ColorSymbols";
import { TrendBadge } from "@/app/TrendBadge";
import { fmtAUD } from "@/lib/utils";
import { cardNames } from "@/lib/card-names";
import { MTG_CARD_ASPECT_RATIO } from "@/lib/config";
import { CardImage } from "@/app/CardImage";
import { pillClass } from "@/app/Dropdown";
import { variantBadgeWithFoil, VARIANT_LABELS } from "@/lib/variant-utils";
import { defaultPrinting as pickDefaultPrinting } from "@/lib/card-image";

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Reports `?printing=` (set by printing/listing search tiles). Read on the client rather than
 * from the page's searchParams, which would opt every card page out of ISR. Its own Suspense
 * boundary keeps the CSR bailout to this null render, not the page. A layout effect, so a
 * client-side navigation never paints the unscoped page first.
 */
function PrintingParam({ onChange }: { onChange: (printingId: string | null) => void }) {
  const printingId = useSearchParams().get("printing");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => onChange(printingId), [printingId]);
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
  const defaultPrinting = pickDefaultPrinting(printings);
  // The printing `?printing=` scopes the page to — table, snapshot and image. The URL is the
  // only source: an id that isn't one of this card's printings (stale or edited link) is no scope.
  const [scopedPrinting, setScopedPrinting] = useState<PrintingWithPrices | null>(null);
  const scope = useMemo(() => (scopedPrinting ? [scopedPrinting] : printings), [scopedPrinting, printings]);
  const [displayPrinting, setDisplayPrinting] = useState(defaultPrinting);
  const [flipped, setFlipped] = useState(false);

  function handleHoverPrinting(printing: PrintingWithPrices | null) {
    setDisplayPrinting(printing ?? scopedPrinting ?? defaultPrinting);
    setFlipped(false);
  }

  function handlePrintingParam(printingId: string | null) {
    const printing = printings.find((p) => p.id === printingId) ?? null;
    if (printing === scopedPrinting) return;
    setScopedPrinting(printing);
    setDisplayPrinting(printing ?? defaultPrinting);
    setFlipped(false);
  }

  /** Drops `?printing=`; PrintingParam sees the change and clears the scope. */
  function clearScope() {
    const url = new URL(window.location.href);
    url.searchParams.delete("printing");
    window.history.replaceState(null, "", url);
  }

  // Scoped to a reskin, the page is titled with the name on that card. Unscoped it's the
  // card's own page, so it keeps the oracle name and lists what else it's printed as.
  const names = cardNames(card.name, scopedPrinting?.flavorName);
  const printedAs = useMemo(
    () => [...new Set(printings.flatMap((p) => p.flavorName ?? []))].sort(),
    [printings],
  );
  const shownImage = (flipped ? displayPrinting?.imageUriBack : displayPrinting?.imageUri) ?? null;

  const snapshot = useMemo(() => {
    const inStockPrices = scope
      .flatMap((p) => p.prices)
      .filter((p) => p.inStock)
      .map((p) => parseFloat(p.priceAud))
      .filter((n) => !isNaN(n));
    if (inStockPrices.length === 0) return null;
    const usdPrices = scope
      .filter((p) => !p.isFoil && p.usdPrice)
      .map((p) => parseFloat(p.usdPrice!))
      .filter((n) => !isNaN(n));
    return {
      low: Math.min(...inStockPrices),
      high: Math.max(...inStockPrices),
      scrymarket: median(inStockPrices),
      usd: usdPrices.length > 0 ? Math.min(...usdPrices) : null,
    };
  }, [scope]);


  return (
    <div className="lg:grid lg:grid-cols-[220px_1fr] lg:gap-8 lg:items-start">
      <Suspense fallback={null}>
        <PrintingParam onChange={handlePrintingParam} />
      </Suspense>

      {/* Left: sticky card image */}
      <div className="lg:sticky lg:top-4 max-w-[200px] mx-auto lg:max-w-none mb-6 lg:mb-0">
        <div className="relative">
          {shownImage ? (
            <CardImage
              key={shownImage}
              uri={shownImage}
              foil={displayPrinting?.isFoil}
              alt={card.name}
              // 200px on phones, the 220px column from lg up. Only the opening image (the scoped
              // printing's, if any) is the LCP; hovering rows remounts this (key) and mustn't
              // preload each printing at high priority.
              width={220}
              priority={shownImage === (scopedPrinting ?? defaultPrinting)?.imageUri}
              className="w-full rounded-xl shadow-2xl shadow-black/60 transition-opacity duration-150"
            />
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
            <h1 className="text-2xl sm:text-3xl font-bold text-cream mb-1">{names.primary}</h1>
            {names.secondary ? (
              <p className="text-cream-dim mb-1">{names.secondary}</p>
            ) : !scopedPrinting && printedAs.length > 0 && (
              <p className="text-sm text-cream-dim mb-1">Also printed as {printedAs.join(", ")}</p>
            )}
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
            printings={scope}
            onHoverPrinting={handleHoverPrinting}
            scopeChip={scopedPrinting && (
              <button onClick={clearScope} className={pillClass(true)} title="Show all printings">
                {scopedPrinting.setName} #{scopedPrinting.collectorNumber} · {variantBadgeWithFoil(scopedPrinting) ?? VARIANT_LABELS.standard} ×
              </button>
            )}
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
