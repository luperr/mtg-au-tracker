import { describe, expect, it } from "vitest";

const url = process.env.SHOPIFY_TEST_DATABASE_URL;

describe.skipIf(!url)("Shopify replacement transaction", () => {
  it("keeps one copy on retries and preserves offers and history on a partial collection failure", async () => {
    if (!url || !new URL(url).pathname.startsWith("/shopify_test_")) {
      throw new Error("Use a migrated disposable database named shopify_test_*");
    }
    process.env.DATABASE_URL = url;
    const { db, schema } = await import("../lib/db.js");
    const { runStore } = await import("./run-all.js");
    const { ShopifyScraper } = await import("./shopify.js");
    const { CardMatcher } = await import("../matching/card-matcher.js");
    const { eq } = await import("drizzle-orm");

    const storeId = "shopify_reconciliation_fixture";
    const printing = { id: "shopify-test-printing", setCode: "tsp", setName: "Time Spiral",
      collectorNumber: "157", isFoil: false, cardName: "Fury Sliver" };
    await db.insert(schema.stores).values({ id: storeId, name: "Fixture", baseUrl: "https://example.test" });
    await db.insert(schema.cards).values({ id: "shopify-test-card", name: printing.cardName, typeLine: "Creature" });
    await db.insert(schema.printings).values({
      ...printing, cardId: "shopify-test-card", rarity: "uncommon", scryfallUri: "https://scryfall.com",
    });
    const matcher = new CardMatcher();
    matcher.buildForTesting([printing]);
    const product = {
      id: "gid://shopify/Product/100", title: "Fury Sliver [Time Spiral]", handle: "fury-sliver",
      productType: "MTG Single", tags: [], options: [{ name: "Condition", values: ["Near Mint"] }],
      variants: { edges: [{
        node: { id: "gid://shopify/ProductVariant/200", title: "Near Mint", sku: "TSP-157-EN-NF-1",
          availableForSale: true, price: { amount: "0.80", currencyCode: "AUD" },
          selectedOptions: [{ name: "Condition", value: "Near Mint" }] },
      }], pageInfo: { hasNextPage: false } },
    };
    class FixtureScraper extends ShopifyScraper {
      constructor(private readonly fail: boolean) {
        super({ id: storeId, baseUrl: "https://example.test", collectionHandles: ["old", "new"], strictMatching: true });
      }
      protected override async postJson<T>(_url: string, body: unknown): Promise<T> {
        const { variables } = body as { variables: { handle: string } };
        if (this.fail && variables.handle === "new") throw new Error("second collection unavailable");
        return { data: { collection: { products: {
          edges: [{ cursor: "only", node: product }], pageInfo: { hasNextPage: false },
        } } } } as T;
      }
    }

    const prices = () => db.select().from(schema.storePrices).where(eq(schema.storePrices.storeId, storeId));
    const history = () => db.select().from(schema.priceHistory).where(eq(schema.priceHistory.storeId, storeId));
    await db.insert(schema.storePrices).values({ printingId: printing.id, storeId,
      priceAud: "1.20", condition: "LP", priceType: "sell", inStock: true,
      url: "https://example.test/removed", scrapedAt: new Date("2020-01-01T00:00:00Z") });
    try {
      await runStore(storeId, new FixtureScraper(false), matcher);
      await runStore(storeId, new FixtureScraper(false), matcher);
      const before = await prices();
      const snapshots = await history();
      expect(before).toHaveLength(2);
      expect(before.find((row) => row.condition === "NM")).toMatchObject({ printingId: printing.id, priceAud: "0.80", inStock: true });
      expect(before.find((row) => row.condition === "LP")).toMatchObject({ priceAud: "1.20", inStock: false, scrapedAt: new Date("2020-01-01T00:00:00Z") });
      expect(snapshots).toHaveLength(1);
      await expect(runStore(storeId, new FixtureScraper(true), matcher)).rejects.toThrow("second collection unavailable");
      expect(await prices()).toEqual(before);
      expect(await history()).toEqual(snapshots);
    } finally {
      await db.delete(schema.storePrices).where(eq(schema.storePrices.storeId, storeId));
      await db.delete(schema.priceHistory).where(eq(schema.priceHistory.storeId, storeId));
      await db.delete(schema.printings).where(eq(schema.printings.id, printing.id));
      await db.delete(schema.cards).where(eq(schema.cards.id, "shopify-test-card"));
      await db.delete(schema.stores).where(eq(schema.stores.id, storeId));
      await db.$client.end();
    }
  });
});
