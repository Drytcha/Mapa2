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
