/**
 * Podział kursówek na firmy (ŚKA / MZUK) z dwóch paczek przewoźników — test
 * regeneracji rostera „tak, jak na samym początku”.
 *
 * Roster (`src/data/live-duty-operators.json`) powstał z paczek
 * `1 - SKA` i `2 - MZUK` z gtfs.walbrzych.eu: `service_id|block_id` z każdej
 * `trips.txt`, wiersze MZUK nadpisują ŚKA. Test sprawdza, że nowy generator
 * (`scripts/build-duty-operators.ts` + `scripts/lib/dutyOperatorSplit.ts`)
 * odtwarza tę regułę **dokładnie** na syntetycznych paczkach (BOM, CRLF,
 * cudzysłowy w CSV, różna kolejność kolumn, formaty `15/02` / `15-2` / ` 15/2 `,
 * puste `block_id`), że korekty ręczne nakładają się per typ dnia z zapisem
 * provenance, oraz że cały CLI (strażnicy paczek, zapis obu plików, `--dry-run`,
 * `--check`, `--json`, `--full`) zachowuje się zgodnie z opisem.
 *
 * `npm run test:duty-operator-split`
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { strToU8, zipSync } from "fflate";
import {
  type DutyOperator,
  type DutySnapshotLike,
  MIN_DUTY_KEYS,
  MIN_KEYS_PER_PACKAGE,
  applyDutyOperatorOverrides,
  applyOperatorMapToSnapshot,
  describeOperatorPackage,
  diffRosters,
  parseTripsDutyKeys,
  rosterDiffSize,
  splitDutiesByOperator,
} from "./lib/dutyOperatorSplit";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(REPO_ROOT, "scripts", "build-duty-operators.ts");

function zipOf(files: Record<string, string>): Uint8Array {
  return zipSync(
    Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])),
  );
}

function runCli(args: string[]): { code: number; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, ["--import", "tsx", SCRIPT, ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  return { code: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

// ── 1. parseTripsDutyKeys: ta sama reguła, co pierwotne proxy ───────────────
// Paczka ŚKA: BOM, CRLF, nagłówek z `block_id` na końcu, cudzysłów z przecinkiem
// w `trip_headsign`, kursówki w trzech zapisach, pusty `block_id` i pusty
// `service_id` (pomijane), pusty `route_id` (nie ma znaczenia).
const SKA_TRIPS =
  "\uFEFFroute_id,service_id,trip_id,trip_headsign,block_id\r\n" +
  '15,387_RS,387_RS_15_02_a,"Wałbrzych, Główny",15/02\r\n' +
  "15,387_RS,387_RS_15_02_b,Szczawienko,15-2\r\n" +
  "15,387_SO,387_SO_15_02,Szczawienko, 15/2 \r\n" +
  "15,387_RS,387_RS_15_04,Szczawienko,15/04\r\n" +
  "15,387_SO,387_SO_15_04,Szczawienko,15/04\r\n" +
  ",387_RS,387_RS_C_03,Szczawienko,C/03\r\n" +
  "15,387_RS,387_RS_noblock,Szczawienko,\r\n" +
  "15,,387_RS_noservice,Szczawienko,12/01\r\n";
// Paczka MZUK: bez BOM, LF, inna kolejność kolumn, prosty CSV.
const MZUK_TRIPS =
  "service_id,block_id,trip_id\n" + "387_RS,5/01,m1\n" + "388_RS,5/01,m2\n" + "387_SO,15/04,m3\n";
const skaZip = zipOf({ "trips.txt": SKA_TRIPS, "routes.txt": "route_id\n15\n" });
const mzukZip = zipOf({ "trips.txt": MZUK_TRIPS });

assert.deepEqual(
  parseTripsDutyKeys(skaZip),
  [
    ["387_RS", "15/02"],
    ["387_RS", "15/02"],
    ["387_SO", "15/02"],
    ["387_RS", "15/04"],
    ["387_SO", "15/04"],
    ["387_RS", "C/03"],
  ],
  "wiersze trips.txt → (service_id, formatDutyCode(block_id)); puste service_id/block_id pominięte",
);
assert.deepEqual(
  parseTripsDutyKeys(mzukZip),
  [
    ["387_RS", "5/01"],
    ["388_RS", "5/01"],
    ["387_SO", "15/04"],
  ],
  "kolumny wyszukiwane po nagłówku, nie po pozycji",
);
assert.deepEqual(
  parseTripsDutyKeys(zipOf({ "stop_times.txt": "x\n" })),
  [],
  "bez trips.txt → brak kluczy",
);
assert.deepEqual(describeOperatorPackage(skaZip), { hasTrips: true, trips: 6, uniqueKeys: 5 });
assert.deepEqual(describeOperatorPackage(zipOf({ "stop_times.txt": "x\n" })), {
  hasTrips: false,
  trips: 0,
  uniqueKeys: 0,
});

// ── 2. splitDutiesByOperator: ŚKA najpierw, MZUK nadpisuje; kolejność kluczy ─
const raw = splitDutiesByOperator(skaZip, mzukZip);
assert.deepEqual(
  Object.entries(raw),
  [
    ["387_RS|15/02", "ska"],
    ["387_SO|15/02", "ska"],
    ["387_RS|15/04", "ska"],
    ["387_SO|15/04", "mzuk"], // kolizja: kursówka w obu paczkach → MZUK, pozycja z ŚKA
    ["387_RS|C/03", "ska"],
    ["387_RS|5/01", "mzuk"],
    ["388_RS|5/01", "mzuk"],
  ],
  "kolejność = pierwsze wystąpienie (ŚKA, potem nowe z MZUK), kolizje nadpisane przez MZUK",
);

// ── 3. Korekty ręczne: per typ dnia, z `before`, także nowe klucze ───────────
{
  const override = {
    code: "15/02",
    dayTypes: ["RS" as const],
    operator: "mzuk" as const,
    since: "2026-12-02",
    reason: "zgłoszenie dyspozytora",
  };
  const { map, applied } = applyDutyOperatorOverrides(raw, [override]);
  assert.deepEqual(
    Object.entries(map),
    [
      ["387_RS|15/02", "mzuk"], // ska → mzuk, pozycja zachowana
      ["387_SO|15/02", "ska"], // sobota bez zmian
      ["387_RS|15/04", "ska"],
      ["387_SO|15/04", "mzuk"],
      ["387_RS|C/03", "ska"],
      ["387_RS|5/01", "mzuk"],
      ["388_RS|5/01", "mzuk"],
      ["388_RS|15/02", "mzuk"], // nowy klucz: 388_RS jest w mapie, 15/02 nie było → dopisany na koniec
    ],
    "korekta RS zmienia tylko warianty _RS; brakujące klucze dopisane na końcu",
  );
  assert.deepEqual(
    applied.map((entry) => [entry.key, entry.before, entry.operator]),
    [
      ["387_RS|15/02", "ska", "mzuk"],
      ["388_RS|15/02", null, "mzuk"],
    ],
    "provenance: przewoźnik z paczek przed korektą (null = klucza nie było)",
  );
  assert.deepEqual(raw["387_RS|15/02"], "ska", "wejściowa mapa nie jest mutowana");

  // Paczki już mówią to samo → korekta jest no-op, ale nadal trafia do provenance.
  const noop = applyDutyOperatorOverrides(raw, [{ ...override, code: "5/01" }]);
  assert.deepEqual(noop.map, raw, "no-op nie zmienia mapy");
  assert.deepEqual(
    noop.applied.map((entry) => [entry.key, entry.before, entry.operator]),
    [
      ["387_RS|5/01", "mzuk", "mzuk"],
      ["388_RS|5/01", "mzuk", "mzuk"],
    ],
  );

  // Bez `dayTypes` (albo `*`) korekta dotyczy każdego wariantu dni w mapie.
  const every = applyDutyOperatorOverrides(raw, [
    { ...override, code: "15-2", operator: "ska", dayTypes: undefined },
  ]);
  assert.deepEqual(
    every.applied.map((entry) => [entry.key, entry.before]),
    [
      ["387_RS|15/02", "ska"],
      ["387_SO|15/02", "ska"],
      ["388_RS|15/02", null],
    ],
    "kod `15-2` normalizowany do `15/02`; brak dayTypes = wszystkie warianty (także 388_RS bez 15/02)",
  );
  assert.deepEqual(applyDutyOperatorOverrides(raw, undefined).applied, [], "brak korekt → pusto");
}

// ── 4. Zapis do migawki: ta sama mapa, operator we wzorcach, manualCorrections ─
{
  const untouched = { operator: "mzuk", servedLines: ["30"], windows: {} };
  const snapshot: DutySnapshotLike = {
    version: 3,
    patterns: [
      {
        id: "387_RS",
        dates: ["20261202"],
        duties: {
          "15-02": { operator: "ska", servedLines: ["15"], windows: { "15": [[400, 500]] } },
          "5-01": { operator: "ska", servedLines: ["5"], windows: {} },
          "30-01": untouched,
        },
      },
      {
        id: "387_SO",
        dates: ["20261205"],
        duties: { "15-02": { operator: "mzuk", servedLines: ["15"], windows: {} } },
      },
      {
        id: "399_RS",
        dates: [],
        duties: { "15-02": { operator: "ska", servedLines: ["15"], windows: {} } },
      },
    ],
    manualCorrections: [
      { duty: "stary", operator: "ska", at: "2020-01-01", reason: "do usunięcia" },
    ],
  };
  const { map, applied } = applyDutyOperatorOverrides(raw, [
    {
      code: "15/02",
      dayTypes: ["RS"],
      operator: "mzuk",
      since: "2026-12-02",
      reason: "zgłoszenie dyspozytora",
    },
  ]);
  const next = applyOperatorMapToSnapshot(snapshot, map, applied);
  assert.deepEqual(
    next.dutyOperators,
    map,
    "snapshot.dutyOperators = ta sama mapa (kolejność też)",
  );
  assert.deepEqual(Object.keys(next.dutyOperators ?? {}), Object.keys(map));
  assert.equal(next.patterns[0].duties["15-02"].operator, "mzuk", "387_RS 15-02 ← korekta");
  assert.deepEqual(
    next.patterns[0].duties["15-02"].windows,
    { "15": [[400, 500]] },
    "okna nietknięte",
  );
  assert.deepEqual(next.patterns[0].duties["15-02"].servedLines, ["15"], "linie nietknięte");
  assert.equal(next.patterns[0].duties["5-01"].operator, "mzuk", "387_RS 5-01 ← mapa (MZUK)");
  assert.equal(
    next.patterns[0].duties["30-01"],
    untouched,
    "kodu nie ma w mapie → stara wartość, ten sam obiekt",
  );
  assert.equal(
    next.patterns[1].duties["15-02"].operator,
    "ska",
    "387_SO 15-02 ← mapa (ŚKA w soboty)",
  );
  assert.equal(
    next.patterns[2].duties["15-02"].operator,
    "ska",
    "nieznany wzorzec 399_RS → bez zmian",
  );
  assert.deepEqual(next.manualCorrections, [
    {
      duty: "15-02",
      serviceId: "387_RS",
      operator: "mzuk",
      before: "ska",
      dayType: "RS (dni robocze)",
      at: "2026-12-02",
      reason: "zgłoszenie dyspozytora",
    },
    {
      duty: "15-02",
      serviceId: "388_RS",
      operator: "mzuk",
      before: null,
      dayType: "RS (dni robocze)",
      at: "2026-12-02",
      reason: "zgłoszenie dyspozytora",
    },
  ]);
  assert.equal(
    snapshot.patterns[0].duties["15-02"].operator,
    "ska",
    "wejściowa migawka nie jest mutowana",
  );

  const plain = applyOperatorMapToSnapshot(snapshot, raw, []);
  assert.equal("manualCorrections" in plain, false, "bez korekt pole manualCorrections znika");
  assert.equal(plain.patterns[0].duties["5-01"].operator, "mzuk");
}

// ── 5. diffRosters ────────────────────────────────────────────────────────────
{
  const diff = diffRosters(
    { "387_RS|15/02": "ska", "387_SO|99/01": "ska", "387_RS|5/01": "mzuk" },
    { "387_RS|15/02": "mzuk", "387_RS|5/01": "mzuk", "388_RS|15/02": "mzuk" },
  );
  assert.deepEqual(diff, {
    added: [{ key: "388_RS|15/02", to: "mzuk" }],
    removed: [{ key: "387_SO|99/01", from: "ska" }],
    changed: [{ key: "387_RS|15/02", from: "ska", to: "mzuk" }],
  });
  assert.equal(rosterDiffSize(diff), 3);
  assert.equal(rosterDiffSize(diffRosters({ "a|1/01": "ska" }, { "a|1/01": "ska" })), 0);
}

// ── 6. CLI end-to-end na syntetycznych paczkach (strażniki, zapis, --dry-run,
//       --check, --no-overrides, --full, --json) ───────────────────────────────
{
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "duty-operators-"));
  try {
    const dataDir = path.join(tmp, "src", "data");
    await fs.mkdir(dataDir, { recursive: true });
    const operatorsPath = path.join(dataDir, "live-duty-operators.json");
    const snapshotPath = path.join(dataDir, "live-duty-snapshot.json");
    const overridesPath = path.join(dataDir, "duty-operator-overrides.json");

    // Duże paczki: po 80 kursówek — ŚKA linie 1–8, MZUK linie 11–14 i 21–24 (bez 15) × typy dni,
    // czyli powyżej progów MIN_KEYS_PER_PACKAGE / MIN_DUTY_KEYS.
    const pad = (n: number): string => String(n).padStart(2, "0");
    const skaRows = ["route_id,service_id,trip_id,block_id"];
    for (const service of ["387_RS", "387_SO"]) {
      for (let line = 1; line <= 8; line += 1) {
        for (let nn = 1; nn <= 5; nn += 1)
          skaRows.push(`${line},${service},${service}_${line}_${nn},${line}/${pad(nn)}`);
      }
    }
    skaRows.push(
      "15,387_RS,t15a,15/02",
      "15,387_SO,t15b,15/02",
      "15,387_NS,t15c,15/02",
      "15,387_SO,t15d,15/04",
    );
    const mzukRows = ["service_id,block_id,trip_id"];
    for (const service of ["387_RS", "388_RS"]) {
      for (const line of [11, 12, 13, 14, 21, 22, 23, 24]) {
        for (let nn = 1; nn <= 5; nn += 1)
          mzukRows.push(`${service},${line}/${pad(nn)},${service}_${line}_${nn}`);
      }
    }
    mzukRows.push("387_RS,5/01,m5a", "388_RS,5/01,m5b", "387_SO,15/04,m15d");
    const bigSka = zipOf({ "trips.txt": skaRows.join("\r\n") });
    const bigMzuk = zipOf({ "trips.txt": mzukRows.join("\n") });
    const skaPath = path.join(tmp, "ska.zip");
    const mzukPath = path.join(tmp, "mzuk.zip");
    await fs.writeFile(skaPath, bigSka);
    await fs.writeFile(mzukPath, bigMzuk);

    const previous = {
      "387_RS|1/01": "ska",
      "387_RS|15/02": "ska",
      "387_SO|99/01": "ska",
    };
    const previousSnapshot = {
      version: 3,
      generatedAt: "2026-11-18T06:12:16.191Z",
      patterns: [
        {
          id: "387_RS",
          dates: ["20261202"],
          duties: {
            "15-02": { operator: "ska", servedLines: ["15"], windows: { "15": [[400, 500]] } },
            "1-01": { operator: "ska", servedLines: ["1"], windows: {} },
            "99-01": { operator: "mzuk", servedLines: ["99"], windows: {} },
          },
        },
        {
          id: "387_SO",
          dates: ["20261205"],
          duties: { "15-02": { operator: "mzuk", servedLines: ["15"], windows: {} } },
        },
        {
          id: "388_RS",
          dates: ["20261202"],
          duties: { "11-01": { operator: "ska", servedLines: ["11"], windows: {} } },
        },
      ],
      manualCorrections: [
        { duty: "stary", operator: "ska", at: "2020-01-01", reason: "do podmiany" },
      ],
    };
    await fs.writeFile(operatorsPath, JSON.stringify(previous));
    await fs.writeFile(snapshotPath, JSON.stringify(previousSnapshot));
    await fs.writeFile(
      overridesPath,
      JSON.stringify({
        overrides: [
          {
            code: "15/02",
            dayTypes: ["RS"],
            operator: "mzuk",
            since: "2026-12-02",
            reason: "Zgłoszenie dyspozytora: 15/02 w dni robocze jeździ dla MZUK.",
          },
        ],
      }),
    );
    const readOperators = async (): Promise<Record<string, DutyOperator>> =>
      JSON.parse(await fs.readFile(operatorsPath, "utf8")) as Record<string, DutyOperator>;
    const readSnapshot = async (): Promise<DutySnapshotLike> =>
      JSON.parse(await fs.readFile(snapshotPath, "utf8")) as DutySnapshotLike;
    const base = ["--ska", skaPath, "--mzuk", mzukPath, "--out-dir", tmp];

    // --dry-run --json: raport bez zapisu.
    const before = await fs.readFile(operatorsPath, "utf8");
    const dry = runCli([...base, "--dry-run", "--json"]);
    assert.equal(dry.code, 0, `dry-run exit 0\n${dry.stderr}`);
    const report = JSON.parse(dry.stdout) as {
      packages: Record<"ska" | "mzuk", { trips: number; uniqueKeys: number }>;
      raw: { keys: number; ska: number; mzuk: number; collisions: number };
      overrides: Array<{ key: string; before: DutyOperator | null; operator: DutyOperator }>;
      roster: { keys: number; services: string[] };
      diff: ReturnType<typeof diffRosters>;
      snapshot: { patterns: number; patternOperators: number };
      warnings: string[];
      written: string[];
      check: null;
    };
    assert.deepEqual(
      Object.fromEntries(
        Object.entries(report.packages).map(([firm, pkg]) => [firm, [pkg.trips, pkg.uniqueKeys]]),
      ),
      { ska: [84, 84], mzuk: [83, 83] },
      "liczby z trips.txt: kursy → unikalne klucze",
    );
    // Kolizje (kursówka w obu paczkach → MZUK): 387_SO|15/04 oraz 387_RS|5/01
    // (linia 5 jest w ŚKA 1–8, w MZUK dopisana ręcznie; 388_RS|5/01 nie koliduje,
    // bo ŚKA nie ma usługi 388_RS).
    assert.equal(report.raw.collisions, 2);
    assert.equal(report.raw.keys, 84 + 83 - 2);
    assert.deepEqual(
      report.overrides,
      [
        { key: "387_RS|15/02", before: "ska", operator: "mzuk" },
        { key: "388_RS|15/02", before: null, operator: "mzuk" },
      ],
      "korekta 15/02 RS: zmiana w 387_RS, nowy klucz w 388_RS; SO/NS bez zmian",
    );
    assert.equal(report.roster.keys, report.raw.keys + 1);
    assert.deepEqual([...report.roster.services].sort(), ["387_NS", "387_RS", "387_SO", "388_RS"]);
    assert.deepEqual(
      report.diff.changed,
      [{ key: "387_RS|15/02", from: "ska", to: "mzuk" }],
      "różnica względem zapisanego rostera: zmieniona 15/02",
    );
    assert.deepEqual(report.diff.removed, [{ key: "387_SO|99/01", from: "ska" }]);
    assert.ok(report.diff.added.length > 150, "reszta to nowe klucze");
    assert.ok(
      report.warnings.some((w) => w.includes("DUTY_SCHEMA_VERSION")),
      "zmiana przewoźników → przypomnienie o podbiciu wersji cache",
    );
    assert.deepEqual(report.snapshot, { patterns: 3, patternOperators: 5 });
    assert.deepEqual(report.written, []);
    assert.equal(await fs.readFile(operatorsPath, "utf8"), before, "dry-run nie zapisuje");

    // Zapis: oba pliki, zminifikowane jak w repo, spójne mapy.
    const real = runCli(base);
    assert.equal(real.code, 0, `zapis exit 0\n${real.stderr}`);
    assert.match(real.stdout, /Różnica względem zapisanego rostera: \+\d+ −1 ~1/);
    assert.match(real.stdout, /387_RS\|15\/02 → mzuk \(było ska\)/);
    assert.match(real.stdout, /388_RS\|15\/02 → mzuk \(nowy klucz\)/);
    const operatorsText = await fs.readFile(operatorsPath, "utf8");
    const snapshotText = await fs.readFile(snapshotPath, "utf8");
    assert.equal(
      operatorsText.includes("\n"),
      false,
      "live-duty-operators.json zminifikowany (jedna linia)",
    );
    assert.equal(
      snapshotText.includes("\n"),
      false,
      "live-duty-snapshot.json zminifikowany (jedna linia)",
    );
    const operators = await readOperators();
    const keys = Object.keys(operators);
    assert.equal(keys.length, report.roster.keys);
    assert.equal(keys[0], "387_RS|1/01", "pierwszy klucz = pierwszy wiersz ŚKA");
    assert.equal(keys[keys.length - 1], "388_RS|15/02", "dopisany klucz korekty na końcu");
    assert.deepEqual(
      {
        "387_RS|15/02": operators["387_RS|15/02"],
        "387_SO|15/02": operators["387_SO|15/02"],
        "387_NS|15/02": operators["387_NS|15/02"],
        "388_RS|15/02": operators["388_RS|15/02"],
        "387_SO|15/04": operators["387_SO|15/04"],
        "387_RS|5/01": operators["387_RS|5/01"],
        "388_RS|11/01": operators["388_RS|11/01"],
        "387_RS|1/01": operators["387_RS|1/01"],
      },
      {
        "387_RS|15/02": "mzuk",
        "387_SO|15/02": "ska",
        "387_NS|15/02": "ska",
        "388_RS|15/02": "mzuk",
        "387_SO|15/04": "mzuk",
        "387_RS|5/01": "mzuk",
        "388_RS|11/01": "mzuk",
        "387_RS|1/01": "ska",
      },
    );
    const snapshot = await readSnapshot();
    assert.deepEqual(snapshot.dutyOperators, operators, "snapshot.dutyOperators = plik rostera");
    assert.deepEqual(Object.keys(snapshot.dutyOperators ?? {}), keys);
    assert.deepEqual(snapshot.version, 3, "pozostałe pola migawki zachowane");
    const [pRS, pSO, p388] = snapshot.patterns;
    assert.equal(pRS.duties["15-02"].operator, "mzuk", "387_RS 15-02 → mzuk (korekta)");
    assert.deepEqual(pRS.duties["15-02"].windows, { "15": [[400, 500]] });
    assert.equal(pRS.duties["1-01"].operator, "ska");
    assert.equal(pRS.duties["99-01"].operator, "mzuk", "nieznany kod zostawiony");
    assert.equal(pSO.duties["15-02"].operator, "ska", "387_SO 15-02 → ska (z paczek)");
    assert.equal(p388.duties["11-01"].operator, "mzuk", "388_RS 11-01 → mzuk (z paczek)");
    assert.deepEqual(snapshot.manualCorrections, [
      {
        duty: "15-02",
        serviceId: "387_RS",
        operator: "mzuk",
        before: "ska",
        dayType: "RS (dni robocze)",
        at: "2026-12-02",
        reason: "Zgłoszenie dyspozytora: 15/02 w dni robocze jeździ dla MZUK.",
      },
      {
        duty: "15-02",
        serviceId: "388_RS",
        operator: "mzuk",
        before: null,
        dayType: "RS (dni robocze)",
        at: "2026-12-02",
        reason: "Zgłoszenie dyspozytora: 15/02 w dni robocze jeździ dla MZUK.",
      },
    ]);

    // --check: aktualny → 0; po ręcznej zmianie pliku → 1 bez zapisu.
    const ok = runCli([...base, "--check", "--json"]);
    assert.equal(ok.code, 0, `check po zapisie exit 0\n${ok.stderr}`);
    assert.deepEqual((JSON.parse(ok.stdout) as { check: { ok: boolean } }).check, { ok: true });
    // --no-overrides: czysty podział z paczek różni się od zapisanego dokładnie
    // o korektę — 15/02 w 387_RS wraca do ŚKA, dopisany klucz 388_RS znika.
    const plain = runCli([...base, "--check", "--no-overrides", "--json"]);
    assert.equal(plain.code, 1, "bez korekt roster ≠ zapisany");
    const plainReport = JSON.parse(plain.stdout) as {
      overrides: unknown[];
      diff: ReturnType<typeof diffRosters>;
    };
    assert.deepEqual(plainReport.overrides, []);
    assert.deepEqual(
      plainReport.diff.changed.map((entry) => `${entry.key}:${entry.from}>${entry.to}`),
      ["387_RS|15/02:mzuk>ska"],
    );
    assert.deepEqual(
      plainReport.diff.removed.map((entry) => `${entry.key}:${entry.from}`),
      ["388_RS|15/02:mzuk"],
    );
    const tampered = { ...operators, "387_RS|15/02": "ska" as const };
    await fs.writeFile(operatorsPath, JSON.stringify(tampered));
    const stale = runCli([...base, "--check", "--json"]);
    assert.equal(stale.code, 1, "check po zmianie exit 1");
    assert.deepEqual((JSON.parse(stale.stdout) as { check: { ok: boolean } }).check, { ok: false });
    assert.deepEqual(await readOperators(), tampered, "check nie nadpisuje pliku");

    // --full: paczka pełna z nowym service_id → ostrzeżenie.
    const fullZip = zipOf({
      "trips.txt": "service_id,block_id\n389_RS,15/02\n389_SO,15/02\n387_RS,15/02\n",
    });
    const fullPath = path.join(tmp, "full.zip");
    await fs.writeFile(fullPath, fullZip);
    const withFull = runCli([...base, "--dry-run", "--json", "--full", fullPath]);
    const fullReport = JSON.parse(withFull.stdout) as { warnings: string[] };
    assert.ok(
      fullReport.warnings.some((w) => w.includes("389_RS, 389_SO") && !w.includes("387_RS")),
      "service_id z paczki pełnej spośród rostera (389_*), bez 387_RS, które jest w rosterze",
    );

    // Strażnicy: nie-ZIP i ZIP bez trips.txt → exit 2, nic nie zapisane.
    const notZip = path.join(tmp, "not-zip.bin");
    await fs.writeFile(notZip, "<html>Service Unavailable</html>");
    const bad1 = runCli(["--ska", notZip, "--mzuk", mzukPath, "--out-dir", tmp, "--json"]);
    assert.equal(bad1.code, 2, "plik niebędący paczką → exit 2");
    const noTrips = zipOf({ "stop_times.txt": "a\n" });
    const noTripsPath = path.join(tmp, "no-trips.zip");
    await fs.writeFile(noTripsPath, noTrips);
    const bad2 = runCli(["--ska", noTripsPath, "--mzuk", mzukPath, "--out-dir", tmp, "--json"]);
    assert.equal(bad2.code, 2, "paczka bez trips.txt → exit 2");
    assert.match(bad2.stderr, /nie zawiera trips\.txt/);
    // Za mało kluczy w jednej paczce (poniżej MIN_KEYS_PER_PACKAGE) → exit 2.
    const small = zipOf({
      "trips.txt": "service_id,block_id\n" + "387_RS,1/01\n".repeat(MIN_KEYS_PER_PACKAGE - 1),
    });
    const smallPath = path.join(tmp, "small.zip");
    await fs.writeFile(smallPath, small);
    const bad3 = runCli(["--ska", smallPath, "--mzuk", mzukPath, "--out-dir", tmp, "--json"]);
    assert.equal(bad3.code, 2, `za mało unikalnych kluczy (min. ${MIN_KEYS_PER_PACKAGE}) → exit 2`);
    assert.match(bad3.stderr, /unikalnych kluczy: 1, minimum 30/);
    assert.deepEqual(await readOperators(), tampered, "nieudane uruchomienia nie zapisują");
    assert.ok(MIN_DUTY_KEYS > MIN_KEYS_PER_PACKAGE, "progi spójne");
    assert.deepEqual(runCli(["--help"]).code, 0);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

console.log(
  "OK: podział kursówek na firmy z paczek 1 - SKA & 2 - MZUK (parse, kolejność, kolizje, korekty per typ dnia, migawka, CLI)",
);
