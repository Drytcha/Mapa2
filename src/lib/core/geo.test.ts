import { describe, it, expect } from "vitest";
import {
  distanceM,
  distanceCoords,
  bearingDeg,
  pathLengthM,
  pointAtProgress,
  repairShapeGaps,
  nearestIndex,
  nearestSegmentIndex,
  simplifyForEditing,
} from "./geo";

describe("geo — odległości i interpolacja", () => {
  it("distanceM zgodna z haversine (0,01° szerokości ~1112 m)", () => {
    const d = distanceM([50.77, 16.28], [50.78, 16.28]);
    expect(d).toBeGreaterThan(1100);
    expect(d).toBeLessThan(1125);
    expect(distanceCoords(50.77, 16.28, 50.77, 16.28)).toBe(0);
  });

  it("bearingDeg: północ ~0°, wschód ~90°", () => {
    const north = bearingDeg([50.77, 16.28], [50.78, 16.28]);
    const east = bearingDeg([50.77, 16.28], [50.77, 16.29]);
    expect(Math.abs(north)).toBeLessThan(1);
    expect(Math.abs(east - 90)).toBeLessThan(1);
  });

  it("pathLengthM sumuje odcinki", () => {
    const len = pathLengthM([
      [50.77, 16.28],
      [50.78, 16.28],
      [50.79, 16.28],
    ]);
    expect(len).toBeGreaterThan(2200);
    expect(len).toBeLessThan(2250);
  });

  it("pointAtProgress: skrajne wartości i środek", () => {
    const line: Array<[number, number]> = [
      [50.77, 16.28],
      [50.78, 16.28],
    ];
    expect(pointAtProgress(line, 0)).toEqual(line[0]);
    expect(pointAtProgress(line, 1)).toEqual(line[1]);
    const mid = pointAtProgress(line, 0.5);
    expect(mid[0]).toBeCloseTo(50.775, 5);
    expect(pointAtProgress([], 0.5)).toEqual([0, 0]);
  });

  it("repairShapeGaps rozdziela skoki >250 m co ~200 m", () => {
    const gap: Array<[number, number]> = [
      [50.77, 16.28],
      [50.775, 16.28], // ~556 m skoku
    ];
    const fixed = repairShapeGaps(gap);
    expect(fixed.length).toBeGreaterThan(2);
    for (let i = 1; i < fixed.length; i++) {
      expect(distanceM(fixed[i - 1], fixed[i])).toBeLessThanOrEqual(250);
    }
    expect(fixed[0]).toEqual(gap[0]);
    expect(fixed[fixed.length - 1]).toEqual(gap[1]);
    // brak dziur — bez zmian
    const small: Array<[number, number]> = [
      [50.77, 16.28],
      [50.7701, 16.28],
    ];
    expect(repairShapeGaps(small)).toHaveLength(2);
  });

  it("nearestIndex wskazuje najbliższy punkt", () => {
    const pts: Array<[number, number]> = [
      [50.77, 16.28],
      [50.78, 16.28],
      [50.79, 16.28],
    ];
    expect(nearestIndex(pts, 50.7901, 16.28)).toBe(2);
    expect(nearestIndex(pts, 50.7699, 16.28)).toBe(0);
  });

  it("nearestSegmentIndex wskazuje segment (i→i+1) pod punktem", () => {
    const line: Array<[number, number]> = [
      [50.77, 16.28],
      [50.78, 16.28],
      [50.79, 16.28],
    ];
    // Punkt blisko pierwszego odcinka (50.77→50.78)
    expect(nearestSegmentIndex(line, 50.775, 16.28)).toBe(0);
    // Punkt blisko drugiego odcinka (50.78→50.79)
    expect(nearestSegmentIndex(line, 50.785, 16.28)).toBe(1);
    // Krańce — zawsze poprawny indeks
    expect(nearestSegmentIndex(line, 50.77, 16.28)).toBe(0);
    expect(nearestSegmentIndex(line, 50.79, 16.28)).toBe(1);
    expect(nearestSegmentIndex([[50.77, 16.28]], 50.77, 16.28)).toBe(0);
  });

  it("simplifyForEditing: decymuje do ≤ maxW i zachowuje krańce", () => {
    // Ząbkowata ścieżka 600 pkt (odchylki ~5 m) — nie mieści się w 120.
    const dense: Array<[number, number]> = [];
    for (let i = 0; i <= 600; i++) {
      dense.push([50.77 + i * 0.0001, 16.28 + (i % 2) * 0.00005]);
    }
    const out = simplifyForEditing(dense, 120);
    expect(out.length).toBeLessThanOrEqual(120);
    expect(out.length).toBeGreaterThanOrEqual(2);
    expect(out[0]).toEqual(dense[0]);
    expect(out[out.length - 1]).toEqual(dense[dense.length - 1]);
    // Mała ścieżka — bez zmian (ten sam ref)
    const small = dense.slice(0, 50);
    expect(simplifyForEditing(small, 120)).toBe(small);
    // Zachowuje kształt: wszystkie punkty uproszczone leżą na oryginale
    // (ząbki co 0.0001° ≈ 11 m — przy tolerancji ≤500 m nie wypadają poza linię).
    for (const p of out) expect(dense).toContainEqual(p);
  });
});
