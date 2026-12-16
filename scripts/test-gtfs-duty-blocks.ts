import assert from "node:assert/strict";
import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";
import { buildSyntheticGtfs } from "./lib/syntheticGtfs";
import { parseArchiveBytesDirect } from "../src/lib/engine/gtfsArchiveParser";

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
const rows = strFromU8(files["trips.txt"]).trim().split("\n");
const blocks = ["2/05", "01", "20988C8ABCCB", "WY/04", "20261202_18-03", "0"];
files["trips.txt"] = strToU8(
  rows
    .map((row, i) => {
      if (!i) return row;
      const columns = row.split(",");
      columns[4] = blocks[(i - 1) % blocks.length];
      return columns.join(",");
    })
    .join("\n") + "\n",
);
const parsed = await parseArchiveBytesDirect(zipSync(files), "test", { cooperative: false });
for (const trip of parsed.rawTrips) {
  const expected =
    trip.rawBrigade === "2/05" ? "2/05" : trip.rawBrigade === "20261202_18-03" ? "18/03" : "";
  assert.equal(trip.kursowkaCode, expected, trip.rawBrigade);
}
assert.ok(parsed.rawTrips.some((trip) => trip.rawBrigade === "20988C8ABCCB"));
console.log("OK: GTFS duty blocks");
