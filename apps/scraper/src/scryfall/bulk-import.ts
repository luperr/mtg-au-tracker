/**
 * Scryfall bulk import — fetch + import in one step.
 *
 * Exports runScryfallImport() for use by the scheduler (index.ts).
 * The individual fetch.ts and import.ts scripts remain available for manual use.
 */

import { mkdir } from "fs/promises";
import { createWriteStream, createReadStream } from "fs";
import { createInterface } from "readline";
import { pipeline } from "stream/promises";
import { Readable } from "stream";
import { createGunzip } from "zlib";
import { join } from "path";
import { sql } from "drizzle-orm";
import { db, schema } from "../lib/db.js";
import { SCRYFALL_BULK_API_URL, SCRYFALL_OUTPUT_DIR, SCRYFALL_USER_AGENT, BATCH_SIZE } from "../lib/config.js";
import { refreshCardFacets } from "../market/refresh-card-aggregates.js";
import { shouldImport, transform, type ScryfallCard } from "./transform.js";
import { importSets } from "./sets-import.js";
import { logger } from "../lib/logger.js";

const log = logger.child({ component: "scryfall" });

function cardNameToSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")  // strip diacritics: ü→u, é→e
    .replace(/\/\//g, " ")             // split/DFC "A // B" → "A B"
    .replace(/[^a-z0-9\s]/g, " ")      // non-alphanumeric → space
    .trim()
    .replace(/\s+/g, "-")              // spaces → hyphens
    .replace(/-{2,}/g, "-")            // collapse multiple hyphens
    .replace(/^-|-$/g, "");            // trim leading/trailing hyphens
}
const OUTPUT_FILE = join(SCRYFALL_OUTPUT_DIR, "default_cards.jsonl");

interface BulkDataEntry {
  type: string;
  jsonl_download_uri: string;
  updated_at: string;
}

interface BulkDataCatalog {
  data: BulkDataEntry[];
}

async function fetchData(): Promise<void> {
  log.info("Fetching Scryfall bulk data catalog");
  const catalogRes = await fetch(SCRYFALL_BULK_API_URL, { headers: { "User-Agent": SCRYFALL_USER_AGENT } });
  if (!catalogRes.ok) throw new Error(`Catalog request failed: ${catalogRes.status}`);

  const catalog = (await catalogRes.json()) as BulkDataCatalog;
  const entry = catalog.data.find((d) => d.type === "default_cards");
  if (!entry) throw new Error("Could not find 'default_cards' in Scryfall catalog");

  log.info({ updated_at: entry.updated_at }, "Downloading Scryfall bulk data");
  const dataRes = await fetch(entry.jsonl_download_uri, { headers: { "User-Agent": SCRYFALL_USER_AGENT } });
  if (!dataRes.ok) throw new Error(`Download failed: ${dataRes.status}`);

  await mkdir(SCRYFALL_OUTPUT_DIR, { recursive: true });
  const writeStream = createWriteStream(OUTPUT_FILE);
  await pipeline(
    Readable.fromWeb(dataRes.body as import("stream/web").ReadableStream),
    createGunzip(),
    writeStream
  );
  log.info("Downloaded Scryfall card objects");
  log.debug({ path: OUTPUT_FILE }, "Saved bulk data to file");
}

