import { describe, it, expect } from "vitest";
import {
  recordHour,
  hourInRange,
  summarizeDelays,
  groupByDay,
  groupByHour,
  heatmapCells,
  delayTone,
  recentDayIds,
} from "./historyInsights";

describe("historyInsights", () => {
  it("recordHour: pole hour lub znacznik czasu", () => {
    expect(recordHour({ hour: 7 })).toBe(7);
    expect(recordHour({ firstSeenMs: new Date(2026, 11, 12, 15, 30).getTime() })).toBe(15);
    expect(recordHour({})).toBeNull();
    expect(recordHour({ hour: 99 })).toBeNull();
  });

  it("hourInRange: zwykły i przechodzący przez północ", () => {
    expect(hourInRange(8, 6, 10)).toBe(true);
    expect(hourInRange(12, 6, 10)).toBe(false);
    expect(hourInRange(23, 22, 5)).toBe(true); // noc: 22–05
    expect(hourInRange(3, 22, 5)).toBe(true);
    expect(hourInRange(12, 22, 5)).toBe(false);
    expect(hourInRange(6, 6, 6)).toBe(true); // jeden punkt
  });

  it("summarizeDelays: liczba, na czas (≤3), średnia, P90", () => {
    const records = [0, 1, 2, 3, 10, 30, 60, null, undefined].map((d) => ({
      maxDelayMin: d as number | null | undefined,
    }));
    const s = summarizeDelays(records as never);
    expect(s.count).toBe(9);
    expect(s.withDelay).toBe(7); // 0,1,2,3,10,30,60 (null/undefined pominięte)
    expect(s.onTimePct).toBe(57); // 4 z7 ≤3 → 57,1%
    expect(s.average).toBe(15.1); // 106/7
    expect(s.p90).toBe(60); // idx ceil(7*0.9)-1 = 6 → 60
    expect(summarizeDelays([]).withDelay).toBe(0);
  });

  it("groupByDay i groupByHour", () => {
    const records = [
      { dateId: "2026-12-11", hour: 8, maxDelayMin: 2 },
      { dateId: "2026-12-11", hour: 8, maxDelayMin: 6 },
      { dateId: "2026-12-12", hour: 9, maxDelayMin: 0 },
      { dateId: undefined, hour: 9, maxDelayMin: 5 },
    ];
    const days = groupByDay(records);
    expect(days).toHaveLength(2);
    expect(days[0]).toEqual({ date: "2026-12-11", count: 2, avgDelay: 4 });
    expect(days[1].avgDelay).toBe(0);
    const hours = groupByHour(records);
    expect(hours[8]).toBe(2);
    expect(hours[9]).toBe(2);
  });

  it("heatmapCells: średnia per dzień i godzina", () => {
    const cells = heatmapCells([
      { dateId: "2026-12-12", hour: 7, maxDelayMin: 4 },
      { dateId: "2026-12-12", hour: 7, maxDelayMin: 8 },
      { dateId: "2026-12-12", hour: 7, maxDelayMin: null },
      { dateId: "2026-12-12", hour: 18, maxDelayMin: 1 },
    ]);
    const row = cells.get("2026-12-12");
    expect(row?.get(7)).toEqual({ avgDelay: 6, count: 2 });
    expect(row?.get(18)).toEqual({ avgDelay: 1, count: 1 });
  });

  it("delayTone: progi kolorów", () => {
    expect(delayTone(null)).toBe("none");
    expect(delayTone(-2)).toBe("good");
    expect(delayTone(0)).toBe("good");
    expect(delayTone(2)).toBe("ok");
    expect(delayTone(7)).toBe("warn");
    expect(delayTone(20)).toBe("bad");
  });

  it("recentDayIds: ostatnie N dni zawiera dziś i wczoraj", () => {
    const set = recentDayIds(2);
    const today = new Date();
    const id = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    expect(set.has(id(today))).toBe(true);
    expect(set.has(id(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)))).toBe(
      true,
    );
    expect(set.has(id(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 5)))).toBe(
      false,
    );
  });
});
