/** Read-only compatibility check. Samples at most one small page per configured scope. */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { CardMatcher } from "../matching/card-matcher.js";
import {
  buildProductQuery, COLLECTION_QUERY, GRAPHQL_VARIANT_LIMIT, parseCollectionPage, parseProductsPage,
  PRODUCTS_QUERY, storefrontUrl, type CollectionResponse, type StorefrontResponse,
} from "./shopify-graphql.js";
import { mapProduct } from "./shopify.js";
import { STORE_REGISTRY } from "./stores.config.js";

async function main() {
  const ids = process.argv.slice(2);
  const stores = STORE_REGISTRY.filter((store) => ids.includes(store.id) && store.shopify);
  if (!ids.length || stores.length !== new Set(ids).size) {
    throw new Error("Supply one or more registered Shopify store IDs");
  }
  const matcher = new CardMatcher();
  const snapshot = process.env.PRINTING_INDEX_SNAPSHOT;
  if (snapshot) {
    const entries = gunzipSync(readFileSync(snapshot)).toString("utf8").trim().split("\n").map((line) => JSON.parse(line));
    matcher.buildForTesting(entries);
  } else {
    await matcher.build();
  }

  for (const store of stores) {
    const config = { id: store.id, baseUrl: store.baseUrl, ...store.shopify! };
    const start = performance.now();
    try {
      const handles = config.collectionHandles ?? (config.collectionHandle ? [config.collectionHandle] : []);
      const scopes = handles.length ? handles.map((handle) => ({ handle })) :
        (config.productTypes ?? [null]).map((type) => ({ query: buildProductQuery(type) }));
      const seen = new Set<number>();
      let variants = 0, matched = 0, unmatched = 0, inStockMatched = 0;
      const examples: object[] = [];
      for (const scope of scopes) {
        const response = await fetch(storefrontUrl(config.baseUrl), {
          method: "POST",
          headers: { "Content-Type": "application/json", "User-Agent": "ScryMarket (Shopify compatibility check)" },
          signal: AbortSignal.timeout(15_000),
          body: JSON.stringify({
            query: "handle" in scope ? COLLECTION_QUERY : PRODUCTS_QUERY,
            variables: { ...scope, cursor: null, pageSize: 12, variantLimit: GRAPHQL_VARIANT_LIMIT },
          }),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body: unknown = await response.json();
        const page = "handle" in scope
          ? parseCollectionPage(body as CollectionResponse, scope.handle!)
          : parseProductsPage(body as StorefrontResponse, scope.query!);
        if (page.truncatedVariantProducts) throw new Error("Sample contains a truncated variant list");
        for (const product of page.products) {
          if (seen.has(product.id)) continue;
          seen.add(product.id);
          variants += product.variants.length;
          for (const card of mapProduct(product, config)) {
            const result = matcher.match(card, config.strictMatching);
            if (result.printingId) {
              matched++;
              if (card.inStock) inStockMatched++;
            } else {
              unmatched++;
            }
            if (examples.length < 4) examples.push({
              title: product.title, set: card.setCode ?? card.setName, collector: card.collectorNumber,
              finish: card.finish, price: card.price, inStock: card.inStock, printing: result.printingId,
            });
          }
        }
      }
      console.log(JSON.stringify({ store: store.id, products: seen.size, variants, matched, unmatched,
        inStockMatched, seconds: Number(((performance.now() - start) / 1000).toFixed(2)), examples }));
    } catch (error) {
      console.error(JSON.stringify({ store: store.id, error: String(error) }));
      process.exitCode = 1;
    }
  }
}

main().then(() => process.exit(process.exitCode ?? 0)).catch((error) => {
  console.error(error);
  process.exit(1);
});
