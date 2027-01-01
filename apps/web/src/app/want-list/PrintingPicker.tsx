"use client";

import { useEffect, useRef, useState } from "react";
import { useWantList, toWantListItem, type WantListItem } from "@/app/WantListContext";
import { SetSymbol } from "@/app/SetSymbol";
import { Sheet } from "@/app/Sheet";
import { CardThumb } from "@/app/CardThumb";
import { PHONE_MEDIA_QUERY } from "@/lib/config";
import { useClickOutside } from "@/lib/hooks/useClickOutside";
import { fmtAUD, plural } from "@/lib/utils";
import { track } from "@/lib/analytics";
import { variantBadgeWithFoil } from "@/lib/variant-utils";
import type { StoreListing } from "@/lib/store-listing";
import { useCardHover, useHideCardPreview } from "./CardPreview";

type StorePrinting = StoreListing & { collectorNumber: string };

type PrintingOption = { listing: StorePrinting; stores: number };

/**
 * A card's printings, fetched once per card per page: every picker for the card
 * shares it, and it survives a row remounting under a new id after Optimise or a
 * pick. A failed fetch resolves to null and isn't kept, so the next open retries —
 * it must not read as "no printings", which would stick.
 */
const printingsByCard = new Map<string, Promise<PrintingOption[] | null>>();

function printingsOf(cardId: string): Promise<PrintingOption[] | null> {
  let p = printingsByCard.get(cardId);
  if (!p) {
    p = fetch(`/api/cards/store-printings?cardId=${encodeURIComponent(cardId)}`)
      .then((r) => {
        if (!r.ok) throw new Error(`store-printings ${r.status}`);
        return r.json() as Promise<StorePrinting[]>;
      })
      .then(byPrinting)
      .catch(() => {
        printingsByCard.delete(cardId);
        return null;
      });
    printingsByCard.set(cardId, p);
  }
  return p;
}

/** One option per printing: its cheapest listing, and how many stores have it. */
function byPrinting(rows: StorePrinting[]): PrintingOption[] {
  const out = new Map<string, PrintingOption>();
  for (const r of rows) {
    const p = out.get(r.printingId);
    if (!p) out.set(r.printingId, { listing: r, stores: 1 });
    else out.set(r.printingId, { listing: r.priceAud < p.listing.priceAud ? r : p.listing, stores: p.stores + 1 });
  }
  return [...out.values()].sort((a, b) => a.listing.priceAud - b.listing.priceAud);
}

function PadlockIcon({ locked }: { locked: boolean }) {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
      <rect x="3" y="7" width="10" height="7.5" rx="1.5" />
      {/* Open: the shackle lifts clear of the body on its left side. */}
      <path d={locked ? "M5.5 7V5a2.5 2.5 0 0 1 5 0v2" : "M10.5 7V3.5a2.5 2.5 0 0 0-5 0"} strokeLinecap="round" />
    </svg>
  );
}

/**
 * The card's printing, and whether it's locked. Cards start unlocked: the
 * optimiser may buy any printing. The padlock pins the current one; the
 * printing button opens every in-stock printing of the card, cheapest first,
 * and picking one moves the card to it at its cheapest listing and locks it.
 * Printings load on first open.
 */
