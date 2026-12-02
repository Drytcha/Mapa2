import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildStopDirectionIndex,
  explicitStopBearing,
  getStopBearing,
  stopMapLabel,
  stopSourceIds,
} from "../src/lib/stopMapInfo";
import type { ParsedArchiveBase } from "../src/lib/engine/gtfsArchiveParser";
import type { BusStop } from "../src/lib/types";

const stop: BusStop = {
  id: "tt-internal",
  gtfsId: "123",
  name: "Rynek",
  lat: 50,
  lon: 16,
  lines: [],
  shelter: false,
};
assert.equal(stopMapLabel(stop), "Rynek · ID: 123");
assert.deepEqual(stopSourceIds({ ...stop, gtfsIds: ["123", "124", "123"] }), ["123", "124"]);
assert.equal(stopMapLabel({ ...stop, gtfsId: undefined, snapshotIds: ["42"] }), "Rynek · ID: 42");
assert.equal(
  stopMapLabel({ ...stop, gtfsId: undefined, id: "node/777", source: "osm" }),
  "Rynek · ID: node/777",
);
assert.equal(explicitStopBearing("SW"), 225);
assert.equal(explicitStopBearing("90°"), 90);
assert.equal(explicitStopBearing("forward"), null);
assert.equal(explicitStopBearing("constructor"), null);
const stopsById = new Map([
  ["a", { id: "a", lat: 50, lon: 16 }],
  ["n", { id: "n", lat: 50.01, lon: 16 }],
  ["s", { id: "s", lat: 49.99, lon: 16 }],
]);
const row = (id: string, seq: number) => ({ stopId: id, stopSequence: seq, pickupType: 0 });
const base = {
  stopsById,
  rawTrips: [{ rawTripId: "north" }],
  rawStopTimesByTrip: new Map([["north", [row("a", 0), row("n", 1)]]]),
} as unknown as ParsedArchiveBase;
const index = buildStopDirectionIndex(base);
assert.equal(index.get("a"), 0);
assert.equal(getStopBearing({ ...stop, gtfsId: "a" }, index, base.stopsById), 0);
assert.equal(getStopBearing({ ...stop, gtfsId: "a", lat: 51 }, index, base.stopsById), null);
const mixed = {
  ...base,
  rawTrips: [...base.rawTrips, { rawTripId: "south" }],
  rawStopTimesByTrip: new Map([...base.rawStopTimesByTrip, ["south", [row("a", 0), row("s", 1)]]]),
} as unknown as ParsedArchiveBase;
assert.equal(
  buildStopDirectionIndex(mixed).has("a"),
  false,
  "sprzeczne kierunki nie dostają fałszywej strzałki",
);
assert.equal(getStopBearing({ ...stop, gtfsIds: ["a", "missing"] }, index, base.stopsById), null);
const view = readFileSync("src/components/MapView.tsx", "utf8");
assert.match(view, /bindTooltip\(escapeHtml\(stopMapLabel\(stop\)\)/);
assert.match(view, /bus-stop-direction/);
console.log("OK: nazwa i źródłowe ID przystanku oraz strzałka tylko dla zgodnego kierunku");
