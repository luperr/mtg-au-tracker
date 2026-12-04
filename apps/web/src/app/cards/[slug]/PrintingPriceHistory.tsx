"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { CardPriceHistory } from "@/lib/db";
import { PriceChart } from "./PriceChart";

type Result = { key: string; history?: CardPriceHistory; error?: boolean };

/** Exact history follows URL selection without making the card's ISR page dynamic. */
export function PrintingPriceHistory({ cardId, printing, children }: {
  cardId: string;
  printing: { id: string; label: string } | null;
  children: ReactNode;
}) {
  const id = printing?.id;
  const key = `${cardId}:${id}`;
  const [result, setResult] = useState<Result | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ cardId, printing: id });
    fetch(`/api/cards/price-history?${params}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("History unavailable");
        const history: CardPriceHistory = await response.json();
        if (!controller.signal.aborted) setResult({ key, history });
      })
      .catch(() => { if (!controller.signal.aborted) setResult({ key, error: true }); });
    return () => controller.abort();
  }, [cardId, id, key, retry]);

  if (!printing) return children;
  if (result?.key === key && result.history) return <PriceChart key={key} history={result.history} printingLabel={printing.label} />;
  if (result?.key === key && result.error) return (
    <div className="mt-8 rounded-lg border border-subtle bg-surface p-4 text-sm text-cream-dim" role="status">
      Couldn’t load price history for {printing.label}.
      <button type="button" onClick={() => { setResult(null); setRetry((value) => value + 1); }} className="ml-2 text-accent-light">Try again</button>
    </div>
  );
  return (
    <div className="mt-8 rounded-lg border border-subtle bg-surface p-4 text-sm text-cream-dim" role="status">
      Loading price history for {printing.label}…
    </div>
  );
}
