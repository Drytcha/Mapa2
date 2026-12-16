/**
 * Testy planera podróży (`journeyPlannerCore`) na syntetycznym GTFS.
 *
 * Ten moduł nigdy nie miał testów, a odpowiada za najbardziej złożoną logikę
 * w aplikacji: RAPTOR, przesiadki, opóźnienia GPS i weryfikację dojścia
 * pieszego. Testy działają bez sieci — marszruty piesze podaje stub `fetch`.
 */
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import { parseArchiveBytesDirect } from "../src/lib/engine/gtfsArchiveParser";
import { planJourneysFromBase } from "../src/lib/journeyPlannerCore";
import type { LiveBusVehicle } from "../src/lib/types";

// ── Stub sieci (OSRM foot) ────────────────────────────────────────────────
// Odległość w linii prostej × 111 km/stopień — bez sieci, deterministycznie.
let fetchCalls = 0;
let fetchShouldFail = false;
const fetchLog: string[] = [];

globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  fetchLog.push(url);
  fetchCalls += 1;
  if (fetchShouldFail) return new Response("nope", { status: 500 });
  const match = /foot\/([\d.-]+),([\d.-]+);([\d.-]+),([\d.-]+)/.exec(url);
  if (!match) return new Response("bad", { status: 400 });
  const [lon1, lat1, lon2, lat2] = match.slice(1).map(Number);
  const meters = Math.max(1, Math.round(Math.hypot(lon2 - lon1, lat2 - lat1) * 111_000));
  return Response.json({
    code: "Ok",
    routes: [
      {
        distance: meters,
        duration: Math.max(1, Math.ceil(meters / 1.3)),
        geometry: {
          type: "LineString",
          coordinates: [
            [lon1, lat1],
            [(lon1 + lon2) / 2, (lat1 + lat2) / 2],
            [lon2, lat2],
          ],
        },
      },
    ],
    waypoints: [{ distance: 1 }, { distance: 1 }],
  });
}) as typeof fetch;

// ── Budowa archiwum GTFS ──────────────────────────────────────────────────
interface FeedSpec {
  routes: Array<{ id: string; short: string; color?: string }>;
  stops: Array<{ id: string; name: string; lat: number; lon: number }>;
  trips: Array<{
    id: string;
    route: string;
    headsign: string;
    stops: Array<[string, string]>; // [stopId, "HH:MM:SS"]
  }>;
  /** Dodatkowe kolumny `calendar.txt`; domyślnie codziennie. */
  serviceId?: string;
  /** Dni kursowania w `calendar_dates.txt` (YYYYMMDD); domyślnie 1 grudnia. */
  serviceDates?: string[];
}

function buildFeed(spec: FeedSpec): Uint8Array {
  const serviceId = spec.serviceId ?? "daily";
  const files: Record<string, string> = {
    "feed_info.txt":
      "feed_publisher_name,feed_publisher_url,feed_lang,feed_start_date,feed_end_date\n" +
      "Test,https://example.com,pl,20260101,20261231\n",
    "agency.txt":
      "agency_id,agency_name,agency_url,agency_timezone\n" +
      "MZUK,MZUK,https://example.com,Europe/Warsaw\n",
    "routes.txt":
      "route_id,route_short_name,route_long_name,route_type,route_color\n" +
      spec.routes
        .map((r) => `${r.id},${r.short},Linia ${r.short},3,${r.color ?? "7c44a9"}`)
        .join("\n") +
      "\n",
    "stops.txt":
      "stop_id,stop_name,stop_lat,stop_lon\n" +
      spec.stops
        .map((s) => `${s.id},${s.name},${s.lat.toFixed(5)},${s.lon.toFixed(5)}`)
        .join("\n") +
      "\n",
    "trips.txt":
      "route_id,service_id,trip_id,trip_headsign\n" +
      spec.trips.map((t) => `${t.route},${serviceId},${t.id},${t.headsign}`).join("\n") +
      "\n",
    "calendar_dates.txt":
      "service_id,date,exception_type\n" +
      (spec.serviceDates ?? ["20261201"]).map((date) => `${serviceId},${date},1`).join("\n") +
      "\n",
    "stop_times.txt":
      "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n" +
      spec.trips
        .flatMap((t) =>
          t.stops.map(([stopId, time], i) => `${t.id},${time},${time},${stopId},${i + 1}`),
        )
        .join("\n") +
      "\n",
  };
  return zipSync(
    Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])),
    { level: 0 },
  );
}

