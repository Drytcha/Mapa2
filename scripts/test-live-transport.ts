/**
 * Livetransport WS — trzecie źródło pozycji GPS (klient WebSocket + integracja).
 *
 * `wss://api.livetransport.eu/walbrzych` to ten sam serwis, z którego korzysta
 * livetransport.eu — ich strona deklaruje źródło „odt.org.pl” i pokazuje ~35
 * pojazdów Wałbrzycha na żywo, gdy zbiorkom i publiczne API ODT milczą.
 * Protokół: binarne klatki gzip+JSON, payload kolumnowy12 pól na pojazd
 * (układ jak `/vehicles/offline`), `delay` w ms, `speed` w km/h, `lastUpdated` w ms.
 *
 * Test pilnuje:
 *  1. parsera klatek (kolumny/wiersze, świeżość ≤3 min, polilinia, śmieci),
 *  2. integracji: start przy popycie na flotę, merge w `gtfsRt`,
 *  3. CSP: `wss://api.livetransport.eu` w `connect-src`.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { gzipSync } from "fflate";
import {
  decodePolyline,
  parseLiveTransportFrame,
  toVehicleRows,
} from "../src/lib/engine/liveTransport";

const NOW = 1_800_000_000_000;

/** Wiersz w formacie /vehicles/offline (12 pól). */
function row(overrides: Partial<Record<number, unknown>> = {}): unknown[] {
  const base: unknown[] = [
    "3/1", // id
    3, // type (bus)
    null, // label
    "5-3", // route
    "5-01", // brigade
    "Rusinowa ul. Bystrzycka", // destination
    0, // direction
    -21_000, // delay [ms]
    [50.76197, 16.32444], // location [lat, lon]
    134, // bearing
    42, // speed [km/h]
    NOW - 5_000, // lastUpdated [ms]
  ];
  for (const [k, v] of Object.entries(overrides)) base[Number(k)] = v;
  return base;
}

// ── 1. toVehicleRows ───────────────────────────────────────────────────────
{
  // Payload kolumnowy:12 kolumn × N pojazdów.
  const rows = [row(), row({ 0: "3/2", 3: "8-3" })];
  const cols = row().map((_, i) => rows.map((r) => r[i]));
  assert.equal(cols.length, 12, "fixture ma12 kolumn");
  const out = toVehicleRows(cols);
  assert.ok(out, "payload kolumnowy przechodzi");
  assert.equal(out.length, 2);
  assert.equal(out[0][0], "3/1");
  assert.equal(out[1][3], "8-3");

  // Payload wierszowy także przy dokładnie12 pojazdach (drugi element to id-string).
  const rowPayload = Array.from({ length: 12 }, (_, i) => row({ 0: `3/${i}` }));
  const outRows = toVehicleRows(rowPayload);
  assert.ok(outRows, "payload wierszowy przechodzi");
  assert.equal(outRows.length, 12);
  assert.equal(outRows[0][0], "3/0");
  assert.equal(outRows[11][0], "3/11");

  assert.equal(toVehicleRows([]), null, "pusta tablica → null");
  assert.equal(toVehicleRows([1, 2, 3] as unknown[]), null, "brak tablic → null");
}

