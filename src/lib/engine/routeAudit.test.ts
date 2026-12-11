import { describe, it, expect } from "vitest";
import { routeQualityAudit, scheduleDiff, buildScheduleDiffCsv } from "./routeAudit";
import type { ScheduleTripSnapshot } from "../types";

describe("routeAudit — jakość trasy", () => {
  const path: Array<[number, number]> = [
    [50.77, 16.28],
    [50.771, 16.281],
    [50.772, 16.282],
  ];

  it("brak kształtu = missing-shape (error)", () => {
    const issues = routeQualityAudit({
      stops: [{ name: "Rynek", lat: 50.77, lon: 16.28 }],
      path: [],
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].kind).toBe("missing-shape");
    expect(issues[0].severity).toBe("error");
  });

  it("przystanek daleko od trasy = stop-off-route", () => {
    const issues = routeQualityAudit({
      stops: [
        { name: "Na trasie", lat: 50.771, lon: 16.281 },
        { name: "Błąd", lat: 50.79, lon: 16.31 }, // ~2 km
      ],
      path,
    });
    const off = issues.filter((i) => i.kind === "stop-off-route");
    expect(off).toHaveLength(1);
    expect(off[0].message).toContain("Błąd");
  });

  it("skok >400 m = straight-jump", () => {
    const gappy: Array<[number, number]> = [
      [50.77, 16.28],
      [50.775, 16.28], // ~556 m
    ];
    const issues = routeQualityAudit({ stops: [], path: gappy });
    expect(issues.some((i) => i.kind === "straight-jump")).toBe(true);
  });

  it("spójna trasa bez przystanków nie daje błędów", () => {
    expect(routeQualityAudit({ stops: [], path })).toHaveLength(0);
  });

  it("length-mismatch przy dużym rozjeździe długości", () => {
    const issues = routeQualityAudit({ stops: [], path, expectedLengthKm: 50 });
    expect(issues.some((i) => i.kind === "length-mismatch")).toBe(true);
  });
});

describe("scheduleDiff — dodane/usunięte/zmienione", () => {
  const snap = (
    tripId: string,
    line: string,
    start: number,
    end: number,
  ): ScheduleTripSnapshot => ({ tripId, line, startMs: start, endMs: end });

  it("klasyfikuje różnice per linia", () => {
    const baseline = [
      snap("t1", "15", 1000, 2000),
      snap("t2", "15", 3_000_000, 4_000_000),
      snap("t3", "2", 5000, 6000),
    ];
    const current = [
      snap("t1", "15", 1000, 2000), // unchanged
      snap("t2", "15", 3_060_001, 4_060_001), // changed (>60 s)
      snap("t4", "2", 7000, 8000), // added
      // t3 removed
    ];
    const d = scheduleDiff(baseline, current);
    const l15 = d.lines.find((l) => l.line === "15");
    const l2 = d.lines.find((l) => l.line === "2");
    expect(l15).toEqual({ line: "15", added: 0, removed: 0, changed: 1, unchanged: 1 });
    expect(l2).toEqual({ line: "2", added: 1, removed: 1, changed: 0, unchanged: 0 });
    expect(d.totalAdded).toBe(1);
    expect(d.totalRemoved).toBe(1);
    expect(d.totalChanged).toBe(1);
  });

  it("CSV ma BOM, nagłówek i wiersz RAZEM", () => {
    const d = scheduleDiff([], [snap("t1", "15", 1000, 2000)]);
    const csv = buildScheduleDiffCsv(d);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain('"Linia"');
    expect(csv).toContain('"RAZEM"');
    expect(csv).toContain('"15"');
  });
});
