/**
 * Strażnik integracji z Cloudflare (Worker + D1 + assets + frontend).
 *
 * Historia: `worker/index.ts` trafił na `main` z czterema błędami
 * `Cannot find name` (`db` zamiast `env.DB` w cronie, niezdefiniowane `getDb()`
 * w API), bo katalog `worker` nie był objęty ani `tsconfig.json`, ani ESLintem,
 * ani Prettierem — nikt go nigdy nie kompilował. Do tego zbieracz wołał
 * nieistniejący endpoint `/vehicles`, czytał opóźnienie w złej jednostce
 * (API zwraca milisekundy) i budował inne klucze kursów niż przeglądarka,
 * więc wspólna historia albo nie powstawała, albo dublowała kursy.
 *
 * Ten skrypt pilnuje trzech rzeczy, których `tsc` nie widzi:
 *  1. spójności Workera z frontendem (endpoint, jednostki, klucze rekordów),
 *  2. spójności schematu D1 ↔ INSERT ↔ SELECT ↔ `HistoricalTripRecord`,
 *  3. konfiguracji `wrangler.toml` i pokrycia `worker/` przez typecheck/lint.
 *
 * Uruchomienie: `npm run test:worker`.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { resolveHistoryApiBase } from "../src/lib/analyticsHistoryStore";
import {
  allowConnectOrigins,
  allowHistoryOrigin,
  historyApiOrigin,
  routingApiOrigins,
} from "./vite-plugin-history-csp";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

const worker = read("worker/index.ts");
const schemaSql = read("worker/schema.sql");
const wrangler = read("wrangler.toml");
const historyStore = read("src/lib/analyticsHistoryStore.ts");
const gtfsRt = read("src/lib/engine/gtfsRt.ts");
const envConfig = read("src/config/env.ts");
const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };

/**
 * Ciało bloku zaczynającego się od `needle`. Nawiasy ostre typów generycznych
 * (`Promise<{ saved: number }>`) są pomijane, żeby `{` z typu nie udawało ciała.
 */
function block(source: string, needle: string, file: string): string {
  const start = source.indexOf(needle);
  assert.ok(start >= 0, `${file}: brakuje "${needle}"`);
  let angle = 0;
  let open = -1;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "<") angle += 1;
    else if (ch === ">" && angle > 0) angle -= 1;
    else if (ch === "{" && angle === 0) {
      open = i;
      break;
    }
  }
  assert.ok(open >= 0, `${file}: "${needle}" nie otwiera bloku`);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail(`${file}: niezamknięty blok "${needle}"`);
}

/** Argumenty wywołania `needle(...)` podzielone po przecinkach najwyższego poziomu. */
function callArgs(source: string, needle: string, file: string): string[] {
  const start = source.indexOf(needle);
  assert.ok(start >= 0, `${file}: brakuje wywołania "${needle}"`);
  const open = source.indexOf("(", start + needle.length - 1);
  assert.ok(open >= 0, `${file}: "${needle}" bez nawiasu`);
  let depth = 0;
  let inner = "";
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    // Zawijanie argumentów w kolejne linie to nie dodatkowe wywołanie, więc
    // nawias otwierający i zamykający samego `needle(...)` nie są argumentami.
    if (ch === "(") {
      depth += 1;
      continue;
    }
    if (ch === ")") {
      depth -= 1;
      if (depth === 0) break;
      if (depth === 1) inner += ch;
      continue;
    }
    if (depth === 1) inner += ch;
  }
  const args: string[] = [];
  let current = "";
  let nested = 0;
  for (const ch of inner) {
    if ("([{".includes(ch)) nested += 1;
    else if (")]}".includes(ch)) nested -= 1;
    if (ch === "," && nested === 0) {
      args.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) args.push(current.trim());
  return args.filter((arg) => arg.length > 0);
}

