/**
 * ODT jako drugie źródło GPS — kontrakt mapowania i integracji.
 *
 * Awaria zbiorkom (od 11.12.2026) pokazała, że jedno źródło pozycji to za
 * mało: `api.odt.org.pl` dla organizacji 11 (Urząd Miejski Wałbrzych — MZUK
 * i Śląskie Konsorcjum Autobusowe) prowadzi własne pozycje z `updated_at`
 * co kilkanaście sekund i nie zależy od agregatora. Test pilnuje:
 *  1. czystego mapowania pojazdu ODT do surowego wpisu w stylu zbiorkom,
 *  2. sięgania po ODT w mapie (`gtfsRt.ts`) i w kolektorze historii (Worker),
 *  3. dopuszczenia hosta `api.odt.org.pl` w CSP (`connect-src`).
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { mapOdtVehicle, ODT_VEHICLES_URL } from "../src/lib/engine/odtPositions";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

// ── 1. Mapowanie (czysta funkcja) ──────────────────────────────────────────
const mapped = mapOdtVehicle({
  id: "walbrzych:141536",
  label: "1051",
  lat: 50.7716,
  lon: 16.3017,
  heading: 90,
  updated_at: "2026-12-23T16:50:22Z",
  headsign: "Podzamcze",
  route: { short_name: "24", color: "0d4f3b", mode: "bus" },
});
assert.ok(mapped, "poprawny pojazd ODT musi przejść mapowanie");
assert.deepEqual(
  mapped.location,
  [16.3017, 50.7716],
  "location = [lon, lat] — kontrakt zbiorkom, inaczej miasto ląduje w Egipcie",
);
assert.equal(mapped.vehicle.id, "1051", "numer taborowy z tabliczki (label)");
assert.equal(mapped.routeName, "24", "nazwa linii z route.short_name");
assert.equal(mapped.routeColor, "0d4f3b", "kolor linii z route.color");
assert.equal(mapped.timestamp, Date.parse("2026-12-23T16:50:22Z"), "timestamp z updated_at");
assert.equal(mapped.bearing, 90, "azymut z heading");
assert.equal(mapped.headsign, "Podzamcze", "kierunek z headsign");

// Bez label → sufiks id po ostatnim dwupunkku (numer wozu z identyfikatora).
const withoutLabel = mapOdtVehicle({
  id: "walbrzych-ska:24",
  lat: 50.77,
  lon: 16.3,
  updated_at: "2026-12-23T16:50:22Z",
});
assert.equal(withoutLabel?.vehicle.id, "24", "bez label zostaje sufiks id");
assert.equal(withoutLabel?.routeName, undefined, "brak danych linii → pole po prostu odpada");

// Uszkodzony wpis nie może trafić na mapę (zerowe koordynaty zasłaniają centrum).
assert.equal(
  mapOdtVehicle({
    id: "x",
    lat: Number.NaN,
    lon: 16.3,
    updated_at: "2026-12-23T16:50:22Z",
  }),
  null,
  "brak współrzędnych → null",
);
assert.equal(
  mapOdtVehicle({ id: "x", lat: 50.77, lon: 16.3 }),
  null,
  "brak updated_at → null (pozycja bez czasu jest nieświeża z definicji)",
);

// ── 2. Kontrakt źródła i integracja ────────────────────────────────────────
assert.match(ODT_VEHICLES_URL, /api\.odt\.org\.pl/, "host API ODT");
assert.match(
  ODT_VEHICLES_URL,
  /organizations=11/,
  "filtr na organizację 11 (Urząd Miejski Wałbrzych)",
);

const gtfsRt = await read("src/lib/engine/gtfsRt.ts");
const worker = await read("worker/index.ts");
const indexHtml = await read("index.html");

assert.match(gtfsRt, /fetchOdtPositions\(\)/, "mapa sięga po ODT, gdy zbiorkom jest pusty");
assert.match(gtfsRt, /ZBIORKOM_POSITIONS_URL/, "zbiorkom pozostaje pierwszym źródłem");
assert.match(
  gtfsRt,
  /if \(!posRes\.ok && !rawPositions\.length\)/,
  "błąd zbiorkom nadal rzuca oryginalny HTTP, gdy ODT też nie pomógł",
);
assert.match(worker, /fetchOdtPositions\(\)/, "kolektor historii też ma drugie źródło");
assert.match(
  worker,
  /if \(zbiorkomAnswered\)/,
  "rebuild przejazdów z D1 tylko gdy zbiorkom odpowiedział (nie przy błędzie HTTP)",
);

// ── 3. CSP: connect-src musi znać host ODT ─────────────────────────────────
assert.match(
  indexHtml,
  /connect-src[^"]*https:\/\/api\.odt\.org\.pl/,
  "index.html: connect-src dopuszcza https://api.odt.org.pl",
);

console.log("OK: ODT mapowanie + fallback zbiorkom→ODT + CSP connect-src");
