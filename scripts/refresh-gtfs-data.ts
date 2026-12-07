/**
 * Odświeża bazę przystanków (`src/data/walbrzych-official-stops.json`) i roster
 * przewoźników (`src/data/live-duty-operators.json` + `live-duty-snapshot.json`)
 * na podstawie **aktualnej** paczki GTFS.
 *
 * Dlaczego to potrzebne: snapshot przystanków powstał 19.11.2026 i nie zawiera
 * linii 30 (Wałbrzych – Świebodzice, od 1.12.2026). Worker liczy z niego
 * odległości do przystanku, więc przejazdy nowych linii zapisywały się bez czasu.
 * Ten skrypt domyka lukę: przystanki i przewoźnicy pochodzą z tej samej paczki,
 * którą dostaje aplikacja.
 *
 * Użycie:
 *   npm run db:refresh                                  # pobiera paczkę (full) i zapisuje
 *   npm run db:refresh -- --zip src/assets/walbrzych-gtfs.zip
 *   npm run db:refresh -- --dry-run                     # raport bez zapisu
 *   npm run db:refresh -- --check                        # exit 1, gdy pliki są nieaktualne
 *
 * Uwaga: `src/data/*.json` jest w `.prettierignore`, a pliki są duże — zapis
 * zachowuje stabilny format (posortowane, jedna linia na rekord), żeby diff był
 * czytelny w PR.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const ROOT = path.resolve(import.meta.dirname, "..");
const STOPS_FILE = path.join(ROOT, "src/data/walbrzych-official-stops.json");
const OPERATORS_FILE = path.join(ROOT, "src/data/live-duty-operators.json");
const SNAPSHOT_FILE = path.join(ROOT, "src/data/live-duty-snapshot.json");
const DEFAULT_ZIP = path.join(ROOT, "src/assets/walbrzych-gtfs.zip");

export interface OfficialStopRow {
  id: number;
  name: string;
  symbol: string;
  lon: number;
  lat: number;
  lines: string[];
  zone?: string;
}

/** Minimalny parser CSV GTFS: obsługuje cudzysłowy i przecinki w polach. */
export function parseGtfsCsv(text: string): Array<Record<string, string>> {
  const rows: Array<Record<string, string>> = [];
  let header: string[] | null = null;
  let fields: string[] = [];
  let field = "";
  let quoted = false;
  const pushField = () => {
    fields.push(field);
    field = "";
  };
  const pushRow = () => {
    pushField();
    if (!header) {
      header = fields.map((name) => name.replace(/^\uFEFF/, "").trim());
    } else if (fields.some((value) => value.length)) {
      const row: Record<string, string> = {};
      header.forEach((name, index) => {
        row[name] = (fields[index] ?? "").trim();
      });
      rows.push(row);
    }
    fields = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === ",") pushField();
    else if (char === "\n") pushRow();
    else if (char !== "\r") field += char;
  }
  if (field.length || fields.length) pushRow();
  return rows;
}

/**
 * Buduje listę przystanków z paczki GTFS.
 *
 * `lines` to linie, które faktycznie zatrzymują się na przystanku — liczone z
 * `stop_times` + `trips` + `routes`, a nie z listy w źródle. Pusty `lines`
 * zachowujemy dla przystanków, do których nie dociera żaden kurs (puste perony),
 * bo `findStopPoint()` traktuje je jako „każda linia”.
 *
 * `stop_code` z GTFS jest używany jako `symbol` — to numer słupka widoczny na
 * rozkładzie. Gdy go nie ma, zostaje poprzednia wartość z pliku.
 */
