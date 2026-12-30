/**
 * Cross-check numeracji SIP/myBus ↔ feed (worker/mybusCrosscheck.ts):
 * parsowanie przydziałów z SIP, dopasowanie po brygadzie/pozycji,
 * progi promocji pary do auto-korekty oraz scalanie dynamicznych korekt
 * z mapą statyczną po stronie frontendu.
 *
 * Przypadek wzorcowy (2026-12-29): SIP pokazuje fizyczny #352 na brygadzie
 * 20-01, feed pokazuje ten sam wóz jako „27" — trwała niezgodność tej samej
 * pary numerów to zamienione nadajniki GPS.
 */
import assert from "node:assert/strict";
import {
  correctVehicleId,
  setDynamicVehicleCorrections,
} from "../src/lib/engine/fleetOperators.ts";
import {
  PROMOTION_MIN_MISMATCHES,
  discoverCandidateUrls,
  matchAssignments,
  normalizeBrigade,
  normalizeFleetId,
  pairKeyFor,
  parseSipVehicles,
  shouldPromote,
  type FeedVehicleForMatch,
  type SipVehicle,
} from "../worker/mybusCrosscheck.ts";
import { parseVehicleNumberOverrideInput } from "../worker/vehicleNumberOverrides.ts";

/* ── Normalizacja numerów i brygad ─────────────────────────────────────── */

assert.equal(normalizeFleetId("027"), "27");
assert.equal(normalizeFleetId("#352"), "352");
assert.equal(normalizeFleetId(352), "352");
assert.equal(normalizeFleetId(" 27 "), "27");
assert.equal(normalizeFleetId(""), null);
assert.equal(normalizeFleetId("nie numer wozu!"), null);
assert.equal(normalizeFleetId(null), null);

assert.equal(normalizeBrigade("20-01"), "20-1");
assert.equal(normalizeBrigade("20/1"), "20-1");
assert.equal(normalizeBrigade("20 - 01"), "20-1");
assert.equal(normalizeBrigade("C-03"), "C-3");
assert.equal(normalizeBrigade(""), null);
assert.equal(normalizeBrigade(undefined), null);

assert.equal(pairKeyFor("352", "27"), "27|352");
assert.equal(pairKeyFor("27", "352"), "27|352");

/* ── Parsowanie odpowiedzi SIP (kształty defensywne) ───────────────────── */

const flat = parseSipVehicles([
  { vehicleNumber: 352, line: "10", brigade: "20-01", lat: 50.77094, lon: 16.27484 },
  {
    vehicleNumber: "027",
    line: "10",
    brigade: "20-02",
    position: { latitude: 50.8, longitude: 16.3 },
  },
]);
assert.equal(flat.length, 2);
assert.deepEqual(flat[0], {
  fleetId: "352",
  line: "10",
  brigade: "20-1",
  lat: 50.77094,
  lon: 16.27484,
});
assert.equal(flat[1].fleetId, "27");
assert.equal(flat[1].lat, 50.8);

const wrapped = parseSipVehicles({
  vehicles: [
    { nrBoczny: "352", linia: "10", zadanie: "20/1", location: [16.27484, 50.77094] },
    { nrBoczny: 24, linia: "C", brygada: "C-01" },
  ],
});
assert.equal(wrapped.length, 2);
assert.equal(wrapped[0].fleetId, "352");
assert.equal(wrapped[0].brigade, "20-1");
assert.equal(wrapped[0].lat, 50.77094);
assert.equal(wrapped[0].lon, 16.27484);
assert.equal(wrapped[1].brigade, "C-1");

const geojson = parseSipVehicles({
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { fleet_number: 352, route_name: "10", brygada: "20-01" },
      geometry: { type: "Point", coordinates: [16.27484, 50.77094] },
    },
  ],
});
assert.equal(geojson.length, 1);
assert.equal(geojson[0].fleetId, "352");
assert.equal(geojson[0].lat, 50.77094);
assert.equal(geojson[0].lon, 16.27484);