/** Poniedziałek 1 grudnia 2026, godziny podane w czasie warszawskim. */
const at = (hhmm: string) => Date.parse(`2026-12-01T${hhmm}:00+01:00`);

async function plan(
  zip: Uint8Array,
  options: {
    origin: [number, number];
    destination: [number, number];
    depart?: string;
    liveBuses?: LiveBusVehicle[];
    signal?: AbortSignal;
  },
) {
  const base = await parseArchiveBytesDirect(zip, "test", {
    cooperative: false,
    nowMs: at("06:00"),
  });
  return planJourneysFromBase(base, {
    origin: { lat: options.origin[0], lon: options.origin[1], label: "Start" },
    destination: { lat: options.destination[0], lon: options.destination[1], label: "Meta" },
    nowMs: at(options.depart ?? "07:50"),
    departMs: at(options.depart ?? "07:50"),
    liveBuses: options.liveBuses ?? [],
    signal: options.signal,
  });
}

// Trasa prosta: 7 z A do B, cel 1,2 km za przystankiem B (dalej pieszo niż busem).
const simpleFeed = buildFeed({
  routes: [{ id: "r7", short: "7" }],
  stops: [
    { id: "a", name: "Przystanek A", lat: 50.77, lon: 16.28 },
    { id: "b", name: "Przystanek B", lat: 50.78, lon: 16.29 },
  ],
  trips: [
    {
      id: "t7",
      route: "r7",
      headsign: "Do B",
      stops: [
        ["a", "08:20:00"],
        ["b", "08:30:00"],
      ],
    },
  ],
});

// ── 1. Podróż bez przesiadki ──────────────────────────────────────────────
{
  const result = await plan(simpleFeed, {
    origin: [50.7703, 16.2803],
    destination: [50.79, 16.3],
  });
  assert.equal(result.journeys.length >= 1, true, "planer znajduje połączenie A → B");
  const journey = result.journeys[0];
  assert.equal(journey.transfers, 0, "jedna linia = zero przesiadek");
  assert.deepEqual(
    journey.legs.map((leg) => leg.kind),
    ["walk", "bus", "walk"],
    "podróż składa się z dojścia, jazdy i dojścia do celu",
  );
  const bus = journey.legs.find((leg) => leg.kind === "bus")!;
  assert.equal(bus.kind === "bus" && bus.routeShort, "7");
  assert.equal(
    bus.kind === "bus" && bus.headsign,
    "Przystanek B",
    "kierunek to ostatni przystanek kursu",
  );
  // 08:20 + 30 s buforu wsiadania; start 07:50 + pieszo
  assert.equal(
    bus.kind === "bus" && bus.scheduledDepartMs,
    at("08:20"),
    "wsiadanie o rozkładowej godzinie",
  );
  assert.equal(journey.departMs <= bus.departMs, true, "podróż startuje nie później niż autobus");
  assert.equal(
    journey.arriveMs >= bus.arriveMs,
    true,
    "podróż kończy się nie wcześniej niż autobus",
  );
  assert.equal(
    bus.kind === "bus" && bus.path.length >= 2,
    true,
    "jazda ma geometrię do rysowania (przy braku shapes.txt wystarczą przystanki)",
  );
  assert.equal(result.note, null, "bez uwag, gdy połączenie istnieje");
  assert.deepEqual(
    { ...result.nearestAccess },
    { id: "a", name: "Przystanek A", meters: result.nearestAccess!.meters },
  );
  assert.ok(result.nearestAccess!.meters < 60, "najbliższy przystanek to ten przy starcie");
}

// ── 2. Wyszukiwanie po ostatnim kursie ────────────────────────────────────
{
  // Jedyny kurs odjeżdża 08:20; szukamy od 08:25, więc w oknie 4 h nic nie ma.
  const tooLate = await plan(simpleFeed, {
    origin: [50.7703, 16.2803],
    destination: [50.79, 16.3],
    depart: "08:25",
  });
  assert.equal(tooLate.journeys.length, 0, "po ostatnim kursie nie ma połączenia");
  assert.match(
    tooLate.note ?? "",
    /nie ma połączenia do celu/,
    "komunikat mówi wprost, że nie ma połączenia w podanym czasie",
  );
  assert.equal(tooLate.searchedFromMs, at("08:25"), "plan wie, od kiedy szukał");
}

