import assert from "node:assert/strict";
import { parseWarsawDateId } from "../src/lib/core/time";
import { resolveFleetDuties } from "../src/lib/engine/brigadeVerification";
import type { LiveBusVehicle } from "../src/lib/types";

/**
 * Regresja z 7.12.2026, ~21:47 (linia 5, dzień roboczy 388_RS).
 *
 * Karta wozu #10 pokazywała „Brygada 5/02 #10”, a powinna 5/01. Trzy przyczyny:
 *  1. pole `brigade` ze źródła to licznik wozu, nie brygada — tej nocy „02”
 *     podawały DWA wozy linii 5 (#10 i #349);
 *  2. 5/02 jeździ w tym dniu dla ŚKA, a #10 to MZUK (Solaris hydrogen);
 *  3. dopasowanie po samym czasie akceptowało 5/02 (jego okno 21:35–22:05),
 *     więc licznik „02” przeważał nad prawdziwą brygadą 5/01.
 */
const day = "2026-12-07";
const at = parseWarsawDateId(day.replace(/-/g, "")) + (21 * 60 + 47) * 60_000;
/** Kurs wozu (GTFS-RT): identyfikator i rozkładowy start — najbardziej twardy dowód. */
const tripAt = (hhmm: string) => ({ tripId: `trip-5-${hhmm}`, tripStartMs: dep(hhmm) });
const dep = (hhmm: string) =>
  parseWarsawDateId(day.replace(/-/g, "")) +
  (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))) * 60_000;

function bus(over: Partial<LiveBusVehicle>): LiveBusVehicle {
  return {
    vehicleId: "10",
    model: "Solaris Urbino 12 Hydrogen",
    operatorKey: "mzuk",
    operatorName: "MZUK Sp. z o.o.",
    operatorSource: "model",
    routeName: "5",
    routeColor: "#1E6FBF",
    brigade: "02",
    rawBrigade: "02",
    kursowka: "",
    dutyCode: null,
    dutyStatus: "unresolved",
    dutyLine: null,
    dutySource: "none",
    dutyNote: "",
    tripId: null,
    lat: 50.7905,
    lon: 16.2775,
    timestamp: at,
    speedKmh: 12,
    delaySeconds: 720,
    upcomingStops: [
      { sequence: 1, name: "Bystrzycka - Rusinowa", scheduledDeparture: dep("20:35") },
      { sequence: 2, name: "Bystrzycka - Osiedle Górnicze", scheduledDeparture: dep("20:36") },
    ],
    ...over,
  } as LiveBusVehicle;
}

const resolve = async (vehicles: LiveBusVehicle[]) => {
  const { vehicles: out } = await resolveFleetDuties(vehicles, at);
  return new Map(out.map((vehicle) => [vehicle.vehicleId, vehicle]));
};

/* 1. Scenariusz ze zrzutu ekranu: #10 na linii 5, kurs 21:35 → 5/01, nie 5/02. */
const ten = (await resolve([bus(tripAt("21:35"))])).get("10")!;
assert.equal(ten.dutyCode, "5/01", "woz #10 (MZUK) obsługuje 5/01 — numer 02 to licznik wozu");
assert.equal(ten.dutyStatus, "confirmed");
assert.match(ten.dutyNote, /5\/01/);
assert.doesNotMatch(
  ten.dutyNote,
  /i numer z wozu wskazują/,
  "licznik nie może być podany jako dowód wskazujący brygadę",
);

/* 2. Ten sam licznik u dwóch wozów: każdy dostaje brygadę ze swojego kursu. */
const pair = await resolve([
  bus(tripAt("21:35")),
  bus({
    ...tripAt("21:28"),
    vehicleId: "349",
    delaySeconds: 0,
    lat: 50.7716,
    lon: 16.3053,
    upcomingStops: [
      { sequence: 1, name: "Wrocławska - Szczawienko", scheduledDeparture: dep("21:28") },
    ],
  }),
]);
const a = pair.get("10")!;
const b = pair.get("349")!;
assert.notEqual(
  a.dutyCode,
  b.dutyCode,
  "dwa wozy nie mogą dostać brygady tylko po wspólnym liczniku",
);

/* 2b. Ten sam kurs u dwóch wozów: nie zgadujemy — oba zostają bez brygady. */
const twins = await resolve([bus(tripAt("21:35")), bus({ vehicleId: "349", ...tripAt("21:35") })]);
for (const vehicle of twins.values()) {
  assert.notEqual(
    vehicle.dutyStatus,
    "confirmed",
    "remis dwóch wozów na jednym kursie nie daje brygady",
  );
}

/* 3. Numer z wozu nie przesądza brygady innego przewoźnika. */
const ska = (
  await resolve([
    bus({
      vehicleId: "315",
      operatorKey: "ska",
      operatorName: "ŚKA",
      operatorSource: "auto",
      lat: 50.7716,
      lon: 16.3053,
      upcomingStops: [
        { sequence: 1, name: "Wrocławska - Szczawienko", scheduledDeparture: dep("21:48") },
      ],
    }),
  ])
).get("315")!;
assert.equal(ska.dutyCode, "5/02", "wóz ŚKA dostaje brygadę ŚKA (5/02), nie 5/01 z MZUK");

/* 4. Nierozstrzygnięty wóz tłumaczy wprost, że numer z wozu to licznik. */
const unresolved = await resolve([
  bus(tripAt("21:50")),
  bus({ vehicleId: "349", ...tripAt("21:42") }),
]);
for (const vehicle of unresolved.values()) {
  if (vehicle.dutyStatus === "confirmed") continue;
  assert.match(
    vehicle.dutyNote,
    /licznik wozu, nie brygada/,
    "brak przypisania musi tłumaczyć, że numer z wozu to licznik",
  );
}
for (const vehicle of twins.values()) {
  if (vehicle.dutyStatus === "confirmed") continue;
  assert.match(
    vehicle.dutyNote,
    /licznik wozu, nie brygada/,
    "brak przypisania musi tłumaczyć, że numer z wozu to licznik",
  );
}

/* 5. Zwykły, unikalny numer brygady nadal działa (5/04 przez cały dzień jest ŚKA). */
const unique = await resolve([
  bus({ brigade: "01", rawBrigade: "01", operatorKey: "mzuk" }),
  bus({
    vehicleId: "315",
    brigade: "04",
    rawBrigade: "04",
    operatorKey: "ska",
    operatorName: "ŚKA",
    operatorSource: "auto",
    model: null,
    delaySeconds: 600,
    lat: 50.77,
    lon: 16.31,
    upcomingStops: [
      { sequence: 1, name: "Wrocławska - Szczawienko", scheduledDeparture: dep("21:28") },
    ],
  }),
]);
assert.equal(unique.get("10")!.dutyCode, "5/01", "unikalny numer 01 wskazuje 5/01");
assert.equal(unique.get("315")!.dutyCode, "5/04", "unikalny numer 04 wskazuje 5/04");

console.log(
  "OK: licznik wozu w polu brygady nie wskazuje brygady; kurs, operator i czas rozstrzygają",
);