const byNumber = parseSipVehicles({
  "352": { linia: "10", brygada: "20-01", lat: 50.77094, lon: 16.27484 },
  "27": { linia: "8", lat: 50.9, lon: 16.4 },
});
assert.equal(byNumber.length, 2);
assert.ok(byNumber.some((v) => v.fleetId === "352" && v.line === "10"));
assert.ok(byNumber.some((v) => v.fleetId === "27" && v.line === "8"));

const withIdFallback = parseSipVehicles([{ id: 352, linia: "10", lat: 50.77, lon: 16.27 }]);
assert.equal(withIdFallback.length, 1);
assert.equal(withIdFallback[0].fleetId, "352");

// Śmieci i obiekty bez cech pojazdu nie produkują przydziałów.
assert.deepEqual(parseSipVehicles({ foo: 1 }), []);
assert.deepEqual(parseSipVehicles(["x", 42, null]), []);
assert.deepEqual(parseSipVehicles([{ id: 12345 }]), []);
assert.deepEqual(parseSipVehicles(null), []);

/* ── Dopasowanie SIP ↔ feed ────────────────────────────────────────────── */

const sipWorkedExample: SipVehicle[] = [
  { fleetId: "352", line: "10", brigade: "20-1", lat: 50.77094, lon: 16.27484 },
];
const feedTransposed: FeedVehicleForMatch[] = [
  { vehicleId: "27", line: "10", brigade: "20-1", lat: 50.77094, lon: 16.27484 },
];
const byBrigade = matchAssignments(sipWorkedExample, feedTransposed);
assert.deepEqual(byBrigade.mismatches, [{ feedId: "27", physicalId: "352", via: "brigade" }]);
assert.deepEqual(byBrigade.agreements, []);

const agreed = matchAssignments(sipWorkedExample, [
  { vehicleId: "352", line: "10", brigade: "20-1", lat: 50.77094, lon: 16.27484 },
]);
assert.deepEqual(agreed.mismatches, []);
assert.deepEqual(agreed.agreements, ["352"]);

// Pozycja: ten sam numer pada na linii 10 ~55 m dalej; bliższy wóz innej
// linii (99 na „5") nie może przejąć dopasowania.
const byPosition = matchAssignments(
  [{ fleetId: "352", line: "10", lat: 50.77094, lon: 16.27484 }],
  [
    { vehicleId: "99", line: "5", lat: 50.77094, lon: 16.27484 },
    { vehicleId: "27", line: "10", lat: 50.77144, lon: 16.27484 },
  ],
);
assert.deepEqual(byPosition.mismatches, [{ feedId: "27", physicalId: "352", via: "position" }]);

// Za daleko (>250 m) — brak dopasowania, brak fałszywej pary.
const tooFar = matchAssignments(
  [{ fleetId: "352", line: "10", lat: 50.77094, lon: 16.27484 }],
  [{ vehicleId: "27", line: "10", lat: 50.77594, lon: 16.27484 }],
);
assert.deepEqual(tooFar.mismatches, []);
assert.deepEqual(tooFar.agreements, []);

// Zduplikowana brygada w feedzie: dopasowanie po brygadzie wyłączone,
// a bez pozycji SIP nie ma czym dopasować.
const duplicated = matchAssignments(
  [{ fleetId: "352", line: "10", brigade: "20-1" }],
  [
    { vehicleId: "27", line: "10", brigade: "20-1" },
    { vehicleId: "28", line: "10", brigade: "20-1" },
  ],
);
assert.deepEqual(duplicated.mismatches, []);

/* ── Progi promocji ────────────────────────────────────────────────────── */

const t0 = 1_700_000_000_000;
const stats = (over: Partial<Parameters<typeof shouldPromote>[0]> = {}) => ({
  mismatchCount: PROMOTION_MIN_MISMATCHES,
  agreeCount: 0,
  firstSeenMs: t0,
  lastSeenMs: t0 + 91 * 60_000,
  ...over,
});
const noActive = new Set<string>();

