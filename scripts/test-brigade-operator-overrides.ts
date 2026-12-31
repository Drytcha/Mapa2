/**
 * Ręczne oznaczenia „brygada od dnia należy do firmy" (panel brygad):
 * zakresy dat po stronie danych (`brigadeOperatorOverrides`) oraz ich
 * pierwszeństwo nad automatycznym wyznaczaniem przewoźnika z paczek GTFS
 * (`resolveDutyOperator*` w `brigadeVerification`).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import BrigadeOperatorOverrideEditor from "../src/components/BrigadeOperatorOverrideEditor.tsx";
import { majorUpdate } from "../src/config/majorUpdate.ts";
import {
  resolveDutyOperator,
  resolveDutyOperatorForDate,
} from "../src/lib/engine/brigadeVerification.ts";
import {
  BRIGADE_DEFAULT_RULE_KEY,
  dayTypeForDateKey,
  dayTypeForServiceId,
  listBrigadeOperatorDefaults,
  listBrigadeOperatorOverrides,
  normalizeOverrideDateKey,
  removeBrigadeOperatorDefault,
  removeBrigadeOperatorOverride,
  describeBrigadeOperatorDefault,
  resolveBrigadeOperatorDefault,
  resolveBrigadeOperatorOverride,
  resolveBrigadeOperatorRule,
  resolveFromRanges,
  brigadeOverridesApiUrl,
  setBrigadeOperatorDefault,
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

/* ── Reguła domyślna: „reszta brygad od dnia" (1.01.2027 → ŚKA) ──────────── */

// Punkt odniesienia automatu dla brygady, której nikt nie oznaczył.
const autoOther = resolveDutyOperator("388_RS", "11/03", "2027-02-01");

setBrigadeOperatorDefault("ska", "2027-01-01");
assert.deepEqual(listBrigadeOperatorDefaults(), [
  { fromDate: "2027-01-01", operator: "ska", dayType: "all" },
]);

// Przed datą reguły obowiązuje automat, od daty — firma z reguły.
assert.equal(
  resolveDutyOperator("388_RS", "11/03", "2026-12-31"),
  autoOther,
  "dzień przed regułą: nadal automat GTFS",
);
assert.equal(
  resolveDutyOperator("388_RS", "11/03", "2027-01-01"),
  "ska",
  "pierwszy dzień reguły: ŚKA dla brygady bez własnego oznaczenia",
);
assert.equal(
  resolveDutyOperator("388_SO", "11/03", "2027-06-12"),
  "ska",
  "reguła działa też w soboty (zakres „wszystkie dni”)",
);
/* Sedno zgłoszenia: brygada, której paczka GTFS przypisuje MZUK, ale której
   nikt nie oznaczył ręcznie, po 1.01.2027 liczy się jako ŚKA. */
assert.equal(
  resolveDutyOperator("388_RS", "30/01", "2026-12-31"),
  "mzuk",
  "przed regułą: automat GTFS mówi MZUK",
);
assert.equal(
  resolveDutyOperator("388_RS", "30/01", "2027-01-05"),
  "ska",
  "od 1.01.2027 brygada MZUK bez własnego oznaczenia przechodzi na ŚKA",
);

assert.equal(await resolveDutyOperatorForDate("20270110", "11/03"), "ska");
assert.equal(await resolveDutyOperatorForDate("20270110", "11/03", ["388_RS"]), "ska");
assert.equal(resolveBrigadeOperatorDefault("20270110"), "ska");
assert.equal(resolveBrigadeOperatorDefault("20261231"), undefined);
assert.equal(resolveBrigadeOperatorRule("11/03", "20270110"), "ska");
assert.deepEqual(
  describeBrigadeOperatorDefault("20270110"),
  { operator: "ska", fromDate: "2027-01-01" },
  "panel pokazuje firmę i datę obowiązującej reguły",
);
assert.equal(describeBrigadeOperatorDefault("20261231"), null);

