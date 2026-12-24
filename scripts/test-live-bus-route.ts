import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import {
  ensureGtfsSeeded,
  getCoursePreview,
  getVehicleRouteOverlay,
  getVehicleDestinations,
  inferScheduledDestination,
  getVehicleTripStops,
  findTerminalDeparture,
  inferScheduledLayover,
} from "../src/lib/engine/gtfsStore";
import { buildBusMarker } from "../src/lib/busMarker";
import { DELAY_STYLES, delayTone } from "../src/lib/delay";
import {
  computeFleetSignature,
  isSameFleetVehicles,
  type LiveFleetSnapshot,
} from "../src/lib/core/runtimeHub";
import { liveBusTap } from "../src/lib/liveBusProgress";
import type { LiveBusVehicle } from "../src/lib/types";

/**
 * Klik w autobus ma narysować trasę jego kursu na mapie (myBus 3.0), a nie
 * tylko odświeżać listę przystanków. Ten test sprawdza, że dla pojazdu z GPS
 * da się ustalić kurs i że podgląd trasy naprawdę zwraca polilinię.
 */
const files: Record<string, string> = {
  "feed_info.txt":
    "feed_publisher_name,feed_publisher_url,feed_lang,feed_start_date,feed_end_date\nTest,https://example.com,pl,20261101,20261231\n",
  "routes.txt":
    "route_id,route_short_name,route_long_name,route_type,route_color,route_text_color\nr9,9,Linia 9,3,1E6FBF,FFFFFF\n",
  "stops.txt": [
    "stop_id,stop_name,stop_lat,stop_lon",
    "a,Wałbrzych Rynek,50.780,16.280",
    "b,Piaskowa Góra,50.790,16.290",
    "c,Kozice,50.800,16.300",
    "d,Inny koniec,50.810,16.310",
  ].join("\n"),
  "trips.txt": [
    "route_id,service_id,trip_id,trip_headsign,block_id,shape_id",
    "r9,RS,t-bus,Kozice,9/01,",
    "r9,RS,t-amb-a,Kozice,9/01,",
    "r9,RS,t-amb-b,Inny koniec,9/02,",
  ].join("\n"),
  // Celowo BEZ dnia kursu: trasa autobusu nie może zależeć od kalendarza.
  "calendar_dates.txt": "service_id,date,exception_type\nRS,20261201,1\n",
  "stop_times.txt": [
    "trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type",
    "t-bus,10:00:00,10:00:00,a,1,0,0",
    "t-bus,10:10:00,10:10:00,b,2,0,0",
    "t-bus,10:20:00,10:20:00,c,3,0,0",
    "t-amb-a,11:00:00,11:00:00,b,1,0,0",
    "t-amb-a,11:10:00,11:10:00,c,2,0,0",
    "t-amb-b,11:00:00,11:00:00,b,1,0,0",
    "t-amb-b,11:10:00,11:10:00,d,2,0,0",
  ].join("\n"),
};

const zip = zipSync(
  Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])),
  { level: 0 },
);
globalThis.fetch = async (input) =>
  String(input).includes("walbrzych-gtfs.zip")
    ? new Response(zip, { status: 200 })
    : new Response("", { status: 404 });

const data = new Map<string, string>();
const storage = {
  get length() {
    return data.size;
  },
  key: (i: number) => [...data.keys()][i] ?? null,
  getItem: (k: string) => data.get(k) ?? null,
  setItem: (k: string, v: string) => {
    data.set(k, v);
  },
  removeItem: (k: string) => {
    data.delete(k);
  },
  clear: () => data.clear(),
};
Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });

await ensureGtfsSeeded();

