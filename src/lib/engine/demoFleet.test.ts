import { describe, it, expect } from "vitest";
import { buildDemoFleet } from "./demoFleet";
import type { BusStop } from "../types";

function stops(): BusStop[] {
  const mk = (id: string, name: string, lat: number, lon: number, lines: string[]): BusStop => ({
    id,
    name,
    lat,
    lon,
    lines,
    shelter: false,
    source: "snapshot",
  });
  return [
    mk("1", "Rynek", 50.77, 16.28, ["15"]),
    mk("2", "Galeria", 50.78, 16.3, ["15"]),
    mk("3", "Deptak", 50.79, 16.32, ["15"]),
    mk("4", "Węzeł", 50.8, 16.34, ["15"]),
    mk("5", "Pętla", 50.81, 16.36, ["15"]),
    mk("6", "Lotnisko", 50.82, 16.38, ["15"]),
    mk("7", "Terminal", 50.83, 16.4, ["15"]),
    mk("8", "Ostatni", 50.84, 16.42, ["15"]),
    // linia z jednym przystankiem — pomijana
    mk("9", "Osobny", 50.7, 16.2, ["99"]),
  ];
}

describe("buildDemoFleet — dane demonstracyjne", () => {
  it("buduje autobusy tylko dla linii z ≥2 przystankami", () => {
    const fleet = buildDemoFleet(stops(), Date.now());
    expect(fleet.length).toBeGreaterThanOrEqual(1);
    expect(fleet.every((v) => v.routeName === "15")).toBe(true);
    expect(fleet.every((v) => v.demo && v.simulated)).toBe(true);
    expect(fleet.every((v) => v.delayKnown === false)).toBe(true);
  });

  it("pozycje leżą w granicach sieci przystanków", () => {
    const fleet = buildDemoFleet(stops(), Date.now());
    for (const v of fleet) {
      expect(v.lat).toBeGreaterThanOrEqual(50.77 - 0.01);
      expect(v.lat).toBeLessThanOrEqual(50.84 + 0.01);
      expect(v.lon).toBeGreaterThanOrEqual(16.28 - 0.01);
      expect(v.lon).toBeLessThanOrEqual(16.42 + 0.01);
    }
  });

  it("linia ≥8 przystanków dostaje2 autobusy, operator widoczny", () => {
    const fleet = buildDemoFleet(stops(), Date.now());
    expect(fleet.length).toBe(2);
    expect(fleet[0].operatorKey).toBe("mzuk"); // linia 15 → MZUK wg heurystyki
    expect(fleet[0].vehicleId.startsWith("D-15-")).toBe(true);
  });

  it("pozycje zmieniają się w czasie (autobusy jeżdżą)", () => {
    const t1 = Date.parse("2026-12-11T08:00:00Z");
    const a = buildDemoFleet(stops(), t1)[0];
    const b = buildDemoFleet(stops(), t1 + 60_000)[0];
    expect(a.lat !== b.lat || a.lon !== b.lon).toBe(true);
  });
});
