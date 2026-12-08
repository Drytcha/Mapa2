import assert from "node:assert/strict";
import { decodeGtfsRtEvidence } from "../worker/index";
const encoder = new TextEncoder();
const varint = (n: number): number[] => {
  const b: number[] = [];
  do {
    const v = n % 128;
    n = Math.floor(n / 128);
    b.push(v | (n ? 128 : 0));
  } while (n);
  return b;
};
const bytes = (field: number, value: number[]) => [
  ...varint(field * 8 + 2),
  ...varint(value.length),
  ...value,
];
const text = (field: number, value: string) => bytes(field, [...encoder.encode(value)]);
const entity = (id: string, trip: string, vehicle: string, kind = 3) =>
  bytes(2, [
    ...text(1, id),
    ...bytes(kind, [...bytes(1, text(1, trip)), ...bytes(kind === 3 ? 3 : 8, text(2, vehicle))]),
  ]);
const feed = (...entities: number[][]) => new Uint8Array(entities.flat());
const current = entity("tripUpdate/default/3:16", "current", "16");
const future = entity("tripUpdate/default/3:16/propagation2", "future", "16");
const parsed = decodeGtfsRtEvidence(feed(future, current));
assert.equal(parsed.get("16")?.tripId, "current");
assert.ok(parsed.get("16")?.tripUpdateBase64);
assert.equal(decodeGtfsRtEvidence(feed(future)).size, 0);
assert.equal(decodeGtfsRtEvidence(feed(current, entity("other", "other", "16"))).size, 0);
assert.equal(decodeGtfsRtEvidence(feed(current, entity("vehicle", "other", "16", 4))).size, 0);
assert.equal(
  decodeGtfsRtEvidence(feed(current, entity("vehicle", "current", "16", 4))).get("16")?.tripId,
  "current",
);
console.log("OK: zachowanie TripUpdate i odrzucanie niejednoznacznych/przyszłych kursów");

const withTimestamp = bytes(2, [
  ...text(1, "tripUpdate/default/3:16"),
  ...bytes(3, [
    ...bytes(1, text(1, "current")),
    ...bytes(3, text(2, "16")),
    ...varint(4 * 8),
    ...varint(1_800_000_000),
  ]),
]);
assert.equal(decodeGtfsRtEvidence(feed(withTimestamp)).get("16")?.sourceMs, 1_800_000_000_000);

const { usableRtDelay } = await import("../src/lib/core/rtEvidence");
const instant = Date.parse("2026-12-06T10:00:00Z");
const bigVarint = (value: bigint) => {
  const out: number[] = [];
  do {
    const byte = Number(value & 127n);
    value >>= 7n;
    out.push(byte | (value ? 128 : 0));
  } while (value);
  return out;
};
const update = (delay: number, relationship = 0) =>
  bytes(2, [
    ...text(1, "tripUpdate/default/3:16"),
    ...bytes(3, [
      ...bytes(1, [
        ...text(1, "current"),
        ...text(3, "20261206"),
        ...varint(4 * 8),
        ...varint(relationship),
        ...text(5, "8"),
      ]),
      ...bytes(3, text(2, "16")),
      ...varint(4 * 8),
      ...varint(instant / 1000),
      ...varint(5 * 8),
      ...bigVarint(BigInt.asUintN(64, BigInt(delay))),
    ]),
  ]);
const early = decodeGtfsRtEvidence(feed(update(-90))).get("16")!;
const sample = { routeName: "8", timestamp: instant, headsign: "Centrum" };
assert.equal(early.reportedDelaySeconds, -90, "signed protobuf negative delay");
assert.equal(usableRtDelay(early, sample, instant), -90);
assert.equal(usableRtDelay(early, { ...sample, routeName: "5" }, instant), null);
assert.equal(usableRtDelay(early, sample, instant + 121_000), null);
assert.equal(usableRtDelay({ ...early, startDate: "20261203" }, sample, instant), null);
assert.equal(usableRtDelay({ ...early, reportedDelaySeconds: 10_801 }, sample, instant), null);
assert.equal(
  usableRtDelay(decodeGtfsRtEvidence(feed(update(1, 3))).get("16"), sample, instant),
  null,
);
assert.equal(
  usableRtDelay(
    decodeGtfsRtEvidence(feed(update(0))).get("16"),
    { ...sample, headsign: null },
    instant,
  ),
  null,
);
assert.equal(usableRtDelay(decodeGtfsRtEvidence(feed(update(0))).get("16"), sample, instant), null);
assert.equal(
  usableRtDelay(
    decodeGtfsRtEvidence(feed(update(0))).get("16"),
    { ...sample, upcomingStops: [{ scheduledDeparture: instant + 60_000 }] },
    instant,
  ),
  0,
);
console.log("OK: zgłoszenie GTFS-RT ze znakiem, świeżością, kursem, datą i linią");