async function importData(): Promise<void> {
  // Populate sets table first so set_type + parent_set_code are available
  // before any queries that join printings → sets.
  await importSets();

  log.info("Reading saved Scryfall data");

  const cardMap = new Map<string, ReturnType<typeof transform>["cardRow"]>();
  const allPrintings: ReturnType<typeof transform>["printingRows"][number][] = [];

  const lines = createInterface({ input: createReadStream(OUTPUT_FILE), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    const value = JSON.parse(line) as ScryfallCard;
    if (!shouldImport(value)) continue;
    const { cardRow, printingRows } = transform(value);
    if (!cardMap.has(cardRow.id)) cardMap.set(cardRow.id, cardRow);
    allPrintings.push(...printingRows);
  }

  log.info({ card_count: cardMap.size }, "Cards to import");

  const uniqueCards = [...cardMap.values()];
  const printingMap = new Map(allPrintings.map((p) => [p.id, p]));
  const uniquePrintings = [...printingMap.values()];

  log.info({ cards: uniqueCards.length, printings: uniquePrintings.length }, "Prepared data for upsert");

  // Slugs are immutable once set — stable URLs are better for SEO.
  // Load all existing slugs from the DB before generating new ones.
  //
  // Two cases this prevents:
  //   1. A new oracle_id tries to claim a slug held by a stale DB row (Scryfall
  //      occasionally reassigns oracle_ids, leaving an old row behind).
  //   2. A cross-batch ordering race where one row in a batch updates its slug
  //      *away from* a value, and another row in the same batch tries to claim it —
  //      PostgreSQL checks the unique constraint per-row, not after the full batch.
  const existingRows = await db.select({ id: schema.cards.id, slug: schema.cards.slug }).from(schema.cards);
  const existingSlugByOracleId = new Map<string, string>(
    existingRows
      .filter((r: { id: string; slug: string | null }) => r.slug !== null)
      .map((r: { id: string; slug: string | null }) => [r.id, r.slug as string] as [string, string])
  );

  // slugsSeen prevents duplicate assignment within this run. Every slug already
  // in the DB is taken, including ones held by cards in this batch — those cards
  // keep their slug, so a new card must never generate it regardless of ordering.
  const slugsSeen = new Set<string>(existingSlugByOracleId.values());

  const cardSlugs = new Map<string, string>(); // oracle_id → slug
  for (const c of uniqueCards) {
    if (existingSlugByOracleId.has(c.id)) {
      cardSlugs.set(c.id, existingSlugByOracleId.get(c.id)!);
    } else {
      // New card — generate slug with collision detection.
      let slug = cardNameToSlug(c.name);
      if (slugsSeen.has(slug)) {
        slug = `${slug}-${c.id.slice(0, 8)}`;
      }
      slugsSeen.add(slug);
      cardSlugs.set(c.id, slug);
    }
  }

  // Insert cards
  for (let i = 0; i < uniqueCards.length; i += BATCH_SIZE) {
    const batch = uniqueCards.slice(i, i + BATCH_SIZE);
    await db.insert(schema.cards).values(batch.map((c) => ({
      id: c.id, name: c.name, slug: cardSlugs.get(c.id)!, manaCost: c.manaCost,
      typeLine: c.typeLine, oracleText: c.oracleText, colors: c.colors,
      colorIdentity: c.colorIdentity, legalities: c.legalities, updatedAt: new Date(),
    }))).onConflictDoUpdate({
      target: schema.cards.id,
      set: {
        name: sql`excluded.name`,
        manaCost: sql`excluded.mana_cost`,
        typeLine: sql`excluded.type_line`, oracleText: sql`excluded.oracle_text`,
        colors: sql`excluded.colors`, colorIdentity: sql`excluded.color_identity`,
        legalities: sql`excluded.legalities`, updatedAt: sql`excluded.updated_at`,
      },
      // Only write the row when Scryfall actually changed something about the card.
      //
      // Without this every nightly import stamps updated_at on all ~33k cards even
      // though the vast majority are printed and never touched again. The sitemap
      // publishes that column as <lastmod> (apps/web/src/app/sitemap.ts), so the
      // whole sitemap claimed every card changed every day — which tells a crawler
      // precisely nothing and trains it to stop believing the field. It also cost
      // ~33k dead tuples a night on a disk that cannot afford the vacuum.
      setWhere: sql`
        cards.name IS DISTINCT FROM excluded.name
        OR cards.mana_cost IS DISTINCT FROM excluded.mana_cost
        OR cards.type_line IS DISTINCT FROM excluded.type_line
        OR cards.oracle_text IS DISTINCT FROM excluded.oracle_text
        OR cards.colors IS DISTINCT FROM excluded.colors
        OR cards.color_identity IS DISTINCT FROM excluded.color_identity
        OR cards.legalities IS DISTINCT FROM excluded.legalities
      `,
    });
  }
  log.info("Cards upserted");

  // Insert printings
  for (let i = 0; i < uniquePrintings.length; i += BATCH_SIZE) {
    const batch = uniquePrintings.slice(i, i + BATCH_SIZE);
    await db.insert(schema.printings).values(batch.map((p) => ({
      id: p.id, cardId: p.cardId, setCode: p.setCode, setName: p.setName,
      releasedAt: p.releasedAt, collectorNumber: p.collectorNumber, flavorName: p.flavorName, rarity: p.rarity,
      isFoil: p.isFoil, finish: p.finish, borderColor: p.borderColor, frameEffects: p.frameEffects,
      frame: p.frame, fullArt: p.fullArt, promoTypes: p.promoTypes, treatment: p.treatment,
      imageUri: p.imageUri, imageUriBack: p.imageUriBack,
      scryfallUri: p.scryfallUri, usdPrice: p.usdPrice, updatedAt: new Date(),
    }))).onConflictDoUpdate({
      target: schema.printings.id,
      set: {
        releasedAt: sql`excluded.released_at`,
        finish: sql`excluded.finish`,
        borderColor: sql`excluded.border_color`,
        frameEffects: sql`excluded.frame_effects`,
        frame: sql`excluded.frame`,
        fullArt: sql`excluded.full_art`,
        promoTypes: sql`excluded.promo_types`,
        treatment: sql`excluded.treatment`,
        rarity: sql`excluded.rarity`,
        flavorName: sql`excluded.flavor_name`,
        imageUri: sql`excluded.image_uri`,
        imageUriBack: sql`excluded.image_uri_back`,
        usdPrice: sql`excluded.usd_price`,
        updatedAt: sql`excluded.updated_at`,
      },
      // Same guard as the cards upsert above: without it every nightly import
      // rewrites all ~141k printings (a new tuple, index entries and WAL each)
      // even though most never change. usd_price still moves daily for many
      // printings, and those rows are written as before.
      setWhere: sql`
        printings.released_at IS DISTINCT FROM excluded.released_at
        OR printings.finish IS DISTINCT FROM excluded.finish
        OR printings.border_color IS DISTINCT FROM excluded.border_color
        OR printings.frame_effects IS DISTINCT FROM excluded.frame_effects
        OR printings.frame IS DISTINCT FROM excluded.frame
        OR printings.full_art IS DISTINCT FROM excluded.full_art
        OR printings.promo_types IS DISTINCT FROM excluded.promo_types
        OR printings.treatment IS DISTINCT FROM excluded.treatment
        OR printings.rarity IS DISTINCT FROM excluded.rarity
        OR printings.flavor_name IS DISTINCT FROM excluded.flavor_name
        OR printings.image_uri IS DISTINCT FROM excluded.image_uri
        OR printings.image_uri_back IS DISTINCT FROM excluded.image_uri_back
        OR printings.usd_price IS DISTINCT FROM excluded.usd_price
      `,
    });
  }
  log.info("Printings upserted");
}

export async function runScryfallImport(): Promise<void> {
  await fetchData();
  await importData();

  // printings is the only thing this import changes, and it is the only thing the
  // facet aggregates are derived from — so this is the one place they can go stale.
  // Failure is logged, not thrown: the card and printing data is already committed.
  try {
    await refreshCardFacets();
  } catch (err) {
    log.error({ err }, "Card facet aggregate refresh failed — printing counts and facets are stale until the next import");
  }

  log.info("Scryfall import complete");
}

// Run directly: tsx src/scryfall/bulk-import.ts
import { fileURLToPath } from "url";
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runScryfallImport()
    .then(() => process.exit(0))
    .catch((err) => {
      log.fatal({ err }, "Fatal error");
      process.exit(1);
    });
}
