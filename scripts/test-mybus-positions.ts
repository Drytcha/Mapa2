/**
 * MYBUS jako trzecie źródło GPS — kontrakt protokołu i integracji.
 *
 * Aplikacja myBus online (PZI TARAN) pobiera pozycje Wałbrzycha z serwisu
 * operatora `rozklad.walbrzych.eu/myBusServices/SchedulesService.svc`:
 * najpierw `PingService` ustala token sesji (nagłówek `Age`), potem
 * `GetVehicles` z pustymi filtrami zwraca XML `<VL><V …/></VL>`.
 * Serwis jest HTTP i bez CORS, więc pyta go wyłącznie Worker; przeglądarka
 * odbiera pozycje z `/api/mybus/vehicles` i tylko jako fallback, gdy
 * zbiorkom i ODT milczą. Test pilnuje:
 *  1. parsera XML (kolejność współrzędnych, przecinek dziesiętny, odchylenie
 *     tylko przy statusie 1/2, odrzucanie śmieciowych wpisów),
 *  2. handshake'u: `Age` przy pingu i przy wozach oraz odświeżenia tokenu
 *     po odrzuceniu sesji (401),
 *  3. integracji: Worker ma trasę i fallback w cronie, mapa sięga po MYBUS
 *     dopiero po ODT i nigdy nie pyta serwisu operatora wprost.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  fetchMybusPositions,
  MYBUS_BASE_URL,
  parseMybusVehiclesXml,
  resetMybusSessionToken,
} from "../src/lib/engine/mybusPositions";
import { resolveMybusWorkerUrl } from "../src/lib/engine/mybusWorkerClient";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

// ── 1. Parser XML GetVehicles ──────────────────────────────────────────────
const NOW = 1_798_233_600_000;
const positions = parseMybusVehiclesXml(
  `<VL>` +
    `<V id="7" nb="1051" ik="2874" nk="2875" s="1" nr="11" wt="1" kr="A" ` +
    `x="16,284" y="50,765" px="16.285" py="50.766" op="PONIATÓW przez Sobięcin" o="-90" p="18:24"/>` +
    `<V nb="312" nr="A" x="16.214" y="50.764" s="A" o="300"/>` +
    `<V nb="" x="16.3" y="50.77" nr="2"/>` +
    `<V x="16.3" y="50.77" nr="2"/>` +
    `<V nb="999" x="0" y="0" s="1" o="10"/>` +
    `<V nb="888" x="abc" y="50.7"/>` +
    `</VL>`,
  NOW,
);
assert.equal(positions.length, 2, "tylko poprawne wozy z numerem bocznym i współrzędnymi");

const first = positions[0];
assert.equal(first.vehicle.id, "1051", "nb = numer boczny (jak label w ODT/zbiorkom)");
assert.deepEqual(first.location, [16.284, 50.765], "location = [lon, lat] z x/y po przecinku");
assert.equal(first.routeName, "11", "nr = linia");
assert.equal(first.headsign, "PONIATÓW", "op bez dopisu «przez …»");
assert.equal(first.delay, 90_000, "o=-90 s przy statusie 1 → opóźnienie 90 s w ms");
assert.equal(first.timestamp, NOW, "świeżość liczona od pobrania odpowiedzi");

const second = positions[1];
assert.equal(second.vehicle.id, "312");
assert.equal(
  second.delay,
  undefined,
  "status A: pole o nie jest odchyleniem (postój/następny kurs)",
);

// Zera wiodące numeru bocznego nie mogą rozjeżdżać tożsamości wozu.
const padded = parseMybusVehiclesXml(`<VL><V nb="01051" x="16.3" y="50.77"/></VL>`, NOW);
assert.equal(padded[0]?.vehicle.id, "1051", "nb normalizowany bez zer wiodących");

// ── 2. Handshake PingService → GetVehicles ─────────────────────────────────
interface RecordedCall {
  url: string;
  age: string | null;
  userAgent: string | null;
}

function mockFetch(sequence: Array<{ status: number; body: string }>, calls: RecordedCall[]) {
  let index = 0;
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    calls.push({
      url: String(input),
      age: headers.get("Age"),
      userAgent: headers.get("User-Agent"),
    });
    const step = sequence[Math.min(index, sequence.length - 1)];
    index += 1;
    return new Response(step.body, { status: step.status });
  }) as typeof fetch;
}

const vehiclesXml = `<VL><V nb="1051" s="2" nr="5" x="16.3017" y="50.7716" o="30" op="Podzamcze"/></VL>`;
const calls: RecordedCall[] = [];
resetMybusSessionToken();
const fetched = await fetchMybusPositions(
  mockFetch(
    [
      { status: 200, body: "<int>2046</int>" },
      { status: 200, body: vehiclesXml },
    ],
    calls,
  ),
  () => NOW,
);
assert.equal(fetched.length, 1);
assert.equal(fetched[0].delay, -30_000, "o=30 przy statusie 2 → 30 s przyspieszenia");
assert.match(calls[0].url, /\/PingService$/, "najpierw PingService");
assert.equal(calls[0].age, "436", "ping z początkowym tokenem 60 + suma(WALBR)=376");
assert.equal(calls[0].userAgent, "myBusOnline", "UA aplikacji myBusOnline");
assert.match(calls[1].url, /\/GetVehicles\?/, "potem GetVehicles");
for (const param of ["cNbLst", "cIdLst", "cRouteLst", "cTrackLst", "cDirLst", "cKrsLst"]) {
  assert.ok(
    calls[1].url.includes(`${param}=`),
    `parametr ${param} obecny (pusty = wszystkie wozy)`,
  );
}
assert.equal(calls[1].age, String(2046 + 376), "Age = token sesji + suma kodów WALBR");
assert.match(
  MYBUS_BASE_URL,
  /^http:\/\/rozklad\.walbrzych\.eu\/myBusServices\//,
  "serwis operatora Wałbrzycha",
);

// Odrzucona sesja (401) → jeden nowy ping i ponowienie zapytania.
const retryCalls: RecordedCall[] = [];
resetMybusSessionToken();
await fetchMybusPositions(
  mockFetch(
    [
      { status: 200, body: "<int>111</int>" },
      { status: 401, body: "" },
      { status: 200, body: "<int>222</int>" },
      { status: 200, body: vehiclesXml },
    ],
    retryCalls,
  ),
  () => NOW,
);
assert.equal(retryCalls.length, 4, "401 → ponowny PingService → ponowny GetVehicles");
assert.equal(retryCalls[3].age, String(222 + 376), "ponowienie po odświeżonym tokenie");

// ── 3. Adres Workera i integracja w mapie/kolektorze ───────────────────────
assert.equal(resolveMybusWorkerUrl(""), null, "bez Workera źródło MYBUS wyłączone");
assert.equal(resolveMybusWorkerUrl("/api/auth"), "/api/mybus/vehicles", "ten sam origin");
assert.equal(
  resolveMybusWorkerUrl("https://mapa2.xdrytcha.workers.dev/api/auth"),
  "https://mapa2.xdrytcha.workers.dev/api/mybus/vehicles",
  "Pages → Worker na workers.dev",
);

const gtfsRt = await read("src/lib/engine/gtfsRt.ts");
const worker = await read("worker/index.ts");

assert.match(worker, /\/api\/mybus\/vehicles/, "Worker wystawia /api/mybus/vehicles");
assert.match(worker, /fetchMybusPositions\(\)/, "kolektor historii ma trzecie źródło (cron)");
assert.match(
  gtfsRt,
  /fetchMybusPositionsViaWorker\(\)/,
  "mapa sięga po MYBUS przez Worker (nigdy wprost z przeglądarki)",
);
assert.doesNotMatch(
  gtfsRt,
  /fetchMybusPositions\(\)/,
  "mapa nie woła protokołu MYBUS bezpośrednio (HTTP/CORS)",
);
const odtCall = gtfsRt.indexOf("fetchOdtPositions()");
const mybusCall = gtfsRt.indexOf("fetchMybusPositionsViaWorker()");
assert.ok(odtCall > 0 && mybusCall > odtCall, "kolejność źródeł: zbiorkom → ODT → MYBUS");

console.log("OK: MYBUS parser XML + handshake Ping→GetVehicles + fallback ODT→MYBUS przez Worker");
