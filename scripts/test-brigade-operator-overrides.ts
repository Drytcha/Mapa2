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
  dayTypeForDateKey,
  dayTypeForServiceId,
  listBrigadeOperatorOverrides,
  normalizeOverrideDateKey,
  removeBrigadeOperatorOverride,
  resolveBrigadeOperatorOverride,
  resolveFromRanges,
  brigadeOverridesApiUrl,
  setBrigadeOperatorOverride,
  setBrigadeOperatorOverridesFromServer,
} from "../src/lib/engine/brigadeOperatorOverrides.ts";
import {
  formatBrigadeSlashCode,
  normalizeOverrideDateKey as normalizeWorkerOverrideDateKey,
  parseOverrideInput,
} from "../worker/brigadeOverrides.ts";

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
  { fromDate: "2026-01-01", operator: "mzuk" as const, dayType: "all" as const },
  { fromDate: "2026-12-01", operator: "ska" as const, dayType: "all" as const },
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

/* ── Warstwa serwerowa: współdzielone oznaczenia wygrywają z lokalnymi ────── */

setBrigadeOperatorOverridesFromServer([
  { brigade: "30-1", fromDate: "20261201", operator: "mzuk" },
  { brigade: "", fromDate: "2026-12-01", operator: "ska" },
  { brigade: "9/01", fromDate: "2026-02-30", operator: "ska" },
  { brigade: "5/02", fromDate: "2026-01-01", operator: "xxx" },
]);
assert.equal(
  resolveBrigadeOperatorOverride("30/01", "2026-12-05"),
  "mzuk",
  "serwer: kanoniczny kod i data",
);
assert.equal(
  resolveDutyOperator("388_RS", "30/01", "2026-12-15"),
  "mzuk",
  "oznaczenie serwerowe wygrywa z paczką GTFS",
);
assert.equal(
  resolveBrigadeOperatorOverride("9/01", "2026-12-05"),
  undefined,
  "nieistniejąca data odrzucona",
);
assert.equal(
  resolveBrigadeOperatorOverride("5/02", "2026-12-05"),
  undefined,
  "nieznany operator odrzucony",
);

// Konflikt lokalny↔serwer: wygrywa serwer; po wycofaniu serwera wraca lokalny.
setBrigadeOperatorOverride("30/01", "ska", "2026-12-01");
assert.equal(
  resolveBrigadeOperatorOverride("30/01", "2026-12-05"),
  "mzuk",
  "serwer wygrywa z lokalnym dla tej samej pary",
);
setBrigadeOperatorOverridesFromServer([]);
assert.equal(
  resolveBrigadeOperatorOverride("30/01", "2026-12-05"),
  "ska",
  "bez warstwy serwerowej wraca oznaczenie lokalne",
);
removeBrigadeOperatorOverride("30/01", "2026-12-01");
assert.deepEqual(listBrigadeOperatorOverrides(), []);

// URL API kończy się na ścieżce endpointu (względny bez origina Workera w env).
assert.ok(brigadeOverridesApiUrl().endsWith("/api/brigade-operator-overrides"));

/* ── Czysta walidacja Workera (worker/brigadeOverrides.ts) ────────────────── */

assert.equal(formatBrigadeSlashCode("20-1"), "20/01");
assert.equal(formatBrigadeSlashCode("20/01"), "20/01");
assert.equal(formatBrigadeSlashCode("6-2"), "6/02");
assert.equal(formatBrigadeSlashCode(" a:3 "), "A/03");
assert.equal(formatBrigadeSlashCode("WY"), "WY");
assert.equal(formatBrigadeSlashCode(""), null);
assert.equal(formatBrigadeSlashCode(null), null);
assert.equal(formatBrigadeSlashCode("x".repeat(33)), null);
assert.equal(normalizeWorkerOverrideDateKey("2026-12-01"), "2026-12-01");
assert.equal(normalizeWorkerOverrideDateKey("20261201"), "2026-12-01");
assert.equal(normalizeWorkerOverrideDateKey("2026-02-30"), null);
assert.deepEqual(parseOverrideInput({ brigade: "30-1", fromDate: "20261201", operator: "ska" }), {
  brigade: "30/01",
  fromDate: "2026-12-01",
  operator: "ska",
  dayType: "all",
});
assert.deepEqual(
  parseOverrideInput({ brigade: "30/01", fromDate: "2026-12-01", operator: "mzuk", dayType: "NS" }),
  { brigade: "30/01", fromDate: "2026-12-01", operator: "mzuk", dayType: "NS" },
);
assert.equal(
  parseOverrideInput({ brigade: "30/01", fromDate: "2026-12-01", operator: "ska", dayType: "XX" }),
  null,
);
assert.equal(
  parseOverrideInput({ brigade: "30/01", fromDate: "2026-12-01", operator: "xxx" }),
  null,
);
assert.equal(parseOverrideInput(null), null);

