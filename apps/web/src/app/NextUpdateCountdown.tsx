"use client";

import { useEffect, useState } from "react";
import { formatCountdown } from "@/lib/scrape-schedule";

/**
 * Ticks the landing page's "next update in …" label.
 *
 * `initial` is rendered on the server, so the first client render matches it and hydration
 * stays clean; the interval only takes over afterwards. Half-minute ticks because the label
 * has minute resolution — a per-second timer would re-render 30x more often for no visible
 * change, and the page is cached for an hour so a stale first render is expected.
 */
export function NextUpdateCountdown({ target, initial }: { target: number; initial: string }) {
  const [label, setLabel] = useState(initial);

  useEffect(() => {
    const tick = () => setLabel(formatCountdown(target - Date.now()));
    tick();
    const id = setInterval(tick, 30_000);
    return () => clearInterval(id);
  }, [target]);

  return <>{label}</>;
}
