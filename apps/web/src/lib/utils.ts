import { createLogger } from "@mtg-au/shared";

export const logger = createLogger("web");

/**
 * `read`, cached in memory for `ttlMs`. The promise is cached, not just its result, so
 * concurrent callers on a cold or expired cache share one read; a failed read isn't
 * cached. For small server-side reads that change rarely (stores, sets, the sitemap).
 */
export function ttlCached<T>(read: () => Promise<T>, ttlMs: number): () => Promise<T> {
  let pending: Promise<{ value: T; expiresAt: number }> | null = null;
  const start = () => {
    const current = read().then((value) => ({ value, expiresAt: Date.now() + ttlMs }));
    pending = current;
    current.catch(() => { if (pending === current) pending = null; });
    return current;
  };
  return async () => {
    const current = pending ?? start();
    const entry = await current;
    if (entry.expiresAt > Date.now()) return entry.value;
    return (await (pending && pending !== current ? pending : start())).value;
  };
}

/** Format a number as an AUD price string, e.g. 4.5 → "$4.50" */
export function fmtAUD(n: number): string {
  return `$${n.toFixed(2)}`;
}

/** Format integer cents as an AUD price string, e.g. 450 → "$4.50" */
export function fmtCents(c: number): string {
  return fmtAUD(c / 100);
}

/** "1 card", "3 cards"; `many` for irregular plurals ("copies"). */
export function plural(n: number, word: string, many = `${word}s`): string {
  return `${n} ${n === 1 ? word : many}`;
}

/** `q`: the search the card was reached from (breadcrumb). `printing`: scope the page to one printing. */
export function cardHref(
  cardSlug: string | null | undefined,
  cardId: string,
  { q, printing }: { q?: string; printing?: string } = {},
): string {
  const base = `/cards/${cardSlug ?? cardId}`;
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (printing) params.set("printing", printing);
  return params.size ? `${base}?${params}` : base;
}

/** Postage as listings show it: "free", an AUD amount, or "—" when the store doesn't say. */
export function fmtPostage(shippingAud: number | null): string {
  return shippingAud === null ? "—" : shippingAud === 0 ? "free" : fmtAUD(shippingAud);
}

/** Client-side cookie write, site-wide. `maxAge` 0 deletes it; omitted, it lasts the session. */
export function setCookie(name: string, value: string, maxAge?: number): void {
  document.cookie = `${name}=${value}; path=/;${maxAge === undefined ? "" : ` max-age=${maxAge};`} samesite=lax`;
}

export const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