// ── 3. Przesiadka między liniami ──────────────────────────────────────────
// 7: A → X, 8: B → C. X i B leżą 5 m od siebie (wspólny węzeł przesiadkowy).
const transferFeed = buildFeed({
  routes: [
    { id: "r7", short: "7" },
    { id: "r8", short: "8", color: "d94b1f" },
  ],
  stops: [
    { id: "a", name: "Start A", lat: 50.77, lon: 16.28 },
    { id: "x", name: "Wspólny X", lat: 50.78, lon: 16.29 },
    { id: "b", name: "Przesiadka B", lat: 50.78005, lon: 16.29005 },
    { id: "c", name: "Cel C", lat: 50.79, lon: 16.3 },
  ],
  trips: [
    {
      id: "t7",
      route: "r7",
      headsign: "Do X",
      stops: [
        ["a", "08:00:00"],
        ["x", "08:05:00"],
      ],
    },
    {
      id: "t8",
      route: "r8",
      headsign: "Do C",
      stops: [
        ["b", "08:08:00"],
        ["c", "08:15:00"],
      ],
    },
  ],
});

{
  const result = await plan(transferFeed, {
    origin: [50.7703, 16.2803],
    destination: [50.7897, 16.2997],
  });
  const withTransfer = result.journeys.find((j) => j.transfers === 1);
  assert.ok(withTransfer, "planer proponuje połączenie z przesiadką");
  assert.deepEqual(
    withTransfer.legs.map((leg) =>
      leg.kind === "walk" ? `walk-${leg.role}` : `bus-${leg.routeShort}`,
    ),
    ["walk-access", "bus-7", "walk-transfer", "bus-8", "walk-egress"],
    "przesiadka to dojście piesze między przystankami, nie magiczna zmiana kursu",
  );
  const busLegs = withTransfer.legs.filter((leg) => leg.kind === "bus");
  assert.deepEqual(
    busLegs.map((leg) => leg.kind === "bus" && leg.routeShort),
    ["7", "8"],
  );
  const [first, second] = busLegs as Array<Extract<(typeof busLegs)[number], { kind: "bus" }>>;
  assert.equal(
    second.departMs - first.arriveMs >= 0,
    true,
    "na przesiadkę zostaje nieujemny czas (bufor przesiadkowy)",
  );
  assert.equal(withTransfer.accessStop.id, "a", "dojście prowadzi do właściwego przystanku");
  assert.equal(
    result.journeys.some((j) => j.transfers === 0),
    true,
    "planer pokazuje też wariant bez przesiadki (dłużej pieszo)",
  );
}

// ── 4. Opóźnienie z GPS przesuwa kurs ─────────────────────────────────────
{
  const base = await parseArchiveBytesDirect(simpleFeed, "test", {
    cooperative: false,
    nowMs: at("06:00"),
  });
  // Kurs t7 ma odjechać 08:20. Symulujemy 5 minut opóźnienia pojazdu na trasie.
  const live: LiveBusVehicle = {
    vehicleId: "W1",
    model: null,
    operatorKey: "mzuk",
    operatorName: "MZUK",
    operatorSource: "auto",
    routeName: "7",
    routeColor: "#7c44a9",
    brigade: "01",
    kursowka: "",
    tripId: "t7",
    lat: 50.7701,
    lon: 16.2801,
    bearing: 0,
    delaySeconds: 300,
    speedKmh: 30,
    headsign: "Do B",
    timestamp: at("07:40"),
    upcomingStops: [],
  };
  const livePlan = await planJourneysFromBase(base, {
    origin: { lat: 50.7703, lon: 16.2803, label: "Start" },
    destination: { lat: 50.79, lon: 16.3, label: "Meta" },
    nowMs: at("07:50"),
    departMs: at("07:50"),
    liveBuses: [live],
  });
  const bus = livePlan.journeys[0]?.legs.find((leg) => leg.kind === "bus");
  assert.ok(bus && bus.kind === "bus", "kurs z GPS trafia do planu");
  assert.equal(
    bus.departMs - bus.scheduledDepartMs,
    300_000,
    "opóźnienie GPS przesuwa realny odjazd o 5 minut",
  );
  assert.equal(bus.delaySeconds, 300, "plan raportuje opóźnienie do UI");
  assert.equal(bus.live?.vehicleId, "W1", "plan wie, którym pojazdem jedziemy");
  assert.equal(
    bus.scheduledDepartMs,
    at("08:20"),
    "rozkładowa godzina zostaje nietknięta (baza do porównania w UI)",
  );
}

