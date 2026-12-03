import assert from "node:assert/strict";
import {
  buildAllStopRouteRows,
  buildStopRouteVariants,
  type StopRouteBase,
} from "../src/lib/historyStopRoutes";
import type { StopObservation } from "../src/lib/analyticsHistoryStore";
const stop = (id: string, name: string) => ({
  id,
  name,
  normalizedName: "",
  lat: 0,
  lon: 0,
  code: null,
  platformCode: null,
  agency: "",
});
const stops = [
  stop("284", "Plac"),
  stop("409", "Rynek"),
  stop("410", "Rynek"),
  stop("20", "Koniec"),
];
const trip = (id: string, headsign: string) => ({
  rawTripId: id,
  routeId: "r",
  routeShort: "5",
  serviceId: "s",
  rawBrigade: "",
  kursowkaCode: "",
  operatorKey: "mzuk" as const,
  headsign,
  directionId: 0,
  shapeId: null,
  startMinutes: 0,
  endMinutes: 1,
  firstStopId: "284",
  lastStopId: "20",
  firstStopName: "Plac",
  lastStopName: "Koniec",
  stopCount: 3,
});
const st = (tripId: string, stopId: string, stopSequence: number) => ({
  tripId,
  stopId,
  stopSequence,
  arrivalMinutes: 0,
  departureMinutes: 0,
  pickupType: 0,
  dropOffType: 0,
});
const base: StopRouteBase = {
  rawTrips: [trip("a", "Koniec"), trip("b", "Koniec")],
  stopsById: new Map(stops.map((s) => [s.id, s])),
  rawStopTimesByTrip: new Map([
    ["a", [st("a", "284", 1), st("a", "409", 2), st("a", "20", 3)]],
    ["b", [st("b", "284", 1), st("b", "410", 2), st("b", "20", 3)]],
  ]),
};
const variants = buildStopRouteVariants(base, "5");
assert.equal(variants.length, 2);
const sample = (name: string): StopObservation => ({
  dateId: "2026-12-03",
  hour: 8,
  line: "5",
  vehicleId: "1",
  destination: "Koniec",
  stopName: name,
  sequence: 1,
  scheduledMs: 1,
  observedMs: 1,
  delayMin: 4,
});
const result = buildAllStopRouteRows(variants, [sample("Plac"), sample("Rynek")]);
assert.deepEqual(
  result.rows.map((r) => r.id),
  ["284", "409", "20", "410"],
);
assert.equal(result.rows[0].hours.get(8)?.sum, 4);
assert.equal(result.rows[1].hours.size, 0, "niejednoznacznego numeru nie wolno zgadywać");
assert.equal(result.rows[2].hours.size, 0, "przystanek bez obserwacji pozostaje pusty");
assert.equal(result.unassigned, 1);
assert.equal(buildStopRouteVariants(base, "30").length, 0);
console.log("OK: pełne warianty GTFS i ostrożne przypisanie obserwacji do numerów przystanków");

const reverse = {
  ...variants[0],
  key: "reverse",
  headsign: "Plac",
  stops: [
    { id: "30", name: "Druga strona" },
    { id: "284", name: "Plac" },
  ],
};
const all = buildAllStopRouteRows(
  [...variants, reverse],
  [sample("Plac"), { ...sample("Druga strona"), destination: "Plac" }],
);
assert.deepEqual(
  all.rows.map((r) => r.id),
  ["284", "409", "20", "410", "30"],
);
assert.equal(all.rows.find((row) => row.id === "30")?.hours.get(8)?.count, 1);
assert.equal(all.rows.filter((row) => row.id === "284").length, 1);
