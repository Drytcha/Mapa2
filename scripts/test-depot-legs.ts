import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEPOTS,
  DEPOT_LEG_SPEED_KMH,
  DEPOT_ROAD_DETOUR_FACTOR,
  depotById,
  depotForOperator,
  estimateDepotLegs,
} from "../src/lib/depotLegs";
import { distanceCoords } from "../src/lib/core/spatial";
import type { BrigadeTripView } from "../src/lib/engine/brigades";

// Katalog zajezdni: dwie bazy operatorów i ich punkty z bazy oficjalnej.
assert.equal(DEPOTS.length, 2, "są dokładnie dwie zajezdnie (MZUK, ŚKA)");
assert.equal(depotForOperator("mzuk")?.id, "mzuk");
assert.equal(depotForOperator("ska")?.id, "ska");
assert.equal(depotForOperator("other"), null, "operator „other” nie ma zajezdni domyślnej");
assert.equal(depotById("mzuk")?.stopName, "Beethovena - MZUK");
assert.equal(depotById("ska")?.stopName, "Zajezdnia");
assert.equal(depotById("bogus"), null);
assert.equal(depotById(""), null);
const mzukDepot = depotById("mzuk")!;
const skaDepot = depotById("ska")!;

const trip = (overrides: Partial<BrigadeTripView>): BrigadeTripView => ({
  id: "t1",
  lineId: "2",
  destination: "Koniec",
  length: 10_000,
  startMs: 1_700_000_000_000,
  endMs: 1_700_000_000_000 + 20 * 60_000,
  firstStop: { id: "a", name: "Start", lat: 50.75674, lon: 16.26026 },
  lastStop: { id: "b", name: "Koniec", lat: 50.805, lon: 16.29 },
  ...overrides,
});

// 1. Szacunek: km = prosta × 1,28, czas z prędkości przejazdu technicznego,
//    wyjazd spod zajezdni cofnięty od startu pierwszego kursu.
const duty = estimateDepotLegs(mzukDepot, [
  // celowo bez kolejności — funkcja sortuje po czasie
  trip({
    id: "second",
    startMs: 1_700_000_000_000 + 60 * 60_000,
    endMs: 1_700_000_000_000 + 90 * 60_000,
  }),
  trip({ id: "first" }),
]);
assert.ok(duty, "kursówka z kursami daje wynik");
assert.equal(duty.pullOut.source, "estimate");
assert.equal(duty.pullOut.fromName, "Beethovena - MZUK");
assert.equal(duty.pullOut.toName, "Start");
// pierwszy kraniec stoi dokładnie w punkcie zajezdni MZUK → 0 km / 0 min
assert.equal(duty.pullOut.meters, 0, "kraniec w zajezdni = zerowy dojazd");
assert.equal(duty.pullOut.minutes, 0);
assert.equal(
  duty.pullOut.depotMs,
  1_700_000_000_000,
  "wyjazd spod zajezdni przy zerowym dojeździe = start pierwszego kursu",
);

const expectedPullInMeters = Math.round(
  distanceCoords(50.805, 16.29, mzukDepot.lat, mzukDepot.lon) * DEPOT_ROAD_DETOUR_FACTOR,
);
assert.equal(duty.pullIn.source, "estimate");
assert.equal(duty.pullIn.meters, expectedPullInMeters, "zjazd liczony jak przejazd krańcowy");
const expectedPullInMinutes = Math.max(
  1,
  Math.round((expectedPullInMeters / 1000 / DEPOT_LEG_SPEED_KMH) * 60),
);
assert.equal(duty.pullIn.minutes, expectedPullInMinutes);
assert.equal(
  duty.pullIn.depotMs,
  1_700_000_000_000 + 90 * 60_000 + expectedPullInMinutes * 60_000,
  "przyjazd do zajezdni dokłada czas zjazdu do końca ostatniego kursu",
);
assert.equal(duty.totalMeters, expectedPullInMeters);
assert.equal(duty.totalMinutes, expectedPullInMinutes);
assert.equal(duty.complete, true);