const stopB = Date.parse("2026-11-20T10:10:00+01:00");
/** GPS nie podaje tripId — kurs trzeba dopasować po linii, przystanku i godzinie. */
const bus: LiveBusVehicle = {
  vehicleId: "1234",
  model: null,
  operatorKey: "mzuk",
  operatorName: "MZUK",
  operatorSource: "auto",
  routeName: "9",
  routeColor: "#1e6fbf",
  brigade: "01",
  kursowka: "",
  tripId: null,
  lat: 50.79,
  lon: 16.29,
  bearing: null,
  delaySeconds: 0,
  speedKmh: 28,
  headsign: "Kozice",
  timestamp: stopB,
  upcomingStops: [
    { sequence: 2, name: "Piaskowa Góra", scheduledArrival: stopB, scheduledDeparture: stopB },
    {
      sequence: 3,
      name: "Kozice",
      scheduledArrival: stopB + 600_000,
      scheduledDeparture: stopB + 600_000,
    },
  ],
};

// Kierunek z potwierdzonego ID kursu, także przy pustych przystankach GPS.
const directBus = { ...bus, tripId: "t-bus", upcomingStops: [], headsign: null };
assert.equal((await getVehicleDestinations([directBus])).get(bus.vehicleId), "Kozice");
const unknownBus = { ...bus, routeName: "30", headsign: null };
assert.equal((await getVehicleDestinations([unknownBus])).size, 0);
assert.equal(
  (await getVehicleTripStops(unknownBus)).destination,
  null,
  "ostatni z kilku przystanków GPS nie jest dowodem końcowego",
);
const ambTime = Date.parse("2026-11-20T11:00:00+01:00");
const ambiguous = {
  ...bus,
  headsign: null,
  upcomingStops: [
    { sequence: 1, name: "Piaskowa Góra", scheduledArrival: ambTime, scheduledDeparture: ambTime },
  ],
};
assert.equal(
  (await getVehicleDestinations([ambiguous])).size,
  0,
  "nie zgadujemy między równoważnymi kursami",
);
const withHeadsign = { ...ambiguous, headsign: "Inny koniec" };
assert.equal((await getVehicleDestinations([withHeadsign])).get(bus.vehicleId), "Inny koniec");
assert.equal(
  (await getVehicleDestinations([ambiguous])).size,
  0,
  "wynik z inną tablicą kierunkową nie może zatruć cache",
);

