import { getCardPriceHistory } from "@/lib/db";
import { PriceChart } from "./PriceChart";

/** Stream history separately so it never delays the card details or listings. */
export async function PriceChartSection({ cardId, printingId, printingLabel }: {
  cardId: string;
  printingId: string | null;
  printingLabel?: string;
}) {
  const history = await getCardPriceHistory(cardId, printingId);
  return <PriceChart history={history} printingLabel={printingLabel} />;
}

/** Same outer shape as the chart, so streaming it in doesn't shift the layout. */
export function PriceChartSkeleton() {
  return (
    <div className="mt-8">
      <div className="flex items-center justify-between mb-3">
        <span className="text-xs font-medium text-cream-dim/60 uppercase tracking-wider">
          Price History
        </span>
      </div>
      <div
        className="rounded-lg border border-subtle bg-surface overflow-hidden animate-pulse"
        style={{ height: 220 }}
      />
    </div>
  );
}
