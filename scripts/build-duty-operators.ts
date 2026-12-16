/**
 * Generator rostera przewoźników (ŚKA / MZUK) per kursówka — „tak, jak na
 * samym początku”. Regułę opisuje `scripts/lib/dutyOperatorSplit.ts`: dwie
 * paczki po jednym przewoźniku z gtfs.walbrzych.eu („1 - SKA”, „2 - MZUK”),
 * z każdej `trips.txt` → `service_id|block_id` → firma; wiersze MZUK nadpisują
 * ŚKA. Następnie nakładane są korekty z `src/data/duty-operator-overrides.json`.
 *
 * Użycie:
 *   npm run duty:operators                               # pobiera paczki z gtfs.walbrzych.eu
 *   npm run duty:operators -- --ska a.zip --mzuk b.zip   # paczki z dysku
 *   npm run duty:operators -- --full c.zip               # + kontrola service_id z paczki pełnej
 *   npm run duty:operators -- --dry-run                  # tylko raport, bez zapisu
 *   npm run duty:operators -- --check                    # exit 1, gdy zapisany roster ≠ wyliczony
 *   npm run duty:operators -- --json                     # raport jako JSON (CI)
 *
 * Zapis: `src/data/live-duty-operators.json` (płaska mapa, kolejność = kolejność
 * z paczek) i `src/data/live-duty-snapshot.json` (`dutyOperators` +
 * `patterns[].duties[].operator` + `manualCorrections`). Kody wyjścia: 0 OK,
 * 1 różnice w trybie `--check`, 2 nieprawidłowa paczka / błąd wejścia.
 *
 * Uwaga o cache: przewoźnik jest wypiekany w kursy przy parsowaniu GTFS
 * (`operatorKey`, `DUTY_SCHEMA_VERSION` w `gtfsStore.ts`). Jeśli generator
 * zmienia przewoźników istniejących kursówek, wersję trzeba podbić ręcznie —
 * inaczej przeglądarki z gotową bazą pokażą stare wartości do 12 h.
 */
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  MIN_DUTY_KEYS,
  MIN_KEYS_PER_PACKAGE,
  OPERATOR_PACKAGE_URLS,
  OPERATOR_SOURCE_LABEL,
  type AppliedOverride,
  type DutyOperator,
  type DutyOperatorOverride,
  type DutyOperatorOverridesFile,
  type DutySnapshotLike,
  type RosterDiff,
  applyDutyOperatorOverrides,
  applyOperatorMapToSnapshot,
  describeOperatorPackage,
  diffRosters,
  parseTripsDutyKeys,
  rosterDiffSize,
  splitDutiesByOperator,
  splitDutyKey,
} from "./lib/dutyOperatorSplit";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const USER_AGENT = "MapPlaner-Walbrzych-GTFS/2.0";

interface Options {
  ska?: string;
  mzuk?: string;
  full?: string;
  outDir: string;
  overrides?: string;
  dryRun: boolean;
  check: boolean;
  json: boolean;
  noOverrides: boolean;
}

function parseOptions(argv: string[]): Options {
  const { values } = parseArgs({
    args: argv,
    options: {
      ska: { type: "string" },
      mzuk: { type: "string" },
      full: { type: "string" },
      "out-dir": { type: "string", default: REPO_ROOT },
      overrides: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      check: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      "no-overrides": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
    strict: true,
  });
  if (values.help) {
    console.log(
      [
        "Użycie: tsx scripts/build-duty-operators.ts [--ska <zip>] [--mzuk <zip>] [--full <zip>]",
        "       [--out-dir <katalog repo>] [--overrides <json>] [--no-overrides]",
        "       [--dry-run] [--check] [--json]",
        "",
        "Bez --ska/--mzuk paczki „1 - SKA” i „2 - MZUK” są pobierane z gtfs.walbrzych.eu.",
      ].join("\n"),
    );
    process.exit(0);
  }
  return {
    ska: values.ska,
    mzuk: values.mzuk,
    full: values.full,
    outDir: path.resolve(values["out-dir"]),
    overrides: values.overrides,
    dryRun: values["dry-run"],
    check: values.check,
    json: values.json,
    noOverrides: values["no-overrides"],
  };
}

/* -------------------------------------------------------------------------- */
/*  Pobieranie paczek                                                         */
/* -------------------------------------------------------------------------- */

/**
 * `gtfs.walbrzych.eu` ma certyfikat na `*.stpl.net.pl` — `rejectUnauthorized:false`
 * tylko dla tej domeny (tak jak w pierwotnym proxy i w `.github/workflows/deploy.yml`).
 * Integralność sprawdzamy później (unzip + `trips.txt` + progi kluczy).
 */
const walbrzychAgent = new https.Agent({ rejectUnauthorized: false, keepAlive: true });

function downloadBinary(urlStr: string, timeoutMs = 30_000): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    if (parsed.hostname !== "gtfs.walbrzych.eu") {
      reject(new Error(`Nieobsługiwany host: ${parsed.hostname}`));
      return;
    }
    const client = parsed.protocol === "http:" ? http : https;
    const req = client.get(
      parsed,
      {
        agent: parsed.protocol === "http:" ? undefined : walbrzychAgent,
        timeout: timeoutMs,
        headers: {
          Accept: "application/zip, application/octet-stream, */*",
          "User-Agent": USER_AGENT,
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          const redirected = new URL(res.headers.location, parsed).toString();
          downloadBinary(redirected, timeoutMs).then(resolve, reject);
          return;
        }
        if (status !== 200) {
          res.resume();
          reject(new Error(`HTTP ${status} dla ${urlStr}`));
          return;
        }
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => resolve(new Uint8Array(Buffer.concat(chunks))));
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error(`Przekroczono czas połączenia: ${urlStr}`)));
    req.on("error", reject);
  });
}

