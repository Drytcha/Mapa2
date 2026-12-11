/**
 * Strażnik zbieracza dla linii 30 — „nadal nie zapisuje opóźnień na przystankach”.
 *
 * Stan produkcji, który to wywołał (12/2026):
 *  - `/api/history/health`: linia 30 ma 728 pozycji GPS w 24 h i **0** zdarzeń
 *    na przystankach (`missingStopEvents: true`), każda inna linia ma ich setki;
 *  - `rawJson` woza #24: `upcomingStops: []`, `headsign: null`, `tripId: null`,
 *    `delay: 0` — źródło nie podaje ani kursu, ani przystanków.
 *
 * Zbieracz wymagał `upcomingStops[0].sequence`, więc takie wozy wypadały z próbek
 * w całości. Test pilnuje obu części naprawy:
 *  1. `estimateLineSchedule` potrafi wyprowadzić kolejność i plan z geometrii
 *     linii (bez rozkładu i bez zgadywania kierunku w drugą stronę),
 *  2. `storeStopVisits` zapisuje dla takiego woza przejazdy przystanków,
 *     z planem i opóźnieniem, oznaczając kurs jako szacowany.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { FEED_STOPS_URL, ensureFeedStops, storeStopVisits } from "../worker/index";
import {
  NEAR_STOP_M,
  detectStopVisit,
  estimateLineSchedule,
  lineStops,
} from "../worker/stopPassages";
import { distanceCoords } from "../src/lib/core/spatial";
import { foldStopKey } from "../src/lib/core/text";

const ROOT = path.resolve(import.meta.dirname, "..");
const workerSource = readFileSync(path.join(ROOT, "worker/index.ts"), "utf8");

// ── 1. Przystanki linii 30 ze źródła (tak jak w produkcji) ──────────────────
// Trasa Wałbrzych (płd.-wsch.) → Świebodzice (płn.-zach.), 5 przystanków.
const stopNames = [
  ["Konopnickej, końcowy", 16.2847, 50.7845],
  ["Wieniawskiego - Podwale", 16.2793, 50.7877],
  ["Solicka - Szczawno Zdr.", 16.2585, 50.7996],
  ["Szczawno-Zdrój - Dworzec", 16.2507, 50.8043],
  ["Świebodzice - Dworzec PKP", 16.3203, 50.8597],
] as const;

const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  if (String(input) === FEED_STOPS_URL) {
    return Response.json({
      // Format api6-open: [id, miasto, nazwa, "", [lon, lat], [linie...], ...]
      stops: stopNames.map(([name, lon, lat], index) => [
        index + 1,
        "Wałbrzych",
        name,
        "",
        [lon, lat],
        ["30"],
      ]),
    });
  }
  throw new Error(`test nie powinien wołać ${String(input)}`);
}) as typeof fetch;

try {
  await ensureFeedStops();
} finally {
  globalThis.fetch = originalFetch;
}

// ── 2. Plan z geometrii: kolejność wzdłuż trasy i rosnące czasy ─────────────
/*
 * Punkt startowy leży na trasie linii 30 (południowy koniec, Świebodzice).
 * Plan ma iść na północ, w stronę Wałbrzycha — a nie „w którąkolwiek”: przystanki
 * linii 30 leżą w dwóch miastach, więc rzutowanie ich na oś bez kontroli pasa
 * trasy wciąga przystanki drugiego kierunku (ten błąd złapano tutaj).
 */
const startTimeMs = 1_796_960_000_000;
const onLine = lineStops("30").find((stop) => stop.name === "Wałbrzyska - końcowy");
assert.ok(onLine, "baza przystanków zna linię 30");
const schedule = estimateLineSchedule("30", onLine!, startTimeMs, startTimeMs + 45 * 60_000);
assert.ok(schedule && schedule.length >= 4, "plan da się policzyć z geometrii linii");
const names = schedule!.map((entry) => entry.name);
assert.ok(
  // Ten sam słupek bywa opisany dwiema nazwami („szpital” i „końcowy”) — liczy
  // się miejsce, nie etykieta.
  distanceCoords(schedule![0].lat, schedule![0].lon, onLine!.lat, onLine!.lon) < 60,
  "plan zaczyna się tam, gdzie stoi wóz",
);
assert.ok(
  !names.includes("Mieszka I - Bolesława Krzywoustego"),
  "plan nie zawiera przystanków z drugiego kierunku (Wałbrzych północ)",
);
for (let i = 1; i < schedule!.length; i += 1) {
  const previous = schedule![i - 1].scheduledMs!;
  const current = schedule![i].scheduledMs!;
  assert.ok(current >= previous, "czasy planu nie maleją wzdłuż trasy");
  assert.ok(
    current - previous <= 20 * 60_000,
    "między kolejnymi przystankami nie ma pustki (dziura w planie)",
  );
}
assert.ok(
  schedule!.every((entry) => Number.isFinite(entry.scheduledMs)),
  "każdy przystanek ma plan",
);
// Ten sam przystanek dwa razy w źródle (inna pisownia) to jeden postój.
const keys = names.map((name) => foldStopKey(name));
assert.equal(new Set(keys).size, keys.length, "żaden przystanek nie występuje w planie dwa razy");
// Zbyt krótkie okno obserwacji nie daje planu (nie zmyślamy kursu z 30 sekund).
assert.equal(
  estimateLineSchedule("30", onLine!, startTimeMs, startTimeMs + 30_000),
  null,
  "30 s obserwacji to nie kurs",
);

