/**
 * Ręczne oznaczenia „brygada od dnia należy do firmy" (panel brygad):
 * zakresy dat po stronie danych (`brigadeOperatorOverrides`) oraz ich
 * pierwszeństwo nad automatycznym wyznaczaniem przewoźnika z paczek GTFS
 * (`resolveDutyOperator*` w `brigadeVerification`).
 */
import assert from "node:assert/strict";
import {
  resolveDutyOperator,
  resolveDutyOperatorForDate,
} from "../src/lib/engine/brigadeVerification.ts";
import {
  listBrigadeOperatorOverrides,
  normalizeOverrideDateKey,
  removeBrigadeOperatorOverride,
  resolveBrigadeOperatorOverride,
  resolveFromRanges,
  setBrigadeOperatorOverride,
} from "../src/lib/engine/brigadeOperatorOverrides.ts";

/* ── Normalizacja dat ──────────────────────────────────────────────────── */

assert.equal(normalizeOverrideDateKey("2026-12-29"), "2026-12-29");
assert.equal(normalizeOverrideDateKey("20261229"), "2026-12-29");
assert.equal(normalizeOverrideDateKey("2026-02-30"), null);
assert.equal(normalizeOverrideDateKey("2026-13-01"), null);
assert.equal(normalizeOverrideDateKey("abc"), null);
assert.equal(normalizeOverrideDateKey(null), null);
assert.equal(normalizeOverrideDateKey(""), null);

/* ── Czyste rozwiązywanie zakresów ─────────────────────────────────────── */

const ranges = [
  { fromDate: "2026-01-01", operator: "mzuk" as const },
  { fromDate: "2026-12-01", operator: "ska" as const },
];
assert.equal(resolveFromRanges(ranges, "2025-12-31"), undefined, "przed pierwszym zakresem");
assert.equal(resolveFromRanges(ranges, "2026-01-01"), "mzuk", "pierwszy dzień zakresu");
assert.equal(resolveFromRanges(ranges, "2026-11-30"), "mzuk", "dzień przed zmianą firmy");
assert.equal(resolveFromRanges(ranges, "2026-12-01"), "ska", "dzień zmiany firmy");
assert.equal(resolveFromRanges(ranges, "2027-06-15"), "ska", "ostatni zakres bez końca");
assert.equal(resolveFromRanges(undefined, "2026-12-01"), undefined);
assert.equal(resolveFromRanges(ranges, null), undefined);

/* ── Integracja: oznaczenie wygrywa z automatem, ale tylko od swojej daty ── */

// Punkt odniesienia: przewoźnik 30/01 wg mapy z paczek GTFS, zanim cokolwiek oznaczymy.
const defaultBefore = resolveDutyOperator("388_RS", "30/01", "2026-11-15");

setBrigadeOperatorOverride("30-01", "ska", "2026-12-01");
assert.equal(resolveBrigadeOperatorOverride("30/01", "2026-11-30"), undefined);
assert.equal(resolveBrigadeOperatorOverride("30/01", "2026-12-01"), "ska");
assert.equal(
  resolveBrigadeOperatorOverride("30-01", "20261215"),
  "ska",
  "format YYYYMMDD też działa",
);
assert.equal(resolveDutyOperator("388_RS", "30/01", "2026-12-15"), "ska");
assert.equal(
  resolveDutyOperator("388_RS", "30/01", "2026-11-15"),
  defaultBefore,
  "przed datą oznaczenia nadal obowiązuje automat",
);
assert.equal(await resolveDutyOperatorForDate("20261215", "30/01"), "ska");
assert.equal(await resolveDutyOperatorForDate("20261215", "30/01", ["388_RS"]), "ska");

// Równoległe oznaczenie innej brygady nie wpływa na 30/01.
setBrigadeOperatorOverride("5/02", "mzuk", "2026-12-10");
assert.equal(resolveBrigadeOperatorOverride("5/02", "2026-12-10"), "mzuk");
assert.equal(resolveBrigadeOperatorOverride("30/01", "2026-12-10"), "ska");

// Nadpisanie zakresu z tą samą datą startu.
setBrigadeOperatorOverride("30/01", "mzuk", "2026-12-01");
assert.equal(resolveBrigadeOperatorOverride("30/01", "2026-12-05"), "mzuk");

// Lista do UI zawiera oba oznaczenia z bieżącymi wartościami.
const listed = listBrigadeOperatorOverrides();
assert.ok(
  listed.some((e) => e.brigade === "30/01" && e.fromDate === "2026-12-01" && e.operator === "mzuk"),
  `lista oznaczeń: ${JSON.stringify(listed)}`,
);
assert.ok(
  listed.some((e) => e.brigade === "5/02" && e.fromDate === "2026-12-10" && e.operator === "mzuk"),
);

// Błędne dane wejściowe są odrzucane z komunikatem dla UI.
assert.throws(() => setBrigadeOperatorOverride("30/01", "ska", "2026-02-30"), /poprawną datę/);
assert.throws(() => setBrigadeOperatorOverride("  ", "ska", "2026-12-01"), /numer brygady/);

// Usunięcie zakresu wraca do automatu.
removeBrigadeOperatorOverride("30/01", "2026-12-01");
assert.equal(resolveBrigadeOperatorOverride("30/01", "2026-12-15"), undefined);
assert.equal(resolveDutyOperator("388_RS", "30/01", "2026-12-15"), defaultBefore);
removeBrigadeOperatorOverride("5/02", "2026-12-10");
assert.deepEqual(listBrigadeOperatorOverrides(), []);

console.log(
  "OK: oznaczenia brygada→firma od dnia — zakresy dat, pierwszeństwo nad automatem, lista i usuwanie",
);
