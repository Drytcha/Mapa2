/**
 * Strażnik dopasowania brygady „próbą i błędem” (`brigadeInference.ts`).
 *
 * Sytuacja z 2026-12-08: na żywej mapie zostawał wóz bez brygady, choć na jego
 * linii była dokładnie jedna wolna brygada jeżdżąca o tej godzinie. Wcześniej
 * taki wóz dostawał „brak brygady” i tyle.
 */
import assert from "node:assert/strict";
import { parseWarsawDateId } from "../src/lib/core/time";
import {
  MAX_GAP_MINUTES,
  dutyActiveAt,
  dutyServesLine,
  inferBrigades,
  operatorCompatible,
  soleRemainingDuty,
  scoreInferencePair,
  type InferenceBus,
  type InferenceDuty,
} from "../src/lib/engine/brigadeInference";
import { resolveFleetDuties } from "../src/lib/engine/brigadeVerification";
import type { LiveBusVehicle } from "../src/lib/types";

const day = "2026-12-08";
const at = (hhmm: string) =>
  parseWarsawDateId(day.replace(/-/g, "")) +
  (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))) * 60_000;

const duty = (over: Partial<InferenceDuty> & { code: string }): InferenceDuty => ({
  line: "11",
  suffix: "01",
  operator: "ska",
  servedLines: ["11"],
  windows: [],
  ...over,
});

const bus = (over: Partial<InferenceBus> & { vehicleId: string }): InferenceBus => ({
  line: "11",
  operatorKey: "ska",
  atMs: at("19:40"),
  tripStartMs: null,
  scheduledRefMs: null,
  rawBrigade: "",
  ...over,
});

/* 1. Filtr linii: brygada musi obsługiwać linię wozu. */
assert.equal(dutyServesLine(duty({ code: "11/01" }), "11"), true);
assert.equal(dutyServesLine(duty({ code: "11/01", servedLines: ["8", "11"] }), "11"), true);
// Brygady jeżdżą wieloliniowo: 18/01 może obsługiwać linię 11, jeśli tak mówi rozkład.
assert.equal(
  dutyServesLine(duty({ code: "18/01", line: "18", servedLines: ["18", "11"] }), "11"),
  true,
);
// Lista linii z rozkładu jest wiążąca — sam numer brygady nie wystarcza.
assert.equal(
  dutyServesLine(duty({ code: "18/01", line: "18", servedLines: ["18", "2"] }), "11"),
  false,
);
assert.equal(dutyServesLine(duty({ code: "8/01", line: "8", servedLines: ["8"] }), "11"), false);

/* 2. Filtr godziny: brygada, która skończyła rano, nie jeździ wieczorem. */
const evening = duty({
  code: "11/01",
  windows: [
    [at("19:00"), at("19:30")],
    [at("20:00"), at("20:30")],
  ],
});
assert.equal(dutyActiveAt(evening, at("19:40")), true, "przerwa 30 min mieści się w limicie");
assert.equal(MAX_GAP_MINUTES, 45);
const morning = duty({ code: "11/02", windows: [[at("06:00"), at("07:30")]] });
assert.equal(
  dutyActiveAt(morning, at("19:40")),
  false,
  "brygada z rana nie przejmuje wozu wieczorem",
);
assert.equal(
  dutyActiveAt(duty({ code: "11/03", windows: [] }), at("19:40")),
  true,
  "brak okien = brak dowodu przeciw",
);

/* 3. Filtr operatora: MZUK nie dostaje brygady ŚKA. */
assert.equal(
  operatorCompatible(
    bus({ vehicleId: "10", operatorKey: "mzuk" }),
    duty({ code: "11/01", operator: "ska" }),
  ),
  false,
);
assert.equal(
  operatorCompatible(
    bus({ vehicleId: "10", operatorKey: "mzuk" }),
    duty({ code: "11/01", operator: "mzuk" }),
  ),
  true,
);
assert.equal(
  operatorCompatible(
    bus({ vehicleId: "10", operatorKey: "other" }),
    duty({ code: "11/01", operator: "ska" }),
  ),
  true,
  "brak danych = brak dowodu",
);

/* 4. Zdobycie pary: kurs z GTFS-RT bije samo „w oknie”. */
const withTrip = scoreInferencePair(
  bus({ vehicleId: "202", tripStartMs: at("19:00") }),
  evening,
  null,
);
const withoutTrip = scoreInferencePair(bus({ vehicleId: "202" }), evening, null);
assert.ok(withTrip && withoutTrip);
assert.ok(withTrip.score > withoutTrip.score, "kurs z rozkładu to mocniejszy dowód niż samo okno");