/** Kolumny z `CREATE TABLE trip_observations` (nazwa przed TEXT/INTEGER). */
function tableColumns(source: string, file: string): string[] {
  const stmt = source.match(
    /CREATE TABLE IF NOT EXISTS trip_observations\s*\(([\s\S]*?)\)\s*(?:;|`)/,
  );
  assert.ok(stmt, `${file}: brak CREATE TABLE trip_observations`);
  const columns = [...(stmt[1] as string).matchAll(/^\s*(\w+)\s+(?:TEXT|INTEGER)\b/gm)].map(
    (m) => m[1] as string,
  );
  assert.ok(columns.length > 0, `${file}: CREATE TABLE bez kolumn`);
  return columns;
}

const sorted = (items: string[]) => [...new Set(items)].sort();

/* 1. Pokrycie `worker/` przez narzędzia — to dlatego błędy nie zostały złapane. */
assert.ok(
  existsSync(path.join(ROOT, "worker/tsconfig.json")),
  "worker/tsconfig.json istnieje (osobna kompilacja Workera)",
);
assert.match(
  pkg.scripts.typecheck,
  /worker\/tsconfig\.json/,
  "`npm run typecheck` kompiluje też worker/ — bez tego `Cannot find name` wraca na produkcję",
);
assert.match(pkg.scripts.lint, /\bworker\b/, "`npm run lint` obejmuje katalog worker");
assert.match(pkg.scripts.format, /worker\/\*\*\/\*\.ts/, "`npm run format` obejmuje worker/*.ts");
assert.doesNotMatch(
  worker,
  /\bprocess\.env\b/,
  "Worker nie czyta process.env (runtime Cloudflare nie ma Node)",
);

/* 2. Regresja ReferenceError: D1 musi iść przez `getDb(env)`, nie przez gołe `db`. */
assert.match(
  worker,
  /function getDb\(env: Env\): D1Database \| null/,
  "getDb(env) jest zdefiniowane — API padało z `Cannot find name 'getDb'`",
);
const pollAndStore = block(worker, "async function pollAndStore", "worker/index.ts");
assert.match(
  pollAndStore,
  /const db = getDb\(env\);/,
  "pollAndStore bierze bazę z getDb(env) — cron padał z `Cannot find name 'db'`",
);
assert.match(
  worker,
  /let schemaReady = false;/,
  "schemat D1 jest memoizowany: CREATE TABLE to ZAPIS, więc nie może biegać przy każdym GET",
);
assert.match(
  worker,
  /catch \(error\) \{[\s\S]*?console\.error\("cron:/,
  "cron loguje awarie — bez tego historia przestaje rosnąć bez śladu",
);

/* 3. Zbieracz musi korzystać z tych samych danych co aplikacja. */
assert.doesNotMatch(
  worker,
  /walbrzych\/vehicles/,
  "endpoint /vehicles nie istnieje w api.zbiorkom.live — cron parsował 0 pojazdów",
);
const workerBbox = worker.match(/positions\/([0-9.,]+)/)?.[1];
const appBbox = gtfsRt.match(/positions\/([0-9.,]+)/)?.[1];
assert.ok(workerBbox && appBbox, "bbox pozycji GPS jest zdefiniowany w obu plikach");
assert.equal(workerBbox, appBbox, "Worker pyta o ten sam bbox pozycji co aplikacja");
assert.match(
  worker,
  /payload\?\.positions/,
  "odpowiedź API to `{ positions: [...] }` — płaska tablica albo `vehicles` daje 0 rekordów",
);
assert.match(
  worker,
  /pos\.vehicle\?\.id/,
  "numer taborowy jest w `vehicle.id`, nie w płaskim `vehicleId`",
);

/* 4. Jednostki opóźnienia: API zwraca milisekundy (frontend dzieli przez 1000). */
const delayConversion = "Math.round(Number(pos.delay ?? 0) / 1000)";
assert.ok(
  gtfsRt.includes("Math.round(Number(pos.delay) / 1000)"),
  "aplikacja przelicza `delay` z milisekund na sekundy",
);
assert.ok(
  worker.includes(delayConversion),
  "Worker przelicza `delay` identycznie jak aplikacja (ms → s) — inaczej opóźnienia są 1000× za duże",
);
assert.match(
  worker,
  /Math\.round\(Math\.round\(Number\(pos\.delay \?\? 0\) \/ 1000\) \/ 60\)/,
  "minuty liczymy z sekund tak jak `vehicleDelayMinutes()` (i tylko przy wiarygodnym pomiarze)",
);
// Kurs bez wiarygodnego opóźnienia MUSI trafić do historii — inaczej linia 30
// (delay: 0, bez headsign i bez upcomingStops) nie ma ani jednego wpisu.
assert.match(
  worker,
  /const delayMin: number \| null = delayUsable/,
  "brak wiarygodnego pomiaru daje `delay_min = NULL`, nie pominięcie kursu",
);
assert.ok(
  !/const delayMin = delayUsable[\s\S]{0,200}?continue;/.test(worker),
  "nieznane opóźnienie nie może przerywać zapisu kursu",
);
assert.match(
  worker,
  /inferTripEnds\(fix, lineStops\(line\)\)/,
  "linia bez `headsign` dostaje kierunek z pozycji wozu, a nie „—”",
);
assert.match(
  worker,
  /const dest = String\(pos\.headsign \?\? ""\)\.trim\(\) \|\| direction\.trim\(\) \|\| "dest"/,
  "klucz kursu używa wyliczonego kierunku — inaczej linia 30 tworzy nowy wpis na każdy slot",
);

/* 5. Klucz rekordu musi być identyczny: historia zdalna scala się z lokalną po `id`. */
const workerKey = block(worker, "function buildTripKey", "worker/index.ts");
const appKey = block(historyStore, "function buildTripKey", "src/lib/analyticsHistoryStore.ts");
for (const formula of [
  "Math.floor(firstUpcoming.scheduledDeparture / (30 * 60_000))",
  "Math.floor(nowMs / (45 * 60_000))",
]) {
  assert.ok(workerKey.includes(formula), `Worker liczy slot kursu jak aplikacja: "${formula}"`);
  assert.ok(appKey.includes(formula), `Aplikacja liczy slot kursu: "${formula}"`);
}
for (const fallback of ['"X"', '"dest"']) {
  assert.ok(workerKey.includes(fallback), `Worker ma fallback ${fallback} w kluczu kursu`);
  assert.ok(appKey.includes(fallback), `Aplikacja ma fallback ${fallback} w kluczu kursu`);
}
assert.match(
  worker,
  /tripIds\.get\(vehicleId\)/,
  "Worker bierze `tripId` z GTFS-RT — bez niego klucz nie pokrywa się z przeglądarką",
);
assert.match(
  worker,
  /const id = `\$\{dateId\}\|\$\{vehicleId\}\|\$\{tripKey\}`/,
  "klucz rekordu: `${dateId}|${vehicleId}|${tripKey}`",
);
assert.match(
  historyStore,
  /const id = `\$\{dateId\}\|\$\{bus\.vehicleId\}\|\$\{buildTripKey\(bus, nowMs\)\}`/,
  "aplikacja buduje klucz w tym samym formacie",
);

/* 6. Schemat D1 ↔ INSERT ↔ VALUES ↔ bind ↔ SELECT ↔ typ rekordu w frontendzie. */
const sqlColumns = sorted(tableColumns(schemaSql, "worker/schema.sql"));
assert.deepEqual(
  sorted(tableColumns(worker, "worker/index.ts")),
  sqlColumns,
  "CREATE TABLE w Workerze odpowiada worker/schema.sql",
);

const insertColumns = worker.match(/INSERT INTO trip_observations \(([\s\S]*?)\)\s*VALUES/);
assert.ok(insertColumns, "worker ma INSERT do trip_observations");
assert.deepEqual(
  sorted(
    (insertColumns[1] as string)
      .split(",")
      .map((c) => c.trim())
      .filter(Boolean),
  ),
  sqlColumns,
  "INSERT wymienia dokładnie kolumny schematu",
);

const valuesList = worker.match(
  /INSERT INTO trip_observations \([\s\S]*?VALUES \(([\s\S]*?)\)\s*ON CONFLICT/,
);
assert.ok(valuesList, "INSERT ma listę VALUES z ON CONFLICT (upsert kursu)");
assert.equal(
  ((valuesList[1] as string).match(/\?/g) ?? []).length,
  sqlColumns.length,
  "liczba placeholderów `?` = liczba kolumn",
);

const bindArgs = callArgs(worker, "stmt.bind(", "worker/index.ts");
assert.equal(
  bindArgs.length,
  sqlColumns.length,
  `stmt.bind(...) ma mieć ${sqlColumns.length} argumentów (jest ${bindArgs.length})`,
);

const selectList = worker.match(/`SELECT\s+([^`]*?)FROM trip_observations\s+WHERE date_id >= \?/);
assert.ok(selectList, "API /trips ma zapytanie SELECT z filtrem po dacie");
const selectFields = sorted(
  (selectList[1] as string)
    .split(",")
    .map((part) => {
      const aliased = part.match(/\bas\s+(\w+)/i);
      if (aliased) return aliased[1] as string;
      const bare = part.trim().match(/^(\w+)$/);
      return bare ? (bare[1] as string) : "";
    })
    .filter(Boolean),
);
const recordFields = sorted(
  [
    ...(block(
      historyStore,
      "export interface HistoricalTripRecord",
      "src/lib/analyticsHistoryStore.ts",
    ).match(/^\s{2}(\w+)\??:/gm) ?? []),
  ].map((line) => line.trim().replace(/\??:$/, "")),
);
assert.ok(recordFields.length > 0, "interfejs HistoricalTripRecord ma pola");
assert.deepEqual(
  selectFields,
  recordFields,
  "SELECT zwraca dokładnie pola `HistoricalTripRecord` (inaczej frontend czyta `undefined`)",
);

/* 7. Limity D1 i darmowego planu Workers. */
const chunk = Number(worker.match(/D1_BATCH_CHUNK = (\d+)/)?.[1] ?? 0);
assert.ok(
  chunk > 0 && chunk <= 100,
  `batch D1 dzielony na części ≤ 100 statementów (jest ${chunk})`,
);
assert.match(
  worker,
  /db\.batch\(slice\)/,
  "batch jest naprawdę dzielony (limit 100 statementów na wywołanie)",
);
const cronsRaw = wrangler.match(/crons = \[([^\]]+)\]/)?.[1] ?? "";
const crons = cronsRaw
  .split(",")
  .map((c) => c.trim().replace(/"/g, ""))
  .filter(Boolean);
assert.equal(crons.length, 2, "dwa harmonogramy: GPS i cotygodniowe wylogowanie");
for (const cron of crons) {
  assert.equal(
    (cron as string).split(/\s+/).length,
    5,
    "cron ma 5 pól (minuta, godzina, dzień, miesiąc, tydzień)",
  );
}
assert.equal(crons[0], "* * * * *", "GPS sprawdzany co minutę (1440 uruchomień dziennie)");
assert.equal(crons[1], "0 3 * * 1", "cotygodniowe globalne wylogowanie w poniedziałek o 03:00 UTC");

/* 8. wrangler.toml: wejście, assets, SPA i binding D1. */
const main = wrangler.match(/^main = "([^"]+)"/m)?.[1];
assert.ok(main && existsSync(path.join(ROOT, main)), `main wskazuje istniejący plik (${main})`);
assert.equal(
  wrangler.match(/^directory = "([^"]+)"/m)?.[1],
  "./dist",
  "assets serwują katalog builda Vite (dist)",
);
assert.match(
  wrangler,
  /^binding = "ASSETS"$/m,
  "binding ASSETS istnieje — Worker serwuje z niego aplikację",
);
if (/not_found_handling = "single-page-application"/.test(wrangler)) {
  assert.match(
    wrangler,
    /run_worker_first = \[[^\]]*"\/api\/\*"/,
    "przy SPA fallback `/api/*` musi iść najpierw do Workera, inaczej API zwróci index.html",
  );
}
// PR preview ma izolowaną bazę; nie może zapisywać historii produkcyjnej.
const previewD1 = wrangler.match(/\[\[previews\.d1_databases\]\]([\s\S]*?)(?=\n\[|$)/)?.[1] ?? "";
const productionD1 = wrangler.match(/\[\[d1_databases\]\]([\s\S]*?)(?=\n\[|$)/)?.[1] ?? "";
assert.match(previewD1, /binding\s*=\s*"DB"/, "preview ma binding DB");
const previewId = previewD1.match(/database_id\s*=\s*"([^"]+)"/)?.[1];
const productionId = productionD1.match(/database_id\s*=\s*"([^"]+)"/)?.[1];
assert.ok(previewId && productionId && previewId !== productionId, "preview ma osobną bazę D1");

const d1Active = /^\[\[d1_databases\]\]/m.test(wrangler);
if (d1Active) {
  const databaseId = wrangler.match(/^\s*database_id = "([^"]+)"/m)?.[1] ?? "";
  assert.ok(
    databaseId && !databaseId.includes("WKLEJ"),
    "aktywny binding D1 ma prawdziwy database_id (z `npm run d1:create`)",
  );
} else {
  assert.match(
    wrangler,
    /#\s*\[\[d1_databases\]\]/,
    "binding D1 jest udokumentowany w komentarzu (Worker działa bez niego, ale nie zapisuje historii)",
  );
}

/* 9. Frontend: adres API jest konfigurowalny, a build statyczny nie strzela w 404. */
assert.match(
  envConfig,
  /export const HISTORY_API_URL = .*pick\("VITE_HISTORY_API_URL"\)/,
  "env.ts wystawia HISTORY_API_URL z VITE_HISTORY_API_URL",
);
for (const value of ["self", "off"]) {
  assert.ok(
    envConfig.includes(`"${value}"`),
    `env.ts dokumentuje wartość "${value}" dla VITE_HISTORY_API_URL`,
  );
}
assert.match(
  historyStore,
  /export function historyApiBase\(\): string \| null/,
  "historyApiBase() decyduje, czy wspólna historia w ogóle jest dostępna",
);
for (const [configured, staticPages, expected] of [
  ["self", true, "/api/history"],
  ["self", false, "/api/history"],
  ["off", false, null],
  ["", true, null],
  ["", false, "/api/history"],
  ["https://mapa2.example.workers.dev", true, "https://mapa2.example.workers.dev/api/history"],
  ["https://mapa2.example.workers.dev/", false, "https://mapa2.example.workers.dev/api/history"],
  ["http://mapa2.example.workers.dev", true, null],
  ["mapa2.example.workers.dev", true, null],
] as Array<[string, boolean, string | null]>) {
  assert.equal(
    resolveHistoryApiBase(configured, staticPages),
    expected,
    `resolveHistoryApiBase(${JSON.stringify(configured)}, staticPages=${staticPages})`,
  );
}
assert.equal(resolveHistoryApiBase("", true, "mapa2.xdrytcha.workers.dev"), "/api/history");
assert.equal(resolveHistoryApiBase("off", true, "mapa2.xdrytcha.workers.dev"), null);
assert.equal(resolveHistoryApiBase("", true, "drytcha.github.io"), null);
assert.equal(
  resolveHistoryApiBase("self", false, "mapa.twojadomena.pl"),
  "/api/history",
  "build Workera na własnej domenie: API z tego samego originu",
);
assert.equal(
  resolveHistoryApiBase("", false, "mapa.twojadomena.pl"),
  "/api/history",
  "brak konfiguracji w buildzie z backendem też trafia w ten sam origin",
);
assert.match(
  historyStore,
  /fetchHistoryPage\(`\$\{base\}\/\$\{endpoint\}\?\$\{query\}`/,
  "historia zdalna używa skonfigurowanego adresu (relative `/api/...` na GitHub Pages to 404)",
);
assert.doesNotMatch(
  historyStore,
  /fetch\("\/api\/history/,
  "brak hardcoded relative fetcha do nieistniejącego API",
);
assert.match(
  historyStore,
  /reportDiagnostic\("warn", "history-api"/,
  "awaria API historii jest widoczna w diagnostyce, nie połykana po cichu",
);

/* 9b. CSP: adres API musi trafić do `connect-src`, inaczej przeglądarka blokuje fetch. */
assert.match(
  read("vite.config.ts"),
  /historyCspPlugin\(\)/,
  "vite.config rejestruje wtyczkę dopisującą host API historii do CSP",
);
assert.equal(historyApiOrigin({}), null, "bez VITE_HISTORY_API_URL polityka się nie zmienia");
assert.equal(historyApiOrigin({ VITE_HISTORY_API_URL: "   " }), null, "pusta wartość = brak hosta");
assert.equal(
  historyApiOrigin({ VITE_HISTORY_API_URL: "mapa2.example.workers.dev" }),
  null,
  "adres bez protokołu jest odrzucany (CSP wymaga pełnego originu)",
);
assert.equal(
  historyApiOrigin({ VITE_HISTORY_API_URL: "http://mapa2.example.workers.dev" }),
  null,
  "CSP nie dopuszcza http:// — tylko https",
);
assert.equal(
  historyApiOrigin({ VITE_HISTORY_API_URL: "https://mapa2.example.workers.dev/api/history" }),
  "https://mapa2.example.workers.dev",
  "z adresu API bierzemy sam origin, bez ścieżki",
);
const policyHtml =
  '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; ' +
  "connect-src 'self' https://api.zbiorkom.live; worker-src 'self' blob:;\" />";
const workerOrigin = "https://mapa2.example.workers.dev";
const injected = allowHistoryOrigin(policyHtml, workerOrigin);
assert.match(
  injected,
  new RegExp(
    `connect-src 'self' https://api\\.zbiorkom\\.live ${workerOrigin.replace(/[.]/g, "\\.")};`,
  ),
  "host Workera jest dopisany do connect-src (bez tego fetch blokuje CSP)",
);
assert.match(injected, /default-src 'self';/, "reszta polityki zostaje nietknięta");
assert.equal(
  allowHistoryOrigin(injected, workerOrigin),
  injected,
  "ten sam host nie jest dopisywany drugi raz",
);
assert.equal(allowHistoryOrigin(policyHtml, ""), policyHtml, "pusty origin nie zmienia HTML");

// Niestandardowy OSRM jest równie ważny dla routingu nowych tras. Bez tego
// wpisu przeglądarka blokuje fetch przez CSP mimo poprawnego kodu routingu.
assert.deepEqual(
  routingApiOrigins({
    VITE_OSRM_URL: "https://routing.example.com/base",
    VITE_OSRM_BUS_URL: "https://bus-routing.example.com/api",
  }),
  ["https://routing.example.com", "https://bus-routing.example.com"],
  "obie zmienne OSRM dostarczają origins do CSP",
);
assert.deepEqual(
  routingApiOrigins({ VITE_OSRM_URL: "http://routing.example.com" }),
  [],
  "OSRM przez http nie jest dopuszczany do CSP",
);
const withRouting = allowConnectOrigins(policyHtml, [
  "https://routing.example.com",
  "https://bus-routing.example.com",
]);
assert.match(
  withRouting,
  /connect-src 'self' https:\/\/api\.zbiorkom\.live https:\/\/routing\.example\.com https:\/\/bus-routing\.example\.com;/,
  "niestandardowe hosty OSRM trafiają do connect-src",
);
assert.equal(
  allowConnectOrigins(withRouting, ["https://routing.example.com"]),
  withRouting,
  "origin OSRM nie jest dopisywany drugi raz",
);

/* 10. Skrypty wdrożeniowe istnieją i nie dziedziczą base patha GitHub Pages. */
for (const script of ["build:worker", "deploy:worker", "d1:create", "d1:migrate", "worker:dev"]) {
  assert.ok(pkg.scripts[script], `package.json ma skrypt "${script}"`);
}
assert.match(
  pkg.scripts["build:worker"],
  /NEXT_PUBLIC_BASE_PATH=\s+BASE_PATH=\s+/,
  "build Workera czyści base path — /Mapa2/ na domenie workers.dev zwracałoby 404 dla assetów",
);
assert.match(
  pkg.scripts["build:worker"],
  /VITE_HISTORY_API_URL=self\s+vite build/,
  "build Workera domyślnie korzysta z API na własnym originie (`self`)",
);
assert.match(
  pkg.scripts["deploy:worker"],
  /build:worker[\s\S]*wrangler/,
  "deploy:worker buduje aplikację i dopiero wtedy wystawia Workera",
);
assert.match(
  pkg.scripts["d1:migrate"],
  /--file=worker\/schema\.sql/,
  "migracja D1 używa worker/schema.sql",
);
assert.ok(pkg.scripts["test:unit"].includes("test:worker"), "test:worker biega w CI (test:unit)");

console.log(
  `OK: Worker Cloudflare spójny z frontendem (${sqlColumns.length} kolumn D1, cron ${crons[0]}, ` +
    `${d1Active ? "binding D1 aktywny" : "bez D1 — fallback na IndexedDB"})`,
);

// Rzeczywisty handler API: zakres dat ogranicza SQL, nawet dla kursów po północy.
const { default: workerHandler } = await import("../worker/index");
let selected: unknown[] = [];
const fakeDb = {
  prepare(sql: string) {
    let values: unknown[] = [];
    const statement = {
      bind(...args: unknown[]) {
        values = args;
        return statement;
      },
      async all() {
        if (sql.includes("FROM trip_observations") || sql.includes("FROM stop_observations"))
          selected = values;
        return { results: [] };
      },
      async first() {
        return null;
      },
      async run() {
        return {};
      },
    };
    return statement;
  },
  async batch() {
    return [];
  },
};
/*
 * Odtworzenie przejazdów z pozycji, które już są w D1 (`/api/history/rebuild`).
 * Baza jest stanowa: `vehicle_progress` i `stop_visits` pamiętają zapisy między
 * wywołaniami, bo od tego zależy detektor. `upsert` po kluczu głównym jest
 * tu naśladowany tak samo jak w D1.
 */
{
  const positions: Array<Record<string, unknown>> = [];
  const progress = new Map<string, Record<string, unknown>>();
  const visits = new Map<string, unknown[]>();
  const plans = new Map<string, string>();
  const rebuildDb = {
    prepare(sql: string) {
      let values: unknown[] = [];
      const statement = {
        bind(...args: unknown[]) {
          values = args;
          return statement;
        },
        async all() {
          if (sql.includes("FROM vehicle_position_observations")) {
            const [from, to, line] = values as string[];
            const wanted = String(line ?? "").toUpperCase();
            const rows = positions
              .filter((row) => {
                const dateId = String(row.dateId);
                if (dateId < from || dateId > to) return false;
                return !wanted || String(row.line).toUpperCase() === wanted;
              })
              .sort(
                (a, b) =>
                  String(a.vehicleId).localeCompare(String(b.vehicleId)) ||
                  Number(a.observedMs) - Number(b.observedMs),
              );
            return { results: rows };
          }
          // Plan kursu szacowanego żyje w D1 między tickami. Bez tego stub dawał
          // detektorowi nowy plan co minutę, a „opóźnienia” były jego artefaktem.
          if (sql.includes("FROM estimated_trip_plans")) {
            return {
              results: (values as string[])
                .filter((id) => plans.has(id))
                .map((id) => ({ tripId: id, planJson: plans.get(id) })),
            };
          }
          if (sql.includes("FROM vehicle_progress")) {
            return {
              results: (values as string[])
                .map((id) => progress.get(id))
                .filter(Boolean) as unknown[],
            };
          }
          return { results: [] as unknown[] };
        },
        async first() {
          return null;
        },
        async run() {
          if (sql.includes("DELETE FROM vehicle_progress")) progress.delete(String(values[0]));
          // Sprzątanie wierszy ze starego formatu kursu (`estimated:<linia>:<start>`
          // bez wozu) — dokładnie ten sam warunek, co w D1.
          /*
           * Wiersze kursów, które zaczęły się PRZED przeliczanym oknem (starszy
           * `startMs` w `trip_id`), też znikają — ich plan jest nieaktualny.
           */
          if (sql.includes("DELETE FROM stop_visits") && sql.includes("substr(trip_id, -13)")) {
            const [vehicleId, fromDate, toDate, sinceMs] = values as [
              string,
              string,
              string,
              number,
            ];
            for (const [key, row] of visits) {
              const tripId = String(row[4]);
              const startMs = Number(tripId.slice(-13));
              if (
                String(row[3]) === vehicleId &&
                String(row[0]) >= fromDate &&
                String(row[0]) <= toDate &&
                /^estimated:.*:\d{13}$/.test(tripId) &&
                startMs < sinceMs
              )
                visits.delete(key);
            }
          }
          if (sql.includes("DELETE FROM stop_visits")) {
            const [vehicleId, fromDate, toDate, sinceMs] = values as [
              string,
              string,
              string,
              number,
            ];
            // Odtworzenie czyści całe przeliczane okno (deterministyczne: te same
            // pozycje dają te same przejazdy), więc stare kursy widmo i wiersze
            // policzone błędnym kodem nie przetrwają powtórki.
            for (const [key, row] of visits) {
              if (
                String(row[3]) === vehicleId &&
                String(row[0]) >= fromDate &&
                String(row[0]) <= toDate &&
                Number(row[9]) >= sinceMs
              )
                visits.delete(key);
            }
          }
          return {};
        },
      };
      return Object.assign(statement, {
        __kind: sql.includes("INSERT INTO stop_visits")
          ? "visit"
          : sql.includes("INSERT INTO vehicle_progress")
            ? "progress"
            : sql.includes("INSERT INTO estimated_trip_plans")
              ? "plan"
              : "other",
        __values: () => values,
      });
    },
    async batch(statements: unknown[]) {
      for (const statement of statements as Array<{
        __kind?: string;
        __values?: () => unknown[];
      }>) {
        if (statement.__kind === "visit") {
          const values = statement.__values!();
          // Klucz główny `stop_visits`: ten sam przejazd drugi raz nie wchodzi,
          // ale ten sam przystanek w **nowym kursie** (inny `trip_id`) już tak.
          const key = values.slice(0, 6).join("|");
          if (!visits.has(key)) visits.set(key, values);
        }
        if (statement.__kind === "plan") {
          const [tripId, planJson] = statement.__values!() as [string, string];
          if (!plans.has(tripId)) plans.set(tripId, planJson);
        }
        if (statement.__kind === "progress") {
          const values = statement.__values!() as unknown[];
          progress.set(String(values[0]), {
            vehicleId: values[0],
            dateId: values[1],
            tripId: values[2],
            nextSequence: values[3],
            nextStopName: values[4],
            scheduledMs: values[5],
            observedMs: values[6],
            lat: values[7],
            lon: values[8],
            nearSinceMs: null,
          });
        }
      }
      return [];
    },
  };
  // Wiersze dokładnie jak w D1: `raw_json` jest źródłem prawdy dla odtworzenia.
  // To prawdziwy przejazd wozu #24 linii 30 z 11.12.2026 (48 próbek, co minutę).
  const drive: Array<[number, number, number, number]> = [
    [1796961740000, 50.85656, 16.33025, 288],
    [1796961800000, 50.85656, 16.33025, 288],
    [1796961860000, 50.85868, 16.32819, 328],
    [1796961920000, 50.86109, 16.32398, 312],
    [1796961980000, 50.86232, 16.32358, 348],
    [1796962040000, 50.86484, 16.3244, 11],
    [1796962100000, 50.86517, 16.31997, 276],
    [1796962160000, 50.86408, 16.31771, 221],
    [1796962220000, 50.86261, 16.31305, 309],
    [1796962280000, 50.86418, 16.30983, 308],
    [1796962340000, 50.86341, 16.30749, 242],
    [1796962400000, 50.86018, 16.31332, 136],
    [1796962460000, 50.85992, 16.31374, 134],
    [1796962520000, 50.85804, 16.31963, 119],
    [1796962580000, 50.85475, 16.31936, 123],
    [1796962640000, 50.85167, 16.31789, 180],
    [1796962700000, 50.85099, 16.31971, 217],
    [1796962760000, 50.84528, 16.31573, 222],
    [1796962820000, 50.83954, 16.31071, 225],
    [1796962880000, 50.83783, 16.30907, 230],
    [1796962940000, 50.83233, 16.30566, 240],
    [1796963000000, 50.82799, 16.30475, 248],
    [1796963060000, 50.82623, 16.30449, 252],
    [1796963120000, 50.82353, 16.30211, 258],
    [1796963180000, 50.82519, 16.29568, 264],
    [1796963240000, 50.82556, 16.29017, 270],
    [1796963300000, 50.82185, 16.28426, 275],
    [1796963360000, 50.8205, 16.28201, 280],
    [1796963420000, 50.8182, 16.27791, 285],
    [1796963480000, 50.81416, 16.27391, 290],
    [1796963540000, 50.81264, 16.27665, 300],
    [1796963600000, 50.81212, 16.27968, 305],
    [1796963660000, 50.80882, 16.28188, 320],
    [1796963720000, 50.80721, 16.28193, 330],
    [1796963780000, 50.80448, 16.28041, 340],
    [1796963840000, 50.80175, 16.27951, 350],
    [1796963900000, 50.80431, 16.28035, 10],
    [1796963960000, 50.80383, 16.28252, 20],
    [1796964020000, 50.8033, 16.28861, 45],
    [1796964080000, 50.80376, 16.29303, 60],
    [1796964140000, 50.80357, 16.29307, 75],
    [1796964200000, 50.7978, 16.28987, 90],
    [1796964260000, 50.79328, 16.28755, 110],
    [1796964320000, 50.79063, 16.28748, 130],
    [1796964380000, 50.78638, 16.28691, 150],
    [1796964440000, 50.7857, 16.28694, 170],
    [1796964500000, 50.78458, 16.28585, 190],
    [1796964560000, 50.78316, 16.28347, 200],
  ];
  for (const [observedMs, lat, lon, bearing] of drive) {
    positions.push({
      vehicleId: "24",
      observedMs,
      dateId: "2026-12-11",
      line: "30",
      latitude: lat,
      longitude: lon,
      tripId: null,
      brigade: "01",
      delayMs: null,
      rawJson: JSON.stringify({
        vehicle: { id: "24", type: "3", agency: "default" },
        routeName: "30",
        brigade: "01",
        location: [lon, lat],
        timestamp: observedMs,
        bearing,
        delay: 0,
        headsign: null,
        upcomingStops: [],
      }),
    });
  }

  const call = (query: string, headers: Record<string, string> = {}) =>
    workerHandler.fetch(
      new Request(`https://example.test/api/history/rebuild?${query}`, { headers }),
      {
        DB: rebuildDb as never,
        HISTORY_REBUILD_KEY: "secret-key",
      } as never,
    );

  // Bez sekretu w Workerze: jawna odmowa, nie cichy zapis.
  const noSecret = await workerHandler.fetch(
    new Request("https://example.test/api/history/rebuild?from=2026-12-11&to=2026-12-11"),
    { DB: rebuildDb as never } as never,
  );
  assert.equal(noSecret.status, 503, "brak HISTORY_REBUILD_KEY wyłącza odtworzenie");
  assert.equal((await call("from=2026-12-11&to=2026-12-11")).status, 401, "zły klucz to 401");

  // Sam podgląd (`commit` domyślnie 0) nie dotyka D1.
  const preview = await call("from=2026-12-11&to=2026-12-11", {
    "x-history-rebuild-key": "secret-key",
  });
  assert.equal(preview.status, 200);
  const previewBody = (await preview.json()) as {
    positions: number;
    visits: number;
    committed: boolean;
  };
  assert.equal(previewBody.committed, false);
  assert.equal(previewBody.positions, drive.length, "podgląd widzi wszystkie zapisane pozycje");
  assert.equal(previewBody.visits, 0, "bez `commit=1` nic nie zapisujemy");
  assert.equal(visits.size, 0);

  // Zapis: te same przejazdy, co przy zbieraniu na żywo.
  const commit = await call("from=2026-12-11&to=2026-12-11&line=30&commit=1", {
    "x-history-rebuild-key": "secret-key",
  });
  const committed = (await commit.json()) as { visits: number; vehicles: number };

  assert.ok(committed.visits >= 1, "odtworzenie zapisuje przejazdy przystanków");
  assert.equal(committed.vehicles, 1);
  const after = visits.size;
  assert.ok(after >= 1, "wiersze trafiły do `stop_visits`");

  /*
   * Opóźnienia muszą być opóźnieniami, nie artefaktem planu. Autobus na pętli
   * stoi tam i 40 minut; dopóki kurs szacowany „jechał” dalej, przejazd po
   * powrocie dostawał +48 min, a `dwell` 3540 s. Strażnik pilnuje obu granic.
   */
  const delays = [...visits.values()]
    .map((values) => values[14])
    .filter((value): value is number => typeof value === "number");
  assert.ok(delays.length >= 3, `odtworzenie liczy opóźnienia (jest ${delays.length})`);
  assert.ok(
    delays.every((value) => Math.abs(value) <= 15),
    `opóźnienie poza rozsądkiem: ${delays.join(", ")} min`,
  );
  const dwells = [...visits.values()]
    .map((values) => values[13])
    .filter((value): value is number => typeof value === "number");
  assert.ok(
    dwells.every((value) => value <= 15 * 60),
    "postój dłuższy niż 15 min to przerwa na pętli, nie obsługa przystanku",
  );

  // Powtórzenie jest idempotentne — klucz główny `stop_visits` nie dubluje.
  await call("from=2026-12-11&to=2026-12-11&line=30&commit=1", {
    "x-history-rebuild-key": "secret-key",
  });
  assert.equal(visits.size, after, "drugie odtworzenie nie dubluje przejazdów");

  /*
   * Pętla: ten sam wóz wraca tą samą trasą 40 minut później (tak jeździ linia 30
   * — Wolności → Świebodzice i z powrotem). Plan jest monotoniczny wzdłuż trasy,
   * więc bez wykrycia zawrócenia kurs „jechałby” dalej i przejazd po powrocie
   * dostawał opóźnienie +40–50 min. Po zawróceniu musi to być **nowy** kurs.
   */
  const backLegStart = drive[drive.length - 1][0] + 40 * 60_000;
  [...drive].reverse().forEach(([, lat, lon, bearing], index) => {
    const observedMs = backLegStart + index * 60_000;
    positions.push({
      vehicleId: "24",
      observedMs,
      dateId: "2026-12-11",
      line: "30",
      latitude: lat,
      longitude: lon,
      tripId: null,
      brigade: "01",
      delayMs: null,
      rawJson: JSON.stringify({
        vehicle: { id: "24", type: "3", agency: "default" },
        routeName: "30",
        brigade: "01",
        location: [lon, lat],
        timestamp: observedMs,
        bearing: (bearing + 180) % 360,
        delay: 0,
        headsign: null,
        upcomingStops: [],
      }),
    });
  });
  /*
   * Stary format kursu (`estimated:30:<start>` — bez wozu) niósł opóźnienia
   * ±50 min, bo dwa wozy dzieliły jeden plan. Po odtworzeniu nie może zostać
   * w oknie, które właśnie przeliczamy.
   */
  const legacyKey = "2026-12-11|8|30|24|estimated:30:1796964500000|3";
  visits.set(legacyKey, [
    "2026-12-11",
    8,
    "30",
    "24",
    "estimated:30:1796964500000",
    3,
    "Wrocławska - Szczawienko",
    null,
    1796964600000,
    1796964600000,
    null,
    null,
    1796964540000,
    1796964600000,
    null,
    48,
    "next_advanced",
  ]);
  const loop = await call("from=2026-12-11&to=2026-12-11&line=30&commit=1", {
    "x-history-rebuild-key": "secret-key",
  });
  assert.equal(loop.status, 200);
  assert.ok(!visits.has(legacyKey), "wiersze starego formatu znikają z przeliczanego okna");
  assert.ok(visits.size >= 1, "po sprzątnięciu okno jest odtworzone od nowa");
  const tripIds = [...visits.values()].map((values) => String(values[4]));
  assert.ok(
    new Set(tripIds).size >= 2,
    `powrót na pętli to nowy kurs (kursy: ${new Set(tripIds).size})`,
  );
  const loopDelays = [...visits.values()]
    .map((values) => values[14])
    .filter((value): value is number => typeof value === "number");
  assert.ok(
    loopDelays.every((value) => Math.abs(value) <= 15),
    `po powrocie na pętlę opóźnienia nadal w normie: ${loopDelays.join(", ")} min`,
  );

  /*
   * Kurs widmo: ten sam wóz z przejazdami w dwóch różnych kursach w tym samym
   * oknie. W D1 zdarzało się to regularnie (wskaźnik „następnego przystanku”
   * cofał się przy postoju) i to właśnie te kursy trzymały licznik zdarzeń
   * linii 30 na 10. Po odtworzeniu zostaje kurs z najświeższym przejazdem.
   */
  const ghostKey = "2026-12-11|7|30|24|estimated:30:24:1796961740000|0";
  visits.set(ghostKey, [
    "2026-12-11",
    7,
    "30",
    "24",
    "estimated:30:24:1796961740000",
    0,
    "Wolności",
    1796961740000,
    1796975000000,
    1796961740000,
    null,
    null,
    1796961740000,
    1796961800000,
    null,
    1,
    "next_advanced",
  ]);
  await call("from=2026-12-11&to=2026-12-11&line=30&commit=1", {
    "x-history-rebuild-key": "secret-key",
  });
  assert.ok(!visits.has(ghostKey), "kurs widmo znika razem z resztą przeliczanego okna");
  const remainingTrips = new Set([...visits.values()].map((values) => String(values[4])));
  assert.ok(remainingTrips.size >= 1, "odtworzenie zostawia kursy policzone na nowo");

  /*
   * Kurs zaczęty przed oknem: plan liczony był od startu starszego niż 90 min,
   * więc jest nieaktualny (tak powstały opóźnienia +58 min w produkcji).
   * Nowe przeliczenie zaczyna kurs od początku okna, więc stare wiersze znikają.
   */
  const oldStartKey = "2026-12-11|8|30|24|estimated:30:24:1796970740000|0";
  visits.set(oldStartKey, [
    "2026-12-11",
    8,
    "30",
    "24",
    "estimated:30:24:1796970740000",
    0,
    "Broniewskiego - Wyszyńskiego",
    1796970740000,
    1796975060000,
    1796974980000,
    null,
    null,
    1796975000000,
    1796975060000,
    null,
    58,
    "next_advanced",
  ]);
  await call("from=2026-12-11&to=2026-12-11&line=30&commit=1", {
    "x-history-rebuild-key": "secret-key",
  });
  assert.ok(
    !visits.has(oldStartKey),
    "wiersze kursu zaczętego przed oknem znikają (nieaktualny plan)",
  );
  const staleDelays = [...visits.values()]
    .map((values) => values[14])
    .filter((value): value is number => typeof value === "number");
  assert.ok(
    staleDelays.every((value) => Math.abs(value) <= 23),
    `po sprzątaniu nie ma opóźnień z nieaktualnego planu: ${staleDelays.join(", ")}`,
  );

  // Zły zakres dat to 400/503 z kodem błędu, nie cichy sukces.
  const badRange = await call("from=2026-12-12&to=2026-12-11", {
    "x-history-rebuild-key": "secret-key",
  });
  assert.ok(badRange.status >= 400, "odwrócony zakres dat jest odrzucany");

  // Inna linia: zero pozycji, zero zapisów.
  const otherLine = await call("from=2026-12-11&to=2026-12-11&line=99", {
    "x-history-rebuild-key": "secret-key",
  });
  const otherBody = (await otherLine.json()) as { positions: number };
  assert.equal(otherBody.positions, 0, "filtr linii działa");

  console.log("OK: odtworzenie przejazdów z zapisanych pozycji — klucz, podgląd, idempotencja");

  /*
   * Cron przy pustym feedzie: `positions: []` nie może oznaczać „nic nie rób”.
   * Pozycje w D1 są dowodem jazdy, więc zbieracz ma je przetworzyć sam — bez
   * klucza, bez ręcznego workflow i bez czekania, aż źródło wróci.
   */
  {
    const freshDb = () => {
      const state = {
        visits: new Map<string, unknown[]>(),
        progress: new Map<string, unknown[]>(),
      };
      return {
        state,
        db: {
          prepare(sql: string) {
            let values: unknown[] = [];
            const statement = {
              bind(...args: unknown[]) {
                values = args;
                return statement;
              },
              async all() {
                if (sql.includes("FROM vehicle_position_observations"))
                  return { results: positions };
                if (sql.includes("FROM vehicle_progress"))
                  return {
                    results: (values as string[])
                      .map((id) => state.progress.get(id))
                      .filter(Boolean) as unknown[],
                  };
                return { results: [] as unknown[] };
              },
              async first() {
                if (sql.includes("MAX(observed_ms)"))
                  return {
                    lastMs: Math.max(...positions.map((row) => Number(row.observedMs))),
                  };
                return null;
              },
              async run() {
                return {};
              },
            };
            return Object.assign(statement, {
              __kind: sql.includes("INSERT INTO stop_visits")
                ? "visit"
                : sql.includes("INSERT INTO vehicle_progress")
                  ? "progress"
                  : "other",
              __values: () => values,
            });
          },
          async batch(statements: unknown[]) {
            for (const statement of statements as Array<{
              __kind?: string;
              __values?: () => unknown[];
            }>) {
              if (statement.__kind === "visit") {
                const values = statement.__values!();
                state.visits.set(values.slice(0, 6).join("|"), values);
              }
              if (statement.__kind === "progress") {
                // D1 zwraca wiersze z nazwami kolumn, nie krotki — stub musi
                // robić to samo, inaczej detektor nie widzi poprzedniego stanu.
                const [
                  vehicleId,
                  dateId,
                  tripId,
                  nextSequence,
                  nextStopName,
                  scheduledMs,
                  observedMs,
                  lat,
                  lon,
                ] = statement.__values!() as [
                  string,
                  string,
                  string | null,
                  number,
                  string,
                  number | null,
                  number,
                  number,
                  number,
                ];
                state.progress.set(vehicleId, {
                  vehicleId,
                  dateId,
                  tripId,
                  nextSequence,
                  nextStopName,
                  scheduledMs,
                  observedMs,
                  lat,
                  lon,
                  nearSinceMs: null,
                });
              }
            }
            return [];
          },
        },
      };
    };

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      // Feed pozycji jest martwy, ale przystanki muszą się wczytać — inaczej
      // detektor nie ma do czego dopasować nazw (i to jest realny scenariusz).
      if (String(input).includes("/stops")) return originalFetch(input, init);
      return Response.json({ positions: [] });
    }) as typeof fetch;
    try {
      const { default: cron } = await import("../worker/index");
      const cold = freshDb();
      await cron.scheduled({} as never, { DB: cold.db } as never);
      assert.ok(
        cold.state.visits.size >= 1,
        "pusty feed: przejazdy powstają z pozycji, które już są w D1",
      );
      const firstCount = cold.state.visits.size;
      assert.ok(firstCount >= 1, "fallback faktycznie zapisał przejazdy");

      // Drugi tick bez nowych pozycji: nic do roboty, zero zapisów i zero dubli.
      await cron.scheduled({} as never, { DB: cold.db } as never);
      assert.equal(cold.state.visits.size, firstCount, "drugi tick nie dubluje przejazdów");
    } finally {
      globalThis.fetch = originalFetch;
    }
    console.log("OK: pusty feed nie blokuje historii — przejazdy powstają z zapisanych pozycji");
  }
}

const today = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Warsaw",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());
const request = (query: string) =>
  workerHandler.fetch(new Request(`https://example.test/api/history/trips?${query}`), {
    DB: fakeDb,
  });
assert.equal((await request(`from=${today}&to=${today}`)).status, 200);
// LIMIT = limit + 1, bo z nadmiarowego wiersza wynika kursor następnej strony.
assert.deepEqual(selected, [today, today, 20_001, 0]);
assert.equal((await request("from=2026-02-30")).status, 400);
assert.equal((await request("to=bogus")).status, 400);
const positionRequest = (query: string) =>
  workerHandler.fetch(new Request(`https://example.test/api/history/positions?${query}`), {
    DB: fakeDb,
  });
assert.equal((await positionRequest(`vehicle=1&date=${today}`)).status, 200);
assert.equal((await positionRequest("vehicle=1&date=2026-02-30")).status, 400);
assert.equal((await positionRequest(`date=${today}`)).status, 400);
assert.equal((await positionRequest("vehicle=1&date=2000-01-01")).status, 400);
/*
 * Paginacja: frontend pobiera strony, dopóki backend podaje `nextCursor`.
 * Worker nie zwracał kursora w ogóle, więc pełna strona (20 000 wierszy) kończyła
 * się wyjątkiem „Brak kursora następnej strony historii” i CAŁA zdalna historia
 * była po cichu odrzucana — w panelu brakowało kursów, które w D1 są
 * (np. linia 30, której kursy mają `delay_min = NULL`). Ten blok pilnuje, żeby
 * każda strona niosła `nextCursor`, a ostatnia `null`.
 */
const rowsDb = (rows: unknown[]) => ({
  prepare() {
    let index = 0;
    const statement = {
      bind(...args: unknown[]) {
        // args: [minDateId, maxDateId, limit, offset] dla /trips.
        index = Number(args[3] ?? 0);
        return statement;
      },
      async all() {
        return { results: rows.slice(index) };
      },
      async first() {
        return null;
      },
      async run() {
        return {};
      },
    };
    return statement;
  },
  async batch() {
    return [];
  },
});
const pageOf = async (rows: unknown[], query: string) => {
  const res = await workerHandler.fetch(
    new Request(`https://example.test/api/history/trips?${query}`),
    { DB: rowsDb(rows) },
  );
  assert.equal(res.status, 200);
  return (await res.json()) as { records: unknown[]; nextCursor: unknown; limit: number };
};
const line30 = Array.from({ length: 5 }, (_, i) => ({ id: `t${i}`, line: "30" }));
const firstPage = await pageOf(line30, `from=${today}&to=${today}&limit=2`);
assert.equal(firstPage.records.length, 2, "strona nie przekracza `limit`");
assert.equal(firstPage.nextCursor, "2", "pełna strona zwraca kursor następnej (offset)");
assert.equal(firstPage.limit, 2);
const secondPage = await pageOf(line30, `from=${today}&to=${today}&limit=2&cursor=2`);
assert.equal(secondPage.records.length, 2);
assert.equal(secondPage.nextCursor, "4", "kolejna strona też niesie kursor");
const lastPage = await pageOf(line30, `from=${today}&to=${today}&limit=2&cursor=4`);
assert.equal(lastPage.nextCursor, null, "ostatnia strona ma `nextCursor: null`");
// Pusta historia nie może udawać, że jest następna strona.
const emptyPage = await pageOf([], `from=${today}&to=${today}`);
assert.deepEqual(
  [emptyPage.records.length, emptyPage.nextCursor],
  [0, null],
  "brak kursów => brak kursora",
);
// Nagłówek musi dać się skompilować z tym samym kontraktem.
const store = read("src/lib/analyticsHistoryStore.ts");
assert.match(
  store,
  /nextCursor/,
  "frontend nadal czyta `nextCursor` — kontrakt strony jest wspólny",
);

console.log("OK: API historii filtruje zakres dat i odrzuca niepoprawne daty");

const pagesWorkflow = read(".github/workflows/deploy.yml");
assert.match(
  pagesWorkflow,
  /VITE_HISTORY_API_URL:.*vars\.WORKERS_ORIGIN.*https:\/\/mapa2\.xdrytcha\.workers\.dev/,
);

assert.match(wrangler, /run_worker_first\s*=\s*\[[^\]]*"\/assets\/\*"/);
const assetRequest = new Request("https://example.test/assets/old-chunk.js");
const missingAsset = await workerHandler.fetch(assetRequest, {
  ASSETS: {
    async fetch() {
      return new Response("<html>app</html>", {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    },
  },
});
assert.equal(missingAsset.status, 404);
assert.equal(missingAsset.headers.get("cache-control"), "no-store");
const validAsset = await workerHandler.fetch(assetRequest, {
  ASSETS: {
    async fetch() {
      return new Response("export {}", { headers: { "content-type": "application/javascript" } });
    },
  },
});
assert.equal(validAsset.status, 200);
const navigation = await workerHandler.fetch(new Request("https://example.test/"), {
  ASSETS: {
    async fetch() {
      return new Response("<html>app</html>", { headers: { "content-type": "text/html" } });
    },
  },
});
assert.equal(navigation.status, 200, "SPA fallback działa dla nawigacji");
console.log("OK: Worker nie zwraca SPA HTML jako brakującego assetu");

// Cron zapisuje rzeczywiste, świeże próbki do ich własnej godziny, bez pustego delay.
const writes: Array<{ sql: string; values: unknown[] }> = [];
const cronDb = {
  prepare(sql: string) {
    function statement(values: unknown[] = []) {
      return {
        bind(...args: unknown[]) {
          return statement(args);
        },
        async all() {
          return { results: [] };
        },
        async first() {
          return null;
        },
        async run() {
          return {};
        },
        snapshot() {
          return { sql, values };
        },
      };
    }
    return statement();
  },
  async batch(statements: Array<{ snapshot(): { sql: string; values: unknown[] } }>) {
    writes.push(...statements.map((statement) => statement.snapshot()));
    return [];
  },
};
const savedFetch = globalThis.fetch;
try {
  const now = Date.now();
  globalThis.fetch = async (input) =>
    String(input).includes("/positions/")
      ? Response.json({
          positions: [
            {
              vehicle: { id: "1" },
              routeName: "5",
              brigade: "03",
              timestamp: now,
              delay: 120_000,
              headsign: "Centrum",
              location: [16.28, 50.77],
              upcomingStops: [{ name: "Przystanek", sequence: 4, scheduledDeparture: now }],
            },
            ...[" prz ", "wy", "ZJ"].map((routeName, i) => ({
              vehicle: { id: `excluded-${i}` },
              routeName,
              timestamp: now,
              delay: 0,
              upcomingStops: [{ name: "Przystanek", sequence: 4, scheduledDeparture: now }],
            })),
            {
              vehicle: { id: "2" },
              routeName: "30",
              timestamp: now,
              delay: 0,
              headsign: null,
              upcomingStops: [],
              location: [16.28, 50.77],
            },
            { vehicle: { id: "3" }, routeName: "5", timestamp: now - 180_000, delay: 0 },
          ],
        })
      : new Response("", { status: 503 });
  await workerHandler.scheduled({}, { DB: cronDb });
  // Dwa kursy: wóz #1 (pomiar opóźnienia) i wóz #2 bez rozkładu i bez `delay`.
  // Ten drugi to dokładnie przypadek linii 30 — kurs musi zostać zapisany,
  // inaczej historia tej linii jest pusta mimo przejazdów.
  const tripWrites = writes.filter((entry) => entry.sql.includes("INSERT INTO trip_observations"));
  assert.equal(tripWrites.length, 2);
  const unknownDelay = tripWrites.find((entry) => entry.values[5] === "2");
  assert.ok(unknownDelay, "kurs bez wiarygodnego opóźnienia trafia do historii");
  assert.equal(
    unknownDelay?.values.slice(13, 16).some((value) => value === null),
    true,
    "brak pomiaru zapisujemy jako NULL, nie jako 0 punktualności",
  );
  assert.ok(
    !writes.some((entry) => entry.values.some((value) => String(value).startsWith("excluded-"))),
  );
  const positions = writes.filter((entry) =>
    entry.sql.includes("INSERT INTO vehicle_position_observations"),
  );
  const tripWrite = writes.find((entry) => entry.sql.includes("INSERT INTO trip_observations"));
  assert.equal(tripWrite?.values[4], "—", "surowy numer GPS nie jest brygadą");
  assert.equal(positions.length, 2);
  assert.equal(positions[0].values[7], "03", "surowy numer pozostaje w próbce GPS");
  assert.equal(positions[1].values[0], "2", "pozycja bez wiarygodnego opóźnienia jest zapisywana");
  assert.equal(positions[1].values[3], "30", "GPS linii 30 jest zachowywany bez upcomingStops");
  assert.ok(
    !writes.some(
      (entry) => entry.sql.includes("INSERT INTO stop_visits") && entry.values.includes("2"),
    ),
    "brak sekwencji przystanku nie tworzy fikcyjnego przejazdu",
  );
  assert.deepEqual(positions[0].values.slice(0, 6), [
    "1",
    now,
    positions[0].values[2],
    "5",
    50.77,
    16.28,
  ]);
  assert.equal(positions[0].values[8], 120000);
  assert.equal(positions[1].values[8], null, "zero bez kursu nie udaje odczytanego opóźnienia");
  assert.equal(
    JSON.parse(String(positions[1].values[9])).delay,
    0,
    "surowa próbka pozostaje dostępna",
  );
  assert.equal(JSON.parse(String(positions[0].values[9])).routeName, "5");
  assert.ok(positions[0].sql.includes("ON CONFLICT(vehicle_id, observed_ms) DO NOTHING"));
  assert.ok(
    writes.some((entry) => entry.sql.includes("DELETE FROM vehicle_position_observations")),
  );
  const hourly = writes.filter((entry) => entry.sql.includes("INSERT INTO hourly_observations"));
  assert.equal(hourly.length, 1);
  assert.equal(hourly[0].values[3], "1");
  assert.equal(hourly[0].values[4], 2);
  assert.ok(writes.some((entry) => entry.sql.includes("DELETE FROM hourly_observations")));
  const stops = writes.filter((entry) => entry.sql.includes("INSERT INTO stop_observations"));
  assert.equal(stops.length, 1);
  assert.equal(stops[0].values[2], "5");
  assert.equal(stops[0].values[3], "1");
  assert.equal(stops[0].values[5], "Przystanek");
  assert.equal(stops[0].values[9], 2);
  assert.ok(stops[0].sql.includes("ON CONFLICT DO NOTHING"));
  assert.ok(writes.some((entry) => entry.sql.includes("DELETE FROM stop_observations")));
  const details = writes.filter((entry) =>
    entry.sql.includes("INSERT INTO stop_observation_details"),
  );
  assert.equal(details.length, 1);
  assert.equal(details[0].values[1], "1");
  assert.equal(details[0].values[10], 120000);
  assert.ok(writes.some((entry) => entry.sql.includes("DELETE FROM stop_observation_details")));
  writes.length = 0;
  let gtfsRequests = 0;
  globalThis.fetch = async (input) => {
    if (String(input).includes("/positions/"))
      return Response.json({
        positions: [
          { vehicle: { id: "stale" }, routeName: "5", timestamp: now - 180_000 },
          { vehicle: { id: "excluded" }, routeName: "WY", timestamp: now },
        ],
      });
    gtfsRequests++;
    return new Response("", { status: 503 });
  };
  let dbTouches = 0;
  const noDb = {
    prepare() {
      dbTouches++;
      throw new Error("D1 must not be touched");
    },
    async batch() {
      dbTouches++;
      throw new Error("D1 must not be touched");
    },
  };
  await workerHandler.scheduled({}, { DB: noDb });
  assert.equal(writes.length, 0);
  assert.equal(dbTouches, 0);
  assert.equal(gtfsRequests, 0);
} finally {
  globalThis.fetch = savedFetch;
}

const { stopObservationCandidate } = await import("../worker/stopObservations");
const t = Date.now();
const validStop = {
  vehicle: { id: "1" },
  routeName: "5",
  timestamp: t,
  delay: 120_000,
  upcomingStops: [{ name: "Przystanek", sequence: 4, scheduledDeparture: t }],
};
assert.ok(stopObservationCandidate(validStop, t));
for (const routeName of ["prz", " WY ", "Zj"]) {
  assert.equal(stopObservationCandidate({ ...validStop, routeName }, t), null);
}
assert.ok(stopObservationCandidate({ ...validStop, routeName: "S1" }, t));
const { historyRouteSql, isExcludedHistoryRoute } = await import("../src/lib/core/historyRoutes");
assert.ok(isExcludedHistoryRoute(" prz "));
assert.ok(!isExcludedHistoryRoute("S1"));
assert.ok(!isExcludedHistoryRoute("WYJAZD"));
assert.match(historyRouteSql("s.line"), /UPPER\(TRIM\(s\.line\)\) NOT IN/);
for (const table of [
  "s.date_id >= ?",
  "WHERE date_id >= ? ORDER",
  "WHERE date_id >= ? AND date_id <= ?",
]) {
  if (table === "WHERE date_id >= ? ORDER") {
    assert.ok(worker.includes('WHERE date_id >= ? AND ${historyRouteSql("line")} ORDER'));
  } else {
    const query = worker.slice(worker.indexOf(table), worker.indexOf(table) + 260);
    assert.ok(query.includes("${historyRouteSql("), `brak filtra w ${table}`);
  }
}
assert.equal(stopObservationCandidate({ ...validStop, delay: undefined }, t), null);
assert.equal(stopObservationCandidate({ ...validStop, timestamp: t - 121_000 }, t), null);
assert.equal(stopObservationCandidate({ ...validStop, upcomingStops: [] }, t), null);
assert.equal(
  stopObservationCandidate(
    {
      ...validStop,
      upcomingStops: [{ name: "Przystanek", sequence: 4, scheduledDeparture: t + 60 * 60_000 }],
    },
    t,
  ),
  null,
);
assert.equal(
  (await workerHandler.fetch(new Request("https://example.test/api/history/stops"), { DB: fakeDb }))
    .status,
  400,
);
assert.equal(
  (
    await workerHandler.fetch(
      new Request(`https://example.test/api/history/stops?line=5&from=2026-02-30`),
      { DB: fakeDb },
    )
  ).status,
  400,
);
const stopResponse = await workerHandler.fetch(
  new Request(`https://example.test/api/history/stops?line=5&from=${today}&to=${today}`),
  { DB: fakeDb },
);
assert.equal(stopResponse.status, 200);
assert.deepEqual(selected, [today, today, "5", "5", "", "", 20_000, 0]);
console.log("OK: obserwacje najbliższego przystanku i API");

// 20. Przejazd przystanku: dwa ticki tej samej instancji z rosnącym `next_sequence`
//     dają wiersz w `stop_visits`, a powtórzony tick nie dubluje zdarzenia.
{
  const { detectStopVisit, progressChanged } = await import("../worker/stopPassages");
  const t0 = Date.now();
  const stopName = "Mickiewicza -Plac Tuwima";
  const atStop = { lat: 50.76535, lon: 16.28477 };
  const first = detectStopVisit(null, {
    vehicleId: "77",
    line: "10",
    tripId: "trip-77",
    observedMs: t0,
    lat: atStop.lat,
    lon: atStop.lon,
    nextSequence: 4,
    nextStopName: stopName,
    scheduledMs: t0 + 30_000,
  });
  assert.equal(first.visit, null, "pierwszy tick tylko zapisuje stan");
  assert.ok(first.progress?.nearSinceMs === t0, "fix przy przystanku otwiera postój");
  const second = detectStopVisit(first.progress, {
    vehicleId: "77",
    line: "10",
    tripId: "trip-77",
    observedMs: t0 + 60_000,
    lat: atStop.lat + 0.003,
    lon: atStop.lon + 0.003,
    nextSequence: 5,
    nextStopName: "Kolejny",
    scheduledMs: t0 + 150_000,
  });
  assert.ok(second.visit, "wzrost next_sequence daje przejazd przystanku 4");
  assert.equal(second.visit.stopSequence, 4);
  assert.equal(second.visit.stopName, stopName);
  assert.equal(second.visit.method, "dwell", "oba fixy przy przystanku dają postój");
  assert.equal(second.visit.arrivedMs, t0, "przyjazd to pierwszy fix przy przystanku");
  assert.equal(second.visit.departedMs, t0 + 60_000, "odjazd to tick, w którym wóz już jedzie");
  assert.equal(second.visit.dwellS, 60);
  const repeat = detectStopVisit(second.progress, {
    vehicleId: "77",
    line: "10",
    tripId: "trip-77",
    observedMs: t0 + 120_000,
    lat: atStop.lat + 0.006,
    lon: atStop.lon + 0.006,
    nextSequence: 5,
    nextStopName: "Kolejny",
    scheduledMs: t0 + 150_000,
  });
  assert.equal(repeat.visit, null, "ten sam przystanek w kolejnym ticku nie jest nowym przejazdem");
  assert.equal(
    progressChanged(second.progress, repeat.progress!),
    false,
    "powtórzony stan nie zużywa zapisu",
  );
  assert.ok(
    worker.includes("INSERT INTO stop_visits") && worker.includes("ON CONFLICT DO NOTHING"),
    "cron zapisuje przejazdy bez nadpisywania istniejących",
  );
  assert.ok(
    worker.includes("INSERT INTO vehicle_progress") && worker.includes("ON CONFLICT(vehicle_id)"),
    "stan wozu jest aktualizowany, nie dopisywany",
  );
  assert.ok(
    worker.includes("DELETE FROM stop_visits WHERE date_id < ?"),
    "przejazdy podlegają tej samej retencji co reszta",
  );
  assert.ok(
    worker.includes('url.pathname === "/api/history/visits"'),
    "przejazdy mają własny endpoint",
  );
}
console.log("OK: przejazdy przystanków — stan wozu, postój, deduplikacja i retencja w cronie");

/* 21. Migracja opóźnień: baza sprzed zmiany ma `NOT NULL`, więc naprawiamy ją
 *     przy pierwszym użyciu, a partie zapisu są niezależne od siebie.
 *     Realny objaw: 2026-12-08, 08:23–14:44 — brak danych dla wszystkich linii,
 *     bo jedna odrzucona obserwacja kursu przewracała całą transakcję D1. */
{
  const { delayColumnsNeedMigration, nullableDelayMigrationSql } =
    await import("../worker/migrations");
  const legacyDdl = `CREATE TABLE trip_observations (
    id TEXT PRIMARY KEY, date_id TEXT NOT NULL, hour INTEGER NOT NULL,
    first_delay_min INTEGER NOT NULL, last_delay_min INTEGER NOT NULL,
    max_delay_min INTEGER NOT NULL, first_seen_ms INTEGER NOT NULL)`;
  assert.equal(
    delayColumnsNeedMigration(legacyDdl),
    true,
    "stary schemat jest rozpoznawany jako wymagający migracji",
  );
  assert.equal(
    delayColumnsNeedMigration(legacyDdl.replace(/\s*NOT\s+NULL/g, "")),
    false,
    "po migracji nie ma czego powtarzać (idempotencja)",
  );
  assert.equal(delayColumnsNeedMigration(null), false, "brak tabeli to nie powód do migracji");
  assert.equal(
    delayColumnsNeedMigration(
      legacyDdl.replace("max_delay_min INTEGER NOT NULL", "max_delay_min INTEGER"),
    ),
    true,
    "wystarczy jedna kolumna z NOT NULL, żeby migracja była potrzebna",
  );
  const migrationSql = nullableDelayMigrationSql().join("\n");
  assert.ok(
    /CREATE TABLE IF NOT EXISTS trip_observations_nullable/.test(migrationSql) &&
      /INSERT OR REPLACE INTO trip_observations_nullable/.test(migrationSql) &&
      /DROP TABLE IF EXISTS trip_observations/.test(migrationSql) &&
      /RENAME TO trip_observations/.test(migrationSql),
    "migracja kopiuje dane do nowej tabeli i podmienia ją w jednej transakcji",
  );
  assert.ok(
    !/first_delay_min INTEGER NOT NULL|max_delay_min INTEGER NOT NULL/.test(migrationSql),
    "nowa tabela przyjmuje NULL w kolumnach opóźnień",
  );
  assert.ok(
    worker.includes("await ensureNullableDelayColumns(db)"),
    "cron sam uruchamia migrację — `worker/migrations/` nie jest wołane przy deployu",
  );

  // Każda partia ma retry i własną obsługę błędu, więc awaria nie zabiera GPS.
  const flushBody = worker.match(/async function flushBatches[\s\S]*?\n}\n/)?.[0] ?? "";
  assert.match(flushBody, /attempt < 3/, "każda partia ma trzy ograniczone próby zapisu");
  assert.match(
    flushBody,
    /try\s*\{[\s\S]*?await db\.batch\(slice\)[\s\S]*?catch/,
    "flushBatches łapie błąd każdej partii osobno",
  );
  assert.match(
    worker,
    /await flushBatches\(db, \[[\s\S]*?label: "pozycje GPS"[\s\S]*?label: "kursy"/,
    "pozycje GPS, obserwacje godzinowe i kursy to osobne transakcje",
  );
  assert.ok(
    !/db\.batch\(batch\.slice\(/.test(worker),
    "nie ma już jednej wspólnej partii, w której jeden błąd kasuje cały zapis",
  );
}

// Health pokazuje wiek ostatniego zapisu — cisza w kolektorze ma być widoczna.
{
  const healthDb = {
    prepare(sql: string) {
      const statement = {
        bind: () => statement,
        async all() {
          return {
            results: sql.includes("GROUP BY p.line")
              ? [{ line: "30", gpsFixes: 500, lastGpsMs: 2_000, stopEvents: 0 }]
              : [],
          };
        },
        async first() {
          return sql.includes("MAX(observed_ms)") ? { cnt: 7, last: 1_000 } : null;
        },
        async run() {
          return {};
        },
      };
      return statement;
    },
    async batch() {
      return [];
    },
  };
  const response = await workerHandler.fetch(
    new Request("https://example.test/api/history/health"),
    { DB: healthDb },
  );
  assert.equal(response.status, 200);
  const health = (await response.json()) as {
    count: number;
    lastPositionMs: number | null;
    lastWriteAgeMs: number | null;
    coverage24h: Array<{
      line: string;
      gpsFixes: number;
      stopEvents: number;
      missingStopEvents: boolean;
    }>;
  };
  assert.equal(health.count, 7);
  assert.equal(health.lastPositionMs, 1_000);
  assert.ok(
    typeof health.lastWriteAgeMs === "number" && health.lastWriteAgeMs > 0,
    "health podaje wiek ostatniej pozycji — po nim widać zatrzymany kolektor",
  );
  assert.deepEqual(
    health.coverage24h.find((entry) => entry.line === "30"),
    {
      line: "30",
      gpsFixes: 500,
      lastGpsMs: 2_000,
      stopEvents: 0,
      missingStopEvents: true,
    },
    "health wykrywa, gdy linia ma GPS, ale nie ma obserwacji przystanków",
  );
}
console.log("OK: migracja NOT NULL→NULL sama się uruchamia, partie zapisu są niezależne");