// ── 3. Zapis przejazdów: wóz bez kursu i bez `upcomingStops` ────────────────
/**
 * Minimalna D1: przechwytuje INSERT-y do `stop_visits` i `vehicle_progress`.
 * `vehicle_progress` jest **stanowa** — bez odczytu poprzedniego stanu detektor
 * nigdy nie zobaczyłby zmiany następnego przystanku i nie zapisał przejazdu.
 */
function recordingDb() {
  const visits: unknown[][] = [];
  const progress = new Map<string, Record<string, unknown>>();
  const plans = new Map<string, string>();
  const runProgress = async (values: unknown[]) => {
    const [
      vehicleId,
      dateId,
      tripId,
      nextSequence,
      nextStopName,
      scheduledMs,
      observedMs,
      lat,
      lon,
    ] = values as [string, string, string, number, string, number, number, number, number];
    progress.set(vehicleId, {
      vehicleId,
      dateId,
      tripId,
      nextSequence,
      nextStopName,
      scheduledMs,
      observedMs,
      lat,
      lon,
      nearSinceMs: null,
    });
  };
  const db = {
    prepare(sql: string) {
      let values: unknown[] = [];
      const statement = {
        bind(...args: unknown[]) {
          values = args;
          return statement;
        },
        async all() {
          if (sql.includes("FROM estimated_trip_plans")) {
            const ids = values as string[];
            return {
              results: ids
                .filter((id) => plans.has(id))
                .map((id) => ({ tripId: id, planJson: plans.get(id) })),
            };
          }
          if (sql.includes("FROM vehicle_progress")) {
            // Bez tego detektor dostaje pusty stan co tick i nie widzi przejazdu.
            const ids = values as string[];
            return { results: ids.map((id) => progress.get(id)).filter(Boolean) as unknown[] };
          }
          return { results: [] as unknown[] };
        },
        async first() {
          if (sql.includes("FROM vehicle_progress")) {
            const [, ...ids] = values as string[];
            for (const id of ids) {
              const row = progress.get(id);
              if (row) return row;
            }
            return null;
          }
          return null;
        },
        async run() {
          if (sql.includes("INSERT INTO vehicle_progress")) await runProgress(values);
          return {};
        },
      };
      // `flushBatches` woła `db.batch([...statements])`, więc przechwytujemy je tutaj.
      return Object.assign(statement, {
        __kind: sql.includes("INSERT INTO stop_visits")
          ? "visit"
          : sql.includes("INSERT INTO vehicle_progress")
            ? "progress"
            : sql.includes("INSERT INTO estimated_trip_plans")
              ? "plan"
              : "other",
        __values: () => values,
      });
    },
    async batch(statements: unknown[]) {
      for (const statement of statements as Array<{ __kind: string; __values: () => unknown[] }>) {
        if (statement.__kind === "visit") visits.push(statement.__values());
        // Stan wozu jest odczytywany przez `first()` w następnym ticku, więc
        // `batch` musi go zapisać dokładnie tak jak D1 (upsert po `vehicle_id`).
        if (statement.__kind === "progress") await runProgress(statement.__values());
        if (statement.__kind === "plan") {
          const [tripId, planJson] = statement.__values() as [string, string];
          if (!plans.has(tripId)) plans.set(tripId, planJson);
        }
      }
      return [];
    },
  };
  // `db.batch` to jedyna droga zapisu (`flushBatches`), `progress` to stan do odczytu.
  return { db, visits, progress, plans };
}

