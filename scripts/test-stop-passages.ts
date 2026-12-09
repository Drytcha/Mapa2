import assert from "node:assert/strict";
import {
  detectStopVisit,
  findStopPoint,
  MAX_GAP_MS,
  passageDelayMinutes,
  progressChanged,
  type TickSample,
  type VehicleProgress,
} from "../worker/stopPassages";

const now = 1_800_000_000_000;
const plan = now - 60_000;

/**
 * Przystanki z `src/data/walbrzych-official-stops.json` (dokładne współrzędne):
 * - „Mickiewicza -Plac Tuwima” (16.28477, 50.76535), linie 10/11/12/A,
 * - „Piłsudskiego -Plac Tuwima” (16.28616, 50.76704), linie 5/15/20.
 */
const MICKIEWICZA = { lat: 50.76535, lon: 16.28477 };
const PILSUDSKIEGO = { lat: 50.76704, lon: 16.28616 };

function sample(overrides: Partial<TickSample> = {}): TickSample {
  return {
    vehicleId: "16",
    line: "10",
    tripId: "trip-1",
    observedMs: now,
    lat: MICKIEWICZA.lat + 0.0001,
    lon: MICKIEWICZA.lon + 0.0001,
    nextSequence: 2,
    nextStopName: "Mickiewicza - Plac Tuwima",
    scheduledMs: plan,
    ...overrides,
  };
}

function progress(overrides: Partial<VehicleProgress> = {}): VehicleProgress {
  const current = sample();
  return {
    vehicleId: current.vehicleId,
    tripId: current.tripId,
    nextSequence: 2,
    nextStopName: "Mickiewicza - Plac Tuwima",
    scheduledMs: plan,
    observedMs: now - 60_000,
    lat: current.lat,
    lon: current.lon,
    nearSinceMs: null,
    ...overrides,
  };
}

/* 1. Normalny przeskok: poprzedni tick wskazywał przystanek 2, obecny już 3. */
const advanced = detectStopVisit(
  progress({ lat: PILSUDSKIEGO.lat, lon: PILSUDSKIEGO.lon }),
  sample({
    lat: MICKIEWICZA.lat + 0.002,
    lon: MICKIEWICZA.lon + 0.002,
    nextSequence: 3,
    nextStopName: "Kolejny przystanek",
  }),
);

assert.ok(advanced.visit, "wzrost next_sequence wykrywa przejazd");
assert.equal(advanced.visit.stopSequence, 2, "zapisany jest przystanek, który został minięty");
assert.equal(advanced.visit.stopName, "Mickiewicza - Plac Tuwima");
assert.equal(advanced.visit.method, "next_advanced");
assert.equal(advanced.visit.windowFromMs, now - 60_000);
assert.equal(advanced.visit.windowToMs, now);
assert.ok(
  advanced.visit.arrivedMs !== null &&
    advanced.visit.arrivedMs >= now - 60_000 &&
    advanced.visit.arrivedMs <= now,
  "interpolacja mieści się w przedziale próbek",
);
assert.equal(advanced.visit.departedMs, null, "przejazd bez postoju nie udaje odjazdu");
assert.equal(advanced.visit.dwellS, null);
assert.equal(advanced.progress?.nextSequence, 3);
assert.equal(advanced.progress?.nearSinceMs, null, "po przejściu stan postoju wygasa");

/* 2. Postój: oba fixy w promieniu 25 m → przyjazd i odjazd, czas zatrzymania. */
const dwelling = detectStopVisit(
  progress({ nearSinceMs: now - 90_000 }),
  sample({ nextSequence: 3 }),
);

assert.ok(dwelling.visit);
assert.equal(dwelling.visit.method, "dwell");
assert.equal(dwelling.visit.arrivedMs, now - 90_000, "przyjazd to pierwszy fix przy przystanku");
assert.equal(dwelling.visit.departedMs, now, "odjazd to tick, w którym wóz już jedzie dalej");
assert.equal(dwelling.visit.dwellS, 90, "postój 90 s, nie 60 s");

/* 3. Przeskok o trzy przystanki: dowód przejazdu bez zmyślania czasu środkowych. */
const jumped = detectStopVisit(progress(), sample({ nextSequence: 5, observedMs: now + 30_000 }));

