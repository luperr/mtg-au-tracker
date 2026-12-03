export const revalidate = 3600;

// Generate each card on its first visit, then serve it from the hourly ISR cache.
export function generateStaticParams() { return []; }

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getCard, getCardMetadata, getPrintingsWithPrices, getCardTrend, type PrintingWithPrices } from "@/lib/db";
import { getAudPerUsd } from "@/lib/exchange-rate";
import { CardDetailView } from "./CardDetailView";
import { PriceChartSection, PriceChartSkeleton } from "./PriceChartSection";
import { CardBreadcrumb } from "@/app/CardBreadcrumb";
import { Breadcrumb } from "@/app/Breadcrumb";
import { defaultPrinting } from "@/lib/card-image";
import { SITE_URL } from "@/lib/config";
import { getPrintingNames } from "@/lib/printing-names";

function sortPrintings(printings: PrintingWithPrices[]): PrintingWithPrices[] {
  return [...printings].sort((a, b) => {
    const aMin = lowestInStockPrice(a);
    const bMin = lowestInStockPrice(b);
    if (aMin !== null && bMin === null) return -1;
    if (aMin === null && bMin !== null) return 1;
    if (aMin !== null && bMin !== null) return aMin - bMin;
    return a.setName.localeCompare(b.setName);
  });
}

function lowestInStockPrice(printing: PrintingWithPrices): number | null {
  const inStock = printing.prices.filter((p) => p.inStock);
  if (inStock.length === 0) return null;
  return Math.min(...inStock.map((p) => parseFloat(p.priceAud)));
}

/**
 * The card's one public path. getCard / getCardMetadata also resolve a card by id, so the
 * request param isn't necessarily it — canonical and JSON-LD both point here.
 */
function cardUrl(card: { id: string; slug: string | null }): string {
  return `${SITE_URL}/cards/${card.slug ?? card.id}`;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const meta = await getCardMetadata(slug);
  if (!meta) return { title: "Card not found | Scrymarket" };

  const priceStr = meta.cheapest_price
    ? `$${parseFloat(meta.cheapest_price).toFixed(2)} AUD`
    : null;

  // Keep title under 60 chars: truncate card name if needed
  const maxNameLen = priceStr ? 45 : 38;
  const displayName = meta.name.length > maxNameLen
    ? meta.name.slice(0, maxNameLen - 1) + "…"
    : meta.name;

  const title = priceStr
    ? `${displayName} — From ${priceStr} | Scrymarket`
    : `${displayName} — AU Price Tracker | Scrymarket`;

  const description = meta.store_count > 0
    ? `Compare ${meta.name} prices across ${meta.store_count} Australian MTG stores. Currently from ${priceStr} at ${meta.cheapest_store}. Price history & eBay AU data.`
    : `Track ${meta.name} prices across Australian MTG stores and eBay AU. ${meta.type_line}.`;

  return {
    title,
    description,
    alternates: { canonical: cardUrl(meta) },
    openGraph: { title, description, type: "website" },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function CardPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  const card = await getCard(slug);
  if (!card) notFound();

  // Overall history streams separately and is cached with the card. Exact-printing
  // history loads in the browser through its own cached endpoint after URL selection.
  const [rawPrintings, trend, audPerUsd] = await Promise.all([
    getPrintingsWithPrices(card.id),
    getCardTrend(card.id),
    getAudPerUsd(),
  ]);
  // Alternate names are a property of the exact printing, not of the card. They now come from
  // printings.flavor_name; the Scryfall lookup is only for rows an import hasn't filled yet,
  // so the page still names reskins correctly before the first import after a migration.
  const missingNames = [...new Set(rawPrintings.filter((p) => !p.displayName).map((p) => p.id.split("_")[0]))].sort();
  if (missingNames.length) {
    const names = await getPrintingNames(missingNames).catch(() => ({} as Record<string, string>));
    for (const printing of rawPrintings) {
      if (!printing.displayName) printing.displayName = names[printing.id.split("_")[0]];
    }
  }

  const printings = sortPrintings(rawPrintings);

  // Compute price stats for JSON-LD structured data
  const allInStockPrices = printings
    .flatMap((p) => p.prices.filter((pr) => pr.inStock).map((pr) => parseFloat(pr.priceAud)));
  const inStockStores = new Set(
    printings.flatMap((p) => p.prices.filter((pr) => pr.inStock).map((pr) => pr.storeId))
  );
  const cheapestPrice = allInStockPrices.length > 0 ? Math.min(...allInStockPrices) : null;
  const highestPrice = allInStockPrices.length > 0 ? Math.max(...allInStockPrices) : null;

  // Scryfall's own URL, not our proxy: robots.txt disallows /api/, and Googlebot fetching
  // the 488px original direct is as fast as it gets. The page's no-hotlinking rule is about
  // what viewers download, which this isn't.
  const image = defaultPrinting(printings)?.imageUri ?? null;
  const url = cardUrl(card!);

  // Only when something is in stock: a Product with no offers, review or rating is invalid,
  // and Search Console would flag every unstocked card.
  const jsonLd = cheapestPrice !== null && {
    "@context": "https://schema.org",
    "@type": "Product",
    name: card!.name,
    url,
    ...(image && { image }),
    description: `${card!.name} — Magic: The Gathering. Compare prices across ${inStockStores.size} Australian stores.`,
    brand: { "@type": "Brand", name: "Magic: The Gathering" },
    offers: {
      "@type": "AggregateOffer",
      priceCurrency: "AUD",
      lowPrice: cheapestPrice.toFixed(2),
      highPrice: highestPrice!.toFixed(2),
      offerCount: allInStockPrices.length,
      availability: "https://schema.org/InStock",
      url,
    },
  };

  return (
    <div>
      {jsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
        />
      )}
      <Suspense fallback={<Breadcrumb items={[{ label: "Search", href: "/" }, { label: card!.name }]} />}>
        <CardBreadcrumb cardName={card!.name} />
      </Suspense>
      <CardDetailView
        key={card.id}
        card={card!}
        cardSlug={slug}
        printings={printings}
        trend={trend}
        audPerUsd={audPerUsd}
        chart={
          <Suspense fallback={<PriceChartSkeleton />}>
            <PriceChartSection cardId={card!.id} printingId={null} />
          </Suspense>
        }
      />
    </div>
  );
}
