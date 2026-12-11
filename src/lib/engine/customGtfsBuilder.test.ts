import { describe, it, expect } from "vitest";
import { unzipSync, strFromU8 } from "fflate";
import { buildCustomGtfs, validateCustomGtfs, customGtfsSummary } from "./customGtfsBuilder";

const input = {
  line: "N1",
  headsign: "Nowa trasa — Rynek",
  path: [
    [50.77, 16.28],
    [50.775, 16.285],
    [50.78, 16.29],
  ] as Array<[number, number]>,
  stops: [
    { name: "Rynek", lat: 50.77, lon: 16.28 },
    { name: "Galeria", lat: 50.775, lon: 16.285 },
    { name: "Kolejowa", lat: 50.78, lon: 16.29 },
  ],
  serviceDate: "2026-12-11",
};

describe("customGtfsBuilder — kreator linii", () => {
  it("walidacja wykrywa braki", () => {
    expect(validateCustomGtfs(input)).toHaveLength(0);
    expect(validateCustomGtfs({ ...input, line: "" }).length).toBeGreaterThan(0);
    expect(validateCustomGtfs({ ...input, stops: input.stops.slice(0, 1) }).length).toBeGreaterThan(
      0,
    );
    expect(validateCustomGtfs({ ...input, line: "PRZ" }).length).toBeGreaterThan(0);
    expect(validateCustomGtfs({ ...input, serviceDate: "11-12-2026" }).length).toBeGreaterThan(0);
  });

  it("buduje kompletną paczkę ZIP z wymaganymi plikami", () => {
    const { zip, errors } = buildCustomGtfs(input);
    expect(errors).toHaveLength(0);
    expect(zip).not.toBeNull();
    const files = unzipSync(zip as Uint8Array);
    for (const name of [
      "agency.txt",
      "stops.txt",
      "routes.txt",
      "trips.txt",
      "stop_times.txt",
      "calendar.txt",
      "shapes.txt",
    ]) {
      expect(Object.keys(files)).toContain(name);
    }
    const routes = strFromU8(files["routes.txt"]);
    expect(routes).toContain("N1");
    const stopTimes = strFromU8(files["stop_times.txt"]).trim().split(/\r?\n/);
    expect(stopTimes).toHaveLength(4); // nagłówek + 3 przystanki
    const cal = strFromU8(files["calendar.txt"]);
    expect(cal).toContain("20261211");
    const shapes = strFromU8(files["shapes.txt"]).trim().split(/\r?\n/);
    expect(shapes).toHaveLength(4); // nagłówek + 3 punkty trasy
  });

  it("czasy rosnąco i formatowane GTFS (HH:MM:SS)", () => {
    const { zip } = buildCustomGtfs(input);
    const files = unzipSync(zip as Uint8Array);
    const rows = strFromU8(files["stop_times.txt"])
      .trim()
      .split(/\r?\n/)
      .slice(1)
      .map((l) => l.split(","));
    const times = rows.map((r) => r[1]);
    expect(times[0]).toBe("08:00:00");
    expect(times[1] >= times[0]).toBe(true);
    expect(times[2] >= times[1]).toBe(true);
    for (const t of times) expect(t).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  it("customGtfsSummary czyta zbudowaną paczkę", () => {
    const { zip } = buildCustomGtfs(input);
    const s = customGtfsSummary(zip as Uint8Array);
    expect(s.lines).toContain("N1");
    expect(s.stops).toBe(3);
    expect(s.trips).toBe(1);
  });
});
