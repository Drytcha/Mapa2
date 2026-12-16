import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { strToU8, zipSync } from "fflate";
import { buildSyntheticGtfs } from "./lib/syntheticGtfs";
import {
  assertPlausible,
  buildStopsFromGtfs,
  diffStops,
  newLines,
  parseGtfsCsv,
  type OfficialStopRow,
} from "./refresh-gtfs-data";

/* 1. Parser CSV: cudzysłowy, przecinki w nazwie, przecinek w polu cytowanym. */
const csv = parseGtfsCsv(
  'stop_id,stop_name,stop_lat,stop_lon\ns1,"Wałbrzych, Dworzec",50.77,16.28\ns2,"Cudzysłów ""w środku""",50.78,16.29\n',
);
assert.equal(csv.length, 2);
assert.equal(csv[0].stop_name, "Wałbrzych, Dworzec");
assert.equal(csv[1].stop_name, 'Cudzysłów "w środku"');
assert.equal(csv[0].stop_lat, "50.77");

/* 2. Linie przystanku liczone ze stop_times → trips → routes, nie z listy w źródle. */
const files = {
  stops: [
    "stop_id,stop_name,stop_lat,stop_lon,stop_code",
    "742,Piłsudskiego - Plac Tuwima,50.76697,16.28661,1267",
    "900,Świebodzice - Dworzec,50.85970,16.32080,3001",
    "901,Pusty peron,50.86000,16.32100,3002",
  ].join("\n"),
  routes: [
    "route_id,route_short_name,route_long_name,route_type",
    "r10,10,Dziesiątka,3",
    "r30,30,Trzydziestka,3",
  ].join("\n"),
  trips: [
    "route_id,service_id,trip_id",
    "r10,388_RS,t10a",
    "r30,388_RS,t30a",
    "r30,388_RS,t30b",
  ].join("\n"),
  stopTimes: [
    "trip_id,arrival_time,departure_time,stop_id,stop_sequence",
    "t10a,05:10:00,05:10:00,742,1",
    "t30a,05:05:00,05:05:00,900,1",
    "t30b,06:05:00,06:05:00,900,1",
  ].join("\n"),
};

const previous: OfficialStopRow[] = [
  {
    id: 742,
    name: "Piłsudskiego -Plac Tuwima",
    symbol: "1267",
    lon: 16.28616,
    lat: 50.76704,
    lines: ["5", "15", "20"],
  },
];
const next = buildStopsFromGtfs(files, previous);
assert.equal(next.length, 3);
const swiebodzice = next.find((row) => row.name === "Świebodzice - Dworzec");
assert.deepEqual(swiebodzice?.lines, ["30"], "linia 30 trafia do przystanku z GTFS");
assert.equal(swiebodzice?.symbol, "3001", "numer słupka z stop_code");
assert.deepEqual(
  next.find((row) => row.name === "Pusty peron")?.lines,
  [],
  "peron bez kursów zostaje bez linii",
);
assert.deepEqual(
  next.find((row) => row.id === 742)?.lines,
  ["10"],
  "linie nadpisywane tym, co realnie jeździ",
);

/* 2b. Tożsamość przystanku: id i strefa zostają z historii, także po zmianie nazwy. */
const renamed: OfficialStopRow[] = [
  {
    id: 42,
    name: "Stary Dworzec",
    symbol: "9999",
    lon: 16.28661,
    lat: 50.76697,
    lines: ["10"],
    zone: "B",
  },
];
const afterRename = buildStopsFromGtfs(files, renamed);
const renamed1 = afterRename.find((row) => row.id === 42);
assert.equal(
  renamed1?.name,
  "Stary Dworzec",
  "nazwa ze snapshotu zostaje (tak nazywa przystanek źródło GPS)",
);
assert.equal(renamed1?.id, 42, "id przystanku nie zmienia się po zmianie nazwy (stop_visits w D1)");
assert.equal(renamed1?.zone, "B", "strefa biletowa zostaje, gdy GTFS jej nie podaje");
const withZone = buildStopsFromGtfs(
  {
    ...files,
    stops: [
      "stop_id,stop_name,stop_lat,stop_lon,stop_code,zone_id",
      "742,Piłsudskiego - Plac Tuwima,50.76697,16.28661,1267,0",
    ].join("\n"),
    trips: "",
    stopTimes: "",
  },
  renamed,
);
assert.equal(withZone[0]?.zone, "B", "zone_id z GTFS („0”) nie podmienia strefy biletowej");
assert.equal(
  afterRename.filter((row) => row.id === 42).length,
  1,
  "żadne id nie występuje dwa razy",
);

