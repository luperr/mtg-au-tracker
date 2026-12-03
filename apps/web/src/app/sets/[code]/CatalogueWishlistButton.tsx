"use client";

import { HeartIcon } from "@/app/HeartIcon";
import { useWantList, type WantListItem } from "@/app/WantListContext";
import { track } from "@/lib/analytics";

export function CatalogueWishlistButton({ item }: { item: WantListItem | null }) {
  const { items, addItem, removeItem } = useWantList();
  const wanted = item && items.find((saved) => saved.cardId === item.cardId && saved.printingId === item.printingId);
  const label = wanted ? "Remove from want list" : "Add to want list";
  return (
    <button type="button" disabled={!item} aria-pressed={Boolean(wanted)} aria-label={label}
      title={item ? label : "This printing is not tracked yet"}
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-30 ${wanted ? "text-price" : "text-cream-dim hover:text-price"}`}
      onClick={() => {
        if (!item) return;
        if (wanted) {
          removeItem(wanted.id);
          track("want-list-edit", { action: "remove", source: "set-browser" });
        } else {
          addItem(item);
          track("want-list-add", { card: item.cardName, source: "set-browser" });
        }
      }}>
      <HeartIcon filled={Boolean(wanted)} />
    </button>
  );
}