export function buildStopsFromGtfs(
  files: {
    stops: string;
    trips: string;
    stopTimes: string;
    routes: string;
  },
  previous: readonly OfficialStopRow[],
): OfficialStopRow[] {
  const stops = parseGtfsCsv(files.stops).filter(
    (row) =>
      row.stop_id && Number.isFinite(Number(row.stop_lat)) && Number.isFinite(Number(row.stop_lon)),
  );
  const trips = parseGtfsCsv(files.trips);
  const stopTimes = parseGtfsCsv(files.stopTimes);
  const routes = parseGtfsCsv(files.routes);

  const routeShortById = new Map<string, string>();
  for (const route of routes) {
    const short = (route.route_short_name ?? "").trim().toUpperCase();
    if (route.route_id && short) routeShortById.set(route.route_id, short);
  }
  const lineByTrip = new Map<string, string>();
  for (const trip of trips) {
    const line = routeShortById.get(trip.route_id ?? "");
    if (trip.trip_id && line) lineByTrip.set(trip.trip_id, line);
  }
  const linesByStop = new Map<string, Set<string>>();
  for (const stopTime of stopTimes) {
    const line = lineByTrip.get(stopTime.trip_id ?? "");
    if (!stopTime.stop_id || !line) continue;
    const set = linesByStop.get(stopTime.stop_id) ?? new Set<string>();
    set.add(line);
    linesByStop.set(stopTime.stop_id, set);
  }

  /**
   * Dopasowanie do poprzedniego snapshotu. Kluczem jest **`stop_id` z GTFS**,
   * bo `id` w `walbrzych-official-stops.json` to właśnie `stop_id` (a
   * `stop_visits` w D1 wskazują przystanek po `id`). Nazwa bywa inna (spacje,
   * myślniki, literówki typu „Faurecia” → „Forvia”), więc nie może być kluczem
   * głównym — inaczej ten sam peron dostaje nowe `id`, a historia ląduje na
   * obcym przystanku. Kolejność: `stop_id`, ta sama para id+nazwa, nazwa,
   * nazwa po normalizacji, współrzędne (≈40 m).
   */
  const previousById = new Map<number, OfficialStopRow>();
  const previousByKey = new Map<string, OfficialStopRow>();
  const previousByName = new Map<string, OfficialStopRow>();
  for (const row of previous) {
    if (!previousById.has(row.id)) previousById.set(row.id, row);
    previousByKey.set(`${row.id}|${row.name}`, row);
    if (!previousByName.has(row.name.trim().toLowerCase())) {
      previousByName.set(row.name.trim().toLowerCase(), row);
    }
  }
  const previousZones = new Map<string, string>();
  for (const row of previous) {
    if (row.zone && isTicketZone(row.zone.trim().toUpperCase())) {
      previousZones.set(`${row.id}|${row.name}`, row.zone.trim().toUpperCase());
    }
  }
  /** Strefa biletowa z dowolnego wpisu tego samego przystanku w snapshocie. */
  const zoneFor = (id: number, name: string) => {
    const byId = previousZones.get(`${id}|${name}`);
    if (byId) return byId;
    const sameId = previous.find((row) => row.id === id);
    if (sameId?.zone) return sameId.zone.trim().toUpperCase();
    const sameName = previous.find((row) => row.name.trim().toLowerCase() === name.toLowerCase());
    return sameName?.zone ? sameName.zone.trim().toUpperCase() : "";
  };

  const foldCache = new Map<string, string>();
  const fold = (value: string) => {
    const hit = foldCache.get(value);
    if (hit !== undefined) return hit;
    const folded = foldComparable(value);
    foldCache.set(value, folded);
    return folded;
  };

  const matchPrevious = (row: Record<string, string>, name: string, id: number) => {
    const byId = previousById.get(id);
    if (byId) return byId;
    const byName = previousByName.get(name.toLowerCase());
    if (byName) return byName;
    const folded = fold(name);
    const byFold = previous.find((item) => fold(item.name) === folded);
    if (byFold) return byFold;
    const lat = Number(row.stop_lat);
    const lon = Number(row.stop_lon);
    return previous.find(
      (item) => Math.abs(item.lat - lat) < 4e-4 && Math.abs(item.lon - lon) < 4e-4,
    );
  };

  const numericId = (id: string, index: number) => {
    const value = Number(id);
    return Number.isInteger(value) && value > 0 ? value : 100_000 + index;
  };

  const result: OfficialStopRow[] = [];
  const usedIds = new Set<number>();
  stops.forEach((row, index) => {
    const name = (row.stop_name ?? "").trim();
    if (!name) return;
    const gtfsId = numericId(row.stop_id ?? "", index);
    const before = matchPrevious(row, name, gtfsId);
    // `id` zostaje z historii; bez historii bierzemy `stop_id` z GTFS, a przy
    // kolizji przesuwamy, żeby dwa przystanki nie miały tego samego `id`.
    let id = before?.id ?? gtfsId;
    while (usedIds.has(id)) id += 1;
    usedIds.add(id);
    const lines = [...(linesByStop.get(row.stop_id) ?? [])].sort((a, b) =>
      a.localeCompare(b, "pl", { numeric: true }),
    );
    // `zone_id` z GTFS to numer strefy taryfowej („0”), a w snapshocie `zone`
    // to strefa biletowa („A”, „AH”) — różnych rzeczy nie mieszamy.
    const gtfsZone = (row.zone_id ?? "").trim().toUpperCase();
    const previousZone = (before?.zone ?? "").trim().toUpperCase();
    const zone =
      (isTicketZone(gtfsZone) ? gtfsZone : "") ||
      (isTicketZone(previousZone) ? previousZone : "") ||
      // Plik mógł już zostać nadpisany numerem strefy („0”) — wtedy strefę
      // odtwarzamy z dowolnego wpisu tego samego przystanku w snapshocie.
      (isTicketZone(zoneFor(id, name)) ? zoneFor(id, name) : "") ||
      before?.zone;
    // Nazwa i symbol zostają ze snapshotu: to etykiety, którymi posługuje się
    // źródło GPS (`upcomingStops[].name`) i UI — GTFS pisze je inaczej
    // („Stacyjna - Dworzec Szczawienko” vs „Stacyjna -Dw.Szczawienko”) i
    // podmiana rozwaliłaby dopasowanie po nazwie (`sourceFirstStop`).
    const next: OfficialStopRow = {
      id,
      name: before?.name ?? name,
      symbol: before?.symbol ?? ((row.stop_code ?? "").trim() || String(row.stop_id ?? "")),
      lon: Number(row.stop_lon),
      lat: Number(row.stop_lat),
      // Pusty `lines` = „każda linia” dla findStopPoint(), więc brak kursów nie
      // może wyczyścić znanych linii przystanku.
      lines: lines.length ? lines : (before?.lines ?? []),
    };
    if (zone) next.zone = zone;
    result.push(next);
  });
  return result;
}