// Oznaczenie brygady wygrywa z regułą domyślną (MZUK zostaje MZUK).
setBrigadeOperatorOverride("11/03", "mzuk", "2027-01-01");
assert.equal(resolveBrigadeOperatorRule("11/03", "20270110"), "mzuk");
assert.equal(resolveDutyOperator("388_RS", "11/03", "20270110"), "mzuk");
assert.equal(
  resolveDutyOperator("388_RS", "11/04", "20270110"),
  "ska",
  "inna brygada dalej z reguły domyślnej",
);
removeBrigadeOperatorOverride("11/03", "2027-01-01");
assert.equal(resolveDutyOperator("388_RS", "11/03", "20270110"), "ska");

// Zakres dni: reguła tylko na soboty nie rusza dni roboczych.
setBrigadeOperatorDefault("mzuk", "2027-01-01", "SO");
assert.equal(resolveBrigadeOperatorDefault("2027-01-09", "SO"), "mzuk", "sobota: zakres SO");
assert.equal(
  resolveBrigadeOperatorDefault("2027-01-11", "RS"),
  "ska",
  "roboczy: zakres „wszystkie dni”",
);
assert.equal(
  resolveBrigadeOperatorDefault("2027-01-09"),
  "mzuk",
  "bez typu: sobota wyznaczona z daty",
);
// Usunięcie zakresu SO zostawia ogólny (ŚKA).
removeBrigadeOperatorDefault("2027-01-01", "SO");
assert.equal(resolveBrigadeOperatorDefault("2027-01-09", "SO"), "ska");
assert.deepEqual(listBrigadeOperatorDefaults(), [
  { fromDate: "2027-01-01", operator: "ska", dayType: "all" },
]);

// Reguła domyślna nie zaśmieca listy oznaczeń pojedynczych brygad.
assert.deepEqual(listBrigadeOperatorOverrides(), []);

// Walidacja wejścia reguły.
assert.throws(() => setBrigadeOperatorDefault("ska", "2027-02-30"), /poprawną datę/);

// Warstwa serwerowa: reguła domyślna jedzie tym samym API co oznaczenia brygad
// (zarezerwowany kod „*”), więc jest współdzielona bez zmian w schemacie D1.
assert.equal(BRIGADE_DEFAULT_RULE_KEY, "*");
assert.equal(formatBrigadeSlashCode(BRIGADE_DEFAULT_RULE_KEY), "*", "Worker akceptuje kod reguły");
assert.deepEqual(parseOverrideInput({ brigade: "*", fromDate: "2027-01-01", operator: "ska" }), {
  brigade: "*",
  fromDate: "2027-01-01",
  operator: "ska",
  dayType: "all",
});
setBrigadeOperatorOverridesFromServer([{ brigade: "*", fromDate: "2027-01-01", operator: "mzuk" }]);
assert.equal(
  resolveBrigadeOperatorDefault("20270110"),
  "mzuk",
  "reguła z serwera wygrywa z lokalną (ta sama data i zakres)",
);
assert.equal(listBrigadeOperatorDefaults()[0]?.operator, "mzuk");
assert.deepEqual(listBrigadeOperatorOverrides(), [], "kod „*” nie jest brygadą na liście");
setBrigadeOperatorOverridesFromServer([]);
assert.equal(
  resolveBrigadeOperatorDefault("20270110"),
  "ska",
  "po wycofaniu serwera wraca lokalna",
);

// Sprzątanie: bez reguły wraca automat GTFS.
removeBrigadeOperatorDefault("2027-01-01");
assert.equal(resolveBrigadeOperatorDefault("20270110"), undefined);
assert.deepEqual(listBrigadeOperatorDefaults(), []);
assert.equal(resolveDutyOperator("388_RS", "11/03", "2027-01-10"), autoOther);

/* ── Guzik „zmień firmę" przy kursówce i panel reguły w UI ────────────────── */

