import { matchStopSchedules } from "../src/lib/stopScheduleMatch";
import { DateTime } from "luxon";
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
  ["284", "409", "410", "20"],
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
  directionId: 1,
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
  ["30", "284", "409", "410", "20"],
);
assert.equal(all.rows.find((row) => row.id === "30")?.hours.get(8)?.count, 1);
assert.equal(all.rows.filter((row) => row.id === "284").length, 1);

const scheduleDay = DateTime.fromISO("2026-12-03", { zone: "Europe/Warsaw" }).startOf("day");
const scheduleBase = { ...base, serviceIdsByDate: new Map([[20261203, new Set(["s"])]]) };
const scheduledSample = { ...sample("Rynek"), scheduledMs: scheduleDay.toMillis() };
assert.equal(
  matchStopSchedules(scheduleBase, [scheduledSample])[0],
  null,
  "dwa możliwe numery przystanków",
);
const rt = matchStopSchedules(scheduleBase, [{ ...scheduledSample, tripId: "a" }])[0];
assert.equal(rt?.stopId, "409");
assert.equal(rt?.method, "gtfs-rt");
const schedule = matchStopSchedules(scheduleBase, [
  { ...sample("Plac"), scheduledMs: scheduleDay.toMillis() },
])[0];
assert.equal(schedule?.stopId, "284");
assert.equal(schedule?.tripIds.length, 2);
assert.equal(
  matchStopSchedules(scheduleBase, [{ ...scheduledSample, tripId: "missing" }])[0],
  null,
);
assert.equal(
  matchStopSchedules({ ...scheduleBase, serviceIdsByDate: new Map() }, [scheduledSample])[0],
  null,
);
const mapped = buildAllStopRouteRows(variants, [scheduledSample], [rt!.stopId]);
assert.equal(mapped.rows.find((r) => r.id === "409")?.hours.get(8)?.count, 1);

// Główny przebieg to rzeczywista sekwencja kursu, nie suma częstych przystanków.
const common = { ...variants[0], tripIds: ["a", "b", "c", "d"] };
const rare = { ...variants[1], tripIds: ["e"] };
const reverseOnly = { ...reverse, tripIds: ["f"] };
const frequency = buildAllStopRouteRows([common, rare, reverseOnly], []);
assert.equal(frequency.rows.find((row) => row.id === "284")?.isMain, true);
assert.equal(frequency.rows.find((row) => row.id === "409")?.isMain, true);
assert.equal(frequency.rows.find((row) => row.id === "410")?.isMain, false);
assert.equal(frequency.rows.find((row) => row.id === "30")?.isMain, false);
assert.deepEqual(
  frequency.rows.map((row) => row.id),
  ["30", "284", "409", "410", "20"],
);

// Linia 11: powszechny pełny kurs od Kozic do Poniatowa pozostaje osią,
// mimo krótszych kursów i rzadszego objazdu przez Jachimowicza.
const route11 = (key: string, ids: string[], weight: number) => ({
  key,
  line: "11",
  headsign: "PONIATÓW",
  directionId: 0,
  first: ids[0],
  stops: ids.map((id) => ({ id, name: id })),
  tripIds: Array.from({ length: weight }, (_, i) => `${key}-${i}`),
});
const main11 = route11("main", ["485", "356", "225", "395", "122", "123", "755"], 57);
const branch11 = route11(
  "branch",
  ["485", "356", "225", "395", "122", "565", "753", "756", "123", "755"],
  6,
);
const short11 = route11("short", ["225", "395", "122", "123", "755"], 20);
const rows11 = buildAllStopRouteRows([short11, branch11, main11], []).rows;
assert.deepEqual(
  rows11.filter((row) => row.isMain).map((row) => row.id),
  main11.stops.map((stop) => stop.id),
);
assert.deepEqual(
  rows11.map((row) => row.id),
  ["485", "356", "225", "395", "122", "565", "753", "756", "123", "755"],
);

const forward = {
  ...route11("forward", ["a", "b", "c"], 10),
  stops: [
    { id: "a", name: "A", lat: 50.77, lon: 16.28 },
    { id: "b", name: "B", lat: 50.78, lon: 16.28 },
    { id: "c", name: "C", lat: 50.79, lon: 16.28 },
  ],
};
const backwards = {
  ...route11("backwards", ["cc", "bb", "aa"], 8),
  directionId: 1,
  stops: [
    { id: "cc", name: "C powrót", lat: 50.7901, lon: 16.28 },
    { id: "bb", name: "B powrót", lat: 50.7801, lon: 16.28 },
    { id: "aa", name: "A powrót", lat: 50.7701, lon: 16.28 },
  ],
};
const combined = buildAllStopRouteRows([backwards, forward], []).rows;
assert.deepEqual(
  combined.map((row) => row.id),
  ["a", "aa", "b", "bb", "c", "cc"],
);
assert.deepEqual(
  combined.filter((row) => row.isMain).map((row) => row.id),
  ["a", "b", "c"],
);
assert.equal(new Set(combined.map((row) => row.id)).size, 6);
