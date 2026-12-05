import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ManualDutyEditor from "../src/components/ManualDutyEditor";
import { suggestDutyWindows } from "../src/lib/engine/dutySuggestions";
import {
  applyManualAssignments,
  loadManualAssignments,
  manualAssignment,
  saveManualAssignments,
} from "../src/lib/engine/manualDutyAssignments";
import type { BrigadeItem, BrigadeTripView } from "../src/lib/engine/brigades";

const trip = (id: string, start: number, end: number): BrigadeTripView => ({
  id,
  lineId: "2",
  destination: "Koniec",
  length: 1000,
  startMs: start,
  endMs: end,
  firstStop: { id: "1", name: "Start" },
  lastStop: { id: "2", name: "Koniec" },
});
const first = trip("first", 1_000_000, 1_600_000),
  middle = trip("middle", 1_600_000, 2_000_000),
  last = trip("last", 2_000_000, 2_500_000),
  conflict = trip("conflict", 1_800_000, 2_100_000);
const make = (number: string, trips: BrigadeTripView[], unassigned: boolean): BrigadeItem => ({
  blockId: number || "unassigned",
  number,
  primaryLine: "2",
  operatorKey: "mzuk",
  operatorLabel: "MZUK",
  operatorName: "MZUK",
  serviceIds: [],
  times: [],
  tripCount: trips.length,
  workSpans: [],
  lineIds: ["2"],
  source: "gtfs",
  unassigned,
  trips,
  metrics: {} as BrigadeItem["metrics"],
});
const original = [make("2-01", [last, first], false), make("", [middle, conflict], true)];
const entry = manualAssignment(middle, "2-01");
const result = applyManualAssignments(original, [entry]);
assert.deepEqual(
  result.items[0].trips.map((t) => t.id),
  ["first", "middle", "last"],
);
assert.equal(result.items[0].trips[1].manualAssignment, true);
assert.deepEqual(
  result.items[1].trips.map((t) => t.id),
  ["conflict"],
);
assert.equal(result.items[0].tripCount, 3);
assert.deepEqual(
  original[0].trips.map((t) => t.id),
  ["last", "first"],
);
assert.equal(
  applyManualAssignments(original, [manualAssignment(conflict, "2-01")]).rejected.length,
  1,
);
assert.equal(
  applyManualAssignments(original, [{ ...entry, endMs: entry.endMs + 1 }]).rejected.length,
  1,
);
assert.equal(applyManualAssignments(original, [{ ...entry, duty: "wrong" }]).rejected.length, 1);
assert.equal(applyManualAssignments(original, [entry, entry]).rejected.length, 1);
assert.equal(
  applyManualAssignments([original[0], make("", [middle, middle], true)], [entry]).rejected.length,
  1,
);
const data = new Map<string, string>();
const storage = {
  getItem: (key: string) => data.get(key) ?? null,
  setItem: (key: string, value: string) => {
    data.set(key, value);
  },
};
assert.equal(saveManualAssignments(storage, "20261204", [entry]), true);
assert.deepEqual(loadManualAssignments(storage, "20261204"), [entry]);
assert.deepEqual(loadManualAssignments(storage, "20261205"), []);
assert.equal(saveManualAssignments(null, "20261204", [entry]), false);
const ui = renderToStaticMarkup(
  <ManualDutyEditor items={original} assignments={[]} onSave={() => true} />,
);
assert.match(ui, /data-testid="manual-duty-drop-zone"/);
assert.match(ui, /draggable="true"/);
assert.match(ui, /Przypisz →/);
assert.match(ui, /tylko w tej przeglądarce/);
assert.match(ui, /nie zmienia oficjalnego GTFS/i);
console.log("OK: ręczne przypisania, sortowanie, konflikt, trwałość i interfejs");

const candidate = {
  ...middle,
  firstStop: { id: "A", name: "A", lat: 50, lon: 16 },
  lastStop: { id: "B", name: "B", lat: 50, lon: 16.01 },
};
const prior = { ...first, lastStop: { id: "A", name: "A", lat: 50, lon: 16 } };
const next = { ...last, firstStop: { id: "C", name: "C", lat: 50, lon: 16.02 } };
const windows = suggestDutyWindows(candidate, [
  make("8-02", [next, prior], false),
  make("9-01", [conflict], false),
  make("1-01", [prior], false),
  make("", [prior], true),
]);
assert.deepEqual(
  windows.map((v) => v.duty.number),
  ["8-02", "1-01"],
);
assert.equal(windows[0].before?.gapMs, 0);
assert.equal(windows[0].before?.sameStop, true);
assert.equal(windows[0].after?.gapMs, 0);
assert.equal(windows[0].after?.sameStop, false);
assert.ok((windows[0].after?.distanceMeters ?? 0) > 100);
assert.equal(windows[1].after, null);
assert.equal(suggestDutyWindows({ ...candidate, endMs: candidate.startMs }, original).length, 0);
assert.equal(
  suggestDutyWindows(candidate, [make("2-01", [{ ...prior, endMs: Number.NaN }], false)]).length,
  0,
);
const afterMidnight = {
  ...candidate,
  startMs: Date.parse("2026-12-05T00:30:00Z"),
  endMs: Date.parse("2026-12-05T01:00:00Z"),
};
const beforeMidnight = {
  ...prior,
  startMs: Date.parse("2026-12-04T22:30:00Z"),
  endMs: Date.parse("2026-12-04T23:30:00Z"),
};
assert.equal(
  suggestDutyWindows(afterMidnight, [make("5-01", [beforeMidnight], false)])[0].before?.gapMs,
  60 * 60_000,
);
assert.match(ui, /Podpowiedzi/);
console.log("OK: bezkolizyjne okna, sąsiednie kursy, krańce i zmiana dnia");
