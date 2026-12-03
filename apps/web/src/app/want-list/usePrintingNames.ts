"use client";

import { useEffect, useState } from "react";
import type { WantListItem } from "@/lib/want-list-item";

/**
 * The printed name of each reskinned printing on the list, keyed by printing id.
 *
 * The list lives in localStorage and each item names the card by its oracle name, but a
 * card locked to a reskin should read as that printing (Empress Sato, Terran Tyrant) with the
 * oracle name beneath. Names are resolved for the printings currently shown rather than stored
 * on the item, because Optimise moves items between printings and a stored name would go stale.
 */
export function usePrintingNames(items: WantListItem[]): Record<string, string> {
  const [names, setNames] = useState<Record<string, string>>({});
  const key = [...new Set(items.map((item) => item.printingId))].sort().join(",");

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    fetch(`/api/cards/printing-names?ids=${encodeURIComponent(key)}`, { signal: controller.signal })
      .then((response) => response.ok ? response.json() as Promise<{ names: Record<string, string> }> : null)
      .then((data) => { if (data && !controller.signal.aborted) setNames(data.names); })
      .catch(() => { /* Fall back to the oracle name, which every item already has. */ });
    return () => controller.abort();
  }, [key]);

  return names;
}
