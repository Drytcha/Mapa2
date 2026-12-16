import assert from "node:assert/strict";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { readFileSync } from "node:fs";
import { buildSyntheticGtfs } from "./lib/syntheticGtfs";
import { validateGtfsArchive } from "./validate-deployed-gtfs";
import { setBundledGtfsUrl } from "../src/lib/engine/bundledArchive";

// Snapshot potwierdza obie brygady tylko w te dni, dla których mamy dane operatora.
const snapshot = JSON.parse(readFileSync("src/data/live-duty-snapshot.json", "utf8"));
const workday = snapshot.patterns.find((p: { id: string }) => p.id === "388_RS");
assert.ok(workday.dates.includes("20261202"));
for (const duty of ["30-01", "30-02"])
  assert.ok(workday.duties[duty]?.windows?.["30"]?.length, duty);

// Syntetyczny GTFS z pełnymi blokami: kontroluje parsowanie, wybór usługi, katalog i ponowne wczytanie.
const files = unzipSync(
  buildSyntheticGtfs({
    routes: 2,
    stops: 10,
    tripsPerService: 4,
    stopsPerTrip: 3,
    shapes: 2,
    pointsPerShape: 3,
  }).zip,
);
files["routes.txt"] = strToU8(strFromU8(files["routes.txt"]).replace("r0,1,", "r0,30,"));
const lines = strFromU8(files["trips.txt"]).trim().split("\n");
files["trips.txt"] = strToU8(
  lines
    .map((row, i) => {
      if (!i) return row;
      const columns = row.split(",");
      columns[0] = "r0";
      columns[4] = i % 2 ? "30/01" : "30/02";
      return columns.join(",");
    })
    .join("\n") + "\n",
);
for (const name of ["calendar.txt", "calendar_dates.txt", "trips.txt"]) {
  files[name] = strToU8(strFromU8(files[name]).replaceAll("20261101-WD", "388_RS"));
}
const zip = zipSync(files);
assert.ok((await validateGtfsArchive(zip)).length > 0);
const partial = {
  ...files,
  "trips.txt": strToU8(strFromU8(files["trips.txt"]).replaceAll("30/02", "30/01")),
};
await assert.rejects(validateGtfsArchive(zipSync(partial)), /30\/02/);
const originalFetch = globalThis.fetch;
let bundledFetches = 0;
let fallbackFetches = 0;
globalThis.fetch = async (input) => {
  const url = String(input);
  if (url.includes("official-full.zip")) {
    bundledFetches++;
    return new Response(zip);
  }
  if (
    (url.includes("/api/transit/gtfs") && !url.includes("kind=operators")) ||
    url.includes("/gtfs/default")
  ) {
    fallbackFetches++;
    throw new Error("fallback nie powinien zastępować pełnej paczki");
  }
  throw new Error("offline");
};
try {
  setBundledGtfsUrl("https://example.test/official-full.zip");
  const { ensureGtfsSeeded, syncWalbrzychGtfs } = await import("../src/lib/engine/gtfsStore");
  const { loadBrigades } = await import("../src/lib/engine/brigades");
  const store = await ensureGtfsSeeded();
  assert.ok(store.base.rawTrips.some((t) => t.kursowkaCode === "30/01"));
  assert.ok(store.base.rawTrips.some((t) => t.kursowkaCode === "30/02"));
  const before = await loadBrigades([], "30", "20261202");
  assert.ok(before.items.some((item) => item.number === "30-01" && item.trips.length));
  assert.ok(before.items.some((item) => item.number === "30-02" && item.trips.length));
  await syncWalbrzychGtfs({ forceLive: true });
  const after = await loadBrigades([], "30", "20261202");
  assert.ok(after.items.some((item) => item.number === "30-01" && item.trips.length));
  assert.ok(after.items.some((item) => item.number === "30-02" && item.trips.length));
  assert.ok(bundledFetches >= 2);
  assert.equal(fallbackFetches, 0);
} finally {
  globalThis.fetch = originalFetch;
  setBundledGtfsUrl(null);
}
console.log("OK: brygady 30/01 i 30/02 pozostają po odświeżeniu pełnego GTFS");