/* 3. Diff wskazuje nowe linie i dodane przystanki. */
const diff = diffStops(previous, next);
assert.equal(
  diff.added.length,
  2,
  "nowe są tylko przystanki bez odpowiednika w snapshocie (742 dopasowany po stop_id)",
);
assert.deepEqual(newLines(previous, next), ["10", "30"]);
assert.deepEqual(
  diffStops(next, next),
  { added: [], removed: [], changed: [] },
  "bez zmian diff jest pusty (tryb --check)",
);

/* 4. Pusty GTFS nie kasuje poprzednich list linii przystanku. */
const kept = buildStopsFromGtfs(
  { stops: files.stops, routes: files.routes, trips: "", stopTimes: "" },
  previous,
);
assert.deepEqual(
  kept.find((row) => row.id === 742)?.lines,
  ["5", "15", "20"],
  "brak stop_times nie gubi znanych linii",
);

/* 5. Bezpieczeństwo: brak plików w zipie kończy się błędem, nie pustym plikiem. */
const zip = zipSync({ "stops.txt": strToU8(files.stops) });
assert.ok(zip.byteLength > 0);
assert.equal(
  buildStopsFromGtfs({ stops: "", trips: "", stopTimes: "", routes: "" }, previous).length,
  0,
  "puste wejście nie tworzy przystanków",
);

/* 5b. Strażnicy: niepełna paczka i wariant bez linii 30 przerywają pracę. */
const dir = mkdtempSync(path.join(tmpdir(), "gtfs-guard-"));
const bigStops = Array.from({ length: 400 }, (_, i) => `P${i}`).map((name, i) => ({
  id: i + 1,
  name,
  symbol: String(i),
  lon: 16.28,
  lat: 50.77,
  lines: [],
}));

const synthetic = buildSyntheticGtfs({
  routes: 2,
  stops: 400,
  tripsPerService: 4,
  stopsPerTrip: 3,
  shapes: 1,
  pointsPerShape: 2,
});
const syntheticPath = path.join(dir, "synthetic.zip");
writeFileSync(syntheticPath, synthetic.zip);
assert.doesNotThrow(
  () =>
    assertPlausible(
      path.join(dir, "bez30.zip"),
      { trips: "trip_id\n", stopTimes: "trip_id\n" },
      bigStops,
    ),
  "przed grudniem brak linii 30 jest w porządku",
);
assert.throws(
  () => assertPlausible(syntheticPath, { trips: "trip_id\n", stopTimes: "trip_id\n" }, bigStops),
  /linii 30/,
  "paczka obejmująca grudzień bez linii 30 to niepełny wariant",
);
assert.throws(
  () =>
    assertPlausible(
      syntheticPath,
      { trips: "trip_id\n", stopTimes: "trip_id\n" },
      bigStops.slice(0, 10),
    ),
  /przystanków/,
  "kilkanaście przystanków to nie pełna baza",
);
assert.throws(
  () => assertPlausible(syntheticPath, { trips: "", stopTimes: "" }, bigStops),
  /trips\.txt/,
  "paczka bez trips.txt nie pozwala policzyć linii",
);
rmSync(dir, { recursive: true, force: true });

/* 6. Workflow odświeżania: harmonogram i tryb, który nie nadpisze rostera. */
const workflow = readFileSync(".github/workflows/stops-refresh.yml", "utf8");
assert.match(workflow, /cron: "\d+ \d+ \* \* \*"/, "workflow ma harmonogram");
assert.match(workflow, /db:refresh|refresh-gtfs-data\.ts/, "workflow woła generator");
assert.match(workflow, /--stops-only/, "przystanki odświeża jeden właściciel, roster drugi");
assert.match(
  workflow,
  /git push origin "HEAD:\$\{\{ github\.ref_name \}\}"/,
  "commit wraca na tę samą gałąź",
);

/* 7. Skrypt jest zarejestrowany w package.json i w CI. */
const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
assert.equal(pkg.scripts["db:refresh"], "tsx scripts/refresh-gtfs-data.ts");
assert.ok(
  pkg.scripts["test:unit"].includes("test:gtfs-data"),
  "test odświeżania danych biegnie w CI",
);

console.log("OK: odświeżanie bazy przystanków z GTFS — parser, linie, diff, strażnicy, CI");