// End-to-end: the cron stores raw source evidence and a physical GPS proximity,
// but does not write a predicted delay as a confirmed trip observation.
const { default: handler } = await import("../worker/index");
const writes: Array<{ sql: string; values: unknown[] }> = [];
const db = {
  prepare(sql: string) {
    const statement = (values: unknown[] = []) => ({
      bind: (...args: unknown[]) => statement(args),
      all: async () => ({ results: [] }),
      first: async () => null,
      run: async () => ({}),
      snapshot: () => ({ sql, values }),
    });
    return statement();
  },
  async batch(statements: Array<{ snapshot(): { sql: string; values: unknown[] } }>) {
    writes.push(...statements.map((s) => s.snapshot()));
    return [];
  },
};
const oldNow = Date.now;
const oldFetch = globalThis.fetch;
try {
  Date.now = () => instant;
  globalThis.fetch = async (input) =>
    String(input).includes("/positions/")
      ? Response.json({
          positions: [
            {
              vehicle: { id: "16" },
              routeName: "8",
              timestamp: instant,
              location: [16.28022, 50.81191],
              delay: 0,
              headsign: null,
              upcomingStops: [
                {
                  name: "Broniewskiego - Długa",
                  sequence: 2,
                  scheduledDeparture: instant + 60_000,
                },
              ],
            },
          ],
        })
      : new Response(feed(update(-90)));
  await handler.scheduled({}, { DB: db });
  const write = writes.find((w) => w.sql.includes("INSERT INTO vehicle_position_observations"));
  assert.ok(write);
  assert.equal(write.values[8], null);
  const raw = JSON.parse(String(write.values[9]));
  assert.equal(raw._gtfsRtEvidence.usableReportedDelaySeconds, -90);
  assert.equal(raw._stopProximity.kind, "gps_near_stop");
  assert.equal(raw._stopProximity.stopId, 17);
  // Kurs jest faktem (wozem jedzie autobus), więc trafia do historii — ale bez
  // zmierzonego opóźnienia, bo `delay: 0` z pozycji nie jest pomiarem.
  const trip = writes.find((w) => w.sql.includes("INSERT INTO trip_observations"));
  assert.ok(trip, "kurs bez zmierzonego opóźnienia nadal jest zapisywany");
  assert.equal(trip?.values[13], null, "brak pomiaru = NULL, nie fałszywe zero");
  assert.equal(trip?.values[15], null, "max opóźnienia też bez pomiaru");
} finally {
  Date.now = oldNow;
  globalThis.fetch = oldFetch;
}
console.log("OK: cron zapisuje źródło czasu i bliskość GPS bez fałszywego odjazdu");

const stopEventFeed = bytes(2, [
  ...text(1, "update"),
  ...bytes(3, [
    ...bytes(1, text(1, "current")),
    ...bytes(2, [
      ...varint(8),
      ...varint(4),
      ...bytes(3, [
        ...varint(8),
        ...bigVarint(BigInt.asUintN(64, -90n)),
        ...varint(16),
        ...varint(instant / 1000),
      ]),
      ...text(4, "stop-4"),
    ]),
    ...bytes(3, text(2, "16")),
    ...varint(32),
    ...varint(instant / 1000),
  ]),
]);
const stopUpdate = decodeGtfsRtEvidence(feed(stopEventFeed)).get("16")?.stopUpdates?.[0];
assert.equal(stopUpdate?.sequence, 4);
assert.equal(stopUpdate?.stopId, "stop-4");
assert.equal(stopUpdate?.departureDelaySeconds, -90);
assert.equal(stopUpdate?.departureTimeMs, instant);
