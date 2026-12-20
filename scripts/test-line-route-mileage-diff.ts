import assert from "node:assert/strict";
import { polylineLengthMeters } from "../src/lib/core/spatial";
import type { LineEntry, LineVariant } from "../src/lib/engine/lineRoutes";
import type { LineRouteOverride } from "../src/lib/engine/lineRouteOverrides";
import {
  buildLineRouteMileageReport,
  formatLineRouteMileageCsv,
  formatLineRouteMileageText,
} from "../src/lib/engine/lineRouteMileageDiff";

const straightShort: [number, number][] = [
  [50.77, 16.28],
  [50.78, 16.28],
];
const detourLong: [number, number][] = [
  [50.77, 16.28],
  [50.775, 16.295],
  [50.78, 16.28],
];
const shorterCorrection: [number, number][] = [
  [50.79, 16.3],
  [50.795, 16.3],
];
const rawLong: [number, number][] = [
  [50.79, 16.3],
  [50.7925, 16.31],
  [50.795, 16.3],
];

const mkVariant = (overrides: Partial<LineVariant>): LineVariant => ({
  key: "v1",
  directionId: 0,
  headsign: "Koniec",
  firstStopId: "1",
  lastStopId: "2",
  firstStop: "Start",
  lastStop: "Koniec",
  stopCount: 2,
  tripCount: 10,
  refCount: 5,
  activeOnRef: true,
  lengthMeters: 1000,
  representativeTripId: "t1",
  main: true,
  approximate: false,
  path: straightShort,
  originalPath: straightShort,
  customized: false,
  customStatus: "none",
  orderedStopCoords: [
    { lat: 50.77, lon: 16.28, name: "Start" },
    { lat: 50.78, lon: 16.28, name: "Koniec" },
  ],
  ...overrides,
});

const entries: LineEntry[] = [
  {
    shortName: "8",
    longName: "Linia 8",
    color: "#0d4f3b",
    textColor: "#ffffff",
    tripCount: 30,
    refCount: 15,
    variants: [
      mkVariant({
        key: "133665",
        directionId: 0,
        firstStop: "SOLICKA",
        lastStop: "Książ",
        path: detourLong,
        originalPath: straightShort,
        lengthMeters: polylineLengthMeters(detourLong),
        customized: true,
        customScope: "variant",
        refCount: 4,
      }),
      mkVariant({
        key: "133999",
        directionId: 1,
        customized: false,
      }),
    ],
  },
  {
    shortName: "30",
    longName: "Linia 30",
    color: "#1d4ed8",
    textColor: "#ffffff",
    tripCount: 20,
    refCount: 10,
    variants: [
      mkVariant({
        key: "30-a",
        directionId: 0,
        firstStop: "Plac Grunwaldzki",
        lastStop: "Konopnickiej",
        path: shorterCorrection,
        originalPath: rawLong,
        lengthMeters: polylineLengthMeters(shorterCorrection),
        customized: true,
        customScope: "direction",
        refCount: 6,
        orderedStopCoords: [
          { lat: 50.79, lon: 16.3, name: "Plac Grunwaldzki" },
          { lat: 50.795, lon: 16.3, name: "Konopnickiej" },
        ],
      }),
      mkVariant({
        key: "30-b",
        directionId: 0,
        firstStop: "Plac Grunwaldzki",
        lastStop: "Konopnickiej (wariant)",
        path: shorterCorrection,
        originalPath: rawLong,
        lengthMeters: polylineLengthMeters(shorterCorrection),
        customized: true,
        customScope: "direction",
        refCount: 2,
        orderedStopCoords: [
          { lat: 50.79, lon: 16.3, name: "Plac Grunwaldzki" },
          { lat: 50.795, lon: 16.3, name: "Konopnickiej (wariant)" },
        ],
      }),
    ],
  },
];

const overrides: LineRouteOverride[] = [
  {
    lineShort: "8",
    variantKey: "133665",
    directionId: 0,
    firstStopId: "1",
    firstStopName: "SOLICKA",
    lastStopId: "2",
    lastStopName: "Książ",
    path: detourLong,
    updatedAt: "2026-12-20T12:00:00Z",
  },
  {
    lineShort: "30",
    variantKey: "__DIR_0__",
    directionId: 0,
    firstStopId: "10",
    firstStopName: "Plac Grunwaldzki",
    lastStopId: "20",
    lastStopName: "Konopnickiej",
    path: shorterCorrection,
    updatedAt: "2026-12-20T12:00:00Z",
  },
  {
    lineShort: "S9",
    variantKey: "old-shape",
    directionId: 0,
    firstStopId: "90",
    firstStopName: "Pętla A",
    lastStopId: "91",
    lastStopName: "Pętla B",
    path: detourLong,
    updatedAt: "2026-12-20T12:00:00Z",
  },
];

const report = buildLineRouteMileageReport(entries, overrides);

assert.equal(report.modifiedVariantCount, 3, "powinny być 3 zmodyfikowane warianty (8 + 2x30)");
assert.equal(report.modifiedLineCount, 2, "powinny być 2 zmodyfikowane linie (8 i 30)");
assert.equal(report.unmatchedOverrides.length, 1, "S9 nie ma aktywnego wariantu GTFS");
assert.equal(report.unmatchedOverrides[0].override.lineShort, "S9");

const line8 = report.lines.find((l) => l.lineShort === "8")!;
assert.ok(line8.diffMeters > 0, "objazd na linii 8 powinien wydłużyć trasę");
assert.equal(line8.variants[0].approximateOriginal, true, "2-pkt łamana po przystankach = approx");

const line30 = report.lines.find((l) => l.lineShort === "30")!;
assert.equal(line30.variantCount, 2);
assert.ok(line30.diffMeters < 0, "skrót na linii 30 powinien skrócić trasę");
assert.equal(line30.refTrips, 8);
assert.equal(line30.variants[0].approximateOriginal, false, "shape 3-pkt != 2 przystanki");

const expectedDaily =
  line8.variants[0].diffMeters * 4 +
  line30.variants[0].diffMeters * 6 +
  line30.variants[1].diffMeters * 2;
assert.ok(Math.abs(report.totalDailyDiffMeters - expectedDaily) < 1e-6);

const csv = formatLineRouteMileageCsv(report);
assert.ok(csv.startsWith("\uFEFF"), "CSV powinien mieć UTF-8 BOM dla polskiego Excela");
assert.ok(csv.includes("Przed GTFS [km];Po poprawce [km];Różnica [km]"));
assert.ok(csv.includes("SUMA;3 wariantów;2 linii"));

const text = formatLineRouteMileageText(report);
assert.ok(text.includes("Linia 8"));
assert.ok(text.includes("Linia 30"));
assert.ok(text.includes("S9"));

const emptyReport = buildLineRouteMileageReport([], []);
assert.equal(emptyReport.modifiedVariantCount, 0);
assert.equal(emptyReport.totalDiffPct, null);

console.log("OK: raport porównania kilometrów przed/po poprawkach linii działa poprawnie");
