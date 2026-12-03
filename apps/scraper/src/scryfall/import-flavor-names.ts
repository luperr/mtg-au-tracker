/**
 * Backfill printings.flavor_name from Scryfall.
 *
 * The column is filled by the nightly bulk import, but that only runs at 3 AM — this makes
 * the data available immediately after the migration, and again if a run is missed.
 * Scryfall can name every reskinned printing in one search (`has:flavorname`), so this is a
 * handful of paginated requests rather than anything proportional to the catalogue.
 *
 *   docker compose run --rm scraper pnpm --filter @mtg-au/scraper import:flavor-names
 */
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../lib/db.js";

type ScryfallPage = {
  data: { id: string; flavor_name?: string }[];
  has_more: boolean;
  next_page?: string;
};

async function main() {
  let url: string | undefined =
    "https://api.scryfall.com/cards/search?q=has%3Aflavorname&unique=prints&order=set";
  const names = new Map<string, string>();
  while (url) {
    const page: ScryfallPage = await fetch(url, {
      headers: { "User-Agent": "Scrymarket/1.0", Accept: "application/json" },
    }).then((response) => {
      if (!response.ok) throw new Error(`Scryfall returned ${response.status}`);
      return response.json() as Promise<ScryfallPage>;
    });
    for (const card of page.data) {
      if (card.flavor_name?.trim()) names.set(card.id, card.flavor_name.trim());
    }
    url = page.has_more ? page.next_page : undefined;
    if (url) await new Promise((resolve) => setTimeout(resolve, 100));
  }

  // A foil printing carries the same printed name, so it is set from the same id + "_foil".
  let updated = 0;
  for (const [id, flavorName] of names) {
    for (const printingId of [id, `${id}_foil`]) {
      const rows = await db.update(schema.printings)
        .set({ flavorName })
        .where(and(eq(schema.printings.id, printingId),
          sql`${schema.printings.flavorName} IS DISTINCT FROM ${flavorName}`))
        .returning({ id: schema.printings.id });
      updated += rows.length;
    }
  }
  console.log(`Flavor names: ${names.size} printings from Scryfall, ${updated} rows updated.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