async function fetchPackage(
  urlStr: string,
  label: string,
  log: (line: string) => void,
): Promise<Uint8Array> {
  const attempts = [urlStr, urlStr.replace(/^https:/, "http:")];
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    for (const url of attempts) {
      try {
        const bytes = await downloadBinary(url);
        if (bytes.byteLength < 1000) throw new Error(`Za mało danych (${bytes.byteLength} B)`);
        log(`  ${label}: pobrano ${(bytes.byteLength / 1024).toFixed(0)} kB z ${url}`);
        return bytes;
      } catch (error) {
        lastError = error;
        log(
          `  ${label}: nieudane ${url} — ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)));
  }
  throw new Error(
    `Nie udało się pobrać paczki ${label}: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

async function loadPackage(
  localPath: string | undefined,
  url: string,
  label: string,
  log: (line: string) => void,
): Promise<{ bytes: Uint8Array; origin: string }> {
  if (localPath) {
    const buf = await fs.readFile(path.resolve(localPath));
    log(`  ${label}: ${(buf.byteLength / 1024).toFixed(0)} kB z ${path.resolve(localPath)}`);
    return {
      bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
      origin: path.resolve(localPath),
    };
  }
  return { bytes: await fetchPackage(url, label, log), origin: url };
}

/* -------------------------------------------------------------------------- */
/*  Raport                                                                    */
/* -------------------------------------------------------------------------- */

interface Report {
  source: string;
  packages: Record<"ska" | "mzuk", { origin: string; trips: number; uniqueKeys: number }>;
  raw: { keys: number; ska: number; mzuk: number; collisions: number };
  overrides: Array<{ key: string; before: DutyOperator | null; operator: DutyOperator }>;
  roster: { keys: number; ska: number; mzuk: number; services: string[] };
  diff: RosterDiff;
  snapshot: { patterns: number; patternOperators: number } | null;
  warnings: string[];
  written: string[];
  check: { ok: boolean } | null;
}

function humanReport(report: Report): string {
  const lines: string[] = [];
  lines.push(`Podział kursówek na firmy — ${report.source}`);
  for (const [firm, pkg] of Object.entries(report.packages) as Array<
    ["ska" | "mzuk", Report["packages"]["ska"]]
  >) {
    const label = firm === "ska" ? "1 - SKA " : "2 - MZUK";
    lines.push(
      `  ${label}: ${pkg.trips} kursów w trips.txt → ${pkg.uniqueKeys} unikalnych kluczy (${pkg.origin})`,
    );
  }
  lines.push(
    `  Z paczek: ${report.raw.keys} kluczy (ŚKA ${report.raw.ska}, MZUK ${report.raw.mzuk}, ` +
      `kolizje nadpisane przez MZUK: ${report.raw.collisions})`,
  );
  if (report.overrides.length) {
    lines.push(`  Korekty ręczne: ${report.overrides.length}`);
    for (const entry of report.overrides) {
      const before = entry.before === null ? "nowy klucz" : `było ${entry.before}`;
      lines.push(`    ${entry.key} → ${entry.operator} (${before})`);
    }
  } else {
    lines.push("  Korekty ręczne: brak");
  }
  lines.push(
    `  Roster: ${report.roster.keys} kluczy (ŚKA ${report.roster.ska}, MZUK ${report.roster.mzuk}); ` +
      `usługi: ${report.roster.services.join(", ") || "—"}`,
  );
  const { added, removed, changed } = report.diff;
  lines.push(
    `  Różnica względem zapisanego rostera: +${added.length} −${removed.length} ~${changed.length}`,
  );
  for (const entry of added.slice(0, 20)) lines.push(`    + ${entry.key} → ${entry.to}`);
  for (const entry of removed.slice(0, 20)) lines.push(`    − ${entry.key} (było ${entry.from})`);
  for (const entry of changed.slice(0, 40))
    lines.push(`    ~ ${entry.key}: ${entry.from} → ${entry.to}`);
  const shown =
    Math.min(added.length, 20) + Math.min(removed.length, 20) + Math.min(changed.length, 40);
  const rest = rosterDiffSize(report.diff) - shown;
  if (rest > 0) lines.push(`    … i ${rest} więcej (pełna lista: --json)`);
  if (report.snapshot) {
    lines.push(
      `  Migawka: ${report.snapshot.patterns} wzorców, operatorów we wzorcach: ${report.snapshot.patternOperators}`,
    );
  }
  for (const warning of report.warnings) lines.push(`  ⚠ ${warning}`);
  if (report.written.length) lines.push(`  Zapisano: ${report.written.join(", ")}`);
  else lines.push("  Nie zapisano (dry-run / check).");
  if (report.check)
    lines.push(report.check.ok ? "  check: roster aktualny" : "  check: ROSTER NIEAKTUALNY");
  return lines.join("\n");
}

/* -------------------------------------------------------------------------- */
/*  Main                                                                      */
/* -------------------------------------------------------------------------- */

async function main(argv: string[]): Promise<number> {
  const options = parseOptions(argv);
  const warnings: string[] = [];
  const quiet = options.json;
  const log = (line: string): void => {
    if (!quiet) console.log(line);
  };

  const dataDir = path.join(options.outDir, "src", "data");
  const operatorsPath = path.join(dataDir, "live-duty-operators.json");
  const snapshotPath = path.join(dataDir, "live-duty-snapshot.json");
  const overridesPath = options.overrides
    ? path.resolve(options.overrides)
    : path.join(dataDir, "duty-operator-overrides.json");

  log(`Podział kursówek na firmy — ${OPERATOR_SOURCE_LABEL}`);
  const ska = await loadPackage(options.ska, OPERATOR_PACKAGE_URLS.ska, "1 - SKA ", log);
  const mzuk = await loadPackage(options.mzuk, OPERATOR_PACKAGE_URLS.mzuk, "2 - MZUK", log);

  // Strażnicy: paczka musi być ZIP-em z trips.txt i dać sensowną liczbę kluczy.
  const described = {
    ska: describeOperatorPackage(ska.bytes),
    mzuk: describeOperatorPackage(mzuk.bytes),
  };
  const packages: Report["packages"] = {
    ska: { origin: ska.origin, trips: described.ska.trips, uniqueKeys: described.ska.uniqueKeys },
    mzuk: {
      origin: mzuk.origin,
      trips: described.mzuk.trips,
      uniqueKeys: described.mzuk.uniqueKeys,
    },
  };
  const fatal: string[] = [];
  for (const [firm, info] of Object.entries(described) as Array<
    ["ska" | "mzuk", { hasTrips: boolean; uniqueKeys: number }]
  >) {
    const label = firm === "ska" ? "1 - SKA" : "2 - MZUK";
    if (!info.hasTrips) fatal.push(`paczka ${label} nie zawiera trips.txt (nie jest paczką GTFS)`);
    else if (info.uniqueKeys < MIN_KEYS_PER_PACKAGE) {
      fatal.push(
        `paczka ${label}: unikalnych kluczy: ${info.uniqueKeys}, minimum ${MIN_KEYS_PER_PACKAGE} — to nie jest pełny rozkład`,
      );
    }
  }

  const raw = splitDutiesByOperator(ska.bytes, mzuk.bytes);
  if (Object.keys(raw).length < MIN_DUTY_KEYS) {
    fatal.push(`łączna liczba kluczy ${Object.keys(raw).length} < ${MIN_DUTY_KEYS}`);
  }
  if (fatal.length) {
    for (const problem of fatal) console.error(`✖ ${problem}`);
    return 2;
  }

  const rawValues = Object.values(raw);
  // Kolizje = klucze ŚKA nadpisane przez MZUK (ten sam service|kursówka w obu paczkach).
  const collisions = described.ska.uniqueKeys + described.mzuk.uniqueKeys - Object.keys(raw).length;

  // Korekty ręczne.
  let overrides: DutyOperatorOverride[] = [];
  if (!options.noOverrides) {
    try {
      const text = await fs.readFile(overridesPath, "utf8");
      const parsed = JSON.parse(text) as DutyOperatorOverridesFile;
      overrides = parsed.overrides ?? [];
      log(`  Korekty ręczne: ${overrides.length} z ${overridesPath}`);
    } catch (error) {
      if (options.overrides || (error as NodeJS.ErrnoException).code !== "ENOENT") {
        console.error(`✖ Nie można przeczytać korekt ${overridesPath}: ${String(error)}`);
        return 2;
      }
      log(`  Korekty ręczne: brak pliku ${overridesPath} — czysty podział z paczek`);
    }
  }
  const { map, applied } = applyDutyOperatorOverrides(raw, overrides);

  // Poprzedni roster (jeśli jest) — różnica i kontrola w trybie --check.
  let previous: Record<string, DutyOperator> | undefined;
  try {
    previous = JSON.parse(await fs.readFile(operatorsPath, "utf8")) as Record<string, DutyOperator>;
  } catch {
    previous = undefined;
  }
  const diff = diffRosters(previous, map);
  const services = [...new Set(Object.keys(map).map((key) => splitDutyKey(key).serviceId))];

  // Kontrola z paczką pełną (ta, którą codziennie pobiera deploy): service_id
  // spośród rostera oznacza, że roster pochodzi z innego wydania rozkładu.
  if (options.full) {
    const fullBytes = new Uint8Array(await fs.readFile(path.resolve(options.full)));
    const fullServices = [
      ...new Set(parseTripsDutyKeys(fullBytes).map(([serviceId]) => serviceId)),
    ];
    const missing = fullServices.filter((serviceId) => !services.includes(serviceId));
    if (missing.length) {
      warnings.push(
        `paczka pełna ma service_id spośród rostera: ${missing.join(", ")} — przewoźnik dla nich pójdzie z fallbacku (wariant RS)`,
      );
    }
  }
  if (previous) {
    const previousServices = [
      ...new Set(Object.keys(previous).map((key) => splitDutyKey(key).serviceId)),
    ];
    const newServices = services.filter((serviceId) => !previousServices.includes(serviceId));
    const goneServices = previousServices.filter((serviceId) => !services.includes(serviceId));
    if (newServices.length)
      warnings.push(`nowe wydania rozkładu w rosterze: ${newServices.join(", ")}`);
    if (goneServices.length)
      warnings.push(`wydania zniknęły z rostera: ${goneServices.join(", ")}`);
    if (diff.changed.length) {
      warnings.push(
        `zmieniono przewoźnika ${diff.changed.length} kursówkom — podbij DUTY_SCHEMA_VERSION w src/lib/engine/gtfsStore.ts, żeby unieważnić sparsowaną bazę`,
      );
    }
  }

  // Migawka.
  let snapshot: DutySnapshotLike | null = null;
  try {
    snapshot = JSON.parse(await fs.readFile(snapshotPath, "utf8")) as DutySnapshotLike;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error(`✖ Nie można przeczytać migawki ${snapshotPath}: ${String(error)}`);
      return 2;
    }
    warnings.push(`brak migawki ${snapshotPath} — zapisuję tylko roster`);
  }
  const nextSnapshot = snapshot ? applyOperatorMapToSnapshot(snapshot, map, applied) : null;

  // Tryb --check: porównanie bez zapisu.
  let check: Report["check"] = null;
  if (options.check) {
    const drift =
      rosterDiffSize(diff) > 0 ||
      (snapshot !== null &&
        nextSnapshot !== null &&
        JSON.stringify(snapshot.dutyOperators ?? {}) !==
          JSON.stringify(nextSnapshot.dutyOperators ?? {}));
    check = { ok: !drift };
  }

  const written: string[] = [];
  if (!options.dryRun && !options.check) {
    await fs.mkdir(dataDir, { recursive: true });
    await fs.writeFile(operatorsPath, JSON.stringify(map));
    written.push(path.relative(options.outDir, operatorsPath) || operatorsPath);
    if (nextSnapshot) {
      await fs.writeFile(snapshotPath, JSON.stringify(nextSnapshot));
      written.push(path.relative(options.outDir, snapshotPath) || snapshotPath);
    }
  }

  const values = Object.values(map);
  const report: Report = {
    source: OPERATOR_SOURCE_LABEL,
    packages,
    raw: {
      keys: Object.keys(raw).length,
      ska: rawValues.filter((op) => op === "ska").length,
      mzuk: rawValues.filter((op) => op === "mzuk").length,
      collisions,
    },
    overrides: applied.map((entry: AppliedOverride) => ({
      key: entry.key,
      before: entry.before,
      operator: entry.operator,
    })),
    roster: {
      keys: values.length,
      ska: values.filter((op) => op === "ska").length,
      mzuk: values.filter((op) => op === "mzuk").length,
      services,
    },
    diff,
    snapshot: nextSnapshot
      ? {
          patterns: nextSnapshot.patterns.length,
          patternOperators: nextSnapshot.patterns.reduce(
            (sum, pattern) =>
              sum + Object.values(pattern.duties).filter((duty) => duty.operator).length,
            0,
          ),
        }
      : null,
    warnings,
    written,
    check,
  };

  if (options.json) console.log(JSON.stringify(report));
  else console.log(humanReport(report));

  if (check && !check.ok) return 1;
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(`✖ ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
}