const tick = (offsetMs: number, lat: number, lon: number) => ({
  // Dokładnie kształt z produkcji: brak kursu, brak przystanków, `delay: 0`.
  vehicle: { id: "24", type: "3", agency: "default", model: null },
  routeName: "30",
  brigade: "01",
  location: [lon, lat] as [number, number],
  timestamp: startTimeMs + offsetMs,
  delay: 0,
  headsign: null,
  upcomingStops: [],
});

{
  const { db, visits } = recordingDb();
  const skipped = schedule![2];
  // Tick 1: wóz stoi przy pierwszym przystanku planu → stan „przy przystanku”.
  const first = await storeStopVisits(
    db as never,
    [tick(0, onLine!.lat, onLine!.lon)],
    new Map(),
    "2026-01-01",
  );
  assert.equal(first, 0, "pierwszy tick tylko zapisuje stan, nie tworzy przejazdu");

  // Tick 2: wóz jest już przy trzecim przystanku planu — pierwszy został minięty.
  const second = await storeStopVisits(
    db as never,
    [tick(skipped.scheduledMs! - startTimeMs, skipped.lat, skipped.lon)],
    new Map(),
    "2026-01-01",
  );
  assert.ok(second >= 1, "woz bez kursu i bez `upcomingStops` tez daje przejazd przystanku");
  const visit = visits[0];
  assert.ok(visit, "przejazd trafil do `stop_visits`");
  // Kolumny INSERT-u: date_id, hour, line, vehicle_id, trip_id, stop_sequence, stop_name, ...
  assert.equal(visit[2], "30", "linia");
  assert.equal(visit[3], "24", "woz");
  assert.match(String(visit[4]), /^estimated:30:/, "kurs oznaczony jako szacowany");
  assert.ok(String(visit[6]).startsWith("Wałbrzyska"), "minięty przystanek to pierwszy z planu");
  assert.ok(Number(visit[7]) > 0, "przejazd ma plan (inaczej opoznienie byloby puste)");
  const delayMinute = visit[14];
  assert.ok(
    delayMinute === null || Number.isFinite(Number(delayMinute)),
    "opoznienie jest liczba albo jawnym brakiem pomiaru",
  );
}

// ── 2b. Trasa-pętla: kierunek z azymutu, nie z „najbliższego początku” ─────
{
  /*
   * Realna trasa linii 30 z `line-route-overrides.json` jest pętlą: wóz w środku
   * trasy stoi 16 m od jej odcinka, ale 10 km od punktu startowego. Wybór trasy
   * po odległości od początku brał zły kierunek i plan zaczynał się w Świebodzicach,
   * a nie tam, gdzie wóz naprawdę był — w pomiarze dawało to opóźnienia „5–11 min”
   * zamiast 1–3 min.
   */
  const onLoop = { lat: 50.85656, lon: 16.33025 };
  const plan = estimateLineSchedule("30", onLoop, 0, 45 * 60_000, 288) ?? [];
  assert.ok(plan.length >= 10, "plan liczy się z prawdziwej trasy (nie z pasa)");
  assert.equal(plan[0].name, "Wolności", "plan zaczyna się tam, gdzie stoi wóz");
  assert.ok(
    !plan.some((entry) => entry.name === "Wrocławska - Wilcza"),
    "plan nie zaczyna się w Świebodzicach (zły kierunek pętli)",
  );
  // Azymut przeciwny (jazda w drugą stronę) daje inny plan — dowód, że jest używany.
  const reverse = estimateLineSchedule("30", onLoop, 0, 45 * 60_000, 108) ?? [];
  assert.notEqual(
    reverse.map((entry) => entry.name).join(">"),
    plan.map((entry) => entry.name).join(">"),
    "azymut zmienia kierunek planu",
  );
}

// ── 2c. Nieruchomy wóz nie tworzy przejazdu kursu szacowanego ──────────────
{
  const parked = detectStopVisit(null, {
    vehicleId: "24",
    line: "30",
    tripId: "estimated:30:1",
    observedMs: startTimeMs,
    lat: 50.85656,
    lon: 16.33025,
    nextSequence: 0,
    nextStopName: "Wolności",
    scheduledMs: startTimeMs,
  });
  assert.ok(parked.progress);
  // Ten sam punkt 2 minuty później, ale plan przesunął numer przystanku.
  const still = detectStopVisit({ ...parked.progress!, nearSinceMs: startTimeMs }, {
    ...parked.progress!,
    nextSequence: 1,
    observedMs: startTimeMs + 120_000,
  } as never);
  assert.equal(still.visit, null, "postój na pętli to nie przejazd przystanku");
}

