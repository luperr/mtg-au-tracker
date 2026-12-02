import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ScrapedCard } from "@mtg-au/shared";

const state = vi.hoisted(() => ({
  stores: [] as { id: string }[],
  refresh: vi.fn<() => Promise<void>>(),
  rebuild: vi.fn<(reason: string) => Promise<void>>(),
}));

vi.mock("../lib/db.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/db.js")>();
  const chain = {
    where: async () => undefined,
    values: () => ({ onConflictDoNothing: async () => undefined, then: (r: (v: unknown) => void) => r(undefined) }),
  };
  const tx = { execute: async () => undefined, delete: () => chain, insert: () => chain };
  return {
    ...actual,
    db: {
      select: () => ({ from: () => ({ where: async () => state.stores }) }),
      transaction: async (fn: (t: typeof tx) => Promise<void>) => fn(tx),
    },
  };
});
vi.mock("../seed.js", () => ({ seedStores: async () => undefined }));
vi.mock("../matching/card-matcher.js", () => ({
  CardMatcher: class {
    async build() {}
    match() { return { printingId: "p1", matchType: "exact", confidence: 1 }; }
  },
}));
vi.mock("./stores.config.js", () => ({
  STORE_REGISTRY: [],
  shopifyStores: () => [],
  crystalCommerceStores: () => [{ id: "slow" }],
}));
vi.mock("../market/refresh-card-aggregates.js", () => ({ refreshCardPrices: state.refresh }));
vi.mock("../market/card-listings.js", () => ({ rebuildCardListings: state.rebuild }));

const { runAllStores, SCRAPERS } = await import("./run-all.js");

const card: ScrapedCard = {
  rawName: "Test card", setCode: null, setName: null, collectorNumber: null,
  price: "1.00", priceType: "sell", condition: "NM", isFoil: false,
  inStock: true, sourceUrl: "https://example.test/card",
};

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}

function register(id: string, beforeYield: () => Promise<void> = async () => undefined) {
  SCRAPERS[id] = () => ({
    async *scrapeAll() { await beforeYield(); yield card; },
    async close() {},
  }) as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  state.refresh.mockResolvedValue(undefined);
  state.rebuild.mockResolvedValue(undefined);
  state.stores = [];
});

describe("publishing completed stores", () => {
  it("makes a finished store visible while another lane is still scraping", async () => {
    const slow = deferred();
    state.stores = [{ id: "fast" }, { id: "slow" }];
    register("fast");
    register("slow", () => slow.promise);
    const run = runAllStores();
    try {
      await vi.waitFor(() => expect(state.rebuild).toHaveBeenCalledWith("store:fast"));
      expect(state.rebuild).not.toHaveBeenCalledWith("store:slow");
    } finally {
      slow.resolve();
      await run;
    }
    expect(state.rebuild).toHaveBeenCalledWith("store:slow");
  });

  it("serializes publication when stores in both lanes finish together", async () => {
    const firstRefresh = deferred();
    const slowFinished = deferred();
    state.stores = [{ id: "fast" }, { id: "slow" }];
    register("fast");
    register("slow", async () => { slowFinished.resolve(); });
    state.refresh.mockImplementationOnce(() => firstRefresh.promise);
    const run = runAllStores();
    try {
      await slowFinished.promise;
      await vi.waitFor(() => expect(state.refresh).toHaveBeenCalledTimes(1));
      expect(state.rebuild).not.toHaveBeenCalled();
    } finally {
      firstRefresh.resolve();
      await run;
    }
    expect(state.refresh).toHaveBeenCalledTimes(2);
    expect(state.rebuild.mock.calls).toEqual([["store:fast"], ["store:slow"]]);
  });

  it("does not publish a failed store transaction", async () => {
    state.stores = [{ id: "fast" }, { id: "failed" }];
    register("fast");
    register("failed", async () => { throw new Error("upstream unavailable"); });
    await runAllStores();
    expect(state.rebuild.mock.calls).toEqual([["store:fast"]]);
  });
});