// ── 4b. Inny dzień niż dziś: GPS nie może psuć rozkładu ──────────────────
{
  // Wybranie przyszłego dnia w planerze przestawia `tt.dayStartMs` na północ
  // *tego* dnia. Żywe opóźnienia GPS są liczone względem dziś — gdyby trafiły
  // do planu na inny dzień, dopasowanie kursów po godzinie startu rozjechałoby
  // się i autobus „zjechałby” z trasy. Plan na inny dzień to czysty GTFS.
  const twoDayFeed = buildFeed({
    routes: [{ id: "r7", short: "7" }],
    stops: [
      { id: "a", name: "Przystanek A", lat: 50.77, lon: 16.28 },
      { id: "b", name: "Przystanek B", lat: 50.78, lon: 16.29 },
    ],
    trips: [
      {
        id: "t7",
        route: "r7",
        headsign: "Do B",
        stops: [
          ["a", "08:20:00"],
          ["b", "08:30:00"],
        ],
      },
    ],
    serviceDates: ["20261201", "20261202"],
  });
  const base = await parseArchiveBytesDirect(twoDayFeed, "test", {
    cooperative: false,
    nowMs: Date.parse("2026-12-01T06:00:00+01:00"),
  });
  const live: LiveBusVehicle = {
    vehicleId: "W1",
    model: null,
    operatorKey: "mzuk",
    operatorName: "MZUK",
    operatorSource: "auto",
    routeName: "7",
    routeColor: "#7c44a9",
    brigade: "01",
    kursowka: "",
    tripId: "t7",
    lat: 50.7701,
    lon: 16.2801,
    bearing: 0,
    delaySeconds: 900,
    speedKmh: 30,
    headsign: "Do B",
    timestamp: at("07:40"),
    upcomingStops: [],
  };
  const options = {
    origin: { lat: 50.7703, lon: 16.2803, label: "Start" },
    destination: { lat: 50.79, lon: 16.3, label: "Meta" },
    liveBuses: [live],
  } as const;

  // Dziś jest 1 grudnia 07:50, ale podróżny wybiera 2 grudnia 07:50.
  // `nowMs` (zegar aplikacji) zostaje na dziś — tak samo robi `planJourneys`.
  const nextDay = await planJourneysFromBase(base, {
    ...options,
    nowMs: at("07:50"),
    departMs: Date.parse("2026-12-02T07:50:00+01:00"),
  });
  const busLeg = nextDay.journeys
    .flatMap((journey) => journey.legs)
    .find((leg) => leg.kind === "bus");
  assert.ok(busLeg && busLeg.kind === "bus", "na kolejny dzień też da się zaplanować kurs");
  assert.equal(
    busLeg.live,
    null,
    "plan na inny dzień nie dopina GPS z dnia dzisiejszego (opóźnienie 15 min)",
  );
  assert.equal(
    busLeg.departMs,
    busLeg.scheduledDepartMs,
    "odjazd w innym dniu jest rozkładowy, bez opóźnienia z dzisiejszego GPS",
  );

  // Kontrola: tego samego dnia GPS ma prawo przesunąć odjazd.
  const sameDay = await planJourneysFromBase(base, {
    ...options,
    nowMs: at("07:50"),
    departMs: at("07:50"),
  });
  const sameDayLeg = sameDay.journeys
    .flatMap((journey) => journey.legs)
    .find((leg) => leg.kind === "bus");
  assert.ok(sameDayLeg && sameDayLeg.kind === "bus");
  assert.equal(
    sameDayLeg.departMs - sameDayLeg.scheduledDepartMs,
    900_000,
    "dzisiaj opóźnienie GPS nadal przesuwa realny odjazd",
  );
}

