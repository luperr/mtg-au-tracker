import { getAvailableCardCount, getStores } from "@/lib/db";
import { formatCountdown, nextStoreScrapeAt } from "@/lib/scrape-schedule";
import { logger, plural } from "@/lib/utils";
import { NextUpdateCountdown } from "./NextUpdateCountdown";

/**
 * The stats line under the landing search box: how much stock is being tracked and when it
 * next changes. Replaces the old notices strip, which mixed a hand-maintained promo line
 * and the latest changelog entry into the one place a first-time visitor looks.
 *
 * Renders nothing if the database is unreachable — a marketing line is not worth failing
 * the landing page over, and the page is cached for an hour so the next render retries.
 * The numbers come from the same rows the rest of the site reads (stores, cards), so they
 * cannot drift from the catalogue the way a hand-written count would.
 */
export async function LandingStats() {
  let storeCount = 0;
  let cardCount = 0;
  try {
    const [stores, cards] = await Promise.all([getStores(), getAvailableCardCount()]);
    // eBay is a marketplace, not a store, and the /about roster counts it separately.
    storeCount = stores.filter((s) => s.id !== "ebay_au").length;
    cardCount = cards;
  } catch (err) {
    logger.warn({ err }, "Landing stats unavailable — hiding the stats line");
    return null;
  }

  const target = nextStoreScrapeAt();
  const initial = formatCountdown(target.getTime() - Date.now());

  return (
    <p className="mt-4 text-center text-xs text-cream-dim">
      <span className="text-cream">{plural(storeCount, "store")}</span> scraped nightly
      {" · "}
      <span className="text-cream">{cardCount.toLocaleString("en-AU")}</span> cards available
      {" · "}next update in{" "}
      <span className="text-cream">
        <NextUpdateCountdown target={target.getTime()} initial={initial} />
      </span>
    </p>
  );
}