export function PrintingPicker({ item }: { item: WantListItem }) {
  const { updateItem, replaceItem } = useWantList();
  const hover = useCardHover();
  const hidePreview = useHideCardPreview();
  const [open, setOpen] = useState(false);
  // Decided when it opens: a bottom sheet on a phone (no hover, no room for a popover), else the popover.
  const [sheet, setSheet] = useState(false);
  const [options, setOptions] = useState<PrintingOption[] | null>(null);
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, open && !sheet, () => setOpen(false));

  function toggleOpen() {
    if (!open) setSheet(window.matchMedia(PHONE_MEDIA_QUERY).matches);
    setOpen(!open);
  }
  useEffect(() => { if (!open) hidePreview(); }, [open, hidePreview]);

  useEffect(() => {
    if (!open || options) return;
    let live = true;
    setFailed(false);
    printingsOf(item.cardId).then((o) => {
      if (!live) return;
      if (o) setOptions(o);
      else setFailed(true); // options stay null, so the next open fetches again
    });
    return () => { live = false; };
  }, [open, options, item.cardId]);

  function pick(listing: StorePrinting) {
    const same = listing.printingId === item.printingId;
    // Keep the listing the card already has when its printing is picked; otherwise its cheapest one.
    replaceItem(item.id, same
      ? { ...item, printingMode: "exact" }
      : toWantListItem(listing, item, { printingMode: "exact", qty: item.qty }));
    track("optimise-line-mode", { mode: "exact", changed: !same });
    setOpen(false);
  }

  const status = failed
    ? <p className="px-3 py-3 text-xs text-cream-dim">Couldn’t load printings — close this and try again.</p>
    : options === null
    ? <p className="px-3 py-3 text-xs text-cream-dim">Loading printings…</p>
    : options.length === 0
    ? <p className="px-3 py-3 text-xs text-cream-dim">No in-stock printings found.</p>
    : null;

  const locked = item.printingMode === "exact";
  const lockLabel = locked ? "Locked to this printing — click to allow any" : "Any printing — click to lock to this one";

  function toggleLock() {
    const next = locked ? "any" : "exact";
    updateItem(item.id, { printingMode: next });
    track("optimise-line-mode", { mode: next });
  }

  return (
    <div ref={ref} className="relative">
      <div className="flex items-stretch rounded-lg border border-subtle text-xs" role="group" aria-label={`Printing for ${item.cardName}`}>
        <button
          onClick={toggleOpen}
          aria-haspopup="listbox"
          aria-expanded={open}
          title={`${item.setName} — choose a printing`}
          aria-label={`${item.setName} — choose a printing`}
          className="flex min-w-0 items-center gap-1.5 rounded-l-lg px-2.5 py-2 sm:px-2 sm:py-1 text-cream-dim transition-colors hover:text-cream"
        >
          <SetSymbol setCode={item.setCode} setName={item.setName} rarity={item.rarity} />
          {/* Phones show the set under the card name instead, so the row's controls fit on one line. */}
          <span className="hidden max-w-[10rem] truncate sm:inline">{item.setName}</span>
          <span className="text-[9px] opacity-60" aria-hidden>▼</span>
        </button>
        <button
          onClick={toggleLock}
          aria-pressed={locked}
          aria-label={lockLabel}
          title={lockLabel}
          className={`flex items-center rounded-r-lg border-l border-subtle px-3 sm:px-2 transition-colors ${
            locked ? "bg-accent/20 text-cream" : "text-cream-dim hover:text-cream"
          }`}
        >
          <PadlockIcon locked={locked} />
        </button>
      </div>

      {sheet ? (
        <Sheet open={open} onClose={() => setOpen(false)} side="bottom" title={`Printing — ${item.cardName}`}>
          {status ?? (
            <ul role="listbox" aria-label={`Printings of ${item.cardName}`} className="pb-2">
              {options!.map(({ listing: p, stores }) => {
                const current = p.printingId === item.printingId;
                const badge = variantBadgeWithFoil(p);
                return (
                  <li key={p.printingId}>
                    <button
                      role="option"
                      aria-selected={current}
                      onClick={() => pick(p)}
                      className={`flex w-full items-center gap-3 px-4 py-2 text-left active:bg-muted ${current ? "bg-accent/10" : ""}`}
                    >
                      <CardThumb uri={p.imageUri} foil={p.isFoil} className="w-10 shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1 text-sm text-cream">
                          <SetSymbol setCode={p.setCode} setName={p.setName} rarity={p.rarity} />
                          <span className="truncate">{p.setName} #{p.collectorNumber}</span>
                        </span>
                        <span className="block text-xs text-cream-dim">
                          {p.flavorName && <>{p.flavorName} · </>}
                          {badge && <span className="text-accent-light">{badge} · </span>}
                          {plural(stores, "store")}
                        </span>
                      </span>
                      <span className="shrink-0 text-sm font-semibold text-price tabular-nums">from {fmtAUD(p.priceAud)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Sheet>
      ) : open && (
        <div
          role="listbox"
          aria-label={`Printings of ${item.cardName}`}
          className="absolute left-0 top-full z-30 mt-1 w-[min(20rem,calc(100vw-5rem))] rounded-lg border border-subtle bg-surface shadow-xl shadow-black/50"
        >
          {status ?? (
            <div className="max-h-72 overflow-y-auto py-1">
              {options!.map(({ listing: p, stores }) => {
                const current = p.printingId === item.printingId;
                const badge = variantBadgeWithFoil(p);
                return (
                  <button
                    key={p.printingId}
                    role="option"
                    aria-selected={current}
                    onClick={() => pick(p)}
                    {...hover(p.imageUri, p.isFoil)}
                    className={`flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-muted ${
                      current ? "bg-accent/10 text-cream" : "text-cream-dim"
                    }`}
                  >
                    <SetSymbol setCode={p.setCode} setName={p.setName} rarity={p.rarity} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{p.setName} #{p.collectorNumber}</span>
                      <span className="block text-[11px] opacity-70">
                        {p.flavorName && <>{p.flavorName} · </>}
                        {badge && <span className="text-accent-light">{badge} · </span>}
                        {plural(stores, "store")}
                      </span>
                    </span>
                    <span className="shrink-0 whitespace-nowrap font-semibold text-price">from {fmtAUD(p.priceAud)}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
