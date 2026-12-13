import { describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { parseGtfsArchive } from "./gtfsArchiveParser";
import { getBrigadeShapeOverlay } from "./gtfsStore";

function csv(rows: string[][]): string {
  return rows.map((r) => r.join(",")).join("\n") + "\n";
}

function feedWithShapes(): Uint8Array {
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
    "shapes.txt": strToU8(
      csv([
        ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"],
        ["SH1", "50.760", "16.290", "1"],
        ["SH1", "50.765", "16.295", "2"],
        ["SH1", "50.770", "16.310", "3"],
        ["SH2", "50.761", "16.291", "1"],
        ["SH2", "50.771", "16.311", "2"],
      ]),
    ),
    "trips.txt": strToU8(
      csv([
        ["trip_id", "route_id", "service_id", "shape_id", "block_id"],
        ["T1", "R2", "SERV1", "SH1", "15-02"],
        ["T2", "R2", "SERV1", "SH1", "15-02"], // ten sam shape -> dedupe
        ["T3", "R2", "SERV1", "SH2", "15-02"], // drugi wariant
        ["T4", "R2", "SERV1", "", "15-02"], // brak shape -> stop chain
      ]),
    ),
    "stop_times.txt": strToU8(
      csv([
        ["trip_id", "stop_id", "arrival_time", "departure_time", "stop_sequence"],
        ...["T1", "T2", "T3", "T4"].flatMap((t) => [
          [t, "S1", "06:00:00", "06:00:00", "1"],
          [t, "S2", "06:10:00", "06:10:00", "2"],
          [t, "S3", "06:20:00", "06:20:00", "3"],
        ]),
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
        ["SERV1", "1", "1", "1", "1", "1", "1", "1", "20260101", "20261231"],
      ]),
    ),
  });
}

describe("getBrigadeShapeOverlay — warianty trasy brygady na mapie", () => {
  const store = parseGtfsArchive(feedWithShapes());

  it("deduplikuje ten sam shape i dokłada stop chain bez geometrii", () => {
    const overlay = getBrigadeShapeOverlay(store, "Brygada 15/02", "#123456", [
      "T1",
      "T2",
      "T3",
      "T4",
    ]);
    expect(overlay).not.toBeNull();
    // SH1 (T1+T2 dedupe) + SH2 (T3) + stop chain T4 = 3 polylines
    expect(overlay!.polylines).toHaveLength(3);
    expect(overlay!.polylines[0]).toEqual([
      [50.76, 16.29],
      [50.765, 16.295],
      [50.77, 16.31],
    ]);
    expect(overlay!.title).toBe("Brygada 15/02");
    expect(overlay!.color).toBe("#123456");
    expect(overlay!.stops.map((s) => s.name)).toEqual(["Dworzec", "Rynek", "Szpital"]);
  });

  it("zwraca null bez tripów lub bez geometrii", () => {
    expect(getBrigadeShapeOverlay(store, "x", "#000", [])).toBeNull();
    expect(getBrigadeShapeOverlay(store, "x", "#000", ["brak"])).toBeNull();
  });
});