assert.ok(jumped.visit);
assert.equal(jumped.visit.method, "jumped", "pojedynczy skok o >1 przystanek jest oznaczony");
assert.equal(jumped.visit.stopSequence, 2, "zapisujemy przystanek, którego kolejność mieliśmy");

/* 4. Dziura w danych: przedział zostaje, czas przejazdu jest nieznany. */
const coarse = detectStopVisit(
  progress({ observedMs: now - MAX_GAP_MS - 60_000 }),
  sample({ nextSequence: 3 }),
);

assert.ok(coarse.visit);
assert.equal(coarse.visit.method, "coarse");
assert.equal(
  coarse.visit.arrivedMs,
  null,
  "po 4 minutach ciszy nie twierdzimy, kiedy był przejazd",
);
assert.equal(coarse.visit.windowFromMs, now - MAX_GAP_MS - 60_000, "przedział niepewności zostaje");

/* 5. Ten sam przystanek w kolejnych tickach: żadnego fałszywego przejazdu. */
const waiting = detectStopVisit(progress(), sample());
assert.equal(waiting.visit, null, "powtórzony next_sequence nie jest przejazdem");
assert.equal(waiting.progress?.nextSequence, 2);

/* 6. Nowy kurs: dopasowanie identity, nie przejazd. */
const newTrip = detectStopVisit(
  progress({ tripId: "trip-1" }),
  sample({ tripId: "trip-2", nextSequence: 9 }),
);

assert.equal(newTrip.visit, null, "zmiana tripId to nowy kurs, nie przejazd");
assert.equal(newTrip.progress?.nextSequence, 9);
assert.equal(newTrip.progress?.nearSinceMs, null);

/* 7. Brak tripId po obu stronach nie blokuje detekcji (feed czasem go nie ma). */
const noTrip = detectStopVisit(
  progress({ tripId: null }),
  sample({ tripId: null, nextSequence: 3 }),
);

assert.ok(noTrip.visit, "brak tripId nie jest powodem do odrzucenia przejazdu");

/* 8. Próbka bez numeru przystanku nie tworzy ani przejazdu, ani stanu. */
for (const bad of [{ nextSequence: null }, { nextSequence: Number.NaN }, { vehicleId: "" }]) {
  const result = detectStopVisit(progress(), sample(bad as Partial<TickSample>));
  assert.equal(result.visit, null);
  assert.equal(result.progress, null);
}

/* 9. Przejście do postoju jest zmianą stanu; powtórka bez zmian nie jest. */
const base = progress();
assert.equal(progressChanged(null, base), true, "pierwszy stan zawsze jest zapisywany");
assert.equal(progressChanged(base, { ...base, observedMs: now - 30_000 }), false);
assert.equal(progressChanged(base, { ...base, nextSequence: 3, observedMs: now - 30_000 }), true);
assert.equal(
  progressChanged(base, { ...base, nearSinceMs: now - 10_000 }),
  true,
  "wejście w postój zmienia stan",
);
assert.equal(
  progressChanged(base, { ...base, observedMs: now + 200_000 }),
  true,
  "po 2 minutach stan odświeżamy także bez zmiany przystanku",
);

/* 10. Dopasowanie przystanku: nie zgadujemy peronu przy dwóch blisko siebie. */
assert.deepEqual(
  findStopPoint("mickiewicza -plac tuwima", "10", MICKIEWICZA.lat, MICKIEWICZA.lon),
  {
    lat: MICKIEWICZA.lat,
    lon: MICKIEWICZA.lon,
  },
);
assert.equal(findStopPoint("Nieistniejący przystanek", "10", 50.76, 16.28), null);
assert.equal(findStopPoint(null, "10", 50.76, 16.28), null);

/* 11. Opóźnienie liczone wyłącznie z dowodu. */
assert.equal(passageDelayMinutes({ arrivedMs: plan + 120_000, scheduledMs: plan }), 2);
assert.equal(passageDelayMinutes({ arrivedMs: plan - 60_000, scheduledMs: plan }), -1);
assert.equal(passageDelayMinutes({ arrivedMs: null, scheduledMs: plan }), null);
assert.equal(passageDelayMinutes({ arrivedMs: plan, scheduledMs: null }), null);