// ── 5. Anulowanie sygnałem AbortSignal ────────────────────────────────────
{
  const controller = new AbortController();
  controller.abort(new Error("użytkownik anulował"));
  await assert.rejects(
    () =>
      plan(simpleFeed, {
        origin: [50.7703, 16.2803],
        destination: [50.79, 16.3],
        signal: controller.signal,
      }),
    /anulował/,
    "anulowane wyszukiwanie przerywa pracę zamiast zwracać śmieci",
  );
}

// ── 6. Awaria routera pieszego = jawny błąd, nie zmyślona trasa ───────────
{
  // Świadoma decyzja produktu (src/lib/walkingRouter.ts): gdy router pieszy
  // nie odpowiada, planer rzuca błąd z podpowiedzią zamiast rysować linię
  // prostą przez teren. UI (TripPlannerPanel) pokazuje `error.message`.
  fetchShouldFail = true;
  try {
    await assert.rejects(
      () =>
        plan(simpleFeed, {
          origin: [50.7704, 16.2804],
          destination: [50.7901, 16.3001],
        }),
      (error: Error) => {
        assert.match(
          error.message,
          /Nie udało się sprawdzić dojść po drogach i ścieżkach/,
          "komunikat mówi, co się nie udało",
        );
        assert.match(
          error.message,
          /Nie zastępujemy ich odcinkiem w linii prostej/,
          "komunikat wyjaśnia, dlaczego nie ma planu zastępczego",
        );
        assert.match(error.message, /Spróbuj ponownie/, "komunikat mówi, co zrobić");
        return true;
      },
    );
  } finally {
    fetchShouldFail = false;
  }
}

// ── 7. Start poza zasięgiem przystanków ───────────────────────────────────
{
  const result = await plan(simpleFeed, {
    origin: [50.9, 16.5],
    destination: [50.79, 16.3],
  });
  assert.equal(result.journeys.length, 0);
  assert.match(
    result.note ?? "",
    /W zasięgu spaceru \(1,6 km\) od punktu startowego/,
    "poza zasięgiem spaceru komunikat mówi o zasięgu 1,6 km",
  );
  assert.equal(result.nearestAccess, null);
}

// ── 8. Dzień bez rozkładu ─────────────────────────────────────────────────
{
  const base = await parseArchiveBytesDirect(simpleFeed, "test", {
    cooperative: false,
    nowMs: at("06:00"),
  });
  const result = await planJourneysFromBase(base, {
    origin: { lat: 50.7703, lon: 16.2803, label: "Start" },
    destination: { lat: 50.79, lon: 16.3, label: "Meta" },
    // 2 grudnia nie ma wpisu w calendar_dates.txt.
    nowMs: Date.parse("2026-12-02T07:50:00+01:00"),
    departMs: Date.parse("2026-12-02T07:50:00+01:00"),
    liveBuses: [],
  });
  assert.equal(result.journeys.length, 0);
  assert.equal(
    result.note,
    "Brak rozkładu jazdy na ten dzień w danych GTFS.",
    "brak kalendarza na dany dzień to osobny, zrozumiały komunikat",
  );
}

// ── 9. Cache marszrut pieszych ────────────────────────────────────────────
{
  // Dwa identyczne zapytania w jednej sesji nie mogą dublować requestów do OSRM.
  const base = await parseArchiveBytesDirect(simpleFeed, "test", {
    cooperative: false,
    nowMs: at("06:00"),
  });
  const request = () =>
    planJourneysFromBase(base, {
      origin: { lat: 50.7703, lon: 16.2803, label: "Start" },
      destination: { lat: 50.79, lon: 16.3, label: "Meta" },
      nowMs: at("07:50"),
      departMs: at("07:50"),
      liveBuses: [],
    });
  fetchCalls = 0;
  await request();
  const afterFirst = fetchCalls;
  await request();
  assert.equal(
    fetchCalls,
    afterFirst,
    "drugie identyczne wyszukiwanie korzysta z cache zamiast pytać OSRM ponownie",
  );
}

