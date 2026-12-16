/**
 * Roster przewoźników per kursówka (ŚKA / MZUK) — spójność danych i regresja.
 *
 * Zgłoszenie dyspozytora (2026-12-02): „15/02 pokazuje na ŚKA, a jest na MZUK”
 * — doprecyzowanie: tylko w dni robocze (wariant `RS`). Roster odświeżony z
 * paczek tego samego dnia mówi to samo dla 388_RS (15/02 = MZUK), a zmienia
 * 18/02 w RS (MZUK → ŚKA) i gubi wydanie 387_* (listopad) — patrz `ZMIANY.md`.
 * Przewoźnik brygady nie pochodzi z GTFS ani z GPS — aplikacja czyta go z
 * **wbudowanego** rostera, który w statycznej witrynie (GitHub Pages) nie ma
 * skąd się odświeżyć (`refreshOperatorRosterFromServer` wraca przy
 * `STATIC_PAGES`). Roster żyje w dwóch plikach, które muszą mówić to samo:
 *
 * - `src/data/live-duty-operators.json` — płaska mapa `usługa|kursówka` →
 *   przewoźnik; jedzie w głównym chunku, bo `resolveDutyOperator` działa
 *   synchronicznie od pierwszej klatki,
 * - `src/data/live-duty-snapshot.json` — `dutyOperators` (ta sama mapa) oraz
 *   `patterns[].duties[kod].operator` dla wzorców typów dni.
 *
 * Gdyby te trzy miejsca się rozjechały, panel brygad pokazywałby jednego
 * przewoźnika, a PDF kursówki drugiego — zależnie od tego, która ścieżka
 * wygrała. Dlatego test porównuje je **między sobą**, a nie tylko z oczekiwaną
 * wartością.
 *
 * Skąd bierze się roster: z dwóch paczek po jednym przewoźniku z
 * gtfs.walbrzych.eu („1 - SKA”, „2 - MZUK”) — `service_id|block_id` z `trips.txt`,
 * tak jak w pierwotnym proxy Next.js. Odświeża go `npm run duty:operators`
 * (`scripts/build-duty-operators.ts`, reguła w `scripts/lib/dutyOperatorSplit.ts`,
 * test `npm run test:duty-operator-split`), a korekty ręczne (np. 15/02 w RS)
 * są jawnie zadeklarowane w `src/data/duty-operator-overrides.json`.
 *
 * Osobno: przewoźnik jest wypiekany w kursy w czasie parsowania GTFS
 * (`operatorKey` w sparsowanej bazie, cache `PARSED_KV_KEY` w IndexedDB), więc
 * korekta rostera wymaga podbicia `DUTY_SCHEMA_VERSION` — inaczej przeglądarka
 * z gotową bazą tej samej paczki pokazywałaby stare ŚKA do 12 h.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

type Operator = "ska" | "mzuk";
interface PatternDuty {
  operator?: Operator;
}
interface SnapshotPattern {
  id: string;
  duties: Record<string, PatternDuty>;
}
interface SnapshotFile {
  dutyOperators?: Record<string, Operator>;
  patterns: SnapshotPattern[];
  manualCorrections?: Array<{ duty: string; operator: Operator; at: string; reason: string }>;
}

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const operators = JSON.parse(await read("src/data/live-duty-operators.json")) as Record<
  string,
  Operator
>;
const snapshot = JSON.parse(await read("src/data/live-duty-snapshot.json")) as SnapshotFile;

// ── 1. Format: `<identyfikator rozkładu>|<linia>/<nn>` → ska|mzuk ──────────
assert.ok(Object.keys(operators).length > 100, "roster nie jest pusty");
for (const [key, op] of Object.entries(operators)) {
  assert.match(
    key,
    /^[A-Za-z0-9_]+\|[A-Z0-9]{1,3}\/\d{2}$/,
    `klucz w formacie usługa|kursówka: ${key}`,
  );
  assert.ok(op === "ska" || op === "mzuk", `wartość ska albo mzuk: ${key} → ${String(op)}`);
}

// ── 2. Ta sama mapa w obu plikach ───────────────────────────────────────────
assert.deepEqual(
  snapshot.dutyOperators,
  operators,
  "snapshot.dutyOperators jest tą samą mapą co live-duty-operators.json (kolejność bez znaczenia)",
);

// ── 3. Wzorce dni zgadzają się z mapą ───────────────────────────────────────
// `resolveDutyOperatorForDate` czyta najpierw `dutyOperators[pattern.id|kod]`,
// a dopiero potem `pattern.duties[kod].operator` — więc obie wartości muszą
// być równe, inaczej wynik zależy od tego, która ścieżka zadziała.
let patternDuties = 0;
for (const pattern of snapshot.patterns) {
  for (const [dashCode, duty] of Object.entries(pattern.duties)) {
    if (duty.operator !== "ska" && duty.operator !== "mzuk") continue;
    patternDuties += 1;
    const slashCode = dashCode.replace("-", "/");
    const fromMap = operators[`${pattern.id}|${slashCode}`];
    if (fromMap) {
      assert.equal(
        duty.operator,
        fromMap,
        `${pattern.id} ${slashCode}: wzorzec mówi ${duty.operator}, mapa mówi ${fromMap}`,
      );
    }
  }
}
assert.ok(patternDuties > 100, "wzorce dni zawierają przewoźników");

// ── 4. Regresja: 15/02 jest MZUK w dni robocze, ŚKA w SO/NS/NH ─────────────
// Doprecyzowanie dyspozytora: „tylko w dni robocze”. Warianty w rosterze:
// RS = dni robocze, SO = soboty, NS = niedziele i święta, NH = niedziele
// w okresie świątecznym. Roster ma więc różnych przewoźników per typ dnia
// (tak samo jak C/03 czy 5/02) — korekta musi być per wariant.
//
// Roster pochodzi z paczek „1 - SKA” i „2 - MZUK” (`npm run duty:operators`).
// Paczki zawierają tylko **bieżące** wydania rozkładu (po 30 listopada 2026
// nie ma już 387_*, zostało 388_*), więc sprawdzamy każdy wariant, który jest
// w rosterze, a nie sztywną liczbę kluczy.
const expected15 = (serviceId: string): Operator => (serviceId.endsWith("_RS") ? "mzuk" : "ska");
const services = new Set(Object.keys(operators).map((key) => key.slice(0, key.indexOf("|"))));
assert.ok(services.size >= 1, "roster zawiera co najmniej jeden identyfikator rozkładu");
const editions = new Set([...services].map((serviceId) => serviceId.replace(/_[A-Z]{2}$/, "")));
for (const edition of editions) {
  for (const dayType of ["RS", "SO", "NS", "NH"]) {
    assert.ok(services.has(`${edition}_${dayType}`), `wydanie ${edition} ma wariant ${dayType}`);
  }
}
const fifteenTwo = Object.entries(operators).filter(([key]) => key.endsWith("|15/02"));
assert.equal(
  fifteenTwo.length,
  services.size,
  "15/02 dla każdego service_id w rosterze (RS/SO/NS/NH)",
);
for (const [key, op] of fifteenTwo) {
  const serviceId = key.slice(0, key.indexOf("|"));
  assert.equal(
    op,
    expected15(serviceId),
    `${key} → ${expected15(serviceId)} (zgłoszenie 2026-12-02)`,
  );
}
for (const pattern of snapshot.patterns) {
  const duty = pattern.duties["15-02"];
  if (duty) assert.equal(duty.operator, expected15(pattern.id), `wzorzec ${pattern.id}: 15-02`);
}
// Pozostałe brygady linii 15 zostają przy ŚKA we wszystkich wariantach.
for (const code of ["15/01", "15/03", "15/04"]) {
  const ops = new Set(
    Object.entries(operators)
      .filter(([key]) => key.endsWith(`|${code}`))
      .map(([, op]) => op),
  );
  assert.deepEqual([...ops], ["ska"], `${code} nadal ŚKA (zmieniono tylko 15/02 w RS)`);
}
// Korekty ręczne są jawnie zadeklarowane w `duty-operator-overrides.json` i dla
// każdego pasującego wydania trafiają do `manualCorrections` (z przewoźnikiem
// z paczek w `before`) — także gdy paczki już mówią to samo.
const overridesFile = JSON.parse(await read("src/data/duty-operator-overrides.json")) as {
  overrides: Array<{ code: string; dayTypes?: string[]; operator: Operator; since: string }>;
};
const corrections = snapshot.manualCorrections ?? [];
for (const override of overridesFile.overrides) {
  for (const serviceId of services) {
    if (
      override.dayTypes &&
      !override.dayTypes.includes("*") &&
      !override.dayTypes.some((d) => serviceId.endsWith(`_${d}`))
    )
      continue;
    const entry = corrections.find(
      (c) => c.duty === override.code.replace("/", "-") && c.serviceId === serviceId,
    );
    assert.ok(entry, `manualCorrections: ${serviceId} ${override.code}`);
    assert.equal(
      entry.operator,
      override.operator,
      `manualCorrections: ${serviceId} ${override.code} → ${override.operator}`,
    );
    assert.equal(entry.at, override.since);
    assert.equal(
      entry.before,
      operators[`${serviceId}|${override.code}`] ?? null,
      "before = wartość z paczek przed korektą (lub null)",
    );
  }
}
assert.ok(
  corrections.some((c) => c.duty === "15-02" && c.operator === "mzuk" && c.dayType?.includes("RS")),
  "migawka opisuje korektę 15-02 z zakresem dni roboczych (provenance)",
);

// ── 5. Funkcje rozdzielcze: typ dnia decyduje ──────────────────────────────
{
  const { resolveDutyOperator, resolveDutyOperatorForDate } =
    await import("../src/lib/engine/brigadeVerification.ts");
  // Dni robocze grudnia (388_RS) → MZUK; soboty (388_SO), niedziele (388_NH),
  // święta (388_NS) → ŚKA — dokładne dopasowanie w rosterze. Wydanie 387_*
  // (listopad) nie jest już w paczkach ani w rosterze, ale typ dnia znany z
  // sufiksu prowadzi do tego samego wariantu z 388_* (fallback per typ dnia).
  for (const svc of ["387_RS", "388_RS"]) {
    assert.equal(resolveDutyOperator(svc, "15-02"), "mzuk", `${svc} 15-02 → MZUK`);
  }
  for (const svc of ["387_SO", "387_NS", "387_NH", "388_SO", "388_NS", "388_NH"]) {
    assert.equal(resolveDutyOperator(svc, "15/02"), "ska", `${svc} 15/02 → ŚKA`);
  }
  assert.equal(resolveDutyOperator("388_RS", "15-01"), "ska", "15-01 bez zmian: ŚKA");
  assert.equal(operators["388_RS|C/03"], "ska", "C/03 w RS to ŚKA");
  assert.equal(
    resolveDutyOperator("399_NS", "C/03"),
    "mzuk",
    "nieznane wydanie, niedziela → C/03 z wariantu NS (MZUK), nie z RS",
  );
  assert.equal(
    resolveDutyOperator("399_XX", "15/02"),
    "mzuk",
    "nieznany sufiks typu dnia → jak bez usługi (RS)",
  );
  // Listopad (wzorce 387_* bez kluczy w rosterze) nadal rozwiązuje się przez
  // `patterns[].duties[].operator`: 2026-11-18 środa → MZUK, 2026-11-21 sobota → ŚKA.
  assert.equal(
    await resolveDutyOperatorForDate("20261118", "15-02"),
    "mzuk",
    "listopad, środa → MZUK (wzorzec 387_RS)",
  );
  assert.equal(
    await resolveDutyOperatorForDate("20261121", "15-02"),
    "ska",
    "listopad, sobota → ŚKA (wzorzec 387_SO)",
  );

  // Podanie daty: 2026-12-02 to środa, 2026-12-05 sobota, 2026-12-06 niedziela,
  // 2026-12-25 piątek świąteczny (NS). Bez aktywnych rozkładów funkcja znajduje
  // wzorzec po dacie — to ścieżka panelu brygad i PDF kursówki.
  assert.equal(await resolveDutyOperatorForDate("20261202", "15-02"), "mzuk", "środa → MZUK");
  assert.equal(await resolveDutyOperatorForDate("20261205", "15-02"), "ska", "sobota → ŚKA");
  assert.equal(await resolveDutyOperatorForDate("20261206", "15-02"), "ska", "niedziela → ŚKA");
  assert.equal(
    await resolveDutyOperatorForDate("20261225", "15-02"),
    "ska",
    "Boże Narodzenie → ŚKA",
  );
  // Z aktywnymi rozkładami (tak woła `brigades.ts`) — dokładne dopasowanie.
  assert.equal(
    await resolveDutyOperatorForDate("20261202", "15-02", ["388_RS"]),
    "mzuk",
    "aktywny 388_RS → MZUK",
  );
  assert.equal(
    await resolveDutyOperatorForDate("20261205", "15-02", ["388_SO"]),
    "ska",
    "aktywny 388_SO → ŚKA",
  );

  // Nieznany typ dnia (brak `service_id` albo nowe wydanie paczki): fallback
  // zakłada dni robocze (`RS`), a nie „pierwszy klucz w pliku” — dla 15/02 to
  // MZUK, dla C/03 (ŚKA w RS, MZUK w SO/NS/NH) — ŚKA.
  assert.equal(resolveDutyOperator(null, "15/02"), "mzuk", "bez usługi: 15/02 → MZUK (RS)");
  assert.equal(
    resolveDutyOperator("399_RS", "15-02"),
    "mzuk",
    "nieznane wydanie: 15-02 → MZUK (RS)",
  );
  assert.equal(operators["388_RS|C/03"], "ska", "C/03 w RS to ŚKA");
  assert.equal(
    resolveDutyOperator(null, "C/03"),
    "ska",
    "bez usługi: C/03 → ŚKA (RS, nie pierwszy klucz)",
  );
  // Aktualizacja rostru z sieci (tryb nie-statyczny): nowy wpis działa przez
  // dokładne dopasowanie, a fallback jest liczony tą samą regułą (pierwszy `RS`
  // w kolejności rostru — nie „ostatni zapis”, który mógłby być sobotni).
  const { updateDynamicDutyOperators } = await import("../src/lib/engine/brigadeVerification.ts");
  updateDynamicDutyOperators({ "399_SO|15/02": "mzuk" });
  assert.equal(
    resolveDutyOperator("399_SO", "15/02"),
    "mzuk",
    "nowy wpis SO: dokładne dopasowanie",
  );
  assert.equal(
    resolveDutyOperator(null, "15/02"),
    "mzuk",
    "fallback nadal z RS, nie z dopisanego SO",
  );
  assert.equal(
    resolveDutyOperator("399_NS", "15/02"),
    "ska",
    "inny typ dnia niż dopisany SO → wariant NS z rosteru (ŚKA)",
  );
}

// ── 6. Sparsowana baza z IndexedDB nie może przetrwać korekty ──────────────
// Przewoźnik kursu liczony jest przy parsowaniu i ląduje w `PARSED_KV_KEY`
// wraz z `DUTY_SCHEMA_VERSION`. Wersja sprzed korekty to v4 — cokolwiek nowszego
// unieważnia stary cache; wrócenie do v4 oznacza, że ktoś cofnął podbicie.
{
  const store = await read("src/lib/engine/gtfsStore.ts");
  const version = store.match(/export const DUTY_SCHEMA_VERSION = "([^"]+)";/)?.[1];
  assert.ok(version, "DUTY_SCHEMA_VERSION jest zdefiniowana");
  assert.notEqual(
    version,
    "walbrzych-eu-st-387-388-v4-full",
    "wersja cache sparsowanej bazy jest nowsza niż sprzed odświeżenia rostera",
  );
  assert.match(store, /v5[\s\S]{0,400}15\/02/, "komentarz przy wersji wyjaśnia korektę 15/02");
  assert.match(store, /v5[\s\S]{0,400}18\/02/, "komentarz przy wersji wyjaśnia zmianę 18/02");
}

console.log(
  `OK: roster przewoźników — ${Object.keys(operators).length} kluczy (${[...services].join(", ")}), mapa = wzorce, korekty = manualCorrections, 15/02 → MZUK w dni robocze, fallback per typ dnia`,
);