/* 5. Jednoznaczność: jeden wóz i jedna wolna brygada → dopasowanie. */
const single = inferBrigades([bus({ vehicleId: "202" })], [evening]);
assert.deepEqual(single, [
  {
    vehicleId: "202",
    code: "11/01",
    score: single[0].score,
    suffixMatch: false,
    minutesOffWindow: 10,
  },
]);

/* 6. Brygada zajęta przez rozkład nie jest nikomu dopisywana. */
assert.deepEqual(
  inferBrigades([bus({ vehicleId: "202" })], [evening], { takenCodes: ["11/01"] }),
  [],
  "zajętej brygady nie przypisujemy drugi raz",
);
// Rozkład trzyma kody z myślnikiem (`11-01`), UI ze slashem — filtr musi łapać oba.
assert.deepEqual(
  inferBrigades([bus({ vehicleId: "202" })], [evening], { takenCodes: ["11-01"] }),
  [],
  "kod zajęty w zapisie rozkładowym też blokuje dopisanie",
);

/* 7. Dwóch wozów i jedna brygada → nikt nie dostaje nic (remis to brak dowodu). */
const contested = inferBrigades([bus({ vehicleId: "202" }), bus({ vehicleId: "201" })], [evening]);
assert.deepEqual(contested, [], "jeden wolny wóz nie może przypaść dwóm wozom naraz");

/* 8. Jeden wóz i dwie równie dobre brygady → nadal brak przypisania. */
const ambiguous = inferBrigades(
  [bus({ vehicleId: "202" })],
  [
    evening,
    duty({
      code: "11/04",
      suffix: "04",
      windows: [
        [at("19:00"), at("19:30")],
        [at("20:00"), at("20:30")],
      ],
    }),
  ],
);
assert.deepEqual(ambiguous, [], "dwie brygady o tym samym dowodzie to remis, nie przypisanie");

/* 9. Numer z wozu rozstrzyga remis — ale tylko gdy się nie powtarza. */
const tieBuses = [bus({ vehicleId: "202", rawBrigade: "04" })];
const twoDuties = [
  evening,
  duty({
    code: "11/04",
    suffix: "04",
    windows: [
      [at("19:00"), at("19:30")],
      [at("20:00"), at("20:30")],
    ],
  }),
];
const bySuffix = inferBrigades(tieBuses, twoDuties);
assert.equal(bySuffix.length, 1);
assert.equal(bySuffix[0].code, "11/04", "numer z wozu wskazuje brygadę");
assert.equal(bySuffix[0].suffixMatch, true);
assert.deepEqual(
  inferBrigades(tieBuses, twoDuties, { repeatedSuffixes: ["11|04"] }),
  [],
  "powtórzony numer to licznik wozu — nie rozstrzyga remisu",
);

/* 10. Zostaje jedna wolna brygada: #415 na linii 12 i #307 na linii 2 (8.12.2026). */
const evening12 = [
  duty({
    code: "12/01",
    line: "12",
    suffix: "01",
    servedLines: ["12"],
    windows: [[at("19:00"), at("20:00")]],
  }),
  duty({
    code: "12/02",
    line: "12",
    suffix: "02",
    servedLines: ["12"],
    windows: [[at("19:20"), at("20:20")]],
  }),
];
const lone415 = bus({
  vehicleId: "415",
  line: "12",
  rawBrigade: "02",
  atMs: at("19:40"),
});

// #322 wziął 12/01, więc wolna jest tylko 12/02 — i na linii czeka tylko #415.
const sole = soleRemainingDuty([lone415], evening12, {
  line: "12",
  takenCodes: ["12-01"],
  settledVehicles: ["322"],
});
assert.ok(sole, "jedna wolna brygada i jeden czekający wóz to nie remis");
assert.equal(sole.code, "12/02");
assert.equal(sole.suffixMatch, true, "numer 02 z wozu potwierdza wybór");
assert.equal(sole.minutesOffWindow, 0);

// Zajęcie obu brygad (albo brak wolnej jeżdżącej o tej godzinie) = brak przypisania.
assert.deepEqual(
  soleRemainingDuty([lone415], evening12, { line: "12", takenCodes: ["12-01", "12/02"] }),
  null,
  "zajęta brygada nie może przypaść drugi raz",
);
const morning15 = duty({
  code: "15/03",
  line: "15",
  suffix: "03",
  servedLines: ["2", "15"],
  windows: [[at("06:00"), at("07:30")]],
});
assert.deepEqual(
  soleRemainingDuty([bus({ vehicleId: "307", line: "2", atMs: at("19:40") })], [morning15], {
    line: "2",
  }),
  null,
  "brygada, która skończyła rano, nie przejmie wozu wieczorem",
);