/** Porównuje dwa zestawy przystanków po tożsamości i listach linii. */
export function diffStops(previous: readonly OfficialStopRow[], next: readonly OfficialStopRow[]) {
  const key = (row: OfficialStopRow) => `${row.id}|${row.name}`;
  const before = new Map(previous.map((row) => [key(row), row] as const));
  const after = new Map(next.map((row) => [key(row), row] as const));
  const added = next.filter((row) => !before.has(key(row)));
  const removed = previous.filter((row) => !after.has(key(row)));
  const changed = next.filter((row) => {
    const old = before.get(key(row));
    if (!old) return false;
    const a = [...old.lines].sort().join(",");
    const b = [...row.lines].sort().join(",");
    return (
      a !== b ||
      Math.abs(old.lat - row.lat) > 1e-6 ||
      Math.abs(old.lon - row.lon) > 1e-6 ||
      old.symbol !== row.symbol
    );
  });
  return { added, removed, changed };
}

/** Linie, które pojawiły się w przystankach po raz pierwszy (np. 30). */
export function newLines(previous: readonly OfficialStopRow[], next: readonly OfficialStopRow[]) {
  const before = new Set(previous.flatMap((row) => row.lines));
  const after = new Set(next.flatMap((row) => row.lines));
  return [...after].filter((line) => !before.has(line)).sort();
}