// Rozkładowy kierunek jest tylko oszacowaniem z potwierdzonej brygady,
// aktywnego dnia, aktualnego GPS, linii oraz zgodnych miejsca i czasu.
const storeForInference = await ensureGtfsSeeded();
const baseForInference = storeForInference.base;
baseForInference.serviceIdsByDate.set(20261120, new Set(["RS"]));
const scheduleBus = {
  ...bus,
  timestamp: stopB,
  headsign: null,
  upcomingStops: [],
  dutyStatus: "confirmed" as const,
  dutyCode: "9/01",
};
assert.equal(inferScheduledDestination(baseForInference, scheduleBus, stopB), "Kozice");
assert.equal(
  inferScheduledDestination(baseForInference, { ...scheduleBus, dutyStatus: "unresolved" }, stopB),
  null,
);
assert.equal(
  inferScheduledDestination(baseForInference, { ...scheduleBus, dutyCode: "9/02" }, stopB),
  null,
);
assert.equal(
  inferScheduledDestination(baseForInference, { ...scheduleBus, lat: 50.2 }, stopB),
  null,
);
assert.equal(inferScheduledDestination(baseForInference, scheduleBus, stopB + 91_000), null);
assert.equal(
  inferScheduledDestination(
    baseForInference,
    { ...scheduleBus, timestamp: stopB + 9 * 60_000 },
    stopB + 9 * 60_000,
  ),
  null,
);
const competing = baseForInference.rawTripsById.get("t-amb-b")!;
const conflictBase = {
  ...baseForInference,
  rawTrips: [
    ...baseForInference.rawTrips,
    {
      ...competing,
      rawTripId: "competing",
      kursowkaCode: "9/01",
      startMinutes: 10 * 60,
      endMinutes: 10 * 60 + 20,
    },
  ],
  rawStopTimesByTrip: new Map(baseForInference.rawStopTimesByTrip),
};
conflictBase.rawStopTimesByTrip.set("competing", [
  { ...baseForInference.rawStopTimesByTrip.get("t-bus")![1], tripId: "competing" },
  { ...baseForInference.rawStopTimesByTrip.get("t-amb-b")![1], tripId: "competing" },
]);
assert.equal(
  inferScheduledDestination(conflictBase, scheduleBus, stopB),
  null,
  "niejednoznaczny koniec",
);
// Ten sam przypuszczalny kurs trafia do kierunku, karty i trasy, z jawnym oznaczeniem.
const originalNow = Date.now;
Date.now = () => stopB;
try {
  assert.equal((await getVehicleDestinations([scheduleBus])).get(bus.vehicleId), "Plan: Kozice");
  const estimatedRun = await getVehicleTripStops(scheduleBus);
  assert.equal(estimatedRun.estimated, true);
  assert.equal(estimatedRun.destination, "Kozice");
  assert.equal(estimatedRun.stops.length, 3);
  assert.ok(estimatedRun.stops.every((s) => !s.passed));
  const estimatedRoute = await getVehicleRouteOverlay(scheduleBus);
  assert.equal(estimatedRoute?.estimated, true);
  assert.match(estimatedRoute?.title ?? "", /kurs z rozkładu/);
} finally {
  Date.now = originalNow;
}
// Przerwa: tylko następny kurs tej samej brygady, po dojeździe do końcowego.
const currentTrip = baseForInference.rawTripsById.get("t-bus")!;
const following = {
  ...currentTrip,
  rawTripId: "next",
  startMinutes: 10 * 60 + 30,
  endMinutes: 10 * 60 + 50,
  firstStopId: currentTrip.lastStopId,
};
const terminalBase = { ...baseForInference, rawTrips: [currentTrip, following] };
const terminalNow = stopB + 11 * 60_000;
const terminalBus = { ...scheduleBus, lat: 50.8, lon: 16.3, timestamp: terminalNow };
const current = { tripId: "t-bus", dayStartMs: stopB - 610 * 60_000 };
assert.deepEqual(findTerminalDeparture(terminalBase, terminalBus, current, terminalNow), {
  atMs: stopB + 20 * 60_000,
  line: "9",
});
assert.equal(
  findTerminalDeparture(terminalBase, { ...terminalBus, lat: 50.79 }, current, terminalNow),
  null,
);
assert.equal(
  findTerminalDeparture(
    terminalBase,
    { ...terminalBus, dutyStatus: "unresolved" },
    current,
    terminalNow,
  ),
  null,
);
assert.equal(
  findTerminalDeparture(terminalBase, terminalBus, { ...current, estimated: true }, terminalNow),
  null,
);
assert.equal(findTerminalDeparture(terminalBase, terminalBus, current, terminalNow + 91_000), null);
assert.equal(
  findTerminalDeparture(
    { ...terminalBase, rawTrips: [currentTrip, following, { ...following, rawTripId: "other" }] },
    terminalBus,
    current,
    terminalNow,
  ),
  null,
);
assert.equal(
  findTerminalDeparture(
    { ...terminalBase, rawTrips: [currentTrip, { ...following, firstStopId: "a" }] },
    terminalBus,
    current,
    terminalNow,
  ),
  null,
);
assert.deepEqual(inferScheduledLayover(terminalBase, terminalBus, terminalNow), {
  atMs: stopB + 20 * 60_000,
  line: "9",
  destination: "Kozice",
});
assert.equal(
  inferScheduledLayover(terminalBase, { ...terminalBus, dutyStatus: "unresolved" }, terminalNow),
  null,
);
assert.equal(
  inferScheduledLayover(terminalBase, { ...terminalBus, lat: 50.79 }, terminalNow),
  null,
);
assert.equal(
  inferScheduledLayover(terminalBase, { ...terminalBus, tripId: "t-bus" }, terminalNow),
  null,
);
assert.equal(inferScheduledLayover(terminalBase, terminalBus, terminalNow + 91_000), null);
assert.equal(
  inferScheduledLayover(
    {
      ...terminalBase,
      rawTrips: [currentTrip, following, { ...following, rawTripId: "ambiguous" }],
    },
    terminalBus,
    terminalNow,
  ),
  null,
);
assert.equal(
  inferScheduledLayover(
    {
      ...terminalBase,
      rawTrips: [
        currentTrip,
        following,
        {
          ...following,
          rawTripId: "ongoing",
          startMinutes: 10 * 60 + 19,
          endMinutes: 10 * 60 + 25,
        },
      ],
    },
    terminalBus,
    terminalNow,
  ),
  null,
);
baseForInference.serviceIdsByDate.delete(20261120);
assert.equal(
  inferScheduledDestination(baseForInference, scheduleBus, stopB),
  null,
  "brak aktywnej usługi",
);

