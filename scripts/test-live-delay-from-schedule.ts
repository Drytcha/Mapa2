/**
 * Strażnik: wóz bez pomiaru opóźnienia nie może pokazywać „brak danych”,
 * jeśli znamy jego pozycję GPS i rozkład następnego przystanku.
 *
 * Dane wejściowe są skopiowane z żywego źródła (api.zbiorkom.live, 2026-12-08,
 * timestamp 1796755060000) — to dokładnie te wozy, które na zrzucie użytkownika
 * miały „brak danych”: #202 (11/01), #415 (12), #9 (15/02), #409 (A/04).
 */
import assert from "node:assert/strict";
import { nextStopScheduleDelta, scheduledArrivalDelay } from "../src/lib/displayDelay";
import { busDelayCaption, busDelayShortLabel, busDisplayDelay } from "../src/lib/busDisplayDelay";
import { buildBusMarker } from "../src/lib/busMarker";
import { computeLiveAnalytics } from "../src/lib/analyticsHistoryStore";
import type { LiveBusVehicle } from "../src/lib/types";

const TS = 1796755060000; // 2026-12-08 19:37:40 czasu warszawskiego

function bus(overrides: Partial<LiveBusVehicle>): LiveBusVehicle {
  return {
    vehicleId: "1",
    model: null,
    operatorKey: "ska",
    operatorName: "ŚKA",
    operatorSource: "auto",
    routeName: "2",
    routeColor: "#0d4f3b",
    brigade: "",
    kursowka: "",
    tripId: null,
    lat: 50.77,
    lon: 16.28,
    bearing: 0,
    delaySeconds: 0,
    delayKnown: false,
    speedKmh: 0,
    headsign: null,
    timestamp: TS,
    upcomingStops: [],
    ...overrides,
  };
}

/** #202, linia 11/01 — stoi na przystanku początkowym, plan odjazdu za 14 min. */
const atTerminus = bus({
  vehicleId: "202",
  routeName: "11",
  brigade: "01",
  headsign: "Strzegomska -Kozice",
  upcomingStops: [
    {
      sequence: 0,
      name: "Orkana - Poniatów",
      scheduledArrival: 1796755920000,
      scheduledDeparture: 1796755920000,
    },
    {
      sequence: 1,
      name: "Orkana 102",
      scheduledArrival: 1796755980000,
      scheduledDeparture: 1796755980000,
    },
    {
      sequence: 2,
      name: "Orkana 84",
      scheduledArrival: 1796756100000,
      scheduledDeparture: 1796756100000,
    },
  ],
});

const delta = nextStopScheduleDelta(atTerminus);
assert.ok(delta, "rozkład następnego przystanku jest czytany");
assert.equal(delta?.seconds, 860, "plan odjazdu jest 860 s po pozycji GPS");
assert.equal(delta?.stopName, "Orkana - Poniatów");
assert.equal(delta?.awaitingDeparture, true, "sequence 0 = wóz jeszcze nie odjechał");

// To jest sedno zgłoszenia: zamiast „brak danych” — konkretna informacja.
const schedule = scheduledArrivalDelay(atTerminus);
assert.ok(schedule, "wóz przed odjazdem dostaje opóźnienie z rozkładu, nie `null`");
assert.equal(schedule?.seconds, 0);
assert.equal(schedule?.awaitingDeparture, true);

const display = busDisplayDelay(atTerminus, TS);
assert.equal(display?.source, "schedule-arrival", "źródłem jest rozkład, nie „brak danych”");
assert.equal(busDelayShortLabel(atTerminus, display!), "plan za 15 min");
assert.match(busDelayCaption(atTerminus, display!), /Jeszcze nie odjechał — plan za 15 min/);
assert.match(busDelayCaption(atTerminus, display!), /Orkana - Poniatów/);

// #9 (15/02) i #409 (A/04) — ten sam mechanizm, inne linie i postoje.
const line15 = bus({
  vehicleId: "9",
  routeName: "15",
  brigade: "02",
  headsign: "Wysockiego - Końcowy",
  upcomingStops: [
    {
      sequence: 0,
      name: "Mieroszowska - Glinik Nowy",
      scheduledArrival: 1796755740000,
      scheduledDeparture: 1796755740000,
    },
    {
      sequence: 1,
      name: "Moniuszki",
      scheduledArrival: 1796755860000,
      scheduledDeparture: 1796755860000,
    },
  ],
});
assert.equal(busDelayShortLabel(line15, busDisplayDelay(line15, TS)!), "plan za 12 min");

const lineA = bus({
  vehicleId: "409",
  routeName: "A",
  brigade: "04",
  headsign: "Dw. Główny - Końcowy",
  upcomingStops: [
    {
      sequence: 0,
      name: "Gdyńska - Dworzec Główny PKP",
      scheduledArrival: 1796755500000,
      scheduledDeparture: 1796755500000,
    },
    {
      sequence: 1,
      name: "Niepodległości - Szkolna",
      scheduledArrival: 1796755620000,
      scheduledDeparture: 1796755620000,
    },
  ],
});
assert.equal(busDelayShortLabel(lineA, busDisplayDelay(lineA, TS)!), "plan za 8 min");