// ── 10. Plan nie mutuje wejścia ───────────────────────────────────────────
{
  const base = await parseArchiveBytesDirect(simpleFeed, "test", {
    cooperative: false,
    nowMs: at("06:00"),
  });
  const before = JSON.stringify({
    stops: base.stops.length,
    trips: base.rawTrips.map((t) => t.rawTripId),
    times: [...base.rawStopTimesByTrip.values()].map((rows) => rows.length),
  });
  await planJourneysFromBase(base, {
    origin: { lat: 50.7703, lon: 16.2803, label: "Start" },
    destination: { lat: 50.79, lon: 16.3, label: "Meta" },
    nowMs: at("07:50"),
    departMs: at("07:50"),
    liveBuses: [],
  });
  const after = JSON.stringify({
    stops: base.stops.length,
    trips: base.rawTrips.map((t) => t.rawTripId),
    times: [...base.rawStopTimesByTrip.values()].map((rows) => rows.length),
  });
  assert.equal(after, before, "planer czyta bazę GTFS, ale jej nie modyfikuje");
}

// ── 11. Geometria i numeracja przystanków kursu ───────────────────────────
{
  const result = await plan(simpleFeed, {
    origin: [50.7703, 16.2803],
    destination: [50.79, 16.3],
  });
  const bus = result.journeys[0].legs.find((leg) => leg.kind === "bus")!;
  assert.ok(bus.kind === "bus");
  assert.deepEqual(
    bus.stops.map((stop) => stop.id),
    ["a", "b"],
    "lista przystanków kursu jest kompletna i w kolejności",
  );
  assert.equal(
    bus.stops.every((stop) => Number.isFinite(stop.atMs)),
    true,
    "każdy przystanek ma czas przejazdu (dla podglądu kursu)",
  );
  assert.equal(bus.stops[0].atMs, bus.departMs, "pierwszy przystanek = godzina odjazdu");
  assert.equal(bus.stops.at(-1)!.atMs, bus.arriveMs, "ostatni przystanek = godzina przyjazdu");
  assert.equal(
    bus.path.every(([lat, lon]) => Math.abs(lat) <= 90 && Math.abs(lon) <= 180),
    true,
    "geometria trasy ma poprawne współrzędne",
  );
}

// ── 12. Godziny po północy należą do poprzedniego dnia służby ─────────────
{
  const nightFeed = buildFeed({
    routes: [{ id: "r9", short: "9" }],
    stops: [
      { id: "n1", name: "Nocny 1", lat: 50.77, lon: 16.28 },
      { id: "n2", name: "Nocny 2", lat: 50.78, lon: 16.29 },
    ],
    // 24:10 = 00:10 następnego dnia; kurs ma service_id z 1 grudnia.
    trips: [
      {
        id: "t9",
        route: "r9",
        headsign: "Nocny",
        stops: [
          ["n1", "24:10:00"],
          ["n2", "24:20:00"],
        ],
      },
    ],
  });
  const result = await plan(nightFeed, {
    origin: [50.7703, 16.2803],
    destination: [50.79, 16.3],
    depart: "23:55",
  });
  assert.equal(result.journeys.length >= 1, true, "kurs po północy jest widoczny przed północą");
  const bus = result.journeys[0].legs.find((leg) => leg.kind === "bus");
  assert.ok(bus && bus.kind === "bus");
  // 24:10 z dnia służby 1 grudnia = 2 grudnia, 00:10 czasu warszawskiego.
  const nextDay = Date.parse("2026-12-02T00:10:00+01:00");
  assert.equal(
    bus.scheduledDepartMs,
    nextDay,
    "godzina 24:10 jest liczona jako 00:10 następnego dnia",
  );
  assert.equal(
    new Date(bus.scheduledDepartMs).toLocaleString("pl-PL", {
      timeZone: "Europe/Warsaw",
      hour: "2-digit",
      minute: "2-digit",
      day: "2-digit",
      month: "2-digit",
    }),
    "02.12, 00:10",
    "użytkownik widzi datę i godzinę po północy, nie 24:10",
  );
  assert.equal(
    bus.scheduledDepartMs > at("23:55"),
    true,
    "odjazd po północy jest późniejszy niż moment wyszukiwania",
  );
  assert.equal(
    bus.scheduledDepartMs - at("23:55") < 60 * 60 * 1000,
    true,
    "różnica to ok. 15 minut, nie doba",
  );
}

assert.equal(
  fetchLog.every((url) => url.startsWith("https://routing.openstreetmap.de/routed-foot/")),
  true,
  "planer pyta wyłącznie router pieszy OSRM",
);

console.log("OK: planer podróży (RAPTOR, przesiadki, GPS, anulowanie, cache)");