/* ── Zakresy dni: oznaczenie tylko roboczy / sobota / niedziela+święta ────── */

assert.equal(dayTypeForServiceId("388_RS"), "RS");
assert.equal(dayTypeForServiceId("388_SO"), "SO");
assert.equal(dayTypeForServiceId("388_NS"), "NS");
assert.equal(dayTypeForServiceId("388_NH"), "NS", "niedziela handlowa liczy się jak niedziela");
assert.equal(dayTypeForServiceId("388"), null);
assert.equal(dayTypeForServiceId(null), null);
assert.equal(dayTypeForDateKey("2026-12-05"), "SO", "2026-12-05 to sobota");
assert.equal(dayTypeForDateKey("2026-12-06"), "NS", "2026-12-06 to niedziela");
assert.equal(dayTypeForDateKey("2026-12-07"), "RS", "2026-12-07 to poniedziałek");
assert.equal(dayTypeForDateKey("nie-data"), null);

// Wszystkie dni od stycznia, potem MZUK dla wszystkich od grudnia i ŚKA
// tylko dla sobót od grudnia (przy tej samej dacie zakres dni wygrywa).
setBrigadeOperatorOverride("30/01", "ska", "2026-01-01");
setBrigadeOperatorOverride("30/01", "mzuk", "2026-12-01");
setBrigadeOperatorOverride("30/01", "ska", "2026-12-01", "SO");
assert.equal(
  resolveBrigadeOperatorOverride("30/01", "2026-12-05", "SO"),
  "ska",
  "sobota: zakres dni wygrywa z ogólnym",
);
assert.equal(
  resolveBrigadeOperatorOverride("30/01", "2026-12-07", "RS"),
  "mzuk",
  "roboczy: zakres ogólny",
);
assert.equal(
  resolveBrigadeOperatorOverride("30/01", "2026-11-28", "SO"),
  "ska",
  "sobota przed grudniem: styczniowy zakres ogólny",
);
assert.equal(
  resolveBrigadeOperatorOverride("30/01", "2026-12-05"),
  "ska",
  "bez typu: sobota wyznaczona z daty",
);
assert.equal(
  resolveBrigadeOperatorOverride("30/01", "2026-12-07"),
  "mzuk",
  "bez typu: poniedziałek wyznaczony z daty",
);
// Przez resolwery usług GTFS: sufiks usługi decyduje o zakresie.
assert.equal(
  resolveDutyOperator("388_SO", "30/01", "2026-12-15"),
  "ska",
  "usługa sobotnia widzi zakres SO",
);
assert.equal(
  resolveDutyOperator("388_RS", "30/01", "2026-12-15"),
  "mzuk",
  "usługa robocza widzi zakres ogólny",
);
assert.equal(await resolveDutyOperatorForDate("20261205", "30/01", ["388_SO"]), "ska");
assert.equal(await resolveDutyOperatorForDate("20261207", "30/01", ["388_RS"]), "mzuk");

// Lista pokazuje zakresy; usunięcie jednego zakresu zostawia pozostałe.
const scoped = listBrigadeOperatorOverrides().filter((e) => e.brigade === "30/01");
assert.equal(scoped.length, 3);
assert.ok(
  scoped.some((e) => e.dayType === "SO" && e.operator === "ska" && e.fromDate === "2026-12-01"),
);
removeBrigadeOperatorOverride("30/01", "2026-12-01", "SO");
assert.equal(
  resolveBrigadeOperatorOverride("30/01", "2026-12-05", "SO"),
  "mzuk",
  "po usunięciu zakresu SO wraca ogólny",
);
removeBrigadeOperatorOverride("30/01", "2026-12-01");
removeBrigadeOperatorOverride("30/01", "2026-01-01");
assert.deepEqual(listBrigadeOperatorOverrides(), []);

console.log(
  "OK: oznaczenia brygada→firma od dnia — zakresy dat i dni (roboczy/sobota/niedziela), pierwszeństwo nad automatem, warstwa serwerowa (Worker) i walidacja",
);