// Cztery kolory, włącznie z granicami, niezależnie od przewoźnika.
for (const [seconds, tone] of [
  [-61, "early-big"],
  [-60, "early-small"],
  [0, "early-small"],
  [1, "late"],
  [180, "late"],
  [181, "late-high"],
] as const) {
  assert.equal(delayTone(seconds), tone);
  for (const operatorKey of ["mzuk", "ska", "other"] as const) {
    const { html } = buildBusMarker(
      { ...bus, bearing: 90, delaySeconds: seconds, operatorKey },
      { kursowka: false, vehicleNumber: false },
      false,
    );
    assert.ok(html.includes(`--delay-bg:${DELAY_STYLES[tone].bg}`));
    assert.ok(!html.includes("--operator-bg"));
  }
}
// Brak kierunku nie usuwa koloru znanego opóźnienia.
{
  const { html } = buildBusMarker(
    { ...bus, bearing: null, delaySeconds: 300, operatorKey: "ska" },
    { kursowka: false, vehicleNumber: false },
    false,
  );
  assert.ok(html.includes(`--delay-bg:${DELAY_STYLES["late-high"].bg}`));
}
// Odczyt opóźnienia musi odświeżyć ikonę, a sama prędkość tylko gdy jest widoczna.
{
  const options = { kursowka: true, vehicleNumber: true, favorite: true };
  const a = buildBusMarker({ ...bus, bearing: 90, speedKmh: 20, delaySeconds: 30 }, options, false);
  const b = buildBusMarker(
    { ...bus, bearing: 120, speedKmh: 45, delaySeconds: 60 },
    options,
    false,
  );
  assert.notEqual(a.templateKey, b.templateKey, "zmiana widocznego opóźnienia odświeża ikonę");
  const c = buildBusMarker(
    { ...bus, bearing: 120, speedKmh: 45, delaySeconds: 30 },
    options,
    false,
  );
  assert.equal(a.templateKey, c.templateKey, "ukryta prędkość i obrót nie zmieniają szablonu");
  const speedOn = buildBusMarker(
    { ...bus, bearing: 90, speedKmh: 20, delaySeconds: 30 },
    { ...options, speed: true },
    false,
  );
  assert.match(speedOn.html, /20 km\/h/);
  assert.notEqual(speedOn.templateKey, a.templateKey);
  assert.match(a.html, /live-bus-delay/);
  for (const kursowka of [false, true])
    for (const vehicleNumber of [false, true])
      for (const speed of [false, true]) {
        const marker = buildBusMarker(
          { ...bus, routeName: "15", kursowka: "15/01", vehicleId: "340", delayKnown: true },
          { kursowka, vehicleNumber, speed },
          false,
        );
        assert.match(marker.html, /class="live-bus-line">15</);
        assert.equal(marker.html.includes('class="live-bus-extra"'), kursowka);
        assert.equal(marker.html.includes("#340"), vehicleNumber);
        assert.equal(marker.html.includes('class="live-bus-speed"'), speed);
        assert.ok(marker.html.indexOf("live-bus-line") < marker.html.indexOf("live-bus-delay"));
        if (speed)
          assert.ok(marker.html.indexOf("live-bus-speed") < marker.html.indexOf("live-bus-delay"));
      }
  const otherDuty = buildBusMarker(
    { ...bus, routeName: "7", kursowka: "15/01" },
    { kursowka: true, vehicleNumber: false },
    false,
  );
  assert.match(otherDuty.html, /15\/01/);
  const noDelay = buildBusMarker({ ...bus, delayKnown: false }, options, false);
  assert.match(noDelay.html, /Opóźnienie —/, "brak odczytu nie udaje punktualności");
  const noLine = buildBusMarker(
    { ...bus, routeName: "", vehicleId: "340" },
    { kursowka: false, vehicleNumber: false },
    false,
  );
  assert.doesNotMatch(noLine.html, /#340/, "wyłączony numer wozu nie jest ujawniany na markerze");
  const rawDuty = buildBusMarker(
    { ...bus, kursowka: "03" },
    { kursowka: true, vehicleNumber: false },
    false,
  );
  assert.doesNotMatch(rawDuty.html, /live-bus-extra/, "sam numer GPS nie jest pełną brygadą");

  assert.doesNotMatch(a.html, /live-bus-speed/);
  assert.notEqual(a.tooltip, b.tooltip, "dymek nadal odświeża prędkość i opóźnienie");
  assert.match(a.html, /live-bus-arrow/);
  assert.match(a.html, /live-bus-line/);
  assert.match(a.html, /live-bus-favorite-badge/);
  assert.match(a.html, /class="live-bus-icon"/);
  assert.doesNotMatch(a.html, /live-bus-chip|live-bus-op/);
  assert.ok(speedOn.html.indexOf("live-bus-line") < speedOn.html.indexOf("live-bus-veh-group"));
  assert.ok(speedOn.html.indexOf("live-bus-veh-group") < speedOn.html.indexOf("live-bus-speed"));
  assert.ok(speedOn.html.indexOf("live-bus-speed") < speedOn.html.indexOf("live-bus-delay"));
  // Układ etykiety w trzech rzędach: linia|brygada|numer, prędkość|opóźnienie, kierunek.
  const threeRows = buildBusMarker(
    { ...bus, routeName: "15", kursowka: "15/01", vehicleId: "340", headsign: "Kozice" },
    { kursowka: true, vehicleNumber: true, speed: true, destination: "Piaskowa Góra" },
    false,
  );
  assert.equal(threeRows.labelRows, 3, "znany kierunek dokłada trzeci rząd etykiety");
  assert.match(
    threeRows.html,
    /live-bus-row--direction[^>]*><span class="live-bus-direction-text">Piaskowa Góra<\/span>/,
  );
  assert.ok(
    threeRows.html.indexOf("live-bus-row--main") < threeRows.html.indexOf("live-bus-row--status") &&
      threeRows.html.indexOf("live-bus-row--status") <
        threeRows.html.indexOf("live-bus-row--direction"),
    "rzędy etykiety idą w kolejności: główny, statusu, kierunku",
  );
  assert.ok(
    threeRows.html.indexOf("live-bus-veh-group") < threeRows.html.indexOf("live-bus-speed") &&
      threeRows.html.indexOf("live-bus-speed") < threeRows.html.indexOf("live-bus-delay"),
    "numer wozu jest w pierwszym rzędzie, prędkość i opóźnienie w drugim",
  );
  // Linia i brygada są osobnymi polami z separatorem — nawet gdy brygada
  // należy do tej samej linii (dawniej sklejone w jedno „15/01”).
  assert.match(
    threeRows.html,
    /live-bus-line">15<\/span><span class="live-bus-extra"><span class="live-bus-sep">\|<\/span>15\/01<\/span>/,
    "linia i pełna brygada stoją jako osobne pola rozdzielone „|”",
  );
  assert.doesNotMatch(threeRows.html, /live-bus-primary|live-bus-extra">\//);
  assert.ok(
    threeRows.html.indexOf("live-bus-line") < threeRows.html.indexOf("live-bus-extra") &&
      threeRows.html.indexOf("live-bus-extra") < threeRows.html.indexOf("live-bus-veh-group"),
    "kolejność pól pierwszego rzędu: linia, brygada, numer wozu",
  );
  // Kierunek z tablicy GPS też ląduje w dolnym rzędzie, gdy brak rozkładowego.
  // Bez prędkości opóźnienie stoi w głównym rzędzie, więc kierunek dokłada
  // tylko drugi rząd (a nie trzeci).
  const headsignRow = buildBusMarker(
    { ...bus, headsign: "Kozice" },
    { kursowka: false, vehicleNumber: false },
    false,
  );
  assert.equal(headsignRow.labelRows, 2, "główny rząd z opóźnieniem + rząd kierunku");
  assert.match(
    headsignRow.html,
    /live-bus-row--direction[^>]*><span class="live-bus-direction-text">Kozice<\/span>/,
  );
  assert.doesNotMatch(headsignRow.html, /live-bus-row--status/);
  // Bez znanego kierunku i bez prędkości jest jeden rząd: linia | opóźnienie.
  const noDirection = buildBusMarker(
    { ...bus, headsign: null },
    { kursowka: false, vehicleNumber: false },
    false,
  );
  assert.equal(noDirection.labelRows, 1);
  assert.doesNotMatch(noDirection.html, /live-bus-row--direction/);
  assert.doesNotMatch(noDirection.html, /live-bus-row--status/);
  assert.match(
    noDirection.html,
    /live-bus-row--main"><span class="live-bus-line">9<\/span><span class="live-bus-delay"[^>]*><span class="live-bus-sep">\|<\/span>/,
    "przy wyłączonych dodatkach etykieta to jeden rząd „Linia | Opóźnienie”",
  );
  // Włączony numer wozu dopisuje się między linią a opóźnieniem w tym samym
  // rzędzie — nadal bez osobnego rzędu statusu.
  const lineVehicleDelay = buildBusMarker(
    { ...bus, routeName: "15", vehicleId: "340" },
    { kursowka: false, vehicleNumber: true, showDirection: false },
    false,
  );
  assert.equal(lineVehicleDelay.labelRows, 1);
  assert.ok(
    lineVehicleDelay.html.indexOf("live-bus-line") <
      lineVehicleDelay.html.indexOf("live-bus-veh-group") &&
      lineVehicleDelay.html.indexOf("live-bus-veh-group") <
        lineVehicleDelay.html.indexOf("live-bus-delay") &&
      lineVehicleDelay.html.indexOf("live-bus-row--main") <
        lineVehicleDelay.html.indexOf("live-bus-delay"),
    "numer wozu i opóźnienie stoją w głównym rzędzie za linią",
  );
  assert.doesNotMatch(lineVehicleDelay.html, /live-bus-row--status/);
  // Wyłączony kierunek znika z pigułki (i nie dokłada rzędu), ale zostaje
  // w dymku markera; przełączenie kierunku odświeża szablon ikony.
  const hiddenDirection = buildBusMarker(
    { ...bus, headsign: "Kozice" },
    { kursowka: false, vehicleNumber: false, showDirection: false },
    false,
  );
  assert.equal(hiddenDirection.labelRows, 1);
  assert.doesNotMatch(hiddenDirection.html, /live-bus-row--direction|>Kozice</);
  assert.match(hiddenDirection.tooltip, /Kierunek<\/span><span class="bus-tooltip-value">Kozice/);
  assert.notEqual(hiddenDirection.templateKey, headsignRow.templateKey);
  // Bardzo długi kierunek (>25 znaków) przewija się zamiast być przycięty:
  // dwie kopie na torze marquee, druga tylko dla zapętlenia animacji.
  const longDirectionText = "Wałbrzych, Piaskowa Góra – pętla";
  assert.ok(longDirectionText.length > 25);
  const longDirection = buildBusMarker(
    { ...bus, headsign: null },
    { kursowka: false, vehicleNumber: false, destination: longDirectionText },
    false,
  );
  assert.equal(longDirection.labelRows, 2, "główny rząd z opóźnieniem + przewijany kierunek");
  assert.match(longDirection.html, /live-bus-row--marquee/);
  assert.match(longDirection.html, /live-bus-marquee-track/);
  assert.equal(
    longDirection.html.split(`>${longDirectionText}<`).length - 1,
    2,
    "długi kierunek występuje dwa razy jako treść spanów: widoczna kopia i kopia zapętlenia",
  );
  assert.doesNotMatch(longDirection.html, /live-bus-direction-text/);
  // Zmiana kierunku odświeża szablon ikony (MapView podmienia wtedy też wysokość).
  assert.notEqual(
    threeRows.templateKey,
    buildBusMarker(
      { ...bus, routeName: "15", kursowka: "15/01", vehicleId: "340", headsign: "Kozice" },
      { kursowka: true, vehicleNumber: true, speed: true, destination: "Kozice" },
      false,
    ).templateKey,
  );
  // CSS układa etykietę w kolumnie rzędów, zmniejsza kierunek do całej
  // widoczności i przewija tylko bardzo długie nazwy (marquee).
  const markerCss = readFileSync("src/app/globals.css", "utf8");
  assert.match(markerCss, /\.live-bus-label\s*\{[^}]*flex-direction:\s*column/);
  assert.match(
    markerCss,
    /\.live-bus-label\s*\{[^}]*align-items:\s*center/,
    "rzędy etykiety są wyśrodkowane względem siebie",
  );
  assert.match(markerCss, /\.live-bus-row--direction\s*\{[^}]*font-size:\s*calc\(9px/);
  assert.doesNotMatch(
    markerCss,
    /\.live-bus-row--direction\s*\{[^}]*text-overflow:\s*ellipsis/,
    "kierunek nie jest przycinany wielokropkiem",
  );
  assert.match(
    markerCss,
    /\.live-bus-row--marquee\s*\{[^}]*justify-content:\s*flex-start/,
    "tor marquee startuje od lewej krawędzi, nie jest centrujący (inaczej pętla skacze)",
  );
  assert.match(markerCss, /@keyframes live-bus-marquee/);
  assert.match(markerCss, /\.live-bus-marquee-track\s*\{[^}]*animation:/);
  assert.match(markerCss, /translateX\(-50%\)/);
  assert.match(noLine.html, /class="live-bus-line">—</);
  assert.notEqual(
    a.templateKey,
    buildBusMarker({ ...bus, bearing: 90, delaySeconds: 300 }, options, false).templateKey,
    "zmiana koloru opóźnienia odświeża ikonę",
  );
  assert.notEqual(
    a.templateKey,
    buildBusMarker({ ...bus, bearing: null, delaySeconds: 30 }, options, false).templateKey,
  );
}
const snapshot = {
  vehicles: [bus],
  traffic: { recommendedPeakPercent: 0 },
  source: "test",
} as LiveFleetSnapshot;
const nextSnapshot = {
  ...snapshot,
  vehicles: [{ ...bus, upcomingStops: bus.upcomingStops.slice(1) }],
};
assert.notEqual(
  computeFleetSignature(snapshot),
  computeFleetSignature(nextSnapshot),
  "sam postęp przystanku wywołuje aktualizację floty",
);

const estimatedBus = {
  ...bus,
  delayKnown: false,
  gpsDutyEstimate: {
    code: "18/04",
    tripId: "388_13958",
    dayStartMs: 1,
    destination: "Lubiechów",
    matchedStops: 8,
    latestMs: 2,
  },
};
assert.notEqual(
  computeFleetSignature(snapshot),
  computeFleetSignature({ ...snapshot, vehicles: [estimatedBus] }),
);
assert.equal(
  isSameFleetVehicles([bus], [estimatedBus]),
  false,
  "dopasowanie musi odświeżyć widok nawet bez ruchu GPS",
);
assert.equal(
  isSameFleetVehicles([{ ...bus, delayKnown: false }], [{ ...bus, delayKnown: true }]),
  false,
);

// 1. Trasa do narysowania powstaje bez pytania kalendarza o dzień obsługi.
const overlay = await getVehicleRouteOverlay(bus);
assert.ok(overlay, "bez trasy klik w autobus nie pokazuje nic na mapie");
assert.match(overlay.title, /Trasa linii 9/);
assert.equal(overlay.stops.length, 3);
assert.deepEqual(
  overlay.stops.map((stop) => stop.sequence),
  [1, 2, 3],
);
assert.equal(overlay.liveSequenceOffset, 0);
const zeroBased = {
  ...bus,
  upcomingStops: bus.upcomingStops.map((stop) => ({ ...stop, sequence: stop.sequence - 1 })),
};
const shiftedOverlay = await getVehicleRouteOverlay(zeroBased);
assert.ok(shiftedOverlay);
assert.equal(
  shiftedOverlay.liveSequenceOffset,
  1,
  "numeracja GPS od zera jest przesunięta względem GTFS",
);
const shiftedRun = await getVehicleTripStops(zeroBased);
assert.deepEqual(
  shiftedRun.stops.map((stop) => stop.passed),
  [true, false, false],
);
assert.ok(overlay.polylines.length > 0, "trasa musi mieć co najmniej jedną polilinię");
assert.ok(
  overlay.polylines.some((line) => line.length >= 2),
  "polilinia musi mieć ≥ 2 punkty",
);
assert.ok(
  overlay.polylines[0].every(
    ([lat, lon]) => Math.abs(lat - 50.79) < 1 && Math.abs(lon - 16.29) < 1,
  ),
  "punkty trasy są w rejonie Wałbrzycha",
);

// 2. Dlaczego nie używamy podglądu kursu: bez obsługi w danym dniu zwraca null.
assert.equal(
  await getCoursePreview("t-bus", "20261120"),
  null,
  "podgląd kursu wymaga aktywnej obsługi dnia — dlatego trasa autobusu idzie inną drogą",
);

// 3. Ta sama trasa jest podstawą listy przystanków w karcie — oba widoki są spójne.
const run = await getVehicleTripStops(bus);
assert.equal(run.complete, true);
assert.deepEqual(
  run.stops.map((stop) => [stop.name, stop.passed]),
  [
    ["Wałbrzych Rynek", true],
    ["Piaskowa Góra", false],
    ["Kozice", false],
  ],
);

// 4. Klik w ten sam autobus zamyka kartę, w inny — otwiera i rysuje trasę.
assert.equal(liveBusTap(null, "1234"), "select");
assert.equal(liveBusTap("1234", "1234"), "close");
assert.equal(liveBusTap("1234", "5678"), "select");

// 5. Pojazd bez dopasowania nie dostaje wymyślonej trasy.
const unknown = { ...bus, tripId: null, routeName: "77", headsign: "Nigdzie", upcomingStops: [] };
assert.equal(await getVehicleRouteOverlay(unknown), null);

// 6. Gdy GPS podaje tripId, trasa powstaje nawet bez dopasowania po godzinie.
const byTripId = { ...bus, tripId: "t-bus", routeName: "77", upcomingStops: [] };
const direct = await getVehicleRouteOverlay(byTripId);
assert.ok(direct, "tripId z GPS wystarcza do narysowania trasy");
assert.equal(direct.stops.length, 3);

console.log("OK: klik w autobus daje kurs i polilinię do narysowania na mapie");
