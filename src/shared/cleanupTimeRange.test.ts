import { describe, expect, it } from "vitest";
import { cleanupTimeRangeLabel, cleanupTimeRangeToFilter, emptyTimeRange } from "./cleanupTimeRange";

describe("cleanup time ranges", () => {
  const now = new Date("2026-05-10T12:00:00").getTime();

  it("keeps default cleanup unlimited", () => {
    expect(cleanupTimeRangeToFilter({ mode: "all" }, now)).toEqual({});
    expect(cleanupTimeRangeLabel({ mode: "all" })).toBe("All time");
  });

  it("builds quick range filters", () => {
    expect(cleanupTimeRangeToFilter({ mode: "hour" }, now).startTime).toBe(now - 60 * 60 * 1000);
    expect(cleanupTimeRangeToFilter({ mode: "day" }, now).startTime).toBe(now - 24 * 60 * 60 * 1000);
    expect(cleanupTimeRangeToFilter({ mode: "week" }, now).startTime).toBe(now - 7 * 24 * 60 * 60 * 1000);
  });

  it("builds custom date range filters", () => {
    const filter = cleanupTimeRangeToFilter({ mode: "custom", startDate: "2026-05-01", endDate: "2026-05-10" }, now);
    expect(filter.startTime).toBe(new Date("2026-05-01T00:00:00").getTime());
    expect(filter.endTime).toBe(new Date("2026-05-10T23:59:59.999").getTime());
    expect(cleanupTimeRangeLabel({ mode: "custom", startDate: "2026-05-01", endDate: "2026-05-10" })).toBe("2026-05-01 to 2026-05-10");
  });
  it("keeps open, inclusive local days and rejects partial, reversed or impossible dates", () => {
    for (let year = 1996; year <= 2052; year++) {
      for (const value of [String(year), `${year}-0`, `${year}-13-01`, `${year}-02-30`]) {
        expect(emptyTimeRange(cleanupTimeRangeToFilter({mode: "custom", startDate: value}))).toBe(true);
        expect(emptyTimeRange(cleanupTimeRangeToFilter({mode: "custom", endDate: value}))).toBe(true);
      }
      const iso = `${year}-02-28`;
      const filter = cleanupTimeRangeToFilter({mode: "custom", startDate: iso});
      expect(filter).toEqual({startTime: new Date(iso + "T00:00:00").getTime(), endTime: undefined});
      expect(emptyTimeRange(cleanupTimeRangeToFilter({mode: "custom", startDate: iso, endDate: `${year}-01-01`}))).toBe(true);
    }
  });

});