// ── 2. parseLiveTransportFrame ─────────────────────────────────────────────
{
  // Skompresowana kolumna z polami GPS i prędkością.
  const rows = [row(), row({ 0: "3/7", 3: "2-3", 10: 17, 7: 45_000 })];
  const cols = row().map((_, i) => rows.map((r) => r[i]));
  const buf = gzipSync(
    new TextEncoder().encode(JSON.stringify({ timestamp: NOW, version: 4, vehicles: cols })),
  );
  const out = parseLiveTransportFrame(buf, NOW);
  assert.equal(out.length, 2, "dwaj pojazdowie z kolumnowej klatki gzip");
  const [a, b] = out;
  assert.equal(a.vehicleId, "3/1");
  assert.equal(a.routeName, "5", "„5-3” → linia przed „-”");
  assert.equal(a.brigade, "5-01");
  assert.equal(a.destination, "Rusinowa ul. Bystrzycka");
  assert.equal(a.delayMs, -21_000);
  assert.equal(a.speedKmh, 42);
  assert.equal(a.bearing, 134);
  assert.ok(Math.abs(a.lat - 50.76197) < 1e-6, "lat z location [lat, lon]");
  assert.ok(Math.abs(a.lon - 16.32444) < 1e-6, "lon z location [lat, lon]");
  assert.equal(b.routeName, "2");
  assert.equal(b.speedKmh, 17);
  assert.equal(b.delayMs, 45_000);

  // Surowy (niegzip) JSON.
  const rawBuf = new TextEncoder().encode(JSON.stringify({ version: 4, vehicles: [row()] }));
  const rawOut = parseLiveTransportFrame(rawBuf, NOW);
  assert.equal(rawOut.length, 1);
  assert.equal(rawOut[0].vehicleId, "3/1");

  // Świeżość: stare (>3 min), bez pozycji i śmieci wypadają.
  const staleRows = [
    row({ 11: NOW - 200_000 }), // za stare
    row({ 0: "3/9", 8: null }), // brak lokalizacji
    row({ 0: "3/10", 8: "błędny-ciag" }), // nie dekoduje się
    row({ 0: "3/11" }), // OK
  ];
  const staleBuf = gzipSync(
    new TextEncoder().encode(JSON.stringify({ version: 4, vehicles: staleRows })),
  );
  const staleOut = parseLiveTransportFrame(staleBuf, NOW);
  assert.deepEqual(
    staleOut.map((v) => v.vehicleId),
    ["3/11"],
    "stare i uszkodzone wiersze odrzucone",
  );

  // Lokalizacja jako polilinia Google'a (kolumna location to string).
  const polyRow = row();
  polyRow[8] = "_p~iF~ps|U_ulLnnqC_mqNvxq`@";
  const polyBuf = gzipSync(
    new TextEncoder().encode(JSON.stringify({ version: 4, vehicles: [polyRow] })),
  );
  const polyOut = parseLiveTransportFrame(polyBuf, NOW);
  assert.equal(polyOut.length, 1);
  assert.ok(Math.abs(polyOut[0].lat - 43.252) < 1e-3, "ostatni punkt polilinii → lat");
  assert.ok(Math.abs(polyOut[0].lon + 126.453) < 1e-3, "ostatni punkt polilinii → lon");

  // Uszkodzony bufor → brak pojazdów (bez wyjątku).
  assert.deepEqual(parseLiveTransportFrame(new Uint8Array([1, 2, 3, 4]), NOW), []);
}

// ── 3. decodePolyline ──────────────────────────────────────────────────────
{
  const pts = decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
  assert.equal(pts.length, 3, "przykładowa polilinia Google'a (precision5)");
  assert.ok(Math.abs(pts[0][0] - 38.5) < 1e-5);
  assert.ok(Math.abs(pts[0][1] + 120.2) < 1e-5);
  assert.ok(Math.abs(pts[2][0] - 43.252) < 1e-5);
  assert.deepEqual(decodePolyline(""), [], "pusty ciąg → []");
  assert.deepEqual(decodePolyline("!!!"), [], "śmieci → []");
}

// ── 4. Integracja: start, merge, CSP ───────────────────────────────────────
const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const liveTransport = await read("src/lib/engine/liveTransport.ts");
const gtfsRt = await read("src/lib/engine/gtfsRt.ts");
const hook = await read("src/lib/hooks/useLiveFleetState.ts");
const indexHtml = await read("index.html");

assert.match(
  liveTransport,
  /wss:\/\/api\.livetransport\.eu\/walbrzych/,
  "klient WS celuje w wss://api.livetransport.eu/walbrzych",
);
assert.match(hook, /startLiveTransport\(\)/, "useLiveTransport startuje WS przy popycie na flotę");
assert.match(gtfsRt, /getLiveTransportSnapshot\(\)/, "gtfsRt czyta snapshot WS przy cyklu HTTP");
assert.match(gtfsRt, /livetransport WS/, "source informuje, gdy pozycje przyszedły z WS");
assert.match(
  gtfsRt,
  /\?\? \(typeof pos\.speedKmh === "number" \? pos\.speedKmh : null\)/,
  "prędkość z WS jest zapasem dla trackSpeed",
);
assert.match(
  indexHtml,
  /connect-src[^"]*wss:\/\/api\.livetransport\.eu/,
  "index.html: connect-src dopuszcza wss://api.livetransport.eu",
);

console.log("OK: livetransport WS — parser klatek + merge w gtfsRt + CSP wss");
