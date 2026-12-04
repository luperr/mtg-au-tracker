/**
 * The nightly store-scrape schedule, for the landing-page countdown.
 *
 * The scraper owns the real schedule (SCRAPE_CRON_STORES, default "0 5 * * *" in
 * Australia/Sydney) and the web container is not given that variable, so the hour is
 * mirrored here. Retime both or the landing page will count down to the wrong moment.
 *
 * Pure — no DB, no clock of its own — so the client countdown can import it without
 * pulling postgres into the browser bundle.
 */

/** Hour (Australia/Sydney, 24h) the nightly store scrape starts. */
export const STORE_SCRAPE_HOUR_SYDNEY = 5;

const SYDNEY = "Australia/Sydney";
const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

/** Milliseconds Sydney's local clock is ahead of UTC at `instant` (+10h AEST, +11h AEDT). */
function sydneyOffsetMs(instant: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: SYDNEY,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const value = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  // formatToParts has second resolution, so compare against the instant truncated to match.
  const asUtc = Date.UTC(value("year"), value("month") - 1, value("day"), value("hour") % 24, value("minute"), value("second"));
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/**
 * The next time Sydney's clock reads STORE_SCRAPE_HOUR_SYDNEY:00 — today's if it is still
 * ahead, otherwise tomorrow's.
 *
 * Works on Sydney wall-clock time rather than a fixed UTC offset, and re-resolves the
 * offset at the target instant, so a run that spans the AEST/AEDT change is not an hour out.
 */
export function nextStoreScrapeAt(now: Date = new Date()): Date {
  const offset = sydneyOffsetMs(now);
  const wallNow = now.getTime() + offset;
  const wall = new Date(wallNow);
  let targetWall = Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate(), STORE_SCRAPE_HOUR_SYDNEY, 0, 0);
  if (targetWall <= wallNow) targetWall += DAY_MS;

  // First guess at the instant, then settle on the offset that actually applies there.
  let at = targetWall - offset;
  for (let i = 0; i < 2; i++) at = targetWall - sydneyOffsetMs(new Date(at));
  return new Date(at);
}

/** "3 hr 41 min", "12 min", "under a minute", "any moment" once it is due or past. */
export function formatCountdown(ms: number): string {
  if (ms <= 0) return "any moment";
  if (ms < MINUTE_MS) return "under a minute";
  const minutes = Math.ceil(ms / MINUTE_MS);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} hr` : `${hours} hr ${rest} min`;
}