console.log(
  "OK: przejazdy przystanków — przejazd, postój, przeskok, dziura, nowy kurs, dopasowanie",
);

/* 12. Linia 30 (Wałbrzych – Świebodzice, od 1.12.2026) nie istnieje w snapshocie
   przystanków z 19.11.2026. Bez uzupełnienia ze źródła każdy przejazd tej linii
   byłby bez czasu — to była przyczyna braku historii kursu 30. */
{
  const { findNearestLineStop, mergeFeedStops, resetStopIndexForTest } =
    await import("../worker/stopPassages");
  resetStopIndexForTest();
  const swiebodzice = { lat: 50.8597, lon: 16.3208 };
  const name = "Świebodzice - Dworzec";
  assert.equal(
    findStopPoint(name, "30", swiebodzice.lat, swiebodzice.lon),
    null,
    "snapshot nie zna przystanków linii 30",
  );
  const nextStop = { name: "Świebodzice - Rynek", lat: 50.861, lon: 16.322 };
  const added = mergeFeedStops([
    { name, lat: swiebodzice.lat, lon: swiebodzice.lon, lines: ["30"] },
    { ...nextStop, lines: ["30"] },
  ]);
  assert.equal(added, 2, "przystanki ze źródła trafiają do indeksu");
  assert.equal(
    findNearestLineStop("30", swiebodzice.lat, swiebodzice.lon)?.name,
    name,
    "najbliższy przystanek linii 30 można rozpoznać z GPS",
  );
  assert.deepEqual(findStopPoint(name, "30", swiebodzice.lat, swiebodzice.lon), swiebodzice);
  assert.equal(
    findStopPoint(name, "5", swiebodzice.lat, swiebodzice.lon),
    null,
    "inne linie nie dostają tego przystanku",
  );
  const before = detectStopVisit(null, {
    vehicleId: "3001",
    line: "30",
    tripId: "trip-30",
    observedMs: now - 60_000,
    lat: swiebodzice.lat + 0.004,
    lon: swiebodzice.lon + 0.004,
    nextSequence: 7,
    nextStopName: name,
    scheduledMs: plan,
  });
  const after = detectStopVisit(before.progress, {
    vehicleId: "3001",
    line: "30",
    tripId: "trip-30",
    observedMs: now,
    lat: swiebodzice.lat - 0.004,
    lon: swiebodzice.lon - 0.004,
    nextSequence: 8,
    nextStopName: "Świebodzice - Rynek",
    scheduledMs: plan + 120_000,
  });
  assert.ok(after.visit, "przejazd linii 30 jest wykrywany");
  assert.ok(
    after.visit.arrivedMs !== null &&
      after.visit.arrivedMs >= now - 60_000 &&
      after.visit.arrivedMs <= now,
    "znany czas przejazdu, a nie sam przedział",
  );

  // GPS-only fallback for line 30: capture stop-to-stop passage without making
  // up an arrival schedule or delay when upcomingStops is absent.
  const gpsBefore = detectStopVisit(null, {
    vehicleId: "3002",
    line: "30",
    tripId: "gps-only:30:3002",
    observedMs: now - 60_000,
    lat: swiebodzice.lat,
    lon: swiebodzice.lon,
    nextSequence: 0,
    nextStopName: name,
    scheduledMs: null,
  });
  const gpsAfter = detectStopVisit(gpsBefore.progress, {
    vehicleId: "3002",
    line: "30",
    tripId: "gps-only:30:3002",
    observedMs: now,
    lat: nextStop.lat,
    lon: nextStop.lon,
    nextSequence: 0,
    nextStopName: nextStop.name,
    scheduledMs: null,
  });
  assert.equal(gpsAfter.visit?.method, "gps_proximity");
  assert.equal(gpsAfter.visit?.stopName, name);
  assert.equal(gpsAfter.visit?.scheduledMs, null);
  resetStopIndexForTest();
}
console.log("OK: przystanki spoza snapshotu (linia 30) dostają czas przejazdu ze źródła");