// #415 (12/02) — źródło nie podaje ANI kierunku, ANI przystanków, ANI
// wiarygodnego opóźnienia (delay: 0, headsign: null, upcomingStops: []).
// Tu naprawdę nie ma z czego policzyć opóźnienia i „brak danych” jest uczciwe.
const noSchedule = bus({
  vehicleId: "415",
  routeName: "12",
  brigade: "02",
  headsign: null,
  upcomingStops: [],
});
assert.equal(scheduledArrivalDelay(noSchedule), null);
assert.equal(busDisplayDelay(noSchedule, TS), null, "bez rozkładu nadal nie zmyślamy wartości");

// Plan już minął, a przystanek wciąż jest „następny” → wóz jest co najmniej tyle
// spóźniony (#16, linia A, przystanek planowo minutę temu).
const overdue = bus({
  vehicleId: "16",
  routeName: "A",
  brigade: "01",
  headsign: "Dw. Główny - Końcowy",
  speedKmh: 0,
  upcomingStops: [
    {
      sequence: 15,
      name: "Długa - Topolowa",
      scheduledArrival: 1796755020000,
      scheduledDeparture: 1796755020000,
    },
    {
      sequence: 16,
      name: "Aleja Podwale - Poselska",
      scheduledArrival: 1796755200000,
      scheduledDeparture: 1796755200000,
    },
  ],
});
const overdueDisplay = busDisplayDelay(overdue, TS);
assert.equal(overdueDisplay?.source, "schedule-arrival");
assert.equal(overdueDisplay?.seconds, 40, "minuta po planie = 40 s spóźnienia");
assert.match(busDelayCaption(overdue, overdueDisplay!), /co najmniej/);

// Wóz przed planem na środku trasy (jeszcze nie minął) nie jest opóźniony —
// nie pokazujemy wtedy żadnej wartości, bo plan jest przyszły.
const ahead = bus({
  vehicleId: "305",
  routeName: "2",
  upcomingStops: [
    {
      sequence: 9,
      name: "1 Maja - Kresowa",
      scheduledArrival: 1796755120000,
      scheduledDeparture: 1796755120000,
    },
  ],
});
assert.equal(scheduledArrivalDelay(ahead), null);

// Pomiary ze źródła mają pierwszeństwo — rozkład jest tylko fallbackiem.
const measured = bus({
  vehicleId: "329",
  routeName: "8",
  delayKnown: true,
  delaySource: "positions",
  delaySeconds: 256,
  upcomingStops: atTerminus.upcomingStops,
});
assert.equal(busDisplayDelay(measured, TS)?.source, "positions");
assert.equal(busDisplayDelay(measured, TS)?.seconds, 256);

/* Panel „Na żywo”: tabela nie może pisać „brak danych” wozowi z rozkładem. */
const analytics = computeLiveAnalytics([atTerminus, line15, lineA, noSchedule, measured]);
const byId = new Map(analytics.rows.map((row) => [row.vehicleId, row]));
assert.equal(byId.get("202")?.delayKnown, false, "rozkład nie staje się pomiarem");
assert.equal(byId.get("202")?.scheduleHint?.label, "plan za 15 min");
assert.equal(byId.get("202")?.scheduleHint?.awaitingDeparture, true);
assert.equal(byId.get("9")?.scheduleHint?.label, "plan za 12 min");
assert.equal(byId.get("409")?.scheduleHint?.label, "plan za 8 min");
assert.equal(byId.get("415")?.scheduleHint, null, "bez rozkładu nadal brak podpowiedzi");
assert.equal(byId.get("329")?.scheduleHint, null, "pomiar nie dostaje podpowiedzi");
assert.equal(
  analytics.measuredVehicles,
  1,
  "statystyki liczą wyłącznie pomiar — podpowiedzi z rozkładu ich nie psują",
);
assert.equal(analytics.averageDelayMin, 4, "średnia z jednego pomiaru: 256 s ≈ 4 min");

/* Marker na mapie: postój na pętli to „czeka na odjazd”, nie „punktualnie”. */
const terminusMarker = buildBusMarker(atTerminus, { kursowka: false, vehicleNumber: true }, false);
assert.match(terminusMarker.html, /plan 15 min/, "marker pokazuje plan odjazdu");
assert.match(terminusMarker.html, /#cbd5e1/, "kolor markera = czeka na odjazd");
assert.match(terminusMarker.tooltip, /Jeszcze nie odjechał/);
const overdueMarker = buildBusMarker(overdue, { kursowka: false, vehicleNumber: true }, false);
assert.doesNotMatch(overdueMarker.html, /plan \d+ min/, "spóźniony wóz nie udaje postoju");
assert.match(overdueMarker.tooltip, /Z rozkładu/);

// Podpowiedź jest przeliczana na bieżąco: po minucie postoju plan jest bliżej.
const later = computeLiveAnalytics([atTerminus], new Map());
assert.equal(later.rows[0].scheduleHint?.label, "plan za 15 min");

console.log(
  "OK: opóźnienie z rozkładu następnego przystanku — plan za N min zamiast „brak danych”",
);