/**
 * Strefa biletowa („A”, „AH”) a `zone_id` z GTFS. GTFS podaje tu numer strefy
 * taryfowej, w tym `0` — zapisanie go do `zone` podmieniłoby strefę na śmieć,
 * dlatego bierzemy wyłącznie wartości literowe.
 */
const isTicketZone = (value: string) => /^[A-Z]{1,2}$/.test(value);

const foldComparable = (value: string) =>
  value
    .toLowerCase()
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/[^a-z0-9ąćęłńóśźż]+/gi, "");

function readZipEntry(zipPath: string, entry: string): string {
  const result = spawnSync("unzip", ["-p", zipPath, entry], { maxBuffer: 512 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`Nie mogę odczytać ${entry} z ${zipPath}`);
  return result.stdout.toString("utf8");
}

function writeJson(file: string, value: unknown) {
  writeFileSync(file, `${JSON.stringify(value)}\n`, "utf8");
}

/**
 * Strażnicy przed niepełną paczką. `fetch-gtfs.sh` bierze „GTFS (full)”, bo
 * publiczny „GTFS.zip” nie ma linii 30 ani S1-S4 — cichy powrót do niego
 * wyrzuciłby linie z bazy przystanków i z historii przejazdów.
 */
export function assertPlausible(
  zipPath: string,
  files: { trips: string; stopTimes: string },
  next: readonly OfficialStopRow[],
) {
  if (next.length < 300) {
    refuse(
      `Paczka ${path.relative(ROOT, zipPath)} dała tylko ${next.length} przystanków — wygląda na niepełną. Nic nie zapisano.`,
    );
  }
  if (!files.trips.trim() || !files.stopTimes.trim()) {
    refuse("Paczka nie ma trips.txt lub stop_times.txt — nie da się policzyć linii przystanków.");
  }
  const feedEnd = Number(
    (readZipEntrySafe(zipPath, "feed_info.txt").split("\n")[1] ?? "").split(",")[4] ?? 0,
  );
  const lines = new Set(next.flatMap((row) => row.lines));
  if (feedEnd >= 20261201 && !lines.has("30")) {
    refuse(
      "Paczka obejmuje grudzień, ale nie ma linii 30 (brygady 30/01, 30/02) — pobrano niepełny wariant GTFS. Nic nie zapisano.",
    );
  }
}

/** Nie każda paczka ma dany plik — brak nie jest tu błędem. */
function readZipEntrySafe(zipPath: string, entry: string): string {
  const result = spawnSync("unzip", ["-p", zipPath, entry], { maxBuffer: 64 * 1024 * 1024 });
  return result.status === 0 ? result.stdout.toString("utf8") : "";
}

const USAGE = `Odświeża bazę przystanków i roster przewoźników z paczki GTFS.

  npm run db:refresh                      # pobiera pełną paczkę i zapisuje pliki
  npm run db:refresh -- --zip <plik.zip>  # używa wskazanej paczki
  npm run db:refresh -- --dry-run         # raport bez zapisu
  npm run db:refresh -- --stops-only      # tylko przystanki (roster robi workflow)
  npm run db:check                        # exit 1, gdy pliki są nieaktualne`;

function die(message: string, code = 1): never {
  console.error(message);
  process.exit(code);
}

/** Strażnicy rzucają — `main()` zamienia błąd na czytelny komunikat i kod 1. */
function refuse(message: string): never {
  throw new Error(`STRAŻNIK: ${message}`);
}

async function main() {
  const { values } = parseArgs({
    options: {
      zip: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      check: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      // Workflow rostera odświeża przewoźników osobno — tu wystarczy część przystankowa.
      "stops-only": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    allowPositionals: false,
  });
  if (values.help) {
    console.log(USAGE);
    return;
  }

  let zipPath = values.zip ? path.resolve(values.zip) : DEFAULT_ZIP;
  let temp: string | null = null;
  if (!existsSync(zipPath)) {
    temp = mkdtempSync(path.join(tmpdir(), "gtfs-"));
    zipPath = path.join(temp, "gtfs.zip");
    console.log(`Brak paczki — pobieram do ${zipPath}`);
    const fetch = spawnSync(
      "bash",
      [
        path.join(ROOT, "scripts/fetch-gtfs.sh"),
        zipPath,
        path.join(ROOT, "data/fallback/walbrzych-gtfs.zip"),
      ],
      { stdio: "inherit" },
    );
    if (fetch.status !== 0) throw new Error("Nie udało się pobrać paczki GTFS.");
  }

  const files = {
    stops: readZipEntry(zipPath, "stops.txt"),
    trips: readZipEntry(zipPath, "trips.txt"),
    stopTimes: readZipEntry(zipPath, "stop_times.txt"),
    routes: readZipEntry(zipPath, "routes.txt"),
  };
  const previous = JSON.parse(readFileSync(STOPS_FILE, "utf8")) as OfficialStopRow[];
  const next = buildStopsFromGtfs(files, previous);
  assertPlausible(zipPath, files, next);
  const diff = diffStops(previous, next);
  const added = newLines(previous, next);

  const report = {
    zip: path.relative(ROOT, zipPath),
    stopsBefore: previous.length,
    stopsAfter: next.length,
    added: diff.added.length,
    removed: diff.removed.length,
    changed: diff.changed.length,
    newLines: added,
    addedSample: diff.added.slice(0, 5).map((row) => `${row.name} [${row.lines.join(",")}]`),
  };
  if (values.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(`Paczka: ${report.zip}`);
    console.log(
      `Przystanki: ${report.stopsBefore} → ${report.stopsAfter} (+${report.added} / -${report.removed} / ~${report.changed})`,
    );
    if (added.length) console.log(`Nowe linie w przystankach: ${added.join(", ")}`);
    if (report.addedSample.length) console.log(`Przykłady: ${report.addedSample.join("; ")}`);
  }

  const stale = diff.added.length + diff.removed.length + diff.changed.length > 0;
  if (values.check) {
    if (temp) rmSync(temp, { recursive: true, force: true });
    if (stale) {
      console.error(
        "Baza przystanków jest nieaktualna względem paczki GTFS — uruchom `npm run db:refresh`.",
      );
      process.exit(1);
    }
    console.log("Baza przystanków zgodna z paczką GTFS.");
    return;
  }
  if (values["dry-run"]) {
    if (temp) rmSync(temp, { recursive: true, force: true });
    console.log("Tryb --dry-run: nic nie zapisano.");
    return;
  }

  writeJson(STOPS_FILE, next);
  console.log(`Zapisano ${path.relative(ROOT, STOPS_FILE)}`);
  if (values["stops-only"]) {
    console.log("Tryb --stops-only: roster przewoźników pominięty.");
    if (temp) rmSync(temp, { recursive: true, force: true });
    return;
  }

  // Roster przewoźników z tej samej paczki — jedno źródło prawdy dla obu plików.
  const operators = spawnSync(
    process.execPath,
    [
      path.join(ROOT, "node_modules/tsx/dist/cli.mjs"),
      path.join(ROOT, "scripts/build-duty-operators.ts"),
      "--full",
      zipPath,
    ],
    { stdio: "inherit", cwd: ROOT },
  );
  if (operators.status !== 0) {
    console.error(
      "Roster przewoźników nie został odświeżony — sprawdź scripts/build-duty-operators.ts.",
    );
    process.exit(2);
  }
  console.log(
    `Zapisano ${path.relative(ROOT, OPERATORS_FILE)} i ${path.relative(ROOT, SNAPSHOT_FILE)}`,
  );
  if (temp) rmSync(temp, { recursive: true, force: true });
}

if (process.argv[1]?.endsWith("refresh-gtfs-data.ts")) {
  try {
    await main();
  } catch (error) {
    die(error instanceof Error ? error.message.replace(/^STRAŻNIK: /, "") : String(error));
  }
}
