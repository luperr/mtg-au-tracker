import { describe, it, expect } from "vitest";
import { nextStoreScrapeAt, formatCountdown } from "./scrape-schedule.js";

describe("nextStoreScrapeAt", () => {
  it("returns today's 05:00 Sydney when that is still ahead", () => {
    // 17:00Z = 04:00 AEDT on 2 Dec — an hour before the run.
    expect(nextStoreScrapeAt(new Date("2026-12-01T17:00:00.000Z")).toISOString()).toBe("2026-12-01T18:00:00.000Z");
  });

  it("rolls to tomorrow once the run time has passed", () => {
    // 19:00Z = 06:00 AEDT on 2 Dec — an hour after the run.
    expect(nextStoreScrapeAt(new Date("2026-12-01T19:00:00.000Z")).toISOString()).toBe("2026-12-02T18:00:00.000Z");
  });

  it("treats the run minute itself as already due", () => {
    expect(nextStoreScrapeAt(new Date("2026-12-01T18:00:00.000Z")).toISOString()).toBe("2026-12-02T18:00:00.000Z");
  });

  it("uses the standard-time offset outside daylight saving", () => {
    // 00:00Z = 10:00 AEST on 2 Oct; next 05:00 is 19:00Z that evening.
    expect(nextStoreScrapeAt(new Date("2026-10-02T00:00:00.000Z")).toISOString()).toBe("2026-10-02T19:00:00.000Z");
  });

  it("uses the daylight-saving offset once the clocks have moved", () => {
    // 00:00Z = 11:00 AEDT on 5 Oct; next 05:00 is 18:00Z the next evening.
    expect(nextStoreScrapeAt(new Date("2026-10-05T00:00:00.000Z")).toISOString()).toBe("2026-10-05T18:00:00.000Z");
  });

  it("does not slip an hour when the target falls after the changeover", () => {
    // 20:00Z on 3 Oct is already 07:00 AEDT on 4 Oct (DST began 16:00Z on 3 Oct).
    expect(nextStoreScrapeAt(new Date("2026-10-03T20:00:00.000Z")).toISOString()).toBe("2026-10-04T18:00:00.000Z");
  });
});

describe("formatCountdown", () => {
  it("counts down in hours and minutes", () => {
    expect(formatCountdown(3 * 60 * 60 * 1000 + 41 * 60 * 1000)).toBe("3 hr 41 min");
  });

  it("omits a zero minute remainder", () => {
    expect(formatCountdown(2 * 60 * 60 * 1000)).toBe("2 hr");
  });

  it("shows only minutes inside the last hour, rounding up", () => {
    expect(formatCountdown(12 * 60 * 1000)).toBe("12 min");
    expect(formatCountdown(90 * 1000)).toBe("2 min");
  });

  it("handles the last few seconds and a due time", () => {
    expect(formatCountdown(20 * 1000)).toBe("under a minute");
    expect(formatCountdown(0)).toBe("any moment");
    expect(formatCountdown(-5000)).toBe("any moment");
  });
});