assert.equal(
  shouldPromote(
    stats({ mismatchCount: PROMOTION_MIN_MISMATCHES - 1 }),
    "27",
    "352",
    noActive,
    noActive,
    0,
  ),
  false,
  "za mało obserwacji",
);
assert.equal(
  shouldPromote(stats({ lastSeenMs: t0 + 89 * 60_000 }), "27", "352", noActive, noActive, 0),
  false,
  "za krótki rozstęp w czasie",
);
assert.equal(
  shouldPromote(stats({ agreeCount: 3 }), "27", "352", noActive, noActive, 0),
  false,
  "zbyt wiele zgodności względem niezgodności",
);
assert.equal(shouldPromote(stats({ agreeCount: 2 }), "27", "352", noActive, noActive, 0), true);
assert.equal(
  shouldPromote(stats(), "27", "352", new Set(["27"]), noActive, 0),
  false,
  "feed zajęty",
);
assert.equal(
  shouldPromote(stats(), "27", "352", noActive, new Set(["352"]), 0),
  false,
  "fizyczny zajęty",
);
assert.equal(shouldPromote(stats(), "27", "352", noActive, noActive, 12), false, "cap par");

/* ── Odkrywanie endpointów z JS SIP ───────────────────────────────────── */

const candidates = discoverCandidateUrls(
  [
    `<script src="/static/js/main.js"></script>`,
    `fetch("/api/v1/vehicles?live=1"); const u = 'https://rozklad.walbrzych.eu/api/positions'; load("/static/app.js"); const evil = "https://obcy.example/api/vehicles";`,
  ],
  "https://rozklad.walbrzych.eu/",
);
assert.ok(candidates.some((u) => u === "https://rozklad.walbrzych.eu/api/v1/vehicles?live=1"));
assert.ok(candidates.some((u) => u === "https://rozklad.walbrzych.eu/api/positions"));
assert.ok(!candidates.some((u) => u.includes("app.js") || u.includes("obcy.example")));

/* ── Frontend: scalanie korekt dynamicznych ze statycznymi ─────────────── */

assert.equal(correctVehicleId("999"), "999");
setDynamicVehicleCorrections({ "999": "1000", "1000": "999", "414": "777", "55": "55" });
assert.equal(correctVehicleId("999"), "1000", "dynamiczna para działa");
assert.equal(correctVehicleId("1000"), "999");
assert.equal(correctVehicleId("414"), "777", "ręczna korekta z serwera wygrywa ze statyczną mapą");
assert.equal(correctVehicleId("202"), "202", "wozy spoza par bez zmian");
setDynamicVehicleCorrections(null);
assert.equal(correctVehicleId("999"), "999", "reset dynamicznych");
assert.equal(correctVehicleId("414"), "26", "statyczna nadal trzyma");

/* ── Ręczne korekty numerów (planista wg myBus): walidacja wejścia ─────── */

assert.deepEqual(parseVehicleNumberOverrideInput({ feedNumber: "0352", trueNumber: "#27" }), {
  feedNumber: "352",
  trueNumber: "27",
});
assert.deepEqual(parseVehicleNumberOverrideInput({ feedId: 500, physicalId: 600 }), {
  feedNumber: "500",
  trueNumber: "600",
});
assert.equal(parseVehicleNumberOverrideInput({ feedNumber: "352", trueNumber: "352" }), null);
assert.equal(parseVehicleNumberOverrideInput({ feedNumber: "", trueNumber: "27" }), null);
assert.equal(parseVehicleNumberOverrideInput({ feedNumber: "nie numer!", trueNumber: "27" }), null);
assert.equal(parseVehicleNumberOverrideInput(null), null);
assert.equal(parseVehicleNumberOverrideInput("352"), null);

console.log(
  "OK: cross-check SIP/myBus — parsowanie, dopasowanie po brygadzie/pozycji, progi promocji, odkrywanie endpointów, scalanie korekt i ręczne korekty numerów",
);
