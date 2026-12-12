import { describe, expect, it } from "vitest";
import { gzipSync } from "fflate";
import { decodePolyline, parseLiveTransportFrame, toVehicleRows } from "./liveTransport";

const NOW = 1_800_000_000_000;

/** Przykładowy wiersz w formacie /vehicles/offline (12 pól). */
function row(overrides: Partial<Record<number, unknown>> = {}): unknown[] {
  const base: unknown[] = [
    "3/1", // id
    3, // type (bus)
    null, // label
    "5-3", // route
    "5-01", // brigade
    "Rusinowa ul. Bystrzycka", // destination
    0, // direction
    -21_000, // delay [ms]
    [50.76197, 16.32444], // location [lat, lon]
    134, // bearing
    42, // speed [km/h]
    NOW - 5_000, // lastUpdated [ms]
  ];
  for (const [k, v] of Object.entries(overrides)) base[Number(k)] = v;
  return base;
}

describe("toVehicleRows", () => {
  it("rozkłada payload kolumnowy (12 kolumn × N pojazdów)", () => {
    const rows = [row(), row({ 0: "3/2", 3: "8-3" })];
    const cols = row().map((_, i) => rows.map((r) => r[i]));
    expect(cols).toHaveLength(12);
    const out = toVehicleRows(cols);
    expect(out).toHaveLength(2);
    expect(out![0][0]).toBe("3/1");
    expect(out![1][3]).toBe("8-3");
  });

  it("przepuszcza payload wierszowy także przy dokładnie12 pojazdach", () => {
    const rows = Array.from({ length: 12 }, (_, i) => row({ 0: `3/${i}` }));
    const out = toVehicleRows(rows);
    expect(out).toHaveLength(12);
    expect(out![0][0]).toBe("3/0");
    expect(out![11][0]).toBe("3/11");
  });

  it("odrzuca payload bez tablic", () => {
    expect(toVehicleRows([])).toBeNull();
    expect(toVehicleRows([1, 2, 3] as unknown[])).toBeNull();
  });
});

describe("parseLiveTransportFrame", () => {
  it("parsuje skompresowaną gzip kolumnę z polami GPS i prędkością", () => {
    const rows = [row(), row({ 0: "3/7", 3: "2-3", 10: 17, 7: 45_000 })];
    const cols = row().map((_, i) => rows.map((r) => r[i]));
    const buf = gzipSync(
      new TextEncoder().encode(JSON.stringify({ timestamp: NOW, version: 4, vehicles: cols })),
    );
    const out = parseLiveTransportFrame(buf, NOW);
    expect(out).toHaveLength(2);
    const [a, b] = out;
    expect(a.vehicleId).toBe("3/1");
    expect(a.routeName).toBe("5"); // „5-3” → linia przed „-”
    expect(a.brigade).toBe("5-01");
    expect(a.destination).toBe("Rusinowa ul. Bystrzycka");
    expect(a.delayMs).toBe(-21_000);
    expect(a.speedKmh).toBe(42);
    expect(a.bearing).toBe(134);
    expect(a.lat).toBeCloseTo(50.76197);
    expect(a.lon).toBeCloseTo(16.32444);
    expect(b.routeName).toBe("2");
    expect(b.speedKmh).toBe(17);
    expect(b.delayMs).toBe(45_000);
  });

  it("parsuje surowy (niegzip) JSON", () => {
    const buf = new TextEncoder().encode(JSON.stringify({ version: 4, vehicles: [row()] }));
    const out = parseLiveTransportFrame(buf, NOW);
    expect(out).toHaveLength(1);
    expect(out[0].vehicleId).toBe("3/1");
  });

  it("pomija stare pozycje (>3 min) i wiersze bez pozycji", () => {
    const rows = [
      row({ 11: NOW - 200_000 }), // za stare
      row({ 0: "3/9", 8: null }), // brak lokalizacji
      row({ 0: "3/10", 8: "błędny-ciag" }), // nie dekoduje się
      row({ 0: "3/11" }), // OK
    ];
    const buf = gzipSync(new TextEncoder().encode(JSON.stringify({ version: 4, vehicles: rows })));
    const out = parseLiveTransportFrame(buf, NOW);
    expect(out.map((v) => v.vehicleId)).toEqual(["3/11"]);
  });

  it("akceptuje lokalizację jako polilinię (gdy kolumna location to string)", () => {
    const r = row();
    r[8] = "_p~iF~ps|U_ulLnnqC_mqNvxq`@"; // trzy punkty Google — bierzemy ostatni
    const buf = gzipSync(new TextEncoder().encode(JSON.stringify({ version: 4, vehicles: [r] })));
    const out = parseLiveTransportFrame(buf, NOW);
    expect(out).toHaveLength(1);
    expect(out[0].lat).toBeCloseTo(43.252, 3);
    expect(out[0].lon).toBeCloseTo(-126.453, 3);
  });

  it("ignoruje uszkodzone bufor", () => {
    expect(parseLiveTransportFrame(new Uint8Array([1, 2, 3, 4]), NOW)).toEqual([]);
  });
});

describe("decodePolyline", () => {
  it("dekoduje przykładową polilinię Google'a (precision5)", () => {
    const pts = decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
    expect(pts).toHaveLength(3);
    expect(pts[0][0]).toBeCloseTo(38.5, 5);
    expect(pts[0][1]).toBeCloseTo(-120.2, 5);
    expect(pts[2][0]).toBeCloseTo(43.252, 5);
  });

  it("zwraca pustą tablicę dla śmieci", () => {
    expect(decodePolyline("")).toEqual([]);
    expect(decodePolyline("!!!")).toEqual([]);
  });
});
