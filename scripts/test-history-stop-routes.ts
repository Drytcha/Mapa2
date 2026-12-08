import { matchStopSchedules } from "../src/lib/stopScheduleMatch";
import { DateTime } from "luxon";
import assert from "node:assert/strict";
import {
  buildAllStopRouteRows,
  buildStopRouteChoices,
  buildStopRouteVariants,
  filterStopRouteVariants,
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
  ["284", "409", "410", "20", "30"],
);
assert.equal(all.rows.find((row) => row.id === "30")?.hours.get(8)?.count, 1);
assert.equal(all.rows.filter((row) => row.id === "284").length, 1);

// Wybór trasy: dwa kierunki tej samej linii muszą być rozróżnialne w panelu.
const routeChoices = buildStopRouteChoices([...variants, reverse], "5");
assert.equal(routeChoices.length, 2, "dwa kierunki = dwie trasy do wyboru");
assert.deepEqual(
  routeChoices.map((choice) => choice.terminus),
  ["Koniec", "Plac"],
  "trasa opisana krańcem, w który jedzie autobus",
);
assert.equal(routeChoices[0].label, "5 → Koniec", "bez rozróżnienia etykieta to kierunek z GTFS");
assert.equal(routeChoices[0].headsign, "Koniec");
// Kierunek z GTFS jest lepszą etykietą niż sam kraniec (np. „przez Piaskową Górę”).
const withHeadsign = [
  { ...variants[0], headsign: "Podzamcze przez Piaskową Górę", tripIds: ["a", "b", "c"] },
  { ...variants[0], key: "inny", headsign: "Podzamcze przez Piaskową Górę", tripIds: ["d"] },
];
const headsignChoices = buildStopRouteChoices(withHeadsign, "7");
assert.equal(headsignChoices.length, 1);
assert.equal(headsignChoices[0].label, "7 → Podzamcze przez Piaskową Górę");
assert.equal(headsignChoices[0].trips, 4);
assert.equal(routeChoices[0].trips, 2);
assert.equal(routeChoices[1].trips, 1);
assert.deepEqual(
  filterStopRouteVariants([...variants, reverse], routeChoices, routeChoices[0].key).map(
    (variant) => variant.stops[variant.stops.length - 1].name,
  ),
  ["Koniec", "Koniec"],
  "wybór trasy zostawia wszystkie warianty tego samego kierunku",
);
assert.equal(
  filterStopRouteVariants([...variants, reverse], routeChoices, "all").length,
  3,
  "bez wyboru liczymy wszystkie warianty",
);
assert.equal(
  filterStopRouteVariants([...variants, reverse], routeChoices, "nie-istnieje").length,
  3,
  "nieznany klucz nie może ukryć przystanków",
);
// Ten sam kierunek i kraniec = jedna trasa dla użytkownika, nawet gdy trasa
// różni się jednym przystankiem na żądanie.
const sameTerminus = { ...variants[1], key: "variant-2", stops: [...variants[0].stops] };
assert.equal(
  buildStopRouteChoices([variants[0], sameTerminus], "5").length,
  1,
  "warianty o tym samym krańcu nie dublują się na liście tras",
);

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

// Częstość liczona osobno dla kierunków i ważona liczbą trip_id, nie liczbą wariantów.
const common = { ...variants[0], tripIds: ["a", "b", "c", "d"] };
const rare = { ...variants[1], tripIds: ["e"] };
const reverseOnly = { ...reverse, tripIds: ["f"] };
const frequency = buildAllStopRouteRows([common, rare, reverseOnly], []);
assert.equal(frequency.rows.find((row) => row.id === "284")?.isMain, true);
assert.equal(frequency.rows.find((row) => row.id === "409")?.isMain, true);
assert.equal(frequency.rows.find((row) => row.id === "410")?.isMain, false);
assert.equal(frequency.rows.find((row) => row.id === "30")?.isMain, true);
assert.deepEqual(
  frequency.rows.map((row) => row.id),
  ["284", "409", "410", "20", "30"],
);

// Wałbrzych: GTFS-RT i statyczny GTFS używają różnych identyfikatorów kursu.
const { matchObservedTrip } = await import("../src/lib/observedTripMatch");
const trip16 = {
  ...trip("388_2466", "WAŁBRZYCH Plac Grunwaldzki"),
  rawBrigade: "2/08",
  kursowkaCode: "2/08",
};
const stops16 = [
  stop("742", "Boguszów-Gorce - pętla"),
  stop("743", "Boguszów-Gorce -Traugutta"),
  stop("744", "Boguszów-Gorce -Kamieniogórska (nż)"),
  stop("745", "Boguszów-Gorce -Główna"),
];
const serviceStart = DateTime.fromISO("2026-12-04", { zone: "Europe/Warsaw" }).startOf("day");
const minutes16 = [437, 439, 442, 445];
const base16: StopRouteBase & { serviceIdsByDate: Map<number, Set<string>> } = {
  rawTrips: [trip16],
  stopsById: new Map(stops16.map((item) => [item.id, item])),
  rawStopTimesByTrip: new Map([
    [
      trip16.rawTripId,
      stops16.map((item, index) => ({
        ...st(trip16.rawTripId, item.id, index + 1),
        departureMinutes: minutes16[index],
      })),
    ],
  ]),
  serviceIdsByDate: new Map([[20261204, new Set(["s"])]]),
};
const samples16: StopObservation[] = [0, 2, 3].map((index) => ({
  ...sample(stops16[index].name.replace(" (nż)", "")),
  dateId: "2026-12-04",
  vehicleId: "16",
  brigade: "08",
  tripId: "3a4fd461bc808bf9",
  sequence: index,
  scheduledMs: serviceStart.plus({ minutes: minutes16[index] }).toMillis(),
}));
assert.equal(matchObservedTrip(base16, samples16), "388_2466");
assert.deepEqual(
  matchStopSchedules(base16, samples16).map((item) => item?.stopId),
  ["742", "744", "745"],
);
assert.equal(matchObservedTrip(base16, samples16.slice(0, 2)), null);
assert.equal(
  matchObservedTrip(
    base16,
    samples16.map((item) => ({ ...item, brigade: "09" })),
  ),
  null,
);
assert.equal(
  matchObservedTrip(
    base16,
    samples16.map((item) => ({ ...item, scheduledMs: item.scheduledMs + 60000 })),
  ),
  null,
);
const ambiguous16 = {
  ...base16,
  rawTrips: [trip16, { ...trip16, rawTripId: "duplicate" }],
  rawStopTimesByTrip: new Map([
    ...base16.rawStopTimesByTrip,
    ["duplicate", base16.rawStopTimesByTrip.get(trip16.rawTripId)!],
  ]),
};
assert.equal(
  matchObservedTrip(ambiguous16, samples16),
  null,
  "nie wybieramy jednego z wielu kandydatów",
);
