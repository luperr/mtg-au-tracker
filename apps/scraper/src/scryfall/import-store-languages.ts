/** Import localized printings needed by explicitly selected storefronts. */
import { db, schema } from "../lib/db.js";
import { STORE_REGISTRY } from "../stores/stores.config.js";
import { ShopifyScraper } from "../stores/shopify.js";
import { shouldImport, transform, type ScryfallCard } from "./transform.js";

async function main() {
  const aliases: Record<string, string> = { "Secrets of Strixhaven": "soa" };
  const sets = await db.select({ code: schema.sets.setCode, name: schema.sets.setName }).from(schema.sets);
  const setCodes = new Map(sets.map((set) => [set.name.toLowerCase(), set.code]));
  const queries = new Set<string>();
  let requests = 0;
  for (const id of process.argv.slice(2)) {
    const store = STORE_REGISTRY.find((entry) => entry.id === id);
    if (!store?.shopify) throw new Error("Unknown Shopify store " + id);
    const scraper = new ShopifyScraper({ id, baseUrl: store.baseUrl, ...store.shopify });
    try {
      for await (const card of scraper.scrapeAll()) {
        if (!card.language || card.language === "en") continue;
        const set = card.setCode ?? (card.setName ? aliases[card.setName] ?? setCodes.get(card.setName.toLowerCase()) : null);
        if (!set || !/^[a-z0-9]+$/i.test(set) || !/^[a-z]{2,3}$/.test(card.language)) continue;
        const query = `!"${card.rawName.replace(/["\\]/g, "")}" set:${set} lang:${card.language} include:extras`;
        if (queries.has(query)) continue;
        queries.add(query);
        if (++requests > 100) throw new Error("Localized import request limit reached");
        await new Promise((resolve) => setTimeout(resolve, 150));
        const url = new URL("https://api.scryfall.com/cards/search");
        url.searchParams.set("q", query);
        url.searchParams.set("unique", "prints");
        const response = await fetch(url, {
          headers: { "User-Agent": "ScryMarket/1.0 (localized printing import)", Accept: "application/json" },
          signal: AbortSignal.timeout(20_000),
        });
        if (response.status === 404) { console.log("NO_PRINTING", query); continue; }
        if (!response.ok) throw new Error("Scryfall HTTP " + response.status);
        const result = await response.json() as { data: ScryfallCard[]; has_more: boolean };
        if (result.has_more) throw new Error("Localized printing query exceeded one page");
        let imported = 0;
        for (const printing of result.data) {
          if (printing.lang !== card.language || printing.set !== set || !shouldImport(printing)) continue;
          const { cardRow, printingRows } = transform(printing);
          await db.insert(schema.cards).values(cardRow).onConflictDoNothing();
          await db.insert(schema.printings).values(printingRows).onConflictDoNothing();
          imported += printingRows.length;
        }
        console.log("LOCALIZED_PRINTINGS", JSON.stringify({ query, imported }));
      }
    } finally {
      await scraper.close();
    }
  }
}

main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
