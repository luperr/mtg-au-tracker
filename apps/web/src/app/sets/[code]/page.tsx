import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AffiliateDisclosure } from "@/app/AffiliateDisclosure";
import { HeartIcon } from "@/app/HeartIcon";
import { toWantListItem } from "@/lib/want-list-item";
import { CatalogueWishlistButton } from "./CatalogueWishlistButton";
import { BuyLink } from "@/app/BuyLink";
import { CardPreviewProvider } from "@/app/CardPreview";
import { ColorSymbols } from "@/app/ColorSymbols";
import { SetSymbol } from "@/app/SetSymbol";
import { EBAY_STORE_ID } from "@/lib/affiliate";
import { getSetCatalogueFinishes, getSetCardOffers, getSetCatalog, getSetChecklist, getSetMarket } from "@/lib/set-catalog";
import { coveragePercent, DEFAULT_GALLERY_DENSITY, filterCatalogue, GALLERY_DENSITIES, summarizeSetMarket, type GalleryDensity } from "@/lib/set-catalogue-view";
import { catalogueEntryKey, expandCatalogueFinishes } from "@/lib/set-catalogue-entries";
import { variantBadgeWithFoil, VARIANT_LABELS } from "@/lib/variant-utils";
import { CHECKLIST_SORTS, orderChecklist, type ChecklistSort, type SortDirection } from "@/lib/set-checklist-sort";
import { cardHref, fmtAUD, plural } from "@/lib/utils";
import { cardNames } from "@/lib/card-names";
import { ChecklistCardName } from "./ChecklistCardName";
import { CatalogueMenu } from "./CatalogueMenu";
import { CatalogueSearchForm } from "./CatalogueSearchForm";
import { SetCatalogueGallery } from "./SetCatalogueGallery";
import { SetMarketOverview } from "./SetMarketOverview";
import { StoreCoverageScroll } from "./StoreCoverageScroll";
import { CataloguePreferences } from "./CataloguePreferences";