// ── 3b. Opóźnienie jest liczbą, gdy wóz stoi przy przystanku i odjeżdża ────
{
  const { db, visits, plans } = recordingDb();
  // Kurs zaczyna się tam, gdzie wóz pojawił się po raz pierwszy.
  const first = schedule![1];
  const base = first.scheduledMs! - startTimeMs;
  await storeStopVisits(
    db as never,
    [tick(base + 120_000, first.lat, first.lon)],
    new Map(),
    "2026-01-01",
  );
  // Dwie próbki w tym samym miejscu = postój; dopiero następny przystanek go zamyka.
  await storeStopVisits(
    db as never,
    [tick(base + 180_000, first.lat, first.lon)],
    new Map(),
    "2026-01-01",
  );
  const ownPlan = JSON.parse([...plans.values()][0]) as Array<{
    name: string;
    lat: number;
    lon: number;
    scheduledMs: number;
  }>;
  assert.ok(ownPlan.length >= 3, "kurs ma zapisany plan na cały przebieg");
  assert.equal(ownPlan[0].name, first.name, "plan zaczyna się przy pierwszej pozycji wozu");
  const following = ownPlan[1];
  const visits3b = await storeStopVisits(
    db as never,
    [tick(following.scheduledMs - startTimeMs + 120_000, following.lat, following.lon)],
    new Map(),
    "2026-01-01",
  );
  assert.ok(visits3b >= 1, "przejście do kolejnego przystanku zamyka postój");
  // Kolumny: 0 date, 1 hour, 2 line, 3 vehicle, 4 trip, 5 seq, 6 name,
  // 7 scheduled, 8 observed, 9 arrived, 10 departed, 11–13 okno/postój, 14 delay_min.
  const parked = visits.find((row) => row[9] !== null);
  assert.ok(parked, "postój zapisany z przyjazdem i odjazdem");
  assert.equal(parked![6], first.name, "postój dotyczy przystanku, przy którym stał wóz");
  /*
   * Opóźnienie to różnica planu i przyjazdu — dla postoju minutowego jedna
   * minuta, nie `NULL` i nie zero. `scheduled_ms` pochodzi z planu kursu,
   * a `arrived_ms` z chwili, gdy GPS pierwszy raz był przy przystanku.
   */
  assert.equal(parked![14], 1, "postój minutowy daje minutę opóźnienia");
  assert.equal(
    parked![14],
    Math.round((Number(parked![9]) - Number(parked![7])) / 60_000),
    "opóźnienie jest różnicą planu i przyjazdu",
  );
  assert.ok(Number(parked![8]) >= Number(parked![9]), "odjazd nie jest wcześniej niż przyjazd");
}

// ── 4. Strażnicy źródeł: bez nich naprawa zniknie przy następnym refaktorze ──
assert.match(
  workerSource,
  /estimateLineSchedule\(/,
  "zbieracz liczy plan z geometrii dla wozow bez rozkladu",
);
assert.match(
  workerSource,
  /estimated:\$\{line\}/,
  "kurs szacowany jest oznaczony w tripId (nie udaje kursu z GTFS)",
);
// `/positions` musi umiec zawezic do linii — bez tego karta kursu pobiera caly dzien wozu.
assert.match(workerSource, /requestedLine/, "`/api/history/positions` przyjmuje `line`");

// ── 5. Frontend: opoznienia z GPS, nie tylko „GPS w poblizu” ─────────────────
const timeline = readFileSync(path.join(ROOT, "src/components/TripStopTimeline.tsx"), "utf8");
assert.match(
  timeline,
  /roundedGpsMinutes\(sample\.observedMs - stop\.departureMs\)/,
  "os czasu liczy opoznienie z odczytu GPS wobec planu",
);
const proximity = readFileSync(path.join(ROOT, "src/lib/stopProximity.ts"), "utf8");
assert.match(
  proximity,
  /if \(position\.tripId\) \{/,
  "dopasowanie ma dwa tryby: kurs z feedu i linia z planem",
);
assert.match(
  proximity,
  /MAX_SCHEDULE_SHIFT_MS/,
  "tryb bez kursu jest ograniczony do okna planu, nie dowolny",
);

// Odległość uzyta w teście ma sens (inaczej przystanki byłyby nierozróżnialne).
assert.ok(
  distanceCoords(stopNames[0][2], stopNames[0][1], stopNames[1][2], stopNames[1][1]) > NEAR_STOP_M,
  "przystanki testowe są dalej niż promień rozpoznania",
);

console.log(
  "OK: linia 30 bez kursu i bez upcomingStops zapisuje przejazdy przystanków z planem i opóźnieniem",
);
