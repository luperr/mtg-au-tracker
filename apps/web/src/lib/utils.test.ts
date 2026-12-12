import { describe, it, expect, afterEach, vi } from "vitest";
import { fmtAUD, cardHref, ttlCached } from "./utils.js";

describe("fmtAUD", () => {
  it("formats a whole number", () => {
    expect(fmtAUD(5)).toBe("$5.00");
  });

  it("formats a decimal amount", () => {
    expect(fmtAUD(4.5)).toBe("$4.50");
  });

  it("rounds to 2 decimal places", () => {
    expect(fmtAUD(1.999)).toBe("$2.00");
  });

  it("formats zero", () => {
    expect(fmtAUD(0)).toBe("$0.00");
  });

  it("formats a large price", () => {
    expect(fmtAUD(1234.5)).toBe("$1234.50");
  });
});

describe("cardHref", () => {
  it("uses slug when present", () => {
    expect(cardHref("lightning-bolt", "abc123")).toBe("/cards/lightning-bolt");
  });

  it("falls back to id when slug is null", () => {
    expect(cardHref(null, "abc123")).toBe("/cards/abc123");
  });

  it("falls back to id when slug is undefined", () => {
    expect(cardHref(undefined, "abc123")).toBe("/cards/abc123");
  });

  it("uses slug even when it matches the id", () => {
    expect(cardHref("abc123", "abc123")).toBe("/cards/abc123");
  });

  it("carries the search query and the printing scope, encoded", () => {
    const url = new URL(cardHref("jadzia-dax", "card", { q: "jadzia & dax", printing: "p1" }), "https://example.com");
    expect(url.pathname).toBe("/cards/jadzia-dax");
    expect(url.searchParams.get("q")).toBe("jadzia & dax");
    expect(url.searchParams.get("printing")).toBe("p1");
  });
});

describe("ttlCached", () => {
  afterEach(() => vi.useRealTimers());

  it("shares one read between concurrent callers and serves it until it expires", async () => {
    vi.useFakeTimers();
    let reads = 0;
    const get = ttlCached(async () => ++reads, 1000);
    expect(await Promise.all([get(), get()])).toEqual([1, 1]);
    vi.advanceTimersByTime(999);
    expect(await get()).toBe(1);
    vi.advanceTimersByTime(2);
    expect(await get()).toBe(2);
    expect(reads).toBe(2);
  });

  it("doesn't cache a failed read", async () => {
    let fail = true;
    const get = ttlCached(async () => { if (fail) throw new Error("down"); return "ok"; }, 1000);
    await expect(get()).rejects.toThrow("down");
    fail = false;
    expect(await get()).toBe("ok");
  });
});