const PAGE_SIZE = 30;
const control = "inline-flex items-center rounded-lg border border-subtle bg-muted px-3 py-2 text-xs font-medium text-cream-dim hover:border-accent-border hover:text-cream";
const toolbarControl = `${control} h-9`;
const COLOUR_NAMES: Record<string, string> = { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green" };

function CardColours({ colours }: { colours: string[] }) {
  const label = colours.length ? colours.map((colour) => COLOUR_NAMES[colour] ?? colour).join(", ") : "Colourless";
  return (
    <span role="img" aria-label={label} title={label} className="whitespace-nowrap">
      <span aria-hidden="true"><ColorSymbols colors={colours} size={15} /></span>
    </span>
  );
}

function CardRarity({ code, setName, rarity }: { code: string; setName: string; rarity: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 capitalize">
      <span aria-hidden="true"><SetSymbol setCode={code} setName={setName} rarity={rarity} size={15} /></span>
      {rarity === "mythic" ? "Mythic rare" : rarity}
    </span>
  );
}

type Route = { params: Promise<{ code: string }> };
type CatalogueView = "list" | "gallery";
type CatalogueParams = {
  store?: string; full?: boolean; to?: number; by?: ChecklistSort; order?: SortDirection;
  mode?: CatalogueView; search?: string; size?: GalleryDensity["value"];
};

function CatalogueViewToggle({ view, listHref, galleryHref }: { view: CatalogueView; listHref: string; galleryHref: string }) {
  const button = (active: boolean) => `grid h-7 w-8 place-items-center rounded-md transition-colors ${active
    ? "bg-accent/20 text-accent-light" : "text-cream-dim hover:bg-surface hover:text-cream"}`;
  return (
    <div role="group" aria-label="Catalogue view" className="inline-flex h-9 shrink-0 items-center gap-0.5 rounded-lg border border-subtle bg-muted p-0.5">
      <a href={listHref} aria-label="List view" title="List view" aria-current={view === "list" ? "true" : undefined} className={button(view === "list")}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
          <path d="M2 4h.5M2 8h.5M2 12h.5M5 4h9M5 8h9M5 12h9" />
        </svg>
      </a>
      <a href={galleryHref} aria-label="Gallery view" title="Gallery view" aria-current={view === "gallery" ? "true" : undefined} className={button(view === "gallery")}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
          <rect x="2.5" y="2.5" width="11" height="11" rx="2" /><path d="M8 2.5v11M2.5 8h11" />
        </svg>
      </a>
    </div>
  );
}

export async function generateMetadata({ params }: Route): Promise<Metadata> {
  const { code } = await params;
  const set = (await getSetCatalog()).find((entry) => entry.code === code.toLowerCase());
  return { title: set ? `${set.name} set listings — Scrymarket` : "Browse Sets — Scrymarket" };
}

export default async function SetPage({
  params,
  searchParams,
}: Route & { searchParams: Promise<{
  store?: string; coverage?: string; page?: string; sort?: string; direction?: string;
  view?: string; q?: string; density?: string;
}> }) {
  const [{ code }, query] = await Promise.all([params, searchParams]);
  const set = (await getSetCatalog()).find((entry) => entry.code === code.toLowerCase());
  if (!set) notFound();
  const setPath = `/sets/${set.code}`;

  const { cards, verified } = await getSetChecklist(set);
  const total = cards.length;
  const search = typeof query.q === "string" ? query.q.trim().slice(0, 120) : "";
  const matches = filterCatalogue(cards, search);
  const sort = CHECKLIST_SORTS.find((option) => option.key === query.sort) ?? CHECKLIST_SORTS[0];
  const direction = query.direction === "desc" ? "desc" : "asc";
  const reverse = direction === "asc" ? "desc" : "asc";
  const view = query.view === "gallery" ? "gallery" : "list";
  const density = GALLERY_DENSITIES.find((option) => option.value === query.density) ?? DEFAULT_GALLERY_DENSITY;
  const collectorNumbers = cards.map((card) => card.collectorNumber);
  const { stores, offers: marketOffers } = await getSetMarket(set.code, collectorNumbers);
  const market = summarizeSetMarket(cards, marketOffers);
  const fullSet = (store: (typeof stores)[number]) =>
    verified && store.inStock === total && store.id !== EBAY_STORE_ID;
  const complete = stores.filter(fullSet);
  const fullOnly = verified && query.coverage === "full";
  const visibleStores = fullOnly ? complete : stores;
  const selectedStore = visibleStores.find((store) => store.id === query.store);
  const storeId = selectedStore?.id ?? null;
  const finishes = await getSetCatalogueFinishes(set.code, matches.map((card) => card.collectorNumber), storeId);
  const catalogueCards = expandCatalogueFinishes(matches, finishes);
  const prices = new Map(catalogueCards.flatMap((card) => card.price === null ? [] : [[card.entryKey, card.price] as const]));
  const ordered = orderChecklist(catalogueCards, sort.key, direction, prices, (card) => card.entryKey);
  const lastPage = Math.max(1, Math.ceil(ordered.length / PAGE_SIZE));
  const requestedPage = Number(query.page);
  const page = Number.isInteger(requestedPage) ? Math.max(1, Math.min(lastPage, requestedPage)) : 1;
  const pageCards = ordered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const offers = await getSetCardOffers(set.code, [...new Set(pageCards.map((card) => card.collectorNumber))], storeId);
  const byFinish = new Map(offers.map((offer) => [catalogueEntryKey(offer.collectorNumber, offer.finish), offer]));
  const entries = pageCards.map((card) => {
    const offer = byFinish.get(card.entryKey);
    return {
      card,
      entryKey: card.entryKey,
      offer,
      names: cardNames(card.name, card.flavorName),
      href: offer
        ? cardHref(offer.slug, offer.cardId, { printing: offer.printingId })
        : `https://scryfall.com/card/${set.code}/${encodeURIComponent(card.collectorNumber)}`,
      imageUri: offer?.imageUri ?? card.imageUri,
      price: offer?.price == null ? null : Number(offer.price),
      storeName: offer?.storeName ?? null,
      otherStores: offer?.otherStores ?? 0,
      otherMin: offer?.otherMin == null ? null : Number(offer.otherMin),
      wishlistItem: offer ? toWantListItem({
        printingId: offer.printingId, setCode: set.code, setName: set.name,
        rarity: offer.rarity, isFoil: offer.isFoil, finish: offer.finish,
        borderColor: offer.borderColor, frameEffects: offer.frameEffects,
        imageUri: offer.imageUri ?? card.imageUri, storeId: offer.storeId ?? "",
        storeName: offer.storeName ?? "No current listing", priceAud: Number(offer.price ?? 0),
        shippingAud: offer.shippingAud === null ? null : Number(offer.shippingAud),
        condition: offer.condition, url: offer.url,
      }, { cardId: offer.cardId, cardSlug: offer.slug, cardName: card.name }, { printingMode: "exact" }) : null,
    };
  });

  function catalogueParams({
    store = selectedStore?.id, full = fullOnly, to = 1, by = sort.key, order = direction, mode = view,
    search: text = search, size = density.value,
  }: CatalogueParams = {}) {
    const next = new URLSearchParams();
    next.set("prefs", "1");
    if (store) next.set("store", store);
    if (full) next.set("coverage", "full");
    if (by !== "collector") next.set("sort", by);
    if (order === "desc") next.set("direction", order);
    if (mode === "gallery") next.set("view", mode);
    if (size !== DEFAULT_GALLERY_DENSITY.value) next.set("density", size);
    if (text) next.set("q", text);
    if (to > 1) next.set("page", String(to));
    return next;
  }

  function href(options?: CatalogueParams) {
    const next = catalogueParams(options);
    return `${setPath}${next.size ? `?${next}` : ""}`;
  }

  function sortHeader(key: ChecklistSort, label: string, className: string) {
    const active = sort.key === key;
    return (
      <th scope="col" className={className} aria-sort={active ? (direction === "asc" ? "ascending" : "descending") : undefined}>
        <a href={`${href({ by: key, order: active ? reverse : "asc" })}#set-cards`}
          className={`inline-flex items-center gap-1 whitespace-nowrap hover:text-cream ${active ? "text-accent-light" : ""}`}>
          {label}<span aria-hidden="true" className={active ? "" : "opacity-50"}>{active ? direction === "asc" ? "↑" : "↓" : "↕"}</span>
        </a>
      </th>
    );
  }

  const scryfallSet = `https://scryfall.com/sets/${set.code}`;

  return (
    <div className="space-y-7">
      <CataloguePreferences />
      <header>
        <a href="/sets" className="text-sm text-accent-light hover:text-cream">← Browse Sets</a>
        <div className="mt-3 flex items-center gap-3">
          <SetSymbol setCode={set.code} setName={set.name} size={28} />
          <h1 className="text-2xl font-bold text-cream sm:text-3xl">{set.name}</h1>
        </div>
        <p className="mt-2 text-sm text-cream-dim">
          {set.code.toUpperCase()} · {set.releasedAt} · {verified ? plural(total, "Scryfall entry", "Scryfall entries") : plural(total, "tracked entry", "tracked entries")}
          {" · "}<a href={scryfallSet} className="text-accent-light hover:text-cream">View on Scryfall ↗</a>
        </p>
        {!verified && <p role="status" className="mt-2 text-sm text-cream-dim">The Scryfall checklist is temporarily unavailable. Coverage is based on tracked entries.</p>}
      </header>

      <SetMarketOverview market={market} total={total} />

      <section aria-labelledby="coverage-heading" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="coverage-heading" className="text-lg font-semibold text-cream">Store coverage</h2>
            <p className="mt-0.5 text-sm text-cream-dim">One in-stock copy per collector number, in any language or finish.</p>
          </div>
          {verified && total > 0 && (
            <a href={href({ full: !fullOnly, store: "" })} className={control}>
              {fullOnly ? "Show all stores" : "Full set only"}
            </a>
          )}
        </div>
        {verified && total > 0 && (
          <p className="text-xs text-cream-dim">
            {complete.length ? `${plural(complete.length, "store")} with the full set in stock.` : "No store has the full set in stock."}
          </p>
        )}
        {visibleStores.length > 0 ? (
          <StoreCoverageScroll>
            {visibleStores.map((store) => {
              const selected = selectedStore?.id === store.id;
              const coverage = coveragePercent(store.inStock, total);
              return (
                <li key={store.id} className="min-w-0">
                  <a href={`${href({ store: selected ? "" : store.id })}#set-cards`}
                    aria-current={selected ? "true" : undefined}
                    className={`block h-full rounded-md border px-3 py-2 transition-colors ${selected
                      ? "border-accent bg-accent/10" : "border-subtle bg-muted/40 hover:border-accent-border"}`}>
                    <span className="flex items-center justify-between gap-2">
                      <span className="min-w-0 text-sm font-medium text-cream">{store.name}</span>
                      <span className="shrink-0 text-xs text-accent-light tabular-nums">{store.inStock.toLocaleString()} / {total.toLocaleString()}</span>
                    </span>
                    <span className="mt-1.5 flex items-center gap-2">
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-subtle" role="progressbar"
                        aria-label={`${store.name} coverage`} aria-valuenow={coverage.percent}
                        aria-valuetext={`${store.inStock} of ${total} cards, ${coverage.label}`}>
                        <span className="block h-full rounded-full bg-accent-light" style={{ width: `${coverage.percent}%` }} />
                      </span>
                      <span className="shrink-0 text-xs text-cream-dim tabular-nums">{coverage.label}</span>
                    </span>
                    {(fullSet(store) || store.id === EBAY_STORE_ID) && (
                      <span className="mt-0.5 block text-xs text-cream-dim">{fullSet(store) ? "Full set in stock" : "Marketplace"}</span>
                    )}
                  </a>
                </li>
              );
            })}
          </StoreCoverageScroll>
        ) : !fullOnly && (
          <p className="rounded-lg border border-subtle bg-surface px-4 py-3 text-sm text-cream-dim">No tracked stores have cards from this set in stock.</p>
        )}
      </section>

      <section id="set-cards" aria-labelledby="cards-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="cards-heading" className="text-lg font-semibold text-cream">Set catalogue{selectedStore && ` at ${selectedStore.name}`}</h2>
          {selectedStore && <a href={`${href({ store: "" })}#set-cards`} className={control}>Compare all stores</a>}
        </div>
        {total > 0 && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <CatalogueSearchForm key={search} initialQuery={search} setCode={set.code} setPath={setPath}
              params={[...catalogueParams({ search: "" })]}
              clearHref={`${href({ search: "" })}#set-cards`} buttonClassName={toolbarControl} />
            <div className="flex flex-wrap items-center justify-end gap-2">
              <CatalogueMenu label={`Sort: ${sort.label}`} ariaLabel={`Sort catalogue: ${sort.label}`} options={CHECKLIST_SORTS.map((option) => ({
                label: option.label,
                selected: option.key === sort.key,
                href: `${href({ by: option.key, order: "asc" })}#set-cards`,
              }))} />
              <div className="flex items-center gap-2">
                <a href={`${href({ order: reverse })}#set-cards`} className={toolbarControl}
                  title={direction === "asc" ? "Switch to descending" : "Switch to ascending"}>
                  {direction === "asc" ? "↑ Ascending" : "↓ Descending"}
                </a>
                <CatalogueViewToggle view={view}
                  listHref={`${href({ mode: "list", to: page })}#set-cards`}
                  galleryHref={`${href({ mode: "gallery", to: page })}#set-cards`} />
              </div>
              {view === "gallery" && (
                <CatalogueMenu label={`Density: ${density.label}`} ariaLabel={`Gallery density: ${density.label}`}
                  options={GALLERY_DENSITIES.map((option) => ({
                    label: `${option.label} · ${option.columns} across`,
                    selected: option.value === density.value,
                    href: `${href({ size: option.value, to: page })}#set-cards`,
                  }))} />
              )}
            </div>
          </div>
        )}
        <p className="text-xs text-cream-dim">Finishes are listed separately. Store coverage counts each collector number once.</p>
        {search && <p className="text-xs text-cream-dim">{plural(catalogueCards.length, "matching printing")}</p>}
        {entries.length ? (
          <>
            {view === "gallery" ? (
              <SetCatalogueGallery entries={entries} filtered={Boolean(selectedStore)} density={density} setName={set.name} setCode={set.code} />
            ) : (
              <CardPreviewProvider>
                {offers.some((offer) => offer.storeId === EBAY_STORE_ID && offer.url) && <AffiliateDisclosure />}
                <div className="overflow-hidden rounded-lg border border-subtle bg-surface">
                  <table className="w-full text-sm">
                    <thead className="border-b border-subtle bg-muted/40 text-xs text-cream-dim">
                      <tr>
                        {sortHeader("name", "Card", "px-3 py-2 text-left")}
                        {sortHeader("rarity", "Rarity", "hidden px-3 py-2 text-left md:table-cell")}
                        {sortHeader("colour", "Colours", "hidden px-3 py-2 text-left md:table-cell")}
                        {sortHeader("type", "Type", "hidden px-3 py-2 text-left md:table-cell")}
                        {sortHeader("price", "Price AUD", "px-3 py-2 text-right")}
                        <th scope="col" className="w-12 px-2 py-2" aria-label="Want list"><span className="flex justify-center"><HeartIcon size={14} /></span></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-subtle/60">
                      {entries.map(({ card, entryKey, offer, names, href: link, price, imageUri, wishlistItem }) => (
                        <tr key={entryKey} className="hover:bg-muted/40 focus-within:bg-muted/40">
                          <td className="px-3 py-2">
                            <ChecklistCardName href={link} name={names.primary}
                              secondaryName={names.secondary}
                              collectorNumber={card.collectorNumber} imageUri={imageUri} />
                            {wishlistItem && <span className="mt-1 block text-xs text-accent-light">{variantBadgeWithFoil(wishlistItem) ?? VARIANT_LABELS.standard}</span>}
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-cream-dim md:hidden">
                              <CardRarity code={set.code} setName={set.name} rarity={card.rarity} />
                              <CardColours colours={card.colours} />
                              <span className="basis-full">{card.typeLine}</span>
                            </div>
                          </td>
                          <td className="hidden px-3 py-2 text-xs text-cream-dim md:table-cell">
                            <CardRarity code={set.code} setName={set.name} rarity={card.rarity} />
                          </td>
                          <td className="hidden px-3 py-2 md:table-cell"><CardColours colours={card.colours} /></td>
                          <td className="hidden px-3 py-2 text-xs text-cream-dim md:table-cell">{card.typeLine}</td>
                          <td className="px-3 py-2 text-right">
                            {price !== null && offer?.storeId ? (
                              <>
                                <span className="font-semibold text-price tabular-nums">{fmtAUD(price)}</span>
                                <span className="block text-xs text-cream-dim">
                                  {offer.url ? (
                                    <BuyLink href={offer.url} card={names.primary} price={price} source="set-browser"
                                      storeId={offer.storeId} printingId={offer.printingId} className="hover:text-accent-light">
                                      {offer.storeName} ↗
                                    </BuyLink>
                                  ) : offer.storeName}
                                </span>
                                {offer.otherStores > 0 && (
                                  <span className="block text-[10px] text-cream-dim/60">
                                    +{offer.otherStores} more {offer.otherStores === 1 ? "store" : "stores"}
                                    {offer.otherMin != null && <> from {fmtAUD(Number(offer.otherMin))}</>}
                                  </span>
                                )}
                              </>
                            ) : <span className="text-xs text-cream-dim">{selectedStore ? "Unavailable here" : "No in-stock listing"}</span>}
                          </td>
                          <td className="px-2 py-2"><CatalogueWishlistButton item={wishlistItem} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardPreviewProvider>
            )}
            {lastPage > 1 && (
              <nav aria-label="Catalogue pages" className="flex items-center justify-center gap-3">
                {page > 1 && <a href={`${href({ to: page - 1 })}#set-cards`} className={control}>← Previous</a>}
                <span className="text-xs text-cream-dim">Page {page} of {lastPage}</span>
                {page < lastPage && <a href={`${href({ to: page + 1 })}#set-cards`} className={control}>Next →</a>}
              </nav>
            )}
          </>
        ) : <p className="text-sm text-cream-dim">{search ? "No cards match your search." : "No catalogue entries available."}</p>}
      </section>
    </div>
  );
}
