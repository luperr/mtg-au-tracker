import { beforeEach, describe, expect, it, vi } from "vitest";

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("./client.js", () => ({ sql: query }));
import { getCardPriceHistory } from "./history";

describe("card history scope", () => {
  beforeEach(() => query.mockReset());

  it("keeps the exact foil printing ID when loading historical prices", async () => {
    query.mockResolvedValue([
      { date: "2026-11-29", price: "60.48" },
      { date: "2026-12-02", price: "51.00" },
    ]);
    const history = await getCardPriceHistory("riker", "printing-519_foil");
    expect(query.mock.calls[0].slice(1)).toEqual(["printing-519_foil", "riker"]);
    expect(history).toEqual({
      aggregate: [{ date: "2026-11-29", price: 60.48 }, { date: "2026-12-02", price: 51 }],
      bySet: [],
    });
  });

  it("does not substitute overall prices when the selected printing has no history", async () => {
    query.mockResolvedValue([]);
    expect(await getCardPriceHistory("riker", "printing-519_foil"))
      .toEqual({ aggregate: [], bySet: [] });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("restores daily overall minima when there is no printing selection", async () => {
    query.mockResolvedValue([
      { set_code: "aaa", set_name: "First", date: "2026-12-01", price: "4.50" },
      { set_code: "bbb", set_name: "Second", date: "2026-12-01", price: "1.00" },
      { set_code: "aaa", set_name: "First", date: "2026-12-02", price: "3.00" },
    ]);
    const history = await getCardPriceHistory("riker", null);
    expect(history.aggregate).toEqual([
      { date: "2026-12-01", price: 1 }, { date: "2026-12-02", price: 3 },
    ]);
    expect(history.bySet).toHaveLength(1);
    expect(query.mock.calls[0].slice(1)).toEqual(["riker"]);
  });
});
