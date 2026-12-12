import { describe, expect, it } from "vitest";
import { boardLegend, formatEta, minutesUntil, nextDepartures } from "./stopBoard";
import { groupDeparturesByLine } from "./departureGroups";
import type { StopDepartureItem } from "./types";

function dep(partial: Partial<StopDepartureItem>): StopDepartureItem {
  return {
    tripId: "T1",
    serviceDateId: "20261212",
    kursowkaId: "",
    kursowka: "",
    brigadeSource: "gtfs",
    routeShort: "2",
    routeColor: "#123456",
    routeTextColor: "#ffffff",
    routeLong: "",
    headsign: "",
    finalStop: "",
    direction: 0,
    minutes: 0,
    atMs: 1_000,
    clock: "10:00",
    dateLabel: "2026-12-12",
    isRealtime: false,
    delaySeconds: 0,
    vehicleId: null,
    operatorName: null,
    operatorKey: null,
    ...partial,
  };
}

describe("stopBoard", () => {
  it("formatEta: teraz / minuty / godziny", () => {
    expect(formatEta(0)).toBe("teraz");
    expect(formatEta(45)).toBe("za 45 min");
    expect(formatEta(120)).toBe("za 2 h");
    expect(formatEta(125)).toBe("za 2 h 5 min");
  });

  it("minutesUntil zaokrąglają w dół", () => {
    expect(minutesUntil(90_000, 0)).toBe(1);
    expect(minutesUntil(59_000, 0)).toBe(0);
    expect(minutesUntil(-5_000, 0)).toBe(0);
  });

  it("nextDepartures: sortuje po czasie, pomija odjechane, limit", () => {
    const groups = groupDeparturesByLine([
      dep({ tripId: "a", routeShort: "2", atMs: 300_000, clock: "10:05" }),
      dep({ tripId: "b", routeShort: "5", atMs: 100_000, clock: "10:01" }),
      dep({ tripId: "c", routeShort: "8", atMs: -10_000, clock: "09:59" }),
      dep({ tripId: "d", routeShort: "18", atMs: 200_000, clock: "10:03" }),
    ]);
    const rows = nextDepartures(groups, { nowMs: 0, limit: 2 });
    expect(rows).toHaveLength(2);
    expect(rows[0].clock).toBe("10:01");
    expect(rows[1].clock).toBe("10:03");
    expect(rows[0].minutes).toBe(1);
  });

  it("boardLegend zwraca tylko litery z oficjalnym opisem", () => {
    const groups = groupDeparturesByLine([
      dep({
        tripId: "a",
        headsign: "Boguszów-Gorc - Kuźnice",
        finalStop: "Boguszów-Gorc - Kuźnice",
      }),
      dep({
        tripId: "b",
        headsign: "Boguszów-Gorc - Kuźnice",
        finalStop: "Boguszów-Gorc - Kuźnice",
      }),
      dep({ tripId: "c", headsign: "Plac Grunwaldzki", finalStop: "Plac Grunwaldzki" }),
    ]);
    const letters = boardLegend(groups);
    expect(letters.some((row) => row.code === "k" && row.line === "2")).toBe(true);
    // Kurs podstawowy (bez litery) nie tworzy wpisu legendy.
    expect(letters.every((row) => row.code !== "")).toBe(true);
  });
});