// 2. Jawny kurs WY/ZJ z GTFS na krawędzi brygady: liczony z rozkładu,
//    a nie szacowany ponownie (bez podwójnego liczenia).
const scheduled = estimateDepotLegs(skaDepot, [
  trip({
    id: "wy",
    lineId: "WY",
    length: 4_200,
    startMs: 1_700_000_000_000 - 12 * 60_000,
    endMs: 1_700_000_000_000 - 2 * 60_000,
    firstStop: { id: "d", name: "Zajezdnia", lat: skaDepot.lat, lon: skaDepot.lon },
  }),
  trip({ id: "passenger" }),
  trip({
    id: "zj",
    lineId: "ZJ",
    length: 5_100,
    startMs: 1_700_000_000_000 + 30 * 60_000,
    endMs: 1_700_000_000_000 + 42 * 60_000,
    lastStop: { id: "d2", name: "Zajezdnia", lat: skaDepot.lat, lon: skaDepot.lon },
  }),
]);
assert.ok(scheduled);
assert.equal(scheduled.pullOut.source, "scheduled");
assert.equal(scheduled.pullOut.meters, 4_200, "WY z GTFS: długość z rozkładu");
assert.equal(scheduled.pullOut.minutes, 10, "WY z GTFS: czas z rozkładu");
assert.equal(scheduled.pullOut.depotMs, 1_700_000_000_000 - 12 * 60_000);
assert.equal(scheduled.pullIn.source, "scheduled");
assert.equal(scheduled.pullIn.meters, 5_100);
assert.equal(scheduled.pullIn.minutes, 12);
assert.equal(scheduled.totalMeters, 9_300);
assert.equal(scheduled.complete, true);

// 3. Brak współrzędnych krańca: noga niepoliczona, suma tylko z drugiej nogi.
const partial = estimateDepotLegs(mzukDepot, [
  trip({
    firstStop: { id: "x", name: "Bez współrzędnych" },
    lastStop: { id: "b", name: "Koniec", lat: 50.805, lon: 16.29 },
  }),
]);
assert.ok(partial);
assert.equal(partial.pullOut.source, "missing-coordinates");
assert.equal(partial.pullOut.meters, null);
assert.equal(partial.pullOut.depotMs, null);
assert.equal(partial.complete, false);
assert.ok((partial.pullIn.meters ?? 0) > 0, "zjazd nadal policzony");
assert.equal(partial.totalMeters, partial.pullIn.meters);
assert.equal(partial.totalMinutes, partial.pullIn.minutes);

// 4. Brygada bez kursów nie dostaje sztucznych nóg.
assert.equal(estimateDepotLegs(mzukDepot, []), null);

// 5. Bramka widoczności: wybór zajezdni i wyniki powstają wyłącznie dla
//    planisty (`showTechnicalNotes && showDepotLegs`) — zwykły użytkownik
//    tych danych nie widzi w ogóle.
const panel = readFileSync("src/components/BrigadesPanel.tsx", "utf8");
assert.match(panel, /showDepotLegs\?: boolean/, "panel ma osobną bramkę planisty");
assert.match(
  panel,
  /const depotLegsEnabled = showTechnicalNotes && showDepotLegs;/,
  "dojazd/zjazd wymaga jednocześnie notatek technicznych i roli planisty",
);
assert.match(panel, /data-testid="brigade-depot-legs"/, "blok zajezdni ma stabilny testid");
assert.match(panel, /data-testid="duty-depot-select"/, "planista wybiera zajezdnię z listy");
assert.match(
  panel,
  /depotLegsEnabled && !selected\.unassigned/,
  "blok tylko dla przypisanej brygady",
);

const dialog = readFileSync("src/components/KursowkiDialog.tsx", "utf8");
assert.equal(
  (dialog.match(/showDepotLegs=\{showDepotLegs\}/g) ?? []).length,
  2,
  "dialog kursówek przekazuje bramkę w obu wariantach widoku",
);

const app = readFileSync("src/components/MapPlanerApp.tsx", "utf8");
assert.match(
  app,
  /showDepotLegs=\{isPlanner\}/,
  "aplikacja włącza zajezdnie wyłącznie dla roli planisty (isPlanner), nie dla całej służby",
);

console.log("depot legs (WY/ZJ) and planner-only gate tests passed");
