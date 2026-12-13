import { describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { parseGtfsArchive } from "./engine/gtfsArchiveParser";
import { diffFeedStores, formatFeedDiff, feedHistoryBase } from "./feedHistory";

function csv(rows: string[][]): string {
  return rows.map((r) => r.join(",")).join("\n") + "\n";
}

/** Wersja A: linie2 i8, dwa przystanki,3 kursy,1 usługa. */
function feedA(): Uint8Array {
  return zipSync({
    "agency.txt": strToU8(
      csv([
        ["agency_id", "agency_name", "agency_timezone"],
        ["A", "Test", "Europe/Warsaw"],
      ]),
    ),
    "routes.txt": strToU8(
      csv([
        ["route_id", "route_short_name", "route_long_name"],
        ["R2", "2", "Linia 2"],
        ["R8", "8", "Linia 8"],
      ]),
    ),
    "stops.txt": strToU8(
      csv([
        ["stop_id", "stop_name", "stop_lat", "stop_lon"],
        ["S1", "Dworzec", "50.76", "16.29"],
        ["S2", "Rynek", "50.76", "16.30"],
      ]),
    ),
    "trips.txt": strToU8(
      csv([
        ["trip_id", "route_id", "service_id", "trip_headsign"],
        ["T1", "R2", "SERV1", "Kuźnice"],
        ["T2", "R2", "SERV1", "Kuźnice"],
        ["T3", "R8", "SERV1", "Dworzec"],
      ]),
    ),
    "stop_times.txt": strToU8(
      csv([
        ["trip_id", "stop_id", "arrival_time", "departure_time", "stop_sequence"],
        ["T1", "S1", "06:00:00", "06:00:00", "1"],
        ["T1", "S2", "06:10:00", "06:10:00", "2"],
        ["T2", "S1", "07:00:00", "07:00:00", "1"],
        ["T2", "S2", "07:10:00", "07:10:00", "2"],
        ["T3", "S1", "08:00:00", "08:00:00", "1"],
        ["T3", "S2", "08:10:00", "08:10:00", "2"],
      ]),
    ),
    "calendar.txt": strToU8(
      csv([
        [
          "service_id",
          "monday",
          "tuesday",
          "wednesday",
          "thursday",
          "friday",
          "saturday",
          "sunday",
          "start_date",
          "end_date",
        ],
        ["SERV1", "1", "1", "1", "1", "1", "0", "0", "20260101", "20261231"],
      ]),
    ),
  });
}

/** Wersja B: -linia8, +linia9, +przystanek, +1 kurs linii2, +usługa SO. */
function feedB(): Uint8Array {
  return zipSync({
    "agency.txt": strToU8(
      csv([
        ["agency_id", "agency_name", "agency_timezone"],
        ["A", "Test", "Europe/Warsaw"],
      ]),
    ),
    "routes.txt": strToU8(
      csv([
        ["route_id", "route_short_name", "route_long_name"],
        ["R2", "2", "Linia 2"],
        ["R9", "9", "Linia 9 (nowa)"],
      ]),
    ),
    "stops.txt": strToU8(
      csv([
        ["stop_id", "stop_name", "stop_lat", "stop_lon"],
        ["S1", "Dworzec", "50.76", "16.29"],
        ["S2", "Rynek", "50.76", "16.30"],
        ["S3", "Szpital", "50.77", "16.31"],
      ]),
    ),
    "trips.txt": strToU8(
      csv([
        ["trip_id", "route_id", "service_id", "trip_headsign"],
        ["T1", "R2", "SERV1", "Kuźnice"],
        ["T2", "R2", "SERV1", "Kuźnice"],
        ["T4", "R2", "SERV1", "Kuźnice"],
        ["T5", "R9", "SERV1", "Nowa"],
      ]),
    ),
    "stop_times.txt": strToU8(
      csv([
        ["trip_id", "stop_id", "arrival_time", "departure_time", "stop_sequence"],
        ["T1", "S1", "06:00:00", "06:00:00", "1"],
        ["T1", "S2", "06:10:00", "06:10:00", "2"],
        ["T2", "S1", "07:00:00", "07:00:00", "1"],
        ["T2", "S2", "07:10:00", "07:10:00", "2"],
        ["T4", "S1", "09:00:00", "09:00:00", "1"],
        ["T4", "S3", "09:15:00", "09:15:00", "2"],
        ["T5", "S1", "10:00:00", "10:00:00", "1"],
        ["T5", "S3", "10:15:00", "10:15:00", "2"],
      ]),
    ),
    "calendar.txt": strToU8(
      csv([
        [
          "service_id",
          "monday",
          "tuesday",
          "wednesday",
          "thursday",
          "friday",
          "saturday",
          "sunday",
          "start_date",
          "end_date",
        ],
        ["SERV1", "1", "1", "1", "1", "1", "0", "0", "20260101", "20261231"],
        ["SERV2", "0", "0", "0", "0", "0", "1", "0", "20260101", "20261231"],
      ]),
    ),
  });
}

describe("diffFeedStores — zmiany między wersjami rozkładu", () => {
  const diff = diffFeedStores(parseGtfsArchive(feedA()), parseGtfsArchive(feedB()));

  it("linie: R9 dodana, R8 usunięta", () => {
    expect(diff.routes.added.map((r) => r.routeId)).toEqual(["R9"]);
    expect(diff.routes.added[0].short).toBe("9");
    expect(diff.routes.removed.map((r) => r.routeId)).toEqual(["R8"]);
    expect(diff.routes.changed).toEqual([]);
  });

  it("kursy per linia:2 +1,8 usunięta,9 nowa", () => {
    expect(diff.tripsByLine).toEqual([
      { line: "2", before: 2, after: 3, delta: 1 },
      { line: "8", before: 1, after: 0, delta: -1 },
      { line: "9", before: 0, after: 1, delta: 1 },
    ]);
  });

  it("przystanek S3 dodany, usługa SERV2 dodana", () => {
    expect(diff.stops.added).toEqual(["Szpital"]);
    expect(diff.stops.removed).toEqual([]);
    expect(diff.services.added).toEqual(["SERV2"]);
    expect(diff.services.removed).toEqual([]);
  });

  it("statystyki: trips3→4, stops2→3", () => {
    const byKey = Object.fromEntries(diff.stats.map((s) => [s.key, s]));
    expect(byKey["Kursy (trips)"]).toEqual({ key: "Kursy (trips)", before: 3, after: 4 });
    expect(byKey["Przystanki (stops)"]).toEqual({ key: "Przystanki (stops)", before: 2, after: 3 });
    expect(byKey["Linie (routes)"]).toEqual({ key: "Linie (routes)", before: 2, after: 2 });
  });

  it("formatFeedDiff zawiera kluczowe pozycje", () => {
    const text = formatFeedDiff(diff, "wersja A", "wersja B");
    expect(text).toContain("Zmiany rozkładu: wersja A → wersja B");
    expect(text).toContain("Nowe linie (1):");
    expect(text).toContain("+ 9 Linia 9 (nowa)");
    expect(text).toContain("Usunięte linie (1):");
    expect(text).toContain("- 8 Linia 8");
    expect(text).toContain("linia 2: 2 → 3 (+1)");
    expect(text).toContain("+ Szpital");
    expect(text).toContain("+ SERV2");
  });

  it("identyczne wersje = brak różnic", () => {
    const same = diffFeedStores(parseGtfsArchive(feedA()), parseGtfsArchive(feedA()));
    expect(same.routes.added).toEqual([]);
    expect(same.tripsByLine).toEqual([]);
    expect(same.stops.added).toEqual([]);
    expect(formatFeedDiff(same, "a", "a")).toContain("Brak różnic");
  });
});

describe("feedHistoryBase", () => {
  it("dev → /gtfs-updates (vite middleware z dysku), prod → Worker API", () => {
    // w testach vite działa w trybie DEV
    expect(feedHistoryBase()).toBe(`${import.meta.env.BASE_URL}gtfs-updates`);
    expect(import.meta.env.DEV).toBe(true);
  });
});
