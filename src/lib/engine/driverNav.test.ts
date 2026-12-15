import { describe, expect, it } from "vitest";
import { buildDriverNav, haversineM, navStatus, projectOnRoute, type NavStop } from "./driverNav";

// Prosta trasa N–S wzdłuż południka16.0: co0.01°≈1.11 km.
const stops: NavStop[] = [
  { name: "A", lat: 50.0, lon: 16.0, plannedMs: Date.UTC(2026, 11, 15, 5, 0) },
  { name: "B", lat: 50.01, lon: 16.0, plannedMs: Date.UTC(2026, 11, 15, 5, 3) },
  { name: "C", lat: 50.02, lon: 16.0, plannedMs: Date.UTC(2026, 11, 15, 5, 6) },
];

describe("driverNav: budowa trasy", () => {
  it("haversine1° szerokości ≈111.19 km", () => {
    expect(haversineM(50, 16, 51, 16)).toBeCloseTo(111195, -2);
  });

  it("suma segmentów = totalM, start/koniec z przystanków", () => {
    const nav = buildDriverNav("Kurs", "#fff", stops)!;
    expect(nav.totalM).toBeGreaterThan(2000);
    expect(nav.totalM).toBeLessThan(2400);
    expect(nav.startMs).toBe(stops[0].plannedMs);
    expect(nav.endMs).toBe(stops[2].plannedMs);
  });

  it("mniej niż2 przystanki = null", () => {
    expect(buildDriverNav("x", "#fff", [stops[0]])).toBeNull();
  });
});

describe("driverNav: rzut pozycji na trasę", () => {
  const nav = buildDriverNav("Kurs", "#fff", stops)!;

  it("punkt między A a B — along≈ ćwiartka trasy, następny = B", () => {
    const proj = projectOnRoute(nav, 50.005, 16.0);
    expect(proj.distM).toBeLessThan(5);
    expect(proj.alongM).toBeCloseTo(nav.totalM / 4, -2);
    expect(proj.nextStopIdx).toBe(1);
    expect(proj.distToNextM).toBeGreaterThan(0);
    expect(proj.distToNextM).toBeLessThan(nav.totalM);
  });

  it("punkt w B (połowa trasy) — along≈ połowa, następny = C", () => {
    const proj = projectOnRoute(nav, 50.01, 16.0);
    expect(proj.alongM).toBeCloseTo(nav.totalM / 2, -1);
    expect(proj.nextStopIdx).toBe(2);
    expect(proj.distToNextM).toBeGreaterThan(0);
  });

  it("punkt na starcie — along0, następny przystanek B", () => {
    const proj = projectOnRoute(nav, 50.0, 16.0);
    expect(proj.alongM).toBeCloseTo(0, 0);
    expect(proj.nextStopIdx).toBe(1);
  });

  it("punkt poza trasą (na wschód) — dodatnia odległość od trasy", () => {
    const proj = projectOnRoute(nav, 50.01, 16.01);
    expect(proj.distM).toBeGreaterThan(500);
    // Rzut wciąż leży na trasie (między B a C).
    expect(proj.alongM).toBeGreaterThan(1000);
    expect(proj.alongM).toBeLessThan(nav.totalM);
  });

  it("punkt za końcem — along=cała trasa, następny = ostatni", () => {
    const proj = projectOnRoute(nav, 50.05, 16.0);
    expect(proj.alongM).toBeCloseTo(nav.totalM, -1);
    expect(proj.nextStopIdx).toBe(2);
    expect(proj.distToNextM).toBeCloseTo(0, 0);
  });
});

describe("driverNav: status (ETA, opóźnienie)", () => {
  const nav = buildDriverNav("Kurs", "#fff", stops)!;

  it("na starcie o czasie rozkładowym — opóźnienie0, reszta ≈ cała trasa", () => {
    const st = navStatus(nav, 50.0, 16.0, stops[0].plannedMs);
    expect(st.delayMin).toBe(0);
    expect(st.remainingM).toBeCloseTo(nav.totalM, -1);
    expect(st.etaMs).toBeGreaterThan(stops[0].plannedMs);
    expect(st.nextStopName).toBe("B");
  });

  it("10 min później niż rozkład w tym samym punkcie — +10 min", () => {
    const st = navStatus(nav, 50.0, 16.0, stops[0].plannedMs + 10 * 60000);
    expect(st.delayMin).toBe(10);
  });

  it("ETA rośnie wraz z pozostałą drogą", () => {
    const early = navStatus(nav, 50.0, 16.0, stops[0].plannedMs);
    const late = navStatus(nav, 50.01, 16.0, stops[0].plannedMs);
    expect(late.remainingM).toBeLessThan(early.remainingM);
    expect(late.etaMs).toBeLessThan(early.etaMs);
  });
});