const brigadesPanelSource = readFileSync("src/components/BrigadesPanel.tsx", "utf8");
assert.ok(
  brigadesPanelSource.includes('data-testid="duty-operator-toggle"'),
  "nagłówek kursówki ma guzik zmiany firmy",
);
assert.ok(
  brigadesPanelSource.includes("const toggleDutyOperator = async () =>"),
  "guzik przełącza firmę przez tę samą ścieżkę zapisu co select „Firma”",
);
// Edytowanie firmy brygad należy do służby: zwykły użytkownik nie ma własnych
// ustawień, które przykrywałyby wspólne oznaczenia planisty (konflikt ról).
assert.ok(
  brigadesPanelSource.includes("getStoredStaffSession"),
  "panel brygad sprawdza sesję służbową przed pokazaniem ustawień firmy",
);
assert.match(
  brigadesPanelSource,
  /\{isStaff && \(\s*<BrigadeOperatorOverrideEditor/,
  "panel oznaczeń firmy (brygada + data) jest tylko dla służby",
);
assert.equal(
  (brigadesPanelSource.match(/isStaff && !selected\.unassigned/g) ?? []).length,
  3,
  "guzik „→ ŚKA/MZUK” oraz selecty „Firma” i „Zakres” są tylko dla służby",
);
assert.ok(
  brigadesPanelSource.includes('selected.operatorKey === "mzuk" ? "ska" : "mzuk"'),
  "guzik przełącza MZUK ↔ ŚKA (a nie tylko w jedną stronę)",
);
assert.ok(
  brigadesPanelSource.includes('data-testid="duty-default-rule"'),
  "panel brygad pokazuje pigułkę z obowiązującą regułą domyślną",
);

const overrideEditorSource = readFileSync(
  "src/components/BrigadeOperatorOverrideEditor.tsx",
  "utf8",
);
assert.ok(
  overrideEditorSource.includes("setBrigadeOperatorDefault"),
  "preset zapisuje regułę domyślną (nie pojedyncze brygady)",
);

// Render panelu (SSR): sekcja „reszta brygad" i preset są w interfejsie,
// a domyślna data podpowiada dzień panelu.
const editorHtml = renderToStaticMarkup(
  React.createElement(BrigadeOperatorOverrideEditor, { dateId: "20270101" }),
);
assert.ok(editorHtml.includes("Reszta brygad od dnia"), "panel ma ustawienie dla reszty brygad");
assert.ok(editorHtml.includes("Ustaw dla reszty"), "panel ma przycisk zapisu reguły domyślnej");
assert.ok(editorHtml.includes("ŚKA od 1.01.2027"), "panel ma gotowy preset 1.01.2027 → ŚKA");
assert.ok(
  editorHtml.includes('value="2027-01-01"'),
  "data reguły domyślnej podpowiada dzień panelu",
);
assert.ok(
  editorHtml.includes("Firma brygady od dnia"),
  "oznaczanie pojedynczych brygad zostaje bez zmian",
);

/* ── Publikacja w „Co nowego?" (majorUpdate) ─────────────────────────────── */

// Nowe wydanie = nowy `id`, więc komunikat zobaczą wszyscy użytkownicy końcowi
// (służba ma własne widoki) — bez tego nikt nie wiedziałby o nowym podziale firm.
assert.match(majorUpdate.id, /firma-kursowki/, "wydanie ma własny identyfikator");
assert.ok(majorUpdate.changes.length >= 2, "komunikat opisuje firmy i regułę");
const releaseText = majorUpdate.changes.map(([title, body]) => `${title} ${body}`).join(" ");
assert.ok(releaseText.includes("ŚKA"), "komunikat mówi o firmach MZUK/ŚKA");
assert.ok(/1\.01\.2027/.test(releaseText), "komunikat opisuje regułę od 1.01.2027");
assert.ok(/planista/i.test(releaseText), "komunikat mówi, że firmę ustala planista");
assert.ok(
  !/zaloguj|bez logowania/i.test(releaseText),
  "komunikat nie obiecuje użytkownikowi własnych zmian firmy",
);

console.log(
  "OK: oznaczenia brygada→firma od dnia — zakresy dat i dni (roboczy/sobota/niedziela), reguła domyślna „reszta brygad od dnia” (1.01.2027 → ŚKA), pierwszeństwo nad automatem, warstwa serwerowa (Worker), guzik zmiany firmy przy kursówce i walidacja",
);
