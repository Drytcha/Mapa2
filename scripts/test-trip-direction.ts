/**
 * Strażnik kierunku kursu dla linii bez `headsign`.
 *
 * Linia 30 (Wałbrzych – Świebodzice, od 1.12.2026) jedzie w `positions` z
 * `headsign: null` i `upcomingStops: []`. Rekord historii miał wtedy
 * `destination`/`firstStop`/`lastStop` = „—”, a `hasHistoryTripDetails()`
 * odrzucał każdy taki wiersz — panel „Historia kursów” pokazywał zero kursów
 * linii 30, mimo że autobusy wyjeżdżały z zajezdni. Ten test pilnuje, że
 * kierunek jest liczony z pozycji wozu i że nigdy nie jest zgadywany poza trasą.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import stopsData from "../src/data/walbrzych-official-stops.json";
import { hasHistoryTripDetails, hasHistoryTripText } from "../src/lib/historyTripQuality";
import { distanceToNearestStop, inferTripEnds, relationEnds } from "../src/lib/core/tripDirection";

// Prawdziwa baza przystanków operatora — bez kopiowania współrzędnych, żeby test
// nie rozjechał się z danymi po `npm run db:refresh`.
const line30 = stopsData
  .filter((stop) => stop.lines.includes("30"))
  .map((stop) => ({ name: stop.name, lat: stop.lat, lon: stop.lon }));
assert.ok(line30.length > 20, `linia 30 ma przystanki w bazie (jest ${line30.length})`);

const byName = (name: string) => {
  const stop = line30.find((candidate) => candidate.name === name);
  assert.ok(stop, `brak przystanku „${name}” w bazie linii 30`);
  return stop;
};

// Krańcówki to skrajne przystanki wzdłuż głównej osi trasy. Dwa skupiska
// przystanków (Wałbrzych i Świebodzice) wykluczają „najdalszy od średniej” —
// tak wychodziły dwa przystanki obok siebie w Świebodzicach.
const ends = relationEnds(line30);
assert.ok(ends);
const [low, high] = ends;
assert.notEqual(low.name, high.name);
assert.ok(
  distanceToNearestStop(low, [high])! > 2_000,
  "krańcówki muszą być od siebie daleko, nie z sąsiedniego peronu",
);

const city = byName("Wieniawskiego - Podwale");
const swiebodzice = byName("Wolności");
const nearerEnd = (position: { lat: number; lon: number }) =>
  distanceToNearestStop(position, [low])! < distanceToNearestStop(position, [high])!
    ? "low"
    : "high";
assert.notEqual(
  nearerEnd(city),
  nearerEnd(swiebodzice),
  "przystanki w mieście i w Świebodzicach leżą po dwóch stronach trasy",
);

// Wóz w mieście jedzie do Świebodzic; w Świebodzicach wraca do miasta.
const fromCity = inferTripEnds(city, line30);
assert.ok(fromCity);
const fromSwiebodzice = inferTripEnds(swiebodzice, line30);
assert.ok(fromSwiebodzice);

for (const [label, trip, start] of [
  ["miasto", fromCity, city],
  ["Świebodzice", fromSwiebodzice, swiebodzice],
] as const) {
  assert.notEqual(trip.terminus, trip.origin, `${label}: początek i koniec muszą się różnić`);
  // Kierunek wskazuje przeciwną stronę trasy niż pozycja wozu.
  assert.notEqual(
    nearerEnd(byName(trip.terminus)),
    nearerEnd(start),
    `${label}: autobus jedzie w stronę przeciwnego krańca`,
  );
}
assert.equal(fromSwiebodzice.origin, fromCity.terminus);
assert.equal(fromSwiebodzice.terminus, fromCity.origin);

// Kurs w obie strony dostaje różne kierunki — inaczej historia sklejałaby oba
// przejazdy w jeden wpis (klucz `30_<kierunek>_<slot>`).
assert.notEqual(fromCity.terminus, fromSwiebodzice.terminus);

// Pozycja poza relacją (zajezdnia, objazd, inne miasto) nie daje podstaw do kierunku.
assert.equal(inferTripEnds({ lat: 52.2297, lon: 21.0122 }, line30), null);
assert.equal(inferTripEnds(city, []), null);
assert.equal(inferTripEnds(city, [line30[0]]), null);

// Pojedynczy przystanek podany dwa razy (perony) to nadal jedna krańcówka.
assert.equal(
  relationEnds([
    { name: "Wałbrzyska - końcowy", lat: 50.85477, lon: 16.31938 },
    { name: "Wałbrzyska - końcowy", lat: 50.8548, lon: 16.3194 },
  ]),
  null,
);

console.log("OK: kierunek kursu liczony z pozycji wozu, bez zgadywania poza trasą");

/*
 * Rekord historii dla wozu, którego nie da się przypisać do kierunku (pozycja
 * poza trasą, brak `upcomingStops`) ma `destination`/`firstStop`/`lastStop`
 * = „—”. Taki kurs MUSI zostać na liście „Historii kursów”, bo jest zapisanym
 * przejazdem (konkretny wóz, dzień, godzina) — inaczej historia linii 30
 * zniknęłaby w całości, gdy kierunku nie da się wyliczyć.
 */
const panelSource = readFileSync("src/components/TripsHistoryPanel.tsx", "utf8");
assert.match(
  panelSource,
  /hasHistoryTripDetails\(r\) \|\| hasHistoryTripText\(r\.vehicleId\)/,
  "panel pokazuje przejazd bez nazw przystanków, gdy znany jest pojazd",
);
const withoutText = { destination: "—", firstStop: "—", lastStop: "—", vehicleId: "24" };
assert.equal(hasHistoryTripDetails(withoutText), false, "same „—” nie są opisem trasy");
assert.equal(
  hasHistoryTripText(withoutText.vehicleId),
  true,
  "konkretny wóz jest dowodem przejazdu",
);

console.log("OK: kurs bez kierunku zostaje w historii, gdy znamy pojazd");