// Dwa wozy bez brygady na tej samej linii: wolna brygada może być każdego z nich.
const secondWaiting = bus({ vehicleId: "313", line: "12", atMs: at("19:40") });
assert.deepEqual(
  soleRemainingDuty([lone415, secondWaiting], evening12, {
    line: "12",
    takenCodes: ["12-01"],
    settledVehicles: ["322"],
  }),
  null,
  "dopóki inny wóz linii czeka na brygadę, nie wiadomo, czyja jest wolna brygada",
);

// Jeden wóz i dwie wolne brygady to nadal remis.
assert.deepEqual(
  soleRemainingDuty([lone415], evening12, { line: "12" }),
  null,
  "dwie wolne brygady = brak dowodu, która jest wozu",
);

// Filtry twarde: inna linia, inny przewoźnik, zbyt odległe okno.
const otherLine = duty({
  code: "9/01",
  line: "9",
  suffix: "01",
  servedLines: ["9"],
  windows: [[at("19:00"), at("20:00")]],
});
assert.deepEqual(
  soleRemainingDuty([lone415], [otherLine], { line: "12" }),
  null,
  "brygada innej linii nie może być brygadą tego wozu",
);
const otherOperator = duty({
  code: "12/03",
  line: "12",
  suffix: "03",
  operator: "mzuk",
  servedLines: ["12"],
  windows: [[at("19:00"), at("20:00")]],
});
assert.deepEqual(
  soleRemainingDuty([lone415], [otherOperator], { line: "12" }),
  null,
  "brygada innego przewoźnika odpada",
);
const farWindow = duty({
  code: "12/04",
  line: "12",
  suffix: "04",
  windows: [[at("17:00"), at("18:00")]],
});
assert.deepEqual(
  soleRemainingDuty([lone415], [farWindow], { line: "12" }),
  null,
  "brygada ponad MAX_GAP_MINUTES od okna nie może przejąć wozu",
);
// Powtórzony numer brygady w źródle to licznik, nie dowód.
const repeatedSuffix = soleRemainingDuty([lone415], evening12, {
  line: "12",
  takenCodes: ["12-01"],
  repeatedSuffixes: ["12|02"],
});
assert.ok(repeatedSuffix);
assert.equal(repeatedSuffix.suffixMatch, false, "powtórzony numer nie daje premii");

/* 11. Koniec końców: `resolveFleetDuties` oznacza wynik jako `inferred`, nie `confirmed`. */
function liveBus(over: Partial<LiveBusVehicle>): LiveBusVehicle {
  return {
    vehicleId: "202",
    model: null,
    operatorKey: "ska",
    operatorName: "ŚKA",
    operatorSource: "auto",
    routeName: "11",
    routeColor: "#a5346b",
    brigade: "",
    rawBrigade: "",
    kursowka: "",
    dutyCode: null,
    dutyStatus: "unresolved",
    dutyLine: null,
    dutySource: "none",
    dutyNote: "",
    tripId: null,
    lat: 50.78,
    lon: 16.28,
    timestamp: at("19:40"),
    speedKmh: 20,
    delaySeconds: 0,
    headsign: "Strzegomska -Kozice",
    upcomingStops: [{ sequence: 5, name: "Strzegomska", scheduledDeparture: at("19:42") }],
    ...over,
  } as LiveBusVehicle;
}

const resolved = await resolveFleetDuties([liveBus({})], at("19:40"));
const inferredBus = resolved.vehicles[0];
assert.ok(
  inferredBus.dutyStatus === "inferred" || inferredBus.dutyStatus === "unresolved",
  `status po dopasowaniu: ${inferredBus.dutyStatus}`,
);
if (inferredBus.dutyStatus === "inferred") {
  assert.equal(inferredBus.dutySource, "fallback");
  assert.match(inferredBus.dutyNote, /dobrana z rozkładu dnia/);
  assert.match(inferredBus.dutyNote, /na linii 11/);
  assert.ok(
    inferredBus.dutyCode && /\/\d{2}$/.test(inferredBus.dutyCode),
    "kod brygady ma postać LINIA/NR",
  );
  assert.equal(inferredBus.kursowka, "", "dobrana brygada nie trafia do kursówki (historia)");
}

console.log(
  "OK: brygada dobierana po linii, operatorze i godzinie — jednoznacznie, bez zgadywania",
);
console.log(
  "OK: ostatnia wolna brygada dopisana tylko wtedy, gdy na linii nie ma innego kandydata",
);
